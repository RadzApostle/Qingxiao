const PHOTOROOM_API_KEYS = [
  'sk_pr_radz_444af1855b9349743122cdf1972cb81478a81ec3',
  'sandbox_sk_pr_radz_444af1855b9349743122cdf1972cb81478a81ec3'
]

let currentKeyIndex = 0

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text) {
    throw `Please provide an editing prompt.\n\nExample: ${usedPrefix + command} Make this image HD 4K and smooth.`
  }

  let q = m.quoted || m
  let mime = q.mimetype || q.msg?.mimetype || ''

  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(mime)) {
    throw 'Please reply to an image.'
  }

  let media = await q.download()
  if (!media?.length) throw 'Unable to download image.'

  let form = new FormData()
  form.append('imageFile', new Blob([media], { type: mime }), 'image')
  form.append('removeBackground', 'false')
  form.append('referenceBox', 'originalImage')
  form.append('editWithAI.mode', 'ai.auto')
  form.append('editWithAI.prompt', text)

  let response

  for (let i = 0; i < PHOTOROOM_API_KEYS.length; i++) {
    let index = (currentKeyIndex + i) % PHOTOROOM_API_KEYS.length

    response = await fetch('https://image-api.photoroom.com/v2/edit', {
      method: 'POST',
      headers: {
        'x-api-key': PHOTOROOM_API_KEYS[index]
      },
      body: form
    })

    if (response.ok) {
      currentKeyIndex = index
      break
    }

    if (![401, 403, 429].includes(response.status)) {
      throw new Error(`PhotoRoom API Error: ${response.status}`)
    }
  }

  if (!response?.ok) {
    throw new Error('All PhotoRoom API keys failed.')
  }

  let result = Buffer.from(await response.arrayBuffer())

  await conn.sendMessage(m.chat, {
    image: result,
    caption: 'Image editing completed successfully.'
  }, { quoted: m })
}

handler.help = ['editimg <prompt>']
handler.tags = ['ai']
handler.command = /^(editimg|photoroom)$/i
handler.limit = true

export default handler