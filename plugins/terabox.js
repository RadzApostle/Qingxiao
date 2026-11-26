import axios from 'axios';
import path from 'node:path';

const CONFIG = {
  baseURL: 'https://www.terabox.com',
  timeout: 30000,
  downloadTimeout: 120000,
  maxFileSize: 80 * 1024 * 1024,
  maxFiles: 10,
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
};

function createClient() {
  return axios.create({
    timeout: CONFIG.timeout,
    maxRedirects: 5,
    headers: {
      'User-Agent': CONFIG.userAgent,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: CONFIG.baseURL + '/'
    }
  });
}

function extractShareCode(input) {
  if (typeof input !== 'string') {
    throw new Error('Invalid TeraBox URL.');
  }

  let parsed;

  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Invalid share URL.');
  }

  if (!/(^|\.)terabox\.(com|app|fun)$/i.test(parsed.hostname) &&
      !/(^|\.)1024terabox\.com$/i.test(parsed.hostname) &&
      !/(^|\.)freeterabox\.com$/i.test(parsed.hostname) &&
      !/(^|\.)1024tera\.com$/i.test(parsed.hostname)) {
    throw new Error('Unsupported TeraBox domain.');
  }

  const match = parsed.pathname.match(/\/s\/([^/?#]+)/i);

  const code =
    match?.[1] ||
    parsed.searchParams.get('surl') ||
    parsed.searchParams.get('shorturl');

  if (!code) {
    throw new Error('Share code not found.');
  }

  return decodeURIComponent(code).replace(/^1(?=[A-Za-z0-9_-])/, '');
}

function extractJsToken(html) {
  const patterns = [
    /(?:window\.)?jsToken\s*[:=]\s*["']([a-fA-F0-9]{32,})["']/,
    /["']jsToken["']\s*:\s*["']([a-fA-F0-9]{32,})["']/,
    /jsToken\s*=\s*["']([a-fA-F0-9]{32,})["']/
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }

  throw new Error(
    'Unable to extract jsToken. TeraBox may have changed its page.'
  );
}

function extractCookies(headers) {
  const cookies = headers['set-cookie'] || [];

  return cookies
    .map(cookie => cookie.split(';')[0])
    .filter(Boolean)
    .join('; ');
}

function formatSize(bytes) {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size < 0) {
    return 'Unknown';
  }

  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(2)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(2)} MB`;

  return `${(size / 1024 ** 3).toFixed(2)} GB`;
}

function getMime(filename) {
  const ext = path.extname(filename).toLowerCase();

  const types = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.rar': 'application/vnd.rar',
    '.7z': 'application/x-7z-compressed',
    '.apk': 'application/vnd.android.package-archive',
    '.txt': 'text/plain',
    '.json': 'application/json'
  };

  return types[ext] || 'application/octet-stream';
}

function safeFilename(name) {
  return String(name || 'terabox-file')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .slice(0, 180);
}

// STEP 1: GET SHARE PAGE AND TOKEN
async function getSharePage(client, code) {
  const { data, headers } = await client.get(
    `${CONFIG.baseURL}/wap/share/filelist`,
    {
      params: {
        surl: code
      },
      headers: {
        Referer: `${CONFIG.baseURL}/`
      }
    }
  );

  if (typeof data !== 'string') {
    throw new Error('Invalid TeraBox share page.');
  }

  const jsToken = extractJsToken(data);
  const cookies = extractCookies(headers);

  const logMatch = data.match(
    /dp-logid["']?\s*[:=]\s*["']?(\d+)/
  );

  return {
    jsToken,
    cookies,
    dpLogId: logMatch?.[1] || '0'
  };
}

// STEP 2: GET SHARE METADATA
async function getShareInfo(client, code, session) {
  const { data } = await client.get(
    `${CONFIG.baseURL}/api/shorturlinfo`,
    {
      params: {
        shorturl: code,
        jsToken: session.jsToken
      },
      headers: {
        Cookie: session.cookies,
        Referer: `${CONFIG.baseURL}/wap/share/filelist?surl=${code}`
      }
    }
  );

  if (!data || Number(data.errno) !== 0) {
    throw new Error(
      data?.show_msg ||
      `TeraBox metadata failed. Errno: ${data?.errno ?? 'unknown'}`
    );
  }

  if (!Array.isArray(data.list) || !data.list.length) {
    throw new Error('No files found in this shared folder.');
  }

  return {
    shareid: data.shareid,
    uk: data.uk,
    sign: data.sign,
    timestamp: data.timestamp,
    files: data.list,
    title: data.share_username || 'TeraBox Shared Files'
  };
}

// STEP 3: REQUEST DIRECT DOWNLOAD LINK
async function getDownloadUrl(client, metadata, file, session, code) {
  const params = {
    app_id: '250528',
    web: '1',
    channel: 'dubox',
    clienttype: '0',
    jsToken: session.jsToken,
    'dp-logid': session.dpLogId,
    shareid: metadata.shareid,
    sign: metadata.sign,
    timestamp: metadata.timestamp
  };

  const body = new URLSearchParams({
    product: 'share',
    nozip: '0',
    fid_list: JSON.stringify([String(file.fs_id)]),
    uk: String(metadata.uk),
    primaryid: String(metadata.shareid)
  });

  const response = await client.post(
    `${CONFIG.baseURL}/share/download`,
    body.toString(),
    {
      params,
      maxRedirects: 0,
      validateStatus: status => status >= 200 && status < 400,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: session.cookies,
        Referer: `${CONFIG.baseURL}/wap/share/filelist?surl=${code}`
      }
    }
  );

  if (Number(response.data?.errno) !== 0) {
    throw new Error(
      response.data?.show_msg ||
      `Download API error: ${response.data?.errno}`
    );
  }

  const dlink = response.data?.dlink;

  if (!dlink || typeof dlink !== 'string') {
    throw new Error('TeraBox did not return a download link.');
  }

  // STEP 4: FOLLOW CDN REDIRECT
  const redirect = await client.get(dlink, {
    maxRedirects: 0,
    validateStatus: status => status >= 200 && status < 400,
    responseType: 'text',
    headers: {
      Cookie: session.cookies,
      Referer: `${CONFIG.baseURL}/`
    }
  });

  const directUrl =
    redirect.headers.location ||
    (redirect.status >= 200 && redirect.status < 300
      ? redirect.request?.res?.responseUrl
      : '');

  if (!directUrl || !/^https?:\/\//i.test(directUrl)) {
    throw new Error('Unable to obtain CDN download URL.');
  }

  return directUrl;
}

// MAIN SCRAPER
async function scrape(url) {
  const client = createClient();

  try {
    const code = extractShareCode(url);

    const session = await getSharePage(client, code);

    const metadata = await getShareInfo(
      client,
      code,
      session
    );

    const files = [];

    for (const item of metadata.files) {
      if (Number(item.isdir) === 1) continue;

      const filename = safeFilename(item.server_filename);

      let downloadUrl = null;
      let error = null;

      try {
        downloadUrl = await getDownloadUrl(
          client,
          metadata,
          item,
          session,
          code
        );
      } catch (err) {
        error = err.message;
      }

      files.push({
        filename,
        size: formatSize(item.size),
        sizeBytes: Number(item.size) || 0,
        mime: getMime(filename),
        thumbnail:
          item.thumbs?.url3 ||
          item.thumbs?.url2 ||
          item.thumbs?.url1 ||
          '',
        downloadUrl,
        error
      });
    }

    return {
      status: true,
      result: {
        title: metadata.title,
        totalFiles: files.length,
        files
      }
    };
  } catch (error) {
    return {
      status: false,
      message: error.message
    };
  }
}

// DOWNLOAD WITH MEMORY LIMIT
async function downloadFile(url) {
  const response = await axios.get(url, {
    responseType: 'stream',
    timeout: CONFIG.downloadTimeout,
    maxRedirects: 5,
    headers: {
      'User-Agent': CONFIG.userAgent,
      Referer: `${CONFIG.baseURL}/`
    }
  });

  const length = Number(response.headers['content-length']);

  if (Number.isFinite(length) && length > CONFIG.maxFileSize) {
    response.data.destroy();
    throw new Error('File exceeds 80 MB limit.');
  }

  const chunks = [];
  let total = 0;

  try {
    for await (const chunk of response.data) {
      total += chunk.length;

      if (total > CONFIG.maxFileSize) {
        response.data.destroy();
        throw new Error('File exceeds 80 MB limit.');
      }

      chunks.push(chunk);
    }
  } catch (error) {
    response.data.destroy();
    throw error;
  }

  if (!total) {
    throw new Error('Empty download.');
  }

  return Buffer.concat(chunks);
}

// WHATSAPP DELIVERY
async function sendFile(conn, m, file, buffer) {
  const caption = [
    '*PAKCIK TERABOX SCRAPER*',
    '',
    `Filename: ${file.filename}`,
    `Size: ${file.size}`,
    `Type: ${file.mime}`,
    'Status: Successfully delivered.'
  ].join('\n');

  let payload;

  if (file.mime.startsWith('image/')) {
    payload = {
      image: buffer,
      caption
    };
  } else if (file.mime.startsWith('video/')) {
    payload = {
      video: buffer,
      mimetype: file.mime,
      caption
    };
  } else if (file.mime.startsWith('audio/')) {
    payload = {
      audio: buffer,
      mimetype: file.mime,
      ptt: false
    };
  } else {
    payload = {
      document: buffer,
      fileName: file.filename,
      mimetype: file.mime,
      caption
    };
  }

  await conn.sendMessage(m.chat, payload, {
    quoted: m
  });
}

let handler = async (m, { conn, text }) => {
  const input = (
    text ||
    m.quoted?.text ||
    m.quoted?.caption ||
    ''
  ).trim();

  if (!input) {
    return m.reply([
      '*PAKCIK TERABOX NATIVE SCRAPER*',
      '',
      'Please provide a public TeraBox share link.',
      '',
      'Example:',
      '.terabox https://www.terabox.com/s/xxxxx'
    ].join('\n'));
  }

  await m.reply([
    '*NATIVE TERABOX SCRAPER*',
    '',
    'Connecting to TeraBox...',
    'Extracting share metadata.'
  ].join('\n'));

  const result = await scrape(input);

  if (!result.status) {
    return m.reply([
      '*SCRAPER FAILED*',
      '',
      result.message,
      '',
      'The share may be expired, password-protected, or TeraBox may have changed its API.'
    ].join('\n'));
  }

  const files = result.result.files.slice(0, CONFIG.maxFiles);

  await m.reply([
    '*TERABOX SHARE RESOLVED*',
    '',
    `Title: ${result.result.title}`,
    `Total files: ${result.result.totalFiles}`,
    `Processing: ${files.length}`,
    '',
    'Preparing WhatsApp delivery...'
  ].join('\n'));

  let success = 0;
  let failed = 0;

  for (const [index, file] of files.entries()) {
    if (!file.downloadUrl) {
      failed++;

      await m.reply([
        '*DOWNLOAD URL UNAVAILABLE*',
        '',
        `File: ${file.filename}`,
        `Reason: ${file.error || 'Unable to resolve.'}`
      ].join('\n'));

      continue;
    }

    await m.reply(
      `Downloading ${index + 1}/${files.length}: ${file.filename}`
    );

    let buffer;

    try {
      buffer = await downloadFile(file.downloadUrl);

      await sendFile(conn, m, file, buffer);

      success++;
    } catch (error) {
      failed++;

      await m.reply([
        '*FILE DELIVERY FAILED*',
        '',
        `Filename: ${file.filename}`,
        `Reason: ${error.message}`,
        '',
        'Direct URL:',
        file.downloadUrl
      ].join('\n'));
    } finally {
      buffer = null;
    }
  }

  await m.reply([
    '*TERABOX PROCESS COMPLETED*',
    '',
    `Successfully sent: ${success}`,
    `Failed: ${failed}`,
    `Skipped: ${Math.max(0, result.result.totalFiles - files.length)}`,
    '',
    'Powered by Pakcik Native Scraper.'
  ].join('\n'));
};

handler.help = ['terabox <url>'];
handler.tags = ['downloader'];
handler.command = /^(terabox|tbox)$/i;

export default handler;