const DAY = 24 * 60 * 60 * 1000

let handler = async (m, { conn, text, isOwner }) => {
  if (!isOwner) {
    return m.reply('Fitur ini hanya dapat digunakan oleh owner.')
  }

  const input = (text || '').trim()

  const linkMatch = input.match(
    /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/([0-9A-Za-z]{20,24})/i
  )

  const daysMatch = input.match(/(?:^|\s)(\d{1,4})\s*$/)

  if (!linkMatch || !daysMatch) {
    return m.reply(
      `Format penggunaan:

.addsewa https://chat.whatsapp.com/KODE 7

Angka terakhir adalah durasi sewa dalam hari.`
    )
  }

  const inviteCode = linkMatch[1]
  const days = Number(daysMatch[1])

  if (!Number.isSafeInteger(days) || days < 1 || days > 3650) {
    return m.reply('Durasi harus berupa angka 1 sampai 3650 hari.')
  }

  // Validasi link grup
  let inviteInfo

  try {
    inviteInfo = await conn.groupGetInviteInfo(inviteCode)
  } catch (error) {
    return m.reply(
      'Link grup tidak valid, sudah kedaluwarsa, atau tidak dapat diakses.'
    )
  }

  let groupJid = inviteInfo?.id

  if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) {
    return m.reply('Bot tidak berhasil mendapatkan ID grup dari link tersebut.')
  }

  // Join grup
  let alreadyJoined = false

  try {
    const joined = await conn.groupAcceptInvite(inviteCode)

    if (typeof joined === 'string' && joined.endsWith('@g.us')) {
      groupJid = joined
    }

  } catch (error) {
    const reason = String(error?.message || error)

    if (/already.*(group|participant|member)|409/i.test(reason)) {
      try {
        await conn.groupMetadata(groupJid)
        alreadyJoined = true
      } catch {
        return m.reply(
          'Bot gagal bergabung ke grup. Pastikan link masih aktif dan bot tidak sedang diblokir dari grup tersebut.'
        )
      }

    } else if (/not-authorized/i.test(reason)) {
      return m.reply(
        'Bot tidak dapat bergabung karena sebelumnya dikeluarkan dari grup. Coba lagi setelah masa pembatasan berakhir.'
      )

    } else if (/gone|not-found|invalid/i.test(reason)) {
      return m.reply('Link grup tidak valid atau sudah diatur ulang oleh admin.')

    } else {
      console.error('[ADDSEWA] Gagal join grup:', error)
      return m.reply(`Gagal bergabung ke grup:\n${reason}`)
    }
  }

  // Database sewa
  const now = Date.now()

  if (!global.db.data.chats || typeof global.db.data.chats !== 'object') {
    global.db.data.chats = {}
  }

  let chat = global.db.data.chats[groupJid]

  if (!chat || typeof chat !== 'object') {
    chat = global.db.data.chats[groupJid] = {}
  }

  // Jika masih ada masa sewa, tambahkan dari tanggal expired sebelumnya
  const oldExpiry = Number(chat.expired) || 0
  const startAt = oldExpiry > now ? oldExpiry : now
  const expiredAt = startAt + days * DAY

  chat.expired = expiredAt

  // Simpan database
  try {
    if (typeof global.db.write === 'function') {
      await global.db.write()
    }
  } catch (error) {
    console.error('[ADDSEWA] Gagal menyimpan database:', error)

    return m.reply(
      'Bot berhasil masuk grup, tetapi gagal menyimpan data sewa ke database. Periksa database bot.'
    )
  }

  // Ambil nama grup
  let groupName = inviteInfo.subject || 'Grup WhatsApp'

  try {
    const metadata = await conn.groupMetadata(groupJid)

    if (metadata?.subject) {
      groupName = metadata.subject
    }
  } catch {}

  // Format waktu WIB
  const formatDate = timestamp => {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'long',
      timeStyle: 'short'
    }).format(new Date(timestamp)) + ' WIB'
  }

  const durationText = ms => {
    const daysLeft = Math.floor(ms / DAY)
    const hoursLeft = Math.floor(
      (ms % DAY) / (60 * 60 * 1000)
    )

    return `${daysLeft} hari ${hoursLeft} jam`
  }

  // Informasi sewa ke grup
  const groupNotice = `
INFORMASI SEWA BOT

Bot berhasil bergabung ke grup ini.

Nama Grup: ${groupName}
Durasi Ditambahkan: ${days} hari

Mulai Sewa: ${formatDate(startAt)}
Masa Sewa Berakhir: ${formatDate(expiredAt)}

Sisa Masa Sewa: ${durationText(expiredAt - Date.now())}

Gunakan .ceksewa untuk memeriksa masa sewa grup.
`.trim()

  let noticeSent = true

  try {
    await conn.sendMessage(groupJid, {
      text: groupNotice
    })
  } catch (error) {
    noticeSent = false
    console.error('[ADDSEWA] Gagal mengirim info ke grup:', error)
  }

  // Konfirmasi ke owner
  const ownerNotice = `
ADDSEWA BERHASIL

Nama Grup: ${groupName}
ID Grup: ${groupJid}

Durasi Ditambahkan: ${days} hari
Mulai Sewa: ${formatDate(startAt)}
Expired: ${formatDate(expiredAt)}

Status Join: ${alreadyJoined ? 'Bot sudah berada di grup' : 'Bot berhasil bergabung'}
Notifikasi Grup: ${noticeSent ? 'Terkirim' : 'Gagal dikirim (cek izin kirim pesan bot)'}
`.trim()

  return m.reply(ownerNotice)
}

handler.help = ['addsewa <link grup> <hari>']
handler.tags = ['owner']
handler.command = /^addsewa$/i
handler.owner = true

export default handler