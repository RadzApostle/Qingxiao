// Pengujian otomatis (MOCK) untuk pairing Jadibot + mode self/public per instance.
// Jalankan: npm run test:jadibot
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'

process.env.JADIBOT_SESSIONS_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'jb-test-'))
global.__filename = (u) => fileURLToPath(u)
global.owner = [['6288294268470', 'Owner', true]]
global.mods = []
global.prefix = /^[./]/
global.opts = {}
global.pairingCustomCode = 'QINGXIAO'
global.db = { data: { jadibot: {}, settings: {}, users: {}, chats: {} } }
const sent = []
const failFor = new Set()
global.conn = {
  async sendMessage(jid, c) { if (failFor.has(jid)) throw new Error('send failed'); sent.push({ jid, text: c.text }) },
  async onWhatsApp(j) { return [{ jid: j, exists: true }] }
}

const J = await import('../../lib/jadibot.js')
const P = await import('../../lib/pairing.js')
const M = await import('../../lib/selfmode.js')
const H = await import('../../handler.js')           // handler.js ASLI (dependency di-stub)
const jadibotPlugin = (await import('../../plugins/jadibot.js')).default
const selfPlugin = (await import('../../plugins/self-public.js')).default
const { sockets, control } = await import('./stubs/simple.mjs')

const ROOT = process.env.JADIBOT_SESSIONS_ROOT
J.__setTimingForTests({ reconnectBaseMs: 5, reconnectMaxMs: 10, restartDelayMs: 5, rateLimitBackoffMs: 5, resumeGapMs: 5 })

const PN = (n) => `${n}@s.whatsapp.net`
const settle = (ms = 40) => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, ms = 2000) {
  const t = Date.now()
  while (Date.now() - t < ms) { if (fn()) return true; await settle(5) }
  throw new Error('waitFor timeout')
}
const lastSock = () => sockets[sockets.length - 1]
const ready = (s) => s.ev.emit('connection.update', { qr: 'qr' })
const openSock = (s, num) => { if (!s.user) s.user = { id: `${num}:7@s.whatsapp.net` }; s.ev.emit('connection.update', { connection: 'open' }) }
const closeSock = (s, code, message = 'x') => s.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: Object.assign(new Error(message), { output: { statusCode: code } }) } })
const listeners = (s) => s.ev.eventNames().reduce((a, n) => a + s.ev.listenerCount(n), 0)
const registryEmpty = () => global.jadibotSessions.size === 0
const folderOf = (num) => J.sessionFolder(num)
function writeCreds(num, registered, extra = {}) {
  const f = folderOf(num); fs.mkdirSync(f, { recursive: true })
  fs.writeFileSync(path.join(f, 'creds.json'), JSON.stringify({ noiseKey: { k: 1 }, signedIdentityKey: { k: 1 }, registered, ...extra }))
  return f
}
async function reset() {
  for (const s of [...global.jadibotSessions.values()]) { s.status = 'stopping'; clearTimeout(s.reconnectTimer); clearTimeout(s.pairingTimer) }
  for (const s of sockets) { try { s.ev.removeAllListeners() } catch {} }
  global.jadibotSessions.clear()
  sent.length = 0; sockets.length = 0; failFor.clear()
  global.db.data = { jadibot: {}, settings: {}, users: {}, chats: {} }
  global.opts = {}; global.pairingCustomCode = 'QINGXIAO'
  control.requestPairingCode = null
  J.__resetCooldownsForTests()
  fs.rmSync(ROOT, { recursive: true, force: true })
  for (const d of ['owner_jadibot', 'user_jadibot']) fs.mkdirSync(path.join(ROOT, d), { recursive: true })
  await settle(10)
}
const startUser = (num, extra = {}) => J.startSession({ ownerJid: PN(num), number: num, mainConn: global.conn, ...extra })
async function connectedSession(num, ownerJid = PN(num)) {
  writeCreds(num, true)
  const session = await J.startSession({ ownerJid, number: num, mainConn: global.conn })
  openSock(session.conn, num)
  await settle()
  return session
}

// ───────────────────────── Normalisasi & konfigurasi ─────────────────────────
test('normalizePhoneNumber: format valid & invalid', async () => {
  const ok = { '6281234567890': '6281234567890', '+62 812-3456-7890': '6281234567890', '(62) 812 3456 7890': '6281234567890', '628123456789@s.whatsapp.net': '628123456789', '628123456789:12@s.whatsapp.net': '628123456789' }
  for (const [i, n] of Object.entries(ok)) { const r = P.normalizePhoneNumber(i); assert.equal(r.ok, true, i); assert.equal(r.number, n) }
  const bad = { '': 'empty', '   ': 'empty', '12345': 'too_short', '1234567890123456': 'too_long', '120363025@g.us': 'not_a_phone', '120363025-1234@g.us': 'not_a_phone', '123@lid': 'not_a_phone', '081234567890': 'local_format', 'abc': 'invalid_chars', 'status@broadcast': 'not_a_phone' }
  for (const [i, e] of Object.entries(bad)) { const r = P.normalizePhoneNumber(i); assert.equal(r.ok, false, i); assert.equal(r.error, e, i) }
  assert.equal(P.normalizePhoneNumber(undefined).ok, false)
  assert.equal(P.normalizePhoneNumber(null).ok, false)
})

test('getConfiguredPairingCode: QINGXIAO valid (8 char), format lain ditolak', () => {
  global.pairingCustomCode = 'QINGXIAO'; assert.equal(P.getConfiguredPairingCode().code, 'QINGXIAO')
  global.pairingCustomCode = 'qingxiao'; assert.equal(P.getConfiguredPairingCode().code, 'QINGXIAO')
  global.pairingCustomCode = 'SHORT'; assert.equal(P.getConfiguredPairingCode().reason, 'invalid_format')
  global.pairingCustomCode = ''; assert.equal(P.getConfiguredPairingCode().reason, 'not_configured')
  global.pairingCustomCode = 'QINGXIAO'
})

test('classifyPairingError membedakan rate limit / koneksi / kode invalid', () => {
  assert.equal(P.classifyPairingError({ output: { statusCode: 429 } }), 'rate_limit')
  assert.equal(P.classifyPairingError(new Error('Too many requests')), 'rate_limit')
  assert.equal(P.classifyPairingError(new Error('Connection Closed')), 'connection')
  assert.equal(P.classifyPairingError(new Error('invalid pairing code format')), 'invalid_code')
  assert.equal(P.classifyPairingError(new Error('???')), 'unknown')
})

// ───────────────────────── Status kredensial & pairing sekali ─────────────────────────
test('creds berisi key tapi registered:false → tetap minta pairing TEPAT SEKALI dengan QINGXIAO', async () => {
  await reset()
  const num = '628111000001'
  const f = writeCreds(num, false)
  assert.equal(J.isCredsValid(f), true)                    // struktur valid...
  assert.equal(J.isCredsRegistered(f), false)              // ...tetapi belum linked
  await startUser(num)
  const s = lastSock()
  assert.equal(s.opts.markOnlineOnConnect, false)
  ready(s); ready(s); ready(s)                              // qr berulang tidak boleh memicu request ganda
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  await settle()
  assert.equal(s.calls.pairing.length, 1)
  assert.deepEqual(s.calls.pairing[0], [num, 'QINGXIAO'])
  const dms = sent.filter(m => m.jid === PN(num))
  assert.equal(dms.length, 1)                              // target == peminta → satu pesan privat
  assert.match(dms[0].text, /QING-XIAO/)
  assert.match(dms[0].text, /Tautkan dengan nomor telepon/)
  assert.equal(J.getSessionByOwner(PN(num)).status, 'pairing')
})

test('creds registered:true → TIDAK meminta pairing baru', async () => {
  await reset()
  const num = '628111000002'
  writeCreds(num, true)
  await startUser(num)
  ready(lastSock()); await settle(80)
  assert.equal(lastSock().calls.pairing.length, 0)
  assert.equal(J.getSessionByOwner(PN(num)).status, 'connecting')
})

test('error requestPairingCode tidak ditelan: peminta diberi tahu, registry/DB/listener/folder bersih', async () => {
  await reset()
  const num = '628111000003'
  control.requestPairingCode = async () => { throw new Error('boom unknown') }
  await startUser(num)
  const s = lastSock(); ready(s)
  await waitFor(registryEmpty)
  assert.equal(s.calls.pairing.length, 1)                  // tidak di-retry
  assert.ok(sent.some(m => m.jid === PN(num) && /boom unknown/.test(m.text)))
  assert.deepEqual(global.db.data.jadibot, {})
  assert.equal(listeners(s), 0); assert.equal(s.ws.closed, true)
  assert.equal(fs.existsSync(folderOf(num)), false)
})

test('rate limit: tidak retry agresif, cooldown mencegah request baru', async () => {
  await reset()
  const num = '628111000004'
  control.requestPairingCode = async () => { throw Object.assign(new Error('rate-overlimit'), { output: { statusCode: 429 } }) }
  await startUser(num); ready(lastSock())
  await waitFor(registryEmpty)
  assert.ok(sent.some(m => /rate limit/i.test(m.text)))
  await assert.rejects(() => startUser(num), /dibatasi|rate limit/i)
  assert.equal(sockets.reduce((a, s) => a + s.calls.pairing.length, 0), 1)
})

test('kode TIDAK PERNAH dikirim ke JID grup (requester grup ditolak keras)', async () => {
  await reset()
  const num = '628111000005'
  await assert.rejects(() => J.startSession({ ownerJid: '120363111@g.us', number: num, mainConn: global.conn }), /chat pribadi/)
  await startUser(num, { requesterJid: '120363111@g.us' })
  ready(lastSock())
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  await settle()
  assert.equal(sent.some(m => m.jid.endsWith('@g.us')), false)
  assert.equal(sent.filter(m => m.text.includes('QING-XIAO')).every(m => m.jid === PN(num)), true)
})

test('DM ke target gagal → peminta diberi tahu privat, kode tidak bocor, sesi dibersihkan', async () => {
  await reset()
  const requester = '628222000001', target = '628111000006'
  failFor.add(PN(target))
  await J.startSession({ ownerJid: PN(requester), requesterJid: PN(requester), number: target, mainConn: global.conn })
  ready(lastSock())
  await waitFor(registryEmpty)
  assert.equal(sent.some(m => /QING|XIAO/.test(m.text)), false)
  assert.ok(sent.some(m => m.jid === PN(requester) && /dibatalkan/.test(m.text)))
  assert.equal(sent.some(m => m.jid.endsWith('@g.us')), false)
})

test('target ≠ peminta: target menerima kode, peminta hanya status tanpa kode', async () => {
  await reset()
  const requester = '6288294268470', target = '628111000007'
  await J.startSession({ ownerJid: PN(requester), requesterJid: PN(requester), number: target, mainConn: global.conn })
  ready(lastSock())
  await waitFor(() => sent.filter(m => m.jid === PN(requester)).length === 1)
  const toTarget = sent.find(m => m.jid === PN(target)); const toReq = sent.find(m => m.jid === PN(requester))
  assert.match(toTarget.text, /QING-XIAO/)
  assert.doesNotMatch(toReq.text, /QING|XIAO/)
})

// ───────────────────────── Duplikasi, open, close, stop, resume ─────────────────────────
test('duplikasi: command ganda / status pairing / nomor sama oleh pemilik lain ditolak', async () => {
  await reset()
  const num = '628111000008'
  const r = await Promise.allSettled([startUser(num), startUser(num)])
  assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(sockets.length, 1)
  await assert.rejects(() => startUser(num), /sesi jadibot/)                                       // status pairing/starting
  await assert.rejects(() => J.startSession({ ownerJid: PN('628333'+'000001'), number: num, mainConn: global.conn }), /sedang diproses/)
  assert.equal(J.hasActiveSession(PN(num)), true)
  await J.stopSession(PN(num), { wipe: true })
  assert.equal(J.hasActiveSession(PN(num)), false)
  await settle(); sockets.length = 0; J.__resetCooldownsForTests()
  await startUser(num); assert.equal(sockets.length, 1)                                           // boleh mulai lagi
})

test('open: status connected, DB tersimpan, notifikasi sukses sekali walau event berulang', async () => {
  await reset()
  const num = '628111000009'
  writeCreds(num, true)
  await startUser(num)
  const s = lastSock(); openSock(s, num); openSock(s, num); openSock(s, num); await settle()
  assert.equal(sent.filter(m => /berhasil terhubung/.test(m.text)).length, 1)
  assert.equal(J.getSessionByOwner(PN(num)).status, 'connected')
  assert.equal(global.db.data.jadibot[PN(num)].number, num)
  assert.equal(s.user.jid, PN(num + ':7').replace(':7', ''))
})

test('alur pairing penuh: kode → restartRequired(515) → socket baru tanpa pairing ulang → open sukses 1x', async () => {
  await reset()
  const num = '628111000010'
  await startUser(num)
  const s1 = lastSock(); ready(s1)
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  s1.authState.creds.registered = true                     // simulasi: pengguna memasukkan kode
  closeSock(s1, 515)
  await waitFor(() => sockets.length === 2)
  const s2 = lastSock()
  assert.equal(listeners(s1), 0); assert.equal(s1.ws.closed, true)
  ready(s2); await settle(60)
  assert.equal(s2.calls.pairing.length, 0)                 // tidak minta kode lagi
  openSock(s2, num); openSock(s2, num); await settle()
  assert.equal(sent.filter(m => /berhasil terhubung/.test(m.text)).length, 1)
  assert.equal(J.getSessionByOwner(PN(num)).status, 'connected')
})

test('close: loggedOut & badSession → hapus sesi; connectionReplaced → simpan kredensial', async () => {
  for (const [code, wiped] of [[401, true], [500, true], [440, false]]) {
    await reset()
    const num = '628111000011'
    const session = await connectedSession(num)
    closeSock(session.conn, code); await waitFor(registryEmpty)
    assert.equal(fs.existsSync(folderOf(num)), !wiped, `code ${code}`)
    assert.deepEqual(global.db.data.jadibot, {})
    assert.ok(sent.some(m => m.jid === PN(num) && /Jadibot|Sesi/i.test(m.text)))
  }
})

test('close sementara (428/rate limit): reconnect backoff tanpa menghapus kredensial; stop setelah batas retry', async () => {
  await reset()
  const num = '628111000012'
  const session = await connectedSession(num)
  const first = session.conn
  closeSock(first, 428)
  await waitFor(() => sockets.length === 2)
  assert.equal(listeners(first), 0)
  assert.equal(fs.existsSync(folderOf(num)), true)
  for (let i = 2; i <= 5; i++) { closeSock(lastSock(), i === 3 ? 429 : 428); await waitFor(() => sockets.length === i + 1) }
  closeSock(lastSock(), 428)                               // retry ke-6 → berhenti
  await waitFor(registryEmpty)
  assert.equal(fs.existsSync(folderOf(num)), true)         // kredensial valid tidak dihapus
  assert.ok(sent.some(m => /gagal tersambung kembali/.test(m.text)))
})

test('close saat pairing (sebelum terhubung) → gagal bersih, tanpa reconnect', async () => {
  await reset()
  const num = '628111000013'
  await startUser(num); const s = lastSock(); ready(s)
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  closeSock(s, 408)
  await waitFor(registryEmpty)
  assert.equal(sockets.length, 1)
  assert.ok(sent.some(m => /Waktu pairing/.test(m.text)))
  assert.equal(fs.existsSync(folderOf(num)), false)
})

test('stop: logout (registered), listener/ws/registry/DB/folder bersih; stop tanpa wipe menyimpan folder', async () => {
  await reset()
  const num = '628111000014'
  const session = await connectedSession(num); const s = session.conn
  await J.stopSession(PN(num), { wipe: true, reason: 'test' })
  assert.equal(s.calls.logout, 1); assert.equal(listeners(s), 0); assert.equal(s.ws.closed, true)
  assert.ok(registryEmpty()); assert.deepEqual(global.db.data.jadibot, {}); assert.equal(fs.existsSync(folderOf(num)), false)
  const num2 = '628111000015'
  await connectedSession(num2); await J.stopSession(PN(num2), { wipe: false, logout: false })
  assert.equal(fs.existsSync(folderOf(num2)), true)
})

test('resume: hanya registered:true dipulihkan tanpa pairing; entri stale dibuang', async () => {
  await reset()
  writeCreds('628111000016', true); writeCreds('628111000017', false)
  global.db.data.jadibot = {
    [PN('628111000016')]: { number: '628111000016' },
    [PN('628111000017')]: { number: '628111000017' },
    [PN('628111000018')]: { number: '628111000018' }
  }
  await J.resumeSessions(global.conn)
  assert.equal(sockets.length, 1)
  assert.equal(sockets[0].calls.pairing.length, 0)
  assert.deepEqual(Object.keys(global.db.data.jadibot), [PN('628111000016')])
  assert.equal(J.getSessionByOwner(PN('628111000016')).status, 'connecting')
  openSock(sockets[0], '628111000016'); await settle()
  assert.equal(sent.length, 0)                              // resume tidak mengirim notifikasi sukses
})

// ───────────────────────── Custom pairing code ─────────────────────────
test('custom code ditolak → fallback otomatis EKSPLISIT (2 panggilan, pengguna diberi tahu)', async () => {
  await reset()
  const num = '628111000019'
  control.requestPairingCode = async (n, c) => { if (c) throw new Error('invalid pairing code format'); return 'ZZZZ9999' }
  await startUser(num); const s = lastSock(); ready(s)
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  assert.deepEqual(s.calls.pairing, [[num, 'QINGXIAO'], [num, undefined]])
  const t = sent.find(m => m.text.includes('Kode:')).text
  assert.match(t, /ZZZZ-9999/); assert.match(t, /kode otomatis/); assert.doesNotMatch(t, /QING-XIAO/)
})

test('library mengembalikan kode berbeda → yang ditampilkan adalah kode library + catatan', async () => {
  await reset()
  const num = '628111000020'
  control.requestPairingCode = async () => 'WXYZ1234'
  await startUser(num); ready(lastSock())
  await waitFor(() => sent.some(m => m.text.includes('Kode:')))
  const t = sent[0].text
  assert.match(t, /WXYZ-1234/); assert.match(t, /berbeda/)
})

test('login utama: generatePairingCode meneruskan QINGXIAO; config kosong → kode otomatis', async () => {
  await reset()
  const mk = () => { const ev = new EventEmitter(); const c = { ev, ws: { isOpen: true }, calls: [], async requestPairingCode(n, code) { c.calls.push([n, code]); return code || 'AUTO1234' } }; setTimeout(() => ev.emit('connection.update', { qr: 'q' }), 10); return c }
  let c = mk(); let r = await P.generatePairingCode(c, '628123456789')
  assert.deepEqual(c.calls, [['628123456789', 'QINGXIAO']]); assert.equal(r.customApplied, true); assert.equal(r.formatted, 'QING-XIAO')
  global.pairingCustomCode = ''
  c = mk(); r = await P.generatePairingCode(c, '628123456789')
  assert.equal(c.calls[0][1], undefined); assert.equal(r.formatted, 'AUTO-1234')
  global.pairingCustomCode = 'QINGXIAO'
})

test('waitForSocketReady: qr / fallback ws open / close / timeout', async () => {
  const mk = (open) => ({ ev: new EventEmitter(), ws: { isOpen: open } })
  let c = mk(true); setTimeout(() => c.ev.emit('connection.update', { qr: 'x' }), 5); await P.waitForSocketReady(c)
  c = mk(true); await P.waitForSocketReady(c, { fallbackAfterMs: 30, pollMs: 5, timeoutMs: 500 })
  c = mk(false); setTimeout(() => c.ev.emit('connection.update', { connection: 'close' }), 5)
  await assert.rejects(() => P.waitForSocketReady(c), /ditutup/)
  c = mk(false); await assert.rejects(() => P.waitForSocketReady(c, { timeoutMs: 40, fallbackAfterMs: 20, pollMs: 5 }), /Timeout/)
  assert.equal(c.ev.listenerCount('connection.update'), 0)
})

test('inspectPairingCapabilities: tidak membocorkan rahasia, melaporkan flag push (stub: tidak ada)', async () => {
  await reset(); await startUser('628111000021')
  const caps = P.inspectPairingCapabilities(lastSock())
  assert.equal(caps.hasRequestPairingCode, true); assert.equal(caps.mentionsPushNotificationFlag, false)
})

// ───────────────────────── Plugin .jadibot ─────────────────────────
function pluginM(sender, chat = sender) { const replies = []; return { sender, chat, isGroup: chat.endsWith('@g.us'), replies, reply: async (t) => { replies.push(t) } } }
const runJadibot = (m, text, { isOwner = false, command = 'jadibot', conn = global.conn } = {}) =>
  jadibotPlugin(m, { conn, command, args: text ? text.split(' ') : [], text, isOwner })

test('plugin: dari GRUP kode tidak pernah ke grup; instruksi lewat DM', async () => {
  await reset()
  const num = '628111000022', group = '120363999@g.us'
  const m = pluginM(PN(num), group)
  await runJadibot(m, '')
  ready(lastSock())
  await waitFor(() => sent.some(x => x.text.includes('Kode:')))
  assert.equal(sent.some(x => x.jid === group), false)
  assert.equal(m.replies.some(t => /QING|XIAO|Kode:/.test(t)), false)
  assert.ok(m.replies.some(t => /dikirim secara pribadi/.test(t)))
  assert.equal(sent.find(x => x.text.includes('Kode:')).jid, PN(num))
})

test('plugin: DM ke peminta gagal di grup → batal, tidak ada sesi', async () => {
  await reset()
  const num = '628111000023'; failFor.add(PN(num))
  const m = pluginM(PN(num), '120363999@g.us'); await runJadibot(m, '')
  assert.ok(registryEmpty()); assert.equal(sockets.length, 0)
  assert.ok(m.replies.some(t => /tidak bisa mengirim pesan pribadi/.test(t)))
})

test('plugin: otorisasi target & validasi input', async () => {
  await reset()
  let m = pluginM(PN('628111000024')); await runJadibot(m, '628111000025')
  assert.match(m.replies.join(), /nomor kamu sendiri/); assert.equal(sockets.length, 0)
  for (const bad of ['120363025@g.us', '0812345', '12', 'abc']) { m = pluginM(PN('628111000024')); await runJadibot(m, bad); assert.match(m.replies.join(), /❌/); assert.equal(sockets.length, 0) }
  m = pluginM(PN('6288294268470')); await runJadibot(m, '628111000026', { isOwner: true })
  assert.equal(sockets.length, 1); assert.equal(J.getSessionByOwner(PN('6288294268470')).number, '628111000026')
  m = pluginM(PN('6288294268470')); await runJadibot(m, '628111000027', { isOwner: true })
  assert.match(m.replies.join(), /sudah punya sesi/)
  m = pluginM(PN('628111000024')); await runJadibot(m, '', { conn: { ...global.conn, isJadibot: true } })
  assert.match(m.replies.join(), /dalam sesi jadibot/)
})

// ───────────────────────── Mode self/public per instance (Skenario A–E) ─────────────────────────
const runSelf = async (conn, command, { sender, fromMe = false, isROwner = false }) => {
  const replies = []; const m = { sender, fromMe, chat: sender, reply: async (t) => { replies.push(t) } }
  global.dfail = (type) => replies.push(`DENIED:${type}`)
  await selfPlugin(m, { conn, command, isROwner }); return replies
}
const mainConn = { user: { jid: 'main@s.whatsapp.net' } }
async function twoJadibots() {
  const A = await connectedSession('628555000001'); const B = await connectedSession('628555000002')
  return { A, B, a: A.conn, b: B.conn }
}
const modes = (...c) => c.map(x => M.getSelfMode(x))

test('Skenario A: jadibot user .self/.public hanya mengubah instance itu', async () => {
  await reset(); const { a, b } = await twoJadibots()
  assert.deepEqual(modes(mainConn, a, b), [false, false, false])
  let r = await runSelf(a, 'self', { sender: PN('628555000001'), fromMe: true })
  assert.match(r[0], /Jadibot 628555000001 sekarang \*SELF\*/)
  assert.deepEqual(modes(mainConn, a, b), [false, true, false]); assert.equal(global.opts.self, undefined)
  r = await runSelf(a, 'public', { sender: PN('628555000001'), fromMe: true })
  assert.deepEqual(modes(mainConn, a, b), [false, false, false]); assert.match(r[0], /PUBLIC/)
  r = await runSelf(a, 'self', { sender: PN('628999000000') })                       // orang lain → ditolak
  assert.match(r[0], /Hanya pemilik/); assert.deepEqual(modes(mainConn, a, b), [false, false, false])
  r = await runSelf(a, 'self', { sender: PN('6288294268470'), isROwner: true })      // owner utama pun bukan pemilik instance ini
  assert.match(r[0], /Hanya pemilik/); assert.equal(M.getSelfMode(a), false)
})

test('Skenario B: jadibot bernomor OWNER — hanya dirinya berubah, status owner tetap', async () => {
  await reset(); const { a, b } = await twoJadibots()
  const O = await connectedSession('6288294268470'); const o = O.conn
  assert.equal(o.isJadibotOwnerSession, true); assert.equal(a.isJadibotOwnerSession, false)
  assert.ok(J.getSessionByOwner(PN('6288294268470')).folder.includes('owner_jadibot'))
  await runSelf(o, 'self', { sender: PN('6288294268470'), fromMe: true })
  assert.deepEqual(modes(mainConn, o, a, b), [false, true, false, false])
  assert.equal(o.isJadibotOwnerSession, true); assert.equal(a.isJadibotOwnerSession, false)
  await runSelf(o, 'public', { sender: PN('6288294268470'), fromMe: true })
  assert.deepEqual(modes(mainConn, o, a, b), [false, false, false, false])
})

test('Skenario C: bot utama .self/.public tidak memengaruhi jadibot', async () => {
  await reset(); const { a, b } = await twoJadibots()
  let r = await runSelf(mainConn, 'self', { sender: PN('6288294268470'), isROwner: true })
  assert.match(r[0], /Bot utama sekarang \*SELF\*/); assert.deepEqual(modes(mainConn, a, b), [true, false, false]); assert.equal(global.opts.self, true)
  await runSelf(mainConn, 'public', { sender: PN('6288294268470'), isROwner: true })
  assert.deepEqual(modes(mainConn, a, b), [false, false, false])
  r = await runSelf(mainConn, 'self', { sender: PN('628999000000'), isROwner: false })
  assert.deepEqual(r, ['DENIED:rowner']); assert.equal(M.getSelfMode(mainConn), false)
})

test('Skenario D: mode per instance bertahan setelah restart/resume', async () => {
  await reset(); const { a, b } = await twoJadibots()
  await runSelf(a, 'self', { sender: PN('628555000001'), fromMe: true })
  global.db.data = JSON.parse(JSON.stringify(global.db.data))                        // serialisasi DB seperti saat restart
  assert.equal(global.db.data.jadibotModes['628555000001'], 'self')
  for (const s of sockets) s.ev.removeAllListeners(); global.jadibotSessions.clear(); sockets.length = 0   // "proses mati"
  await J.resumeSessions(global.conn)
  assert.equal(sockets.length, 2)
  const ra = J.getSessionByOwner(PN('628555000001')).conn, rb = J.getSessionByOwner(PN('628555000002')).conn
  assert.deepEqual(modes(mainConn, ra, rb), [false, true, false])
})

test('Skenario E: participantsUpdate & groupsUpdate (handler.js ASLI) mengikuti mode instance masing-masing', async () => {
  await reset(); const { a, b } = await twoJadibots()
  const mk = (base) => { const c = Object.assign(base, { isInit: false, metaCalls: 0, replies: [] }); c.groupMetadata = async () => { c.metaCalls++; return null }; c.reply = async (id, t) => { c.replies.push(t) }; return c }
  const main = mk({ user: { jid: 'main@s.whatsapp.net' } }); mk(a); mk(b)
  global.db.data.chats['g1@g.us'] = { welcome: true, detect: true }
  const fire = async (c) => { await H.participantsUpdate.call(c, { id: 'g1@g.us', participants: ['x@s.whatsapp.net'], action: 'add' }).catch(() => {}); await H.groupsUpdate.call(c, [{ id: 'g1@g.us', desc: 'baru' }]) }
  const snap = () => [main, a, b].map(c => [c.metaCalls, c.replies.length])
  const run = async () => { for (const c of [main, a, b]) { c.metaCalls = 0; c.replies = []; await fire(c) } return snap() }

  M.setSelfMode(a, true)                                  // main PUBLIC, A SELF, B PUBLIC
  assert.deepEqual(await run(), [[1, 1], [0, 0], [1, 1]])
  M.setSelfMode(a, false); M.setSelfMode(main, true)      // main SELF, A PUBLIC, B PUBLIC
  assert.deepEqual(await run(), [[0, 0], [1, 1], [1, 1]])
  M.setSelfMode(main, false); M.setSelfMode(b, true)      // main PUBLIC, A PUBLIC, B SELF
  assert.deepEqual(await run(), [[1, 1], [1, 1], [0, 0]])
})

test.after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); setTimeout(() => process.exit(0), 50).unref?.() })
