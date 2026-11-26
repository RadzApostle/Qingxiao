import fs from 'node:fs'
import path from 'node:path'
export const DisconnectReason = { loggedOut: 401, badSession: 500, connectionReplaced: 440, restartRequired: 515, timedOut: 408, connectionClosed: 428, connectionLost: 408 }
export async function useMultiFileAuthState(folder) {
  fs.mkdirSync(folder, { recursive: true })
  const f = path.join(folder, 'creds.json')
  let creds
  if (fs.existsSync(f)) creds = JSON.parse(fs.readFileSync(f, 'utf8'))
  else { creds = { noiseKey: { k: 1 }, signedIdentityKey: { k: 1 }, registered: false }; fs.writeFileSync(f, JSON.stringify(creds)) }
  return { state: { creds, keys: {} }, saveCreds: async () => fs.writeFileSync(f, JSON.stringify(creds)) }
}
export async function fetchLatestBaileysVersion() { return { version: [2, 3000, 1] } }
export const makeCacheableSignalKeyStore = (k) => k
export const proto = {}
export default { proto, DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, makeCacheableSignalKeyStore }
