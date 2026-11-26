import { load } from 'cheerio';

const HEADERS = {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.5',
    'Content-Type': 'application/x-www-form-urlencoded',
    'X-FB-Friendly-Name': 'PolarisPostActionLoadPostQueryQuery',
    'X-CSRFToken': 'RVDUooU5MYsBbS1CNN3CzVAuEP8oHB52',
    'X-IG-App-ID': '1217981644879628',
    'X-FB-LSD': 'AVqbxe3J_YA',
    'X-ASBD-ID': '129477',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
};

const INSTAGRAM_REGEX =
    /^https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv|stories)\/[a-zA-Z0-9_.-]+\/?(?:\?.*)?$/i;

let handler = async (m, { text, usedPrefix, command, conn }) => {
    try {
        const input = m.quoted?.text || text || '';
        const match = input.match(/https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv|stories)\/[a-zA-Z0-9_.-]+\/?(?:\?[^\s]*)?/i);
        const url = match?.[0];

        if (!url || !INSTAGRAM_REGEX.test(url)) {
            return m.reply(
                `📌 *INSTAGRAM DOWNLOADER*\n\n` +
                `Masukkan URL postingan Instagram yang ingin diunduh.\n\n` +
                `*Contoh:*\n` +
                `> ${usedPrefix + command} https://www.instagram.com/p/xxxxxx\n\n` +
                `*Format yang didukung:*\n` +
                `• Postingan foto\n` +
                `• Video\n` +
                `• Reels\n` +
                `• Carousel / Album`
            );
        }

        await m.reply('⏳ *Memproses Instagram...*\nSedang mengambil media, mohon tunggu.');

        const result = await igDownloadFull(url);

        if (!result?.url?.length) {
            return m.reply('❌ Tidak ada media yang berhasil ditemukan.');
        }

        const urls = [...new Set(
            result.url.filter(item =>
                typeof item === 'string' &&
                /^https?:\/\//i.test(item)
            )
        )];

        if (!urls.length) {
            return m.reply('❌ URL media tidak valid.');
        }

        const medias = [];

        for (const mediaUrl of urls) {
            try {
                const file = await conn.getFile(mediaUrl);

                if (!file?.data || !file?.mime) continue;

                const type = file.mime.split('/')[0];

                if (!['image', 'video'].includes(type)) continue;

                medias.push({
                    [type]: file.data
                });
            } catch (error) {
                console.error('IGDL Media Error:', error.message);
            }
        }

        if (!medias.length) {
            return m.reply('❌ Gagal mengunduh seluruh media.');
        }

        if (medias.length > 1) {
            await conn.sendAlbumMessage(m.chat, medias, {
                quoted: m
            });
        } else {
            await conn.sendMessage(m.chat, medias[0], {
                quoted: m
            });
        }

    } catch (error) {
        console.error('Instagram Downloader Error:', error);

        await m.reply(
            `❌ *Terjadi Kesalahan!*\n\n` +
            `Detail: ${error.message || 'Unknown error'}`
        );
    }
};

handler.help = ['igdl'];
handler.tags = ['downloader'];
handler.command = /^(?:ig|insta|instagram)(?:dl|download|downloader)?$/i;
handler.limit = true;

export default handler;


// ========================================
// INSTAGRAM GRAPHQL
// ========================================

function getInstagramPostId(url) {
    return url.match(
        /instagram\.com\/(?:p|tv|stories|reel)\/([^/?#&]+)/
    )?.[1] || null;
}

function encodeGraphqlRequestData(shortcode) {
    const requestData = {
        av: '0',
        __d: 'www',
        __user: '0',
        __a: '1',
        __req: '3',
        __comet_req: '7',
        fb_api_caller_class: 'RelayModern',
        fb_api_req_friendly_name: 'PolarisPostActionLoadPostQueryQuery',
        variables: JSON.stringify({
            shortcode,
            fetch_comment_count: null,
            fetch_related_profile_media_count: null,
            parent_comment_count: null,
            child_comment_count: null,
            fetch_like_count: null,
            fetch_tagged_user_count: null,
            fetch_preview_comment_count: null,
            has_threaded_comments: false,
            hoisted_comment_id: null,
            hoisted_reply_id: null
        }),
        server_timestamps: 'true',
        doc_id: '10015901848480474'
    };

    return new URLSearchParams(requestData).toString();
}

async function getPostGraphqlData(postId) {
    const response = await fetch(
        'https://www.instagram.com/api/graphql',
        {
            method: 'POST',
            headers: HEADERS,
            body: encodeGraphqlRequestData(postId),
            signal: AbortSignal.timeout(20000)
        }
    );

    if (!response.ok) {
        throw new Error(`Instagram HTTP ${response.status}`);
    }

    return response.json();
}

function extractPostInfo(mediaData) {
    const nodes = mediaData.edge_sidecar_to_children?.edges
        ?.map(edge => edge.node) || [mediaData];

    const urls = nodes
        .map(node => node.video_url || node.display_url)
        .filter(Boolean);

    return {
        url: [...new Set(urls)],
        metadata: {
            caption: mediaData.edge_media_to_caption?.edges?.[0]?.node?.text || null,
            username: mediaData.owner?.username || null,
            like: mediaData.edge_media_preview_like?.count || 0,
            comment: mediaData.edge_media_to_comment?.count || 0
        }
    };
}

async function igGraphql(url) {
    const postId = getInstagramPostId(url);

    if (!postId) {
        throw new Error('Invalid Instagram URL');
    }

    const data = await getPostGraphqlData(postId);
    const mediaData = data.data?.xdt_shortcode_media;

    if (!mediaData) {
        throw new Error('Instagram media not found');
    }

    return extractPostInfo(mediaData);
}


// ========================================
// SNAPSave FALLBACK
// ========================================

function decodeData(data) {
    let [part1, part2, part3, part4, part5] = data;

    if (!part1 || !part3 || !part5) {
        throw new Error('Invalid SnapSave response');
    }

    function decodeSegment(segment, base, length) {
        const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+/';
        const baseSet = chars.slice(0, base);
        const decodeSet = chars.slice(0, length);

        let value = segment.split('').reverse().reduce(
            (acc, char, index) => {
                const position = baseSet.indexOf(char);
                return position === -1
                    ? acc
                    : acc + position * Math.pow(base, index);
            },
            0
        );

        let result = '';

        while (value > 0) {
            result = decodeSet[value % length] + result;
            value = Math.floor(value / length);
        }

        return result || '0';
    }

    let output = '';

    for (let i = 0; i < part1.length; i++) {
        let segment = '';

        while (i < part1.length && part1[i] !== part3[part5]) {
            segment += part1[i++];
        }

        for (let j = 0; j < part3.length; j++) {
            segment = segment.replace(
                new RegExp(part3[j], 'g'),
                String(j)
            );
        }

        output += String.fromCharCode(
            Number(decodeSegment(segment, part5, 10)) - part4
        );
    }

    return output;
}

async function igSnapsave(url) {
    const response = await fetch(
        'https://snapsave.app/action.php?lang=id',
        {
            method: 'POST',
            headers: {
                accept: 'text/html,application/xhtml+xml,*/*',
                'content-type': 'application/x-www-form-urlencoded',
                origin: 'https://snapsave.app',
                referer: 'https://snapsave.app/id',
                'user-agent': 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36'
            },
            body: new URLSearchParams({ url }).toString(),
            signal: AbortSignal.timeout(20000)
        }
    );

    if (!response.ok) {
        throw new Error(`SnapSave HTTP ${response.status}`);
    }

    const rawData = await response.text();

    const encoded = rawData.match(
        /decodeURIComponent\(escape\(r\)\)\}[\s\S]*?\}\(([\s\S]*?)\)\)/
    )?.[1];

    if (!encoded) {
        throw new Error('SnapSave decode data not found');
    }

    const params = encoded
        .split(',')
        .map(item => item.replace(/["']/g, '').trim());

    const decoded = decodeData(params);

    const html = decoded.match(
        /getElementById\("download-section"\)\.innerHTML = "([\s\S]*?)";/
    )?.[1];

    if (!html) {
        throw new Error('SnapSave media HTML not found');
    }

    const $ = load(html);
    const urls = [];

    $('div.download-items__btn a[href]').each((_, element) => {
        const link = $(element).attr('href');

        if (link && /^https?:\/\//i.test(link)) {
            urls.push(link);
        }
    });

    if (!urls.length) {
        throw new Error('No SnapSave media found');
    }

    return {
        url: [...new Set(urls)],
        metadata: { source: 'snapsave' }
    };
}


// ========================================
// SAVEREELS FALLBACK
// ========================================

async function igDownload(url) {
    const response = await fetch(
        'https://savereels.io/api/ajaxSearch',
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K)'
            },
            body: new URLSearchParams({
                q: url,
                v: 'v2'
            }).toString(),
            signal: AbortSignal.timeout(20000)
        }
    );

    if (!response.ok) {
        throw new Error(`SaveReels HTTP ${response.status}`);
    }

    const data = await response.json();

    if (data.status !== 'ok' || !data.data) {
        throw new Error('SaveReels failed to fetch media');
    }

    const links = [
        ...data.data.matchAll(
            /href="(https:\/\/dl\.snapcdn\.app\/get\?token=[^"]+)"/g
        )
    ].map(match => match[1]);

    if (!links.length) {
        throw new Error('No SaveReels media found');
    }

    return {
        url: [...new Set(links)],
        metadata: { source: 'savereels' }
    };
}


// ========================================
// MULTI-METHOD DOWNLOADER
// ========================================

async function igDownloadFull(url) {
    const methods = [
        ['Instagram GraphQL', igGraphql],
        ['SnapSave', igSnapsave],
        ['SaveReels', igDownload]
    ];

    const errors = [];

    for (const [name, method] of methods) {
        try {
            const result = await method(url);

            if (result?.url?.length) {
                console.log(`[IGDL] Success: ${name}`);
                return result;
            }

            errors.push(`${name}: Empty result`);

        } catch (error) {
            console.error(`[IGDL] ${name}:`, error.message);
            errors.push(`${name}: ${error.message}`);
        }
    }

    throw new Error(
        'Semua metode gagal:\n' + errors.join('\n')
    );
}