/*
 * lib/selfmode.js — mode SELF / PUBLIC per instance koneksi.
 *
 * - Bot utama : disimpan di database (settings[jid].self) agar tahan restart; flag CLI --self jadi nilai awal.
 * - Jadibot   : memakai conn.isSelfMode (milik socket itu sendiri) dan disimpan
 *               per NOMOR bot di global.db.data.jadibotModes[nomor] agar pulih
 *               setelah restart/resume. Tidak pernah menyentuh global.opts.self.
 * Penanda conn.isJadibot hanya mengidentifikasi jenis koneksi, BUKAN mode.
 */

function mainSettings(conn, create = false) {
    const jid = conn?.user?.jid || conn?.decodeJid?.(conn?.user?.id)
    const root = global.db?.data
    if (!jid || !root) return null
    if (!root.settings) { if (!create) return null; root.settings = {} }
    if (typeof root.settings[jid] !== 'object') { if (!create) return null; root.settings[jid] = {} }
    return root.settings[jid]
}

export function getSelfMode(conn) {
    if (conn?.isJadibot) return conn.isSelfMode === true
    // Bot utama: sumber utama = database (tersimpan, tahan restart); fallback ke flag CLI --self
    const st = mainSettings(conn)
    if (typeof st?.self === 'boolean') return st.self
    return !!global.opts?.self
}

export function setSelfMode(conn, value) {
    const v = !!value
    if (conn?.isJadibot) {
        conn.isSelfMode = v
        const num = conn.jadibotNumber
        if (num && global.db?.data) {
            if (!global.db.data.jadibotModes) global.db.data.jadibotModes = {}
            global.db.data.jadibotModes[num] = v ? 'self' : 'public'
        }
    } else {
        const st = mainSettings(conn, true)
        if (st) st.self = v
        if (!global.opts) global.opts = {}
        global.opts.self = v
    }
    // simpan segera supaya tidak hilang bila bot restart sebelum auto-save berikutnya
    try { global.db?.write?.()?.catch?.(() => {}) } catch {}
    return v
}

/** Dipanggil saat socket Jadibot dibuat/dipulihkan. Default: PUBLIC. */
export function restoreSelfMode(conn) {
    const saved = global.db?.data?.jadibotModes?.[conn?.jadibotNumber]
    conn.isSelfMode = saved === 'self'
    return conn.isSelfMode
}

export function instanceLabel(conn) {
    return conn?.isJadibot ? `Jadibot ${conn.jadibotNumber}` : 'Bot utama'
}
