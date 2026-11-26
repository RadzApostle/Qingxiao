let handler = async (m, { conn, args, usedPrefix, command }) => {
  let who

  const formatDate = (timestamp) => new Date(timestamp).toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })

  // Mengirim notifikasi Premium melalui private chat.
  const notifyPremium = async (jid, message) => {
    try {
      await conn.sendMessage(jid, { text: message })
      return true
    } catch (error) {
      console.error('[ADDPREM] Gagal mengirim notifikasi:', error)
      return false
    }
  }

  if (/^(add|tambah|\+)p(rem)?$/i.test(command)) {
    if (!args[0] || (!m.mentionedJid?.[0] && !m.quoted && !args[1])) {
      throw `Contoh:
${usedPrefix + command} 30 628xxx
${usedPrefix + command} 30 @tag
${usedPrefix + command} permanen @tag

Atau reply pesan user.`
    }

    const hari = String(args[0]).trim()

    if (m.mentionedJid?.[0]) {
      who = m.mentionedJid[0]
    } else if (m.quoted) {
      who = m.quoted.sender
    } else if (args[1]) {
      const nomor = args[1].replace(/[^0-9]/g, '')
      if (!nomor) throw 'Nomor WhatsApp tidak valid.'
      who = nomor + '@s.whatsapp.net'
    }

    if (!who) throw 'User tidak ditemukan.'

    if (!global.db.data.users[who]) {
      let name = 'Unknown'

      try {
        name = await conn.getName(who) || 'Unknown'
      } catch {}

      global.db.data.users[who] = {
        name,
        limit: 10,
        exp: 0,
        level: 0,
        register: false,
        premium: false,
        premiumTime: 0
      }
    }

    const user = global.db.data.users[who]
    const now = Date.now()

    // Premium permanen.
    if (hari.toLowerCase() === 'permanen') {
      user.premium = true
      user.premiumTime = Infinity

      const date = formatDate(now)

      const privateMessage =
`*Premium Berhasil Diaktifkan*

Halo, Premium kamu sudah aktif.

Status: Premium Permanen
Tanggal aktivasi: ${date}

Terima kasih sudah menggunakan layanan kami. Selamat menikmati fitur Premium!`

      const dmSent = await notifyPremium(who, privateMessage)

      return conn.sendMessage(m.chat, {
        text:
`*Success - Premium Activated*

User: @${who.split('@')[0]}
Status: Premium Permanen
Tanggal aktivasi: ${date}

Notifikasi private: ${dmSent ? 'Berhasil dikirim' : 'Gagal dikirim'}${dmSent ? '' : '\nSilakan informasikan user secara manual.'}`,
        mentions: [who]
      }, { quoted: m })
    }

    // Premium berdasarkan durasi.
    const days = Number(hari)

    if (!Number.isSafeInteger(days) || days <= 0) {
      throw 'Durasi harus berupa angka bulat lebih dari 0 atau gunakan "permanen".'
    }

    const ms = 86400000 * days

    if (user.premiumTime && user.premiumTime > now) {
      user.premiumTime += ms
    } else {
      user.premiumTime = now + ms
    }

    user.premium = true

    const expired = formatDate(user.premiumTime)

    const privateMessage =
`*Premium Berhasil Diaktifkan*

Halo, akses Premium kamu sudah aktif.

Durasi tambahan: ${days} hari
Tanggal berakhir: ${expired}

Terima kasih sudah menggunakan layanan kami. Selamat menikmati fitur Premium!`

    const dmSent = await notifyPremium(who, privateMessage)

    return conn.sendMessage(m.chat, {
      text:
`*Success - Premium Activated*

User: @${who.split('@')[0]}
Durasi: ${days} Hari
Berakhir: ${expired}

Notifikasi private: ${dmSent ? 'Berhasil dikirim' : 'Gagal dikirim'}${dmSent ? '' : '\nSilakan informasikan user secara manual.'}`,
      mentions: [who]
    }, { quoted: m })
  }

  // Menghapus Premium.
  if (/^(del|hapus|-)p(rem)?$/i.test(command)) {
    if (!m.mentionedJid?.[0] && !m.quoted && !args[0]) {
      throw `Contoh:
${usedPrefix + command} 628xxx
${usedPrefix + command} @tag

Atau reply pesan user.`
    }

    if (m.mentionedJid?.[0]) {
      who = m.mentionedJid[0]
    } else if (m.quoted) {
      who = m.quoted.sender
    } else {
      const nomor = args[0].replace(/[^0-9]/g, '')
      if (!nomor) throw 'Nomor WhatsApp tidak valid.'
      who = nomor + '@s.whatsapp.net'
    }

    if (!global.db.data.users[who]) {
      throw 'User tidak ada di database.'
    }

    const user = global.db.data.users[who]

    user.premium = false
    user.premiumTime = 0

    return conn.sendMessage(m.chat, {
      text:
`*Premium Removed*

User: @${who.split('@')[0]}
Status: Premium sudah dinonaktifkan.`,
      mentions: [who]
    }, { quoted: m })
  }
}

handler.help = ['addprem', 'delprem']
handler.tags = ['owner']
handler.command = /^(add|tambah|\+|del|hapus|-)p(rem)?$/i
handler.owner = true

export default handler