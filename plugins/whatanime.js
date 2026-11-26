const TRACE_MOE_URL = 'https://api.trace.moe/search?anilistInfo=1&cutBorders=1'

let traceMoeQueue = Promise.resolve()

function requestTraceMoe(form, headers) {
  const request = traceMoeQueue.then(async () => {
    const response = await fetch(TRACE_MOE_URL, {
      method: 'POST',
      headers,
      body: form,
      signal: typeof AbortSignal?.timeout === 'function'
        ? AbortSignal.timeout(90000)
        : undefined
    })

    return {
      response,
      responseText: await response.text()
    }
  })

  traceMoeQueue = request.then(() => undefined, () => undefined)
  return request
}

function formatTime(value) {
  if (value === null || value === undefined || value === '') return 'Unknown'

  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds < 0) return 'Unknown'

  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60

  return hours > 0
    ? [hours, minutes, secs].map(number => String(number).padStart(2, '0')).join(':')
    : [minutes, secs].map(number => String(number).padStart(2, '0')).join(':')
}

function getAnimeInfo(result) {
  const anilist = result?.anilist
  const metadata = anilist && typeof anilist === 'object' ? anilist : null
  const titles = metadata?.title || {}

  const fallbackTitle = String(result?.filename || '')
    .replace(/\.(mkv|mp4|m4v|webm|avi)$/i, '')
    .trim()

  const title = titles.english || titles.romaji || titles.native || fallbackTitle || 'Unknown title'

  const alternateTitle = [titles.romaji, titles.native]
    .find(item => item && item !== title)

  const anilistId = typeof anilist === 'number'
    ? anilist
    : metadata?.id

  return { title, alternateTitle, anilistId }
}

let handler = async (m, { conn, usedPrefix, command }) => {
  const q = m.quoted || m
  const mime = q.mimetype || q.msg?.mimetype || m.mimetype || m.msg?.mimetype || ''

  if (!/^(image|video)\//i.test(mime)) {
    return m.reply(
      `*ANIME LENS / PENCARI SUMBER ANIME*\n\n` +
      `Kirim gambar, GIF, video, atau sticker anime dengan caption command ini. ` +
      `Alternatively, reply media tersebut lalu ketik command.\n\n` +
      `*Examples / Contoh:*\n` +
      `- ${usedPrefix + command} (reply an anime screenshot)\n` +
      `- Send an anime image with caption: ${usedPrefix + command}\n` +
      `- Reply to an anime GIF/video/sticker, then send: ${usedPrefix + command}`
    )
  }

  if (typeof q.download !== 'function') {
    return m.reply('Media downloader tidak tersedia di message handler ini. / Media download is unavailable.')
  }

  await m.reply('Sedang mencari sumber anime... / Searching anime source...')

  try {
    const downloaded = await q.download()

    if (!downloaded || !downloaded.length) {
      throw new Error('Media kosong atau gagal diunduh. / Empty media or download failed.')
    }

    const media = Buffer.isBuffer(downloaded)
      ? downloaded
      : Buffer.from(downloaded)

    const extension = mime.split('/')[1]?.split(';')[0]?.replace(/[^a-z0-9]/gi, '') || 'bin'
    const filename = `anime-source.${extension}`

    const form = new FormData()
    form.append('image', new Blob([media], { type: mime }), filename)

    const headers = {}

    if (process.env.TRACE_MOE_API_KEY) {
      headers['x-trace-key'] = process.env.TRACE_MOE_API_KEY
    }

    const { response, responseText } = await requestTraceMoe(form, headers)

    let data

    try {
      data = JSON.parse(responseText)
    } catch {
      data = {}
    }

    if (!response.ok) {
      if (response.status === 402) {
        throw new Error('Kuota API habis atau server sedang memproses pencarian lain. Coba lagi nanti. / API quota exhausted or another search is still running.')
      }

      if (response.status === 429) {
        throw new Error('Terlalu banyak request. Tunggu sebentar lalu coba lagi. / Rate limit reached. Please retry later.')
      }

      throw new Error(data.error || data.message || `Trace.moe API error: HTTP ${response.status}`)
    }

    const results = Array.isArray(data.result)
      ? data.result
      : Array.isArray(data.results)
        ? data.results
        : []

    if (!results.length) {
      return m.reply(
        'Anime tidak ditemukan. / No matching anime found.\n\n' +
        'Tips: gunakan screenshot asli dari anime, gambar yang jelas, tidak terbalik, dan jangan terlalu banyak crop/filter. Fanart atau ilustrasi biasa mungkin tidak cocok dengan database trace.moe.'
      )
    }

    const best = results[0]

    const { title, alternateTitle, anilistId } = getAnimeInfo(best)

    const episode = best.episode === null || best.episode === undefined
      ? 'Unknown / Tidak diketahui'
      : best.episode

    const similarity = Number(best.similarity)

    const similarityText = Number.isFinite(similarity)
      ? `${(similarity * 100).toFixed(2)}%`
      : 'Unavailable'

    const matchNote = Number.isFinite(similarity) && similarity < 0.9
      ? 'Low match: hasil mungkin kurang akurat. Please verify the scene.'
      : 'Strong match / Kecocokan tinggi'

    const startTime = formatTime(best.from)
    const endTime = formatTime(best.to)
    const exactTime = formatTime(best.at ?? best.from)

    const lines = [
      '*ANIME LENS / ANIME IDENTIFIER*',
      '',
      `*Title / Judul:* ${title}`,
      ...(alternateTitle ? [`*Alternate title:* ${alternateTitle}`] : []),
      `*Episode:* ${episode}`,
      `*Scene range / Waktu scene:* ${startTime} - ${endTime}`,
      `*Exact timestamp / Timestamp:* ${exactTime}`,
      `*Similarity / Kecocokan:* ${similarityText}`,
      `*Status:* ${matchNote}`,
      ...(anilistId ? [`*AniList:* https://anilist.co/anime/${anilistId}`] : [])
    ]

    const caption = lines.join('\n')

    if (best.video) {
      try {
        await conn.sendMessage(m.chat, {
          video: { url: best.video },
          caption
        }, { quoted: m })

        return
      } catch (videoError) {}
    }

    if (best.image) {
      try {
        await conn.sendMessage(m.chat, {
          image: { url: best.image },
          caption
        }, { quoted: m })

        return
      } catch (imageError) {}
    }

    return m.reply(caption)

  } catch (error) {
    console.error('[ANIME LENS ERROR]', error)

    const message =
      error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? 'Request timeout. Coba lagi dengan media yang lebih pendek atau lebih kecil. / Request timed out.'
        : error.message || 'Terjadi kesalahan saat mencari anime. / Anime search failed.'

    return m.reply(`*Anime Lens Error*\n${message}`)
  }
}

handler.help = ['whatanime (reply/send anime image, GIF, or video)']
handler.tags = ['anime']
handler.command = /^(whatanime|traceanime|animesearch)$/i
handler.limit = true

export default handler