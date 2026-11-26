// lib/safeStickerFormatter.js
// ─────────────────────────────────────────────────────────────────
// Drop-in replacement for the 'wa-sticker-formatter' package's public
// API (Sticker class, createSticker function, StickerTypes enum).
//
// WHY THIS EXISTS:
// 'wa-sticker-formatter' requires 'sharp' at its own top level
// (dist/internal/convert.js). The moment ANY file does
// `import { Sticker } from 'wa-sticker-formatter'` (even just to grab
// StickerTypes), Node evaluates that whole chain immediately — so if
// sharp's native binding is missing on this server/panel, the import
// throws and the ENTIRE plugin file fails to load (command disappears,
// console gets a scary stack trace).
//
// This module never imports 'wa-sticker-formatter' or 'sharp' at its
// own top level, so importing THIS file never throws. It:
//   1. Tries the real wa-sticker-formatter (sharp-based) first — best
//      quality output, supports crop/full/circle/rounded types.
//   2. Falls back to a pure ffmpeg + libwebp pipeline (no sharp/no
//      imagemagick needed) reusing the project's own lib/sticker.js
//      helper, which already implements this conversion.
//   3. Adds WhatsApp EXIF metadata (pack/author) itself either way.
//
// Usage is identical to the real package:
//   import { Sticker, createSticker, StickerTypes } from '../lib/safeStickerFormatter.js'
// ─────────────────────────────────────────────────────────────────

import fs from 'fs'
import crypto from 'crypto'
import axios from 'axios'

// Plain values copied from wa-sticker-formatter's own enum — this never
// needs sharp, so it's always 100% safe to use.
export const StickerTypes = {
    DEFAULT: 'default',
    CROPPED: 'crop',
    FULL: 'full',
    CIRCLE: 'circle',
    ROUNDED: 'rounded',
}

let realLib = null
let realLoadTried = false
let warnedReal = false

async function loadReal() {
    if (realLoadTried) return realLib
    realLoadTried = true
    try {
        realLib = await import('wa-sticker-formatter')
    } catch (e) {
        realLib = null
        if (!warnedReal) {
            warnedReal = true
            console.warn(
                '[safeStickerFormatter] ⚠️  "wa-sticker-formatter" (butuh sharp) tidak tersedia — ' +
                'menggunakan fallback ffmpeg+libwebp untuk pembuatan stiker. Detail:',
                (e?.message || String(e)).split('\n')[0]
            )
        }
    }
    return realLib
}

async function fetchBuffer(data) {
    if (Buffer.isBuffer(data)) return data
    if (typeof data === 'string') {
        if (typeof data === 'string' && data.trim().startsWith('<svg')) return Buffer.from(data)
        if (fs.existsSync(data)) return await fs.promises.readFile(data)
        const res = await axios.get(data, { responseType: 'arraybuffer', timeout: 60000 })
        return Buffer.from(res.data)
    }
    throw new Error('[safeStickerFormatter] Input data stiker tidak valid (bukan Buffer/URL/path).')
}

async function addExifFallback(webpBuffer, metadata = {}) {
    try {
        const { default: webp } = await import('node-webpmux')
        const img = new webp.Image()
        const stickerPackId = crypto.randomBytes(32).toString('hex')
        const json = {
            'sticker-pack-id': stickerPackId,
            'sticker-pack-name': metadata.pack || '',
            'sticker-pack-publisher': metadata.author || '',
            'emojis': metadata.categories && metadata.categories.length ? metadata.categories : [''],
        }
        const exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00])
        const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
        const exif = Buffer.concat([exifAttr, jsonBuffer])
        exif.writeUIntLE(jsonBuffer.length, 14, 4)
        await img.load(webpBuffer)
        img.exif = exif
        return await img.save(null)
    } catch (e) {
        // If EXIF tagging fails, still return the plain (untagged) webp —
        // better a working sticker without pack/author tag than none at all.
        return webpBuffer
    }
}


/**
 * Konversi gambar/GIF/video -> WebP stiker 512x512 memakai ffmpeg langsung (tanpa sharp & tanpa imagemagick).
 * Butuh ffmpeg dengan libwebp (build ffmpeg standar sudah menyertakannya).
 */
export async function ffmpegWebp(buffer) {
    const os = await import('os')
    const path = await import('path')
    const { spawn } = await import('child_process')
    let ext = 'bin', mime = ''
    try {
        const { fileTypeFromBuffer } = await import('file-type')
        const t = await fileTypeFromBuffer(buffer)
        if (t) { ext = t.ext; mime = t.mime }
    } catch {}
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const inp = path.join(os.tmpdir(), `stk_${id}.${ext}`)
    const out = path.join(os.tmpdir(), `stk_${id}.webp`)
    await fs.promises.writeFile(inp, buffer)
    const animated = /video|gif|webp/i.test(mime) || ext === 'gif'
    const vf = (animated ? 'fps=15,' : '') +
        'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,' +
        'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000'
    const args = ['-y', ...(animated ? ['-t', '8'] : []), '-i', inp, '-vf', vf,
        '-vcodec', 'libwebp', '-lossless', '0', '-compression_level', '4', '-q:v', '60',
        '-loop', '0', '-preset', 'default', '-an', ...(animated ? [] : ['-frames:v', '1']), out]
    try {
        await new Promise((resolve, reject) => {
            const p = spawn('ffmpeg', args)
            let err = ''
            p.stderr.on('data', d => { err += d.toString() })
            p.on('error', e => reject(new Error('ffmpeg tidak ditemukan/gagal dijalankan: ' + e.message)))
            p.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg gagal (kode ' + code + '): ' + err.split('\n').slice(-3).join(' '))))
        })
        return await fs.promises.readFile(out)
    } finally {
        fs.promises.unlink(inp).catch(() => {})
        fs.promises.unlink(out).catch(() => {})
    }
}

async function ffmpegFallbackConvert(buffer, metadata = {}) {
    const webpBuffer = await ffmpegWebp(buffer)
    return await addExifFallback(webpBuffer, metadata)
}

export class Sticker {
    /**
     * @param {Buffer|string} data - Buffer, file path, or URL of the image/video
     * @param {object} metadata - { pack, author, type, categories, quality, background, id }
     */
    constructor(data, metadata = {}) {
        this.data = data
        this.metadata = { ...metadata }
    }

    async build() {
        const lib = await loadReal()
        const buf = await fetchBuffer(this.data)

        if (lib) {
            try {
                return await new lib.Sticker(buf, this.metadata).build()
            } catch (e) {
                console.warn('[safeStickerFormatter] sharp gagal saat memproses stiker, fallback ke ffmpeg:', (e?.message || String(e)).split('\n')[0])
            }
        }

        return await ffmpegFallbackConvert(buf, this.metadata)
    }

    // Aliases matching the real package's API
    toBuffer() { return this.build() }
    get() { return this.build() }

    async toMessage() {
        return { sticker: await this.build() }
    }

    async toFile(filename = `./${this.metadata.pack || 'sticker'}-${this.metadata.author || ''}.webp`) {
        const buf = await this.build()
        await fs.promises.writeFile(filename, buf)
        return filename
    }

    setPack(pack) { this.metadata.pack = pack; return this }
    setAuthor(author) { this.metadata.author = author; return this }
    setID(id) { this.metadata.id = id; return this }
    setCategories(categories) { this.metadata.categories = categories; return this }
    setType(type) { this.metadata.type = type; return this }
    setQuality(quality) { this.metadata.quality = quality; return this }
    setBackground(background) { this.metadata.background = background; return this }

    get defaultFilename() {
        return `./${this.metadata.pack}-${this.metadata.author}.webp`
    }
}

/**
 * @param {Buffer|string} data
 * @param {object} metadata
 * @returns {Promise<Buffer>}
 */
export async function createSticker(data, metadata = {}) {
    return new Sticker(data, metadata).build()
}

export default { Sticker, createSticker, StickerTypes }
