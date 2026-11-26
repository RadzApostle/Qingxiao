import { execFile } from 'child_process'
import { promisify } from 'util'
import { mkdtemp, readFile, writeFile, rm, stat } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

const exec = promisify(execFile)
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'

const batasWaktu = (pekerjaan, waktu, nama) => {
    let timer

    return Promise.race([
        Promise.resolve().then(pekerjaan),
        new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(new Error(`${nama} melewati batas waktu ${waktu / 1000} detik.`))
            }, waktu)
        })
    ]).finally(() => clearTimeout(timer))
}

const detailError = error => {
    const detail = [
        error?.stderr,
        error?.stdout,
        error?.message
    ].map(nilai => {
        if (Buffer.isBuffer(nilai)) return nilai.toString()
        return typeof nilai === 'string' ? nilai : ''
    }).filter(Boolean).join('\n')

    return detail.replace(/\u001b\[[0-9;]*m/g, '').slice(-1200) || 'Penyebab tidak diketahui.'
}

const prosesFFmpeg = async args => {
    try {
        return await exec(ffmpeg, args, {
            encoding: 'utf8',
            timeout: 60000,
            maxBuffer: 5 * 1024 * 1024
        })
    } catch (error) {
        throw new Error(detailError(error))
    }
}

let handler = async (m, { conn }) => {
    if (!m.quoted) {
        return m.reply('Balas video yang ingin dijadikan sound sticker dengan perintah .sfx')
    }

    let folder
    let tahap = 'Persiapan'

    try {
        await m.reply('Video diterima. Sedang mempersiapkan proses sound sticker.')

        const quoted = m.quoted

        const mime = String(
            quoted.mimetype ||
            quoted.msg?.mimetype ||
            quoted.message?.videoMessage?.mimetype ||
            ''
        )

        const tipe = String(quoted.mtype || quoted.type || '')

        if (!mime.startsWith('video/') && !/video/i.test(tipe)) {
            throw new Error('Media yang dibalas bukan video. Kirim video MP4 yang memiliki suara.')
        }

        tahap = 'Pemeriksaan FFmpeg'

        const encoder = await batasWaktu(
            () => prosesFFmpeg(['-hide_banner', '-encoders']),
            15000,
            'Pemeriksaan FFmpeg'
        )

        const daftarEncoder = encoder.stdout + encoder.stderr

        if (!daftarEncoder.includes('libwebp_anim')) {
            throw new Error('FFmpeg belum mendukung encoder libwebp_anim.')
        }

        if (!daftarEncoder.includes('libopus')) {
            throw new Error('FFmpeg belum mendukung encoder libopus.')
        }

        tahap = 'Mengunduh video'

        let hasilVideo

        if (typeof quoted.download === 'function') {
            hasilVideo = await batasWaktu(
                () => quoted.download(),
                45000,
                'Download video'
            )
        } else if (typeof conn.downloadMediaMessage === 'function') {
            hasilVideo = await batasWaktu(
                () => conn.downloadMediaMessage(quoted),
                45000,
                'Download video'
            )
        } else {
            throw new Error('Fungsi download media tidak ditemukan pada bot.')
        }

        if (!hasilVideo || !hasilVideo.length) {
            throw new Error('Video berhasil diminta tetapi hasil download kosong.')
        }

        const videoBuffer = Buffer.from(hasilVideo)

        if (videoBuffer.length > 35 * 1024 * 1024) {
            throw new Error('Ukuran video melebihi batas 35 MB.')
        }

        await m.reply('Video berhasil diunduh. Sedang mengolah animasi dan suara.')

        folder = await mkdtemp(path.join(tmpdir(), 'qingxiao-sfx-'))

        const input = path.join(folder, 'video.mp4')
        const webp = path.join(folder, 'sticker.webp')
        const audio = path.join(folder, 'audio.ogg')

        await writeFile(input, videoBuffer)

        tahap = 'Membuat animated WebP'

        const profil = [
            { fps: 12, kualitas: 45, skala: 512 },
            { fps: 10, kualitas: 35, skala: 512 },
            { fps: 8, kualitas: 25, skala: 384 }
        ]

        let stickerBuffer

        for (const opsi of profil) {
            await prosesFFmpeg([
                '-hide_banner',
                '-loglevel', 'error',
                '-y',
                '-i', input,
                '-t', '6',
                '-an',
                '-vf',
                `fps=${opsi.fps},scale=${opsi.skala}:${opsi.skala}:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p`,
                '-vsync', '0',
                '-c:v', 'libwebp_anim',
                '-lossless', '0',
                '-q:v', String(opsi.kualitas),
                '-compression_level', '6',
                '-loop', '0',
                webp
            ])

            stickerBuffer = await readFile(webp)

            if (stickerBuffer.length > 0 && stickerBuffer.length <= 500000) {
                break
            }
        }

        const ukuranSticker = await stat(webp)

        if (!ukuranSticker.size) {
            throw new Error('File animated WebP kosong.')
        }

        if (ukuranSticker.size > 500000) {
            throw new Error('Ukuran sticker masih melebihi 500 KB. Gunakan video lebih pendek.')
        }

        tahap = 'Mengolah audio menjadi Opus'

        await prosesFFmpeg([
            '-hide_banner',
            '-loglevel', 'error',
            '-y',
            '-i', input,
            '-map', '0:a:0',
            '-t', '6',
            '-vn',
            '-c:a', 'libopus',
            '-b:a', '48k',
            '-ac', '1',
            '-ar', '48000',
            '-application', 'voip',
            '-f', 'ogg',
            audio
        ])

        const audioBuffer = await readFile(audio)

        if (!audioBuffer.length) {
            throw new Error('Audio hasil konversi kosong.')
        }

        tahap = 'Mengirim Sound Sticker'

        await m.reply('Konversi selesai. Sedang mengirim sound sticker.')

        await conn.sendMessage(m.chat, {
            sticker: stickerBuffer,
            isAnimated: true,
            stickerAudio: audioBuffer
        }, {
            quoted: m
        })

        await m.reply('Sound sticker berhasil dikirim.')

    } catch (error) {
        await m.reply(
            `Sound sticker gagal diproses.\n\nTahap: ${tahap}\n\nPenyebab:\n${detailError(error)}`
        )
    } finally {
        if (folder) {
            try {
                await rm(folder, {
                    recursive: true,
                    force: true
                })
            } catch {}
        }
    }
}

handler.help = ['sfx']
handler.tags = ['sticker']
handler.command = /^sfx$/i
handler.limit = false

export default handler