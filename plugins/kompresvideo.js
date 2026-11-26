import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn, spawnSync } from 'child_process'

const MAX_SIZE = 300 * 1024 * 1024
const MAX_DURATION = 600
const TIMEOUT = 15 * 60 * 1000

function findBin(name) {
  try {
    const result = spawnSync(
      process.platform === 'win32' ? 'where' : 'which',
      [name],
      { encoding: 'utf8' }
    )

    const found = (result.stdout || '')
      .split(/\r?\n/)
      .map(v => v.trim())
      .find(Boolean)

    if (found && fs.existsSync(found)) return found
  } catch {}

  const dirs = [
    process.env.PREFIX ? path.join(process.env.PREFIX, 'bin') : null,
    '/data/data/com.termux/files/usr/bin',
    '/usr/bin',
    '/usr/local/bin'
  ].filter(Boolean)

  for (const dir of dirs) {
    const file = path.join(dir, name)
    if (fs.existsSync(file)) return file
  }

  return null
}

function run(bin, args, timeout = TIMEOUT) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''
    let finished = false

    const timer = setTimeout(() => {
      proc.kill('SIGKILL')

      if (!finished) {
        finished = true
        reject(new Error('Proses encoding timeout.'))
      }
    }, timeout)

    proc.stdout.on('data', data => {
      stdout += data.toString()
    })

    proc.stderr.on('data', data => {
      stderr = (stderr + data.toString()).slice(-10000)
    })

    proc.on('error', error => {
      clearTimeout(timer)

      if (!finished) {
        finished = true
        reject(error)
      }
    })

    proc.on('close', code => {
      clearTimeout(timer)

      if (finished) return
      finished = true

      if (code === 0) {
        resolve({ stdout, stderr })
      } else {
        reject(new Error(
          stderr.slice(-700) || `Process exited with code ${code}`
        ))
      }
    })
  })
}

function formatSize(bytes) {
  if (bytes >= 1073741824) {
    return `${(bytes / 1073741824).toFixed(2)} GB`
  }

  if (bytes >= 1048576) {
    return `${(bytes / 1048576).toFixed(2)} MB`
  }

  return `${(bytes / 1024).toFixed(2)} KB`
}

function formatDuration(seconds) {
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const secs = total % 60

  return `${minutes}:${String(secs).padStart(2, '0')}`
}

function parsePercent(text) {
  const value = String(text || '')
    .trim()
    .replace(/^custom\s+/i, '')
    .replace(/%$/, '')

  if (!value) return null

  if (!/^\d{1,3}$/.test(value)) {
    throw new Error('Persentase tidak valid.')
  }

  const percent = Number(value)

  if (percent < 10 || percent > 95) {
    throw new Error('Custom harus antara 10% sampai 95%.')
  }

  return percent
}

/* ================= VIDEO MESSAGE DETECTION ================= */

function looksLikeVideo(obj) {
  if (!obj || typeof obj !== 'object') return false

  return (
    String(obj.mimetype || '').startsWith('video/') ||
    (
      (obj.url || obj.directPath) &&
      (obj.mediaKey || obj.fileSha256)
    )
  )
}

function findVideoMessage(message) {
  if (!message) return null

  const q = message

  const candidates = [
    q.msg?.videoMessage,
    q.msg?.message?.videoMessage,
    q.message?.videoMessage,
    q.fakeObj?.message?.videoMessage,
    q.videoMessage,
    q.msg,
    q.message
  ]

  for (const candidate of candidates) {
    if (looksLikeVideo(candidate)) return candidate
  }

  const contexts = [
    q.msg?.contextInfo?.quotedMessage,
    q.msg?.extendedTextMessage?.contextInfo?.quotedMessage,
    q.message?.extendedTextMessage?.contextInfo?.quotedMessage,
    q.fakeObj?.message?.extendedTextMessage?.contextInfo?.quotedMessage
  ]

  for (const context of contexts) {
    if (looksLikeVideo(context?.videoMessage)) {
      return context.videoMessage
    }
  }

  if (
    /video/i.test(String(q.mtype || q.type || '')) &&
    q.msg
  ) {
    return q.msg
  }

  return null
}

async function streamToBuffer(stream) {
  const chunks = []

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk))
  }

  return Buffer.concat(chunks)
}

async function downloadBaileysVideo(rawVideo) {
  const packages = [
    '@whiskeysockets/baileys',
    '@adiwajshing/baileys'
  ]

  let lastError

  for (const packageName of packages) {
    try {
      const baileys = await import(packageName)

      if (typeof baileys.downloadContentFromMessage !== 'function') {
        continue
      }

      const stream = await baileys.downloadContentFromMessage(
        rawVideo,
        'video'
      )

      return await streamToBuffer(stream)
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Baileys media downloader tidak tersedia.')
}

async function downloadTarget(target, conn) {
  let lastError

  // Method download milik quoted wrapper.
  if (typeof target.download === 'function') {
    try {
      const result = await target.download()
      if (result?.length) return Buffer.from(result)
    } catch (error) {
      lastError = error
    }
  }

  // Method downloader milik connection jika tersedia.
  if (typeof conn.downloadMediaMessage === 'function') {
    try {
      const result = await conn.downloadMediaMessage(
        target.fakeObj || target
      )

      if (result?.length) return Buffer.from(result)
    } catch (error) {
      lastError = error
    }
  }

  // Fallback langsung dari raw video message Baileys.
  const rawVideo = findVideoMessage(target)

  if (rawVideo) {
    try {
      const result = await downloadBaileysVideo(rawVideo)
      if (result?.length) return result
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Gagal mengunduh media video.')
}

async function getVideo(m, conn) {
  // Prioritas pertama: video yang di-reply.
  if (m.quoted) {
    try {
      const buffer = await downloadTarget(m.quoted, conn)

      if (buffer.length > MAX_SIZE) {
        throw new Error('Ukuran video maksimal 300 MB.')
      }

      return buffer
    } catch (error) {
      // Coba baca media langsung pada pesan command.
      if (!findVideoMessage(m)) throw error
    }
  }

  // Prioritas kedua: video dikirim langsung bersama command.
  const buffer = await downloadTarget(m, conn)

  if (!buffer?.length) {
    throw new Error(
      'Video tidak ditemukan. Reply video atau kirim video dengan caption command.'
    )
  }

  if (buffer.length > MAX_SIZE) {
    throw new Error('Ukuran video maksimal 300 MB.')
  }

  return buffer
}

/* ================= VIDEO METADATA ================= */

function positiveNumber(value) {
  const number = Number(value)

  return Number.isFinite(number) && number > 0
    ? number
    : null
}

function parseTimeBase(value) {
  const match = String(value || '').match(/^(\d+)\/(\d+)$/)

  if (!match) return null

  const numerator = Number(match[1])
  const denominator = Number(match[2])

  if (!denominator) return null

  return numerator / denominator
}

function parseFps(value) {
  const match = String(value || '').match(
    /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/
  )

  if (match) {
    const denominator = Number(match[2])
    if (!denominator) return null

    return positiveNumber(Number(match[1]) / denominator)
  }

  return positiveNumber(value)
}

async function getMetadata(file) {
  const ffprobe = findBin('ffprobe')

  if (!ffprobe) {
    throw new Error('FFprobe tidak ditemukan. Install FFmpeg terlebih dahulu.')
  }

  const args = [
    '-v', 'error',
    '-show_entries',
    'format=duration,size:stream=codec_type,width,height,duration,duration_ts,time_base,avg_frame_rate,r_frame_rate,nb_frames',
    '-of', 'json',
    file
  ]

  let { stdout } = await run(ffprobe, args, 60000)
  let data = JSON.parse(stdout)

  const streams = data.streams || []
  const video = streams.find(s => s.codec_type === 'video')

  if (!video) {
    throw new Error('File bukan video yang valid.')
  }

  // Jangan menerima duration -1 atau N/A.
  let duration =
    positiveNumber(data.format?.duration) ||
    positiveNumber(video.duration)

  // Fallback dari duration_ts * time_base.
  if (!duration) {
    const timestamp = positiveNumber(video.duration_ts)
    const timeBase = parseTimeBase(video.time_base)

    if (timestamp && timeBase) {
      duration = positiveNumber(timestamp * timeBase)
    }
  }

  // Fallback terakhir: hitung jumlah frame jika metadata durasi kosong.
  if (!duration) {
    const fallback = await run(ffprobe, [
      '-v', 'error',
      '-count_frames',
      '-show_entries',
      'stream=codec_type,width,height,nb_read_frames,avg_frame_rate,r_frame_rate',
      '-of', 'json',
      file
    ], 180000)

    data = JSON.parse(fallback.stdout)

    const countedVideo = data.streams?.find(
      s => s.codec_type === 'video'
    )

    const frames = positiveNumber(countedVideo?.nb_read_frames)
    const fps =
      parseFps(countedVideo?.avg_frame_rate) ||
      parseFps(countedVideo?.r_frame_rate)

    if (frames && fps) {
      duration = frames / fps
    }
  }

  if (!duration) {
    throw new Error(
      'Durasi video tidak dapat dibaca. File mungkin rusak atau metadata tidak lengkap.'
    )
  }

  return {
    width: Number(video.width),
    height: Number(video.height),
    duration,
    audio: streams.some(s => s.codec_type === 'audio')
  }
}

/* ================= COMPRESSION ENGINE ================= */

function cleanupPassLogs(dir) {
  try {
    for (const file of fs.readdirSync(dir)) {
      if (file.startsWith('ffmpeg-pass')) {
        fs.rmSync(path.join(dir, file), { force: true })
      }
    }
  } catch {}
}

async function compressVideo(input, output, originalSize, meta, percent, dir) {
  const ffmpeg = findBin('ffmpeg')

  if (!ffmpeg) {
    throw new Error('FFmpeg tidak ditemukan di server.')
  }

  if (!Number.isFinite(meta.duration) || meta.duration <= 0) {
    throw new Error('Durasi video tidak valid untuk proses kompresi.')
  }

  const targetSize = originalSize * (percent / 100)

  const totalBitrate = Math.floor(
    (targetSize * 8 / meta.duration) * 0.97
  )

  const audioBitrate = meta.audio
    ? Math.min(
        128000,
        Math.max(16000, Math.floor(totalBitrate * 0.10))
      )
    : 0

  // Jangan langsung gagal hanya karena target bitrate kecil.
  const videoBitrate = Math.max(
    30000,
    totalBitrate - audioBitrate
  )

  const passlog = path.join(dir, 'ffmpeg-pass')
  const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null'

  try {
    // PASS 1
    await run(ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', input,
      '-map', '0:v:0',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-b:v', String(videoBitrate),
      '-pass', '1',
      '-passlogfile', passlog,
      '-an',
      '-f', 'null',
      nullDevice
    ])

    // PASS 2
    await run(ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', input,
      '-map', '0:v:0',
      ...(meta.audio ? ['-map', '0:a:0?'] : []),
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-b:v', String(videoBitrate),
      '-pass', '2',
      '-passlogfile', passlog,
      ...(meta.audio
        ? ['-c:a', 'aac', '-b:a', String(audioBitrate)]
        : ['-an']),
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-sn',
      '-dn',
      output
    ])

  } finally {
    cleanupPassLogs(dir)
  }

  if (!fs.existsSync(output) || fs.statSync(output).size < 1024) {
    throw new Error('Hasil kompresi tidak valid.')
  }

  return { targetSize, videoBitrate, audioBitrate }
}

/* ================= HANDLER ================= */

let handler = async (m, { conn, text, usedPrefix, command }) => {
  let tempDir

  try {
    const percent = parsePercent(text)

    if (!percent) {
      return conn.sendMessage(m.chat, {
        text: [
          '*VIDEO COMPRESSOR*',
          '',
          '75% - Target ukuran 75% dari asli',
          '50% - Target ukuran 50% dari asli',
          '25% - Target ukuran 25% dari asli',
          'Custom - Tentukan persentase sendiri',
          '',
          '*Contoh penggunaan:*',
          `${usedPrefix + command} 75`,
          `${usedPrefix + command} 50`,
          `${usedPrefix + command} 25`,
          `${usedPrefix + command} custom 40`,
          '',
          'Cara menggunakan:',
          '1. Reply video dengan command.',
          '2. Atau kirim video langsung dengan caption command.'
        ].join('\n')
      }, { quoted: m })
    }

    await conn.sendMessage(m.chat, {
      text: [
        '*VIDEO COMPRESSOR*',
        '',
        `Target ukuran: ${percent}%`,
        'Mengambil video...'
      ].join('\n')
    }, { quoted: m })

    const buffer = await getVideo(m, conn)

    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'video-compressor-')
    )

    const input = path.join(tempDir, 'original.mp4')
    const output = path.join(tempDir, 'compressed.mp4')

    fs.writeFileSync(input, buffer)

    const meta = await getMetadata(input)

    if (meta.duration > MAX_DURATION) {
      throw new Error('Durasi video maksimal 10 menit.')
    }

    await conn.sendMessage(m.chat, {
      text: [
        '*VIDEO ANALYSIS*',
        '',
        `Resolution: ${meta.width}x${meta.height}`,
        `Duration: ${formatDuration(meta.duration)}`,
        `Original Size: ${formatSize(buffer.length)}`,
        `Target Size: ${formatSize(buffer.length * percent / 100)}`,
        '',
        'Memulai 2-pass encoding...'
      ].join('\n')
    }, { quoted: m })

    await compressVideo(
      input,
      output,
      buffer.length,
      meta,
      percent,
      tempDir
    )

    const outputSize = fs.statSync(output).size
    const result = fs.readFileSync(output)

    const actualPercent = outputSize / buffer.length * 100
    const reduction = 100 - actualPercent

    await conn.sendMessage(m.chat, {
      video: result,
      mimetype: 'video/mp4',
      fileName: 'compressed_video.mp4',
      caption: [
        '*VIDEO COMPRESSION COMPLETED*',
        '',
        `Original Size: ${formatSize(buffer.length)}`,
        `Compressed Size: ${formatSize(outputSize)}`,
        `Target: ${percent}%`,
        `Actual: ${actualPercent.toFixed(1)}%`,
        `Size Reduction: ${reduction.toFixed(1)}%`,
        `Resolution: ${meta.width}x${meta.height}`,
        `Duration: ${formatDuration(meta.duration)}`,
        '',
        'Compression finished successfully.'
      ].join('\n')
    }, { quoted: m })

  } catch (error) {
    await conn.sendMessage(m.chat, {
      text: `*VIDEO COMPRESSION FAILED*\n\n${error.message}`
    }, { quoted: m })

  } finally {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, {
        recursive: true,
        force: true
      })
    }
  }
}

handler.help = [
  'compress <75|50|25|custom %>'
]

handler.tags = ['tools']
handler.command = /^(compress|kompres|compressvideo|kompresvideo)$/i
handler.limit = true

export default handler