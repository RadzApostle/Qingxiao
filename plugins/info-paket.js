import fs from 'fs'
import path from 'path'

const OWNER = '6288294268470'

const MEDIA = path.join(process.cwd(), 'media')
const BANNER = path.join(MEDIA, 'info-paket.jpg')
const QRIS = path.join(MEDIA, 'qris.jpg')

// ─── DATABASE PAKET ────────────────────────────────────────────

const PACKAGES = {
  SEWA7: {
    name: 'Sewa Grup 7 Hari',
    price: 2000
  },
  SEWA14: {
    name: 'Sewa Grup 14 Hari',
    price: 4000
  },
  SEWA30: {
    name: 'Sewa Grup 30 Hari',
    price: 6000
  },
  PREM14: {
    name: 'Premium 14 Hari',
    price: 2000
  },
  PREM30: {
    name: 'Premium 30 Hari',
    price: 4000
  },
  PREM60: {
    name: 'Premium 60 Hari',
    price: 5000
  }
}

const rupiah = n => `Rp${n.toLocaleString('id-ID')}`

// ─── LIST PAKET ────────────────────────────────────────────────

function buildSections(usedPrefix, command) {
  const makeId = code => `${usedPrefix}${command} ${code}`

  return [
    {
      title: '❄️ SEWA GRUP',
      rows: [
        {
          title: 'Sewa 7 Hari',
          description: 'Rp2.000',
          id: makeId('SEWA7')
        },
        {
          title: 'Sewa 14 Hari',
          description: 'Rp4.000',
          id: makeId('SEWA14')
        },
        {
          title: 'Sewa 30 Hari',
          description: 'Rp6.000',
          id: makeId('SEWA30')
        }
      ]
    },
    {
      title: '💎 PREMIUM',
      rows: [
        {
          title: 'Premium 14 Hari',
          description: 'Rp2.000',
          id: makeId('PREM14')
        },
        {
          title: 'Premium 30 Hari',
          description: 'Rp4.000',
          id: makeId('PREM30')
        },
        {
          title: 'Premium 60 Hari',
          description: 'Rp5.000',
          id: makeId('PREM60')
        }
      ]
    }
  ]
}

// ─── KIRIM INFO PAKET ──────────────────────────────────────────

async function sendPackageMenu(m, conn, usedPrefix, command) {
  const caption = `╭━━━「 🌸 *QINGXIAO BOTZ* 」
│
│ ❄️ *PAKET SEWA GRUP*
│
│ • 7 Hari  : Rp2.000
│ • 14 Hari : Rp4.000
│ • 30 Hari : Rp6.000
│
├━━━「 💎 *PAKET PREMIUM* 」
│
│ • 14 Hari : Rp2.000
│ • 30 Hari : Rp4.000
│ • 60 Hari : Rp5.000
│
╰━━━━━━━━━━━━━━

Silakan pilih paket yang ingin
kamu beli melalui tombol di bawah.

_Pembayaran tersedia melalui QRIS._`

  // 1. Kirim banner sebagai gambar asli
  if (fs.existsSync(BANNER)) {
    await conn.sendMessage(m.chat, {
      image: fs.readFileSync(BANNER),
      caption
    }, {
      quoted: m
    })
  } else {
    await m.reply(
      `⚠️ Banner tidak ditemukan: media/info-paket.jpg\n\n${caption}`
    )
  }

  // 2. Kirim List Message
  const listContent = {
    buttonsMessage: {
      contentText: 'Silakan pilih paket Sewa atau Premium:',
      footerText: 'Qingxiao Botz • Paket Terjangkau',
      buttons: [
        {
          buttonId: `${usedPrefix}${command}`,
          buttonText: {
            displayText: '☰ Pilih Paket'
          },
          nativeFlowInfo: {
            name: 'single_select',
            paramsJson: JSON.stringify({
              title: 'Pilih Paket Pembelian',
              sections: buildSections(usedPrefix, command)
            })
          },
          type: 1
        }
      ],
      headerType: 1
    }
  }

  await conn.relayMessage(m.chat, listContent, {
    quoted: m
  })
}

// ─── KIRIM QRIS DAN DETAIL PEMBAYARAN ──────────────────────────

async function sendPayment(m, conn, item) {
  if (!fs.existsSync(QRIS)) {
    return m.reply(
      `❌ *QRIS BELUM TERSEDIA*

File QRIS tidak ditemukan.

Pastikan file berada di:
media/qris.jpg

Hubungi owner:
https://wa.me/${OWNER}`
    )
  }

  const caption = `╭━━━「 💳 *PEMBAYARAN QINGXIAO* 」
│
│ 📦 Paket : ${item.name}
│ 💰 Harga : ${rupiah(item.price)}
│
├━━━「 📌 *CARA PEMBAYARAN* 」
│
│ 1. Buka aplikasi pembayaran.
│ 2. Scan QRIS pada gambar.
│ 3. Masukkan nominal ${rupiah(item.price)}.
│ 4. Selesaikan pembayaran.
│ 5. Screenshot bukti pembayaran.
│
├━━━「 👑 *KONFIRMASI PEMBAYARAN* 」
│
│ Setelah berhasil membayar, kirim
│ screenshot bukti transfer ke owner:
│
│ https://wa.me/${OWNER}
│
╰━━━━━━━━━━━━━━

⚠️ *PENTING*
- Bayar sesuai nominal paket.
- Jangan mengirim bukti pembayaran palsu.
- Paket belum aktif sebelum pembayaran
  diverifikasi oleh owner.

Terima kasih telah membeli paket
*Qingxiao Botz*! 🌸`

  // Kirim gambar QRIS langsung menggunakan conn.sendMessage
  const qrisBuffer = fs.readFileSync(QRIS)

  await conn.sendMessage(m.chat, {
    image: qrisBuffer,
    caption
  }, {
    quoted: m
  })

  console.log(
    `[QINGXIAO PAYMENT] ${m.sender} memilih ${item.name} - ${rupiah(item.price)}`
  )
}

// ─── MAIN HANDLER ──────────────────────────────────────────────

let handler = async (m, {
  conn,
  args,
  text,
  usedPrefix,
  command
}) => {
  try {
    // Ambil kode paket dari command response List Message
    const code = String(
      args?.[0] || text || ''
    ).trim().toUpperCase()

    // Jika kode cocok, langsung kirim QRIS
    if (PACKAGES[code]) {
      return await sendPayment(m, conn, PACKAGES[code])
    }

    // Jika tidak ada kode, tampilkan katalog paket
    return await sendPackageMenu(
      m,
      conn,
      usedPrefix,
      command
    )

  } catch (e) {
    console.error('[INFO PAKET ERROR]', e)

    return m.reply(
      `❌ Terjadi kesalahan saat memproses paket.\n\nError: ${e.message}`
    )
  }
}

// ─── PLUGIN CONFIGURATION ──────────────────────────────────────

handler.help = [
  'infopaket',
  'info-paket',
  'paket',
  'bayar'
]

handler.tags = ['info']

handler.command = /^(infopaket|info-paket|paket|bayar)$/i

export default handler