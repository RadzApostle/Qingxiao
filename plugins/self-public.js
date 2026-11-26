import { getSelfMode, setSelfMode, instanceLabel } from '../lib/selfmode.js'

/*
 * .self / .public — mengubah mode HANYA pada koneksi yang menerima command.
 *  - Bot utama : khusus owner utama (ROwner), sama seperti sebelumnya.
 *  - Jadibot   : boleh oleh nomor jadibot itu sendiri (m.fromMe) atau pemilik sesinya.
 *                Ini TIDAK memberi hak owner global dan tidak menyentuh bot lain.
 */
let handler = async (m, { conn, command, isROwner }) => {
    const wantSelf = command.toLowerCase() === 'self'
    const label = instanceLabel(conn)

    if (conn.isJadibot) {
        const sender = m.sender?.split('@')[0]
        const allowed = m.fromMe || sender === conn.jadibotNumber || m.sender === conn.jadibotOwner
        if (!allowed) return m.reply(`🔒 Hanya pemilik ${label} yang dapat mengubah mode instance ini.`)
    } else if (!isROwner) {
        return global.dfail('rowner', m, conn)
    }

    if (getSelfMode(conn) === wantSelf) {
        return m.reply(`${label} sudah ${wantSelf ? 'SELF' : 'PUBLIC'} dari tadi.`)
    }
    setSelfMode(conn, wantSelf)
    m.reply(`✅ ${label} sekarang *${wantSelf ? 'SELF' : 'PUBLIC'}*.`)
}

handler.help = ['self', 'public']
handler.tags = ['owner']
handler.command = /^(self|public)$/i

export default handler
