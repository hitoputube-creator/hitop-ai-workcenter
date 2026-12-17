/**
 * 하이탑 콘텐츠 보드 · 오늘의 글 → 카드뉴스 + 유튜브 쇼츠 자동 제작
 * ---------------------------------------------------------------------------
 * 블로그 사진까지 붙은 '오늘의 글'에서 같은 내용으로
 *   - 카드뉴스 6장 (인스타 4:5, 1080×1350)  → 카드에 '카드_01.jpg'… 로 첨부
 *   - 쇼츠 영상 (9:16, 720×1280, 약 30초, AI 내레이션) → 제작 자산(mp4)으로 저장
 * 을 만듭니다. 모든 장면·카드 하단에 "하이탑부동산 TEL 031-949-8969".
 *
 * 완료 표식은 카드 '대체텍스트' 칸에 "AUTO:v1;cards=6;mp4=<파일ID>" 형태로 남깁니다 (300자 제한).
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
  const scenes = cards.map(c => ({ caption: [c.title.slice(0, 12), c.title.slice(12, 24)].filter(Boolean), narration: c.body.slice(0, 80) }));
  return {
    coverTop: '파주·운정 부동산 정보',
    coverTitle: [title.slice(0, 12), title.slice(12, 24)].filter(Boolean),
    cards,
    hook: { caption: [title.slice(0, 12), title.slice(12, 24)].filter(Boolean), narration: title },
    scenes,
    outro: '자세한 내용은 하이탑부동산 블로그에서 확인하세요.'
  };
}

export async function makeScript(card) {
  if (!GEMINI_API_KEY) return fallbackScript(card);
  const prompt = `너는 파주·운정 "하이탑부동산"(공인중개사 23년차)의 콘텐츠 편집자다.
아래 블로그 글을 바탕으로 (1) 인스타 카드뉴스와 (2) 30초 유튜브 쇼츠 원고를 만든다.
규칙: 글에 있는 사실만 쓴다. 숫자·날짜·법령은 글과 똑같이. 계획·구상 단계 사업은 "추진 중", "계획" 표현을 지킨다.
과장·투자권유("무조건", "대박", "확정 수익") 금지. 담백하고 믿음직한 말투.

[블로그 제목] ${firstTitle(card)}
[블로그 본문]
${String(card['본문'] || '').slice(0, 6000)}

JSON만 반환:
{
  "coverTitle": ["표지 큰 제목 1줄(4~11자)", "2줄(4~11자)"],
  "cards": [ {"title": "카드 소제목(8~18자)", "body": "핵심 설명 2~3문장(60~110자)"} ] (정확히 4개),
  "hook": {"caption": ["첫 장면 큰 글자 1줄(4~10자)", "2줄(4~10자)"], "narration": "시청자를 붙잡는 첫 문장(25~40자)"},
  "scenes": [ {"caption": ["화면 큰 글자 1줄(4~10자)", "2줄(0~10자)"], "narration": "읽을 문장(35~60자)"} ] (정확히 4개),
  "outro": "마무리 한 문장(25~40자, 하이탑부동산 블로그·상담 안내)"
}`;
  try {
    const data = await generateText(GEMINI_API_KEY, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.35 }
    }, { timeoutMs: 60000 });
    const raw = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const j = JSON.parse(raw);
    const lines = v => (Array.isArray(v) ? v : [v]).map(x => String(x || '').trim()).filter(Boolean).slice(0, 2).map(x => x.slice(0, 14));
    const cards = (j.cards || []).slice(0, 4).map(c => ({ title: String(c.title || '').trim().slice(0, 24), body: String(c.body || '').trim().slice(0, 140) })).filter(c => c.title && c.body);
    const scenes = (j.scenes || []).slice(0, 4).map(s => ({ caption: lines(s.caption), narration: String(s.narration || '').trim().slice(0, 90) })).filter(s => s.caption.length && s.narration);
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

export async function renderShorts(script, photos, { withVoice = true } = {}) {
  const { createCanvas, loadImage } = await loadCanvas();
  const W = 720, H = 1280, FPS = 30, barH = 104;
  const imgs = [];
  for (const p of photos) { try { imgs.push(await loadImage(p)); } catch { /* skip */ } }

  const scenes = [
    { caption: script.hook.caption.length ? script.hook.caption : script.coverTitle, narration: script.hook.narration, hook: true },
    ...script.scenes,
    { caption: [], narration: script.outro, outro: true }
  ];

  // 내레이션 → 장면 길이
  const fullText = scenes.map(s => s.narration).join(' ');
  const voice = withVoice ? await ttsPcm(fullText) : null;
  const chars = scenes.map(s => Math.max(8, s.narration.replace(/\s/g, '').length));
  const sumChars = chars.reduce((a, b) => a + b, 0);
  const audioSec = voice ? voice.pcm.length / 2 / voice.rate : 0;
  const totalSec = voice ? Math.min(58, audioSec + 0.8) : Math.min(40, scenes.length * 4.5);
  const durs = chars.map(c => Math.max(2.6, (c / sumChars) * totalSec));
  const scale = totalSec / durs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < durs.length; i++) durs[i] *= scale;
  const starts = durs.map((_, i) => durs.slice(0, i).reduce((a, b) => a + b, 0));
  const frames = Math.round(totalSec * FPS);

  const dir = mkdtempSync(path.join(tmpdir(), 'hitop-shorts-'));
  const outFile = path.join(dir, 'shorts.mp4');
  const ff = await ffmpegPath();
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
  const proc = spawn(ff, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let errLog = '';
  proc.stderr.on('data', d => { errLog = (errLog + d).slice(-2000); });
  const done = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg 실패: ' + errLog.slice(-300)))));

  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');

  const write = buf => new Promise(resolve => { if (proc.stdin.write(buf)) resolve(); else proc.stdin.once('drain', resolve); });

  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    let si = starts.findIndex((s, i) => t >= s && t < s + durs[i]);
    if (si < 0) si = scenes.length - 1;
    const sc = scenes[si];
    const lt = t - starts[si];
    const p = lt / durs[si];

    if (sc.outro) {
      ctx.fillStyle = C.ink; ctx.fillRect(0, 0, W, H);
      const a = easeOut(lt / 0.6);
      ctx.globalAlpha = a;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = '34px PretendardBold'; ctx.fillStyle = C.coral;
      ctx.fillText('파주·운정 23년, 현장에서 답합니다', W / 2, 470);
      ctx.font = '76px PretendardXB'; ctx.fillStyle = C.white;
      ctx.fillText(BRAND_NAME, W / 2, 580 + (1 - a) * 20);
      ctx.font = '64px PretendardXB';
      ctx.fillText(BRAND_PHONE, W / 2, 680 + (1 - a) * 20);
      ctx.font = '30px PretendardMed'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText('자세한 글은 네이버 블로그에서', W / 2, 780);
      ctx.fillText(BLOG_LABEL, W / 2, 826);
      ctx.globalAlpha = 1;
    } else {
      const img = imgs.length ? imgs[si % imgs.length] : null;
      if (img) drawPhotoCrop(ctx, img, 0, 0, W, H, 1.0 + 0.1 * p, si % 2 ? 0.2 - 0.4 * p : -0.2 + 0.4 * p);
      else { ctx.fillStyle = '#556B5D'; ctx.fillRect(0, 0, W, H); }
      // 가독성 그라데이션
      const g = ctx.createLinearGradient(0, H * 0.35, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0.78)');
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.35, W, H * 0.65);
      // 위쪽 꼬리표
      ctx.font = '26px PretendardBold';
      const tag = '파주·운정 부동산 정보';
      const tw = ctx.measureText(tag).width + 40;
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; roundRect(ctx, 40, 90, tw, 52, 26); ctx.fill();
      ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(tag, 60, 117);
      // 큰 글자 (아래에서 올라오며 등장)
      const lines = sc.caption;
      let size = sc.hook ? 96 : 84;
      const fits = s => { ctx.font = `${s}px PretendardXB`; return lines.every(l => ctx.measureText(l).width <= W - 90); };
      while (size > 46 && !fits(size)) size -= 4;
      ctx.font = `${size}px PretendardXB`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      const gap = Math.round(size * 1.2);
      const baseY = H - barH - 210 - (lines.length - 1) * gap;
      lines.forEach((l, i) => {
        const a = easeOut((lt - i * 0.12) / 0.45);
        ctx.globalAlpha = a;
        ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 16;
        ctx.fillStyle = (sc.hook && i === lines.length - 1) || (!sc.hook && i === 0) ? '#FFD9C9' : C.white;
        ctx.fillText(l, 45, baseY + i * gap + (1 - a) * 40);
      });
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      // 자막(내레이션 문장)
      ctx.font = '30px PretendardMed'; ctx.fillStyle = 'rgba(255,255,255,0.88)';
      const sub = wrapText(ctx, sc.narration, W - 90).slice(0, 3);
      sub.forEach((l, i) => ctx.fillText(l, 45, H - barH - 120 + i * 42 - (sub.length - 1) * 20));
    }
    // 진행 막대
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(0, 0, W, 8);
    ctx.fillStyle = C.coral; ctx.fillRect(0, 0, W * (t / totalSec), 8);
    drawFooter(ctx, W, H, barH);

    await write(Buffer.from(ctx.getImageData(0, 0, W, H).data.buffer));
  }
  proc.stdin.end();
  await done;
  const mp4 = readFileSync(outFile);
  rmSync(dir, { recursive: true, force: true });
  return { mp4, seconds: totalSec, voiced: Boolean(voice) };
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

async function uploadMp4(cardId, mp4) {
  const uploadKey = createHash('sha256').update(mp4).digest('hex');
  const start = await callBoardApi('studioUploadStart', {
    id: cardId, size: mp4.length, mimeType: 'video/mp4', kind: 'output',
    projectId: 'autopilot-shorts', fileName: '쇼츠.mp4', uploadKey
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
  const targets = picks.filter(c =>
    c['초안상태'] === '완료' && String(c['본문'] || '').trim() &&
    blogImages(c).length > 0 && !parseAutoMark(c)
  );
  for (const card of targets) {
    console.log(`[파생] "${card['소재제목']}" 카드뉴스·쇼츠 제작`);
    if (dryRun) continue;
    const photos = [];
    for (const img of blogImages(card).slice(1).concat(blogImages(card).slice(0, 1))) {
      try { photos.push(await fetchBoardImage(img.fileId)); } catch (err) { console.warn(`  사진 불러오기 실패: ${err.message}`); }
    }
    const script = await makeScript(card);

    let cardCount = 0;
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

    let mp4Id = '';
    try {
      const { mp4, seconds, voiced } = await renderShorts(script, photos);
      console.log(`  쇼츠 렌더 완료 (${seconds.toFixed(1)}초, ${(mp4.length / 1048576).toFixed(1)}MB, 내레이션 ${voiced ? '있음' : '없음'})`);
      mp4Id = await uploadMp4(card.id, mp4);
      console.log(`  ✓ 쇼츠 저장`);
    } catch (err) {
      console.warn(`  ✗ 쇼츠 실패: ${err.message}`);
    }

    if (cardCount || mp4Id) {
      await callBoardApi('update', { id: card.id, '대체텍스트': `AUTO:v1;cards=${cardCount};mp4=${mp4Id}` });
    }
  }
}
