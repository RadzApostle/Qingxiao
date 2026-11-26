import { getSharp } from '../lib/safeSharp.js'

let handler = async (m, { conn }) => {
  let q = m.quoted || m
  let mime = q.mimetype || ''

  if (!mime.startsWith('image/')) return m.reply('Reply gambar!')

  let buffer = await q.download()

  try {
    const sharp = await getSharp()
    let output = await sharp(buffer)
      .resize(512)
      .png()
      .toBuffer()

    await conn.sendMessage(m.chat, { image: output }, { quoted: m })
  } catch (e) {
    if (String(e?.message).includes('SHARP_UNAVAILABLE')) return m.reply('⚠️ Fitur ini butuh modul *sharp* yang belum terpasang dengan benar di server/panel. Hubungi admin untuk memperbaiki instalasi dependency.')
    console.error(e)
    m.reply('❌ Gagal resize gambar')
  }
}

handler.command = ['resize']
export default handler
