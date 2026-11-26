import { getSelfMode } from '../lib/selfmode.js'
import fs from 'fs'
import moment from 'moment-timezone'

moment.locale('id')

// ─── Helpers ───────────────────────────────────────────────────

function runtime(seconds) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}h ${m}m ${s}s`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

function tanggal(ms) {
  return moment(ms).tz('Asia/Jakarta').format('dddd, DD MMMM YYYY · HH:mm')
}

function getGreeting() {
  const h = moment.tz('Asia/Jakarta').hour()
  if (h < 5)  return '🌙 Selamat Dini Hari'
  if (h < 11) return '🌅 Selamat Pagi'
  if (h < 15) return '☀️ Selamat Siang'
  if (h < 18) return '🌇 Selamat Sore'
  return '🌙 Selamat Malam'
}

function formatTag(tag) {
  return tag.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

// ─── Icon per kategori ──────────────────────────────────────────

const TAG_ICON = {
  main:       '🏠',
  downloader: '📥',
  tools:      '🛠️',
  internet:   '🌐',
  ai:         '🤖',
  fun:        '🎮',
  game:       '🎲',
  group:      '👥',
  owner:      '👑',
  sticker:    '🎨',
  anime:      '🌸',
  random:     '🎰',
  nsfw:       '🔞',
  rpg:        '⚔️',
  search:     '🔍',
  maker:      '✏️',
  info:       'ℹ️',
  stalk:      '🕵️',
  quotes:     '💬',
  audio:      '🎵',
  sound:      '🎶',
  voice:      '🔊',
  store:      '🏪',
  panel:      '⚙️',
  quran:      '📿',
  xp:         '📊',
  image:      '🖼️',
  premium:    '💎',
}

// ─── Build kategori dari global.plugins ─────────────────────────

function buildCategories() {
  const categories = {}
  const plugins = Object.values(global.plugins || {}).filter(p => !p.disabled)

  for (const p of plugins) {
    const helps = Array.isArray(p.help) ? p.help : [p.help]
    const tags  = Array.isArray(p.tags) ? p.tags : [p.tags]

    for (let tag of tags) {
      if (!tag) continue
      tag = tag.toLowerCase().trim()
      if (!categories[tag]) categories[tag] = []
      categories[tag].push({
        helps,
        limit:   p.limit,
        premium: p.premium,
        owner:   p.owner,
        admin:   p.admin,
        prefix:  !p.customPrefix
      })
    }
  }
  return categories
}

// ─── Handler ────────────────────────────────────────────────────

let handler = async (m, { conn, args, usedPrefix, command, isOwner }) => {
  try {

    // ── Thumbnail ──────────────────────────────────────────────
    let thumb = null
    const thumbPath = './media/thumbnail.jpg'
    if (global.thumb) {
      thumb = global.thumb
    } else if (fs.existsSync(thumbPath)) {
      try {
        const sharp = (await import('sharp')).default
        thumb = await sharp(fs.readFileSync(thumbPath))
          .resize(300, 300)
          .jpeg({ quality: 80 })
          .toBuffer()
      } catch {
        thumb = fs.readFileSync(thumbPath)
      }
    }

    // ── Data dasar ─────────────────────────────────────────────
    const botname   = global.namebot  || conn.user?.name || 'Qingxiao Botz'
    const ownerName = global.nameown  || 'RadzApostle'
    const pushname  = m.pushName || 'User'
    const date      = tanggal(Date.now())
    const greeting  = getGreeting()
    const uptime    = runtime(process.uptime())

    const user      = global.db?.data?.users?.[m.sender] || {}
    const isPrems   = isOwner || (user.premiumTime > 0)
    const limit     = (isOwner || isPrems) ? '∞ Unlimited' : (user.limit ?? '—')

    const role      = isOwner
      ? '👑 *Owner*'
      : isPrems ? '💎 *Premium*'
      : (user.role || '🆓 *User Free*')

    const totalxp   = user.totalexp || user.exp || 0

    // ── Ambil setting self/public ──────────────────────────────
    const settings    = global.db?.data?.settings?.[conn.user?.jid] || {}
    const modeBadge   = getSelfMode(conn) ? '🔒 *Self*' : '🌐 *Public*'

    // ── Kategori & command ─────────────────────────────────────
    const categories = buildCategories()
    const arrayMenu  = Object.keys(categories).sort()
    const totalCmd   = Object.values(global.plugins || {})
      .filter(p => !p.disabled)
      .reduce((a, p) => {
        const h = Array.isArray(p.help) ? p.help : [p.help]
        return a + h.filter(Boolean).length
      }, 0)

    // ── Ambil sub dari args atau buttonsResponse / listResponse ─
    let sub = (args[0] || '').toLowerCase().trim()

    // Tangkap respons button / list
    const selectedId = m.listResponse?.singleSelectReply?.selectedRowId
      || m.message?.buttonsResponseMessage?.selectedButtonId
      || m.message?.listResponseMessage?.singleSelectReply?.selectedRowId

    if (selectedId && !sub) {
      const parts = selectedId
        .replace(new RegExp(`^[${usedPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]`), '')
        .trim()
        .split(/\s+/)
      if (parts[0]?.toLowerCase() === command.toLowerCase()) {
        sub = (parts[1] || '').toLowerCase().trim()
      }
    }

    // ─────────────────────────────────────────────────────────
    // SUB-MENU: tampil daftar command per kategori
    // Format: buttonsMessage + locationMessage (sama seperti main menu)
    // supaya user bisa langsung pilih kategori lain via button
    // ─────────────────────────────────────────────────────────
    if (sub && (categories[sub] || sub === 'all')) {
      const targets = sub === 'all' ? arrayMenu : [sub]
      const lines   = []

      for (const tag of targets) {
        if (!categories[tag]) continue
        const icon = TAG_ICON[tag] || '•'
        lines.push(`┌─── ${icon} *${formatTag(tag).toUpperCase()}* ───`)

        for (const item of categories[tag]) {
          for (const cmd of item.helps) {
            if (!cmd) continue
            const pfx  = item.prefix ? usedPrefix : ''
            const base = cmd.split(' ')[0]
            let badge  = ''
            if (item.premium) badge += ' Ⓟ'
            if (item.limit)   badge += ' Ⓛ'
            if (item.owner)   badge += ' Ⓞ'
            if (item.admin)   badge += ' Ⓐ'
            lines.push(`│  *${pfx}${base}*${badge}`)
          }
        }
        lines.push(`└────────────────────\n`)
      }

      lines.push(`_> Ⓟ Premium · Ⓛ Limit · Ⓞ Owner · Ⓐ Admin_`)
      const caption = lines.join('\n').trim()

      // ── Build sections dropdown (sama seperti main menu) ────
      const CHUNK_SUB    = 10
      const sectionsNav  = []
      for (let i = 0; i < arrayMenu.length; i += CHUNK_SUB) {
        const slice = arrayMenu.slice(i, i + CHUNK_SUB)
        sectionsNav.push({
          title: i === 0
            ? `📋 Semua Kategori (${arrayMenu.length})`
            : `📋 Lanjutan`,
          rows: slice.map(v => ({
            title:       `${TAG_ICON[v] || '•'} ${formatTag(v)}`,
            description: `${categories[v]?.reduce((a, p) => a + p.helps.filter(Boolean).length, 0) || 0} perintah`,
            id:          `${usedPrefix}${command} ${v}`
          }))
        })
      }

      const labelSub = sub === 'all'
        ? 'Semua Menu'
        : `${TAG_ICON[sub] || '•'} ${formatTag(sub)}`

      const subContent = {
        buttonsMessage: {
          locationMessage: {
            degreesLatitude:  0,
            degreesLongitude: 0,
            name:    `${labelSub}`,
            address: `📍 ${tanggal(Date.now())}`,
            ...(thumb ? { jpegThumbnail: thumb } : {})
          },
          contentText: caption,
          footerText:  `_> Ⓟ Premium · Ⓛ Limit · Ⓞ Owner · Ⓐ Admin_`,
          buttons: [
            // Tombol 1: Dropdown pilih kategori lain
            {
              buttonId: `${usedPrefix}${command}`,
              buttonText: { displayText: '☰ Kategori Lain' },
              nativeFlowInfo: {
                name:       'single_select',
                paramsJson: JSON.stringify({
                  title:    'Pilih Kategori',
                  sections: sectionsNav
                })
              },
              type: 1
            },
            // Tombol 2: Balik ke main menu
            {
              buttonId: `${usedPrefix}${command}`,
              buttonText: { displayText: '🏠 Main Menu' },
              type: 1
            },
            // Tombol 3: Semua menu
            {
              buttonId: `${usedPrefix}${command} all`,
              buttonText: { displayText: '📑 Semua Menu' },
              type: 1
            }
          ],
          headerType: 6
        }
      }

      return await conn.relayMessage(m.chat, subContent, { quoted: m })
    }

    // ─────────────────────────────────────────────────────────
    // MAIN MENU
    // Format: buttonsMessage + locationMessage (thumbnail embed)
    // → Sama persis dengan Qingxiaooo, kompatibel semua WA
    // ─────────────────────────────────────────────────────────

    const info =
`┌─────────────────────
│  🌸 *${botname}*
│  by *${ownerName}*
├─────────────────────
│  ${greeting}, *${pushname}*
│  🏷️  ${role}
│  ⚙️  ${modeBadge}
│  ⏱️  ${uptime}
│  📅  ${date}
├─────────────────────
│  🗂️  Total Cmd : *${totalCmd}* perintah
│  📁  Kategori  : *${arrayMenu.length}* kategori
│  💳  Limit     : ${limit}
│  📊  XP        : ${totalxp}
├─────────────────────
│  💡 Tekan tombol *☰ Menu* di bawah
│     untuk pilih kategori
└─────────────────────
  > _${botname} — Ready!_ ✨`.trim()

    // ── Build sections untuk dropdown (single_select) ──────────
    // Max 24 row per section, tapi tiap section max 10 item agar rapi
    const CHUNK    = 10
    const sections = []

    for (let i = 0; i < arrayMenu.length; i += CHUNK) {
      const slice = arrayMenu.slice(i, i + CHUNK)
      sections.push({
        title: i === 0
          ? `📋 Semua Kategori (${arrayMenu.length})`
          : `📋 Lanjutan`,
        rows: slice.map(v => ({
          title:       `${TAG_ICON[v] || '•'} ${formatTag(v)}`,
          description: `${categories[v]?.reduce((a, p) => a + p.helps.filter(Boolean).length, 0) || 0} perintah`,
          id:          `${usedPrefix}${command} ${v}`
        }))
      })
    }

    // ── Kirim dengan buttonsMessage + locationMessage ──────────
    // headerType 6 = locationMessage sebagai header (embed thumbnail)
    const msgContent = {
      buttonsMessage: {
        locationMessage: {
          degreesLatitude:  0,
          degreesLongitude: 0,
          name:    botname,
          address: `📍 ${date}`,
          ...(thumb ? { jpegThumbnail: thumb } : {})
        },
        contentText: `🌸 Halo, *${pushname}*!\n${greeting}`,
        footerText:  info,
        buttons: [
          // Tombol 1: Dropdown pilih kategori
          {
            buttonId: `${usedPrefix}${command}`,
            buttonText: { displayText: '☰ Menu' },
            nativeFlowInfo: {
              name:       'single_select',
              paramsJson: JSON.stringify({
                title:    'Pilih Kategori',
                sections
              })
            },
            type: 1
          },
          // Tombol 2: Semua menu
          {
            buttonId: `${usedPrefix}${command} all`,
            buttonText: { displayText: '📑 Semua Menu' },
            type: 1
          },
          // Tombol 3: Ping
          {
            buttonId: `${usedPrefix}ping`,
            buttonText: { displayText: '🏓 Ping' },
            type: 1
          }
        ],
        headerType: 6
      }
    }

    return await conn.relayMessage(m.chat, msgContent, { quoted: m })

  } catch (e) {
    console.error('[MENU ERROR]', e)
    // Fallback: kirim plain text jika gagal
    try {
      const categories = buildCategories()
      const arrayMenu  = Object.keys(categories).sort()
      const botname    = global.namebot || 'Qingxiao Botz'
      const fallback   =
`🌸 *${botname}* — Menu\n\n` +
arrayMenu.map(v => `${TAG_ICON[v] || '•'} ${usedPrefix}menu ${v}`).join('\n') +
`\n\n_Ketik .menu <kategori> untuk detail_`
      return m.reply(fallback)
    } catch {
      return m.reply('✦ Menu error — please try again.')
    }
  }
}

handler.command = /^(menu|help)$/i
handler.tags    = ['main']
handler.help    = ['menu']

export default handler