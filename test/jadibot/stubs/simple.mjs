import { EventEmitter } from 'node:events'
export const sockets = []
export const control = { requestPairingCode: null }
export function makeWASocket(opts) {
  const ev = new EventEmitter()
  ev.setMaxListeners(0)
  const sock = {
    ev, opts, calls: { pairing: [], logout: 0 },
    ws: { isOpen: true, closed: false, close() { this.closed = true } },
    authState: { creds: opts.auth.creds },
    user: opts.auth.creds.me ? { id: opts.auth.creds.me.id, jid: opts.auth.creds.me.id.replace(/:\d+@/, '@') } : undefined,
    decodeJid: (j) => String(j).replace(/:\d+@/, '@'),
    async requestPairingCode(number, customCode) {
      sock.calls.pairing.push([number, customCode])
      if (control.requestPairingCode) return control.requestPairingCode(number, customCode, sock)
      return customCode || 'ABCD1234'
    },
    async logout() { sock.calls.logout++ },
    async rejectCall() {},
    sendMessage: async () => ({})
  }
  sockets.push(sock)
  return sock
}
export const smsg = (c, m) => m
