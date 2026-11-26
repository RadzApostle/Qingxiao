// Dipakai: node --import ./test/jadibot/register.mjs --test test/jadibot/jadibot.test.mjs
import { register } from 'node:module'
register('./hooks.mjs', import.meta.url)
