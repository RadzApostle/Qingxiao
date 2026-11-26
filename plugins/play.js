import axios from 'axios'
import yts from 'yt-search'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const getVideoId = url => {
    const match = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?.*v=|shorts\/|live\/|embed\/))([a-zA-Z0-9_-]{11})/)
    return match ? match[1] : null
}

const getSong = async input => {
    const id = getVideoId(input)
    let video

    if (id) {
        try {
            const result = await yts({ videoId: id })
            video = result.videos?.find(v => v.videoId === id)
        } catch {}

        if (!video) {
            try {
                const { data } = await axios.get('https://www.youtube.com/oembed', {
                    params: {
                        url: `https://www.youtube.com/watch?v=${id}`,
                        format: 'json'
                    },
                    timeout: 10000
                })

                video = {
                    videoId: id,
                    title: data.title,
                    author: { name: data.author_name },
                    thumbnail: data.thumbnail_url
                }
            } catch {}
        }
    } else {
        const result = await yts(input)
        video = result.videos?.[0]
    }

    if (!video?.videoId) throw new Error('Lagu tidak ditemukan.')

    return {
        id: video.videoId,
        title: video.title || 'Unknown',
        author: video.author?.name || 'YouTube',
        thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
        duration: video.timestamp || 'Tidak diketahui',
        url: `https://www.youtube.com/watch?v=${video.videoId}`
    }
}

const getAudio = async url => {
    const headers = {
        Origin: 'https://media.ytmp3.gg',
        Referer: 'https://media.ytmp3.gg/',
        'User-Agent': 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36',
        'Content-Type': 'application/json'
    }

    const { data: task } = await axios.post('https://hub.convert1s.com/api/download', {
        url,
        os: 'macos',
        output: { type: 'audio', format: 'mp3', quality: '' },
        audio: { bitrate: '128k' }
    }, { headers, timeout: 20000 })

    if (!task?.statusUrl) throw new Error('Gagal memulai konversi audio.')

    for (let i = 0; i < 20; i++) {
        await sleep(1500)
        const { data } = await axios.get(task.statusUrl, { headers, timeout: 15000 })

        if (data?.status === 'completed' && data.downloadUrl) {
            return data.downloadUrl
        }

        if (['failed', 'error'].includes(data?.status)) {
            throw new Error('Konversi audio gagal.')
        }
    }

    throw new Error('Konversi timeout, coba lagi nanti.')
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
    if (!text?.trim()) {
        return m.reply(`🎵 *PLAY MUSIC*\n\nContoh:\n${usedPrefix + command} Penjaga Hati Nadhif Basalamah\n${usedPrefix + command} https://youtu.be/VIDEO_ID`)
    }

    try {
        const song = await getSong(text.trim())

        let thumbnail
        try {
            const response = await axios.get(song.thumbnail, {
                responseType: 'arraybuffer',
                timeout: 15000
            })
            thumbnail = Buffer.from(response.data)
        } catch {
            thumbnail = { url: song.thumbnail }
        }

        await conn.sendMessage(m.chat, {
            image: thumbnail,
            caption: `🎵 *PLAY MUSIC*\n\n📌 *Judul:* ${song.title}\n👤 *Channel:* ${song.author}\n⏱️ *Durasi:* ${song.duration}\n🔗 *YouTube:* ${song.url}\n\n🎧 Audio sedang diproses...`
        })

        const downloadUrl = await getAudio(song.url)
        const response = await axios.get(downloadUrl, {
            responseType: 'arraybuffer',
            timeout: 60000,
            maxRedirects: 5,
            maxContentLength: 50 * 1024 * 1024
        })

        const audio = Buffer.from(response.data)
        const type = String(response.headers['content-type'] || '')

        if (!audio.length || /text\/html|application\/json/i.test(type)) {
            throw new Error('File audio tidak valid.')
        }

        const filename = song.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120)

        await conn.sendMessage(m.chat, {
            audio,
            mimetype: 'audio/mpeg',
            fileName: `${filename}.mp3`,
            ptt: false
        })
    } catch (error) {
        console.error('[PLAY ERROR]', error)
        await m.reply(`❌ *Gagal memutar lagu*\n\n${error.message || 'Terjadi kesalahan.'}`)
    }
}

handler.help = ['play <judul lagu/link YouTube>']
handler.tags = ['downloader']
handler.command = ['play', 'song', 'lagu', 'musik']

export default handler