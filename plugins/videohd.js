import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import axios from 'axios'
import { load } from 'cheerio'

const TARGET_URL = 'https://play.google.com/store/apps/details?id=com.bigwinepot.nwdn.international'
const APP_ID = 'com.bigwinepot.nwdn.international'

const MAX_SIZE = 300 * 1024 * 1024
const FETCH_ATTEMPTS = 4
const ENHANCE_ATTEMPTS = 3
const FFMPEG_TIMEOUT = 15 * 60 * 1000

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13; SM-S901B) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function formatBytes(bytes) {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`
  return `${(bytes / 1024).toFixed(2)} KB`
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function formatFps(value) {
  if (!value) return null

  const match = String(value).match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/)

  if (match) {
    const denominator = Number(match[2])
    if (!denominator) return null
    return Number((Number(match[1]) / denominator).toFixed(2))
  }

  const result = Number(value)
  return Number.isFinite(result) && result > 0 ? result : null
}

function axiosClient(timeout = 60000, ua = DEFAULT_UA) {
  return axios.create({
    timeout,
    maxRedirects: 5,
    maxContentLength: MAX_SIZE,
    headers: {
      'User-Agent': ua,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: '*/*',
      'Cache-Control': 'no-cache'
    }
  })
}

async function withRetry(label, attempts, callback) {
  let lastError

  for (let i = 1; i <= attempts; i++) {
    try {
      return await callback(i)
    } catch (error) {
      lastError = error

      if (i < attempts) {
        await sleep(1200 * i)
      }
    }
  }

  throw lastError || new Error(`${label} failed`)
}

/* ================= REMINI PLAY STORE SCRAPER ================= */

async function fetchReminiPage() {
  const modes = [
    { url: TARGET_URL, ua: DEFAULT_UA },
    { url: TARGET_URL, ua: MOBILE_UA },
    { url: `${TARGET_URL}&gl=US&hl=en`, ua: MOBILE_UA }
  ]

  let lastError

  for (const mode of modes) {
    try {
      return await withRetry('Remini Play Store', FETCH_ATTEMPTS, async () => {
        const response = await axiosClient(60000, mode.ua).get(mode.url, {
          responseType: 'text',
          validateStatus: () => true
        })

        const html = typeof response.data === 'string'
          ? response.data
          : String(response.data || '')

        if (response.status !== 200) {
          throw new Error(`Google Play HTTP ${response.status}`)
        }

        if (html.length < 5000) {
          throw new Error('Google Play response terlalu kecil')
        }

        return html
      })
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Gagal mengambil data Remini')
}

function parseProjectJson(html) {
  try {
    const $ = load(html)
    const raw = $('script[type="application/ld+json"]').first().html()

    if (raw) return JSON.parse(raw)
  } catch {}

  return null
}

function cleanScreenshotUrl(raw) {
  let url = String(raw).replace(/&amp;/g, '&')
  url = url.split('=')[0]

  if (!/play-lh\.googleusercontent\.com\/[A-Za-z0-9_-]+/.test(url)) {
    return null
  }

  return `${url}=w2560`
}

function parseScreenshots(html) {
  const $ = load(html)
  const found = []

  const add = raw => {
    const url = cleanScreenshotUrl(raw)
    if (url && !found.includes(url)) found.push(url)
  }

  $('img[alt*="creenshot" i]').each((_, element) => {
    const src = $(element).attr('src') ||
      $(element).attr('data-src')

    if (src) add(src)
  })

  $('img[itemprop="image"]').each((_, element) => {
    const src = $(element).attr('src')
    if (src) add(src)
  })

  const matches = html.match(
    /play-lh\.googleusercontent\.com\/[A-Za-z0-9_-]+(?==w526-h296)/g
  ) || []

  for (const url of matches) add(url)

  return found.slice(0, 25)
}

async function scrapeReminiApp() {
  const html = await fetchReminiPage()
  const ld = parseProjectJson(html) || {}
  const $ = load(html)

  const name = ld.name ||
    $('span[itemprop="name"]').first().text().trim() ||
    $('meta[property="og:title"]').attr('content')?.replace(/ - Apps on Google Play$/i, '').trim() ||
    'Remini'

  const description = ld.description ||
    $('div[itemprop="description"]').first().text().trim() ||
    $('meta[name="description"]').attr('content') ||
    null

  const screenshots = parseScreenshots(html)

  return {
    package: APP_ID,
    name,
    developer: ld.author?.name || null,
    description: description ? String(description).slice(0, 4000) : null,
    rating: ld.aggregateRating?.ratingValue || null,
    ratingCount: ld.aggregateRating?.ratingCount || null,
    icon: ld.image || $('meta[property="og:image"]').attr('content') || null,
    screenshots
  }
}

/* ================= FFMPEG / FFPROBE ================= */

function findBin(name, envKey) {
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) {
    return process.env[envKey]
  }

  try {
    const result = spawnSync(
      process.platform === 'win32' ? 'where' : 'which',
      [name],
      { encoding: 'utf8' }
    )

    const found = (result.stdout || '')
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(s => s && fs.existsSync(s))

    if (found) return found
  } catch {}

  const candidates = [
    '/data/data/com.termux/files/usr/bin',
    process.env.PREFIX ? path.join(process.env.PREFIX, 'bin') : null,
    '/usr/bin',
    '/usr/local/bin'
  ].filter(Boolean)

  for (const dir of candidates) {
    const file = path.join(dir, name)
    if (fs.existsSync(file)) return file
  }

  return null
}

function runProcess(bin, args, timeout = FFMPEG_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''
    let finished = false

    const timer = setTimeout(() => {
      child.kill('SIGKILL')

      if (!finished) {
        finished = true
        reject(new Error(`${path.basename(bin)} timeout`))
      }
    }, timeout)

    child.stdout.on('data', data => {
      stdout += data
    })

    child.stderr.on('data', data => {
      stderr = (stderr + data.toString()).slice(-15000)
    })

    child.on('error', error => {
      clearTimeout(timer)

      if (!finished) {
        finished = true
        reject(error)
      }
    })

    child.on('close', code => {
      clearTimeout(timer)

      if (finished) return
      finished = true

      if (code === 0) {
        resolve({ stdout, stderr })
      } else {
        reject(new Error(
          stderr.slice(-700) || `${path.basename(bin)} exit code ${code}`
        ))
      }
    })
  })
}

async function probeVideo(file) {
  const ffprobe = findBin('ffprobe', 'FFPROBE_PATH')

  if (!ffprobe) {
    throw new Error(
      'FFprobe tidak ditemukan. Install FFmpeg yang sudah menyertakan FFprobe.'
    )
  }

  const { stdout } = await runProcess(ffprobe, [
    '-v', 'error',
    '-show_entries',
    'stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration',
    '-show_entries',
    'format=format_name,duration,size',
    '-of', 'json',
    file
  ], 60000)

  const data = JSON.parse(stdout)
  const streams = data.streams || []
  const video = streams.find(s => s.codec_type === 'video')

  if (!video || !video.width || !video.height) {
    throw new Error('Metadata video tidak valid')
  }

  return {
    width: Number(video.width),
    height: Number(video.height),
    duration: Number(video.duration || data.format?.duration || 0),
    fps: formatFps(video.avg_frame_rate) || formatFps(video.r_frame_rate),
    codec: video.codec_name || 'unknown',
    audio: streams.some(s => s.codec_type === 'audio'),
    format: String(data.format?.format_name || 'mp4').split(',')[0]
  }
}

/* ================= VIDEO ENHANCER ================= */

function runFfmpegFilter(bin, input, output, filter, meta) {
  return runProcess(bin, [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-loglevel', 'warning',
    '-i', input,
    '-vf', filter,
    '-vsync', 'cfr',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    ...(meta.audio
      ? ['-c:a', 'aac', '-b:a', '128k']
      : ['-an']),
    '-movflags', '+faststart',
    output
  ], FFMPEG_TIMEOUT)
}

async function localEnhanceVideo(input, output, meta) {
  const ffmpeg = findBin('ffmpeg', 'FFMPEG_PATH')

  if (!ffmpeg) {
    throw new Error(
      'FFmpeg tidak ditemukan. Install dahulu: pkg install ffmpeg'
    )
  }

  // Filter profile mengikuti source GitHub
  const filters = [
    'scale=iw*2:ih*2:flags=lanczos,hqdn3d=1:0.8:6:6,unsharp=5:5:0.8:5:5:0.4,eq=contrast=1.06:saturation=1.10:brightness=0.02',

    'scale=iw*2:ih*2:flags=lanczos,unsharp=5:5:0.8:5:5:0.4',

    'scale=iw*2:ih*2:flags=bicubic'
  ]

  let lastError

  for (let i = 0; i < filters.length; i++) {
    try {
      if (fs.existsSync(output)) fs.unlinkSync(output)

      await runFfmpegFilter(
        ffmpeg,
        input,
        output,
        filters[i],
        meta
      )

      if (fs.existsSync(output) && fs.statSync(output).size > 1024) {
        return i + 1
      }
    } catch (error) {
      lastError = error

      if (fs.existsSync(output)) {
        fs.unlinkSync(output)
      }
    }
  }

  throw lastError || new Error('Semua filter enhancement gagal')
}

/* ================= INPUT VIDEO ================= */

async function getVideoBuffer(m, text) {
  const url = String(text || '').trim()

  if (/^https?:\/\//i.test(url)) {
    const response = await withRetry('download video', 3, () =>
      axiosClient(180000).get(url, {
        responseType: 'arraybuffer',
        maxContentLength: MAX_SIZE,
        headers: { Accept: '*/*' }
      })
    )

    const buffer = Buffer.from(response.data)

    if (buffer.length < 4096) {
      throw new Error('Video URL kosong atau tidak valid')
    }

    if (buffer.length > MAX_SIZE) {
      throw new Error('Ukuran video maksimal 300 MB')
    }

    return buffer
  }

  const target = m.quoted || m
  const mime = target.mimetype ||
    target.msg?.mimetype ||
    target.message?.videoMessage?.mimetype

  if (!mime?.startsWith('video/')) {
    throw new Error(
      'Reply video dengan command .reminivideo atau masukkan direct URL video.'
    )
  }

  if (typeof target.download !== 'function') {
    throw new Error('Method download video tidak tersedia')
  }

  const media = await target.download()

  if (!media) throw new Error('Gagal mengunduh video WhatsApp')

  const buffer = Buffer.from(media)

  if (buffer.length > MAX_SIZE) {
    throw new Error('Ukuran video maksimal 300 MB')
  }

  return buffer
}

/* ================= WHATSAPP HANDLER ================= */

let handler = async (m, { conn, text }) => {
  let tempDir

  try {
    await conn.sendMessage(m.chat, {
      text: 'REMINI VIDEO HD\n\nMengambil video dan scraping informasi aplikasi Remini...'
    }, { quoted: m })

    // Scrape metadata Google Play; gagal scrape tidak menghentikan proses
    let appInfo = null

    try {
      appInfo = await scrapeReminiApp()
    } catch (error) {
      console.error('[Remini Scraper]', error.message)
    }

    const buffer = await getVideoBuffer(m, text)

    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'remini-video-')
    )

    const input = path.join(tempDir, 'input_video')
    const output = path.join(tempDir, 'enhanced_video.mp4')

    fs.writeFileSync(input, buffer)

    await conn.sendMessage(m.chat, {
      text: 'Video berhasil didapatkan.\nMenganalisis metadata dan memulai enhancement 2x...'
    }, { quoted: m })

    const originalMeta = await probeVideo(input)

    const originalStat = fs.statSync(input)

    let usedFilter

    await withRetry('video enhancement', ENHANCE_ATTEMPTS, async () => {
      usedFilter = await localEnhanceVideo(
        input,
        output,
        originalMeta
      )
    })

    if (!fs.existsSync(output) || fs.statSync(output).size < 1024) {
      throw new Error('Output video tidak valid')
    }

    const outputMeta = await probeVideo(output)
    const outputStat = fs.statSync(output)

    if (outputMeta.width <= originalMeta.width) {
      throw new Error('Verifikasi upscale gagal')
    }

    const outputBuffer = fs.readFileSync(output)

    const appRating = appInfo?.rating
      ? `${appInfo.rating}/5`
      : 'Tidak tersedia'

    const caption = [
      '*REMINI VIDEO HD*',
      '',
      `App: ${appInfo?.name || 'Remini Video Enhancer'}`,
      `Developer: ${appInfo?.developer || 'Unknown'}`,
      `Play Store Rating: ${appRating}`,
      `Screenshots Scraped: ${appInfo?.screenshots?.length || 0}`,
      '',
      '*VIDEO INFORMATION*',
      `Original: ${originalMeta.width}x${originalMeta.height}`,
      `Enhanced: ${outputMeta.width}x${outputMeta.height}`,
      `Scale: ${(outputMeta.width / originalMeta.width).toFixed(2)}x`,
      `FPS: ${originalMeta.fps || '-'} -> ${outputMeta.fps || '-'}`,
      `Duration: ${formatDuration(originalMeta.duration)}`,
      `Original Size: ${formatBytes(originalStat.size)}`,
      `Output Size: ${formatBytes(outputStat.size)}`,
      `Codec: ${outputMeta.codec}`,
      `Filter Profile: #${usedFilter}`,
      '',
      'Enhancement completed.'
    ].join('\n')

    await conn.sendMessage(m.chat, {
      video: outputBuffer,
      mimetype: 'video/mp4',
      fileName: `remini_${crypto.randomBytes(4).toString('hex')}.mp4`,
      caption
    }, { quoted: m })

  } catch (error) {
    await conn.sendMessage(m.chat, {
      text: `REMINI VIDEO HD FAILED\n\n${error.message}`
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

handler.help = ['reminivideo']
handler.tags = ['tools']
handler.command = /^(reminivideo|remini-video|videohd)$/i
handler.limit = true

export default handler