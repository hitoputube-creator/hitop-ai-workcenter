/**
 * 하이탑 콘텐츠 달력 · 자동 올림 기록
 * ---------------------------------------------------------------------------
 * GitHub Actions에서 1시간마다 실행됩니다.
 * 공개 피드(네이버 블로그 RSS, 유튜브 채널 피드)를 읽어 실제로 올라간 글·영상을
 * data/content-calendar-feed.json 에 날짜별로 쌓습니다. 콘텐츠 달력 화면이 이 파일을 읽어
 * 달력 칸에 "자동 기록"으로 보여 줍니다.
 *
 * - 피드는 최근 글 10~15개만 주므로, 기존 파일과 합쳐서 지난 기록을 잃지 않게 합니다.
 * - 비밀값이 필요 없습니다 (모두 공개 주소).
 * - 새 브랜드·채널을 붙일 때는 아래 SOURCES 에 한 줄만 더하면 됩니다.
 */
import { readFile, writeFile } from 'node:fs/promises';

const OUT = 'data/content-calendar-feed.json';
const KEEP_DAYS = 400;

// page: 콘텐츠 달력 페이지 id (Supabase content_calendar_pages.id)
// channel: 달력 채널 키 (blog, shorts, reels, fb, clip, cafe, threads ...)
const SOURCES = [
  { page: 'hitop', channel: 'blog', type: 'rss', url: 'https://rss.blog.naver.com/newpajucity.xml' },
  { page: 'hitop', channel: 'shorts', type: 'youtube', channelId: 'UCzEyJQMtDDpUZHNBLVNTIeQ' },
  { page: 'nadu', channel: 'blog', type: 'rss', url: 'https://rss.blog.naver.com/romangdreamlife.xml' },
  { page: 'nadu', channel: 'shorts', type: 'youtube', handle: 'NadoHandaAI_Lab' },
];

const UA = 'Mozilla/5.0 (compatible; hitop-content-calendar/1.0)';

function kstDate(d) {
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return new Date(t.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
}

async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

async function readRss(src) {
  const xml = await getText(src.url);
  const items = xml.split('<item>').slice(1);
  return items.map((it) => {
    const link = tag(it, 'link').split('?')[0];
    return {
      id: `${src.page}:${src.channel}:${link}`,
      page: src.page, channel: src.channel,
      date: kstDate(tag(it, 'pubDate')),
      title: tag(it, 'title').slice(0, 200),
      url: link,
    };
  }).filter((x) => x.date && x.url);
}

async function resolveChannelId(handle) {
  const html = await getText(`https://www.youtube.com/@${handle}`);
  const m = html.match(/"channelId":"(UC[\w-]{22})"/) || html.match(/channel\/(UC[\w-]{22})/);
  if (!m) throw new Error(`채널 ID를 찾지 못함: @${handle}`);
  return m[1];
}

async function readYoutube(src) {
  const cid = src.channelId || await resolveChannelId(src.handle);
  const xml = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${cid}`);
  const entries = xml.split('<entry>').slice(1);
  return entries.map((e) => {
    const vid = tag(e, 'yt:videoId');
    return {
      id: `${src.page}:${src.channel}:${vid}`,
      page: src.page, channel: src.channel,
      date: kstDate(tag(e, 'published')),
      title: tag(e, 'title').slice(0, 200),
      url: `https://www.youtube.com/shorts/${vid}`,
    };
  }).filter((x) => x.date && x.url && x.id);
}

async function main() {
  let prev = { items: [] };
  try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch (_) { /* 처음 실행 */ }
  const map = new Map((prev.items || []).map((x) => [x.id, x]));
  const errors = [];

  for (const src of SOURCES) {
    try {
      const items = src.type === 'rss' ? await readRss(src) : await readYoutube(src);
      for (const it of items) map.set(it.id, { ...(map.get(it.id) || {}), ...it });
      console.log(`✓ ${src.page}/${src.channel}: ${items.length}개`);
    } catch (err) {
      errors.push(`${src.page}/${src.channel}: ${err.message}`);
      console.log(`✗ ${src.page}/${src.channel}: ${err.message}`);
    }
  }

  const cutoff = kstDate(Date.now() - KEEP_DAYS * 86400000);
  const items = [...map.values()]
    .filter((x) => x.date >= cutoff)
    .sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));

  const before = JSON.stringify(prev.items || []);
  if (before === JSON.stringify(items) && JSON.stringify(prev.errors || []) === JSON.stringify(errors)) {
    console.log('바뀐 기록 없음');
    return;
  }
  await writeFile(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), errors, items }, null, 1) + '\n');
  console.log(`저장: ${items.length}개`);
}

main().catch((e) => { console.error(e); process.exit(1); });
