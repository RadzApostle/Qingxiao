/*
 * plugins/jadibot.js
 *
 * .jadibot [nomor]  — menjadikan nomor WhatsApp sebagai sub-bot lewat pairing code.
 *
 * Aturan privasi & keamanan:
 *  - Kode pairing HANYA dikirim lewat DM ke nomor target (lib/jadibot.js menolak JID grup).
 *  - Dari grup: hanya ada pemberitahuan umum tanpa kode.
 *  - Tanpa argumen → target = nomor pengirim. Nomor lain hanya boleh dipasangkan oleh OWNER;
 *    pengguna biasa harus menjalankan .jadibot dari chat pribadi nomor yang bersangkutan.
 *  - Jadibot tidak dapat dijalankan dari dalam sesi jadibot lain.
 */

import {
    startSession,
    stopSession,
    listActiveSessions,
    getSessionByOwner,
    hasActiveSession,
    findSessionByNumber,
    sanitizeNumber,
    wipeSessionFolder,
    findExistingSessionFolder,
    isRegisteredOwnerNumber
} from '../lib/jadibot.js'
import { normalizePhoneNumber } from '../lib/pairing.js'

const dm = async (conn, jid, text) => {
    try { await conn.sendMessage(jid, { text }); return true } catch { return false }
}

const handler = async (m, { conn, command, args, text, isOwner }) => {
    const sub = (args[0] || '').toLowerCase()

    if (command === 'jadibot' || command === 'startjadibot') {
        if (sub === 'stop') return stopHandler(m, conn)
        if (sub === 'status') return statusHandler(m, conn)
        if (sub === 'list') return listHandler(m, conn, isOwner)

        if (conn.isJadibot) return m.reply('⚠️ Jadibot tidak dapat dijalankan dari dalam sesi jadibot. Gunakan bot utama.')

        const requesterNum = sanitizeNumber(m.sender.split('@')[0])
        const raw = (text || '').trim()
        const norm = normalizePhoneNumber(raw || requesterNum)
        if (!norm.ok) {
            return m.reply(`❌ ${norm.message}\n\nContoh: .jadibot 628123456789\nTanpa nomor, bot memakai nomor WhatsApp kamu sendiri.`)
        }
        const number = norm.number

        // Otorisasi: nomor orang lain hanya boleh dipasangkan owner.
        if (number !== requesterNum && !isOwner) {
            return m.reply('🔒 Kamu hanya bisa menjadikan *nomor kamu sendiri* sebagai jadibot. Minta pemilik nomor menjalankan .jadibot dari chat pribadinya.')
        }

        const mine = getSessionByOwner(m.sender)
        if (mine && hasActiveSession(m.sender)) {
            return m.reply(`⚠️ Kamu sudah punya sesi jadibot (status: ${mine.status}). Gunakan *.stopjadibot* dulu.`)
        }
        if (findSessionByNumber(number)) {
            return m.reply(`⚠️ Nomor ${number} sedang diproses/aktif sebagai jadibot.`)
        }

        const accessNote = isRegisteredOwnerNumber(number)
            ? '👑 Nomor ini terdaftar sebagai *Owner* → sesi memiliki hak akses owner (owner_jadibot).'
            : 'ℹ️ Nomor ini bukan Owner terdaftar → sesi berjalan sebagai pengguna biasa (user_jadibot).'
        const prep = `⏳ Menyiapkan pairing untuk *${number}*...\n\n${accessNote}\n\n` +
            (number === requesterNum
                ? 'Kode pairing akan dikirim ke chat pribadi ini dalam beberapa detik.'
                : 'Kode pairing akan dikirim secara pribadi ke nomor target.')

        // Status SELALU lewat chat pribadi. Di grup: pemberitahuan umum tanpa kode.
        if (m.isGroup) {
            const ok = await dm(conn, m.sender, prep)
            if (!ok) return m.reply('⚠️ Bot tidak bisa mengirim pesan pribadi ke kamu. Chat bot secara pribadi lalu jalankan .jadibot di sana.')
            await m.reply('📩 Instruksi pairing dikirim secara pribadi. (Kode tidak pernah dikirim ke grup.)')
        } else {
            await m.reply(prep)
        }

        try {
            await startSession({ ownerJid: m.sender, requesterJid: m.sender, number, mainConn: conn })
        } catch (e) {
            const msg = `❌ Gagal membuat sesi jadibot: ${e.message || e}`
            if (m.isGroup) await dm(conn, m.sender, msg)
            else await m.reply(msg)
        }
        return
    }

    if (command === 'stopjadibot') return stopHandler(m, conn)
    if (command === 'statusjadibot') return statusHandler(m, conn)
    if (command === 'listjadibot') return listHandler(m, conn, isOwner)

    if (command === 'delsesijadibot') {
        if (!isOwner) return m.reply('🔒 Khusus untuk Owner Bot!')
        const norm = normalizePhoneNumber(text)
        if (!norm.ok) return m.reply('Format: delsesijadibot 628123456789')
        const number = norm.number

        const active = listActiveSessions().find(s => s.number === number)
        if (active) {
            await stopSession(active.ownerJid, { wipe: true, reason: 'force cleared by owner' })
            return m.reply(`✅ Sesi aktif untuk *${number}* dihentikan dan datanya dihapus.`)
        }
        const found = findExistingSessionFolder(number)
        if (!found) return m.reply('ℹ️ Tidak ditemukan sesi (aktif maupun tersimpan) untuk nomor tersebut.')
        wipeSessionFolder(number, found.isOwnerSession)
        return m.reply(`✅ Data sesi tersimpan untuk *${number}* telah dihapus.`)
    }
}

async function stopHandler(m, conn) {
    const session = getSessionByOwner(m.sender)
    if (!session) return m.reply('ℹ️ Kamu tidak memiliki sesi jadibot yang aktif.')
    await m.reply('⏳ Menghentikan sesi jadibot kamu...')
    await stopSession(m.sender, { wipe: true, reason: 'stopped by user' })
    return m.reply('✅ Sesi jadibot kamu telah dihentikan dan datanya dihapus.')
}

async function statusHandler(m, conn) {
    const session = getSessionByOwner(m.sender)
    if (!session) return m.reply('ℹ️ Kamu tidak memiliki sesi jadibot yang aktif.\n\nKetik *.jadibot* untuk membuat sesi baru.')

    const statusLabel = {
        starting: '🟡 Memulai...',
        pairing: '🟠 Menunggu pairing (cek kode di chat pribadi)',
        connecting: '🟡 Menghubungkan...',
        connected: '🟢 Terhubung',
        reconnecting: '🔴 Terputus (mencoba menyambung ulang)',
        stopping: '⚪ Sedang dihentikan'
    }[session.status] || session.status

    const uptime = session.startedAt ? Math.floor((Date.now() - session.startedAt) / 1000) : 0
    const botJid = session.conn?.user?.id
    const accessLabel = session.isOwnerSession ? '👑 Owner (owner_jadibot)' : '👤 User biasa (user_jadibot)'
    const mode = session.conn?.isSelfMode ? 'SELF' : 'PUBLIC'

    return m.reply(
        `*STATUS JADIBOT KAMU*\n\n` +
        `• Nomor: ${session.number}\n` +
        `• Status: ${statusLabel}\n` +
        `• Mode: ${mode}\n` +
        `• Akses: ${accessLabel}\n` +
        `• Berjalan selama: ${uptime}s\n` +
        (botJid ? `• Bot JID: ${botJid.split('@')[0]}\n` : '')
    )
}

async function listHandler(m, conn, isOwner) {
    if (!isOwner) return m.reply('🔒 Khusus untuk Owner Bot!')
    const sessions = listActiveSessions()
    if (!sessions.length) return m.reply('ℹ️ Tidak ada sesi jadibot yang aktif saat ini.')

    let out = `*DAFTAR JADIBOT AKTIF (${sessions.length})*\n\n`
    const mentions = []
    sessions.forEach((s, i) => {
        const emoji = s.status === 'connected' ? '🟢' : (s.status === 'pairing' || s.status === 'connecting' || s.status === 'starting') ? '🟡' : '🔴'
        const tag = s.isOwnerSession ? '👑 owner_jadibot' : '👤 user_jadibot'
        out += `${i + 1}. ${emoji} ${s.number} [${tag}] ${s.isSelfMode ? 'SELF' : 'PUBLIC'} — oleh: @${s.ownerJid.split('@')[0]}\n`
        mentions.push(s.ownerJid)
    })
    return conn.sendMessage(m.chat, { text: out.trim(), mentions }, { quoted: m })
}

handler.help = [
    'jadibot [nomor]  (tanpa nomor = nomor kamu; nomor lain: khusus owner)',
    'jadibot stop',
    'jadibot status',
    'jadibot list',
    'stopjadibot',
    'statusjadibot',
    'listjadibot',
    'delsesijadibot <nomor>'
]
handler.tags = ['tools']
handler.command = /^(jadibot|startjadibot|stopjadibot|statusjadibot|listjadibot|delsesijadibot)$/i
handler.premium = false

export default handler
