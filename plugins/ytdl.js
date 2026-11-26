import axios from 'axios'

const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms))

async function scrape(url, options = {}) {
    const videoMatch = url.match(
        /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts|live)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i
    )

    if (!videoMatch) {
        throw new Error('URL YouTube tidak valid.')
    }

    const videoId = videoMatch[1]
    const videoUrl = `https://www.youtube.com/watch?v=${videoId}`

    const headers = {
        Origin: 'https://media.ytmp3.gg',
        Referer: 'https://media.ytmp3.gg/',
        'User-Agent': 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json'
    }

    let title = 'YouTube Video'
    let thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`

    try {
        const { data } = await axios.get(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
            { timeout: 5000 }
        )

        title = data.title || title
        thumbnail = data.thumbnail_url || thumbnail
    } catch {}

    const runConvert = async (format, quality) => {
        try {
            const { data: conv } = await axios.post(
                'https://hub.convert1s.com/api/download',
                {
                    url: videoUrl,
                    os: 'macos',
                    output: {
                        type: format === 'mp4' ? 'video' : 'audio',
                        format,
                        quality
                    },
                    audio: { bitrate: '128k' }
                },
                { headers, timeout: 15000 }
            )

            if (!conv || conv.error || !conv.statusUrl) {
                return null
            }

            for (let i = 0; i < 15; i++) {
                await sleep(1200)

                const { data } = await axios.get(
                    conv.statusUrl,
                    { headers, timeout: 8000 }
                )

                if (data?.status === 'completed' && data.downloadUrl) {
                    return {
                        url: data.downloadUrl,
                        quality: conv.selectedQuality || quality,
                        type: format === 'mp4' ? 'video' : 'audio'
                    }
                }

                if (['error', 'failed'].includes(data?.status)) {
                    break
                }
            }
        } catch (error) {
            console.error(`[YTDL ${format}]`, error.message)
        }

        return null
    }

    const format = (options.format || 'mp4').toLowerCase()
    const downloads = []

    if (format === 'mp3' || format === 'audio') {
        const audio = await runConvert('mp3', '')
        if (audio) downloads.push(audio)
    } else {
        const video = await runConvert(
            'mp4',
            options.quality || '720p'
        )

        if (video) downloads.push(video)

        const audio = await runConvert('mp3', '')
        if (audio) downloads.push(audio)
    }

    if (!downloads.length) {
        throw new Error('Gagal mendapatkan link download dari server.')
    }

    return {
        status: true,
        result: {
            title,
            thumbnail,
            type: downloads.some(d => d.type === 'video')
                ? 'video'
                : 'audio',
            downloads
        }
    }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
    if (!text) {
        return m.reply(
            `📥 *YouTube Downloader*

Cara penggunaan:
${usedPrefix + command} <URL YouTube> [format] [kualitas]

Contoh:
${usedPrefix + command} https://youtu.be/VIDEO_ID
${usedPrefix + command} https://youtu.be/VIDEO_ID mp3
${usedPrefix + command} https://youtu.be/VIDEO_ID mp4 720p

Format:
• mp4 — video dan audio
• mp3 — audio saja

Kualitas video default: 720p`
        )
    }

    const args = text.trim().split(/\s+/)
    const url = args[0]
    const requestedFormat = (args[1] || 'mp4').toLowerCase()
    const quality = args[2] || '720p'

    if (!/^https?:\/\//i.test(url)) {
        return m.reply('❌ Masukkan URL YouTube yang valid.')
    }

    if (!/^(mp4|mp3|audio|video)$/i.test(requestedFormat)) {
        return m.reply('❌ Format tersedia: mp4 atau mp3.')
    }

    if (
        requestedFormat === 'mp4' &&
        !/^(360p|480p|720p|1080p)$/i.test(quality)
    ) {
        return m.reply('❌ Kualitas tersedia: 360p, 480p, 720p, 1080p.')
    }

    await m.react('⏳')

    try {
        const data = await scrape(url, {
            format: requestedFormat,
            quality
        })

        if (!data.status || !data.result?.downloads?.length) {
            throw new Error(data.message || 'Download gagal.')
        }

        const result = data.result
        const item = result.downloads.find(d =>
            requestedFormat === 'mp3' || requestedFormat === 'audio'
                ? d.type === 'audio'
                : d.type === 'video'
        ) || result.downloads[0]

        await conn.sendMessage(m.chat, {
            text:
                `📥 *YOUTUBE DOWNLOADER*\n\n` +
                `🎬 Judul: ${result.title}\n` +
                `📁 Format: ${item.type.toUpperCase()}\n` +
                `🎚️ Kualitas: ${item.quality || quality}\n` +
                `🔗 Sumber: YouTube\n\n` +
                `⏳ Sedang mengirim file...`,
            contextInfo: {
                externalAdReply: {
                    title: result.title,
                    body: 'YouTube Downloader',
                    thumbnailUrl: result.thumbnail,
                    sourceUrl: url,
                    mediaType: 1,
                    renderLargerThumbnail: true
                }
            }
        }, { quoted: m })

        // Batasi ukuran file agar bot tidak mengunduh file berlebihan.
        const response = await axios.get(item.url, {
            responseType: 'arraybuffer',
            timeout: 60000,
            maxRedirects: 5,
            maxContentLength: 100 * 1024 * 1024,
            headers: {
                'User-Agent': 'Mozilla/5.0'
            }
        })

        const buffer = Buffer.from(response.data)
        const contentType = String(
            response.headers['content-type'] || ''
        )

        if (
            contentType.includes('text/html') ||
            contentType.includes('application/json')
        ) {
            throw new Error('Server tidak mengembalikan file media.')
        }

        if (!buffer.length) {
            throw new Error('File hasil download kosong.')
        }

        if (item.type === 'audio') {
            await conn.sendMessage(m.chat, {
                audio: buffer,
                mimetype: 'audio/mpeg',
                fileName: `${result.title}.mp3`,
                ptt: false
            }, { quoted: m })
        } else {
            await conn.sendMessage(m.chat, {
                video: buffer,
                mimetype: 'video/mp4',
                fileName: `${result.title}.mp4`,
                caption: `🎬 ${result.title}`
            }, { quoted: m })
        }

        await m.react('✅')
    } catch (error) {
        console.error('[YTDL ERROR]', error)

        await m.react('❌')
        return m.reply(
            `❌ *YouTube Downloader gagal*\n\n` +
            `Pesan: ${error.message || 'Unknown error'}\n\n` +
            `Coba lagi beberapa saat nanti.`
        )
    }
}

handler.help = ['ytdl <url> [mp3/mp4] [kualitas]']
handler.tags = ['downloader']
handler.command = ['ytdl', 'ytvideo', 'ytmp4', 'ytmp3']

export default handler