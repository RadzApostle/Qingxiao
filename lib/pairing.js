// ============================================================
// lib/pairing.js — Qingxiao Botz Pairing System
// Menangani login QR Code dan Pairing Code secara modular.
// ============================================================

import readline from 'readline'
import chalk from 'chalk'

/**
 * Bersihkan nomor telepon dari karakter yang tidak diperlukan.
 * Mendukung seluruh format nomor internasional.
 * @param {string} raw - Nomor mentah dari input user atau config
 * @returns {string} - Nomor bersih hanya berisi angka
 */
export function sanitizePhoneNumber(raw) {
  return String(raw || '').replace(/[\s+\-().]/g, '').replace(/[^0-9]/g, '')
}

/**
 * Validasi apakah nomor telepon yang sudah dibersihkan valid.
 * Minimal 7 digit, maksimal 15 digit (standar E.164).
 * @param {string} cleaned - Nomor yang sudah dibersihkan
 * @returns {boolean}
 */
export function isValidPhoneNumber(cleaned) {
  return /^[0-9]{7,15}$/.test(cleaned)
}

/**
 * Tampilkan menu pilihan metode login di terminal.
 * @returns {Promise<'qr'|'pairing'>}
 */
export async function showLoginMenu() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  const ask = (prompt) => new Promise(resolve => rl.question(prompt, resolve))

  console.log('')
  console.log(chalk.cyan('╔═════════════════════════════════════╗'))
  console.log(chalk.cyan('║') + chalk.bold.white('   Qingxiao Botz — Login Method      ') + chalk.cyan('║'))
  console.log(chalk.cyan('╠═════════════════════════════════════╣'))
  console.log(chalk.cyan('║') + '                                     ' + chalk.cyan('║'))
  console.log(chalk.cyan('║') + chalk.yellow('  [1]') + ' QR Code Pairing               ' + chalk.cyan('║'))
  console.log(chalk.cyan('║') + '                                     ' + chalk.cyan('║'))
  console.log(chalk.cyan('║') + chalk.yellow('  [2]') + ' Pairing Code                  ' + chalk.cyan('║'))
  console.log(chalk.cyan('║') + '                                     ' + chalk.cyan('║'))
  console.log(chalk.cyan('╚═════════════════════════════════════╝'))
  console.log('')

  let choice = ''
  while (!['1', '2'].includes(choice)) {
    choice = (await ask(chalk.white('Pilih metode [1/2]: '))).trim()
    if (!['1', '2'].includes(choice)) {
      console.log(chalk.red('⚠ Pilihan tidak valid. Masukkan 1 atau 2.'))
    }
  }

  rl.close()

  if (choice === '1') {
    console.log(chalk.green('\n✅ Metode: QR Code Pairing dipilih\n'))
    return 'qr'
  } else {
    console.log(chalk.green('\n✅ Metode: Pairing Code dipilih\n'))
    return 'pairing'
  }
}

/**
 * Minta input nomor WhatsApp dari user di terminal.
 * Mendukung seluruh kode negara internasional.
 * @returns {Promise<string>} - Nomor bersih yang valid
 */
export async function askPhoneNumber() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  const ask = (prompt) => new Promise(resolve => rl.question(prompt, resolve))

  console.log(chalk.cyan('\n─────────────────────────────────────'))
  console.log(chalk.white(' Masukkan Nomor WhatsApp (dengan kode negara)'))
  console.log(chalk.gray(' Contoh: 628xxxxxxxx / 601xxxxxxxx / 447xxxxxxxx'))
  console.log(chalk.cyan('─────────────────────────────────────'))

  let phoneNumber = ''
  while (true) {
    const raw = await ask(chalk.white(' > '))
    const cleaned = sanitizePhoneNumber(raw)

    if (isValidPhoneNumber(cleaned)) {
      phoneNumber = cleaned
      break
    } else {
      console.log(chalk.red('⚠ Nomor tidak valid. Pastikan menggunakan kode negara dan minimal 7 digit.'))
      console.log(chalk.gray('  Contoh: 628xxxxxxxx (Indonesia), 601xxxxxxxx (Malaysia), 919xxxxxxx (India)'))
    }
  }

  rl.close()
  return phoneNumber
}

// ─────────────────────────────────────────────────────────────
// Normalisasi nomor (dipakai Jadibot) — ketat, menolak JID grup dsb.
// ─────────────────────────────────────────────────────────────
/**
 * @param {any} input
 * @returns {{ok:true, number:string}|{ok:false, error:string, message:string}}
 */
export function normalizePhoneNumber(input) {
  const raw = String(input ?? '').trim()
  if (!raw) return { ok: false, error: 'empty', message: 'Nomor kosong. Contoh: 628123456789' }

  // JID: hanya PN (@s.whatsapp.net) yang boleh. Grup/lid/broadcast/newsletter ditolak.
  if (raw.includes('@')) {
    if (!/^[0-9]+(:[0-9]+)?@s\.whatsapp\.net$/i.test(raw)) {
      return { ok: false, error: 'not_a_phone', message: 'Itu bukan nomor telepon (JID grup/channel tidak diterima). Contoh: 628123456789' }
    }
  }
  const body = raw.replace(/@s\.whatsapp\.net$/i, '').replace(/:\d+$/, '')
  if (!/^\+?[\d\s\-().]+$/.test(body)) {
    return { ok: false, error: 'invalid_chars', message: 'Nomor hanya boleh berisi angka (boleh diawali + dan spasi/tanda hubung). Contoh: 628123456789' }
  }
  const digits = body.replace(/\D/g, '')
  if (digits.startsWith('0')) {
    return { ok: false, error: 'local_format', message: 'Gunakan format internasional dengan kode negara (62..., bukan 0...). Contoh: 628123456789' }
  }
  if (digits.length < 8) return { ok: false, error: 'too_short', message: 'Nomor terlalu pendek (minimal 8 digit termasuk kode negara).' }
  if (digits.length > 15) return { ok: false, error: 'too_long', message: 'Nomor terlalu panjang (maksimal 15 digit, standar E.164).' }
  return { ok: true, number: digits }
}

// ─────────────────────────────────────────────────────────────
// Konfigurasi custom pairing code (sumber tunggal: global.pairingCustomCode)
// ─────────────────────────────────────────────────────────────
/** @returns {{code:string|null, reason?:string}} */
export function getConfiguredPairingCode() {
  const raw = global.pairingCustomCode
  if (raw === undefined || raw === null || String(raw).trim() === '') return { code: null, reason: 'not_configured' }
  const code = String(raw).trim().toUpperCase()
  if (!/^[A-Z0-9]{8}$/.test(code)) return { code: null, reason: 'invalid_format' }
  return { code }
}

/**
 * Klasifikasi error requestPairingCode / koneksi. Hanya membaca status & pesan.
 * @returns {'rate_limit'|'connection'|'invalid_code'|'unknown'}
 */
export function classifyPairingError(err) {
  const status = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.statusCode ?? err?.status
  const msg = String(err?.message ?? err ?? '')
  if (status === 429 || /rate.?limit|too many|\b429\b|try again later/i.test(msg)) return 'rate_limit'
  if ([428, 408, 503].includes(status) || /connection closed|not open|timed? ?out|socket|ECONN|ETIMEDOUT/i.test(msg)) return 'connection'
  if (status === 400 || /custom|invalid|format|pairing ?code|crockford|characters?|length|bad.?request/i.test(msg)) return 'invalid_code'
  return 'unknown'
}

/**
 * Inspeksi RUNTIME fungsi requestPairingCode pada library yang benar-benar terpasang.
 * Heuristik (bukan jaminan): hanya membaca source fungsi, tanpa rahasia.
 */
export function inspectPairingCapabilities(conn) {
  const fn = conn?.requestPairingCode
  let src = ''
  try { src = Function.prototype.toString.call(fn) } catch {}
  const inspectable = !!src && !/\[native code\]/.test(src)
  return {
    hasRequestPairingCode: typeof fn === 'function',
    declaredParams: typeof fn === 'function' ? fn.length : 0,
    sourceInspectable: inspectable,
    mentionsCustomCode: inspectable ? /custom/i.test(src) || fn.length >= 2 : null,
    mentionsPushNotificationFlag: inspectable ? /should_show_push_notification/i.test(src) : null
  }
}

/**
 * Menunggu socket benar-benar siap menerima requestPairingCode.
 * Sinyal utama: event `connection.update` berisi `qr` (artinya handshake selesai
 * dan server mengirim pair-device). Cadangan: bila `qr` tidak muncul tetapi ws
 * sudah open setelah `fallbackAfterMs`, tetap lanjut. Gagal jelas bila timeout/close.
 */
export function waitForSocketReady(conn, { timeoutMs = 30000, fallbackAfterMs = 12000, pollMs = 500 } = {}) {
  return new Promise((resolve, reject) => {
    let finished = false
    const started = Date.now()
    let timer, poller
    const finish = (err) => {
      if (finished) return
      finished = true
      clearTimeout(timer); clearInterval(poller)
      try { conn.ev.off('connection.update', onUpdate) } catch {}
      err ? reject(err) : resolve()
    }
    const onUpdate = (u) => {
      if (u?.qr) return finish()
      if (u?.connection === 'close') finish(new Error('Koneksi ditutup sebelum pairing siap'))
    }
    conn.ev.on('connection.update', onUpdate)
    poller = setInterval(() => {
      if (Date.now() - started >= fallbackAfterMs && conn.ws?.isOpen) finish()
    }, pollMs)
    timer = setTimeout(() => finish(new Error('Timeout menunggu koneksi WhatsApp siap untuk pairing')), timeoutMs)
  })
}

/**
 * Minta pairing code ke server lewat library (bukan membuat kode lokal).
 * - Memanggil requestPairingCode tepat SEKALI.
 * - Satu-satunya pemanggilan kedua: bila kode custom ditolak (error tipe invalid_code),
 *   diulang tanpa kode custom dan hasilnya DITANDAI `fallback: true`.
 * - Rate-limit / error koneksi tidak pernah di-retry di sini; error dilempar ke pemanggil.
 */
export async function requestPairingCodeSafe(conn, number, { customCode } = {}) {
  const custom = customCode === undefined ? getConfiguredPairingCode().code : customCode
  const run = (c) => (c ? conn.requestPairingCode(number, c) : conn.requestPairingCode(number))
  let code, fallback = false, fallbackReason = null
  try {
    code = await run(custom)
  } catch (err) {
    if (custom && classifyPairingError(err) === 'invalid_code') {
      fallback = true
      fallbackReason = String(err?.message || 'ditolak')
      code = await run(null)
    } else throw err
  }
  const normalized = String(code ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  if (!normalized) throw new Error('Library tidak mengembalikan pairing code')
  return {
    code: normalized,
    formatted: normalized.match(/.{1,4}/g).join('-'),
    requestedCustom: custom || null,
    customApplied: !!custom && !fallback && normalized === custom,
    fallback,
    fallbackReason
  }
}

/**
 * Pairing code untuk login UTAMA (terminal). Memakai helper bersama dengan Jadibot.
 * Catatan: kode ditampilkan di terminal pemilik bot (memang itu fungsinya).
 */
export async function generatePairingCode(conn, phoneNumber) {
  try {
    console.log(chalk.bgCyan(chalk.black(` [ INFO ] Membuat Pairing Code untuk: +${phoneNumber} `)))
    await waitForSocketReady(conn)
    const r = await requestPairingCodeSafe(conn, phoneNumber)
    console.log('')
    console.log(chalk.bgGreen(chalk.black(' ✦ YOUR PAIRING CODE ✦ ')))
    console.log(chalk.bold.white(`\n    ${r.formatted}\n`))
    if (r.fallback) console.log(chalk.yellow(` Kode custom ditolak (${r.fallbackReason}); memakai kode otomatis dari library.`))
    else if (r.requestedCustom && !r.customApplied) console.log(chalk.yellow(' Library mengembalikan kode berbeda dari custom yang diminta; pakai kode di atas.'))
    console.log(chalk.gray(' Masukkan kode ini di WhatsApp:'))
    console.log(chalk.gray(' Setelan → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon'))
    console.log('')
    return r
  } catch (e) {
    console.error(chalk.red('✗ Gagal membuat Pairing Code:'), e?.message || e)
    return null
  }
}
