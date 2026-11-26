import { randomInt } from 'crypto'

let handler = async (m, { conn, text }) => {
  let target = ''

  // Method 1: Mention atau reply
  if (m.mentionedJid?.[0]) {
    target = m.mentionedJid[0]
  } else if (m.quoted?.sender) {
    target = m.quoted.sender
  }

  // Method 2: Nomor WhatsApp
  if (!target && text) {
    let number = text.replace(/[^0-9]/g, '')

    if (number.length < 5 || number.length > 15) {
      return m.reply('Nomor tidak valid. Gunakan format 628xxxxxxxxxx')
    }

    let result = await conn.onWhatsApp(number + '@s.whatsapp.net')

    if (!result?.[0]?.exists) {
      return m.reply('Nomor tersebut tidak terdaftar di WhatsApp.')
    }

    target = result[0].jid || number + '@s.whatsapp.net'
  }

  if (!target) {
    return m.reply(
      `Format penggunaan:

.dafpak @orang
.dafpak 628xxxxxxxxxx`
    )
  }

  target = target.replace(/:\d+(?=@)/, '')

  if (!target.endsWith('@s.whatsapp.net')) {
    return m.reply('JID target tidak valid.')
  }

  // Database
  let users = global.db.data.users

  if (!users[target] || typeof users[target] !== 'object') {
    users[target] = {
      registered: false,
      name: '',
      age: -1,
      regTime: -1,
      limit: 100,
      exp: 0,
      level: 0,
      premium: false,
      premiumTime: 0
    }
  }

  let user = users[target]

  if (user.registered) {
    return m.reply(
      `@${target.split('@')[0]} sudah terdaftar sebelumnya.`,
      null,
      { mentions: [target] }
    )
  }

  // FIX: getName bisa mengembalikan string langsung
  let name = ''

  try {
    name = await conn.getName(target)
  } catch (e) {
    console.error('[DAFPAK] getName error:', e)
  }

  if (!name || typeof name !== 'string') {
    name = target.split('@')[0]
  }

  // Umur acak 15-30
  let age = randomInt(15, 31)

  // Registrasi paksa
  user.name = name
  user.age = age
  user.regTime = Date.now()
  user.registered = true

  // Simpan database
  if (typeof global.db.write === 'function') {
    await global.db.write()
  }

  // Notifikasi
  let caption = `
DAFTAR PAKSA BERHASIL

User   : @${target.split('@')[0]}
Nama   : ${name}
Umur   : ${age} tahun
Status : Registered

Data berhasil disimpan ke database Qingxiao Botz.
`.trim()

  await conn.sendMessage(m.chat, {
    text: caption,
    mentions: [target]
  }, { quoted: m })
}

handler.help = ['dafpak @user', 'dafpak nomor']
handler.tags = ['owner']
handler.command = /^dafpak$/i
handler.owner = true

export default handler