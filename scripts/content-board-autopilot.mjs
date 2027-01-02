/**
 * 하이탑 콘텐츠 보드 · 자동 진행(오토파일럿)
 * ---------------------------------------------------------------------------
 * 소장님 손이 가는 곳을 "아침에 복사해서 네이버에 올리기" 하나로 줄이기 위한 스크립트.
 * GitHub Actions에서 1시간마다 실행되며, 매 실행마다 아래 3가지를 순서대로 처리합니다.
 *
 *   1) 발행 자동 감지 : 네이버 블로그(newpajucity) RSS에 새 글이 보이면
 *                       보드의 해당 카드를 '발행 완료' + 게시 주소·날짜로 기록
 *   2) 오늘의 글 선정 : 진행 중인 '오늘의 글'이 없으면 소재 대기 카드에서 1개를 골라
 *                       작업중으로 옮기고 초안 작성을 요청 (초안은 Apps Script가 10분 내 작성)
 *   3) 이미지 자동 생성: 초안이 끝난 '오늘의 글'에 썸네일 1 + 본문 카드뉴스 4장을 만들어
 *                       하단에 "하이탑부동산 031-949-8969"를 넣고 카드에 첨부 → '발행 대기'
 *
 *   2-2) 올리기 전 검사 : 다 쓴 글의 숫자·날짜·법령을 출처와 맞춰 보고 신호등을 붙임
 *                       (content-board-review.mjs, 사진보다 먼저 해서 고친 제목으로 썸네일을 만듦)
 *
 * - 비밀값(CONTENT_BOARD_URL, CONTENT_BOARD_TOKEN, GEMINI_API_KEY)은 환경변수로만 읽고 출력하지 않습니다.
 * - 기존 Apps Script(content-board.gs)의 공개 동작(list/move/update/uploadImage)만 사용하므로
 *   Apps Script 재배포가 필요 없습니다.
 */

import { pathToFileURL } from 'node:url';
import { generateText, imageModelCandidates } from './gemini-models.mjs';
import { stepDerivatives, makeScript } from './content-board-derivatives.mjs';
import { selfTest, stepReview } from './content-board-review.mjs';
import Review from '../content-review-core.js';

export const BLOG_ID = 'newpajucity';
export const RSS_URL = `https://rss.blog.naver.com/${BLOG_ID}.xml`;
export const YT_CHANNEL_ID = 'UCzEyJQMtDDpUZHNBLVNTIeQ'; // @hitop_ai (AI 중개사 | 하이탑부동산)
export const YT_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL_ID}`;
export const PICK_TAG = '오늘의 글';
export const SKIP_TAG = '넘김';
export const BRAND_NAME = '하이탑부동산';
export const BRAND_PHONE = '031-949-8969';

const BOARD_URL = (process.env.CONTENT_BOARD_URL || '').trim();
const BOARD_TOKEN = (process.env.CONTENT_BOARD_TOKEN || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const DRY_RUN = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';

/* ==========================================================================
 * 날짜 · 표식 도우미
 * ========================================================================== */

export function kstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function pickMarkerDate(card) {
  const m = String(card?.['추천이유'] || '').match(/^\[오늘의 글 (\d{4}-\d{2}-\d{2})\]/);
  return m ? m[1] : '';
}

export function isPicked(card) {
  return Boolean(pickMarkerDate(card));
}

export function isSkipped(card) {
  return /^\[넘김[^\]]*\]/.test(String(card?.['추천이유'] || ''));
}

export function stripMarkers(reason) {
  return String(reason || '').replace(/^(\[(?:오늘의 글|넘김)[^\]]*\]\s*)+/, '');
}

/** 블로그용 사진 (카드뉴스 '카드_' 파일은 제외) */
export function blogImages(card) {
  return (Array.isArray(card?.['이미지파일목록']) ? card['이미지파일목록'] : [])
    .filter(img => !/^카드_/.test(String(img?.name || '')));
}

export function hasImages(card) {
  return blogImages(card).length > 0;
}

/* ==========================================================================
 * 1) 오늘의 글 선정 규칙
 * ========================================================================== */

function categoryPriority(category) {
  const c = String(category || '');
  if (/파주|운정/.test(c)) return 1;
  if (/LH|토지/.test(c)) return 2;
  if (/세금|법|정책|금융|대출/.test(c)) return 3;
  if (/시장|거래/.test(c)) return 4;
  return 5;
}

/** 진행 중인 '오늘의 글'(발행 완료 전) */
export function activePicks(cards) {
  return cards.filter(c => isPicked(c) && c['상태'] !== '발행 완료');
}

/**
 * 다음 '오늘의 글' 후보를 고른다.
 * 1순위: 소장님이 직접 넣은 블로그 소재(등록자 '나') — 오래된 것부터
 * 2순위: AI 추천 소재 — 파주·운정 > LH·토지 > 세금·법령 > 시장, 같은 순위는 최신순
 */
export function chooseNextCard(cards) {
  const pool = cards.filter(c =>
    c['상태'] === '소재 대기' &&
    (c['채널'] || '블로그') === '블로그' &&
    !isPicked(c) && !isSkipped(c) &&
    String(c['소재제목'] || '').trim()
  );
  const mine = pool.filter(c => c['등록자'] !== 'AI')
    .sort((a, b) => String(a['생성일'] || '').localeCompare(String(b['생성일'] || '')));
  if (mine.length) return mine[0];
  const ai = pool.filter(c => c['등록자'] === 'AI')
    .sort((a, b) =>
      (categoryPriority(a['분류']) - categoryPriority(b['분류'])) ||
      String(b['생성일'] || '').localeCompare(String(a['생성일'] || ''))
    );
  return ai[0] || null;
}

export function shouldPickToday(cards, today = kstDate()) {
  if (activePicks(cards).length > 0) return false;
  // 하루에 자동으로 고르는 것은 1개까지 (소장님이 '다른 소재로'를 누른 경우는 화면에서 바로 고름)
  return !cards.some(c => pickMarkerDate(c) === today);
}

/* ==========================================================================
 * 2) 네이버 블로그 RSS 발행 감지
 * ========================================================================== */

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function cleanPostUrl(url) {
  const u = String(url || '').trim();
  const m = u.match(/blog\.naver\.com\/([A-Za-z0-9_-]+)\/(\d+)/);
  if (m) return `https://blog.naver.com/${m[1]}/${m[2]}`;
  const m2 = u.match(/logNo=(\d+)/);
  if (m2) return `https://blog.naver.com/${BLOG_ID}/${m2[1]}`;
  return u.split('?')[0];
}

export function parseRss(xml) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const block = m[1];
    const get = tag => {
      const r = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`));
      return r ? decodeEntities(r[1]).trim() : '';
    };
    const link = cleanPostUrl(get('link') || get('guid'));
    if (!link) continue;
    const ts = Date.parse(get('pubDate'));
    items.push({
      title: stripTags(get('title')),
      link,
      description: stripTags(decodeEntities(get('description'))),
      ts: Number.isFinite(ts) ? ts : 0
    });
  }
  return items;
}

function normText(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/^\s*(\d+[.)]|[-*•])\s*/gm, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();
}

function bigrams(s) {
  const t = normText(s);
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}

export function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (A.size < 3 || B.size < 3) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return (2 * inter) / (A.size + B.size);
}

export function titleCandidates(card) {
  const lines = String(card['제목후보'] || '').split(/\r?\n/)
    .map(l => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
    .filter(Boolean);
  return [...lines, String(card['소재제목'] || '').trim()].filter(Boolean);
}

/** RSS 글 하나와 가장 잘 맞는 카드를 찾는다. (제목이 바뀌어도 본문 앞부분으로 한 번 더 비교) */
export function matchPostToCard(post, cards) {
  let best = null;
  for (const card of cards) {
    const created = Date.parse(String(card['생성일'] || '').replace(' ', 'T') + '+09:00');
    if (Number.isFinite(created) && post.ts && post.ts < created - 36 * 3600 * 1000) continue;
    const tScore = Math.max(0, ...titleCandidates(card).map(t => similarity(t, post.title)));
    const bodyHead = String(card['본문'] || '').slice(0, 260);
    const bScore = post.description && bodyHead ? similarity(bodyHead, post.description.slice(0, 260)) : 0;
    const ok = tScore >= 0.55 || bScore >= 0.45 || (tScore >= 0.4 && bScore >= 0.3);
    if (!ok) continue;
    const score = Math.max(tScore, bScore) + Math.min(tScore, bScore) * 0.5;
    if (!best || score > best.score) best = { card, score, tScore, bScore };
  }
  return best;
}

export function findPublishMatches(posts, cards, nowMs = Date.now()) {
  const usedLinks = new Set(cards.map(c => cleanPostUrl(c['발행URL'])).filter(Boolean));
  const open = cards.filter(c =>
    (c['상태'] === '작업중' || c['상태'] === '발행 대기') &&
    (c['채널'] || '블로그') === '블로그' &&
    String(c['본문'] || '').trim() &&
    !String(c['발행URL'] || '').trim()
  );
  const results = [];
  const taken = new Set();
  const recent = posts
    .filter(p => !usedLinks.has(p.link) && (!p.ts || p.ts > nowMs - 21 * 86400 * 1000))
    .sort((a, b) => a.ts - b.ts);
  for (const post of recent) {
    const match = matchPostToCard(post, open.filter(c => !taken.has(c.id)));
    if (!match) continue;
    taken.add(match.card.id);
    results.push({ card: match.card, post, score: match.score });
  }
  return results;
}

/* ==========================================================================
 * 3) 이미지 프롬프트 파싱 · 썸네일 문구
 * ========================================================================== */

export function parseImagePrompts(text) {
  const blocks = String(text || '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const out = [];
  for (const block of blocks) {
    const role = (block.match(/^\[([^\]]+)\]/) || [])[1] || '';
    const en = (block.match(/^Prompt:\s*([\s\S]+)$/m) || [])[1] || '';
    const ko = (block.match(/^설명:\s*(.+)$/m) || [])[1] || '';
    const fallback = block.replace(/^\d+\.\s*/, '');
    const prompt = (en || ko || fallback).trim();
    if (prompt) out.push({ role: role || (out.length === 0 ? '썸네일' : `본문 이미지 ${out.length}`), prompt });
  }
  return out.slice(0, 3);
}

export function firstTitle(card) {
  return titleCandidates(card)[0] || '하이탑부동산 소식';
}

/** 썸네일용 문구: 2줄, 줄당 최대 13자 정도로 자연스럽게 나눔 (AI 실패 시 사용) */
export function fallbackHeadline(title) {
  const t = String(title || '').replace(/\s*[|·:]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const words = t.split(' ');
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length > 13 && cur) {
      if (lines.length === 2) { lines[1] = (cur + ' ' + w).trim(); break; }
      lines.push(w);
    } else {
      lines[lines.length - 1] = (cur + ' ' + w).trim();
    }
  }
  return lines.map(l => l.length > 16 ? l.slice(0, 15) + '…' : l);
}

/* ==========================================================================
 * 외부 통신
 * ========================================================================== */

async function fetchWithTimeout(url, options = {}, ms = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function callBoardApi(action, payload = {}, ms = 45000) {
  if (!BOARD_URL || !BOARD_TOKEN) throw new Error('CONTENT_BOARD_URL 또는 CONTENT_BOARD_TOKEN 시크릿이 없습니다.');
  const res = await fetchWithTimeout(BOARD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, action, token: BOARD_TOKEN })
  }, ms);
  if (!res.ok) throw new Error(`보드 API 오류 (action=${action}, HTTP ${res.status})`);
  const data = await res.json();
  if (!data || data.ok !== true) throw new Error(`보드 API 거부 (action=${action}, code=${data?.error || 'UNKNOWN'})`);
  return data;
}

async function geminiHeadline(card) {
  const title = firstTitle(card);
  if (!GEMINI_API_KEY) return fallbackHeadline(title);
  const prompt = `네이버 블로그 썸네일에 크게 넣을 한국어 문구를 만들어라.
글 제목: ${title}
규칙: 2줄. 각 줄 4~12자. 핵심 키워드(지역·대상)를 살리고 과장·투자권유 금지. 물음표·느낌표 1개까지 허용.
JSON만 반환: {"line1":"...","line2":"..."}`;
  try {
    const data = await generateText(GEMINI_API_KEY, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
    });
    const raw = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const j = JSON.parse(raw);
    const lines = [j.line1, j.line2].map(s => String(s || '').trim()).filter(Boolean).map(s => s.slice(0, 16));
    return lines.length ? lines : fallbackHeadline(title);
  } catch (err) {
    console.warn(`썸네일 문구 AI 실패 → 제목으로 대체 (${err.message})`);
    return fallbackHeadline(title);
  }
}

async function geminiImage(prompt, aspectRatio, topic = '') {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY 시크릿이 없습니다.');
  const fullPrompt = `${topic ? `Blog post topic (Korean): "${topic}". The image must clearly show something directly related to this topic, not a generic apartment interior.\n` : ''}${prompt}

Style: natural, high-quality editorial photograph for a Korean real-estate blog in Paju / Unjeong New Town, South Korea. Warm natural light, clean and trustworthy mood. Avoid navy-and-gold color schemes.
Absolutely no text, no letters, no numbers, no signage text, no logo, no watermark, no typography.`;
  let lastErr = null;
  const models = await imageModelCandidates(GEMINI_API_KEY);
  console.log(`  (이미지 모델 후보: ${models.join(', ') || '없음'})`);
  for (const model of models) {
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
            generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } }
          })
        }, 120000);
      if (!res.ok) {
        let reason = '';
        try {
          const e = (await res.json())?.error || {};
          reason = [e.status, String(e.message || '').replace(/AIza[\w-]+/g, '[key]').slice(0, 200)].filter(Boolean).join(' - ');
        } catch { /* ignore */ }
        throw new Error(`${model} HTTP ${res.status}${reason ? ' (' + reason + ')' : ''}`);
      }
      const data = await res.json();
      const part =(data?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
      if (!part) throw new Error(`${model} 이미지 없음`);
      return Buffer.from(part.inlineData.data, 'base64');
    } catch (err) {
      lastErr = err;
      console.warn(`이미지 모델 시도 실패: ${err.message}`);
    }
  }
  throw lastErr || new Error('이미지 생성 실패');
}

/* ==========================================================================
 * 이미지 합성 (사진 + 썸네일 문구 + 하단 상호·전화번호)
 * ========================================================================== */

let canvasLib = null;
export async function loadCanvas() {
  if (canvasLib) return canvasLib;
  const mod = await import('@napi-rs/canvas');
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const fontDir = require.resolve('pretendard/package.json').replace(/package\.json$/, 'dist/public/static/');
  mod.GlobalFonts.registerFromPath(fontDir + 'Pretendard-Bold.otf', 'PretendardBold');
  mod.GlobalFonts.registerFromPath(fontDir + 'Pretendard-ExtraBold.otf', 'PretendardXB');
  mod.GlobalFonts.registerFromPath(fontDir + 'Pretendard-Medium.otf', 'PretendardMed');
  canvasLib = mod;
  return mod;
}

export function coverDraw(ctx, img, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale, dh = img.height * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

export function drawFooter(ctx, w, h, barH) {
  const y = h - barH;
  ctx.fillStyle = 'rgba(22,24,23,0.92)';
  ctx.fillRect(0, y, w, barH);
  ctx.fillStyle = '#FF7A59';
  ctx.fillRect(0, y, w, Math.max(4, Math.round(barH * 0.05)));
  const nameSize = Math.round(barH * 0.36);
  const phoneSize = Math.round(barH * 0.34);
  const cy = y + barH / 2 + 2;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `${nameSize}px PretendardXB`;
  ctx.textAlign = 'left';
  ctx.fillText(BRAND_NAME, Math.round(w * 0.05), cy);
  // ☎ 기호는 폰트에 없어 깨지므로 'TEL' 글자로 표기
  ctx.textAlign = 'right';
  ctx.font = `${phoneSize}px PretendardBold`;
  ctx.fillStyle = '#F4F1EA';
  const right = Math.round(w * 0.95);
  ctx.fillText(BRAND_PHONE, right, cy);
  const numW = ctx.measureText(BRAND_PHONE).width;
  ctx.font = `${Math.round(phoneSize * 0.62)}px PretendardMed`;
  ctx.fillStyle = '#FF9B80';
  ctx.fillText('TEL', right - numW - Math.round(phoneSize * 0.35), cy + 1);
}

export async function composeImage(photo, { width, height, headline = null, body = '', editorial = false }) {
  if (editorial) return renderEditorialCard(photo, {width, height, headline, body, cover: !body});
  const { createCanvas, loadImage } = await loadCanvas();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2B2F2D';
  ctx.fillRect(0, 0, width, height);
  if (photo) coverDraw(ctx, await loadImage(photo), width, height);

  const barH = headline ? Math.round(height * 0.115) : Math.round(height * 0.095);

  if (headline && headline.length) {
    const grad = ctx.createLinearGradient(0, height * 0.38, 0, height - barH);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0.78)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, height * 0.38, width, height * 0.62 - barH);

    const maxW = width * 0.88;
    let size = Math.round(width * 0.105);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const fits = s => {
      ctx.font = `${s}px PretendardXB`;
      return headline.every(line => ctx.measureText(line).width <= maxW);
    };
    while (size > 40 && !fits(size)) size -= 4;
    ctx.font = `${size}px PretendardXB`;
    const lineGap = Math.round(size * 1.2);
    const bottom = height - barH - Math.round(height * 0.06);
    const x = Math.round(width * 0.06);
    headline.forEach((line, i) => {
      const y = bottom - (headline.length - 1 - i) * lineGap;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = i === headline.length - 1 ? '#FFD9C9' : '#FFFFFF';
      ctx.fillText(line, x, y);
    });
    ctx.shadowBlur = 0;
    // 상단 작은 꼬리표
    ctx.font = `${Math.round(width * 0.03)}px PretendardBold`;
    const tag = '파주·운정 부동산 정보';
    const tw = ctx.measureText(tag).width + width * 0.04;
    const th = Math.round(width * 0.055);
    const ty = Math.round(height * 0.05);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    roundRect(ctx, x, ty, tw, th, th / 2);
    ctx.fill();
    ctx.fillStyle = '#1F2421';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, x + width * 0.02, ty + th / 2 + 1);
  }

  drawFooter(ctx, width, height, barH);
  return canvas.encode('jpeg', 88);
}

// 하이탑 블로그·인스타 공통 편집 디자인: 사진은 배경만, 한글·숫자는 실제 폰트로 합성.
export const EDITORIAL_COLORS = { paper: '#FFFFFF', navy: '#102D49', teal: '#007F78', mint: '#E1F3F0', muted: '#506579', line: '#B5DEDA' };

function editorialWrap(ctx, value, maxWidth) {
  const lines = []; let line = '';
  for (const word of String(value || '').trim().split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    line = '';
    for (const ch of word) {
      if (line && ctx.measureText(line + ch).width > maxWidth) { lines.push(line); line = ''; }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}
function editorialText(ctx, value, x, y, maxWidth, maxHeight, { size = 64, min = 28, font = 'PretendardXB', color = EDITORIAL_COLORS.navy, leading = 1.22, center = false } = {}) {
  let lines, step;
  do {
    ctx.font = `${size}px ${font}`;
    lines = editorialWrap(ctx, value, maxWidth);
    step = Math.ceil(size * leading);
    if (lines.length * step <= maxHeight || size <= min) break;
    size -= 2;
  } while (true);
  if (lines.length * step > maxHeight) throw new Error('카드 문구가 지정된 영역보다 깁니다.');
  ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const top = center ? y+Math.round((maxHeight-lines.length*step)/2) : y;
  lines.forEach((l,i) => ctx.fillText(l,x,top+i*step));
  return lines.length*step;
}
export function editorialPhotoRect(width, height, cover = false) {
  const p = Math.round(width*0.052);
  return cover
    ? { x:p, y:Math.round(height*0.42), w:width-2*p, h:Math.round(height*0.43) }
    : { x:Math.round(width*0.635), y:Math.round(height*0.30), w:width-Math.round(width*0.635)-p, h:Math.round(height*0.49) };
}
export async function renderEditorialCard(photo, { width=1080, height=1080, headline, body='', cover=false, contact=false, tag='파주·운정 부동산 정보' }) {
  const { createCanvas, loadImage } = await loadCanvas();
  const cv=createCanvas(width,height), ctx=cv.getContext('2d'), c=EDITORIAL_COLORS;
  const p=Math.round(width*.052);
  ctx.fillStyle=c.paper;ctx.fillRect(0,0,width,height);
  ctx.fillStyle=c.teal;ctx.fillRect(p,p,72,8);
  editorialText(ctx,tag,p,p+26,width-2*p,65,{size:32,min:24,font:'PretendardBold',color:c.teal});
  const titleY=Math.round(height*.125);
  const titleH=Math.round(height*(cover?.27:.165));
  editorialText(ctx, Array.isArray(headline)?headline.join(' '):headline,p,titleY,width-2*p,titleH,{size:cover?104:78,min:44});
  ctx.fillStyle=c.line;ctx.fillRect(p,Math.round(height*(cover?.40:.285)),width-2*p,4);
  let img=null;
  if(photo) { try { img=await loadImage(photo); } catch { /* optional illustrative photo */ } }
  const r=editorialPhotoRect(width,height,cover);
  if(img && !contact){
    const scale=Math.max(r.w/img.width,r.h/img.height);
    ctx.save();roundRect(ctx,r.x,r.y,r.w,r.h,18);ctx.clip();
    ctx.drawImage(img,r.x+(r.w-img.width*scale)/2,r.y+(r.h-img.height*scale)/2,img.width*scale,img.height*scale);ctx.restore();
    ctx.font='24px PretendardMed';ctx.textAlign='right';ctx.textBaseline='top';ctx.fillStyle=c.muted;
    ctx.fillText('AI 연출 이미지',r.x+r.w,r.y+r.h+10);
  }
  if(!cover){
    const panelW = img&&!contact ? r.x-p-28 : width-2*p;
    const panelY=r.y, panelH=Math.round(height*.53);
    ctx.fillStyle=c.mint;roundRect(ctx,p,panelY,panelW,panelH,20);ctx.fill();
    const inset=32;
    // 원문에 실제로 쓰인 수치만 크게 강조하고 원래 문장도 그대로 유지합니다.
    const metric=String(body).match(/(?:최대\s*|최소\s*|약\s*|연간\s*|연\s*)?\d[\d,.]*(?:\s*[억만천백]\s*\d[\d,.]*)*(?:\s*[억만천백])?\s*(?:가구|호|세대|개월|년|회|%|㎡|평|원|곳|개)/)?.[0];
    const metricH=metric ? 116 : 0;
    if(metric) editorialText(ctx,metric,p+inset,panelY+inset,panelW-2*inset,metricH,{size:84,min:46,color:c.teal});
    editorialText(ctx,body,p+inset,panelY+inset+metricH,panelW-2*inset,panelH-2*inset-metricH,{size:52,min:30,font:'PretendardMed',leading:1.28,color:c.navy,center:!metric});
  } else if(!img) {
    ctx.fillStyle=c.mint;roundRect(ctx,r.x,r.y,r.w,r.h,20);ctx.fill();
    editorialText(ctx,body||'핵심 내용과 확인할 사항',r.x+40,r.y+40,r.w-80,r.h-80,{size:58,min:34,color:c.teal});
  }
  // 로고처럼 과도하게 크게 쓰지 않는 하단 고정 서명.
  const fy=Math.round(height*.91);
  ctx.fillStyle=c.line;ctx.fillRect(p,fy,width-2*p,3);
  ctx.fillStyle=c.navy;ctx.font='30px PretendardMed';ctx.textBaseline='middle';ctx.textAlign='right';
  ctx.fillText(`${BRAND_NAME}  |  TEL ${BRAND_PHONE}`,width-p,fy+(height-fy)/2);
  return cv.encode('jpeg',92);
}

// 영상에서 새 카드의 실제 사진 영역만 잘라 사용 (글자가 겹치는 것을 방지).
export async function editorialPhotoOnly(buffer, cover=false) {
  const { createCanvas, loadImage }=await loadCanvas();
  const img=await loadImage(buffer);
  const r=editorialPhotoRect(img.width,img.height,cover);
  const cv=createCanvas(r.w,r.h);
  cv.getContext('2d').drawImage(img,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
  return cv.encode('jpeg',90);
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ==========================================================================
 * 단계별 실행
 * ========================================================================== */

/* ==========================================================================
 * 2-1) 유튜브 쇼츠 발행 감지 (채널 새 영상 목록)
 *      쇼츠가 만들어진 카드(대체텍스트 AUTO:…mp4=)에 ";yt=영상ID"를 덧붙여 기록
 * ========================================================================== */

export function parseYoutubeFeed(xml) {
  const out = [];
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const b = m[1];
    const id = (b.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    const title = decodeEntities((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
    const ts = Date.parse((b.match(/<published>([^<]+)<\/published>/) || [])[1] || '');
    if (id) out.push({ id, title, ts: Number.isFinite(ts) ? ts : 0 });
  }
  return out;
}

function autoMark(card) {
  const raw = String(card?.['대체텍스트'] || '');
  if (!raw.startsWith('AUTO:')) return null;
  const o = {};
  raw.slice(5).split(';').forEach(kv => { const [k, v] = kv.split('='); if (k) o[k.trim()] = (v || '').trim(); });
  return o;
}

export function findYoutubeMatches(videos, cards, nowMs = Date.now()) {
  const used = new Set(cards.map(c => autoMark(c)?.yt).filter(Boolean));
  const open = cards.filter(c => { const mk = autoMark(c); return mk && mk.mp4 && !mk.yt; });
  const results = [], taken = new Set();
  for (const v of videos.filter(v => !used.has(v.id) && (!v.ts || v.ts > nowMs - 21 * 86400e3)).sort((a, b) => a.ts - b.ts)) {
    const clean = v.title.replace(/#\S+/g, ' ').trim();
    let best = null;
    for (const card of open) {
      if (taken.has(card.id)) continue;
      const score = Math.max(0, ...titleCandidates(card).map(t => similarity(t, clean)));
      if (score >= 0.4 && (!best || score > best.score)) best = { card, score };
    }
    if (best) { taken.add(best.card.id); results.push({ card: best.card, video: v, score: best.score }); }
  }
  return results;
}

async function stepDetectYoutube(cards) {
  let xml = '';
  try {
    const res = await fetchWithTimeout(YT_FEED_URL, { headers: { 'User-Agent': 'Mozilla/5.0 hitop-content-board' } }, 20000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    xml = await res.text();
  } catch (err) {
    console.warn(`[유튜브 감지] 채널 목록을 읽지 못해 건너뜁니다 (${err.message})`);
    return 0;
  }
  const videos = parseYoutubeFeed(xml);
  const matches = findYoutubeMatches(videos, cards);
  console.log(`[유튜브 감지] 채널 영상 ${videos.length}개, 새로 연결된 쇼츠 ${matches.length}개`);
  for (const { card, video, score } of matches) {
    console.log(`  ✓ "${card['소재제목']}" ↔ "${video.title}" (일치도 ${score.toFixed(2)})`);
    if (DRY_RUN) continue;
    const mark = `${String(card['대체텍스트'] || '')};yt=${video.id}`.slice(0, 300);
    await callBoardApi('update', { id: card.id, '대체텍스트': mark });
    card['대체텍스트'] = mark;
  }
  return matches.length;
}

async function stepDetectPublished(cards) {
  let xml = '';
  try {
    const res = await fetchWithTimeout(RSS_URL, { headers: { 'User-Agent': 'Mozilla/5.0 hitop-content-board' } }, 20000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    xml = await res.text();
  } catch (err) {
    console.warn(`[발행 감지] RSS를 읽지 못해 이번엔 건너뜁니다 (${err.message})`);
    return 0;
  }
  const posts = parseRss(xml);
  const matches = findPublishMatches(posts, cards);
  console.log(`[발행 감지] RSS 글 ${posts.length}개, 새로 연결된 글 ${matches.length}개`);
  for (const { card, post, score } of matches) {
    const publishDate = kstDate(post.ts || Date.now());
    console.log(`  ✓ "${card['소재제목']}" ↔ "${post.title}" (일치도 ${score.toFixed(2)})`);
    if (DRY_RUN) continue;
    const res = await callBoardApi('move', { id: card.id, '상태': '발행 완료', '발행URL': post.link, '발행일': publishDate });
    Object.assign(card, res.card || { '상태': '발행 완료', '발행URL': post.link, '발행일': publishDate });
  }
  return matches.length;
}

/* ==========================================================================
 * 소장님이 가져온 링크 → 글 내용 읽어 오기
 *   링크만 있고 붙여넣은 본문(리서치자료)이 없으면, 초안 요청 전에 페이지 글을 읽어
 *   '남의 글' 규칙(사실만 쓰고 문장은 새로, 출처 표기)과 함께 리서치자료에 넣는다.
 * ========================================================================== */

export function needsLinkFetch(card) {
  return card['등록자'] !== 'AI' &&
    /^https?:\/\//.test(String(card['출처링크'] || '')) &&
    !String(card['리서치자료'] || '').trim() &&
    !String(card['본문'] || '').trim();
}

function naverBlogPostUrl(url) {
  const m = String(url).match(/blog\.naver\.com\/([A-Za-z0-9_-]+)\/(\d+)/) || String(url).match(/blogId=([A-Za-z0-9_-]+).*?logNo=(\d+)/);
  return m ? `https://m.blog.naver.com/PostView.naver?blogId=${m[1]}&logNo=${m[2]}` : url;
}

export function htmlToArticleText(html) {
  let h = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const title = decodeEntities(((h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || [])[1]) || ((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]) || '').trim();
  const art = h.match(/<article[\s\S]*?<\/article>/i);
  if (art && art[0].length > 800) h = art[0];
  const blocks = [];
  const re = /<(p|h[1-4]|li|div)[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(h))) {
    const t = decodeEntities(m[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
    if (t.length >= 25 && !/(로그인|구독|저작권|무단 전재|copyright|기자\s*=|댓글|공유하기)/i.test(t)) blocks.push(t);
  }
  const seen = new Set();
  const text = blocks.filter(b => { const k = b.slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; }).join('\n');
  return { title, text: text.slice(0, 9000) };
}

async function fetchArticleText(url) {
  const res = await fetchWithTimeout(naverBlogPostUrl(url), {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept-Language': 'ko-KR,ko;q=0.9' },
    redirect: 'follow'
  }, 20000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { title, text } = htmlToArticleText(await res.text());
  if (text.length < 200) throw new Error('본문을 찾지 못함');
  return { title, text };
}

async function startDraftWithLink(card) {
  if (needsLinkFetch(card)) {
    try {
      const { title, text } = await fetchArticleText(card['출처링크']);
      const research = `=== 가져온 자료 (남의 글·기사 · ${kstDate()}) ===\n※ 숫자·날짜·지명·기관·법령 같은 사실만 근거로 쓰고, 문장은 절대 그대로 옮기지 말 것. 새 문장으로 쓰고 출처를 밝힐 것.\n원문 링크: ${card['출처링크']}${title ? `\n원문 제목: ${title}` : ''}\n\n${text}`;
      const patch = { id: card.id, '리서치자료': research };
      if (title && /^가져온 (자료|소식)/.test(String(card['소재제목'] || ''))) patch['소재제목'] = title.slice(0, 120);
      if (!DRY_RUN) await callBoardApi('update', patch);
      console.log(`  링크 글 읽기 성공 (${text.length}자)`);
    } catch (err) {
      console.warn(`  링크 글을 읽지 못해 구글 검색으로 대신 확인하게 합니다 (${err.message})`);
    }
  }
  if (!DRY_RUN) {
    const moved = await callBoardApi('move', { id: card.id, '상태': '작업중', requestDraft: true });
    Object.assign(card, moved.card || {});
  }
}

/** 화면에서 '내 소재로 만들기'로 넣은 링크 카드: 글을 읽어 온 뒤 초안 요청 */
async function stepLinkDrafts(cards) {
  const waiting = activePicks(cards).filter(c => !String(c['초안상태'] || '').trim() && !String(c['본문'] || '').trim());
  for (const card of waiting) {
    console.log(`[가져온 소재] "${card['소재제목']}" 초안 준비`);
    await startDraftWithLink(card);
  }
}

async function stepPick(cards) {
  const today = kstDate();
  if (!shouldPickToday(cards, today)) {
    console.log('[오늘의 글] 진행 중인 글이 있거나 오늘 이미 골라서 건너뜁니다.');
    return null;
  }
  const next = chooseNextCard(cards);
  if (!next) {
    console.log('[오늘의 글] 고를 소재가 없습니다. (매일 저녁 AI 추천 후 다시 시도)');
    return null;
  }
  const reason = `[${PICK_TAG} ${today}] ${stripMarkers(next['추천이유'])}`.trim();
  console.log(`[오늘의 글] 선정: ${next['소재제목']}`);
  if (DRY_RUN) return next;
  await callBoardApi('update', { id: next.id, '추천이유': reason });
  next['추천이유'] = reason;
  await startDraftWithLink(next);
  return next;
}

async function stepImages(cards) {
  const targets = activePicks(cards).filter(c => {
    if(c['초안상태'] !== '완료' || !String(c['본문'] || '').trim() || Review.signal(c).level === 'stop') return false;
    const imgs=blogImages(c);
    return !imgs.length || (c['상태']!=='발행 대기' && imgs.every(x=>/_카드뉴스\.jpg$/.test(String(x.name||''))) && imgs.length<5);
  });
  for (const card of targets) {
    const prompts = parseImagePrompts(card['이미지프롬프트']);
    console.log(`[이미지] "${card['소재제목']}" — 썸네일 1장 + 본문 카드뉴스 4장`);
    if (DRY_RUN) continue;
    const script = await makeScript(card);
    const sections=script.cards.slice(0,4);
    const specs=[{title:script.coverTitle,body:'',cover:true},...sections.map(c=>({title:c.title,body:c.body,cover:false}))];
    const existing=new Set(blogImages(card).map(x=>x.name));
    let uploaded=existing.size;
    for(let i=0;i<specs.length;i++){
      const spec=specs[i];
      const name=i===0?'01_썸네일_카드뉴스.jpg':`0${i+1}_본문이미지${i}_카드뉴스.jpg`;
      if(existing.has(name)) continue;
      try {
        const topic=Array.isArray(spec.title)?spec.title.join(' '):spec.title;
        // 기존 초안의 사진 프롬프트는 참고만 하고, 각 카드의 내용에 맞는 별도 사진 생성.
        const prompt=`Create a distinct realistic editorial illustration for the specific section: "${topic}". Subject: ${spec.body||firstTitle(card)}. No text. Not a photograph of an identifiable building or proof of an actual project. ${prompts[i]?.prompt||''}`;
        const photo=await geminiImage(prompt,i===0?'16:9':'3:4',topic);
        const jpg=await renderEditorialCard(photo,{headline:spec.title,body:spec.body,cover:spec.cover});
        await callBoardApi('uploadImage',{id:card.id,fileName:name,mimeType:'image/jpeg',base64Data:Buffer.from(jpg).toString('base64')},90000);
        uploaded++;
        console.log(`  ✓ ${name}`);
      } catch(err) { console.warn(`  ✗ 카드 ${i+1} 실패: ${err.message}`); }
    }
    if(uploaded>=specs.length && uploaded>0){
      await callBoardApi('move',{id:card.id,'상태':'발행 대기'});
      console.log(`[이미지] 완료 → 발행 대기 (${uploaded}장)`);
    }
  }
  // 이미지 없이도 볼 수 있게: 초안 완료 후 6시간 넘게 이미지가 안 붙으면 그대로 발행 대기로
  for (const card of activePicks(cards)) {
    if (card['상태'] !== '작업중' || card['초안상태'] !== '완료' || hasImages(card)) continue;
    const done = Date.parse(String(card['초안완료일'] || '').replace(' ', 'T') + '+09:00');
    if (Number.isFinite(done) && Date.now() - done > 6 * 3600 * 1000 && !DRY_RUN) {
      await callBoardApi('move', { id: card.id, '상태': '발행 대기' });
      console.log(`[이미지] "${card['소재제목']}" 이미지 없이 발행 대기로 옮김`);
    }
  }
}

async function main() {
  if (process.env.REVIEW_SELFTEST === 'true') return selfTest();
  console.log(`=== 하이탑 콘텐츠 보드 자동 진행 시작 (KST ${kstDate()}, DRY_RUN=${DRY_RUN}) ===`);
  const list = await callBoardApi('list');
  const cards = Array.isArray(list.cards) ? list.cards : [];
  console.log(`카드 ${cards.length}개 확인`);

  await stepDetectPublished(cards);
  await stepDetectYoutube(cards);
  await stepPick(cards);
  await stepLinkDrafts(cards);

  // 이미지 단계는 최신 카드 상태(초안 완료 여부)로 다시 판단
  const fresh = await callBoardApi('list');
  try { await stepReview(Array.isArray(fresh.cards) ? fresh.cards : [], { dryRun: DRY_RUN }); }
  catch (err) { console.warn(`[검사] 이번엔 건너뜁니다 (${err.message})`); }
  await stepImages(Array.isArray(fresh.cards) ? fresh.cards : cards);

  // 카드뉴스·쇼츠: 블로그 사진이 붙은 오늘의 글에서 같이 뽑아냄
  const latest = await callBoardApi('list');
  // 빨간불인 글은 틀린 내용이 카드뉴스·영상으로 번지지 않게 풀릴 때까지 기다림
  await stepDerivatives(activePicks(Array.isArray(latest.cards) ? latest.cards : []).filter(c => Review.signal(c).level !== 'stop'), { dryRun: DRY_RUN });
  console.log('=== 완료 ===');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(err => {
    console.error(`실패: ${err.message}`);
    process.exit(1);
  });
}
