let handler = async (m, { conn, text, usedPrefix, command }) => {
  const apiKey = process.env.GOOGLE_API_KEY;
  
  const chatModel = "gemini-3.5-flash-lite"
  const imageModel = "gemini-3.1-flash-image"

  try {
    const getMediaType = (msg) => {
      if (!msg) return null

      const content = msg.msg || msg.message || msg
      const type = msg.mtype || msg.type

      if (
        type === "imageMessage" ||
        content.imageMessage ||
        content.viewOnceMessage?.message?.imageMessage ||
        content.viewOnceMessageV2?.message?.imageMessage
      ) return "image"

      if (
        type === "stickerMessage" ||
        content.stickerMessage ||
        content.viewOnceMessage?.message?.stickerMessage ||
        content.viewOnceMessageV2?.message?.stickerMessage
      ) return "sticker"

      return null
    }

    const downloadMedia = async (msg) => {
      let buffer

      if (typeof msg.download === "function") {
        buffer = await msg.download()
      }

      if (!buffer && typeof conn.downloadMediaMessage === "function") {
        buffer = await conn.downloadMediaMessage(msg)
      }

      if (!buffer) {
        throw new Error("Gagal mengunduh gambar.")
      }

      return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
    }

    const quoted = m.quoted
    const mediaMsg = getMediaType(m)
      ? m
      : getMediaType(quoted)
        ? quoted
        : null

    let prompt = text?.trim()

    if (!prompt && quoted?.text && !mediaMsg) {
      prompt = quoted.text
    }

    if (!prompt && !mediaMsg) {
      const defaults = [
        "Hai!",
        "Hai, apa kabar?",
        "Halo!",
        "Hai, apa yang sedang kamu lakukan?",
        "Hai, sekarang hari apa?"
      ]

      prompt = defaults[Math.floor(Math.random() * defaults.length)]
    }

    if (!prompt && mediaMsg) {
      prompt = "Jelaskan gambar ini secara detail."
    }

    const isGenerate = /\b(buat|bikin|generate|create|hasilkan|gambar|lukis|draw)\b/i.test(prompt) &&
      /\b(gambar|foto|ilustrasi|logo|wallpaper|poster|anime|karakter|pemandangan|lukisan|image|picture|artwork)\b/i.test(prompt)

    const isEdit = mediaMsg && /\b(edit|ubah|ganti|modifikasi|transform|tambahkan|hapus|perbaiki)\b/i.test(prompt)

    // IMAGE GENERATION / EDITING
    if (isGenerate || isEdit) {
      const input = []

      if (mediaMsg) {
        const buffer = await downloadMedia(mediaMsg)

        let mime =
          mediaMsg.mimetype ||
          mediaMsg.msg?.mimetype ||
          (getMediaType(mediaMsg) === "sticker"
            ? "image/webp"
            : "image/jpeg")

        input.push({
          type: "image",
          data: buffer.toString("base64"),
          mime_type: mime
        })
      }

      input.push({
        type: "text",
        text: `Generate an image based on this instruction. Return an actual generated image, not just a description.\n\n${prompt}`
      })

      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            model: imageModel,
            input,
            response_format: {
              type: "image",
              aspect_ratio: "1:1",
              image_size: "1K"
            }
          }),
          signal: AbortSignal.timeout(180000)
        }
      )

      const result = await response.json()

      if (!response.ok) {
        throw new Error(
          result.error?.message || `HTTP ${response.status}`
        )
      }

      let imageData = result.output_image?.data
      let imageMime = result.output_image?.mime_type || "image/png"
      let responseText = ""

      for (const step of result.steps || []) {
        if (step.type !== "model_output") continue

        for (const item of step.content || []) {
          if (item.type === "image" && item.data) {
            imageData = item.data
            imageMime = item.mime_type || imageMime
          }

          if (item.type === "text" && item.text) {
            responseText += item.text + "\n"
          }
        }
      }

      if (!imageData) {
        throw new Error(
          responseText.trim() ||
          "Gemini tidak menghasilkan gambar. Coba prompt lain."
        )
      }

      const imageBuffer = Buffer.from(imageData, "base64")

      await conn.sendMessage(m.chat, {
        image: imageBuffer,
        mimetype: imageMime,
        caption: responseText.trim() || "Gambar berhasil dibuat."
      }, {
        quoted: m
      })

      return
    }

    // TEXT / IMAGE ANALYSIS
    const parts = []

    if (mediaMsg) {
      const buffer = await downloadMedia(mediaMsg)

      let mime =
        mediaMsg.mimetype ||
        mediaMsg.msg?.mimetype ||
        (getMediaType(mediaMsg) === "sticker"
          ? "image/webp"
          : "image/jpeg")

      if (!mime.startsWith("image/")) {
        throw new Error("Format gambar tidak didukung.")
      }

      parts.push({
        inlineData: {
          mimeType: mime,
          data: buffer.toString("base64")
        }
      })
    }

    parts.push({ text: prompt })

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${chatModel}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts
          }],
          generationConfig: {
            maxOutputTokens: 2048
          }
        }),
        signal: AbortSignal.timeout(60000)
      }
    )

    const result = await response.json()

    if (!response.ok) {
      throw new Error(
        result.error?.message || `HTTP ${response.status}`
      )
    }

    const answer = result.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim()

    if (!answer) {
      throw new Error("Gemini tidak memberikan jawaban.")
    }

    await conn.sendMessage(m.chat, {
      text: answer
    }, {
      quoted: m
    })

  } catch (error) {
    console.error("[GEMINI ERROR]", error)
    m.reply(`Gemini Error: ${error.message}`)
  }
}

handler.help = ["gemini <pertanyaan>"]
handler.tags = ["ai"]
handler.command = ["gemini"]
handler.limit = true

export default handler