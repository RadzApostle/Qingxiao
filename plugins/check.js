import axios from 'axios'

const API = 'https://www.cutefish.my.id/api'

const formatNum = num => Number(num || 0).toLocaleString('id-ID')

const formatSize = size => {
    const bytes = Number(size || 0)
    return bytes ? `${(bytes / 1048576).toFixed(2)} MB` : 'Tidak diketahui'
}

const getData = async (path, url) => {
    const { data } = await axios.get(`${API}/${path}`, {
        params: { url },
        timeout: 60000
    })
    return data
}

let handler = async (m, { text, usedPrefix, command }) => {
    const url = (text || '').trim()

    if (!url || !/^https?:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\//i.test(url)) {
        return m.reply(
            `TIKTOK VIDEO CHECKER\n\n` +
            `Contoh:\n${usedPrefix + command} https://vt.tiktok.com/xxxxx`
        )
    }

    try {
        await m.reply('Sedang memeriksa statistik TikTok...')

        const data = await getData('tiktok-resolve', url)

        if (!data || (!data.play && !data.hdplay)) {
            throw new Error('Data video tidak ditemukan.')
        }

        let meta = {}
        try {
            meta = await getData('tiktok-fps', data.play || data.hdplay)
        } catch {}

        const views = Number(data.play_count || 0)
        const likes = Number(data.digg_count || 0)
        const comments = Number(data.comment_count || 0)
        const shares = Number(data.share_count || 0)
        const saves = Number(data.collect_count || 0)

        const engagement = views
            ? ((likes + comments + shares + saves) / views * 100).toFixed(2)
            : '0.00'

        const width = Number(meta.width || data.w || 0)
        const height = Number(meta.height || data.h || 0)
        const size = Number(meta.size || data.size || 0)
        const duration = Number(meta.duration || data.duration || 0)

        const bitrate = size && duration
            ? `${(size * 8 / duration / 1000).toFixed(0)} kbps`
            : 'Tidak diketahui'

        let shadowban = 'UNKNOWN'
        let shadowbanInfo = 'Data API tidak cukup untuk memastikan status shadowban.'

        if (typeof data.is_nff_or_nr === 'boolean') {
            if (data.is_nff_or_nr) {
                shadowban = 'RESTRICTED'
                shadowbanInfo = 'Video ditandai oleh indikator API. Ini bukan bukti pasti shadowban.'
            } else {
                shadowban = 'SAFE'
                shadowbanInfo = 'Indikator API tidak menandai video. Status shadowban belum dapat dipastikan.'
            }
        }

        const caption =
            `TIKTOK VIDEO CHECKER\n\n` +
            `Kreator: ${data.author_nickname || 'Tidak diketahui'}\n` +
            `Username: @${data.author_unique_id || 'unknown'}\n` +
            `Region: ${data.region || 'Tidak diketahui'}\n` +
            `Caption: ${data.title || '-'}\n\n` +
            `Views: ${formatNum(views)}\n` +
            `Likes: ${formatNum(likes)}\n` +
            `Komentar: ${formatNum(comments)}\n` +
            `Shares: ${formatNum(shares)}\n` +
            `Saves: ${formatNum(saves)}\n` +
            `Engagement: ${engagement}%\n\n` +
            `Shadowban Status: ${shadowban}\n` +
            `Keterangan: ${shadowbanInfo}\n\n` +
            `Resolusi: ${width && height ? `${width} × ${height}` : 'Tidak diketahui'}\n` +
            `FPS: ${meta.fps || 'Tidak diketahui'}\n` +
            `Ukuran: ${formatSize(size)}\n` +
            `Bitrate: ${bitrate}\n` +
            `Durasi: ${duration ? `${duration} detik` : 'Tidak diketahui'}\n` +
            `Video ID: ${data.id || '-'}\n` +
            `Upload: ${data.create_time ? new Date(Number(data.create_time) * 1000).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'Tidak diketahui'}`

        await m.reply(caption)
    } catch (error) {
        console.error('[CHECK TIKTOK]', error.response?.data || error.message)
        await m.reply(
            `Gagal mengecek video TikTok.\n\n` +
            `${error.response?.status ? `HTTP ${error.response.status}` : error.message || 'API tidak merespons.'}\n` +
            `Coba lagi beberapa saat.`
        )
    }
}

handler.help = ['check <link TikTok>']
handler.tags = ['tools']
handler.command = ['check']

export default handler