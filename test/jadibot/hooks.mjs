// Loader hook: mengganti dependency berat/tidak terpasang dengan stub (hanya untuk test).
const stubs = new URL('./stubs/', import.meta.url)
const map = { '@whiskeysockets/baileys': 'baileys.mjs', pino: 'pino.mjs', chalk: 'chalk.mjs', axios: 'axios.mjs' }
export async function resolve(specifier, context, next) {
  if (map[specifier]) return { url: new URL(map[specifier], stubs).href, shortCircuit: true }
  if (/(^|\/)simple\.js$/.test(specifier)) return { url: new URL('simple.mjs', stubs).href, shortCircuit: true }
  return next(specifier, context)
}
