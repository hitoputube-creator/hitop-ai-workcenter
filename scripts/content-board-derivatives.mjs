/**
 * 하이탑 콘텐츠 보드 · 오늘의 글 → 카드뉴스 + 유튜브 쇼츠 자동 제작
 * ---------------------------------------------------------------------------
 * 블로그 사진까지 붙은 '오늘의 글'에서 같은 내용으로
 *   - 카드뉴스 6장 (인스타 4:5, 1080×1350)  → 카드에 '카드_01.jpg'… 로 첨부
 *   - 쇼츠·클립 영상 (9:16, 720×1280) + 인스타·페북 릴스 (4:5, 864×1080)
 *     : 사진 장면 + 인포그래픽 장면(숫자 카운트업·체크리스트·지도 핀), AI 내레이션 → 제작 자산(mp4)
 * 을 만듭니다. 모든 장면·카드 하단에 "하이탑부동산 TEL 031-949-8969".
 *
 * 완료 표식은 카드 '대체텍스트' 칸에 "AUTO:v2;cards=6;mp4=<ID>;reel=<ID>;yt=<영상ID>" 형태 (300자 제한).
 * 쇼츠 제목·설명, 인스타 문구는 보드 화면이 카드 내용으로 바로 만들어 줍니다.
 */

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateText, ttsModelCandidates } from './gemini-models.mjs';
import {
  BRAND_NAME, BRAND_PHONE, blogImages, firstTitle,
  loadCanvas, drawFooter, roundRect, callBoardApi
} from './content-board-autopilot.mjs';

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const BLOG_LABEL = 'blog.naver.com/newpajucity';
const CHUNK = 524288; // Apps Script studioUploadChunk 크기와 동일

/* ==========================================================================
 * 표식
 * ========================================================================== */

export function parseAutoMark(card) {
  const raw = String(card?.['대체텍스트'] || '');
  if (!raw.startsWith('AUTO:')) return null;
  const out = {};
  raw.slice(5).split(';').forEach(kv => {
    const [k, v] = kv.split('=');
    if (k) out[k.trim()] = (v || '').trim();
  });
  return out;
}

export function cardNewsImages(card) {
  return (Array.isArray(card?.['이미지파일목록']) ? card['이미지파일목록'] : [])
    .filter(img => /^카드_/.test(String(img?.name || '')));
}

/* ==========================================================================
 * 1) 원고: 카드 문구 + 쇼츠 장면 (AI) / 실패 시 본문에서 뽑기
 * ========================================================================== */

function splitSentences(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/(?<=[.!?。])\s+|\n+/)
    .map(s => s.trim())
    .filter(s => s.length >= 12 && !/^(\d+[.)]|[-•])?\s*$/.test(s));
}

export function fallbackScript(card) {
  const title = firstTitle(card);
  const sents = splitSentences(card['본문']).slice(0, 12);
  const cards = [];
  for (let i = 0; i < 4; i++) {
    const a = sents[i * 2] || '', b = sents[i * 2 + 1] || '';
    if (!a) break;
    cards.push({ title: a.slice(0, 22), body: [a, b].filter(Boolean).join(' ').slice(0, 120) });
  }
  const scenes = cards.map(c => ({ type: 'photo', caption: [c.title.slice(0, 12), c.title.slice(12, 24)].filter(Boolean), narration: c.body.slice(0, 80) }));
  return {
    coverTop: '파주·운정 부동산 정보',
    coverTitle: [title.slice(0, 12), title.slice(12, 24)].filter(Boolean),
    cards,
    hook: { caption: [title.slice(0, 12), title.slice(12, 24)].filter(Boolean), narration: title },
    scenes,
    outro: '자세한 내용은 하이탑부동산 블로그에서 확인하세요.'
  };
}

/* 장면 정리 + 숫자 검증: 숫자 장면의 값은 본문에 실제로 있어야만 씀 (없으면 사진 장면으로) */
const squash = t => String(t || '').replace(/[\s,]/g, '');
export function cleanScene(sc, lines, card) {
  const base = { type: 'photo', caption: lines(sc?.caption), narration: String(sc?.narration || '').trim().slice(0, 90) };
  const body = squash(card?.['본문']);
  if (sc?.type === 'number' && sc.number) {
    const value = String(sc.number.value || '').trim().slice(0, 10);
    const unit = String(sc.number.unit || '').trim().slice(0, 8);
    const label = String(sc.number.label || '').trim().slice(0, 16);
    if (value && /\d/.test(value) && body.includes(squash(value + unit))) return { ...base, type: 'number', number: { value, unit, label } };
    return base;
  }
  if (sc?.type === 'list' && sc.list && Array.isArray(sc.list.items)) {
    const items = sc.list.items.map(x => String(x || '').trim().slice(0, 18)).filter(Boolean).slice(0, 3);
    if (items.length >= 2) return { ...base, type: 'list', list: { title: String(sc.list.title || '').trim().slice(0, 16), items } };
    return base;
  }
  if (sc?.type === 'pin' && sc.pin && String(sc.pin.to || '').trim()) {
    return { ...base, type: 'pin', pin: { from: String(sc.pin.from || '').trim().slice(0, 10), to: String(sc.pin.to || '').trim().slice(0, 10), label: String(sc.pin.label || '').trim().slice(0, 18) } };
  }
  return base;
}

export async function makeScript(card) {
  if (!GEMINI_API_KEY) return fallbackScript(card);
  const prompt = `너는 파주·운정 "하이탑부동산"(공인중개사 23년차)의 콘텐츠 편집자다.
아래 블로그 글을 바탕으로 (1) 인스타 카드뉴스와 (2) 30초 유튜브 쇼츠 원고를 만든다.
규칙: 글에 있는 사실만 쓴다. 숫자·날짜·법령은 글과 똑같이. 계획·구상 단계 사업은 "추진 중", "계획" 표현을 지킨다.
과장·투자권유("무조건", "대박", "확정 수익") 금지. 담백하고 믿음직한 말투.
AI 티 나는 문장 금지: 번역투("~에 있어서", "~을 통해", "~하는 것이 중요합니다"), 상투어("다양한", "살펴보겠습니다", "알아보겠습니다", "결론적으로"), 같은 끝말 반복, 기계적 나열. 중개사가 손님에게 말하듯 짧고 구체적으로 쓴다.

[블로그 제목] ${firstTitle(card)}
[블로그 본문]
${String(card['본문'] || '').slice(0, 6000)}

JSON만 반환:
{
  "coverTitle": ["표지 큰 제목 1줄(4~11자)", "2줄(4~11자)"],
  "cards": [ {"title": "카드 소제목(8~18자)", "body": "핵심 설명 2~3문장(60~110자)"} ] (정확히 4개),
  "hook": {"caption": ["첫 장면 큰 글자 1줄(4~10자)", "2줄(4~10자)"], "narration": "시청자를 붙잡는 첫 문장(25~40자)"},
  "scenes": [ 정확히 4개. 각 장면은 아래 중 하나. 모든 장면에 caption과 narration은 반드시 넣는다.
    {"type": "photo", "caption": ["화면 큰 글자 1줄(4~10자)", "2줄(0~10자)"], "narration": "읽을 문장(30~50자)"},
    {"type": "number", "caption": [...], "narration": "...", "number": {"value": "본문에 적힌 숫자 그대로(예: 1천, 40, 3.5)", "unit": "본문에 적힌 단위 그대로(예: 억 원, 년, %)", "label": "무엇의 숫자인지(4~12자)"}},
    {"type": "list", "caption": [...], "narration": "...", "list": {"title": "목록 제목(4~12자)", "items": ["항목(4~14자)", "항목", "항목"]}},
    {"type": "pin", "caption": [...], "narration": "...", "pin": {"from": "출발 지역(없으면 빈칸)", "to": "도착·대상 지역(2~8자)", "label": "무슨 변화인지(4~14자)"}}
  ] — 숫자가 핵심인 장면은 number, 조건·과제·체크포인트는 list, 지역 이동·위치는 pin, 나머지는 photo. number는 글에 실제로 나온 숫자만, 없으면 쓰지 말 것. 4개 중 photo는 1~2개만.
  "outro": "마무리 한 문장(25~40자, 하이탑부동산 블로그·상담 안내)"
}
첫 장면(hook) 규칙: 제목이 약속한 핵심을 첫 장면에서 바로 보여준다. 제목에 금액·숫자·지역·기한이 있으면 그 값을 hook.caption에 그대로 넣는다(글에 있는 값만).
"끝까지 보세요", "알려드릴게요"처럼 핵심을 뒤로 미루는 말, 답 없는 질문만 던지는 첫 장면은 금지.`;
  try {
    const data = await generateText(GEMINI_API_KEY, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.35 }
    }, { timeoutMs: 60000 });
    const raw = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const j = JSON.parse(raw);
    const lines = v => (Array.isArray(v) ? v : [v]).map(x => String(x || '').trim()).filter(Boolean).slice(0, 2).map(x => x.slice(0, 14));
    const cards = (j.cards || []).slice(0, 4).map(c => ({ title: String(c.title || '').trim().slice(0, 24), body: String(c.body || '').trim().slice(0, 140) })).filter(c => c.title && c.body);
    const scenes = (j.scenes || []).slice(0, 4).map(s => cleanScene(s, lines, card)).filter(s => s.caption.length && s.narration);
    if (cards.length < 3 || scenes.length < 3) throw new Error('원고가 너무 짧음');
    return {
      coverTop: '파주·운정 부동산 정보',
      coverTitle: lines(j.coverTitle).length ? lines(j.coverTitle) : fallbackScript(card).coverTitle,
      cards,
      hook: { caption: lines(j.hook?.caption), narration: String(j.hook?.narration || firstTitle(card)).slice(0, 70) },
      scenes,
      outro: String(j.outro || fallbackScript(card).outro).slice(0, 70)
    };
  } catch (err) {
    console.warn(`[파생] 원고 AI 실패 → 본문에서 뽑아 씀 (${err.message})`);
    return fallbackScript(card);
  }
}

/* ==========================================================================
 * 그리기 도우미
 * ========================================================================== */

const C = {
  ink: '#1F2421', ink2: '#3D4440', mist: '#7A817C', ivory: '#F7F4EE', line: '#E6E0D4',
  coral: '#FF7A59', coralSoft: '#FFE3D9', white: '#FFFFFF'
};

/** 한국어 줄바꿈: 띄어쓰기 우선, 너무 긴 낱말은 글자 단위로 자름 */
export function wrapText(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  const push = w => {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW) { cur = t; return; }
    if (cur) lines.push(cur);
    if (ctx.measureText(w).width <= maxW) { cur = w; return; }
    let piece = '';
    for (const ch of w) {
      if (ctx.measureText(piece + ch).width > maxW) { lines.push(piece); piece = ch; } else piece += ch;
    }
    cur = piece;
  };
  words.forEach(push);
  if (cur) lines.push(cur);
  return lines;
}

/** 블로그 사진(하단 상호 띠 포함)을 띠를 잘라내고 영역에 꽉 차게 그림 */
function drawPhotoCrop(ctx, img, x, y, w, h, zoom = 1, shiftY = 0) {
  const srcH = img.height * 0.9; // 하단 상호 띠(약 9.5%) 제외
  const scale = Math.max(w / img.width, h / srcH) * zoom;
  const sw = w / scale, sh = h / scale;
  const sx = (img.width - sw) / 2;
  const sy = Math.max(0, Math.min(srcH - sh, (srcH - sh) / 2 + shiftY * (srcH - sh)));
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/* ==========================================================================
 * 2) 카드뉴스 6장 (1080×1350)
 * ========================================================================== */

export async function renderCardNews(script, photos) {
  const { createCanvas, loadImage } = await loadCanvas();
  const W = 1080, H = 1350, barH = 116, pad = 84;
  const imgs = [];
  for (const p of photos) { try { imgs.push(await loadImage(p)); } catch { /* skip */ } }
  const out = [];
  const total = 2 + script.cards.length;

  const newCanvas = () => { const cv = createCanvas(W, H); return [cv, cv.getContext('2d')]; };
  const pageNo = (ctx, n, dark = false) => {
    ctx.font = '30px PretendardBold';
    ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.7)' : C.mist;
    ctx.fillText(`${n} / ${total}`, W - pad, 112);
  };

  // ① 표지
  {
    const [cv, ctx] = newCanvas();
    ctx.fillStyle = C.ivory; ctx.fillRect(0, 0, W, H);
    const photoH = Math.round(H * 0.56);
    if (imgs[0]) drawPhotoCrop(ctx, imgs[0], 0, 0, W, photoH);
    else { ctx.fillStyle = '#C9D6C5'; ctx.fillRect(0, 0, W, photoH); }
    const g = ctx.createLinearGradient(0, photoH - 220, 0, photoH);
    g.addColorStop(0, 'rgba(247,244,238,0)'); g.addColorStop(1, 'rgba(247,244,238,1)');
    ctx.fillStyle = g; ctx.fillRect(0, photoH - 220, W, 220);
    // 꼬리표
    ctx.font = '32px PretendardBold';
    const tag = script.coverTop;
    const tw = ctx.measureText(tag).width + 52;
    ctx.fillStyle = 'rgba(255,255,255,0.94)'; roundRect(ctx, pad - 10, 70, tw, 64, 32); ctx.fill();
    ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(tag, pad + 16, 103);
    // 제목
    let size = 112;
    const lines = script.coverTitle;
    const fits = s => { ctx.font = `${s}px PretendardXB`; return lines.every(l => ctx.measureText(l).width <= W - pad * 2); };
    while (size > 60 && !fits(size)) size -= 4;
    ctx.font = `${size}px PretendardXB`; ctx.textBaseline = 'alphabetic';
    const startY = photoH + 60 + size;
    lines.forEach((l, i) => {
      ctx.fillStyle = i === lines.length - 1 ? C.coral : C.ink;
      ctx.fillText(l, pad, startY + i * Math.round(size * 1.18));
    });
    ctx.font = '34px PretendardMed'; ctx.fillStyle = C.mist;
    ctx.fillText('옆으로 넘겨서 보세요 →', pad, H - barH - 60);
    drawFooter(ctx, W, H, barH);
    out.push(await cv.encode('jpeg', 90));
  }

  // ②~⑤ 본문 카드
  for (let i = 0; i < script.cards.length; i++) {
    const card = script.cards[i];
    const [cv, ctx] = newCanvas();
    ctx.fillStyle = C.ivory; ctx.fillRect(0, 0, W, H);
    pageNo(ctx, i + 2);
    // 번호
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '120px PretendardXB'; ctx.fillStyle = C.coral;
    ctx.fillText(String(i + 1).padStart(2, '0'), pad, 230);
    ctx.fillStyle = C.coral; ctx.fillRect(pad, 268, 96, 8);
    // 소제목
    ctx.font = '76px PretendardXB'; ctx.fillStyle = C.ink;
    const tLines = wrapText(ctx, card.title, W - pad * 2).slice(0, 3);
    let y = 400;
    tLines.forEach(l => { ctx.fillText(l, pad, y); y += 96; });
    // 설명
    y += 40;
    ctx.font = '46px PretendardMed'; ctx.fillStyle = C.ink2;
    const bLines = wrapText(ctx, card.body, W - pad * 2).slice(0, 7);
    bLines.forEach(l => { ctx.fillText(l, pad, y); y += 76; });
    // 작은 사진 띠 (있으면)
    const img = imgs[(i % Math.max(1, imgs.length - 1)) + 1] || imgs[0];
    const stripY = Math.max(y + 30, H - barH - 300);
    if (img && stripY < H - barH - 150) {
      ctx.save(); roundRect(ctx, pad, stripY, W - pad * 2, H - barH - 60 - stripY, 28); ctx.clip();
      drawPhotoCrop(ctx, img, pad, stripY, W - pad * 2, H - barH - 60 - stripY);
      ctx.restore();
    }
    drawFooter(ctx, W, H, barH);
    out.push(await cv.encode('jpeg', 90));
  }

  // ⑥ 마무리 (상담 안내)
  {
    const [cv, ctx] = newCanvas();
    ctx.fillStyle = C.ink; ctx.fillRect(0, 0, W, H);
    pageNo(ctx, total, true);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '40px PretendardBold'; ctx.fillStyle = C.coral;
    ctx.fillText('파주·운정 23년, 현장에서 답합니다', pad, 360);
    ctx.font = '96px PretendardXB'; ctx.fillStyle = C.white;
    ctx.fillText('궁금한 점은', pad, 500);
    ctx.fillText('편하게 물어보세요', pad, 616);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, pad, 720, W - pad * 2, 260, 32); ctx.fill();
    ctx.font = '44px PretendardBold'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(BRAND_NAME, pad + 48, 800);
    ctx.font = '92px PretendardXB'; ctx.fillStyle = C.white;
    ctx.fillText(BRAND_PHONE, pad + 48, 912);
    ctx.font = '38px PretendardMed'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(`자세한 글은 블로그에서 · ${BLOG_LABEL}`, pad, 1080);
    drawFooter(ctx, W, H, barH);
    out.push(await cv.encode('jpeg', 90));
  }
  return out;
}

/* ==========================================================================
 * 3) 쇼츠 (720×1280, 30fps) — 사진 + 큰 글자 모션 + AI 내레이션
 * ========================================================================== */

async function ttsPcm(text) {
  if (!GEMINI_API_KEY) return null;
  const models = await ttsModelCandidates(GEMINI_API_KEY);
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `차분하고 믿음직한 40대 여성 공인중개사 목소리로, 또박또박 자연스럽게 읽어 주세요:\n${text}` }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
          }
        }),
        signal: AbortSignal.timeout(120000)
      });
      if (!res.ok) throw new Error(`${model} HTTP ${res.status}`);
      const data = await res.json();
      const part = (data?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
      if (!part) throw new Error(`${model} 음성 없음`);
      const rate = Number((String(part.inlineData.mimeType || '').match(/rate=(\d+)/) || [])[1]) || 24000;
      console.log(`[쇼츠] 내레이션 모델: ${model}`);
      return { pcm: Buffer.from(part.inlineData.data, 'base64'), rate };
    } catch (err) {
      console.warn(`[쇼츠] 음성 모델 시도 실패: ${err.message}`);
    }
  }
  return null;
}

async function ffmpegPath() {
  const mod = await import('ffmpeg-static');
  return mod.default || mod;
}

function easeOut(t) { return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3); }

export async function makeVoice(script) {
  const text = [script.hook.narration, ...script.scenes.map(s => s.narration), script.outro].join(' ');
  return ttsPcm(text);
}

function fmtCount(target, t) {
  const m = String(target).match(/^([\d,]*\.?\d+)(.*)$/);
  if (!m) return target;
  const num = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num) || num < 10) return target; // 작은 숫자는 그대로 (팝 효과만)
  const dec = (m[1].split('.')[1] || '').length;
  const cur = num * easeOut(t);
  const str = cur.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return (m[1].includes(',') || num >= 1000 ? str : str.replace(/,/g, '')) + m[2];
}

/**
 * 모션그래픽 영상 — 사진 장면 + 인포그래픽 장면(숫자 카운트업·체크리스트·지도 핀) + 마무리
 * W×H: 쇼츠·클립 720×1280(9:16), 릴스 864×1080(4:5)
 */
export async function renderMotion(script, photos, { W = 720, H = 1280, voice = null } = {}) {
  const { createCanvas, loadImage } = await loadCanvas();
  const FPS = 30;
  const u = W / 720;                       // 글자 크기 기준
  const barH = Math.round(H * 0.081);
  const imgs = [];
  for (const p of photos) { try { imgs.push(await loadImage(p)); } catch { /* skip */ } }

  const scenes = [
    { type: 'photo', caption: script.hook.caption.length ? script.hook.caption : script.coverTitle, narration: script.hook.narration, hook: true },
    ...script.scenes,
    { type: 'outro', caption: [], narration: script.outro }
  ];
  const chars = scenes.map(s => Math.max(8, s.narration.replace(/\s/g, '').length));
  const sumChars = chars.reduce((a, b) => a + b, 0);
  const audioSec = voice ? voice.pcm.length / 2 / voice.rate : 0;
  const totalSec = voice ? Math.min(58, audioSec + 0.8) : Math.min(40, scenes.length * 4.5);
  const durs = chars.map(c => Math.max(2.6, (c / sumChars) * totalSec));
  const k = totalSec / durs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < durs.length; i++) durs[i] *= k;
  const starts = durs.map((_, i) => durs.slice(0, i).reduce((a, b) => a + b, 0));
  const frames = Math.round(totalSec * FPS);

  const dir = mkdtempSync(path.join(tmpdir(), 'hitop-motion-'));
  const outFile = path.join(dir, 'motion.mp4');
  const args = ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-'];
  if (voice) {
    const pcmFile = path.join(dir, 'voice.pcm');
    writeFileSync(pcmFile, voice.pcm);
    args.push('-f', 's16le', '-ar', String(voice.rate), '-ac', '1', '-i', pcmFile);
  } else {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=24000');
  }
  args.push('-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-t', totalSec.toFixed(2), '-movflags', '+faststart', outFile);
  const proc = spawn(await ffmpegPath(), args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let errLog = '';
  proc.stderr.on('data', d => { errLog = (errLog + d).slice(-2000); });
  const done = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg 실패: ' + errLog.slice(-300)))));
  const write = buf => new Promise(resolve => { if (proc.stdin.write(buf)) resolve(); else proc.stdin.once('drain', resolve); });

  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const pad = Math.round(45 * u);

  const tag = () => {
    ctx.font = `${Math.round(26 * u)}px PretendardBold`;
    const label = '파주·운정 부동산 정보';
    const tw = ctx.measureText(label).width + 40 * u, th = 52 * u, ty = H * 0.07;
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; roundRect(ctx, pad - 5 * u, ty, tw, th, th / 2); ctx.fill();
    ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, pad + 15 * u, ty + th / 2 + 1);
  };
  const darkBg = (si, p) => {
    ctx.fillStyle = '#1C211F'; ctx.fillRect(0, 0, W, H);
    const img = imgs.length ? imgs[si % imgs.length] : null;
    if (img) { ctx.globalAlpha = 0.22; drawPhotoCrop(ctx, img, 0, 0, W, H, 1.08 + 0.05 * p); ctx.globalAlpha = 1; }
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(28,33,31,0.55)'); g.addColorStop(1, 'rgba(28,33,31,0.92)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  };
  const subtitle = sc => {
    ctx.font = `${Math.round(30 * u)}px PretendardMed`; ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const sub = wrapText(ctx, sc.narration, W - pad * 2).slice(0, 3);
    const lh = 42 * u, y0 = H - barH - 40 * u - (sub.length - 1) * lh;
    sub.forEach((l, i) => ctx.fillText(l, pad, y0 + i * lh));
  };
  const bigCaption = (sc, lt, yBottom, hook) => {
    const lines = sc.caption;
    let size = (hook ? 96 : 84) * u;
    // 글자 한 자씩 그릴 때의 폭(첫 장면용)도 함께 재서 화면 밖으로 나가지 않게 한다
    const charW = l => [...l].reduce((s, ch) => s + ctx.measureText(ch).width, 0);
    const fits = sz => { ctx.font = `${sz}px PretendardXB`; return lines.every(l => Math.max(ctx.measureText(l).width, hook ? charW(l) : 0) <= W - pad * 2); };
    while (size > 46 * u && !fits(size)) size -= 4;
    ctx.font = `${size}px PretendardXB`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const gap = Math.round(size * 1.2);
    const baseY = yBottom - (lines.length - 1) * gap;
    if (hook) {
      // 첫 장면: 글자가 한 자씩 아래에서 튀어오르며 나타남(Split Letters)
      lines.forEach((l, i) => {
        ctx.fillStyle = i === lines.length - 1 ? '#FFD9C9' : C.white;
        ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 16;
        let x = pad;
        [...l].forEach((ch, j) => {
          const a = easeOut((lt - i * 0.25 - j * 0.045) / 0.32);
          if (a > 0) { ctx.globalAlpha = a; ctx.fillText(ch, x, baseY + i * gap + (1 - a) * 34 * u); }
          x += ctx.measureText(ch).width;
        });
      });
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      return;
    }
    lines.forEach((l, i) => {
      const a = easeOut((lt - i * 0.12) / 0.45);
      ctx.globalAlpha = a; ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 16;
      ctx.fillStyle = (hook && i === lines.length - 1) || (!hook && i === 0) ? '#FFD9C9' : C.white;
      ctx.fillText(l, pad, baseY + i * gap + (1 - a) * 40);
    });
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
  };

  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    let si = starts.findIndex((st, i) => t >= st && t < st + durs[i]);
    if (si < 0) si = scenes.length - 1;
    const sc = scenes[si], lt = t - starts[si], p = lt / durs[si];
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;

    if (sc.type === 'outro') {
      ctx.fillStyle = C.ink; ctx.fillRect(0, 0, W, H);
      const a = easeOut(lt / 0.6);
      ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const cy = H * 0.42;
      ctx.font = `${Math.round(34 * u)}px PretendardBold`; ctx.fillStyle = C.coral;
      ctx.fillText('파주·운정 23년, 현장에서 답합니다', W / 2, cy - 110 * u);
      ctx.font = `${Math.round(76 * u)}px PretendardXB`; ctx.fillStyle = C.white;
      ctx.fillText(BRAND_NAME, W / 2, cy + (1 - a) * 20);
      ctx.font = `${Math.round(64 * u)}px PretendardXB`;
      ctx.fillText(BRAND_PHONE, W / 2, cy + 100 * u + (1 - a) * 20);
      ctx.font = `${Math.round(30 * u)}px PretendardMed`; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText('자세한 글은 네이버 블로그에서', W / 2, cy + 200 * u);
      ctx.fillText(BLOG_LABEL, W / 2, cy + 246 * u);
      ctx.globalAlpha = 1;
    } else if (sc.type === 'number') {
      darkBg(si, p); tag();
      const n = sc.number, cy = H * 0.42;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const pop = easeOut(lt / 0.5);
      const valueTxt = fmtCount(n.value, Math.min(1, lt / 1.3));
      let size = 190 * u;
      ctx.font = `${size}px PretendardXB`;
      const unitSize = 64 * u;
      const measure = () => { ctx.font = `${size}px PretendardXB`; const vw = ctx.measureText(n.value).width; ctx.font = `${unitSize}px PretendardXB`; return vw + 12 * u + ctx.measureText(n.unit).width; };
      while (size > 80 * u && measure() > W - pad * 2) size -= 6;
      const total = measure();
      ctx.font = `${Math.round(40 * u)}px PretendardBold`; ctx.fillStyle = C.coral; ctx.textAlign = 'center';
      ctx.globalAlpha = easeOut(lt / 0.4);
      ctx.fillText(n.label, W / 2, cy - size * 0.78 - 34 * u);
      ctx.globalAlpha = 1;
      ctx.save(); ctx.translate(W / 2, cy); ctx.scale(0.8 + 0.2 * pop, 0.8 + 0.2 * pop);
      ctx.globalAlpha = pop; ctx.textAlign = 'left';
      ctx.font = `${size}px PretendardXB`; ctx.fillStyle = C.white;
      const vwFinal = ctx.measureText(n.value).width;
      ctx.textAlign = 'right'; ctx.fillText(valueTxt, -total / 2 + vwFinal, 0);
      ctx.textAlign = 'left'; ctx.font = `${unitSize}px PretendardXB`; ctx.fillStyle = '#FFD9C9';
      ctx.fillText(n.unit, -total / 2 + vwFinal + 12 * u, 0);
      ctx.restore();
      // 밑줄 그려짐
      ctx.globalAlpha = 1; ctx.fillStyle = C.coral;
      const lw = (W - pad * 4) * easeOut((lt - 0.3) / 0.8);
      ctx.fillRect((W - lw) / 2, cy + 40 * u, Math.max(0, lw), 6 * u);
      ctx.font = `${Math.round(44 * u)}px PretendardXB`; ctx.fillStyle = C.white; ctx.textAlign = 'center';
      ctx.globalAlpha = easeOut((lt - 0.6) / 0.5);
      ctx.fillText(sc.caption.join(' '), W / 2, cy + 130 * u);
      ctx.globalAlpha = 1;
      subtitle(sc);
    } else if (sc.type === 'list') {
      darkBg(si, p); tag();
      const L = sc.list;
      let y = Math.max(H * 0.2, 0.07 * H + 52 * u + 110 * u);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = easeOut(lt / 0.4);
      ctx.font = `${Math.round(58 * u)}px PretendardXB`; ctx.fillStyle = C.white;
      ctx.fillText(L.title || sc.caption.join(' '), pad, y);
      ctx.fillStyle = C.coral; ctx.fillRect(pad, y + 22 * u, 90 * u, 7 * u);
      y += 90 * u;
      const rowH = Math.min(150 * u, (H - barH - 170 * u - y) / 3);
      L.items.forEach((item, i) => {
        const a = easeOut((lt - 0.35 - i * 0.35) / 0.45);
        if (a <= 0) return;
        const yy = y + i * rowH;
        ctx.globalAlpha = a;
        const x = pad + (1 - a) * 60 * u;
        ctx.fillStyle = 'rgba(255,255,255,0.1)'; roundRect(ctx, x, yy, W - pad * 2, rowH - 22 * u, 22 * u); ctx.fill();
        const r = 26 * u, cx = x + 30 * u + r, cyy = yy + (rowH - 22 * u) / 2;
        ctx.fillStyle = C.coral; ctx.beginPath(); ctx.arc(cx, cyy, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = C.white; ctx.lineWidth = 6 * u; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(cx - 11 * u, cyy); ctx.lineTo(cx - 3 * u, cyy + 9 * u); ctx.lineTo(cx + 12 * u, cyy - 9 * u); ctx.stroke();
        ctx.font = `${Math.round(44 * u)}px PretendardBold`; ctx.fillStyle = C.white; ctx.textBaseline = 'middle';
        ctx.fillText(item, cx + r + 28 * u, cyy + 2);
        ctx.textBaseline = 'alphabetic';
      });
      ctx.globalAlpha = 1;
      subtitle(sc);
    } else if (sc.type === 'pin') {
      darkBg(si, p); tag();
      const P = sc.pin;
      const mapX = pad, mapY = H * 0.17, mapW = W - pad * 2, mapH = Math.min(W - pad * 2, H * 0.44);
      ctx.save(); roundRect(ctx, mapX, mapY, mapW, mapH, 30 * u); ctx.clip();
      ctx.fillStyle = '#26302C'; ctx.fillRect(mapX, mapY, mapW, mapH);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 2;
      for (let gx = mapX; gx < mapX + mapW; gx += 60 * u) { ctx.beginPath(); ctx.moveTo(gx, mapY); ctx.lineTo(gx, mapY + mapH); ctx.stroke(); }
      for (let gy = mapY; gy < mapY + mapH; gy += 60 * u) { ctx.beginPath(); ctx.moveTo(mapX, gy); ctx.lineTo(mapX + mapW, gy); ctx.stroke(); }
      ctx.restore();
      const to = { x: mapX + mapW * (P.from ? 0.7 : 0.5), y: mapY + mapH * (P.from ? 0.32 : 0.48) };
      const from = { x: mapX + mapW * 0.28, y: mapY + mapH * 0.7 };
      const drawPin = (pt, label, a, main) => {
        if (a <= 0) return;
        const drop = (1 - a) * 60 * u, r = (main ? 30 : 22) * u;
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = main ? C.coral : '#9AA39E';
        ctx.beginPath(); ctx.arc(pt.x, pt.y - r * 1.6 - drop, r, Math.PI, 0); ctx.lineTo(pt.x, pt.y - drop); ctx.closePath(); ctx.fill();
        ctx.fillStyle = C.white; ctx.beginPath(); ctx.arc(pt.x, pt.y - r * 1.6 - drop, r * 0.4, 0, Math.PI * 2); ctx.fill();
        ctx.font = `${Math.round((main ? 42 : 34) * u)}px PretendardXB`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = C.white; ctx.fillText(label, pt.x, pt.y + 48 * u - drop);
        ctx.globalAlpha = 1;
      };
      if (P.from) {
        drawPin(from, P.from, easeOut(lt / 0.5), false);
        const prog = Math.max(0, Math.min(1, (lt - 0.5) / 1.0));
        ctx.strokeStyle = C.coral; ctx.lineWidth = 6 * u; ctx.setLineDash([16 * u, 12 * u]);
        ctx.beginPath();
        const cxq = (from.x + to.x) / 2, cyq = Math.min(from.y, to.y) - 80 * u;
        for (let s2 = 0; s2 <= prog; s2 += 0.02) {
          const x = (1 - s2) * (1 - s2) * from.x + 2 * (1 - s2) * s2 * cxq + s2 * s2 * to.x;
          const y = (1 - s2) * (1 - s2) * (from.y - 40 * u) + 2 * (1 - s2) * s2 * cyq + s2 * s2 * (to.y - 40 * u);
          if (s2 === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke(); ctx.setLineDash([]);
        drawPin(to, P.to, easeOut((lt - 1.3) / 0.5), true);
      } else {
        drawPin(to, P.to, easeOut(lt / 0.6), true);
      }
      ctx.font = `${Math.round(52 * u)}px PretendardXB`; ctx.textAlign = 'left'; ctx.fillStyle = C.white;
      ctx.globalAlpha = easeOut((lt - 0.8) / 0.5);
      const lab = wrapText(ctx, P.label || sc.caption.join(' '), W - pad * 2).slice(0, 2);
      lab.forEach((l, i) => ctx.fillText(l, pad, mapY + mapH + 90 * u + i * 66 * u));
      ctx.globalAlpha = 1;
      subtitle(sc);
    } else {
      const img = imgs.length ? imgs[si % imgs.length] : null;
      if (img) drawPhotoCrop(ctx, img, 0, 0, W, H, 1.0 + 0.1 * p, si % 2 ? 0.2 - 0.4 * p : -0.2 + 0.4 * p);
      else { ctx.fillStyle = '#556B5D'; ctx.fillRect(0, 0, W, H); }
      const g = ctx.createLinearGradient(0, H * 0.35, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0.78)');
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.35, W, H * 0.65);
      tag();
      bigCaption(sc, lt, H - barH - 210 * u, sc.hook);
      subtitle(sc);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(0, 0, W, 8 * u);
    ctx.fillStyle = C.coral; ctx.fillRect(0, 0, W * (t / totalSec), 8 * u);
    drawFooter(ctx, W, H, barH);
    await write(Buffer.from(ctx.getImageData(0, 0, W, H).data.buffer));
  }
  proc.stdin.end();
  await done;
  const mp4 = readFileSync(outFile);
  rmSync(dir, { recursive: true, force: true });
  return { mp4, seconds: totalSec, voiced: Boolean(voice) };
}

/** 예전 이름 호환: 쇼츠(9:16) */
export async function renderShorts(script, photos, { withVoice = true } = {}) {
  const voice = withVoice ? await makeVoice(script) : null;
  return renderMotion(script, photos, { W: 720, H: 1280, voice });
}

/* ==========================================================================
 * 4) 보드에 올리기
 * ========================================================================== */

async function fetchBoardImage(fileId) {
  const r = await callBoardApi('getImage', { fileId }, 60000);
  const m = String(r.dataUrl || '').match(/^data:[^;]+;base64,(.+)$/);
  if (!m) throw new Error('사진 데이터 없음');
  return Buffer.from(m[1], 'base64');
}

async function uploadMp4(cardId, mp4, fileName = '쇼츠.mp4') {
  const uploadKey = createHash('sha256').update(mp4).digest('hex');
  const start = await callBoardApi('studioUploadStart', {
    id: cardId, size: mp4.length, mimeType: 'video/mp4', kind: 'output',
    projectId: 'autopilot-shorts', fileName, uploadKey
  }, 60000);
  const step = Number(start.chunkBytes) || CHUNK;
  for (let i = 0; i * step < mp4.length; i++) {
    await callBoardApi('studioUploadChunk', {
      id: cardId, uploadId: start.uploadId, index: i,
      data: mp4.subarray(i * step, (i + 1) * step).toString('base64')
    }, 90000);
  }
  const fin = await callBoardApi('studioUploadFinish', { id: cardId, uploadId: start.uploadId }, 180000);
  return fin.asset?.fileId || '';
}

export async function stepDerivatives(picks, { dryRun = false } = {}) {
  // v2: 쇼츠(인포그래픽 모션) + 릴스 4:5. 예전(v1) 카드는 카드뉴스는 두고 영상만 새로 만듦
  const targets = picks.filter(c => {
    if (c['초안상태'] !== '완료' || !String(c['본문'] || '').trim() || blogImages(c).length === 0) return false;
    const mk = parseAutoMark(c);
    return !mk || !('v2' in mk);
  });
  for (const card of targets) {
    console.log(`[파생] "${card['소재제목']}" 카드뉴스·쇼츠·릴스 제작`);
    if (dryRun) continue;
    const prev = parseAutoMark(card) || {};
    const photos = [];
    // 썸네일(제목 글자가 박힌 사진)은 빼고 본문 사진만 사용, 본문 사진이 없을 때만 썸네일
    const bodyImgs = blogImages(card).filter(img => !/썸네일/.test(String(img.name || '')));
    for (const img of (bodyImgs.length ? bodyImgs : blogImages(card))) {
      try { photos.push(await fetchBoardImage(img.fileId)); } catch (err) { console.warn(`  사진 불러오기 실패: ${err.message}`); }
    }
    const script = await makeScript(card);
    console.log(`  장면: ${script.scenes.map(s => s.type).join(', ')}`);

    let cardCount = cardNewsImages(card).length;
    if (!cardCount) {
      try {
        const jpgs = await renderCardNews(script, photos);
        for (let i = 0; i < jpgs.length; i++) {
          await callBoardApi('uploadImage', {
            id: card.id, fileName: `카드_${String(i + 1).padStart(2, '0')}.jpg`, mimeType: 'image/jpeg',
            base64Data: Buffer.from(jpgs[i]).toString('base64')
          }, 90000);
          cardCount++;
        }
        console.log(`  ✓ 카드뉴스 ${cardCount}장`);
      } catch (err) {
        console.warn(`  ✗ 카드뉴스 실패: ${err.message}`);
      }
    }

    const voice = await makeVoice(script);
    let mp4Id = '', reelId = '';
    try {
      const r = await renderMotion(script, photos, { W: 720, H: 1280, voice });
      console.log(`  쇼츠 렌더 (${r.seconds.toFixed(1)}초, ${(r.mp4.length / 1048576).toFixed(1)}MB, 내레이션 ${r.voiced ? '있음' : '없음'})`);
      mp4Id = await uploadMp4(card.id, r.mp4, '쇼츠_9x16.mp4');
      console.log('  ✓ 쇼츠·클립 저장');
    } catch (err) {
      console.warn(`  ✗ 쇼츠 실패: ${err.message}`);
    }
    try {
      const r = await renderMotion(script, photos, { W: 864, H: 1080, voice });
      console.log(`  릴스 렌더 (${r.seconds.toFixed(1)}초, ${(r.mp4.length / 1048576).toFixed(1)}MB)`);
      reelId = await uploadMp4(card.id, r.mp4, '릴스_4x5.mp4');
      console.log('  ✓ 인스타·페북 릴스 저장');
    } catch (err) {
      console.warn(`  ✗ 릴스 실패: ${err.message}`);
    }

    if (cardCount || mp4Id || reelId) {
      const parts = ['AUTO:v2', `cards=${cardCount}`, `mp4=${mp4Id || prev.mp4 || ''}`, `reel=${reelId}`];
      if (prev.yt) parts.push(`yt=${prev.yt}`);
      await callBoardApi('update', { id: card.id, '대체텍스트': parts.join(';').slice(0, 300) });
    }
  }
}
