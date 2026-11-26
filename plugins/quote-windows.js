/*
 * Quote Windows (QW)
 * Creator: JavraaSaturn
 * Base: JavraTools
 * Saluran: https://whatsapp.com/channel/0029VbDYdp55fM5hFodFIX1a
 *
 * Adaptasi untuk Qingxiao Botz oleh Radz:
 * - CommonJS/Telegram diganti ke Node.js ESM/WhatsApp Baileys.
 * - Mesin gambar memakai sharp yang sudah tersedia di package.json Qingxiao.
 * - Template diunduh sekali dan disimpan di data/qwindows/.
 *
 * Penggunaan: .qw teks kamu
 *             reply pesan teks lalu .qw
 */

import fs from 'fs'
import path from 'path'
import axios from 'axios'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function findProjectRoot(startDir) {
  let current = startDir
  for (let depth = 0; depth < 4; depth++) {
    if (fs.existsSync(path.join(current, 'package.json'))) return current
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return path.resolve(startDir, '..')
}

const ROOT = findProjectRoot(__dirname)

const TEMPLATE_URL = process.env.QW_TEMPLATE_URL || 'https://files.catbox.moe/7otzp2.jpg'
const TEMPLATE_CACHE_DIR = path.join(ROOT, 'data', 'qwindows')
const LEGACY_TEMPLATE_DIR = path.join(ROOT, 'assets', 'qwindows')
const TEMPLATE_WIDTH = 1123
const TEMPLATE_HEIGHT = 1401

const BASE = {
  fontSize: 148,
  baseline: 715,
  centerX: 351,
  color: '#1c1d21'
}

const BOX = { maxWidth: 500, top: 390, bottom: 1010 }
const MIN_FONT_SIZE = 34
const MAX_LINES = 6
const MAX_TEXT = Math.max(10, Math.min(500, Number(process.env.QWINDOWS_MAX) || 120))
const COOLDOWN_MS = Math.max(0, Number(process.env.QWINDOWS_COOLDOWN ?? 5) || 0) * 1000
const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024

const busy = new Set()
const lastUsed = new Map()

let templateInflight = null
let templateFailedAt = 0

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  if (buffer.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'

  return null
}

function findCachedTemplate() {
  const candidates = [
    path.join(TEMPLATE_CACHE_DIR, 'template.jpg'),
    path.join(TEMPLATE_CACHE_DIR, 'template.png'),
    path.join(TEMPLATE_CACHE_DIR, 'template.webp'),
    path.join(LEGACY_TEMPLATE_DIR, 'template.png'),
    path.join(LEGACY_TEMPLATE_DIR, 'template.jpg'),
    path.join(LEGACY_TEMPLATE_DIR, 'template.webp')
  ]

  return candidates.find(file => fs.existsSync(file)) || null
}

async function downloadTemplate() {
  let parsedUrl

  try {
    parsedUrl = new URL(TEMPLATE_URL)
  } catch {
    throw new Error('URL template tidak valid.')
  }

  // Batasi host sesuai sumber template dalam script asal.
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'files.catbox.moe') {
    throw new Error('QW_TEMPLATE_URL harus menggunakan host https://files.catbox.moe/.')
  }

  const response = await axios.get(parsedUrl.toString(), {
    responseType: 'arraybuffer',
    timeout: 25000,
    maxContentLength: MAX_TEMPLATE_BYTES,
    maxBodyLength: MAX_TEMPLATE_BYTES,
    maxRedirects: 0,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; QingxiaoBotz/2.0)'
    }
  })

  const buffer = Buffer.from(response.data)

  if (buffer.length > MAX_TEMPLATE_BYTES) {
    throw new Error('Ukuran template melebihi batas 8 MB.')
  }

  const extension = detectImageType(buffer)

  if (!extension) {
    throw new Error('File template dari Catbox bukan gambar JPG, PNG, atau WEBP.')
  }

  await sharp(buffer, { failOn: 'error' }).metadata()

  fs.mkdirSync(TEMPLATE_CACHE_DIR, { recursive: true })

  const destination = path.join(TEMPLATE_CACHE_DIR, `template.${extension}`)
  const temporary = `${destination}.tmp`

  fs.writeFileSync(temporary, buffer)
  fs.renameSync(temporary, destination)

  console.log(`[qw] Template berhasil disimpan: ${destination}`)

  return buffer
}

async function getTemplateBuffer() {
  const cachedPath = findCachedTemplate()

  if (cachedPath) {
    const cached = fs.readFileSync(cachedPath)

    if (detectImageType(cached)) {
      try {
        await sharp(cached, { failOn: 'error' }).metadata()
        return cached
      } catch (error) {
        console.error('[qw] Cache template rusak, mencoba unduh ulang:', error.message)

        try {
          fs.unlinkSync(cachedPath)
        } catch {}
      }
    }
  }

  if (templateInflight) return templateInflight

  if (Date.now() - templateFailedAt < 60000) {
    throw new Error('Pengambilan template baru saja gagal. Coba lagi sekitar satu menit.')
  }

  templateInflight = downloadTemplate()
    .catch(error => {
      templateFailedAt = Date.now()
      throw new Error(`Template belum tersedia: ${error.message}`)
    })
    .finally(() => {
      templateInflight = null
    })

  return templateInflight
}

// Perkiraan lebar glyph untuk membungkus teks sebelum dirender oleh SVG.
function glyphFactor(char) {
  if (/\s/.test(char)) return 0.32
  if (/[ilI1|.,'`:;!]/.test(char)) return 0.29
  if (/[mwMW@%&]/.test(char)) return 0.86
  if (/[A-Z0-9]/.test(char)) return 0.64
  if (/[()[\]{}]/.test(char)) return 0.38

  return 0.56
}

function estimatedWidth(text, size) {
  return Array.from(text).reduce(
    (total, char) => total + glyphFactor(char) * size,
    0
  )
}

function splitLongWord(word, size) {
  const chunks = []
  let chunk = ''

  for (const char of Array.from(word)) {
    const candidate = chunk + char

    if (chunk && estimatedWidth(candidate, size) > BOX.maxWidth) {
      chunks.push(chunk)
      chunk = char
    } else {
      chunk = candidate
    }
  }

  if (chunk) chunks.push(chunk)

  return chunks
}

function wrapText(text, size) {
  const lines = []

  for (const paragraph of String(text).split('\n')) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)

    if (!words.length) {
      lines.push('')
      continue
    }

    let line = ''

    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word

      if (estimatedWidth(candidate, size) <= BOX.maxWidth) {
        line = candidate
        continue
      }

      if (line) {
        lines.push(line)
        line = ''
      }

      if (estimatedWidth(word, size) <= BOX.maxWidth) {
        line = word
      } else {
        const chunks = splitLongWord(word, size)
        lines.push(...chunks.slice(0, -1))
        line = chunks.at(-1) || ''
      }
    }

    if (line) lines.push(line)
  }

  return lines
}

function layoutText(text) {
  for (let size = BASE.fontSize; size >= MIN_FONT_SIZE; size -= 2) {
    const lines = wrapText(text, size)
    const lineHeight = Math.round(size * 1.16)
    const count = lines.length

    const firstTop =
      BASE.baseline - ((count - 1) / 2) * lineHeight - size * 0.74

    const lastBottom =
      BASE.baseline + ((count - 1) / 2) * lineHeight + size * 0.22

    if (
      count <= MAX_LINES &&
      firstTop >= BOX.top &&
      lastBottom <= BOX.bottom
    ) {
      return { size, lines, lineHeight }
    }
  }

  throw new Error(
    `Teks terlalu panjang untuk dimuat. Maksimal ${MAX_LINES} baris; pendekkan teksnya.`
  )
}

async function renderQWindows(text) {
  const template = await getTemplateBuffer()

  const layout = layoutText(text)
  const { size, lines, lineHeight } = layout
  const count = lines.length

  const textSvg = lines.map((line, index) => {
    const y = Math.round(
      BASE.baseline + (index - (count - 1) / 2) * lineHeight
    )

    return `
      <text
        x="${BASE.centerX}"
        y="${y}"
        text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${size}"
        font-weight="700"
        fill="${BASE.color}"
      >${escapeXml(line)}</text>
    `
  }).join('\n')

  const overlay = Buffer.from(`
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="${TEMPLATE_WIDTH}"
      height="${TEMPLATE_HEIGHT}"
      viewBox="0 0 ${TEMPLATE_WIDTH} ${TEMPLATE_HEIGHT}"
    >
      ${textSvg}
    </svg>
  `)

  return sharp(template, { failOn: 'error' })
    .rotate()
    .resize(TEMPLATE_WIDTH, TEMPLATE_HEIGHT, { fit: 'fill' })
    .composite([{ input: overlay, left: 0, top: 0 }])
    .png()
    .toBuffer()
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  const quotedText = m.quoted?.text || m.quoted?.caption || ''

  const messageText = String(text || quotedText || '')
    .replace(/\r/g, '')
    .trim()

  if (!messageText) {
    return m.reply(
      `Cara penggunaan:\n${usedPrefix + command} teks kamu\n\nAtau reply pesan teks lalu ketik ${usedPrefix + command}.\n\nMaksimal ${MAX_TEXT} karakter.`
    )
  }

  const length = Array.from(messageText).length

  if (length > MAX_TEXT) {
    return m.reply(
      `Teks terlalu panjang. Maksimal ${MAX_TEXT} karakter, teks kamu ${length} karakter.`
    )
  }

  const userId = m.sender || m.chat
  const now = Date.now()

  for (const [id, timestamp] of lastUsed) {
    if (now - timestamp > 60 * 60 * 1000) {
      lastUsed.delete(id)
    }
  }

  if (busy.has(userId)) {
    return m.reply('Permintaan sebelumnya masih diproses. Tunggu sampai selesai.')
  }

  const remaining = COOLDOWN_MS - (now - (lastUsed.get(userId) || 0))

  if (remaining > 0) {
    return m.reply(
      `Tunggu ${Math.ceil(remaining / 1000)} detik sebelum menggunakan QW lagi.`
    )
  }

  busy.add(userId)
  lastUsed.set(userId, now)

  try {
    await m.reply('Sedang membuat Quote Windows...')

    const image = await renderQWindows(messageText)

    await conn.sendMessage(m.chat, {
      image,
      mimetype: 'image/png',
      caption: 'Quote Windows Media Player'
    }, { quoted: m })

  } catch (error) {
    console.error('[qw] Error:', error)

    await m.reply(
      `Gagal membuat Quote Windows: ${String(error.message || error).slice(0, 250)}`
    )
  } finally {
    busy.delete(userId)
  }
}

handler.help = ['qw <teks>', 'qw (reply pesan)']
handler.tags = ['maker']
handler.command = /^(qw|qwindows)$/i
handler.limit = true

export default handler