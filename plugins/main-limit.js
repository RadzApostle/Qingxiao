let handler = async (m, { conn, isOwner, isPrems }) => {
  try {
    let who = m.isGroup
      ? (m.mentionedJid && m.mentionedJid[0])
        ? m.mentionedJid[0]
        : m.sender
      : m.sender

    // Initialize user data
    if (
      !global.db.data.users[who] ||
      typeof global.db.data.users[who] !== 'object'
    ) {
      global.db.data.users[who] = {
        limit: 100,
        exp: 0,
        level: 0,
        registered: false,
        premium: false,
        premiumTime: 0
      }
    }

    const user = global.db.data.users[who]

    // Get username
    let name = user.name

    if (!name) {
      try {
        name = await conn.getName(who)
      } catch (e) {
        name = null
      }
    }

    name = name || who.split('@')[0]

    // Get user information
    let limitNow = Number(user.limit)
    let level = Number(user.level)
    let exp = Number(user.exp)

    if (!Number.isFinite(limitNow)) limitNow = 0
    if (!Number.isFinite(level)) level = 0
    if (!Number.isFinite(exp)) exp = 0

    // Determine user status
    let status = 'Free User'

    if (isOwner) {
      status = 'Owner'
    } else if (isPrems) {
      status = 'Premium User'
    } else if (level > 999) {
      status = 'Elite User'
    }

    // Limit display
    let limitDisplay = limitNow.toLocaleString('id-ID')

    if (isOwner || isPrems) {
      limitDisplay = 'Unlimited'
    }

    // Registration status
    let registration = user.registered
      ? 'Registered'
      : 'Not Registered'

    // Create report
    let message = [
      '*USER LIMIT INFORMATION*',
      '',
      `Name: ${name}`,
      `Number: @${who.split('@')[0]}`,
      `Status: ${status}`,
      `Limit: ${limitDisplay}`,
      `Level: ${level}`,
      `Exp: ${exp.toLocaleString('id-ID')}`,
      `Registration: ${registration}`,
      '',
      '━━━━━━━━━━━━━━━━━━',
      'Qingxiao Botz'
    ].join('\n')

    // Send plain text message
    await conn.sendMessage(
      m.chat,
      {
        text: message,
        mentions: [who]
      },
      {
        quoted: m
      }
    )

  } catch (error) {
    console.error('[MAIN LIMIT ERROR]', error)

    await conn.sendMessage(
      m.chat,
      {
        text: [
          '*MAIN LIMIT ERROR*',
          '',
          String(error.message || error)
        ].join('\n')
      },
      {
        quoted: m
      }
    )
  }
}

handler.help = ['limit']
handler.tags = ['xp']
handler.command = /^(limit)$/i
handler.register = false

export default handler