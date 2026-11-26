/*
 * lib/jadibot.js
 * Session manager for the "jadibot" feature.
 *
 * Design notes (why it's built this way):
 * - Every sub-bot is created with the SAME makeWASocket() wrapper from
 *   ./simple.js that main.js uses for the primary connection. That wrapper
 *   auto-binds store.js (conn.chats) and defines reply/sendFile/getName/
 *   decodeJid/getJid/etc. Without it, plugins calling m.reply() or conn.getName()
 *   on a jadibot session would throw, because those methods don't exist on a
 *   bare @whiskeysockets/baileys socket.
 * - Every sub-bot is wired to the SAME handler.js used by main.js
 *   (handler.handler / participantsUpdate / groupsUpdate / deleteUpdate).
 *   This means every plugin already installed in /plugins works on a
 *   jadibot session automatically — no separate command table to maintain.
 * - Sessions persist on disk using useMultiFileAuthState, exactly like the
 *   main bot's ./sessions folder, but are split into two roots:
 *
 *       sessions_jadibot/owner_jadibot/<digits-only-number>/
 *       sessions_jadibot/user_jadibot/<digits-only-number>/
 *
 *   The folder a session lands in is decided ONLY by whether the phone
 *   number being paired (`number`, the number that will actually become
 *   the jadibot) is listed in global.owner (config.js). It has nothing to
 *   do with who issued the .jadibot command — see isRegisteredOwnerNumber().
 * - An index of active sessions is mirrored into global.db.data.jadibot so
 *   the bot can attempt to resume sessions after a process restart. The
 *   stored record keeps track of which root (owner/user) the session
 *   belongs to so resume can rebuild the same access level.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import * as baileysNs from '@whiskeysockets/baileys'
import pino from 'pino'
import { makeWASocket } from './simple.js'
import {
    normalizePhoneNumber,
    requestPairingCodeSafe,
    waitForSocketReady,
    inspectPairingCapabilities,
    classifyPairingError
} from './pairing.js'
import { restoreSelfMode } from './selfmode.js'

const baileys = (baileysNs.useMultiFileAuthState ? baileysNs : baileysNs.default) || baileysNs
const { useMultiFileAuthState, fetchLatestBaileysVersion, makeCacheableSignalKeyStore } = baileys
const DR = baileys.DisconnectReason || {}
const CODE = {
    loggedOut: DR.loggedOut ?? 401,
    badSession: DR.badSession ?? 500,
    connectionReplaced: DR.connectionReplaced ?? 440,
    restartRequired: DR.restartRequired ?? 515,
    timedOut: DR.timedOut ?? 408
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SESSIONS_ROOT = process.env.JADIBOT_SESSIONS_ROOT || path.join(__dirname, '..', 'sessions_jadibot')
const OWNER_SESSIONS_ROOT = path.join(SESSIONS_ROOT, 'owner_jadibot')
const USER_SESSIONS_ROOT = path.join(SESSIONS_ROOT, 'user_jadibot')

for (const dir of [SESSIONS_ROOT, OWNER_SESSIONS_ROOT, USER_SESSIONS_ROOT]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

const MAX_RECONNECT_RETRIES = 5
const MAX_CONSECUTIVE_RESTARTS = 5
const MAX_CONCURRENT_SESSIONS = 50
const PAIRING_CODE_TTL_MS = 3 * 60 * 1000
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000
const MIN_PAIRING_GAP_MS = 10 * 1000

// Registry: ownerJid -> session record. Satu entri per pemilik; status:
// starting | pairing | connecting | connected | reconnecting | stopping
global.jadibotSessions = global.jadibotSessions || new Map()
const registry = () => global.jadibotSessions
const pairingCooldowns = new Map() // number -> timestamp (rate limit)
const lastPairingAt = new Map()    // number -> timestamp (anti-spam)

const timing = { reconnectBaseMs: 2000, reconnectMaxMs: 30000, restartDelayMs: 800, rateLimitBackoffMs: 60000, resumeGapMs: 1000 }

function ensureDbShape() {
    if (!global.db.data.jadibot) global.db.data.jadibot = {}
}

function sanitizeNumber(input) {
    return String(input || '').replace(/[^0-9]/g, '')
}

/** Satu-satunya sumber kebenaran "apakah nomor ini owner": global.owner (config.js). */
function isRegisteredOwnerNumber(number) {
    const clean = sanitizeNumber(number)
    if (!clean) return false
    const ownerList = Array.isArray(global.owner) ? global.owner : []
    return ownerList.some(([ownerNumber]) => sanitizeNumber(ownerNumber) === clean)
}

function rootForNumber(number) {
    return isRegisteredOwnerNumber(number) ? OWNER_SESSIONS_ROOT : USER_SESSIONS_ROOT
}

function sessionFolder(number, isOwnerSession) {
    const clean = sanitizeNumber(number)
    const root = typeof isOwnerSession === 'boolean'
        ? (isOwnerSession ? OWNER_SESSIONS_ROOT : USER_SESSIONS_ROOT)
        : rootForNumber(clean)
    return path.join(root, clean)
}

function findExistingSessionFolder(number) {
    const clean = sanitizeNumber(number)
    const ownerPath = path.join(OWNER_SESSIONS_ROOT, clean)
    const userPath = path.join(USER_SESSIONS_ROOT, clean)
    if (fs.existsSync(ownerPath)) return { folder: ownerPath, isOwnerSession: true }
    if (fs.existsSync(userPath)) return { folder: userPath, isOwnerSession: false }
    return null
}

/** Pemeriksaan STRUKTUR file saja. BUKAN bukti akun sudah linked — pakai creds.registered. */
function isCredsValid(folder) {
    try {
        const credsPath = path.join(folder, 'creds.json')
        if (!fs.existsSync(credsPath)) return false
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'))
        return !!(creds && creds.noiseKey && creds.signedIdentityKey)
    } catch {
        return false
    }
}

/** Status linked menurut file creds (dipakai untuk keputusan resume/cleanup, tanpa membuka socket). */
function isCredsRegistered(folder) {
    try {
        const credsPath = path.join(folder, 'creds.json')
        if (!fs.existsSync(credsPath)) return false
        return JSON.parse(fs.readFileSync(credsPath, 'utf-8'))?.registered === true
    } catch {
        return false
    }
}

function wipeSessionFolder(number, isOwnerSession) {
    let folder
    if (typeof isOwnerSession === 'boolean') {
        folder = sessionFolder(number, isOwnerSession)
    } else {
        const found = findExistingSessionFolder(number)
        folder = found ? found.folder : sessionFolder(number)
    }
    try {
        if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true })
    } catch (e) {
        console.error('[jadibot] failed to remove session folder', number, e?.message)
    }
}

function getSessionByOwner(ownerJid) {
    return registry().get(ownerJid) || null
}

function findSessionByNumber(number) {
    const clean = sanitizeNumber(number)
    for (const s of registry().values()) if (s.number === clean && s.status !== 'stopping') return s
    return null
}

/** True untuk SEMUA status hidup (starting/pairing/connecting/connected/reconnecting). */
function hasActiveSession(ownerJid) {
    const s = getSessionByOwner(ownerJid)
    return !!(s && s.status !== 'stopping')
}

// ── Notifikasi privat ───────────────────────────────────────────────
const getMain = (session) => global.conn || session?.mainConn

/**
 * Kirim DM. HANYA ke JID nomor pribadi (@s.whatsapp.net): grup, lid, broadcast,
 * newsletter ditolak secara keras sehingga kode pairing mustahil bocor ke grup.
 */
async function sendPrivate(session, jid, text) {
    if (typeof jid !== 'string' || !/^[0-9]+@s\.whatsapp\.net$/.test(jid)) {
        console.error('[jadibot] DM ditolak: tujuan bukan chat pribadi')
        return false
    }
    try {
        await getMain(session).sendMessage(jid, { text })
        return true
    } catch (e) {
        console.error('[jadibot] gagal mengirim DM:', e?.message)
        return false
    }
}

function clearTimers(session) {
    clearTimeout(session.reconnectTimer); session.reconnectTimer = null
    clearTimeout(session.pairingTimer); session.pairingTimer = null
}

function teardownSocket(conn) {
    if (!conn) return
    try { conn.ev?.removeAllListeners?.() } catch {}
    try { if (conn.airdropInterval) clearInterval(conn.airdropInterval) } catch {}
    try { conn.ws?.close?.() } catch {}
}

function dropRecord(ownerJid) {
    registry().delete(ownerJid)
    ensureDbShape()
    delete global.db.data.jadibot[ownerJid]
}

async function stopSession(ownerJid, { wipe = true, reason = 'stopped', logout = true } = {}) {
    const session = getSessionByOwner(ownerJid)
    if (!session) return false

    session.status = 'stopping'
    clearTimers(session)
    const conn = session.conn
    if (wipe && logout && conn?.authState?.creds?.registered && typeof conn.logout === 'function') {
        await Promise.race([
            Promise.resolve().then(() => conn.logout()).catch(() => {}),
            new Promise(r => setTimeout(r, 5000))
        ])
    }
    teardownSocket(conn)
    session.conn = null
    dropRecord(ownerJid)
    if (wipe) wipeSessionFolder(session.number, session.isOwnerSession)
    console.log(`[jadibot] sesi ${session.number} berakhir: ${reason}`)
    return true
}

/** Akhiri sesi karena pairing gagal. Folder dihapus HANYA bila creds belum linked. */
async function failSession(session, userText, { cooldownMs = 0, reason = 'pairing failed' } = {}) {
    if (registry().get(session.ownerJid) !== session || session.status === 'stopping') return
    if (cooldownMs) pairingCooldowns.set(session.number, Date.now() + cooldownMs)
    const keepCreds = isCredsRegistered(session.folder)
    await stopSession(session.ownerJid, { wipe: !keepCreds, logout: false, reason })
    if (userText) await sendPrivate(session, session.requesterJid, userText)
}

function persistRecord(session) {
    ensureDbShape()
    global.db.data.jadibot[session.ownerJid] = {
        number: session.number,
        startedAt: session.startedAt,
        connectedAt: Date.now(),
        isOwnerSession: session.isOwnerSession
    }
}

function pairingInstructions(session, r) {
    let t =
        `🔐 *Kode Pairing Jadibot*\n\n` +
        `Nomor: ${session.number}\n` +
        `Kode: *${r.formatted}*\n\n` +
        `Cara memasukkan kode:\n` +
        `1. Buka WhatsApp di HP dengan nomor ${session.number}\n` +
        `2. Perangkat tertaut → Tautkan perangkat\n` +
        `3. Pilih *Tautkan dengan nomor telepon* (Link with phone number)\n` +
        `4. Masukkan kode di atas\n\n` +
        `Kode berlaku singkat & sekali pakai. Jangan bagikan ke siapa pun.`
    if (r.fallback) t += `\n\nℹ️ Kode custom tidak diterima WhatsApp, jadi memakai kode otomatis di atas.`
    else if (r.requestedCustom && !r.customApplied) t += `\n\nℹ️ Gunakan kode persis seperti di atas (berbeda dari custom yang diminta).`
    return t
}

async function deliverPairingCode(session, r) {
    // Best-effort: pastikan nomor terdaftar di WhatsApp (tidak fatal bila API gagal).
    try {
        const res = await getMain(session).onWhatsApp?.(session.targetJid)
        if (Array.isArray(res) && res[0] && res[0].exists === false) return { ok: false, why: 'Nomor target tidak terdaftar di WhatsApp.' }
    } catch {}
    const ok = await sendPrivate(session, session.targetJid, pairingInstructions(session, r))
    if (!ok) return { ok: false, why: 'Pesan berisi kode gagal dikirim ke nomor target.' }
    if (session.requesterJid !== session.targetJid) {
        await sendPrivate(session, session.requesterJid,
            `📨 Instruksi & kode pairing untuk *${session.number}* sudah dikirim secara pribadi ke nomor tersebut. Pemilik nomor harus memasukkannya di WhatsApp.`)
    }
    return { ok: true }
}

async function runPairing(session, conn) {
    const current = () => session.conn === conn && registry().get(session.ownerJid) === session && session.status !== 'stopping'
    try {
        const caps = inspectPairingCapabilities(conn)
        console.log('[jadibot] kapabilitas pairing library:', JSON.stringify(caps))
        await waitForSocketReady(conn)
        if (!current()) return
        lastPairingAt.set(session.number, Date.now())
        const r = await requestPairingCodeSafe(conn, session.number)   // satu kali (fallback eksplisit hanya jika custom ditolak)
        if (!current()) return
        const d = await deliverPairingCode(session, r)
        if (!current()) return
        if (!d.ok) {
            await failSession(session, `❌ Pairing *${session.number}* dibatalkan: ${d.why}\n\nKode tidak dikirim ke tempat lain. Coba lagi dengan .jadibot`, { reason: 'dm failed' })
            return
        }
        session.pairing.codeDelivered = true
        session.pendingSuccessNotice = true
        session.pairingTimer = setTimeout(() => {
            if (current() && session.status !== 'connected' && !session.pairing.done) {
                failSession(session, `⌛ Waktu pairing untuk *${session.number}* habis. Jalankan .jadibot lagi untuk kode baru.`, { reason: 'pairing timeout' }).catch(() => {})
            }
        }, PAIRING_CODE_TTL_MS)
    } catch (err) {
        if (!current()) return
        const kind = classifyPairingError(err)
        console.error(`[jadibot] pairing ${session.number} gagal (${kind}):`, err?.message)
        if (kind === 'rate_limit') {
            await failSession(session, `⏳ WhatsApp membatasi permintaan pairing (rate limit). Tunggu ${Math.round(RATE_LIMIT_COOLDOWN_MS / 60000)} menit sebelum mencoba lagi.`, { cooldownMs: RATE_LIMIT_COOLDOWN_MS, reason: 'rate limit' })
        } else if (kind === 'connection') {
            await failSession(session, `❌ Koneksi ke WhatsApp bermasalah saat meminta kode pairing untuk *${session.number}*. Coba lagi sebentar lagi.`, { reason: 'connection' })
        } else {
            await failSession(session, `❌ Gagal meminta kode pairing untuk *${session.number}*: ${err?.message || 'error tidak diketahui'}\n\nCoba lagi dengan .jadibot`, { reason: 'request failed' })
        }
    }
}

async function onOpen(session, conn) {
    if (session.status === 'connected') return            // dedupe event berulang
    session.status = 'connected'
    session.retries = 0
    session.restarts = 0
    session.pairing.active = false
    session.pairing.done = true
    clearTimeout(session.pairingTimer); session.pairingTimer = null
    if (conn.user?.id && !conn.user.jid) conn.user.jid = conn.decodeJid ? conn.decodeJid(conn.user.id) : conn.user.id
    const savedPrefix = global.db?.data?.settings?.[conn.user?.jid]?.prefix
    if (savedPrefix) conn.prefix = savedPrefix
    persistRecord(session)
    if (session.pendingSuccessNotice) {
        session.pendingSuccessNotice = false
        const msg = `✅ Jadibot untuk *${session.number}* berhasil terhubung!\n\nBot aktif di nomor tersebut. Gunakan *.stopjadibot* untuk menghentikan, *.self* / *.public* untuk mengatur mode.`
        await sendPrivate(session, session.requesterJid, msg)
        if (session.targetJid !== session.requesterJid) await sendPrivate(session, session.targetJid, msg)
    }
}

function scheduleReconnect(session, delayMs) {
    if (registry().get(session.ownerJid) !== session || session.status === 'stopping') return
    teardownSocket(session.conn)
    session.conn = null
    session.status = 'reconnecting'
    clearTimeout(session.reconnectTimer)
    session.reconnectTimer = setTimeout(() => {
        session.reconnectTimer = null
        connectSocket(session).catch(async (e) => {
            console.error('[jadibot] reconnect gagal:', e?.message)
            await failSession(session, `❌ Jadibot *${session.number}* gagal menyambung ulang: ${e?.message || e}`, { reason: 'reconnect error' })
        })
    }, delayMs)
}

async function onClose(session, conn, lastDisconnect) {
    const err = lastDisconnect?.error
    const code = err?.output?.statusCode ?? err?.statusCode
    const msg = String(err?.message || '')
    const inPairing = session.pairing.active && !session.pairing.done
    const rateLimited = code === 429 || /rate.?limit|too many/i.test(msg)
    try { await session.saveCreds?.() } catch {}

    if (code === CODE.loggedOut || code === CODE.badSession) {
        await stopSession(session.ownerJid, { wipe: true, logout: false, reason: code === CODE.loggedOut ? 'logged out' : 'bad session' })
        await sendPrivate(session, session.requesterJid, `⚠️ Sesi jadibot *${session.number}* keluar (${code === CODE.loggedOut ? 'logged out' : 'sesi rusak'}) dan datanya dihapus. Jalankan .jadibot lagi untuk menyambungkan ulang.`)
        return
    }
    if (code === CODE.connectionReplaced) {
        await stopSession(session.ownerJid, { wipe: false, logout: false, reason: 'connection replaced' })
        await sendPrivate(session, session.requesterJid, `⚠️ Jadibot *${session.number}* dihentikan karena sesi digantikan perangkat/proses lain. Data login tidak dihapus.`)
        return
    }
    if (code === CODE.restartRequired) {                    // normal setelah pairing berhasil
        session.restarts = (session.restarts || 0) + 1
        if (session.restarts > MAX_CONSECUTIVE_RESTARTS) {
            await failSession(session, `❌ Jadibot *${session.number}* terus meminta restart. Dihentikan; coba lagi nanti.`, { reason: 'restart loop' })
            return
        }
        if (inPairing && session.pairing.codeDelivered) session.pairing.done = true   // jangan minta kode lagi
        clearTimeout(session.pairingTimer); session.pairingTimer = null
        scheduleReconnect(session, timing.restartDelayMs)
        return
    }
    if (inPairing) {                                        // gagal/timeout sebelum terhubung
        if (rateLimited) return failSession(session, `⏳ WhatsApp membatasi percobaan pairing. Tunggu ${Math.round(RATE_LIMIT_COOLDOWN_MS / 60000)} menit lalu coba lagi.`, { cooldownMs: RATE_LIMIT_COOLDOWN_MS, reason: 'rate limit' })
        const timedOut = code === CODE.timedOut
        return failSession(session, timedOut
            ? `⌛ Waktu pairing untuk *${session.number}* habis. Jalankan .jadibot lagi untuk kode baru.`
            : `❌ Koneksi terputus sebelum pairing *${session.number}* selesai. Jalankan .jadibot lagi.`, { reason: 'closed during pairing' })
    }

    // Error sementara pada sesi yang sudah linked → backoff, TIDAK menghapus kredensial.
    session.retries += 1
    if (session.retries > MAX_RECONNECT_RETRIES) {
        await stopSession(session.ownerJid, { wipe: false, logout: false, reason: 'max retries exceeded' })
        await sendPrivate(session, session.requesterJid, `❌ Jadibot *${session.number}* gagal tersambung kembali setelah beberapa percobaan. Sesi dihentikan (data login tidak dihapus). Jalankan .jadibot untuk mencoba lagi.`)
        return
    }
    const delay = rateLimited
        ? timing.rateLimitBackoffMs
        : Math.min(timing.reconnectBaseMs * 2 ** (session.retries - 1), timing.reconnectMaxMs)
    console.log(`[jadibot] reconnect ${session.number} #${session.retries} dalam ${delay}ms (kode ${code ?? '-'})`)
    scheduleReconnect(session, delay)
}

async function connectSocket(session) {
    if (registry().get(session.ownerJid) !== session || session.status === 'stopping') return
    const { state, saveCreds } = await useMultiFileAuthState(session.folder)
    session.saveCreds = saveCreds
    // Status linked yang otoritatif berasal dari auth state, bukan dari isCredsValid().
    const registered = state.creds?.registered === true

    let version
    try { ({ version } = await fetchLatestBaileysVersion()) } catch (e) { console.error('[jadibot] fetchLatestBaileysVersion gagal:', e?.message) }

    // Import handler SEBELUM socket dibuat: setelah makeWASocket() tidak ada lagi await sampai
    // seluruh listener terpasang, sehingga tidak ada event awal (qr/close) yang terlewat.
    const handlerModule = await import('../handler.js')
    if (registry().get(session.ownerJid) !== session || session.status === 'stopping') return

    const connectionOptions = {
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino().child({ level: 'fatal', stream: 'store' }))
        },
        ...(version ? { version } : {}),
        logger: pino({ level: 'silent' }),
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        generateHighQualityLinkPreview: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        // false: bot tidak menandai "online" saat connect, agar HP nomor target tetap
        // menerima notifikasi native WhatsApp (online di perangkat lain menekannya).
        markOnlineOnConnect: false,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 30000,
        retryRequestDelayMs: 250,
        maxMsgRetryCount: 5
    }

    const conn = makeWASocket(connectionOptions)

    if (registry().get(session.ownerJid) !== session || session.status === 'stopping') {
        teardownSocket(conn)                                 // sesi di-stop selagi menunggu
        return
    }

    conn.isJadibot = true
    conn.jadibotOwner = session.ownerJid                     // hanya manajemen sesi, BUKAN hak owner
    conn.jadibotNumber = session.number
    conn.isJadibotOwnerSession = session.isOwnerSession      // dari global.owner (config.js)
    conn.prefix = global.prefix
    restoreSelfMode(conn)                                    // mode self/public milik instance ini

    const mc = getMain(session)
    conn.welcome = mc?.welcome; conn.bye = mc?.bye; conn.spromote = mc?.spromote
    conn.sdemote = mc?.sdemote; conn.sDesc = mc?.sDesc; conn.sSubject = mc?.sSubject
    conn.handler = handlerModule.handler.bind(conn)
    conn.participantsUpdate = handlerModule.participantsUpdate.bind(conn)
    conn.groupsUpdate = handlerModule.groupsUpdate.bind(conn)
    conn.onDelete = handlerModule.deleteUpdate.bind(conn)

    session.conn = conn
    session.status = registered || session.pairing.done ? 'connecting' : 'pairing'

    conn.ev.on('creds.update', saveCreds)
    conn.ev.on('messages.upsert', conn.handler)
    conn.ev.on('group-participants.update', conn.participantsUpdate)
    conn.ev.on('groups.update', conn.groupsUpdate)
    conn.ev.on('message.delete', conn.onDelete)
    conn.ev.on('call', async (calls) => {
        for (const call of calls) {
            const settings = global.db.data.settings?.[conn.user?.jid]
            if (call.status === 'offer' && settings?.anticall) {
                await conn.rejectCall(call.id, call.from).catch(() => {})
            }
        }
    })
    conn.ev.on('connection.update', async (update) => {
        if (session.conn !== conn || session.status === 'stopping') return   // socket usang
        try {
            if (update.connection === 'open') await onOpen(session, conn)
            else if (update.connection === 'close') await onClose(session, conn, update.lastDisconnect)
        } catch (e) {
            console.error('[jadibot] error connection.update:', e?.message)
        }
    })

    // Pairing hanya bila auth state BELUM registered dan belum pernah selesai di sesi ini.
    if (!registered && !session.pairing.done) {
        session.pairing.active = true
        session.pendingSuccessNotice = true
        session.pairingRun = runPairing(session, conn)       // menangani error sendiri
    }
}

/**
 * Memulai (atau memulihkan) sesi jadibot.
 * @param {object} o
 * @param {string} o.ownerJid     JID pemilik sesi (kunci registry)
 * @param {string} o.number       nomor target yang dipasangkan
 * @param {object} [o.mainConn]   koneksi utama (cadangan; notifikasi memakai global.conn)
 * @param {string} [o.requesterJid] JID peminta (default ownerJid) — penerima status privat
 * @param {boolean} [o.isResume]
 */
async function startSession({ ownerJid, number, mainConn, requesterJid, isResume = false }) {
    ensureDbShape()
    const norm = normalizePhoneNumber(number)
    if (!norm.ok) throw new Error(norm.message)
    const cleanNum = norm.number
    if (!ownerJid || !/@s\.whatsapp\.net$/.test(ownerJid)) throw new Error('Pemilik sesi harus berupa chat pribadi.')

    // ── Semua pemeriksaan + registrasi dilakukan SINKRON sebelum await pertama (anti race) ──
    const mine = getSessionByOwner(ownerJid)
    if (mine && mine.status !== 'stopping') throw new Error(`Kamu sudah memiliki sesi jadibot (status: ${mine.status}). Hentikan dulu dengan .stopjadibot`)
    const busy = findSessionByNumber(cleanNum)
    if (busy) throw new Error(`Nomor ${cleanNum} sedang diproses/aktif sebagai jadibot.`)
    if (registry().size >= MAX_CONCURRENT_SESSIONS) throw new Error('Batas maksimum sesi jadibot aktif tercapai. Coba lagi nanti.')
    if (!isResume) {
        const until = pairingCooldowns.get(cleanNum) || 0
        if (until > Date.now()) throw new Error(`Nomor ${cleanNum} sedang dibatasi (rate limit). Coba lagi dalam ${Math.ceil((until - Date.now()) / 60000)} menit.`)
        const gap = (lastPairingAt.get(cleanNum) || 0) + MIN_PAIRING_GAP_MS - Date.now()
        if (gap > 0) throw new Error(`Terlalu cepat. Tunggu ${Math.ceil(gap / 1000)} detik sebelum meminta pairing lagi.`)
    }

    const isOwnerSession = isRegisteredOwnerNumber(cleanNum)   // dari config.js, bukan pembuat sesi
    const folder = sessionFolder(cleanNum, isOwnerSession)
    const existing = findExistingSessionFolder(cleanNum)
    if (existing && existing.folder !== folder && !fs.existsSync(folder)) {
        fs.mkdirSync(path.dirname(folder), { recursive: true })
        fs.renameSync(existing.folder, folder)
        console.log(`[jadibot] memindahkan sesi ${cleanNum} ke ${isOwnerSession ? 'owner_jadibot' : 'user_jadibot'} (sesuai config.js)`)
    }
    const createdFolder = !fs.existsSync(folder)
    fs.mkdirSync(folder, { recursive: true })

    const session = {
        ownerJid,
        requesterJid: requesterJid || ownerJid,
        number: cleanNum,
        targetJid: `${cleanNum}@s.whatsapp.net`,
        folder,
        isOwnerSession,
        isResume,
        mainConn,
        conn: null,
        status: 'starting',
        startedAt: Date.now(),
        retries: 0,
        restarts: 0,
        pairing: { active: false, codeDelivered: false, done: false },
        pendingSuccessNotice: !isResume,
        reconnectTimer: null,
        pairingTimer: null
    }
    registry().set(ownerJid, session)

    try {
        await connectSocket(session)
    } catch (e) {
        // Rollback: socket, timer, registry. Folder dihapus hanya jika baru dibuat / belum linked.
        const keep = !createdFolder && isCredsRegistered(folder)
        if (registry().get(ownerJid) === session) await stopSession(ownerJid, { wipe: !keep, logout: false, reason: 'start failed' })
        throw e
    }
    return session
}

/**
 * Memulihkan sesi yang tersimpan setelah restart (dipanggil main.js sekali setelah koneksi utama open).
 * Hanya sesi yang creds-nya registered:true yang dipulihkan; sisanya hanya dibuang dari DB.
 */
async function resumeSessions(mainConn) {
    ensureDbShape()
    const entries = Object.entries(global.db.data.jadibot || {})
    for (const [ownerJid, info] of entries) {
        const found = info?.number ? findExistingSessionFolder(info.number) : null
        if (!found || !isCredsRegistered(found.folder)) {
            delete global.db.data.jadibot[ownerJid]
            continue
        }
        try {
            await startSession({ ownerJid, number: info.number, mainConn, isResume: true })
        } catch (e) {
            console.error('[jadibot] gagal resume sesi', info.number, e?.message)
            delete global.db.data.jadibot[ownerJid]
        }
        await new Promise(r => setTimeout(r, timing.resumeGapMs))   // jeda antar sesi
    }
}

function listActiveSessions() {
    return [...registry().entries()].map(([ownerJid, session]) => ({
        ownerJid,
        number: session.number,
        status: session.status,
        startedAt: session.startedAt,
        connected: session.status === 'connected',
        botJid: session.conn?.user?.id || null,
        isOwnerSession: !!session.isOwnerSession,
        isSelfMode: session.conn?.isSelfMode === true
    }))
}

// Hanya untuk pengujian: mengatur ulang timing backoff.
function __setTimingForTests(t) { Object.assign(timing, t) }
function __resetCooldownsForTests() { pairingCooldowns.clear(); lastPairingAt.clear() }

export {
    startSession,
    stopSession,
    resumeSessions,
    listActiveSessions,
    getSessionByOwner,
    findSessionByNumber,
    hasActiveSession,
    sanitizeNumber,
    wipeSessionFolder,
    isCredsValid,
    isCredsRegistered,
    sessionFolder,
    findExistingSessionFolder,
    isRegisteredOwnerNumber,
    rootForNumber,
    SESSIONS_ROOT,
    OWNER_SESSIONS_ROOT,
    USER_SESSIONS_ROOT,
    __setTimingForTests,
    __resetCooldownsForTests
}
