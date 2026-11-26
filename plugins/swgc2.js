import * as baileys from '@whiskeysockets/baileys'
import crypto from 'node:crypto'

const pendingUploads = new Map()
const SESSION_TTL = 10 * 60 * 1000
const PAGE_SIZE = 35

const MAX_VIDEO_SIZE = (() => {
  const value = Number(process.env.UPSWGC_MAX_SIZE)
  return Number.isFinite(value) && value > 0
    ? value
    : 64 * 1024 * 1024
})()

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function getSenderId(conn, m) {
  const jid = m.sender || m.key?.participant || m.participant
  return typeof conn.decodeJid === 'function'
    ? conn.decodeJid(jid)
    : jid
}

function getMime(message) {
  return message?.mimetype ||
    message?.msg?.mimetype ||
    message?.message?.videoMessage?.mimetype ||
    ''
}

function cleanName(value) {
  return String(value || 'Tanpa nama')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 60)
}

async function fetchGroups(conn) {
  const response = await conn.groupFetchAllParticipating()

  return Object.values(response || {})
    .map(group => ({
      id: group.id || group.jid,
      name: cleanName(group.subject || group.name || group.id),
      participants: Array.isArray(group.participants)
        ? group.participants.length
        : 0
    }))
    .filter(group =>
      typeof group.id === 'string' &&
      group.id.endsWith('@g.us')
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
}

function clearSession(sender) {
  const session = pendingUploads.get(sender)

  if (session?.timer) clearTimeout(session.timer)
  pendingUploads.delete(sender)
}

function saveSession(sender, session) {
  clearSession(sender)

  session.expiresAt = Date.now() + SESSION_TTL

  session.timer = setTimeout(() => {
    if (pendingUploads.get(sender) === session) {
      pendingUploads.delete(sender)
    }
  }, SESSION_TTL)

  session.timer.unref?.()
  pendingUploads.set(sender, session)
}

function getActiveSession(sender) {
  const session = pendingUploads.get(sender)

  if (!session) return null

  if (session.expiresAt <= Date.now()) {
    clearSession(sender)
    return null
  }

  return session
}

function renderGroupList(session, usedPrefix, command) {
  const totalPages = Math.max(
    1,
    Math.ceil(session.groups.length / PAGE_SIZE)
  )

  const page = Math.min(
    Math.max(session.page || 0, 0),
    totalPages - 1
  )

  const start = page * PAGE_SIZE
  const currentGroups = session.groups.slice(
    start,
    start + PAGE_SIZE
  )

  const navigation = []

  if (page > 0) {
    navigation.push(
      `• Halaman sebelumnya: ${usedPrefix + command} prev`
    )
  }

  if (page < totalPages - 1) {
    navigation.push(
      `• Halaman berikutnya: ${usedPrefix + command} next`
    )
  }

  const lines = [
    '乂 *PILIH GRUP TUJUAN STATUS*',
    '',
    `📦 Video: ${session.buffer.length >= 1024 * 1024
      ? `${(session.buffer.length / 1024 / 1024).toFixed(2)} MB`
      : `${Math.ceil(session.buffer.length / 1024)} KB`}`,
    `👥 Total grup: ${session.groups.length}`,
    `📄 Halaman: ${page + 1}/${totalPages}`,
    '',
    ...currentGroups.map((group, index) =>
      `${start + index + 1}. *${group.name}*\n   👤 ${group.participants} anggota`
    ),
    '',
    ...(navigation.length ? [...navigation, ''] : []),
    '*Cara memilih:*',
    `• Satu grup: ${usedPrefix + command} 1`,
    `• Beberapa grup: ${usedPrefix + command} 1,3,5`,
    `• Rentang grup: ${usedPrefix + command} 1-5`,
    `• Semua grup: ${usedPrefix + command} all`,
    `• Batal: ${usedPrefix + command} cancel`,
    '',
    `⏳ Pilihan berlaku selama ${Math.floor(SESSION_TTL / 60000)} menit.`
  ]

  return lines.join('\n')
}

function parseSelection(input, total) {
  const value = String(input || '').trim().toLowerCase()

  if (!value) {
    throw new Error('Masukkan nomor grup yang ingin dipilih.')
  }

  if (value === 'all' || value === 'semua') {
    return Array.from({ length: total }, (_, index) => index)
  }

  const indexes = new Set()
  const tokens = value.split(/[\s,]+/).filter(Boolean)

  for (const token of tokens) {
    const match = token.match(/^(\d+)(?:-(\d+))?$/)

    if (!match) {
      throw new Error(
        `Format pilihan tidak valid: "${token}". Gunakan contoh 1,3,5 atau 1-5.`
      )
    }

    const first = Number(match[1])
    const last = match[2] ? Number(match[2]) : first

    if (
      first < 1 ||
      last < 1 ||
      first > total ||
      last > total ||
      last < first
    ) {
      throw new Error(
        `Nomor grup harus berada di antara 1 sampai ${total}.`
      )
    }

    if (last - first > 99) {
      throw new Error('Maksimal memilih 100 grup dalam satu perintah.')
    }

    for (let number = first; number <= last; number++) {
      indexes.add(number - 1)
    }
  }

  if (!indexes.size) {
    throw new Error('Belum ada grup yang dipilih.')
  }

  return [...indexes]
}

// Membuat video menjadi Group Status V2.
async function sendGroupVideoStatus(
  conn,
  groupJid,
  buffer,
  caption = ''
) {
  if (
    typeof baileys.generateWAMessageContent !== 'function' ||
    typeof baileys.generateWAMessageFromContent !== 'function'
  ) {
    throw new Error(
      'Fungsi pembuat pesan status grup tidak tersedia pada Baileys.'
    )
  }

  if (
    typeof conn.waUploadToServer !== 'function' ||
    typeof conn.relayMessage !== 'function'
  ) {
    throw new Error(
      'Socket bot tidak mendukung upload atau relay pesan status grup.'
    )
  }

  const content = {
    video: buffer,
    mimetype: 'video/mp4',
    ...(caption ? { caption } : {})
  }

  const inside = await baileys.generateWAMessageContent(
    content,
    {
      upload: conn.waUploadToServer
    }
  )

  // Tandai sebagai Group Status, bukan video chat biasa.
  if (inside.videoMessage) {
    const authorJid =
      conn.decodeJid?.(conn.user?.id || conn.user?.jid) ||
      conn.user?.id ||
      conn.user?.jid

    inside.videoMessage.contextInfo = {
      ...(inside.videoMessage.contextInfo || {}),
      forwardingScore: 0,
      featureEligibilities: {
        canBeReshared: true,
        canReceiveMultiReact: true
      },
      pairedMediaType: 0,
      isGroupStatus: true,
      ...(authorJid ? {
        statusAttributions: [{
          type: 6,
          groupStatus: { authorJid }
        }]
      } : {})
    }
  }

  const messageSecret = crypto.randomBytes(32)

  const generated = baileys.generateWAMessageFromContent(
    groupJid,
    {
      messageContextInfo: {
        messageSecret
      },
      groupStatusMessageV2: {
        message: {
          ...inside,
          messageContextInfo: {
            messageSecret
          }
        }
      }
    },
    {}
  )

  await conn.relayMessage(
    groupJid,
    generated.message,
    {
      messageId: generated.key.id
    }
  )
}

let handler = async (m, {
  conn,
  text,
  usedPrefix,
  command
}) => {
  const sender = getSenderId(conn, m)

  if (!sender) {
    return m.reply('❌ Tidak dapat mengenali pengirim perintah.')
  }

  const input = String(text || '').trim()
  const action = input.toLowerCase()

  const quoted = m.quoted || m
  const mime = getMime(quoted)
  const hasVideo = /^video\//i.test(mime)

  // Batalkan sesi.
  if (action === 'cancel' || action === 'batal') {
    clearSession(sender)
    return m.reply('✅ Sesi UPSWGC V2 dibatalkan.')
  }

  let session = getActiveSession(sender)

  // Ambil video dari private chat atau grup lain.
  if (hasVideo) {
    if (typeof quoted.download !== 'function') {
      return m.reply('❌ Media ini tidak menyediakan fungsi download.')
    }

    let downloaded

    try {
      downloaded = await quoted.download()
    } catch (error) {
      console.error('[UPSWGC V2 DOWNLOAD]', error)
      return m.reply('❌ Gagal mengambil video dari pesan sumber.')
    }

    const buffer = Buffer.isBuffer(downloaded)
      ? downloaded
      : downloaded ? Buffer.from(downloaded) : null

    if (!buffer?.length) {
      return m.reply('❌ Video kosong atau gagal diunduh.')
    }

    if (buffer.length > MAX_VIDEO_SIZE) {
      return m.reply(
        `❌ Ukuran video terlalu besar. Batas: ${Math.floor(MAX_VIDEO_SIZE / 1024 / 1024)} MB.`
      )
    }

    let groups

    try {
      groups = await fetchGroups(conn)
    } catch (error) {
      console.error('[UPSWGC V2 GROUP LIST]', error)
      return m.reply('❌ Gagal mengambil daftar grup yang diikuti bot.')
    }

    if (!groups.length) {
      return m.reply('❌ Bot belum bergabung di grup mana pun.')
    }

    const caption = quoted === m
      ? ''
      : String(
          quoted.caption ||
          quoted.msg?.caption ||
          ''
        ).trim()

    session = {
      buffer,
      caption,
      mime,
      groups,
      page: 0,
      sourceChat: m.chat
    }

    saveSession(sender, session)

    // Belum ada pilihan: tampilkan daftar grup.
    if (!input) {
      return m.reply(
        renderGroupList(session, usedPrefix, command)
      )
    }
  } else if (!session) {
    return m.reply(
      `乂 *UPSWGC V2 — VIDEO STATUS GRUP*\n\n` +
      `Reply video dari grup lain atau private chat, lalu ketik *${usedPrefix + command}*.\n\n` +
      `Bot akan menampilkan daftar grup tujuan. Setelah itu pilih nomor grupnya.\n\n` +
      `*Contoh alur:*\n` +
      `1. Reply video → ${usedPrefix + command}\n` +
      `2. Pilih grup → ${usedPrefix + command} 1,3\n\n` +
      `Video bisa diambil dari chat pribadi maupun grup lain.`
    )
  }

  // Navigasi halaman daftar grup.
  if (action === 'next' || action === 'prev') {
    const maxPage = Math.max(
      0,
      Math.ceil(session.groups.length / PAGE_SIZE) - 1
    )

    session.page = Math.min(
      maxPage,
      Math.max(
        0,
        session.page + (action === 'next' ? 1 : -1)
      )
    )

    return m.reply(
      renderGroupList(session, usedPrefix, command)
    )
  }

  // Memproses pilihan nomor grup.
  let indexes

  try {
    indexes = parseSelection(input, session.groups.length)
  } catch (error) {
    return m.reply(
      `⚠️ ${error.message}\n\n` +
      renderGroupList(session, usedPrefix, command)
    )
  }

  const selectedGroups = indexes.map(
    index => session.groups[index]
  )

  // Validasi ulang agar tidak mengirim ke grup yang sudah ditinggalkan.
  let currentGroups

  try {
    currentGroups = await fetchGroups(conn)
  } catch (error) {
    console.error('[UPSWGC V2 REFRESH GROUPS]', error)
    return m.reply('❌ Gagal memvalidasi grup tujuan. Coba pilih lagi.')
  }

  const currentIds = new Set(
    currentGroups.map(group => group.id)
  )

  const validGroups = selectedGroups.filter(
    group => currentIds.has(group.id)
  )

  const missingGroups = selectedGroups.filter(
    group => !currentIds.has(group.id)
  )

  if (!validGroups.length) {
    clearSession(sender)

    return m.reply(
      '❌ Tidak ada grup tujuan yang masih diikuti bot. Silakan ulangi dari video sumber.'
    )
  }

  await m.reply(
    `⏳ Mengunggah video sebagai status grup ke ${validGroups.length} grup...`
  )

  let success = []
  const failed = []

  // Kirim status secara berurutan.
  for (const group of validGroups) {
    try {
      await sendGroupVideoStatus(
        conn,
        group.id,
        session.buffer,
        session.caption
      )

      success.push(group)

      if (success.length < validGroups.length) {
        await sleep(700)
      }
    } catch (error) {
      console.error(`[UPSWGC V2 ${group.id}]`, error)

      failed.push({
        group,
        reason: error?.message || 'Gagal mengirim status.'
      })
    }
  }

  clearSession(sender)

  const lines = [
    '乂 *UPSWGC V2 SELESAI*',
    '',
    `✅ Berhasil: ${success.length}/${selectedGroups.length} grup`,
    ...(success.length
      ? ['', ...success.map(group => `• ${group.name}`)]
      : []),
    ...(missingGroups.length
      ? [
          '',
          `⚠️ Tidak lagi diikuti bot: ${missingGroups.length}`,
          ...missingGroups.map(group => `• ${group.name}`)
        ]
      : []),
    ...(failed.length
      ? [
          '',
          `❌ Gagal: ${failed.length}`,
          ...failed.map(item =>
            `• ${item.group.name}: ${item.reason.slice(0, 140)}`
          )
        ]
      : [])
  ]

  return m.reply(lines.join('\n'))
}

handler.help = [
  'upswgc (reply video)',
  'upswgc <nomor grup>'
]

handler.tags = ['owner']
handler.command = /^(upswgc2|swgc2)$/i
handler.owner = true
handler.limit = false

export default handler