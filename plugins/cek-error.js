import fs from 'fs'
import path from 'path'
import util from 'util'

const LOG_DIR = path.join(process.cwd(), 'database')
const LOG_FILE = path.join(LOG_DIR, 'qingxiao-errors.log')
const MAX_LOG_SIZE = 2 * 1024 * 1024
const LOGGER_KEY = Symbol.for('qingxiao.errorLoggerInstalled')

function ensureLogFile() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true })
  }
}

function formatError(args) {
  let output = args.map(arg => {
    if (arg instanceof Error) {
      return arg.stack || `${arg.name}: ${arg.message}`
    }

    if (typeof arg === 'string') return arg

    return util.inspect(arg, {
      depth: 4,
      colors: false,
      maxArrayLength: 30,
      maxStringLength: 3000
    })
  }).join(' ')

  // Sensor informasi rahasia yang mungkin ikut tercatat.
  output = output.replace(
    /(api[_-]?key|token|password|secret|authorization)(["']?\s*[:=]\s*["']?)[^\s,"']+/gi,
    '$1$2[REDACTED]'
  )

  output = output.replace(
    /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
    'Bearer [REDACTED]'
  )

  return output.slice(0, 12000)
}

function writeError(source, args) {
  try {
    ensureLogFile()

    if (
      fs.existsSync(LOG_FILE) &&
      fs.statSync(LOG_FILE).size >= MAX_LOG_SIZE
    ) {
      const backup = LOG_FILE + '.1'

      if (fs.existsSync(backup)) {
        fs.unlinkSync(backup)
      }

      fs.renameSync(LOG_FILE, backup)
    }

    const record = {
      time: new Date().toISOString(),
      source: source,
      message: formatError(args)
    }

    fs.appendFileSync(
      LOG_FILE,
      JSON.stringify(record) + '\n',
      'utf8'
    )
  } catch (error) {
    // Jangan sampai kegagalan logger merusak proses utama.
  }
}

// Pasang logger satu kali saja.
if (!process[LOGGER_KEY]) {
  process[LOGGER_KEY] = true

  const originalConsoleError = console.error.bind(console)

  console.error = function (...args) {
    writeError('console.error', args)
    return originalConsoleError(...args)
  }

  // Error Promise yang tidak tertangani.
  process.on('unhandledRejection', reason => {
    writeError('unhandledRejection', [reason])
  })

  // Catat exception tanpa mengubah perilaku default Node.js.
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    writeError('uncaughtException: ' + origin, [error])
  })
}

function readErrors() {
  try {
    if (!fs.existsSync(LOG_FILE)) return []

    return fs.readFileSync(LOG_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => {
        try {
          return JSON.parse(line)
        } catch (error) {
          return null
        }
      })
      .filter(Boolean)
  } catch (error) {
    return []
  }
}

function isBotOwner(m, isOwner) {
  if (isOwner) return true

  const sender = String(m.sender || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '')

  if (!sender || !Array.isArray(global.owner)) return false

  return global.owner.some(owner => {
    let number = Array.isArray(owner) ? owner[0] : owner

    number = String(number || '')
      .split('@')[0]
      .replace(/\D/g, '')

    return number === sender
  })
}

function formatDate(date) {
  try {
    return new Date(date).toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'medium',
      timeStyle: 'medium'
    })
  } catch (error) {
    return String(date)
  }
}

let handler = async (m, { text, isOwner }) => {
  if (!isBotOwner(m, isOwner)) {
    return m.reply('Fitur ini hanya dapat digunakan oleh Owner.')
  }

  const args = String(text || '').trim().split(/\s+/).filter(Boolean)
  const action = (args[0] || '').toLowerCase()

  // Hapus log error.
  if (action === 'clear' || action === 'reset' || action === 'hapus') {
    try {
      ensureLogFile()
      fs.writeFileSync(LOG_FILE, '', 'utf8')

      const backup = LOG_FILE + '.1'
      if (fs.existsSync(backup)) fs.unlinkSync(backup)

      return m.reply(
        '*ERROR LOG CLEARED*\n\n' +
        'Semua riwayat error berhasil dihapus.'
      )
    } catch (error) {
      return m.reply('Gagal menghapus log: ' + error.message)
    }
  }

  const records = readErrors()

  if (!records.length) {
    return m.reply(
      '*QINGXIAO ERROR MONITOR*\n\n' +
      'Tidak ada error yang tercatat.\n\n' +
      'Logger sudah aktif sejak plugin ini dimuat.'
    )
  }

  // Detail error berdasarkan urutan terbaru.
  if (action === 'detail') {
    const index = Number(args[1] || 1)

    if (!Number.isInteger(index) || index < 1 || index > records.length) {
      return m.reply(
        `Nomor error tidak valid.\nTotal error: ${records.length}\nContoh: .cekerror detail 1`
      )
    }

    const error = records[records.length - index]

    return m.reply(
      [
        '*ERROR DETAIL*',
        '',
        `*Nomor:* #${index}`,
        `*Waktu:* ${formatDate(error.time)}`,
        `*Sumber:* ${error.source}`,
        '',
        '*Stack Trace / Pesan:*',
        '```',
        String(error.message || 'Tidak ada detail error').slice(0, 9000),
        '```'
      ].join('\n')
    )
  }

  // Jumlah error yang ingin ditampilkan.
  let count = Number(action || 5)

  if (!Number.isInteger(count) || count < 1) count = 5
  if (count > 20) count = 20

  const latest = records.slice(-count).reverse()

  let message = [
    '*QINGXIAO ERROR MONITOR*',
    '',
    `Total Error: ${records.length}`,
    `Ditampilkan: ${latest.length}`,
    `Lokasi Log: database/qingxiao-errors.log`,
    '',
    '━━━━━━━━━━━━━━━━━━'
  ]

  latest.forEach((error, index) => {
    const summary = String(error.message || 'Tidak ada pesan')
      .replace(/\s+/g, ' ')
      .slice(0, 220)

    message.push(
      '',
      `*${index + 1}. ${error.source}*`,
      `Waktu: ${formatDate(error.time)}`,
      `Pesan: ${summary}`
    )
  })

  message.push(
    '',
    '━━━━━━━━━━━━━━━━━━',
    '*Perintah Detail:*',
    '.cekerror detail 1',
    '.cekerror detail 2',
    '',
    '*Perintah Lain:*',
    '.cekerror 10',
    '.cekerror clear'
  )

  return m.reply(message.join('\n'))
}

handler.help = [
  'cekerror',
  'cekerror <jumlah>',
  'cekerror detail <nomor>',
  'cekerror clear'
]

handler.tags = ['owner']
handler.command = /^(cekerror|errorlog|errlog)$/i
handler.owner = true

export default handler