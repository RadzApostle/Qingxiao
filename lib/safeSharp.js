// lib/safeSharp.js
// ─────────────────────────────────────────────────────────────────
// Safe, lazy-loading wrapper around the native 'sharp' image library.
//
// WHY THIS EXISTS:
// Banyak panel hosting gratis (Pterodactyl shared node egg, dsb) tidak
// bisa menjalankan postinstall script sharp dengan benar, sehingga file
// native binding (sharp-linux-x64.node) tidak terunduh/terpasang.
// Jika 'sharp' di-import secara statis (import sharp from 'sharp') di
// banyak file plugin, maka SETIAP file tersebut gagal dimuat total oleh
// plugin loader — menyebabkan command terkait hilang/tidak terdaftar
// dan console dibanjiri stack trace merah di setiap boot.
//
// Dengan wrapper ini:
//   - Loading sharp ditunda (lazy) sampai benar-benar dibutuhkan,
//     sehingga plugin TETAP berhasil dimuat (terdaftar & muncul di menu)
//     walau sharp belum terpasang dengan benar.
//   - Jika sharp gagal dimuat, dilempar SATU error yang singkat & jelas
//     (bukan stack trace besar bawaan sharp), dan dicatat SATU kali saja
//     di console (bukan berulang di setiap pemanggilan).
//   - Command yang memakainya akan membalas pesan ramah ke user alih-alih
//     diam saja / crash.
// ─────────────────────────────────────────────────────────────────

let cached = null
let tried = false
let warned = false

/**
 * Resolve the real `sharp` factory function.
 * Throws a clean, single-line Error if sharp's native binding is missing.
 * Safe to call many times — the real import is only attempted once.
 */
export async function getSharp() {
    if (tried) {
        if (cached) return cached
        throw new Error('SHARP_UNAVAILABLE: Modul "sharp" tidak tersedia di server ini (native binding tidak ditemukan). Fitur gambar/stiker yang membutuhkan sharp tidak bisa dipakai sampai dependency diperbaiki di panel/server.')
    }
    tried = true
    try {
        const mod = await import('sharp')
        cached = mod.default || mod
        return cached
    } catch (e) {
        if (!warned) {
            warned = true
            console.warn(
                '[safeSharp] ⚠️  Modul "sharp" gagal dimuat — semua fitur berbasis sharp akan dinonaktifkan secara graceful (tidak akan crash).\n' +
                '            Penyebab umum: belum ada prebuilt binary untuk platform ini / instalasi native module gagal.\n' +
                '            Detail:', (e?.message || String(e)).split('\n')[0]
            )
        }
        throw new Error('SHARP_UNAVAILABLE: Modul "sharp" tidak tersedia di server ini. Fitur ini butuh dependency native yang belum siap.')
    }
}

/** Synchronous check — only accurate after getSharp() has been called at least once. */
export function isSharpAvailable() {
    return !!cached
}

/** True if a load was already attempted (success or fail). */
export function sharpLoadAttempted() {
    return tried
}

/**
 * Helper for plugins: wraps a function that needs sharp. If sharp is
 * unavailable, replies with a friendly message instead of throwing a
 * raw/ugly error up to the generic handler.
 *
 * @param {import('../handler.js').MessageType} m
 * @param {() => Promise<any>} fn
 */
export async function withSharp(m, fn) {
    let sharp
    try {
        sharp = await getSharp()
    } catch {
        await m.reply('⚠️ Fitur ini butuh modul *sharp* yang belum terpasang dengan benar di server/panel.\nHubungi admin panel untuk memperbaiki instalasi dependency (sharp/libvips), atau gunakan fitur lain untuk sementara.')
        return undefined
    }
    return fn(sharp)
}

export default getSharp
