// Synthetic pages shaped like the real YouTube/TikTok HTML, plus a fake network.
import { FetchError } from '../src/net.js';

export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
export const CHANNEL_ID = 'UCabcdefghijklmnopqrstuv';

export function ytAboutHtml({
  channelId = CHANNEL_ID,
  title = 'Ma Chaîne',
  handle = 'MaChaine',
  subs = '12.3K subscribers',
  views = '1,234,567 views',
  videos = '89 videos',
  country = 'France',
  joined = 'Joined Mar 5, 2019',
  description = 'Desc avec {accolades} et "guillemets" \\ antislash',
} = {}) {
  const about = {
    description,
    country,
    subscriberCountText: subs,
    viewCountText: views,
    videoCountText: videos,
    joinedDateText: { content: joined },
    canonicalChannelUrl: `http://www.youtube.com/@${handle}`,
    channelId,
  };
  const data = {
    responseContext: { serviceTrackingParams: [] },
    metadata: {
      channelMetadataRenderer: {
        title,
        description,
        externalId: channelId,
        vanityChannelUrl: `http://www.youtube.com/@${handle}`,
        avatar: { thumbnails: [{ url: 'https://yt3.example/a=s88' }, { url: 'https://yt3.example/a=s900' }] },
      },
    },
    onResponseReceivedEndpoints: [
      {
        showEngagementPanelEndpoint: {
          engagementPanel: {
            engagementPanelSectionListRenderer: {
              content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [{ aboutChannelRenderer: { metadata: { aboutChannelViewModel: about } } }] } }] } },
            },
          },
        },
      },
    ],
  };
  return `<!doctype html><html><head><script>var cfg = {"x":"{"};</script></head><body><script nonce="n">var ytInitialData = ${JSON.stringify(
    data,
  )};</script><script>var after = {"b":"}"};</script></body></html>`;
}

export function ytHomeHtml({ channelId = CHANNEL_ID, subs = '528M subscribers', videos = '1K videos' } = {}) {
  const data = {
    header: {
      pageHeaderRenderer: {
        content: {
          pageHeaderViewModel: {
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [{ metadataParts: [{ text: { content: '@Big' } }] }, { metadataParts: [{ text: { content: subs } }, { text: { content: videos } }] }],
              },
            },
          },
        },
      },
    },
    metadata: { channelMetadataRenderer: { title: 'Big', externalId: channelId, vanityChannelUrl: 'http://www.youtube.com/@Big', avatar: { thumbnails: [] } } },
  };
  return `<html><script>window["ytInitialData"] = ${JSON.stringify(data)};</script></html>`;
}

export function ytRss(entries) {
  const items = entries
    .map(
      (e) => `<entry>
  <id>yt:video:${e.id}</id>
  <yt:videoId>${e.id}</yt:videoId>
  <title>${e.title}</title>
  <link rel="alternate" href="https://www.youtube.com/${e.short ? 'shorts/' : 'watch?v='}${e.id}"/>
  <published>${e.published}</published>
  <media:group>
   <media:title>${e.title}</media:title>
   <media:thumbnail url="https://i1.ytimg.com/vi/${e.id}/hqdefault.jpg" width="480" height="360"/>
   <media:community>
    <media:starRating count="${e.likes}" average="5.00" min="1" max="5"/>
    <media:statistics views="${e.views}"/>
   </media:community>
  </media:group>
 </entry>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><feed><title>Channel title</title>${items}</feed>`;
}

const universal = (scope) =>
  `<html><head></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: scope })}</script></body></html>`;

export function ttProfileHtml({ statusCode = 0, uniqueId = 'moncompte', id = '6800000000000000001', privateAccount = false, stats, statsV2 } = {}) {
  return universal({
    'webapp.app-context': {},
    'webapp.user-detail': {
      statusCode,
      statusMsg: '',
      userInfo:
        statusCode === 0
          ? {
              user: {
                id,
                uniqueId,
                nickname: 'Mon Compte',
                avatarLarger: 'https://p16.example/avatar.jpeg',
                verified: false,
                signature: 'bio',
                privateAccount,
                createTime: 1600000000,
              },
              stats: stats ?? { followerCount: 1200000, followingCount: 10, heart: 9800000, heartCount: 9800000, videoCount: 42 },
              statsV2: statsV2 === undefined ? { followerCount: '1234567', followingCount: '10', heartCount: '9876543', videoCount: '42' } : statsV2,
              itemList: [],
            }
          : {},
    },
  });
}

/** TikTok ids carry the creation time in their top 32 bits. */
export function ttId(epochSeconds, low = 1n) {
  return ((BigInt(epochSeconds) << 32n) | low).toString();
}

export function ttEmbedHtml(videos) {
  const state = {
    source: {
      data: {
        '/embed/@moncompte': {
          isReady: true,
          userInfo: { uniqueId: 'moncompte' },
          videoList: videos.map((v) => ({ id: v.id, desc: v.desc, coverUrl: `https://p16.example/${v.id}.image`, playCount: v.views, privateItem: false })),
        },
        strategy: { wrappers: [] },
      },
    },
  };
  return `<html><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify(state)}</script></html>`;
}

export function ttVideoHtml({ id, statusCode = 0, views = 1000, likes = 100, comments = 10, shares = 5, saves = '7', createTime }) {
  return universal({
    'webapp.video-detail': {
      statusCode,
      itemInfo:
        statusCode === 0
          ? {
              itemStruct: {
                id,
                desc: 'vidéo',
                createTime: String(createTime ?? Number(BigInt(id) >> 32n)),
                video: { duration: 30, cover: 'https://p16.example/cover.jpeg', zoomCover: { 240: 'https://p16.example/cover-240.jpeg', 960: 'https://p16.example/cover-960.jpeg' } },
                stats: { playCount: views, diggCount: likes, commentCount: comments, shareCount: shares, collectCount: saves },
                statsV2: { playCount: String(views), diggCount: String(likes), commentCount: String(comments), shareCount: String(shares), collectCount: String(saves) },
              },
            }
          : {},
    },
  });
}

/**
 * Fake network. routes: [[prefixString | RegExp, response | (url) => response]].
 * A response is a string/Buffer body, { body, url }, or an Error to throw. Unknown URL = 404.
 */
export function fakeNet(routes) {
  const calls = [];
  async function handle(url) {
    calls.push(url);
    for (const [pattern, resp] of routes) {
      const hit = typeof pattern === 'string' ? url.startsWith(pattern) : pattern.test(url);
      if (!hit) continue;
      const r = typeof resp === 'function' ? await resp(url) : resp;
      if (r instanceof Error) throw r;
      const isWrapped = r && typeof r === 'object' && !Buffer.isBuffer(r) && 'body' in r;
      return { body: isWrapped ? r.body : r, url: isWrapped && r.url ? r.url : url, status: 200, contentType: '' };
    }
    throw new FetchError('Page introuvable (404)', { status: 404, url });
  }
  return { calls, text: handle, buffer: handle };
}

export const silentLog = { error() {}, warn() {}, info() {}, log() {} };
