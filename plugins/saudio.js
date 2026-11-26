import * as baileys from '@whiskeysockets/baileys'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const sessions = new Map()
const SESSION_TTL = 5 * 60 * 1000
const MAX_SESSIONS = 10

// Sound Sticker menggunakan StickerMessage.audioMessage (field 26).
const STICKER_AUDIO_FIELD = 26
const MAX_ANIMATED_STICKER_SECONDS = 10
const MAX_ANIMATED_STICKER_BYTES = 500 * 1024

function getMediaInfo(target) {
  if (!target || typeof target !== 'object') return null

  const container = target.msg || target.message || target
  const nestedTypes = [
    ['stickerMessage', 'sticker'],
    ['videoMessage', 'video'],
    ['audioMessage', 'audio'],
    ['imageMessage', 'image']
  ]
  const nested = nestedTypes.find(([key]) => container?.[key])
  const raw = nested ? container[nested[0]] : container
  const messageType = String(
    target.mtype || target.type || target.mediaType || target.messageType || nested?.[1] || ''
  ).toLowerCase()
  const mime = String(
    target.mimetype || raw?.mimetype || raw?.mimeType || container?.mimetype || ''
  ).toLowerCase()

  if (messageType.includes('sticker') || nested?.[1] === 'sticker' || raw?.isAnimatedSticker) {
    return { kind: 'sticker', raw, mime: mime || 'image/webp' }
  }

  if (messageType.includes('video') || mime.startsWith('video/') || nested?.[1] === 'video') {
    return { kind: 'video', raw, mime: mime || 'video/mp4' }
  }

  if (messageType.includes('audio') || mime.startsWith('audio/') || nested?.[1] === 'audio') {
    return { kind: 'audio', raw, mime: mime || 'audio/ogg' }
  }

  if (messageType.includes('image') || mime.startsWith('image/') || nested?.[1] === 'image') {
    return { kind: 'image', raw, mime: mime || 'image/jpeg' }
  }

  return null
}

async function downloadMedia(target, info) {
  if (typeof target?.download === 'function') {
    const downloaded = await target.download()
    if (downloaded) return Buffer.from(downloaded)
  }

  if (typeof baileys.downloadContentFromMessage !== 'function') {
    throw new Error('downloadContentFromMessage tidak tersedia di Baileys.')
  }

  const type = info.kind === 'sticker' ? 'sticker' : info.kind
  const stream = await baileys.downloadContentFromMessage(info.raw, type)
  const chunks = []

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk))
  }

  const buffer = Buffer.concat(chunks)
  if (!buffer.length) throw new Error('Media yang diunduh kosong.')

  return buffer
}

async function makeStickerBuffer(buffer, kind) {
  if (kind === 'sticker') return buffer

  return sharp(buffer, { animated: false })
    .rotate()
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer()
}

async function convertAudioToOpus(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qingxiao-saudio-'))
  const inputPath = path.join(dir, 'input.bin')
  const outputPath = path.join(dir, 'audio.ogg')

  try {
    await fs.writeFile(inputPath, buffer)

    await execFileAsync('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', inputPath,
      '-vn',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-ar', '48000',
      '-ac', '1',
      '-application', 'voip',
      '-f', 'ogg',
      outputPath
    ], {
      timeout: 120000,
      maxBuffer: 8 * 1024 * 1024
    })

    const opusBuffer = await fs.readFile(outputPath)
    if (!opusBuffer.length) throw new Error('Hasil konversi audio kosong.')

    let duration = 0

    try {
      const result = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        outputPath
      ], { timeout: 30000, maxBuffer: 1024 * 1024 })

      duration = Math.max(0, Math.ceil(Number(result.stdout.trim()) || 0))
    } catch {}

    return { buffer: opusBuffer, duration }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

// Video: audio diambil penuh, animasi sticker maksimal 10 detik.
async function convertVideoToSoundSticker(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qingxiao-saudio-video-'))
  const inputPath = path.join(dir, 'input-video')
  const audioPath = path.join(dir, 'sound.ogg')

  try {
    await fs.writeFile(inputPath, buffer)

    const durationResult = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      inputPath
    ], { timeout: 60000, maxBuffer: 1024 * 1024 })

    const videoDuration = Number(String(durationResult.stdout).trim())

    if (!Number.isFinite(videoDuration) || videoDuration <= 0) {
      throw new Error('Durasi video tidak dapat dibaca atau videonya rusak.')
    }

    // Pastikan video mempunyai audio.
    const audioProbe = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      inputPath
    ], { timeout: 60000, maxBuffer: 1024 * 1024 })

    if (!String(audioProbe.stdout).trim()) {
      throw new Error('Video ini tidak memiliki suara/audio.')
    }

    // Ekstrak seluruh audio, tanpa pemotongan 10 detik.
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-ar', '48000',
      '-ac', '1',
      '-application', 'audio',
      '-avoid_negative_ts', 'make_zero',
      '-f', 'ogg',
      audioPath
    ], {
      timeout: 15 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024
    })

    const audioBuffer = await fs.readFile(audioPath)
    if (!audioBuffer.length) throw new Error('Audio dari video gagal diekstrak.')

    const audioDurationResult = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      audioPath
    ], { timeout: 60000, maxBuffer: 1024 * 1024 })

    const audioDuration = Math.max(
      1,
      Math.round(Number(String(audioDurationResult.stdout).trim()) || videoDuration)
    )

    // Kompresi animasi agar tetap dalam batas sticker WhatsApp.
    const profiles = [
      { fps: 15, quality: 55 },
      { fps: 12, quality: 48 },
      { fps: 10, quality: 42 },
      { fps: 8, quality: 35 },
      { fps: 6, quality: 30 }
    ]

    let stickerBuffer = null

    for (const profile of profiles) {
      const outputPath = path.join(dir, `sticker-${profile.fps}.webp`)

      await execFileAsync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', inputPath,
        '-map', '0:v:0',
        '-an',
        '-t', String(MAX_ANIMATED_STICKER_SECONDS),
        '-vf', `fps=${profile.fps},scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p`,
        '-c:v', 'libwebp_anim',
        '-lossless', '0',
        '-q:v', String(profile.quality),
        '-compression_level', '6',
        '-loop', '0',
        '-preset', 'picture',
        outputPath
      ], {
        timeout: 15 * 60 * 1000,
        maxBuffer: 8 * 1024 * 1024
      })

      const candidate = await fs.readFile(outputPath)

      if (candidate.length > 0 && candidate.length <= MAX_ANIMATED_STICKER_BYTES) {
        stickerBuffer = candidate
        break
      }
    }

    if (!stickerBuffer) {
      throw new Error('Animasi tidak bisa dipadatkan hingga 500 KB. Coba video dengan gerakan/visual lebih sederhana.')
    }

    return {
      stickerBuffer,
      audioBuffer,
      audioDuration,
      videoDuration: Math.ceil(videoDuration),
      animationDuration: Math.min(MAX_ANIMATED_STICKER_SECONDS, videoDuration)
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

function encodeProto(type, value, label) {
  if (typeof type?.encode !== 'function') {
    throw new Error(`Encoder protobuf ${label} tidak tersedia di base ini.`)
  }

  return Buffer.from(type.encode(value).finish())
}

function byteArraysEqual(a, b) {
  if (!a || !b) return false

  try {
    const aa = Buffer.from(a)
    const bb = Buffer.from(b)
    return aa.length === bb.length && aa.equals(bb)
  } catch {
    return false
  }
}

function sameStickerMessage(candidate, target) {
  if (candidate === target) return true

  return byteArraysEqual(candidate?.mediaKey, target?.mediaKey) ||
    byteArraysEqual(candidate?.fileEncSha256, target?.fileEncSha256)
}

let soundStickerQueue = Promise.resolve()

async function relayEmbeddedSoundSticker(conn, jid, stickerMessage, audioMessage) {
  if (typeof conn.relayMessage !== 'function') {
    throw new Error('conn.relayMessage() tidak tersedia.')
  }

  const protoSticker = baileys.proto?.Message?.StickerMessage
  const protoAudio = baileys.proto?.Message?.AudioMessage

  if (!protoSticker || !protoAudio) {
    throw new Error('Schema protobuf StickerMessage/AudioMessage tidak tersedia.')
  }

  const audioBytes = encodeProto(protoAudio, audioMessage, 'AudioMessage')

  // Gunakan schema native jika fork Baileys mendukung field audioMessage.
  // Jika tidak, masukkan field 26 secara manual ke StickerMessage.
  let outgoingSticker = stickerMessage
  let needsRawField = true

  if (
    typeof protoSticker.fromObject === 'function' &&
    typeof protoSticker.decode === 'function'
  ) {
    try {
      const candidate = protoSticker.fromObject({
        ...stickerMessage,
        audioMessage
      })

      const roundTrip = protoSticker.decode(protoSticker.encode(candidate).finish())

      if (roundTrip?.audioMessage) {
        outgoingSticker = candidate
        needsRawField = false
      }
    } catch (error) {
      console.warn(
        '[SAUDIO] Native audioMessage belum didukung, memakai field protobuf 26:',
        error?.message
      )
    }
  }

  const sendTask = soundStickerQueue.then(async () => {
    const originalEncode = protoSticker.encode

    try {
      if (needsRawField) {
        protoSticker.encode = function (message, writer) {
          const result = originalEncode.call(this, message, writer)

          if (sameStickerMessage(message, stickerMessage)) {
            result.uint32((STICKER_AUDIO_FIELD << 3) | 2).bytes(audioBytes)
          }

          return result
        }
      }

      await conn.relayMessage(
        jid,
        { stickerMessage: outgoingSticker },
        { messageId: null }
      )
    } finally {
      if (needsRawField) protoSticker.encode = originalEncode
    }
  })

  soundStickerQueue = sendTask.catch(() => {})
  return sendTask
}

function clearSession(key) {
  const session = sessions.get(key)

  if (session?.timer) clearTimeout(session.timer)

  if (session) {
    session.buffer?.fill?.(0)
    session.buffer = null
  }

  sessions.delete(key)
}

function getSession(key) {
  const session = sessions.get(key)
  if (!session) return null

  if (session.expiresAt <= Date.now()) {
    clearSession(key)
    return null
  }

  return session
}

function saveSession(key, kind, buffer) {
  clearSession(key)

  if (sessions.size >= MAX_SESSIONS) {
    const oldest = [...sessions.entries()]
      .sort((a, b) => a[1].createdAt - b[1].createdAt)[0]

    if (oldest) clearSession(oldest[0])
  }

  const session = {
    kind,
    buffer,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL,
    timer: null
  }

  session.timer = setTimeout(() => {
    if (sessions.get(key) === session) clearSession(key)
  }, SESSION_TTL)

  session.timer.unref?.()
  sessions.set(key, session)
}

function getSessionKey(m, conn) {
  const sender = m.sender || m.key?.participant || m.key?.remoteJid
  const chat = m.chat || m.key?.remoteJid || ''

  const decoded = typeof conn.decodeJid === 'function'
    ? conn.decodeJid(sender)
    : sender

  return decoded ? `${decoded}:${chat}` : null
}

async function sendSoundSticker(
  conn,
  m,
  stickerBuffer,
  audioBuffer,
  isAnimated = false,
  audioIsOpus = false,
  knownDuration = 0
) {
  if (typeof conn.waUploadToServer !== 'function') {
    throw new Error('conn.waUploadToServer() tidak tersedia.')
  }

  if (typeof baileys.prepareWAMessageMedia !== 'function') {
    throw new Error('prepareWAMessageMedia() tidak tersedia.')
  }

  const [stickerMedia, audioResult] = await Promise.all([
    baileys.prepareWAMessageMedia(
      { sticker: stickerBuffer },
      { upload: conn.waUploadToServer }
    ),
    audioIsOpus
      ? Promise.resolve({ buffer: audioBuffer, duration: knownDuration })
      : convertAudioToOpus(audioBuffer)
  ])

  const audioMedia = await baileys.prepareWAMessageMedia(
    {
      audio: audioResult.buffer,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
      seconds: audioResult.duration
    },
    { upload: conn.waUploadToServer }
  )

  const stickerMessage = stickerMedia?.stickerMessage
  const audioMessage = audioMedia?.audioMessage

  if (!stickerMessage || !audioMessage) {
    throw new Error('Gagal menyiapkan payload sticker atau audio.')
  }

  if (isAnimated) stickerMessage.isAnimated = true

  stickerMessage.contextInfo = {
    ...(stickerMessage.contextInfo || {}),
    ...(m.key?.id ? { stanzaId: m.key.id } : {}),
    ...(m.sender ? { participant: m.sender } : {}),
    ...(m.chat ? { remoteJid: m.chat } : {})
  }

  audioMessage.mimetype = 'audio/ogg; codecs=opus'
  audioMessage.ptt = true

  if (audioResult.duration > 0) {
    audioMessage.seconds = audioResult.duration
  }

  // Kirim StickerMessage dengan audio tertanam pada field 26.
  await relayEmbeddedSoundSticker(conn, m.chat, stickerMessage, audioMessage)
}

let handler = async (m, { conn, text, command, usedPrefix }) => {
  const react = async emoji => {
    try {
      await conn.sendMessage(m.chat, {
        react: { text: emoji, key: m.key }
      })
    } catch {}
  }

  const sessionKey = getSessionKey(m, conn)

  if (!sessionKey) {
    return m.reply('❌ Tidak bisa mengenali pengirim pesan.')
  }

  const input = String(text || '').trim().toLowerCase()

  if (input === 'reset' || input === 'batal' || input === 'cancel') {
    clearSession(sessionKey)
    await react('✅')
    return m.reply('✅ Sesi *saudio* berhasil direset.')
  }

  const currentInfo = getMediaInfo(m)
  const quotedInfo = m.quoted ? getMediaInfo(m.quoted) : null
  const available = []

  if (currentInfo) available.push({ target: m, info: currentInfo })
  if (quotedInfo) available.push({ target: m.quoted, info: quotedInfo })

  if (available.some(item => !['image', 'sticker', 'audio', 'video'].includes(item.info.kind))) {
    return m.reply('❌ Media yang didukung hanya gambar, stiker, audio, voice note, atau video.')
  }

  let stickerBuffer = null
  let audioBuffer = null
  const activeSession = getSession(sessionKey)

  try {
    await react('🕒')

    // Metode video satu langkah.
    if (available.length === 1 && available[0].info.kind === 'video') {
      const videoItem = available[0]
      const videoBuffer = await downloadMedia(videoItem.target, videoItem.info)
      const converted = await convertVideoToSoundSticker(videoBuffer)

      await sendSoundSticker(
        conn,
        m,
        converted.stickerBuffer,
        converted.audioBuffer,
        true,
        true,
        converted.audioDuration
      )

      await react('✅')

      const animationNote = converted.videoDuration > MAX_ANIMATED_STICKER_SECONDS
        ? `Animasi memakai ${MAX_ANIMATED_STICKER_SECONDS} detik pertama; audio tetap penuh.`
        : 'Animasi dan audio mengikuti video asli.'

      return m.reply(
        `✅ Video berhasil dijadikan *Sound Sticker*.\n` +
        `Durasi audio: ${converted.audioDuration} detik.\n` +
        `${animationNote}`
      )
    }

    // Mode sekali kirim: foto/stiker + audio.
    if (available.length >= 2) {
      const stickerItem = available.find(item =>
        item.info.kind === 'image' || item.info.kind === 'sticker'
      )

      const audioItem = available.find(item => item.info.kind === 'audio')

      if (!stickerItem || !audioItem) {
        await react('❌')
        return m.reply('⚠️ Untuk mode sekali kirim, sertakan satu gambar/stiker dan satu audio/voice note.')
      }

      const [stickerRaw, audioRaw] = await Promise.all([
        downloadMedia(stickerItem.target, stickerItem.info),
        downloadMedia(audioItem.target, audioItem.info)
      ])

      stickerBuffer = await makeStickerBuffer(stickerRaw, stickerItem.info.kind)
      audioBuffer = audioRaw

    // Mode dua langkah: foto/stiker + audio.
    } else if (available.length === 1) {
      const { target, info } = available[0]
      const downloaded = await downloadMedia(target, info)

      if (!activeSession) {
        saveSession(sessionKey, info.kind, downloaded)
        await react('✅')

        const next = info.kind === 'audio'
          ? 'gambar atau stiker'
          : 'audio atau voice note'

        return m.reply(
          `✅ ${info.kind === 'audio' ? 'Audio' : info.kind === 'sticker' ? 'Stiker' : 'Gambar'} tersimpan.\n\n` +
          `Sekarang kirim/balas ${next} dengan command *${usedPrefix + command}*.\n` +
          `Sesi berlaku 5 menit. Ketik *${usedPrefix + command} reset* untuk membatalkan.`
        )
      }

      if (activeSession.kind === 'audio') {
        if (info.kind !== 'image' && info.kind !== 'sticker') {
          await react('❌')
          return m.reply('⚠️ Sesi ini sudah menyimpan audio. Kirim gambar atau stiker.')
        }

        stickerBuffer = await makeStickerBuffer(downloaded, info.kind)
        audioBuffer = activeSession.buffer

      } else {
        if (info.kind !== 'audio') {
          await react('❌')
          return m.reply('⚠️ Sesi ini sudah menyimpan gambar/stiker. Kirim audio atau voice note.')
        }

        stickerBuffer = await makeStickerBuffer(
          activeSession.buffer,
          activeSession.kind
        )

        audioBuffer = downloaded
      }

    } else {
      await react('❌')

      return m.reply(
        `Kirim/balas gambar atau stiker dan audio dengan command *${usedPrefix + command}*.\n` +
        `Atau kirim/balas video (wajib ada suara) untuk metode langsung. Audio diambil penuh.\n\n` +
        `Mode 2 langkah:\n` +
        `1. Balas gambar/stiker atau audio dengan *${usedPrefix + command}*.\n` +
        `2. Kirim media pasangannya dengan command yang sama.\n\n` +
        `Reset sesi: *${usedPrefix + command} reset*`
      )
    }

    await sendSoundSticker(conn, m, stickerBuffer, audioBuffer)
    clearSession(sessionKey)
    await react('✅')

  } catch (error) {
    console.error('[SAUDIO ERROR]', error)
    await react('❌')

    return m.reply(
      `❌ Gagal membuat Sticker Audio.\n` +
      `Detail: ${String(error?.message || error).slice(0, 250)}`
    )
  }
}

handler.help = ['saudio', 'saudio reset', 'saudio (reply video)']
handler.tags = ['sticker']
handler.command = /^saudio$/i
handler.register = false
handler.limit = true

export default handler