const WORDS = `
ABADI ABANG ACARA ACUAN AGAMA AGUNG AJANG AKHIR AKTOR AKTIF
ALAMI ALARM ALBUM ALIAS ALIBI AMBIL AMPUN ANCAM ANDAI ANGIN
ANGKA ANJUR ANTAR APUNG ARENA ARSIP ASING ATASI AWALI BABAK
BADAI BAGAI BAGAN BAGUS BAHAN BAHAS BAKAT BAKTI BALAS BALIK
BALON BARAT BARIS BASAH BASMI BATAS BATIK BATIN BATUK BAYAR
BEBAS BEKAL BEKAS BELAH BELAS BELIA BELUM BENAR BENCI BENIH
BERAT BERES BESAR BESOK BETON BIBIR BIDIK BIJAK BILAH BILIK
BISIK BOBOT BODOH BONUS BOROS BOTOL BUANG BUKAN BUKTI BULAN
BUNGA BUNUH BURUK BURSA BUSUK BUTIR BUTUH CABAI CABUT CACAT
CADAR CAKAP CAKAR CALON CAPAI CAPEK CATAT CATUR CEGAH CEKAL
CEKAT CEKIK CEMAS CERAH CERAI CERIA CERNA CETAK CINTA CIPTA
CORAK CUKUP CULIK DADAR DAKWA DALAM DAMAI DANAU DAPAT DARAH
DASAR DATAR DEBAT DEBUT DEKAT DEMAM DENAH DENDA DEPAN DERAS
DERMA DESAK DESIR DETIK DEWAN DIKSI DODOL DOLAR DOMBA DONOR
DOSEN DUNIA DUKUN EMPAT ENTAH EROSI ETIKA FAJAR FAKTA FAKIR
FATAL FAUNA FIGUR FITUR FOKUS GAGAL GALAU GALON GAMIS GARAM
GARIS GAWAI GELAP GELAR GELAS GEMAR GEMAS GEMPA GENAP GERAK
GERAM GERAH GETAR GILIR GITAR GULAI HADIR HAFAL HAKIM HALAL
HAMIL HANYA HARAM HARAP HARTA HASIL HEBAT HEWAN HILIR HINDU
HIRUP HITAM HOTEL HUTAN IBLIS IKLAN IKLIM ILHAM IMBAS IMBAU
IMPAS INDAH INDEKS JABAT JAGAT JAHAT JALAN JAMAH JAMAK JAMBU
JANDA JARAK JARUM JASAD JAWAB JELAS JELMA JERAT JERUK JODOH
JUARA JUMAT KABAR KABUR KADAR KADAL KAGET KAKAK KALAH KALAU
KAMAR KAMIS KAMUS KANAN KAPAL KAPAN KAPAS KAPUK KARAT KARIR
KARYA KASAR KASIH KASIR KASUS KATAK KATUN KAWAN KAWAT KEBUN
KECIL KEJAM KEJAR KELAS KELAM KELAR KEMAS KENAL KERAS KERJA
KEROK KESAN KETAT KETIK KETUA KIRIM KISAH KODOK KOLAM KOMIK
KORAN KOREK KOTAK KUDIS KULIT KUNCI KURSI KUSAM KUSIR KUTIP
LAHIR LAJUR LALAT LAMPU LARAS LARUT LAYAK LEBAR LEBIH LEBUR
LEGAL LELET LEMAH LEMAK LEMAS LEPAS LERAI LETAK LEWAT LIBUR
LIDAH LILIN LIRIK LOKAL LOMBA LUANG LUBUK LUGAS LUKIS LULUS
LUNAK LURUS LUSIN MAHAL MAHIR MAJAS MAKAN MAKNA MAKRO MALAM
MALAS MAMPU MANIS MARAH MARET MASAK MASAL MASIH MASUK MAYOR
MEKAR MELON MEMAR MENIT MERAH MERAK MERDU MESIN MESRA METAL
MIKRO MILIK MINAT MINUM MIRIP MISAL MODAL MODEM MODUS MOMEN
MORAL MOTIF MOTOR MUARA MUDAH MUDIK MULAI MULIA MURAH MURID
MUSIK NADIR NAFAS NALAR NANTI NAPAS NASIB NATAL NENEK NETRA
NIKAH NILAI NIPIS NOMOR OMBAK OPERA OPTIK ORANG ORBIT ORMAS
PADAM PADAT PAGAR PAHAM PAKAI PAKAN PAKET PALSU PANAH PANAS
PANDA PANEN PANIK PAPAN PAPAR PARAH PARAS PARUT PASAR PASIR
PASOK PATEN PATOK PATUH PAWAI PECAT PEDAS PEGAT PEKAN PEKAT
PELAK PELAN PELAT PELET PENAT PERAN PERAS PERGI PERIH PERLU
PESAN PESAT PETAK PETIR PIALA PIKAT PILIH PINTA PINTU PIPIS
PISAH PISAU POHON POKOK POMPA PRIMA PROSA PUKUL PULAU PUNYA
PUPUK PURBA PUSAT PUTAR PUTIH RAGAM RAHIM RAMAI RAMBU RANAH
RANCU RAPAT RASIO RASUL RATUS RAYAP REBUS REDUP REKAM RELAI
REMUK RENTA REPOT RESAH RESMI RETAK RIBET RINCI RINDU RISIK
ROBOT ROMAN ROMPI RONDA RONDE RUANG RUKUN RUMAH RUMIT RUSAK
SABAR SABTU SABUN SADAR SAHUR SALAH SALAM SALAT SALDO SALIN
SALJU SANDI SARAN SARAP SASAR SATIN SAWIT SAYAP SEBAB SEBUT
SEHAT SEJAK SEKAT SEKSI SELAI SELAK SELAM SELAT SEMAK SEMAT
SEMEN SEMUA SENAM SENAT SENDI SENJA SERAM SERAT SERBU SERET
SEROK SETAN SETEL SETIA SETIR SIKAP SIKSA SILAM SILAT SILAU
SILIH SIMAK SINGA SIPIL SIRAM SISIR SITUS SKALA SKEMA SOBAT
SODOK SOGOK SOLAR SONAR SOPAN SORAK SOROT SUARA SUBUR SUDAH
SUDUT SUKMA SUMUR SUNYI SURAM SURAT SURGA SURUT SUSAH SUSUN
TANDA TANAH TANAM TANPA TARIK TARUH TEBAL TEBAR TEBAK TEBUS
TEKAN TEKAD TEKUN TELAH TELAT TELUR TEMAN TENDA TEPAT TERAS
TERIK TEROR TETAP TETES TIDAK TIKUS TILAM TIMAH TIMUR TINJA
TIRAI TIRAM TITIK TOBAT TOKOH TOPIK TOTAL TOTOK TUBUH TUDUH
TULIS TULUS TUNAI TUNAS TUNDA TURUN TUTUP UDARA UJIAN ULANG
UNJUK UNTUK URBAN USAHA USANG UTAMA VAKUM VALID VARIA VIDEO
VIRUS WADAH WAKIL WAKTU WALAU WARAS WARNA WARIS WARTA WASIT
WATAS WUJUD YAKIN YATIM YOGYA ZAKAT ZAMAN ZEBRA
`.trim().split(/\s+/).filter(word => /^[A-Z]{5}$/.test(word))

const WORD_SET = new Set(WORDS)
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const MAX_GUESSES = 6
const GAME_DURATION = 15 * 60 * 1000

// Sesi setiap pemain terpisah berdasarkan chat dan pengirim.
const sessions = new Map()

function getChat(m) {
    return m.chat || m.key?.remoteJid
}

function getSender(m) {
    return m.sender || m.key?.participant || m.key?.remoteJid
}

function getSessionKey(m) {
    return `${getChat(m)}:${getSender(m)}`
}

function getBody(m) {
    return String(
        m.text ||
        m.body ||
        m.message?.conversation ||
        m.message?.extendedTextMessage?.text ||
        ''
    ).trim()
}

function getRemainingTime(session) {
    return Math.max(0, session.expiresAt - Date.now())
}

function formatTime(ms) {
    const seconds = Math.ceil(ms / 1000)

    if (seconds < 60) {
        return `${Math.max(1, seconds)} detik`
    }

    return `${Math.ceil(seconds / 60)} menit`
}

// Algoritma Wordle: menangani huruf yang berulang dengan benar.
function evaluateGuess(answer, guess) {
    const result = Array(5).fill('⬛')
    const remaining = {}

    // Tandai huruf yang berada di posisi benar terlebih dahulu.
    for (let i = 0; i < 5; i++) {
        if (guess[i] === answer[i]) {
            result[i] = '🟩'
        } else {
            remaining[answer[i]] = (remaining[answer[i]] || 0) + 1
        }
    }

    // Tandai huruf yang ada tetapi posisinya salah.
    for (let i = 0; i < 5; i++) {
        if (result[i] === '🟩') continue

        const letter = guess[i]

        if (remaining[letter] > 0) {
            result[i] = '🟨'
            remaining[letter]--
        }
    }

    return result
}

function buildBoard(session, ending = '') {
    const rows = session.guesses.length
        ? session.guesses.map((guess, index) => {
            const tiles = session.results[index]
                .map((color, i) => `${color} ${guess[i]}`)
                .join(' ')

            return `${index + 1}. ${tiles}`
        }).join('\n')
        : '*(belum ada tebakan)*'

    const guessedLetters = new Set(session.guesses.join(''))
    const unusedLetters = ALPHABET
        .filter(letter => !guessedLetters.has(letter))
        .join(' ')

    let result = [
        '🔤 *WORDLE NUSANTARA*',
        '',
        rows,
        '',
        `⬜ Belum: ${unusedLetters || '-'}`,
        '',
        `📊 Sisa tebakan: *${Math.max(0, MAX_GUESSES - session.guesses.length)}/${MAX_GUESSES}*   ⏳ ${formatTime(getRemainingTime(session))}`
    ]

    if (ending) {
        result.push('', ending)
    } else {
        result.push(
            '',
            '↩️ Balas pesan ini dengan kata 5 huruf, atau ketik *.wd kata*'
        )
    }

    return result.join('\n')
}

async function sendText(conn, chat, text, quoted) {
    return conn.sendMessage(
        chat,
        { text },
        quoted ? { quoted } : {}
    )
}

async function sendBoard(conn, m, session, ending = '') {
    const chat = getChat(m)

    return sendText(
        conn,
        chat,
        buildBoard(session, ending),
        m
    )
}

function clearSession(key, session) {
    if (session?.timer) clearTimeout(session.timer)
    sessions.delete(key)
}

function createSession(key, chat, answer, conn) {
    const session = {
        answer,
        guesses: [],
        results: [],
        expiresAt: Date.now() + GAME_DURATION,
        timer: null
    }

    session.timer = setTimeout(async () => {
        if (sessions.get(key) !== session) return

        sessions.delete(key)

        try {
            await conn.sendMessage(chat, {
                text:
                    `⏰ *WAKTU HABIS!*\n\n` +
                    `Kata rahasianya adalah *${answer}*.\n` +
                    `Ketik *.wordle* untuk bermain lagi!`
            })
        } catch (e) {
            console.error('[WORDLE TIMEOUT]', e)
        }
    }, GAME_DURATION)

    // Jangan menahan proses Node.js hanya karena timer permainan.
    session.timer.unref?.()

    sessions.set(key, session)
    return session
}

async function processGuess(m, conn, session, input) {
    const key = getSessionKey(m)
    const chat = getChat(m)
    const guess = String(input || '').trim().toUpperCase()

    if (Date.now() >= session.expiresAt) {
        clearSession(key, session)

        return sendText(
            conn,
            chat,
            `⏰ Waktu permainan sudah habis!\nKata rahasianya adalah *${session.answer}*.\n\nKetik *.wordle* untuk ronde baru.`,
            m
        )
    }

    if (!/^[A-Z]{5}$/.test(guess)) {
        return sendText(
            conn,
            chat,
            '❌ Tebakan harus berupa kata yang terdiri dari *5 huruf A-Z*.',
            m
        )
    }

    if (!WORD_SET.has(guess)) {
        return sendText(
            conn,
            chat,
            `❌ Kata *${guess}* belum ada dalam kamus Wordle.\nCoba gunakan kata Indonesia lain.`,
            m
        )
    }

    if (session.guesses.includes(guess)) {
        return sendText(
            conn,
            chat,
            `⚠️ Kamu sudah pernah menebak *${guess}*. Coba kata lain!`,
            m
        )
    }

    const result = evaluateGuess(session.answer, guess)

    session.guesses.push(guess)
    session.results.push(result)

    // Cek kondisi menang.
    if (guess === session.answer) {
        clearSession(key, session)

        return sendBoard(
            conn,
            m,
            session,
            `🎉 *KAMU MENANG!*\nKata rahasianya adalah *${session.answer}*.\nBerhasil dalam *${session.guesses.length}/${MAX_GUESSES}* tebakan!`
        )
    }

    // Cek kondisi kalah.
    if (session.guesses.length >= MAX_GUESSES) {
        clearSession(key, session)

        return sendBoard(
            conn,
            m,
            session,
            `💀 *KESEMPATAN HABIS!*\nKata rahasianya adalah *${session.answer}*.\n\nKetik *.wordle* untuk mencoba lagi.`
        )
    }

    return sendBoard(conn, m, session)
}

function getQuotedText(quoted) {
    return String(
        quoted?.text ||
        quoted?.caption ||
        quoted?.body ||
        quoted?.msg?.conversation ||
        quoted?.message?.conversation ||
        quoted?.message?.extendedTextMessage?.text ||
        ''
    )
}

function isWordleQuote(quoted, conn) {
    if (!quoted) return false

    const quotedText = getQuotedText(quoted)

    const isWordleMessage =
        quotedText.includes('WORDLE NUSANTARA') ||
        quotedText.includes('Ronde solo dimulai')

    if (!isWordleMessage) return false

    // Pastikan pesan yang dibalas memang berasal dari bot.
    if (quoted.fromMe === false || quoted.key?.fromMe === false) {
        return false
    }

    const botJid = conn.user?.jid || conn.user?.id
    const quotedSender = quoted.sender || quoted.participant ||
        quoted.key?.participant

    if (botJid && quotedSender) {
        const normalize = jid => String(jid).split(':')[0]
        if (normalize(botJid) !== normalize(quotedSender)) {
            return false
        }
    }

    return true
}

let handler = async function (m, { conn, args, command }) {
    const key = getSessionKey(m)
    const chat = getChat(m)
    const cmd = String(command || '').toLowerCase()

    const input = Array.isArray(args)
        ? args.join(' ').trim()
        : String(args || '').trim()

    // Bantuan.
    if (/^(bantuan|help|menu|\?)$/i.test(input)) {
        return sendText(
            conn,
            chat,
            `🔤 *WORDLE NUSANTARA — BANTUAN*

*Tebak kata rahasia yang terdiri dari 5 huruf.*

📌 *Cara bermain:*
1. Ketik *.wordle* untuk memulai.
2. Kamu punya 6 kesempatan.
3. Permainan memiliki batas waktu 15 menit.
4. Balas pesan papan Wordle dengan tebakanmu.
5. Kamu juga bisa menggunakan *.wd KATA*.

🎨 *Arti warna:*
🟩 Huruf benar dan posisinya tepat.
🟨 Huruf ada, tetapi posisinya salah.
⬛ Huruf tidak ada dalam kata.

*Contoh:*
.wd MAKAN

🏳️ Ketik *.wordle menyerah* untuk mengakhiri ronde.

Semoga beruntung! 🍀`,
            m
        )
    }

    // Menyerah / menghentikan ronde.
    if (/^(menyerah|stop|keluar|batal)$/i.test(input)) {
        const session = sessions.get(key)

        if (!session) {
            return sendText(
                conn,
                chat,
                '❌ Kamu belum memiliki ronde Wordle yang aktif.',
                m
            )
        }

        clearSession(key, session)

        return sendText(
            conn,
            chat,
            `🏳️ *RONDE DIHENTIKAN!*\n\nKata rahasianya adalah *${session.answer}*.\nKetik *.wordle* untuk bermain lagi.`,
            m
        )
    }

    // Jika pemain sudah memiliki ronde aktif.
    const activeSession = sessions.get(key)

    if (cmd === 'wordle' && !input) {
        if (activeSession) {
            return sendBoard(conn, m, activeSession)
        }

        const answer = WORDS[Math.floor(Math.random() * WORDS.length)]
        const session = createSession(key, chat, answer, conn)

        await sendText(
            conn,
            chat,
            `🔤 *Ronde solo dimulai!*\n` +
            `Tebak kata rahasia 5 huruf dalam 6 kesempatan.\n` +
            `Ketik *.wordle bantuan* untuk cara main.`,
            m
        )

        return sendBoard(conn, m, session)
    }

    // .wd KATA atau .wordle KATA
    const guess = input.split(/\s+/)[0]

    if (!activeSession) {
        return sendText(
            conn,
            chat,
            '❌ Kamu belum memulai permainan!\nKetik *.wordle* untuk memulai ronde baru.',
            m
        )
    }

    return processGuess(m, conn, activeSession, guess)
}

// Menangani tebakan melalui reply ke pesan Wordle bot.
handler.before = async function (m, { conn }) {
    try {
        if (m.fromMe || m.isBaileys) return

        const text = getBody(m)

        // Command ditangani oleh handler utama.
        if (!text || /^[.!#/]/.test(text)) return

        const key = getSessionKey(m)
        const session = sessions.get(key)

        if (!session) return

        // Hanya menerima reply ke papan/pesan Wordle dari bot.
        if (!isWordleQuote(m.quoted, conn)) return

        return processGuess(m, conn, session, text)
    } catch (e) {
        console.error('[WORDLE BEFORE]', e)
    }
}

handler.help = ['wordle', 'wordle bantuan', 'wd <kata>']
handler.tags = ['game']
handler.command = /^(wordle|wd)$/i

export default handler