import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseCount } from '../src/numbers.js';
import { extractJsonAfter, findKey, decodeEntities, sliceBalancedJson, toInt } from '../src/util.js';
import { parseYouTubeInput, aboutUrl, parseChannelPage, parseYouTubeRss, fetchYouTube } from '../src/youtube.js';
import {
  parseTikTokInput,
  parseTikTokProfile,
  parseTikTokEmbedProfile,
  parseTikTokVideo,
  tiktokIdToDate,
  fetchTikTok,
  resolveTikTokRef,
} from '../src/tiktok.js';
import { FetchError, createNet } from '../src/net.js';
import { ytAboutHtml, ytHomeHtml, ytRss, ttProfileHtml, ttEmbedHtml, ttVideoHtml, ttId, fakeNet, CHANNEL_ID } from './helpers.js';

describe('parseCount', () => {
  const cases = [
    ['528M subscribers', 528e6, true],
    ['12.3K subscribers', 12300, true],
    ['1.5B views', 1.5e9, true],
    ['1,016 videos', 1016, false],
    ['147,915,943,690 views', 147915943690, false],
    ['1 video', 1, false],
    ['999 subscribers', 999, false],
    ['No videos', 0, false],
    ['3 Billion', 3, false],
    ['1 234 vues', 1234, false],
  ];
  for (const [input, value, approx] of cases) {
    test(input, () => assert.deepEqual(parseCount(input), { value, approx }));
  }
  test('empty / garbage', () => {
    assert.equal(parseCount(''), null);
    assert.equal(parseCount(null), null);
    assert.equal(parseCount('subscribers'), null);
    assert.deepEqual(parseCount(42), { value: 42, approx: false });
  });
});

describe('util', () => {
  test('balanced JSON ignores braces inside strings', () => {
    const txt = 'x = {"a":"}{","b":{"c":"\\"}"}} trailing }';
    assert.deepEqual(JSON.parse(sliceBalancedJson(txt, 4)), { a: '}{', b: { c: '"}' } });
  });
  test('extractJsonAfter tries markers in order and skips broken JSON', () => {
    assert.deepEqual(extractJsonAfter('var a = {"k":1};', ['nope', 'var a = ']), { k: 1 });
    assert.equal(extractJsonAfter('var a = {"k":', ['var a = ']), null);
  });
  test('findKey finds deep keys and handles arrays', () => {
    assert.equal(findKey({ a: [{ b: { target: 7 } }] }, 'target'), 7);
    assert.equal(findKey({ a: 1 }, 'missing'), undefined);
  });
  test('decodeEntities', () => {
    assert.equal(decodeEntities('Tom &amp; Jerry &#39;x&#39; &#x1F600; &quot;q&quot; &unknown;'), 'Tom & Jerry \'x\' 😀 "q" &unknown;');
  });
  test('toInt', () => {
    assert.equal(toInt('1234567'), 1234567);
    assert.equal(toInt(''), null);
    assert.equal(toInt(undefined), null);
    assert.equal(toInt('abc'), null);
  });
});

describe('YouTube input', () => {
  const ok = [
    ['@MrBeast', { kind: 'handle', value: 'MrBeast' }],
    ['MrBeast', { kind: 'handle', value: 'MrBeast' }],
    ['https://www.youtube.com/@MrBeast', { kind: 'handle', value: 'MrBeast' }],
    ['youtube.com/@MrBeast/videos', { kind: 'handle', value: 'MrBeast' }],
    ['https://m.youtube.com/@squeezie?si=abc', { kind: 'handle', value: 'squeezie' }],
    ['https://www.youtube.com/@%C3%A9t%C3%A9', { kind: 'handle', value: 'été' }],
    [CHANNEL_ID, { kind: 'channel', value: CHANNEL_ID }],
    [`https://www.youtube.com/channel/${CHANNEL_ID}`, { kind: 'channel', value: CHANNEL_ID }],
    ['https://www.youtube.com/c/Cyprien', { kind: 'custom', value: 'Cyprien' }],
    ['https://www.youtube.com/user/norman', { kind: 'user', value: 'norman' }],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', { kind: 'video', value: 'dQw4w9WgXcQ' }],
    ['https://youtu.be/dQw4w9WgXcQ?t=3', { kind: 'video', value: 'dQw4w9WgXcQ' }],
    ['https://www.youtube.com/shorts/abc123', { kind: 'video', value: 'abc123' }],
    ['https://www.youtube.com/legacyname', { kind: 'custom', value: 'legacyname' }],
  ];
  for (const [input, expected] of ok) test(input, () => assert.deepEqual(parseYouTubeInput(input), expected));
  for (const bad of ['', '   ', 'https://www.tiktok.com/@x', 'https://www.youtube.com/feed/trending', 'two words']) {
    test(`rejects ${JSON.stringify(bad)}`, () => assert.throws(() => parseYouTubeInput(bad), { name: 'UserError' }));
  }
  test('aboutUrl encodes and forces English', () => {
    assert.equal(aboutUrl({ kind: 'handle', value: 'été' }), 'https://www.youtube.com/@%C3%A9t%C3%A9/about?hl=en&gl=US');
    assert.equal(aboutUrl({ kind: 'channel', value: CHANNEL_ID }), `https://www.youtube.com/channel/${CHANNEL_ID}/about?hl=en&gl=US`);
  });
});

describe('YouTube pages', () => {
  test('about page gives exact views/videos and approx subscribers', () => {
    const ch = parseChannelPage(ytAboutHtml());
    assert.equal(ch.channelId, CHANNEL_ID);
    assert.equal(ch.name, 'Ma Chaîne');
    assert.equal(ch.handle, '@MaChaine');
    assert.equal(ch.avatarUrl, 'https://yt3.example/a=s900');
    assert.deepEqual(ch.subscribers, { value: 12300, approx: true });
    assert.deepEqual(ch.views, { value: 1234567, approx: false });
    assert.deepEqual(ch.videos, { value: 89, approx: false });
    assert.equal(ch.country, 'France');
    assert.equal(ch.joined, '2019-03-05');
    assert.match(ch.description, /\{accolades\}/);
  });
  test('falls back to header counts when the about panel is missing', () => {
    const ch = parseChannelPage(ytHomeHtml());
    assert.deepEqual(ch.subscribers, { value: 528e6, approx: true });
    assert.deepEqual(ch.videos, { value: 1000, approx: true });
    assert.equal(ch.views, null);
  });
  test('channel hiding its subscriber count', () => {
    const html = ytAboutHtml({ subs: undefined }).replace(/"subscriberCountText":"[^"]*",?/, '');
    const ch = parseChannelPage(html);
    assert.equal(ch.subscribers, null);
  });
  test('consent page and garbage give clear errors', () => {
    assert.throws(() => parseChannelPage('<html><form action="https://consent.youtube.com/save"></form></html>'), /consentement/);
    assert.throws(() => parseChannelPage('<html>rien</html>'), { name: 'ScrapeError' });
    assert.throws(() => parseChannelPage('<script>var ytInitialData = {"a":1};</script>'), /introuvable/);
  });
  test('RSS feed', () => {
    const xml = ytRss([
      { id: 'vid1', title: 'Tom &amp; Jerry &#39;live&#39;', published: '2026-11-20T10:00:00+00:00', views: 1500, likes: 90, short: false },
      { id: 'vid2', title: 'Short', published: '2026-11-21T10:00:00+00:00', views: 300, likes: 0, short: true },
    ]);
    const vids = parseYouTubeRss(xml);
    assert.equal(vids.length, 2);
    assert.deepEqual(vids[0], {
      id: 'vid1',
      title: "Tom & Jerry 'live'",
      url: 'https://www.youtube.com/watch?v=vid1',
      isShort: false,
      published: '2026-11-20T10:00:00+00:00',
      thumbUrl: 'https://i.ytimg.com/vi/vid1/mqdefault.jpg',
      stats: { views: 1500, likes: 90, comments: null, shares: null, saves: null },
    });
    assert.equal(vids[1].isShort, true);
    assert.equal(vids[1].stats.likes, 0);
    assert.deepEqual(parseYouTubeRss('<feed></feed>'), []);
  });
  test('fetchYouTube end to end with fake network', async () => {
    const net = fakeNet([
      ['https://www.youtube.com/@MaChaine/about', ytAboutHtml()],
      ['https://www.youtube.com/feeds/videos.xml', ytRss([{ id: 'v1', title: 'A', published: '2026-11-20T10:00:00+00:00', views: 10, likes: 1 }])],
    ]);
    const r = await fetchYouTube('https://youtube.com/@MaChaine', net);
    assert.equal(r.key, CHANNEL_ID);
    assert.deepEqual(r.ref, { kind: 'channel', value: CHANNEL_ID });
    assert.equal(r.url, 'https://www.youtube.com/@MaChaine');
    assert.deepEqual(r.stats, { followers: 12300, followersApprox: true, views: 1234567, likes: null, videos: 89, following: null });
    assert.equal(r.videos.length, 1);
    assert.equal(r.warning, null);
  });
  test('fetchYouTube: unknown channel = 404 user error, no feed = no videos', async () => {
    await assert.rejects(fetchYouTube('@nobody', fakeNet([])), { name: 'UserError', status: 404 });
    const net = fakeNet([['https://www.youtube.com/@MaChaine/about', ytAboutHtml()]]);
    const r = await fetchYouTube('@MaChaine', net);
    assert.deepEqual(r.videos, []);
    assert.equal(r.warning, null);
  });
  test('fetchYouTube: feed error other than 404 becomes a warning, not a failure', async () => {
    const net = fakeNet([
      ['https://www.youtube.com/@MaChaine/about', ytAboutHtml()],
      ['https://www.youtube.com/feeds/', new FetchError('HTTP 500', { status: 500 })],
    ]);
    const r = await fetchYouTube('@MaChaine', net);
    assert.match(r.warning, /Vidéos récentes indisponibles/);
  });
  test('fetchYouTube from a video link resolves the channel', async () => {
    const watch = `<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"abc","channelId":"${CHANNEL_ID}"}};</script>`;
    const net = fakeNet([
      ['https://www.youtube.com/watch?v=abc', watch],
      [`https://www.youtube.com/channel/${CHANNEL_ID}/about`, ytAboutHtml()],
    ]);
    const r = await fetchYouTube('https://youtu.be/abc', net);
    assert.equal(r.key, CHANNEL_ID);
  });
});

describe('TikTok input', () => {
  const ok = [
    ['@khaby.lame', { kind: 'user', value: 'khaby.lame' }],
    ['khaby.lame', { kind: 'user', value: 'khaby.lame' }],
    ['https://www.tiktok.com/@khaby.lame', { kind: 'user', value: 'khaby.lame' }],
    ['tiktok.com/@user_1?lang=fr', { kind: 'user', value: 'user_1' }],
    ['https://www.tiktok.com/@user_1/video/7710348513128828191', { kind: 'user', value: 'user_1' }],
    ['https://vm.tiktok.com/ZMabc123/', { kind: 'short', value: 'https://vm.tiktok.com/ZMabc123/' }],
    ['https://www.tiktok.com/t/ZTabc/', { kind: 'short', value: 'https://www.tiktok.com/t/ZTabc/' }],
  ];
  for (const [input, expected] of ok) test(input, () => assert.deepEqual(parseTikTokInput(input), expected));
  for (const bad of ['', 'nom avec espace', 'https://youtube.com/@x', 'https://www.tiktok.com/foryou', 'a'.repeat(30)]) {
    test(`rejects ${JSON.stringify(bad)}`, () => assert.throws(() => parseTikTokInput(bad), { name: 'UserError' }));
  }
  test('short link resolved through redirect', async () => {
    const net = fakeNet([['https://vm.tiktok.com/', { body: '<html></html>', url: 'https://www.tiktok.com/@real.user/video/1?x=1' }]]);
    assert.deepEqual(await resolveTikTokRef({ kind: 'short', value: 'https://vm.tiktok.com/ZM1/' }, net), { kind: 'user', value: 'real.user' });
    const bad = fakeNet([['https://vm.tiktok.com/', { body: '', url: 'https://www.tiktok.com/foryou' }]]);
    await assert.rejects(resolveTikTokRef({ kind: 'short', value: 'https://vm.tiktok.com/ZM1/' }, bad), { name: 'UserError' });
  });
});

describe('TikTok pages', () => {
  test('profile: exact statsV2 preferred over rounded stats', () => {
    const p = parseTikTokProfile(ttProfileHtml());
    assert.equal(p.uniqueId, 'moncompte');
    assert.equal(p.nickname, 'Mon Compte');
    assert.deepEqual(p.stats, { followers: 1234567, following: 10, likes: 9876543, videos: 42 });
    assert.equal(p.createdAt, '2020-09-13');
  });
  test('profile without statsV2 uses stats', () => {
    const p = parseTikTokProfile(ttProfileHtml({ statsV2: null }));
    assert.deepEqual(p.stats, { followers: 1200000, following: 10, likes: 9800000, videos: 42 });
  });
  test('profile status codes and blocks', () => {
    assert.throws(() => parseTikTokProfile(ttProfileHtml({ statusCode: 10202 })), { name: 'UserError', status: 404 });
    assert.throws(() => parseTikTokProfile(ttProfileHtml({ statusCode: 10222 })), /privé/);
    assert.throws(() => parseTikTokProfile(ttProfileHtml({ statusCode: 99999 })), { name: 'ScrapeError' });
    assert.throws(() => parseTikTokProfile('<html>captcha</html>'), /captcha/);
  });
  test('embed profile video list', () => {
    const id = ttId(1795205417);
    const list = parseTikTokEmbedProfile(ttEmbedHtml([{ id, desc: 'hello', views: 368200 }]));
    assert.deepEqual(list, [{ id, desc: 'hello', coverUrl: `https://p16.example/${id}.image`, views: 368200 }]);
    assert.deepEqual(parseTikTokEmbedProfile('<html></html>'), []);
  });
  test('video page stats', () => {
    const id = ttId(1795205417);
    const v = parseTikTokVideo(ttVideoHtml({ id, views: 368200, likes: 5731, comments: 2541, shares: 535, saves: '493' }));
    assert.deepEqual(v.stats, { views: 368200, likes: 5731, comments: 2541, shares: 535, saves: 493 });
    assert.equal(v.createdAt, '2026-11-20T20:10:17.000Z');
    assert.equal(v.duration, 30);
    assert.throws(() => parseTikTokVideo(ttVideoHtml({ id, statusCode: 10204 })), /supprimé/);
  });
  test('video id encodes creation date', () => {
    assert.equal(tiktokIdToDate('7710348513128828191'), '2026-11-20T20:10:07.000Z');
    assert.equal(tiktokIdToDate('123'), null);
    assert.equal(tiktokIdToDate('not-a-number'), null);
  });
});

describe('fetchTikTok', () => {
  const ids = [ttId(1795205417, 1n), ttId(1795105417, 2n), ttId(1795005417, 3n)];
  const routes = (videoResp) => [
    ['https://www.tiktok.com/@moncompte?lang=en', ttProfileHtml()],
    ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml(ids.map((id, i) => ({ id, desc: i === 1 ? '' : `v${i}`, views: 100 * (i + 1) })))],
    [/\/video\//, videoResp],
  ];

  test('detailed mode merges per-video stats', async () => {
    const net = fakeNet(routes((url) => ttVideoHtml({ id: url.split('/').pop(), views: 5000, likes: 400 })));
    const r = await fetchTikTok('@moncompte', net, { delayMs: 0 });
    assert.equal(r.key, '6800000000000000001');
    assert.equal(r.handle, '@moncompte');
    assert.deepEqual(r.stats, { followers: 1234567, followersApprox: false, views: null, likes: 9876543, videos: 42, following: 10 });
    assert.equal(r.videos.length, 3);
    assert.equal(r.videos[0].stats.likes, 400);
    assert.equal(r.videos[1].title, '(sans description)');
    assert.equal(r.warning, null);
  });

  test('fast mode only reads the embed list (no video pages)', async () => {
    const net = fakeNet(routes(() => new Error('should not be called')));
    const r = await fetchTikTok('moncompte', net, { detailed: false, delayMs: 0 });
    assert.equal(r.videos[2].stats.views, 300);
    assert.equal(r.videos[2].stats.likes, null);
    assert.ok(!net.calls.some((u) => u.includes('/video/')));
  });

  test('blocked video pages keep embed views, stop after 3 failures and warn', async () => {
    const net = fakeNet(routes('<html>captcha</html>'));
    const r = await fetchTikTok('moncompte', net, { delayMs: 0 });
    assert.equal(r.videos[0].stats.views, 100);
    assert.match(r.warning, /3 vidéo\(s\) sans détail/);
  });

  test('embed failure is a warning; private account skips videos', async () => {
    const net = fakeNet([
      ['https://www.tiktok.com/@moncompte?lang=en', ttProfileHtml()],
      ['https://www.tiktok.com/embed/', new FetchError('HTTP 500', { status: 500 })],
    ]);
    const r = await fetchTikTok('moncompte', net, { delayMs: 0 });
    assert.deepEqual(r.videos, []);
    assert.match(r.warning, /indisponibles/);
    const priv = fakeNet([['https://www.tiktok.com/@moncompte?lang=en', ttProfileHtml({ privateAccount: true })]]);
    const r2 = await fetchTikTok('moncompte', priv, { delayMs: 0 });
    assert.deepEqual(r2.videos, []);
    assert.equal(priv.calls.length, 1);
  });
});

describe('net', () => {
  test('retries 5xx then succeeds; does not retry 404', async () => {
    let calls = 0;
    const flaky = async () => {
      calls++;
      return calls === 1 ? new Response('x', { status: 503 }) : new Response('ok', { status: 200 });
    };
    const net = createNet({ fetchImpl: flaky, retryDelayMs: 1 });
    assert.equal((await net.text('https://e.x/')).body, 'ok');
    assert.equal(calls, 2);

    let n404 = 0;
    const notFound = createNet({ fetchImpl: async () => { n404++; return new Response('', { status: 404 }); }, retryDelayMs: 1 });
    await assert.rejects(notFound.text('https://e.x/'), { name: 'FetchError', status: 404 });
    assert.equal(n404, 1);
  });
  test('network failure becomes a FetchError with a French message', async () => {
    const net = createNet({ fetchImpl: async () => { throw new TypeError('fetch failed'); }, retryDelayMs: 1 });
    await assert.rejects(net.text('https://e.x/'), /Erreur réseau/);
  });
  test('buffer mode returns bytes', async () => {
    const net = createNet({ fetchImpl: async () => new Response(new Uint8Array([1, 2, 3])) });
    assert.deepEqual([...(await net.buffer('https://e.x/')).body], [1, 2, 3]);
  });
});
