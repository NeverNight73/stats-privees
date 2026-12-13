// Live checks against the real sites (network required). Run: npm run test:live
// They tell you quickly whether YouTube or TikTok changed their pages.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createNet } from '../src/net.js';
import { fetchYouTube } from '../src/youtube.js';
import { fetchTikTok } from '../src/tiktok.js';

const net = createNet();
const MRBEAST = 'UCX6OQ3DkcsbYNE6H8uQQuVA';

describe('YouTube (live)', { timeout: 60000 }, () => {
  test('handle → channel stats + recent videos', async () => {
    const r = await fetchYouTube('@MrBeast', net);
    assert.equal(r.key, MRBEAST);
    assert.ok(r.stats.followers > 1e8, `followers=${r.stats.followers}`);
    assert.equal(r.stats.followersApprox, true);
    assert.ok(r.stats.views > 1e10, `views=${r.stats.views}`);
    assert.ok(r.stats.videos > 100, `videos=${r.stats.videos}`);
    assert.ok(r.videos.length >= 5, `videos=${r.videos.length}`);
    assert.ok(r.videos.every((v) => v.id && v.stats.views != null), 'every RSS video has views');
    assert.ok(r.avatarUrl?.startsWith('https://'));
    console.log(`  MrBeast: ${r.stats.followers} abonnés, ${r.stats.views} vues, ${r.videos.length} vidéos RSS`);
  });
  test('channel URL and video URL resolve to the same channel', async () => {
    const byId = await fetchYouTube(`https://www.youtube.com/channel/${MRBEAST}`, net);
    assert.equal(byId.key, MRBEAST);
    const vid = byId.videos[0];
    const byVideo = await fetchYouTube(`https://www.youtube.com/watch?v=${vid.id}`, net);
    assert.equal(byVideo.key, MRBEAST);
  });
  test('French channel', async () => {
    const r = await fetchYouTube('https://www.youtube.com/@Squeezie', net);
    assert.ok(r.stats.followers > 1e6);
    console.log(`  Squeezie: ${r.name} ${r.stats.followers} abonnés, pays=${r.meta.country}`);
  });
  test('unknown handle is a clean 404', async () => {
    await assert.rejects(fetchYouTube('@zz-this-handle-should-not-exist-938475', net), { status: 404 });
  });
});

describe('TikTok (live)', { timeout: 90000 }, () => {
  test('profile + detailed recent videos', async () => {
    const r = await fetchTikTok('https://www.tiktok.com/@tiktok', net, { detailed: true, delayMs: 800 });
    assert.equal(r.handle, '@tiktok');
    assert.ok(r.stats.followers > 1e7, `followers=${r.stats.followers}`);
    assert.ok(r.stats.likes > 1e8);
    assert.ok(r.videos.length >= 3, `videos=${r.videos.length}`);
    const withLikes = r.videos.filter((v) => v.stats.likes != null).length;
    console.log(`  @tiktok: ${r.stats.followers} abonnés, ${r.videos.length} vidéos, ${withLikes} avec détail, warning=${r.warning}`);
    assert.ok(withLikes >= 1, 'at least one video page parsed');
    const thumb = await net.buffer(r.videos[0].thumbUrl);
    console.log(`  miniature TikTok : ${(thumb.body.length / 1024).toFixed(0)} Ko`);
    assert.ok(thumb.body.length < 200 * 1024, 'thumbnail stays light');
  });
  test('unknown user is a clean error', async () => {
    await assert.rejects(fetchTikTok('@zz_no_such_user_93847561', net, { detailed: false }), (err) => err.status === 404 || err.name === 'ScrapeError');
  });
});
