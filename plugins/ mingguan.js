import moment from 'moment-timezone'

let handler = async (m, { conn, command, usedPrefix }) => {
    let user = global.db.data.users[m.sender]
    let time = Date.now()
    
    // Waktu cooldown (dalam milidetik)
    let cooldownWeekly = 7 * 24 * 60 * 60 * 1000     // 7 Hari
    let cooldownMonthly = 30 * 24 * 60 * 60 * 1000   // 30 Hari
    let cooldownYearly = 365 * 24 * 60 * 60 * 1000   // 365 Hari

    switch (command) {
        // ==================== MENU / HELP ====================
        case 'help':
        case 'menu': {
            let tags = {
                'rpg': 'RPG & Hadiah',
                'main': 'Utama'
            }
            
            let help = Object.values(global.plugins).filter(plugin => !plugin.disabled).map(plugin => {
                return {
                    help: Array.isArray(plugin.tags) ? plugin.help : [plugin.help],
                    tags: Array.isArray(plugin.tags) ? plugin.tags : [plugin.tags],
                    prefix: 'custom' in plugin ? plugin.custom : false,
                    enabled: !plugin.disabled,
                }
            })
            
            let text = `Hai *@${m.sender.split('@')[0]}*, berikut adalah daftar menu bot:\n\n`
            
            for (let tag in tags) {
                text += `*╭─「 ${tags[tag]} 」*\n`
                let uygun = help.filter(menu => menu.tags && menu.tags.includes(tag))
                for (let menu of uygun) {
                    for (let h of menu.help) {
                        text += `│ ${usedPrefix}${h}\n`
                    }
                }
                text += `*╰────────────────*\n\n`
            }
            
            await conn.reply(m.chat, text.trim(), m, { mentions: [m.sender] })
            break
        }

        // ==================== MINGGUAN ====================
        case 'mingguan':
        case 'weekly': {
            let timeLeft = (user.lastweekly + cooldownWeekly) - time
            if (timeLeft > 0) {
                return m.reply(`❌ Kamu sudah mengambil hadiah mingguan.\nTunggu selama *${clockString(timeLeft)}* lagi.`)
            }
            
            // Hadiah Mingguan
            let hadiahLimit = 10
            let hadiahMoney = 50000
            let hadiahExp = 10000

            user.limit += hadiahLimit
            user.money += hadiahMoney
            user.exp += hadiahExp
            user.lastweekly = time

            m.reply(`🎉 *BERHASIL KLAIM MINGGUAN!*\n\n+${hadiahLimit} Limit\n+${hadiahMoney} Money\n+${hadiahExp} XP`)
            break
        }

        // ==================== BULANAN ====================
        case 'bulanan':
        case 'monthly': {
            let timeLeft = (user.lastmonthly + cooldownMonthly) - time
            if (timeLeft > 0) {
                return m.reply(`❌ Kamu sudah mengambil hadiah bulanan.\nTunggu selama *${clockString(timeLeft)}* lagi.`)
            }
            
            // Hadiah Bulanan
            let hadiahLimit = 50
            let hadiahMoney = 250000
            let hadiahExp = 50000

            user.limit += hadiahLimit
            user.money += hadiahMoney
            user.exp += hadiahExp
            user.lastmonthly = time

            m.reply(`🎉 *BERHASIL KLAIM BULANAN!*\n\n+${hadiahLimit} Limit\n+${hadiahMoney} Money\n+${hadiahExp} XP`)
            break
        }

        // ==================== TAHUNAN ====================
        case 'tahunan':
        case 'yearly': {
            let timeLeft = (user.lastyearly + cooldownYearly) - time
            if (timeLeft > 0) {
                return m.reply(`❌ Kamu sudah mengambil hadiah tahunan.\nTunggu selama *${clockString(timeLeft)}* lagi.`)
            }
            
            // Hadiah Tahunan
            let hadiahLimit = 500
            let hadiahMoney = 2000000
            let hadiahExp = 500000

            user.limit += hadiahLimit
            user.money += hadiahMoney
            user.exp += hadiahExp
            user.lastyearly = time

            m.reply(`🎉 *BERHASIL KLAIM TAHUNAN!*\n\n+${hadiahLimit} Limit\n+${hadiahMoney} Money\n+${hadiahExp} XP`)
            break
        }
    }
}

// Konfigurasi Tags & Bantuan untuk Handler
handler.help = ['mingguan', 'bulanan', 'tahunan']
handler.tags = ['rpg', 'main']
handler.command = /^(mingguan|weekly|bulanan|monthly|tahunan|yearly)$/i

export default handler

// ==================== FUNGSI FORMAT WAKTU ====================
function clockString(ms) {
    let d = isNaN(ms) ? '--' : Math.floor(ms / 86400000)
    let h = isNaN(ms) ? '--' : Math.floor(ms / 3600000) % 24
    let m = isNaN(ms) ? '--' : Math.floor(ms / 60000) % 60
    let s = isNaN(ms) ? '--' : Math.floor(ms / 1000) % 60
    return [`${d} Hari `, `${h} Jam `, `${m} Menit `, `${s} Detik`].v(v => v).join('')
}