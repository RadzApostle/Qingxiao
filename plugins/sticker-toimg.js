import { getSharp } from '../lib/safeSharp.js'

let handler = async (m, { conn, usedPrefix, command }) => {
  if (!m.quoted) {
    return m.reply(`Reply sticker dengan command *${usedPrefix + command}*`)
  }

  let q = m.quoted
  let mime = q.mimetype || ''

  if (!/image\/webp/.test(mime)) {
    return m.reply('Itu bukan sticker')
  }

  try {
    let media = await q.download()

    let img
    try {
      const sharp = await getSharp()
      img = await sharp(media)
        .png({ quality: 100 })
        .toBuffer()
    } catch (err) {
      if (!String(err?.message).includes('SHARP_UNAVAILABLE')) throw err
      // fallback tanpa sharp: ffmpeg (webp statis -> png)
      {
        const { spawn } = await import('child_process')
        img = await new Promise((resolve, reject) => {
          const p = spawn('ffmpeg', ['-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'])
          const out = []
          p.stdout.on('data', d => out.push(d))
          p.on('error', reject)
          p.on('close', c => c === 0 && out.length ? resolve(Buffer.concat(out)) : reject(new Error('ffmpeg gagal convert webp')))
          p.stdin.on('error', () => {})
          p.stdin.end(media)
        })
      }
    }

    await conn.sendFile(
      m.chat,
      img,
      'image.png',
      null,
      m
    )

  } catch (e) {
    console.error(e)
    m.reply('Gagal convert sticker ke image')
  }
}

handler.help = ['toimg']
handler.tags = ['sticker']
handler.command = ['toimg', 'toimage']

handler.register = true
handler.limit = true

export default handler