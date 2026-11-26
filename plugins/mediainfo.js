import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { spawn, spawnSync } from 'child_process'

const MAX_SIZE = 300 * 1024 * 1024
const TIMEOUT = 120000

const MEDIA_KEYS = [
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage'
]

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
        reject(new Error(`${path.basename(bin)} timeout.`))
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

      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error(
        stderr.slice(-700) || `${path.basename(bin)} exited ${code}`
      ))
    })
  })
}

/* ================= MESSAGE DETECTION ================= */

function collectObjects(root) {
  const result = []
  const seen = new Set()

  function walk(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || seen.has(obj) || depth > 7) {
      return
    }

    seen.add(obj)
    result.push(obj)

    const nestedKeys = [
      'message',
      'msg',
      'fakeObj',
      'ephemeralMessage',
      'viewOnceMessage',
      'viewOnceMessageV2',
      'viewOnceMessageV2Extension',
      'documentWithCaptionMessage',
      'editedMessage'
    ]

    for (const key of nestedKeys) {
      if (obj[key]) walk(obj[key], depth + 1)
    }
  }

  walk(root)
  return result
}

function findMedia(target) {
  const objects = collectObjects(target)

  for (const obj of objects) {
    for (const key of MEDIA_KEYS) {
      if (obj[key] && typeof obj[key] === 'object') {
        return {
          type: key.replace('Message', ''),
          data: obj[key]
        }
      }
    }
  }

  for (const obj of objects) {
    if (
      obj.url &&
      (obj.mediaKey || obj.fileSha256) &&
      obj.mimetype
    ) {
      const mime = String(obj.mimetype)

      return {
        type: mime.startsWith('image/') ? 'image'
          : mime.startsWith('video/') ? 'video'
          : mime.startsWith('audio/') ? 'audio'
          : 'document',
        data: obj
      }
    }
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

async function downloadRawMedia(media) {
  const packages = [
    '@whiskeysockets/baileys',
    '@adiwajshing/baileys'
  ]

  let lastError

  for (const packageName of packages) {
    try {
      const baileys = await import(packageName)

      if (!baileys.downloadContentFromMessage) continue

      const stream = await baileys.downloadContentFromMessage(
        media.data,
        media.type
      )

      return await streamToBuffer(stream)
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Baileys downloader tidak tersedia.')
}

async function getMedia(m, conn) {
  const target = m.quoted || m
  let buffer
  let lastError

  // Download melalui wrapper.
  if (typeof target.download === 'function') {
    try {
      buffer = await target.download()
    } catch (error) {
      lastError = error
    }
  }

  // Download melalui connection.
  if (!buffer && typeof conn.downloadMediaMessage === 'function') {
    try {
      buffer = await conn.downloadMediaMessage(
        target.fakeObj || target
      )
    } catch (error) {
      lastError = error
    }
  }

  // Fallback melalui raw Baileys message.
  if (!buffer) {
    const media = findMedia(target)

    if (media) {
      try {
        buffer = await downloadRawMedia(media)
      } catch (error) {
        lastError = error
      }
    }
  }

  if (!buffer?.length) {
    throw lastError || new Error(
      'Media tidak ditemukan. Reply foto, video, audio, GIF, atau dokumen.'
    )
  }

  buffer = Buffer.from(buffer)

  if (buffer.length > MAX_SIZE) {
    throw new Error('Ukuran file maksimal 300 MB.')
  }

  return buffer
}

/* ================= FILE UTILITIES ================= */

function formatSize(bytes) {
  if (!Number.isFinite(Number(bytes))) return 'Unknown'

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = Number(bytes)
  let index = 0

  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index++
  }

  return `${size.toFixed(index ? 2 : 0)} ${units[index]}`
}

function formatDuration(value) {
  const seconds = Number(value)

  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 'Tidak tersedia'
  }

  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = (seconds % 60).toFixed(2)

  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(5, '0')}`
    : `${minutes}:${String(secs).padStart(5, '0')}`
}

function getHash(buffer) {
  return crypto
    .createHash('sha256')
    .update(buffer)
    .digest('hex')
}

function rational(value) {
  if (!value || value === 'N/A') return 'Unknown'

  const match = String(value).match(
    /^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/
  )

  if (match && Number(match[2]) !== 0) {
    return Number(match[1] / match[2]).toFixed(2)
  }

  return String(value)
}

function cleanValue(value) {
  if (value === undefined || value === null || value === '') {
    return 'Unknown'
  }

  if (Array.isArray(value)) {
    return value.map(cleanValue).join(', ')
  }

  if (typeof value === 'object') {
    return JSON.stringify(value)
  }

  return String(value)
}

function add(lines, label, value) {
  if (
    value === undefined ||
    value === null ||
    value === '' ||
    value === 'N/A'
  ) return

  lines.push(`${label}: ${cleanValue(value)}`)
}

/* ================= FFPROBE ================= */

async function probeMedia(file) {
  const ffprobe = findBin('ffprobe')

  if (!ffprobe) {
    throw new Error('FFprobe tidak ditemukan.')
  }

  const { stdout } = await run(ffprobe, [
    '-v', 'error',
    '-show_format',
    '-show_streams',
    '-show_chapters',
    '-of', 'json',
    file
  ])

  return JSON.parse(stdout)
}

function getSafeTags(tags = {}) {
  const safe = []

  for (const [key, value] of Object.entries(tags)) {
    const name = key.toLowerCase()

    if (
      /gps|location|latitude|longitude|serial|device.?id/i.test(name)
    ) continue

    if (value === undefined || value === null) continue

    safe.push(`${key}: ${cleanValue(value).slice(0, 250)}`)
  }

  return safe
}

function analyzeVideoStream(stream, index) {
  const lines = [`[VIDEO STREAM ${index}]`]

  add(lines, 'Codec', stream.codec_name)
  add(lines, 'Codec Long Name', stream.codec_long_name)
  add(lines, 'Profile', stream.profile)
  add(lines, 'Codec Tag', stream.codec_tag_string)
  add(lines, 'Resolution', `${stream.width}x${stream.height}`)
  add(lines, 'Pixel Format', stream.pix_fmt)
  add(lines, 'Bit Depth', stream.bits_per_raw_sample)
  add(lines, 'Level', stream.level)
  add(lines, 'Field Order', stream.field_order)
  add(lines, 'Sample Aspect Ratio', stream.sample_aspect_ratio)
  add(lines, 'Display Aspect Ratio', stream.display_aspect_ratio)
  add(lines, 'Average FPS', rational(stream.avg_frame_rate))
  add(lines, 'Real FPS', rational(stream.r_frame_rate))
  add(lines, 'Frames', stream.nb_frames)
  add(lines, 'Stream Duration', formatDuration(stream.duration))
  add(lines, 'Bitrate', stream.bit_rate ? `${formatSize(Number(stream.bit_rate) / 8)}/s` : null)
  add(lines, 'Color Range', stream.color_range)
  add(lines, 'Color Space', stream.color_space)
  add(lines, 'Color Transfer', stream.color_transfer)
  add(lines, 'Color Primaries', stream.color_primaries)
  add(lines, 'Chroma Location', stream.chroma_location)
  add(lines, 'Reference Frames', stream.refs)
  add(lines, 'B-Frames', stream.has_b_frames)
  add(lines, 'Encoder', stream.tags?.encoder)
  add(lines, 'Language', stream.tags?.language)
  add(lines, 'Title', stream.tags?.title)

  for (const side of stream.side_data_list || []) {
    if (side.rotation !== undefined) {
      add(lines, 'Rotation', `${side.rotation}°`)
    }

    add(lines, 'Side Data Type', side.side_data_type)
  }

  return lines
}

function analyzeAudioStream(stream, index) {
  const lines = [`[AUDIO STREAM ${index}]`]

  add(lines, 'Codec', stream.codec_name)
  add(lines, 'Codec Long Name', stream.codec_long_name)
  add(lines, 'Profile', stream.profile)
  add(lines, 'Codec Tag', stream.codec_tag_string)
  add(lines, 'Sample Rate', stream.sample_rate ? `${stream.sample_rate} Hz` : null)
  add(lines, 'Channels', stream.channels)
  add(lines, 'Channel Layout', stream.channel_layout)
  add(lines, 'Sample Format', stream.sample_fmt)
  add(lines, 'Bits per Sample', stream.bits_per_sample)
  add(lines, 'Bits per Raw Sample', stream.bits_per_raw_sample)
  add(lines, 'Bitrate', stream.bit_rate ? `${formatSize(Number(stream.bit_rate) / 8)}/s` : null)
  add(lines, 'Duration', formatDuration(stream.duration))
  add(lines, 'Language', stream.tags?.language)
  add(lines, 'Title', stream.tags?.title)

  return lines
}

function analyzeOtherStream(stream, index) {
  const lines = [`[${String(stream.codec_type || 'OTHER').toUpperCase()} STREAM ${index}]`]

  add(lines, 'Codec', stream.codec_name)
  add(lines, 'Codec Long Name', stream.codec_long_name)
  add(lines, 'Language', stream.tags?.language)
  add(lines, 'Title', stream.tags?.title)

  return lines
}

function analyzeFFprobe(data) {
  const lines = []
  const streams = data.streams || []
  const format = data.format || {}

  lines.push('========== CONTAINER / FORMAT ==========')

  add(lines, 'Format', format.format_name)
  add(lines, 'Format Description', format.format_long_name)
  add(lines, 'Duration', formatDuration(format.duration))
  add(lines, 'Container Size', format.size ? formatSize(Number(format.size)) : null)
  add(lines, 'Overall Bitrate', format.bit_rate ? `${formatSize(Number(format.bit_rate) / 8)}/s` : null)
  add(lines, 'Start Time', format.start_time)
  add(lines, 'Number of Streams', streams.length)

  const counts = {
    video: streams.filter(s => s.codec_type === 'video').length,
    audio: streams.filter(s => s.codec_type === 'audio').length,
    subtitle: streams.filter(s => s.codec_type === 'subtitle').length,
    other: streams.filter(s => !['video', 'audio', 'subtitle'].includes(s.codec_type)).length
  }

  add(lines, 'Video Streams', counts.video)
  add(lines, 'Audio Streams', counts.audio)
  add(lines, 'Subtitle Streams', counts.subtitle)
  add(lines, 'Other Streams', counts.other)

  for (const [i, stream] of streams.entries()) {
    lines.push('')

    if (stream.codec_type === 'video') {
      lines.push(...analyzeVideoStream(stream, i + 1))
    } else if (stream.codec_type === 'audio') {
      lines.push(...analyzeAudioStream(stream, i + 1))
    } else {
      lines.push(...analyzeOtherStream(stream, i + 1))
    }

    for (const [key, value] of Object.entries(stream.disposition || {})) {
      if (Number(value) === 1) {
        add(lines, 'Disposition', key)
      }
    }

    const tags = getSafeTags(stream.tags)

    if (tags.length) {
      lines.push('Stream Metadata:')
      lines.push(...tags)
    }
  }

  if (data.chapters?.length) {
    lines.push('')
    lines.push('========== CHAPTERS ==========')

    data.chapters.forEach((chapter, i) => {
      const title = chapter.tags?.title || 'Untitled'

      lines.push(
        `${i + 1}. ${title} (${chapter.start_time || '?'} - ${chapter.end_time || '?'})`
      )
    })
  }

  const tags = getSafeTags(format.tags)

  if (tags.length) {
    lines.push('')
    lines.push('========== FORMAT METADATA ==========')
    lines.push(...tags)
  }

  return lines
}

/* ================= EXIFTOOL ================= */

async function probeExif(file) {
  const exiftool = findBin('exiftool')

  if (!exiftool) return null

  const { stdout } = await run(exiftool, [
    '-json',
    '-G1',
    '-s',
    '-n',
    '--',
    file
  ])

  const result = JSON.parse(stdout)

  return result?.[0] || null
}

function analyzeExif(data) {
  const lines = []
  let gpsFound = false
  let serialFound = false

  const entries = Object.entries(data)

  for (const [key, value] of entries) {
    if (key === 'SourceFile') continue

    if (/gps|latitude|longitude|location/i.test(key)) {
      gpsFound = true
      continue
    }

    if (/serial|device.?id/i.test(key)) {
      serialFound = true
      continue
    }

    if (
      /FileName|Directory|FileSize|FilePermissions|FileModifyDate/i.test(key)
    ) continue

    if (value === null || value === undefined || value === '') continue

    const formatted = cleanValue(value).slice(0, 350)
    lines.push(`${key}: ${formatted}`)
  }

  if (gpsFound) {
    lines.push('GPS Metadata: Tersedia (koordinat disembunyikan demi privasi)')
  }

  if (serialFound) {
    lines.push('Device/Serial ID: Tersedia (nomor disembunyikan)')
  }

  return lines
}

/* ================= REPORT ================= */

function splitMessages(text, limit = 3500) {
  const result = []
  let current = ''

  for (const line of text.split('\n')) {
    if ((current + '\n' + line).length > limit && current) {
      result.push(current)
      current = line
    } else {
      current += (current ? '\n' : '') + line
    }
  }

  if (current) result.push(current)

  return result
}

function detectMime(target, rawMedia, exif, probe) {
  const mime =
    target?.mimetype ||
    target?.msg?.mimetype ||
    rawMedia?.data?.mimetype ||
    ''

  if (mime) return mime

  const fileType = exif?.['File:MIMEType']
  if (fileType) return fileType

  const video = probe?.streams?.some(s => s.codec_type === 'video')
  const audio = probe?.streams?.some(s => s.codec_type === 'audio')

  if (video) return 'video/unknown'
  if (audio) return 'audio/unknown'

  return 'application/octet-stream'
}

function getFileName(target, rawMedia) {
  return (
    target?.fileName ||
    target?.msg?.fileName ||
    rawMedia?.data?.fileName ||
    rawMedia?.data?.filename ||
    'media-file'
  )
}

/* ================= HANDLER ================= */

let handler = async (m, { conn, usedPrefix, command }) => {
  let tempDir

  try {
    const target = m.quoted || m
    const rawMedia = findMedia(target)

    if (!m.quoted && !rawMedia) {
      return conn.sendMessage(m.chat, {
        text: [
          '*MEDIA INFORMATION*',
          '',
          'Reply atau kirim media dengan command untuk melihat seluruh spesifikasinya.',
          '',
          'Supported:',
          '- Image / Photo',
          '- Video',
          '- Audio / Music',
          '- GIF',
          '- Sticker',
          '- PDF / Document',
          '- Other files',
          '',
          `Example: ${usedPrefix + command}`
        ].join('\n')
      }, { quoted: m })
    }

    await conn.sendMessage(m.chat, {
      text: 'MEDIA INSPECTOR\n\nMengunduh file dan membaca metadata...'
    }, { quoted: m })

    const buffer = await getMedia(m, conn)

    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'media-info-')
    )

    const file = path.join(tempDir, 'media.bin')

    fs.writeFileSync(file, buffer)

    const [exifResult, probeResult] = await Promise.allSettled([
      probeExif(file),
      probeMedia(file)
    ])

    const exif = exifResult.status === 'fulfilled'
      ? exifResult.value
      : null

    const probe = probeResult.status === 'fulfilled'
      ? probeResult.value
      : null

    const mime = detectMime(target, rawMedia, exif, probe)
    const filename = getFileName(target, rawMedia)

    const lines = [
      '*MEDIA INFORMATION REPORT*',
      '',
      '========== GENERAL =========='
    ]

    add(lines, 'File Name', filename)
    add(lines, 'MIME Type', mime)
    add(lines, 'Extension', exif?.['File:FileTypeExtension'])
    add(lines, 'Detected Format', exif?.['File:FileType'])
    add(lines, 'File Size', formatSize(buffer.length))
    add(lines, 'File Size Bytes', buffer.length)
    add(lines, 'SHA-256', getHash(buffer))

    if (probe) {
      lines.push('')
      lines.push(...analyzeFFprobe(probe))
    } else {
      lines.push('')
      lines.push('FFprobe: Format tidak didukung atau tidak memiliki media stream.')
    }

    if (exif) {
      const metadata = analyzeExif(exif)

      if (metadata.length) {
        lines.push('')
        lines.push('========== EXIF / EMBEDDED METADATA ==========')
        lines.push(...metadata)
      }
    } else {
      lines.push('')
      lines.push('EXIF: ExifTool tidak tersedia atau metadata tidak ditemukan.')
    }

    lines.push('')
    lines.push('========== INSPECTOR STATUS ==========')
    lines.push(`FFprobe: ${probe ? 'SUCCESS' : 'UNAVAILABLE / UNSUPPORTED'}`)
    lines.push(`ExifTool: ${exif ? 'SUCCESS' : 'UNAVAILABLE / NO METADATA'}`)

    const report = lines.join('\n')
    const chunks = splitMessages(report)

    for (let i = 0; i < chunks.length; i++) {
      await conn.sendMessage(m.chat, {
        text: chunks[i]
      }, { quoted: i === 0 ? m : undefined })
    }

  } catch (error) {
    await conn.sendMessage(m.chat, {
      text: `*MEDIA INSPECTOR FAILED*\n\n${error.message}`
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

handler.help = ['mediainfo']
handler.tags = ['tools']
handler.command = /^(mediainfo|cekmedia|cekspek|specmedia|inspectmedia)$/i
handler.limit = true

export default handler