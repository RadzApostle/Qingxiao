import axios from 'axios'

const API_BASE = 'https://api.fxtwitter.com/2/status'
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const configuredMaxSize = Number(process.env.XDL_MAX_SIZE)
const MAX_MEDIA_SIZE = Number.isFinite(configuredMaxSize) && configuredMaxSize > 0
  ? configuredMaxSize
  : 64 * 1024 * 1024
const MAX_MEDIA_COUNT = 8

function extractStatusId(input = '') {
  const value = String(input).trim()
  if (/^\d{5,30}$/.test(value)) return value

  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('URL X tidak valid. Kirim link post X yang lengkap.')
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const allowedHosts = new Set([
    'x.com', 'twitter.com', 'mobile.twitter.com',
    'fxtwitter.com', 'fixupx.com', 'vxtwitter.com'
  ])

  if (!allowedHosts.has(host)) {
    throw new Error('Link harus berasal dari x.com / twitter.com.')
  }

  const match = parsed.pathname.match(/\/status\/(\d+)/i)
  if (!match) throw new Error('ID post tidak ditemukan. Pastikan link mengarah ke sebuah post X.')

  return match[1]
}

function getPost(payload) {
  const post = payload?.status || payload?.tweet || payload?.result?.status || payload?.result || null

  if (!post || typeof post !== 'object') {
    const reason = payload?.message || payload?.error || payload?.reason
    throw new Error(reason || 'Data post tidak ditemukan. Post mungkin dihapus, private, atau tidak tersedia.')
  }

  if (post.type === 'tombstone' || post.reason) {
    throw new Error(post.reason || 'Post tidak tersedia (dihapus, private, atau ditangguhkan).')
  }

  return post
}

function getVideoUrl(media) {
  const formats = Array.isArray(media?.formats) ? media.formats : []
  const candidates = formats
    .filter(item => item?.url && /^https:\/\//i.test(item.url))
    .filter(item => item.container === 'mp4' || (!item.container && /\.mp4(?:[?#]|$)/i.test(item.url)))
    .sort((a, b) => {
      const codecA = a.codec === 'h264' ? 1 : 0
      const codecB = b.codec === 'h264' ? 1 : 0
      if (codecA !== codecB) return codecB - codecA

      const heightA = Number(a.height) || 0
      const heightB = Number(b.height) || 0
      if (heightA !== heightB) return heightB - heightA

      return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0)
    })

  if (candidates[0]?.url) return candidates[0].url

  return [media?.url, media?.transcode_url]
    .find(url => typeof url === 'string' && /^https:\/\//i.test(url) && /\.mp4(?:[?#]|$)/i.test(url)) || null
}

function getMediaList(post) {
  const media = post?.media || {}
  let list = Array.isArray(media.all) ? media.all : []

  if (!list.length) {
    list = [
      ...(Array.isArray(media.photos) ? media.photos : []),
      ...(Array.isArray(media.videos) ? media.videos : [])
    ]
  }

  return list
    .filter(item => item && item.type !== 'mosaic_photo')
    .map(item => {
      const isVideo = item.type === 'video' || Array.isArray(item.formats) || item.duration !== undefined

      return {
        type: isVideo ? 'video' : 'image',
        isGif: item.type === 'gif' && isVideo,
        url: isVideo ? getVideoUrl(item) : item.url,
        altText: item.altText || '',
        width: item.width,
        height: item.height
      }
    })
    .filter(item => item.url)
    .slice(0, MAX_MEDIA_COUNT)
}

function safeMediaUrl(value) {
  let url

  try {
    url = new URL(value)
  } catch {
    throw new Error('URL media dari API tidak valid.')
  }

  if (url.protocol !== 'https:' || !(url.hostname === 'twimg.com' || url.hostname.endsWith('.twimg.com'))) {
    throw new Error('Host media tidak dikenali. Unduhan dibatalkan demi keamanan.')
  }

  return url.toString()
}

async function downloadMedia(media) {
  const url = safeMediaUrl(media.url)

  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 45000,
    maxContentLength: MAX_MEDIA_SIZE,
    maxBodyLength: MAX_MEDIA_SIZE,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': '*/*'
    },
    validateStatus: status => status >= 200 && status < 300
  })

  const buffer = Buffer.from(response.data)

  if (!buffer.length) throw new Error('Media yang diterima kosong.')

  if (buffer.length > MAX_MEDIA_SIZE) {
    throw new Error(`Ukuran media melewati batas ${Math.round(MAX_MEDIA_SIZE / 1024 / 1024)} MB.`)
  }

  const contentType = String(response.headers['content-type'] || '').toLowerCase()

  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error('CDN mengembalikan halaman error, bukan file media.')
  }

  const allowedMime = /^(image\/(jpeg|png|webp|gif)|video\/mp4)$/i

  const mimetype = allowedMime.test(contentType)
    ? contentType.split(';')[0]
    : (media.type === 'video' ? 'video/mp4' : 'image/jpeg')

  return { buffer, mimetype }
}

function buildCaption(post, sourceUrl, total) {
  const author = post?.author || {}
  const displayName = author.name || author.display_name || author.username || 'Unknown'
  const username = author.screen_name || author.username
  const text = String(post?.text || '').trim()
  const excerpt = text.length > 900 ? `${text.slice(0, 897)}...` : text
  const postUrl = post?.url || sourceUrl

  return [
    '乂 *X DOWNLOADER*',
    '',
    `👤 *${displayName}*${username ? ` (@${username.replace(/^@/, '')})` : ''}`,
    ...(excerpt ? ['', excerpt] : []),
    '',
    `📦 Media: ${total} file${total === 1 ? '' : 's'}`,
    `🔗 ${postUrl}`,
    '',
    '乂 *Qingxiao Botz*'
  ].join('\n')
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  const quotedText = m.quoted?.text || m.quoted?.caption || ''
  const input = String(text || quotedText).match(/https?:\/\/[^\s]+|^\d{5,30}$/)?.[0]

  if (!input) {
    return m.reply(
      `乂 *X DOWNLOADER*\n\n` +
      `Masukkan link post X yang ingin diunduh.\n\n` +
      `*Contoh:*\n${usedPrefix + command} https://x.com/username/status/1234567890\n\n` +
      `Mendukung foto, video, GIF, dan beberapa media dalam satu post.`
    )
  }

  try {
    const statusId = extractStatusId(input)

    await m.react('🕒')

    const { data } = await axios.get(`${API_BASE}/${statusId}`, {
      timeout: 30000,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json'
      },
      validateStatus: status => status >= 200 && status < 500
    })

    if (Number(data?.code || 0) >= 400 || !data) {
      throw new Error(data?.message || data?.error || `FxTwitter API error (${data?.code || 'unknown'}).`)
    }

    const post = getPost(data)
    const mediaList = getMediaList(post)

    if (!mediaList.length) {
      throw new Error('Post ini tidak memiliki foto, video, atau GIF yang bisa diunduh.')
    }

    const caption = buildCaption(post, input, mediaList.length)
    let sent = 0
    const errors = []

    for (let i = 0; i < mediaList.length; i++) {
      const media = mediaList[i]

      try {
        const { buffer, mimetype } = await downloadMedia(media)
        const options = { quoted: m }
        const captionText = sent === 0 ? caption : undefined

        if (media.type === 'video') {
          await conn.sendMessage(m.chat, {
            video: buffer,
            mimetype: 'video/mp4',
            ...(captionText ? { caption: captionText } : {}),
            ...(media.isGif ? { gifPlayback: true } : {})
          }, options)
        } else {
          await conn.sendMessage(m.chat, {
            image: buffer,
            mimetype,
            ...(captionText ? { caption: captionText } : {})
          }, options)
        }

        sent++
      } catch (error) {
        errors.push(`Media ${i + 1}: ${error?.message || 'gagal dikirim'}`)
      }
    }

    if (!sent) {
      throw new Error(errors[0] || 'Semua media gagal dikirim.')
    }

    await m.react(errors.length ? '⚠️' : '✅')

    if (errors.length) {
      await m.reply(`Berhasil mengirim ${sent}/${mediaList.length} media.\n\nGagal:\n${errors.join('\n')}`)
    }
  } catch (error) {
    console.error('[X DOWNLOADER ERROR]', error)

    await m.react('❌').catch(() => {})

    return m.reply(
      `乂 *X DOWNLOADER ERROR*\n\n${error?.message || 'Terjadi kesalahan saat mengunduh post X.'}`
    )
  }
}

handler.help = ['xdl <url>', 'twitter <url>']
handler.tags = ['downloader']
handler.command = /^(xdl|twitter|tw|twitterdl|xd)$/i
handler.limit = true
handler.register = false

export default handler