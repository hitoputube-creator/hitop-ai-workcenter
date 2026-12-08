/* HiTop Content Board · 인포그래픽 · 모션 · 노트북LM · 주제 기록 (v1)
 * - 한글은 AI 그림이 아니라 코드(캔버스)로 그립니다. 글꼴: 페이퍼로지
 * - 결과물은 카드 드라이브 폴더에 저장(기존 studioUpload* 사용)하고, 목록은 Supabase content_media 에 남깁니다.
 * - 주제 기록은 Supabase content_topic_log 에 저장합니다. (Apps Script 재배포 불필요)
 */
(() => {
'use strict';
const B = () => window.HitopContentBoardStudioBridge;
const SB = () => (typeof hitopWcAuthClient !== 'undefined' ? hitopWcAuthClient : null);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const uid = () => crypto.randomUUID?.() || ('m-' + Date.now() + '-' + Math.random().toString(36).slice(2));
const BRAND = { name: '하이탑부동산', phone: '031-949-8969', blog: 'blog.naver.com/newpajucity' };
const PARTS = ['법률세금', '통계', '개발교통', '매물', 'AI·도구', '로망드림', '기타'];
const PLATFORMS = ['블로그', '홈페이지', '네이버카페', '유튜브', '인스타', '스레드', '페이스북', '네이버클립'];
const C = { navy: '#102747', deep: '#081840', orange: '#ED7C36', ivory: '#FFFAF0', gold: '#F6C991', mist: '#5B6478' };

let card = null, deck = null, mode = 'info', bgImg = null, bgName = '', playing = 0, lastVideo = null, lastPng = null, busy = false, savedVideoUrl = '', bgFileId = '', draftDirty = false, slideImgs = [];
const slideMode = () => !!(deck && Array.isArray(deck.slides) && deck.slides.length && slideImgs.length === deck.slides.length);

/* ───────────── 공통 ───────────── */
function toast(msg, err) { const el = $('cmStatus'); if (el) { el.textContent = msg; el.classList.toggle('err', !!err); } }
async function fonts() {
  if (!document.fonts) return;
  await document.fonts.load('800 80px Paperlogy', '하이탑부동산 가나다 031');
  await document.fonts.load('500 40px Paperlogy', '한글');
  await document.fonts.ready;
}
const flat = s => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { s = flat(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function deckFromCard(c) {
  const d = { title: flat(c['소재제목']), subtitle: '', points: [], source: '', date: today(), style: 'steps', part: guessPart(c), textInImage: false, layout: 'overlay' };
  let saved = null;
  try { const raw = c['제작데이터']; const p = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw; saved = p && (p.project || p); } catch (e) {}
  if (saved && Array.isArray(saved.slides) && saved.slides.length) {
    const cover = saved.slides.find(s => s.kind === 'cover') || saved.slides[0];
    d.title = flat(cover.title) || d.title; d.subtitle = clip(cover.subtitle, 70); d.source = saved.source || '';
    d.points = saved.slides.filter(s => s.kind === 'core' || s.kind === 'caution').slice(0, 5).map(s => ({ head: clip(s.title, 26), body: clip(s.subtitle, 70) }));
  }
  if (!d.points.length) {
    const lines = String(c['확인포인트'] || '').split('\n').map(l => l.replace(/^[\s\-•·*\d.)■▶✔]+/, '').trim()).filter(l => l.length > 3);
    let src = lines;
    if (src.length < 3) src = String(c['본문'] || '').split('\n').map(l => l.replace(/^[#\s\-•·*■▶✔]+/, '').trim()).filter(l => l.length > 8 && l.length < 140);
    d.points = src.slice(0, 5).map(l => { const m = l.split(/[:：—-]\s+/); return m.length > 1 ? { head: clip(m[0], 26), body: clip(m.slice(1).join(' '), 70) } : { head: clip(l, 26), body: '' }; });
  }
  while (d.points.length < 3) d.points.push({ head: '', body: '' });
  d.subtitle = d.subtitle || clip(c['한줄코멘트'], 70);
  if (!d.source && c['출처링크']) { try { d.source = new URL(c['출처링크']).hostname.replace(/^www\./, ''); } catch (e) {} }
  return d;
}
function guessPart(c) {
  const t = [c['소재제목'], c['분류'], c['본문']].join(' ');
  if (/세금|양도세|취득세|부가세|법|임대차|계약|권리금|판례|과세/.test(t)) return '법률세금';
  if (/통계|거래량|실거래|시세|지수|%|추이/.test(t)) return '통계';
  if (/GTX|지하철|철도|노선|개발|착공|택지|산업단지|도로|역/.test(t)) return '개발교통';
  if (/매물|임대|분양|호실|평형/.test(t)) return '매물';
  return '기타';
}

/* ───────────── 텍스트 배치 ───────────── */
function wrap(c, text, w) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + word : word;
      if (c.measureText(t).width <= w || !line) {
        if (!line && c.measureText(word).width > w) { // 아주 긴 단어는 글자 단위로 자름
          let part = '';
          for (const ch of word) { if (c.measureText(part + ch).width > w) { out.push(part); part = ch; } else part += ch; }
          line = part; continue;
        }
        line = t;
      } else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out.filter((l, i, a) => l || (i > 0 && i < a.length - 1));
}
function measureText(c, text, w, h, size, weight, maxLines = 4, lh = 1.28) {
  if (!flat(text)) return 0;
  let lines;
  for (; size > 14; size -= 2) { c.font = weight + ' ' + size + 'px Paperlogy'; lines = wrap(c, text, w); if (lines.length <= maxLines && lines.length * size * lh <= h) break; }
  c.font = weight + ' ' + size + 'px Paperlogy';
  return Math.min(maxLines, wrap(c, text, w).length) * size * lh;
}
function fitText(c, text, x, y, w, h, size, weight, color, maxLines = 4, align = 'left', lh = 1.28) {
  let lines;
  for (; size > 14; size -= 2) { c.font = weight + ' ' + size + 'px Paperlogy'; lines = wrap(c, text, w); if (lines.length <= maxLines && lines.length * size * lh <= h) break; }
  c.font = weight + ' ' + size + 'px Paperlogy'; lines = wrap(c, text, w).slice(0, maxLines);
  c.fillStyle = color; c.textBaseline = 'top'; c.textAlign = align;
  const ax = align === 'center' ? x + w / 2 : x;
  lines.forEach((l, i) => c.fillText(l, ax, y + i * size * lh));
  c.textAlign = 'left';
  return { height: lines.length * size * lh, size, lines };
}
function rr(c, x, y, w, h, r = 24) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function cover(c, img, x, y, w, h, zoom = 1, fx = .5, fy = .5) {
  const s = Math.max(w / img.width, h / img.height) * zoom, iw = img.width * s, ih = img.height * s;
  c.drawImage(img, x + (w - iw) * fx, y + (h - ih) * fy, iw, ih);
}
function footer(c, W, H, fh = 190) {
  const y = H - fh;
  c.fillStyle = C.navy; c.fillRect(0, y, W, fh);
  c.fillStyle = C.orange; c.fillRect(0, y, W, 8);
  fitText(c, BRAND.name + '  ' + BRAND.phone, 60, y + 40, W - 120, 70, 58, 800, '#fff', 1, 'center');
  fitText(c, BRAND.blog, 60, y + 118, W - 120, 40, 30, 500, C.gold, 1, 'center');
  return y;
}

/* ───────────── 인포그래픽 (1080 × 1920 / 1350) ───────────── */
async function drawInfographic(d, H = 1920) {
  await fonts();
  const W = 1080, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = C.ivory; c.fillRect(0, 0, W, H);
  if (bgImg) { cover(c, bgImg, 0, 0, W, H); c.fillStyle = 'rgba(255,250,240,.90)'; c.fillRect(0, 0, W, H); }
  const fy = H - 190, pts = d.points.filter(p => p.head || p.body);
  // 헤더
  c.fillStyle = C.orange; rr(c, 64, 70, 120, 10, 5); c.fill();
  c.font = '700 26px Paperlogy'; c.fillStyle = C.navy; c.textBaseline = 'top'; c.fillText('HITOP · ' + (d.part || '정보'), 64, 100);
  const t = fitText(c, d.title, 64, 150, W - 128, H > 1500 ? 300 : 220, H > 1500 ? 86 : 74, 800, C.navy, 3);
  let y = 150 + t.height + 18;
  if (d.subtitle) { const s = fitText(c, d.subtitle, 64, y, W - 128, 120, 40, 500, C.mist, 2); y += s.height + 10; }
  y += 26;
  const srcH = 92, area = fy - srcH - y - 20, n = Math.max(1, pts.length);
  if (d.style === 'grid') {
    const cols = 2, rows = Math.ceil(n / cols), gap = 22, cw = (W - 128 - gap) / cols, ch = (area - gap * (rows - 1)) / rows;
    pts.forEach((p, i) => {
      const x = 64 + (i % cols) * (cw + gap), yy = y + Math.floor(i / cols) * (ch + gap);
      c.fillStyle = '#fff'; rr(c, x, yy, cw, ch, 26); c.fill();
      c.strokeStyle = '#E8DCC4'; c.lineWidth = 2; c.stroke();
      c.font = '800 70px Paperlogy'; c.fillStyle = C.orange; c.fillText(String(i + 1).padStart(2, '0'), x + 28, yy + 24);
      const h1 = fitText(c, p.head, x + 28, yy + 110, cw - 56, ch * .36, 44, 800, C.navy, 2);
      fitText(c, p.body, x + 28, yy + 120 + h1.height, cw - 56, ch - 150 - h1.height, 32, 500, C.mist, 4);
    });
  } else {
    const gap = 18, rh = Math.min(300, (area - gap * (n - 1)) / n), used = rh * n + gap * (n - 1); y += Math.max(0, (area - used) / 2);
    pts.forEach((p, i) => {
      const yy = y + i * (rh + gap);
      c.fillStyle = '#fff'; rr(c, 64, yy, W - 128, rh, 26); c.fill();
      if (d.style === 'check') {
        c.fillStyle = C.orange; rr(c, 92, yy + rh / 2 - 34, 68, 68, 16); c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = 9; c.lineCap = 'round'; c.beginPath(); c.moveTo(108, yy + rh / 2); c.lineTo(122, yy + rh / 2 + 14); c.lineTo(146, yy + rh / 2 - 14); c.stroke();
      } else {
        c.fillStyle = C.navy; c.beginPath(); c.arc(126, yy + rh / 2, 38, 0, Math.PI * 2); c.fill();
        c.font = '800 38px Paperlogy'; c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i + 1), 126, yy + rh / 2 + 2); c.textAlign = 'left';
        if (i < n - 1) { c.fillStyle = C.orange; c.fillRect(123, yy + rh / 2 + 42, 6, Math.max(0, rh + gap - 84)); }
      }
      const tx = 196, tw = W - 128 - 160;
      const mh = measureText(c, p.head, tw, rh * .45, 46, 800, 2), mb = p.body ? measureText(c, p.body, tw, rh - 50 - mh, 32, 500, 3) : 0;
      const ty = yy + Math.max(20, (rh - mh - mb - (mb ? 10 : 0)) / 2);
      const h1 = fitText(c, p.head, tx, ty, tw, rh * .45, 46, 800, C.navy, 2);
      if (p.body) fitText(c, p.body, tx, ty + 10 + h1.height, tw, rh - 50 - h1.height, 32, 500, C.mist, 3);
    });
  }
  // 출처 줄
  c.fillStyle = 'rgba(255,255,255,.96)'; c.fillRect(0, fy - srcH, W, srcH);
  fitText(c, String(d.date || today()).replace(/-/g, '.') + ' 기준' + (d.source ? '  ·  출처: ' + d.source : '  ·  출처 직접 확인 필요'), 64, fy - srcH + 28, W - 128, 40, 26, 500, C.navy, 1);
  footer(c, W, H);
  return cv;
}

/* ───────────── 모션 (1080 × 1920, 30fps) ───────────── */
const FPS = 30, W = 1080, H = 1920;
const easeOut = t => 1 - Math.pow(1 - t, 3);
const easeBack = t => { const s = 1.70158; t -= 1; return t * t * ((s + 1) * t + s) + 1; };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const SPS = 6; // 한국어 내레이션 1초당 음절 수(차분하게 읽는 기준)
const OUTRO_LINE = '자세한 상담은 하이탑부동산, 공삼일 구사구에 팔구육구로 연락 주세요.';
const nlen = t => String(t || '').replace(/[^0-9A-Za-z가-힣]/g, '').length;
const endP = t => { t = flat(t); return !t ? '' : /[.?!…]$/.test(t) ? t : t + '.'; };
function narration(sc, d) {
  if (sc.type === 'intro') return [endP(d.title), endP(d.subtitle)].filter(Boolean).join(' ');
  if (sc.type === 'outro') return OUTRO_LINE;
  if (sc.type === 'slide') return [endP(sc.s.head), endP(sc.s.body)].filter(Boolean).join(' ');
  return [endP(sc.p.head), endP(sc.p.body)].filter(Boolean).join(' ');
}
function timeline(d) {
  const pts = d.points.filter(p => p.head || p.body);
  // 장면 길이 = 내레이션을 다 읽을 수 있는 시간 (피클 TTS와 맞추기 위해)
  const need = (t, min) => Math.max(min, Math.round((nlen(t) / SPS + 1.0) * 10) / 10);
  let scenes;
  if (slideMode()) {
    scenes = d.slides.map((s, i) => ({ type: 'slide', s, i, n: d.slides.length, dur: need(narration({ type: 'slide', s }, d), 3.6) }));
  } else {
    scenes = [{ type: 'intro', dur: need(narration({ type: 'intro' }, d), 3.2) }];
    pts.forEach((p, i) => scenes.push({ type: 'point', p, i, n: pts.length, dur: need(narration({ type: 'point', p }, d), 3.6) }));
  }
  scenes.push({ type: 'outro', dur: need(OUTRO_LINE, 3) });
  let t = 0; scenes.forEach(s => { s.start = t; t += s.dur; });
  return { scenes, total: t };
}
function kineticWords(c, text, x, y, w, size, weight, color, t, opts = {}) {
  c.font = weight + ' ' + size + 'px Paperlogy';
  const lines = wrap(c, text, w).slice(0, opts.maxLines || 3), lh = size * 1.22;
  let k = 0; const total = lines.reduce((a, l) => a + l.split(' ').length, 0);
  lines.forEach((line, li) => {
    const words = line.split(' '); const lw = c.measureText(line).width;
    let cx = opts.center ? x + (w - lw) / 2 : x;
    words.forEach(word => {
      const ww = c.measureText(word).width, local = clamp((t - k * 0.07) / 0.45);
      if (local > 0) {
        const s = .55 + .45 * easeBack(local), a = clamp(local * 2);
        c.save(); c.globalAlpha = a; c.translate(cx + ww / 2, y + li * lh + size / 2 + (1 - easeOut(local)) * 40); c.scale(s, s);
        if (opts.highlight && k === 0) { c.fillStyle = C.orange; rr(c, -ww / 2 - 12, -size / 2 - 4, ww + 24, size + 12, 12); c.fill(); c.fillStyle = '#fff'; }
        else c.fillStyle = color;
        c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(word, 0, 2); c.restore();
      }
      cx += ww + c.measureText(' ').width; k++;
    });
  });
  return { height: lines.length * lh, words: total };
}
function drawBackground(c, d, sc, tl, t) {
  const g = (t - sc.start) / sc.dur;
  if (bgImg) {
    if (d.layout === 'caption') {
      // 글자가 들어 있는 그림: 위에서 아래로 구역별로 훑기
      const idx = sc.type === 'intro' ? 0 : sc.type === 'outro' ? 1 : (sc.i + 1) / (sc.n + 1);
      const fy = clamp(idx + (g - .5) * (0.6 / Math.max(2, sc.n || 2)));
      c.fillStyle = '#F4EFE6'; c.fillRect(0, 0, W, H);
      const top = 150, h = 1180; c.save(); rr(c, 40, top, W - 80, h, 30); c.clip();
      cover(c, bgImg, 40, top, W - 80, h, 1.25 + .1 * g, .5, fy); c.restore();
    } else {
      const z = 1.08 + .12 * g, fx = .5 + .1 * Math.sin((sc.start + 1) * 1.7) * (g - .5);
      cover(c, bgImg, 0, 0, W, H, z, fx, .45);
      const gr = c.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(8,24,64,.55)'); gr.addColorStop(.5, 'rgba(8,24,64,.72)'); gr.addColorStop(1, 'rgba(8,24,64,.9)');
      c.fillStyle = gr; c.fillRect(0, 0, W, H);
    }
  } else {
    const gr = c.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#0E2A5C'); gr.addColorStop(1, '#081840'); c.fillStyle = gr; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 6; i++) { const r = 160 + i * 60, a = t * .25 + i; c.fillStyle = i % 2 ? 'rgba(237,124,54,.10)' : 'rgba(246,201,145,.07)'; c.beginPath(); c.arc(W / 2 + Math.cos(a) * 360, 700 + Math.sin(a * 1.3) * 420, r, 0, Math.PI * 2); c.fill(); }
  }
}
function drawSlideScene(c, d, tl, sc, t) {
  const lt = t - sc.start, g = lt / sc.dur, img = slideImgs[sc.i];
  // 배경: 같은 슬라이드를 크게 흐리게
  c.save(); c.filter = 'blur(28px)'; cover(c, img, -60, -60, W + 120, H + 120, 1.1); c.restore();
  c.fillStyle = 'rgba(8,24,64,.62)'; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(60, 80, W - 120, 8);
  c.fillStyle = C.orange; c.fillRect(60, 80, (W - 120) * clamp(t / tl.total), 8);
  c.font = '700 30px Paperlogy'; c.fillStyle = '#fff'; c.textBaseline = 'top'; c.fillText('HITOP · ' + (d.part || '정보'), 60, 106);
  // 슬라이드: 들어올 때 살짝 떠오르고, 천천히 확대
  const sw = W - 80, sh = Math.min(1060, sw * img.height / img.width), sx = 40, enter = easeOut(clamp(lt / .5));
  // 자막 카드 높이를 글 길이에 맞추고, 슬라이드+자막 묶음을 화면 가운데로
  const hasCap = !!(sc.s.head || sc.s.body);
  c.font = '800 54px Paperlogy'; const headH = sc.s.head ? Math.min(2, wrap(c, sc.s.head, W - 160).length) * 54 * 1.22 : 0;
  const bodyH = sc.s.body ? measureText(c, sc.s.body, W - 160, 200, 34, 500, 3) : 0;
  const capH = hasCap ? 72 + headH + (bodyH ? 12 + bodyH : 0) + 30 : 0;
  const group = sh + (hasCap ? 40 + capH : 0), top = 190 + Math.max(0, (H - 300 - 190 - group) / 2);
  const sy = top + (1 - enter) * 50;
  c.save(); c.globalAlpha = .35 + .65 * enter; c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 40; c.fillStyle = '#fff'; rr(c, sx, sy, sw, sh, 22); c.fill(); c.restore();
  c.save(); c.globalAlpha = .35 + .65 * enter; rr(c, sx, sy, sw, sh, 22); c.clip();
  const z = 1 + .07 * g, fx = sc.i % 2 ? .35 + .3 * g : .65 - .3 * g;
  const s0 = Math.min(sw / img.width, sh / img.height) * z, iw = img.width * s0, ih = img.height * s0;
  c.drawImage(img, sx + (sw - iw) * fx, sy + (sh - ih) / 2, iw, ih); c.restore();
  // 자막 카드
  const cy = top + sh + 40, ch = Math.min(H - 290 - cy, capH);
  if (hasCap && ch > 100) {
    c.fillStyle = 'rgba(255,255,255,.97)'; rr(c, 40, cy, W - 80, ch, 28); c.fill();
    c.font = '800 30px Paperlogy'; c.fillStyle = C.orange; c.textBaseline = 'top'; c.fillText(String(sc.i + 1).padStart(2, '0') + ' / ' + String(sc.n).padStart(2, '0'), 80, cy + 26);
    const k = sc.s.head ? kineticWords(c, sc.s.head, 80, cy + 72, W - 160, 54, 800, C.navy, lt, { maxLines: 2 }) : { height: 0 };
    if (sc.s.body) { c.globalAlpha = clamp((lt - .6) / .4); fitText(c, sc.s.body, 80, cy + 84 + k.height, W - 160, Math.max(40, ch - 100 - k.height), 34, 500, C.mist, 3); c.globalAlpha = 1; }
  }
  if (d.source) fitText(c, '출처: ' + d.source + ' · ' + String(d.date).replace(/-/g, '.') + ' 기준', 60, H - 250, W - 120, 36, 24, 500, 'rgba(255,255,255,.75)', 1);
  footer(c, W, H);
}
function drawFrame(c, d, tl, t) {
  const sc = tl.scenes.find(s => t >= s.start && t < s.start + s.dur) || tl.scenes[tl.scenes.length - 1];
  if (sc.type === 'slide') return drawSlideScene(c, d, tl, sc, t);
  const lt = t - sc.start, cap = !slideMode() && d.layout === 'caption' && bgImg, dark = !cap;
  if (slideMode() && sc.type === 'outro') { c.save(); c.filter = 'blur(28px)'; cover(c, slideImgs[0], -60, -60, W + 120, H + 120, 1.1); c.restore(); c.fillStyle = 'rgba(8,24,64,.78)'; c.fillRect(0, 0, W, H); }
  else drawBackground(c, d, sc, tl, t);
  // 진행 막대
  c.fillStyle = dark ? 'rgba(255,255,255,.18)' : 'rgba(16,39,71,.12)'; c.fillRect(60, 80, W - 120, 8);
  c.fillStyle = C.orange; c.fillRect(60, 80, (W - 120) * clamp(t / tl.total), 8);
  c.font = '700 30px Paperlogy'; c.fillStyle = dark ? '#fff' : C.navy; c.textBaseline = 'top'; c.fillText('HITOP · ' + (d.part || '정보'), 60, 106);
  const ink = dark ? '#fff' : C.navy, sub = dark ? 'rgba(255,255,255,.86)' : C.mist;
  if (sc.type === 'intro') {
    if (cap) { c.fillStyle = 'rgba(255,255,255,.97)'; rr(c, 40, 1360, W - 80, 340, 30); c.fill(); kineticWords(c, d.title, 80, 1400, W - 160, 64, 800, C.navy, lt, { center: true, maxLines: 3 }); }
    else {
      const k = kineticWords(c, d.title, 80, 560, W - 160, 96, 800, '#fff', lt, { center: true, maxLines: 4, highlight: true });
      if (d.subtitle) { c.globalAlpha = clamp((lt - .9) / .5); fitText(c, d.subtitle, 100, 600 + k.height + 40, W - 200, 200, 44, 500, sub, 3, 'center'); c.globalAlpha = 1; }
    }
  } else if (sc.type === 'point') {
    const num = String(sc.i + 1).padStart(2, '0') + ' / ' + String(sc.n).padStart(2, '0');
    if (cap) {
      c.fillStyle = 'rgba(255,255,255,.97)'; rr(c, 40, 1360, W - 80, 340, 30); c.fill();
      c.font = '800 30px Paperlogy'; c.fillStyle = C.orange; c.fillText(num, 80, 1385);
      const k = kineticWords(c, sc.p.head, 80, 1430, W - 160, 56, 800, C.navy, lt, { maxLines: 2 });
      if (sc.p.body) { c.globalAlpha = clamp((lt - .6) / .4); fitText(c, sc.p.body, 80, 1440 + k.height, W - 160, 1690 - 1440 - k.height, 34, 500, C.mist, 3); c.globalAlpha = 1; }
    } else {
      const a = easeOut(clamp(lt / .5));
      c.globalAlpha = a; c.font = '800 220px Paperlogy'; c.fillStyle = 'rgba(237,124,54,.9)'; c.textBaseline = 'top'; c.fillText(String(sc.i + 1).padStart(2, '0'), 80, 380 - (1 - a) * 60); c.globalAlpha = 1;
      c.font = '700 30px Paperlogy'; c.fillStyle = sub; c.fillText(num, 86, 620);
      const k = kineticWords(c, sc.p.head, 80, 700, W - 160, 86, 800, ink, lt, { maxLines: 3, highlight: true });
      if (sc.p.body) {
        const p = clamp((lt - .8) / .5), by = 740 + k.height, bh = measureText(c, sc.p.body, W - 220, 280, 46, 500, 5) + 50;
        c.globalAlpha = p; c.fillStyle = 'rgba(255,255,255,.1)'; rr(c, 70, by - 10 + (1 - p) * 30, W - 140, bh, 26); c.fill();
        c.fillStyle = C.orange; c.fillRect(70, by - 10 + (1 - p) * 30, 10, bh);
        fitText(c, sc.p.body, 110, by + 20 + (1 - p) * 30, W - 220, 280, 46, 500, '#fff', 5); c.globalAlpha = 1;
      }
    }
  } else {
    const a = easeOut(clamp(lt / .6)), pulse = 1 + .03 * Math.sin(lt * 6);
    if (cap) { c.fillStyle = 'rgba(16,39,71,.94)'; rr(c, 40, 1360, W - 80, 340, 30); c.fill(); }
    const baseY = cap ? 1390 : 640, col = '#fff';
    c.globalAlpha = a;
    fitText(c, '더 궁금한 점은 전화 주세요', 80, baseY, W - 160, 80, cap ? 46 : 64, 800, col, 1, 'center');
    c.save(); c.translate(W / 2, baseY + (cap ? 150 : 230)); c.scale(pulse, pulse);
    c.font = '800 ' + (cap ? 76 : 112) + 'px Paperlogy'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = C.gold; c.fillText(BRAND.phone, 0, 0); c.restore();
    if (!cap) fitText(c, BRAND.name + ' · 파주·운정 23년 현장 공인중개사', 80, baseY + 330, W - 160, 60, 40, 500, 'rgba(255,255,255,.85)', 1, 'center');
    c.globalAlpha = 1; c.textAlign = 'left';
  }
  if (d.source && sc.type !== 'outro') fitText(c, '출처: ' + d.source + ' · ' + String(d.date).replace(/-/g, '.') + ' 기준', 60, H - 250, W - 120, 36, 24, 500, cap ? C.mist : 'rgba(255,255,255,.7)', 1);
  footer(c, W, H);
}
function preview() {
  cancelAnimationFrame(playing);
  const cv = $('cmMotionCanvas'); if (!cv || !deck) return;
  const c = cv.getContext('2d'), tl = timeline(deck), t0 = performance.now();
  const loop = now => { const t = ((now - t0) / 1000) % tl.total; drawFrame(c, deck, tl, t); $('cmMotionTime').textContent = t.toFixed(1) + ' / ' + tl.total.toFixed(1) + '초'; playing = requestAnimationFrame(loop); };
  fonts().then(() => { playing = requestAnimationFrame(loop); });
}
async function loadMuxer() {
  if (window.Mp4Muxer) return window.Mp4Muxer;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/build/mp4-muxer.js'; s.onload = res; s.onerror = () => rej(new Error('영상 도구를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.')); document.head.appendChild(s); });
  return window.Mp4Muxer;
}
async function renderMp4(d, onProgress) {
  if (!('VideoEncoder' in window)) throw new Error('이 브라우저는 영상 만들기를 지원하지 않아요. PC 크롬·엣지 또는 최신 갤럭시 크롬에서 열어 주세요.');
  await fonts();
  const { Muxer, ArrayBufferTarget } = await loadMuxer();
  let codec = null;
  for (const cand of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
    try { const s = await VideoEncoder.isConfigSupported({ codec: cand, width: W, height: H, bitrate: 6e6, framerate: FPS }); if (s.supported) { codec = cand; break; } } catch (e) {}
  }
  if (!codec) throw new Error('이 기기에서 MP4 인코딩을 지원하지 않아요. PC 크롬에서 다시 시도해 주세요.');
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H }, fastStart: 'in-memory' });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { encErr = e; } });
  enc.configure({ codec, width: W, height: H, bitrate: 6e6, framerate: FPS });
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
  const tl = timeline(d), frames = Math.ceil(tl.total * FPS);
  for (let f = 0; f < frames; f++) {
    if (encErr) throw encErr;
    drawFrame(c, d, tl, f / FPS);
    const vf = new VideoFrame(cv, { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(vf, { keyFrame: f % (FPS * 2) === 0 }); vf.close();
    if (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 0));
    if (f % 15 === 0) { onProgress && onProgress(f / frames); await new Promise(r => setTimeout(r, 0)); }
  }
  await enc.flush(); enc.close(); muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

/* ───────────── 저장 ───────────── */
function canvasBlob(cv) { return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('PNG 변환 실패')), 'image/png')); }
function download(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
async function b64(blob) { const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); }
const stem = () => String(deck?.title || '하이탑').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, '_').slice(0, 50);
async function uploadToCard(blob, name, kind) {
  const api = B().api;
  const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
  const start = await api('studioUploadStart', { id: card.id, fileName: name, mimeType: blob.type, size: blob.size, kind: 'output', projectId: 'motion-' + card.id.slice(-40), uploadKey: key });
  const n = Math.min(start.chunkBytes || 524288, 524288);
  for (let i = 0, off = 0; off < blob.size; i++, off += n) {
    toast(name + ' 저장 ' + Math.round(Math.min(blob.size, off + n) / blob.size * 100) + '%');
    let last; for (let a = 0; a < 3; a++) { try { await api('studioUploadChunk', { id: card.id, uploadId: start.uploadId, index: i, data: await b64(blob.slice(off, off + n)) }); last = null; break; } catch (e) { last = e; } }
    if (last) throw last;
  }
  const r = await api('studioUploadFinish', { id: card.id, uploadId: start.uploadId });
  const asset = r.asset || {};
  const sb = SB(); if (sb) await sb.from('content_media').insert({ card_id: card.id, kind, name, file_id: asset.fileId || null, drive_url: asset.driveUrl || null });
  return asset;
}
async function loadMedia() {
  const sb = SB(), box = $('cmMediaList'); if (!sb || !box || !card) return;
  const { data } = await sb.from('content_media').select('*').eq('card_id', card.id).order('created_at', { ascending: false }).limit(20);
  box.innerHTML = (data || []).length ? data.map(m => `<a class="cm-media" href="${esc(m.drive_url || '#')}" target="_blank" rel="noopener">${m.kind === '모션' ? '🎬' : m.kind === '노트북LM' ? '🧾' : '📊'} ${esc(m.name || m.kind)} <small>${esc(String(m.created_at).slice(0, 10))}</small></a>`).join('') : '';
}

/* ───────────── 노트북LM 프롬프트 ───────────── */
const NLM_STYLES = { '종이공예': 'Clay 또는 종이공예 느낌', '스케치노트': 'Sketch Note', '전문가형': 'Professional', '벤토 그리드': 'Bento Grid', '편집 디자인': 'Editorial', '설명서형': 'Instructional' };
function nlmPrompt() {
  const style = $('cmNlmStyle').value, noText = $('cmNlmNoText').checked, d = deck;
  const pts = d.points.filter(p => p.head).map((p, i) => `${i + 1}. ${p.head}${p.body ? ' — ' + p.body : ''}`).join('\n');
  if ($('cmNlmKind').value === 'slides') {
    const n = d.points.filter(p => p.head).length;
    return [
      `[슬라이드 요청] ${d.title}`,
      `스타일: ${style} (${NLM_STYLES[style] || style}) / 차분하고 따뜻한 색감`,
      `구성: 표지 1장 + 핵심 ${n}장, 총 ${n + 1}장. 한 장에 핵심 하나만 넣어 주세요.`,
      '글자는 크게, 장마다 제목 한 줄과 설명 두 줄 이내로 짧게. 숫자는 출처에 있는 것만 쓰세요.',
      '마무리·연락처 장은 만들지 마세요. (하이탑부동산 031-949-8969 연락처 장면은 따로 붙입니다)',
      '', '표지 제목: ' + d.title + (d.subtitle ? ' / ' + d.subtitle : ''), '', '핵심 내용 (장 순서대로):', pts,
      d.source ? `\n근거 자료: ${d.source} (노트북 소스로 넣은 공식 자료 기준으로만 작성)` : '\n근거 자료: 노트북에 넣은 공식 자료(법령·국세청·국토부·파주시 발표)만 사용'
    ].join('\n');
  }
  const partGuide = { '법률세금': '절차와 판단 순서가 한눈에 보이는 흐름도 구조로', '통계': '숫자는 그림 안에 쓰지 말고 비교 막대·화살표 같은 도형으로만 표현하고', '개발교통': '위치와 단계(계획→확정→착공→개통)가 보이는 구조로' }[d.part] || '핵심 3~5개가 한눈에 보이는 구조로';
  return [
    `[인포그래픽 요청] ${d.title}`,
    `스타일: ${style} (${NLM_STYLES[style] || style}) / 세로형 9:16 / 차분하고 따뜻한 색감`,
    `구성: ${partGuide} 만들어 주세요.`,
    noText ? '중요: 그림 안에 글자·숫자·로고를 넣지 마세요. 아이콘·도형·일러스트로만 구역을 나눠 주세요. (한글 문구는 따로 얹습니다)' : '그림 안 글자는 아래 핵심 문구만 짧게, 한국어로 정확하게 써 주세요. 숫자는 출처에 있는 것만 쓰세요.',
    '맨 아래 약 10%는 비워 두세요. (하이탑부동산 031-949-8969 띠가 들어갑니다)',
    '', '핵심 내용:', pts,
    d.source ? `\n근거 자료: ${d.source} (노트북 소스로 넣은 공식 자료 기준으로만 작성)` : '\n근거 자료: 노트북에 넣은 공식 자료(법령·국세청·국토부·파주시 발표)만 사용'
  ].join('\n');
}

/* ───────────── 주제 기록 ───────────── */
const norm = s => String(s || '').toLowerCase().replace(/[\s·\-—:,.()\[\]'"!?~…]/g, '');
function similar(a, b) {
  const x = norm(a), y = norm(b); if (!x || !y || x.length < 4 || y.length < 4) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const g = s => { const r = new Set(); for (let i = 0; i < s.length - 1; i++) r.add(s.slice(i, i + 2)); return r; };
  const A = g(x), Bb = g(y); let k = 0; A.forEach(v => { if (Bb.has(v)) k++; });
  if (k / Math.max(1, Math.min(A.size, Bb.size)) >= 0.55) return true;
  const STOP = new Set(['파주', '운정', '정리', '방법', '총정리', '꿀팁', '알아보기', '이유', '2026', '2025', '하이탑', '부동산', '신도시']);
  const words = s => new Set(String(s || '').replace(/[^0-9A-Za-z가-힣\s]/g, ' ').split(/\s+/).map(w => w.length >= 3 ? w.replace(/(은|는|이|가|을|를|의|에|로|와|과|도)$/, '') : w).filter(w => w.length >= 2 && !STOP.has(w)));
  const wa = words(a), wb = words(b); let common = 0; wa.forEach(w => { if (wb.has(w)) common++; });
  return common >= 2;
}
function similarCards(title, exceptId) { return (B()?.getCards?.() || []).filter(c => c.id !== exceptId && similar(c['소재제목'], title)).slice(0, 5); }
async function loadTopic() {
  const sb = SB(); if (!sb || !card) return;
  const { data } = await sb.from('content_topic_log').select('*').eq('card_id', card.id).maybeSingle();
  const t = data || { part: guessPart(card), sources: card['출처링크'] || '', published_at: (card['발행일'] || '').slice(0, 10) || null, platforms: card['발행URL'] ? [card['채널'] === '블로그' ? '블로그' : card['채널']] : [] };
  $('ctPart').value = PARTS.includes(t.part) ? t.part : '기타';
  $('ctSources').value = t.sources || '';
  $('ctDate').value = t.published_at || '';
  document.querySelectorAll('#ctPlatforms input').forEach(i => { i.checked = (t.platforms || []).includes(i.value); });
  $('ctSaved').textContent = data ? '기록됨 · ' + String(data.updated_at).slice(0, 10) : '아직 기록 전';
  const sims = similarCards(card['소재제목'], card.id);
  $('ctSimilar').innerHTML = sims.length ? '⚠️ 비슷한 주제 카드: ' + sims.map(c => `<button type="button" class="ct-sim" data-open="${esc(c.id)}">${esc(clip(c['소재제목'], 30))} <small>(${esc(c['상태'])})</small></button>`).join('') : '✅ 겹치는 주제 카드 없음';
}
async function saveTopic() {
  const sb = SB(); if (!sb) return alert('로그인 정보를 찾지 못했어요. 업무센터에 다시 로그인해 주세요.');
  const row = { card_id: card.id, title: card['소재제목'] || '', part: $('ctPart').value, sources: $('ctSources').value.trim() || null, published_at: $('ctDate').value || null, platforms: [...document.querySelectorAll('#ctPlatforms input:checked')].map(i => i.value) };
  const { error } = await sb.from('content_topic_log').upsert(row);
  if (error) { $('ctSaved').textContent = '저장 실패: ' + error.message; return; }
  $('ctSaved').textContent = '기록 저장됨 · ' + today();
}

/* ───────────── 피클 작업 지시서 (음악 + TTS) ───────────── */
const tc = sec => { const m = Math.floor(sec / 60), x = sec - m * 60; return String(m).padStart(2, '0') + ':' + x.toFixed(1).padStart(4, '0'); };
function pickleScript() {
  const tl = timeline(deck), rows = [];
  tl.scenes.forEach(sc => {
    const screen = sc.type === 'intro' ? deck.title : sc.type === 'outro' ? BRAND.name + ' ' + BRAND.phone : sc.type === 'slide' ? (sc.s.head || '슬라이드 ' + (sc.i + 1)) : sc.p.head;
    rows.push(`${tc(sc.start)} ~ ${tc(sc.start + sc.dur)} | ${sc.type === 'intro' ? '표지' : sc.type === 'outro' ? '연락처' : sc.type === 'slide' ? '슬라이드 ' + String(sc.i + 1).padStart(2, '0') : String(sc.i + 1).padStart(2, '0')} | 화면: ${clip(screen, 30)}\n   내레이션: "${narration(sc, deck)}"`);
  });
  return [
    '[피클 작업 요청] 하이탑부동산 모션 영상에 배경음악 + 내레이션(TTS) 입히기',
    '',
    '■ 영상',
    `- 제목: ${deck.title}`,
    `- 파일: ${savedVideoUrl || '(MP4를 첨부했어요 — 드라이브에 저장하면 링크가 여기에 들어갑니다)'}`,
    `- 길이: ${tl.total.toFixed(1)}초 · 세로 1080×1920 · 30fps · 현재 소리 없음`,
    '',
    '■ 장면별 대본 (시간 안에 끝나게)',
    ...rows,
    '',
    '■ 내레이션(TTS)',
    '- 차분하고 신뢰감 있는 한국어 여성 목소리, 또렷한 발음',
    '- 각 장면 시작 0.2초 뒤에 시작해서 장면이 끝나기 전에 마치기 (장면 길이는 바꾸지 말 것)',
    '- 숫자·지명은 대본 그대로 읽기 (전화번호는 "공삼일 구사구에 팔구육구")',
    '',
    '■ 배경음악',
    '- 잔잔하고 밝은 분위기 (정보 전달용), 저작권 무료·상업 이용 가능한 음원만',
    '- 내레이션보다 확실히 작게 (내레이션이 잘 들리게), 마지막 1초 서서히 줄이기',
    '',
    '■ 결과물',
    '- 소리를 입힌 MP4 (1080×1920 그대로, 화면은 수정하지 말 것)',
    '- 파일 이름 끝에 "_소리" 붙여서 같은 폴더에 저장하고 링크 알려주기',
    '- 사용한 음원 이름과 출처(라이선스)도 같이 알려주기',
    '\n※ 장면 길이는 내레이션을 차분히 다 읽을 수 있게 맞춰 두었어요. 대본을 고치면 [대본표 만들기]를 다시 누르고 MP4도 다시 만들어 주세요.'
  ].join('\n').trim();
}

/* ───────────── 화면 ───────────── */
function deckEditorHtml() {
  return `<div class="cm-fields">
    <label>큰 제목<textarea id="cmTitle" rows="2" maxlength="80"></textarea></label>
    <label>작은 설명 (선택)<input id="cmSub" maxlength="90"></label>
    <div id="cmPoints"></div>
    <div class="cm-row"><button type="button" id="cmAddPoint">+ 항목 추가</button><span class="cm-hint">항목 3~5개 · 제목 26자, 설명 70자 안쪽이 보기 좋아요</span></div>
    <div class="cm-two"><label>파트<select id="cmPart">${PARTS.map(p => `<option>${p}</option>`).join('')}</select></label><label>기준일<input type="date" id="cmDate"></label></div>
    <label>출처 (확인된 기관·언론사 이름)<input id="cmSource" maxlength="80" placeholder="예: 국세청, 국토교통부"></label>
    <div class="cm-row"><button type="button" id="cmPickImg">🖼 그림·슬라이드 올리기 (PNG·PDF)</button><button type="button" id="cmClearImg">그림 빼기</button><input type="file" id="cmImgFile" accept="image/png,image/jpeg,image/webp,application/pdf" multiple hidden></div>
    <small id="cmImgInfo" class="cm-hint"></small>
  </div>`;
}
function renderPoints() {
  $('cmPoints').innerHTML = deck.points.map((p, i) => `<div class="cm-point"><b>${String(i + 1).padStart(2, '0')}</b><div><input data-pi="${i}" data-k="head" maxlength="40" placeholder="항목 제목" value="${esc(p.head)}"><textarea data-pi="${i}" data-k="body" rows="2" maxlength="120" placeholder="한두 줄 설명 (선택)">${esc(p.body)}</textarea></div><button type="button" data-del="${i}" title="삭제">✕</button></div>`).join('');
}
function syncFields() {
  $('cmTitle').value = deck.title; $('cmSub').value = deck.subtitle; $('cmPart').value = deck.part; $('cmDate').value = deck.date; $('cmSource').value = deck.source;
  renderPoints(); $('cmImgInfo').textContent = bgImg ? '그림 사용 중: ' + bgName : '그림 없음 · 하이탑 기본 배경을 씁니다';
}
let redrawTimer;
function redraw() {
  draftDirty = true;
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(async () => {
    lastPng = null; lastVideo = null; updateSaveButtons();
    if (mode === 'info') {
      try { const cv = await drawInfographic(deck, Number($('cmInfoSize').value)); const t = $('cmInfoCanvas'); t.width = cv.width; t.height = cv.height; t.getContext('2d').drawImage(cv, 0, 0); } catch (e) { toast(e.message, true); }
    } else if (mode === 'motion') preview();
  }, 120);
}
function updateSaveButtons() {
  if ($('cmSave')) $('cmSave').disabled = busy || !(mode === 'info' ? true : !!lastVideo);
  if ($('cmMake')) $('cmMake').disabled = busy;
}
function setMode(m) {
  mode = m; cancelAnimationFrame(playing);
  document.querySelectorAll('.cm-tab').forEach(b => b.classList.toggle('active', b.dataset.cm === m));
  $('cmInfoPane').hidden = m !== 'info'; $('cmMotionPane').hidden = m !== 'motion'; $('cmNlmPane').hidden = m !== 'nlm';
  $('cmMake').hidden = m === 'nlm'; $('cmSave').hidden = m === 'nlm';
  $('cmMake').textContent = m === 'info' ? '⬇ PNG 다운로드' : '🎬 MP4 만들기';
  $('cmSave').textContent = m === 'info' ? '드라이브 + 카드에 저장' : 'MP4 드라이브 + 카드에 저장';
  if (m === 'nlm') nlmUi();
  if (m === 'motion') renderSlidesBox();
  toast(m === 'info' ? '항목을 고치면 바로 미리보기에 반영돼요.' : m === 'motion' ? '미리보기는 반복 재생돼요. 마음에 들면 [MP4 만들기]를 누르세요.' : '프롬프트를 복사해 노트북LM에 붙여 넣고, 받은 그림을 올리면 모션으로 이어져요.');
  const wasDirty = draftDirty; redraw(); draftDirty = wasDirty; updateSaveButtons();
}
async function open(which) {
  card = B()?.getActiveCard?.(); if (!card) return;
  deck = deckFromCard(card); slideImgs = []; deck.slides = []; bgImg = null; bgName = ''; bgFileId = ''; lastPng = null; lastVideo = null; savedVideoUrl = ''; draftDirty = false;
  if ($('cmPickleText')) { $('cmPickleText').hidden = true; $('cmPickleBtns').hidden = true; $('cmPickleText').value = ''; }
  $('cmContext').textContent = card['소재제목'];
  $('contentMotion').hidden = false; document.body.classList.add('cs-lock');
  syncFields(); setMode(which); loadMedia(); draftDirty = false;
  await restoreDraft().catch(e => toast('저장된 작업을 불러오지 못했어요: ' + e.message, true));
}
async function restoreDraft() {
  const sb = SB(); if (!sb) return;
  const { data } = await sb.from('content_motion_drafts').select('*').eq('card_id', card.id).maybeSingle();
  if (!data || !data.deck) return;
  if (!confirm('이 카드에 저장된 인포그래픽·모션 작업이 있어요 (' + String(data.updated_at).slice(0, 16).replace('T', ' ') + ').\n이어서 불러올까요?\n[취소]를 누르면 카드 내용으로 새로 시작해요.')) return;
  deck = Object.assign(deckFromCard(card), data.deck);
  if (!Array.isArray(deck.points) || !deck.points.length) deck.points = deckFromCard(card).points;
  if (data.info_size) $('cmInfoSize').value = String(data.info_size);
  $('cmStyle').value = deck.style || 'steps'; $('cmLayout').value = deck.layout || 'overlay';
  if (data.pickle_text) { $('cmPickleText').value = data.pickle_text; $('cmPickleText').hidden = false; $('cmPickleBtns').hidden = false; }
  if (data.bg_file_id) {
    toast('저장된 그림 불러오는 중…');
    try {
      const r = await B().api('getImage', { fileId: data.bg_file_id });
      const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = r.dataUrl; });
      bgImg = img; bgName = data.bg_name || r.name || '저장된 그림'; bgFileId = data.bg_file_id;
    } catch (e) { toast('글자·설정은 불러왔지만 그림은 못 불러왔어요. 그림을 다시 올려 주세요.', true); }
  }
  if (Array.isArray(deck.slides) && deck.slides.length) {
    const imgs = [];
    for (let i = 0; i < deck.slides.length; i++) {
      toast('저장된 슬라이드 ' + (i + 1) + ' / ' + deck.slides.length + '장 불러오는 중…');
      try { const r = await B().api('getImage', { fileId: deck.slides[i].fileId }); const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = r.dataUrl; }); imgs.push(img); }
      catch (e) { imgs.length = 0; break; }
    }
    if (imgs.length === deck.slides.length) slideImgs = imgs; else { deck.slides = []; toast('슬라이드 그림을 불러오지 못했어요. PDF를 다시 올려 주세요.', true); }
  }
  syncFields(); renderSlidesBox(); redraw(); draftDirty = false;
  toast('저장된 작업을 불러왔어요. 이어서 고치시면 돼요.');
}
async function saveDraft() {
  const sb = SB(); if (!sb) throw new Error('로그인 정보를 찾지 못했어요. 업무센터에 다시 로그인해 주세요.');
  const row = { card_id: card.id, deck: { ...deck }, bg_file_id: bgFileId || null, bg_name: bgName || null, info_size: Number($('cmInfoSize').value) || 1920, pickle_text: $('cmPickleText').value || null };
  const { error } = await sb.from('content_motion_drafts').upsert(row);
  if (error) throw new Error(error.message);
  draftDirty = false;
  toast('작업을 저장했어요. 다음에 열면 이어서 고칠 수 있어요.' + (bgImg && !bgFileId ? ' (그림은 카드에 보관되지 않아 다시 올려야 해요)' : '') + (slideMode() && deck.slides.some(x => !x.fileId) ? ' (일부 슬라이드는 카드에 보관되지 않았어요)' : ''));
}
function close() {
  if (busy) return;
  if (draftDirty && !confirm('저장하지 않은 수정이 있어요. [작업 저장] 없이 닫을까요?')) return;
  cancelAnimationFrame(playing); $('contentMotion').hidden = true; document.body.classList.remove('cs-lock');
}
async function setImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('PNG·JPG·WEBP 그림만 올릴 수 있어요.');
  if (file.size > 20 * 1024 * 1024) throw new Error('그림은 20MB 이하로 올려 주세요.');
  const url = URL.createObjectURL(file), img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('그림을 읽지 못했어요.')); img.src = url; });
  bgImg = img; bgName = file.name; bgFileId = ''; draftDirty = true;
  // 그림을 카드 이미지에도 보관 (큰 그림은 2400px로 줄여서) → [작업 저장] 후 다시 불러올 수 있게
  let store = file;
  if (file.size > 7.5 * 1024 * 1024 || Math.max(img.width, img.height) > 2400) {
    const k = Math.min(1, 2400 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    store = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92));
  }
  if (store && store.size <= 8 * 1024 * 1024) {
    try {
      const r = await B().api('uploadImage', { id: card.id, fileName: file.name.replace(/\.[^.]+$/, '') + (store === file ? file.name.match(/\.[^.]+$/)?.[0] || '.png' : '.jpg'), mimeType: store.type || file.type, base64Data: await b64(store) });
      B().applyResult?.(r);
      bgFileId = (r.image && r.image.fileId) || '';
      const sb = SB(); if (sb) await sb.from('content_media').insert({ card_id: card.id, kind: '노트북LM', name: file.name, drive_url: (r.image && (r.image.url || r.image.driveUrl)) || null });
      loadMedia();
    } catch (e) { toast('그림은 적용했지만 카드에 보관하지 못했어요: ' + e.message, true); }
  }
}

/* ───────────── 슬라이드 (노트북LM PDF·여러 그림) ───────────── */
async function loadPdfJs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'; s.onload = res; s.onerror = () => rej(new Error('PDF 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); document.head.appendChild(s); });
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  return window.pdfjsLib;
}
const MAX_SLIDES = 15;
async function pdfToBlobs(file) {
  const lib = await loadPdfJs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = Math.min(pdf.numPages, MAX_SLIDES), out = [];
  for (let i = 1; i <= n; i++) {
    toast('PDF ' + i + ' / ' + n + '장 읽는 중…');
    const page = await pdf.getPage(i), v0 = page.getViewport({ scale: 1 }), scale = 1600 / v0.width, v = page.getViewport({ scale });
    const cv = document.createElement('canvas'); cv.width = Math.round(v.width); cv.height = Math.round(v.height);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: v }).promise;
    out.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9)));
  }
  if (pdf.numPages > MAX_SLIDES) toast('슬라이드는 ' + MAX_SLIDES + '장까지만 써요. 앞에서부터 ' + MAX_SLIDES + '장을 불러왔어요.', true);
  return out;
}
async function blobImage(blob) { const img = new Image(); const u = URL.createObjectURL(blob); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('그림을 읽지 못했어요.')); img.src = u; }); return img; }
async function shrink(img, max = 1600) {
  const k = Math.min(1, max / Math.max(img.width, img.height)), cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
}
function defaultCaptions(n) {
  const pts = deck.points.filter(p => p.head || p.body), caps = [];
  for (let i = 0; i < n; i++) caps.push(i === 0 ? { head: deck.title, body: deck.subtitle || '' } : pts[i - 1] ? { head: pts[i - 1].head, body: pts[i - 1].body } : { head: '', body: '' });
  return caps;
}
async function setSlides(blobs, label) {
  const imgs = [];
  for (const b of blobs) imgs.push(await blobImage(b));
  const caps = defaultCaptions(imgs.length);
  deck.slides = imgs.map((_, i) => ({ fileId: '', head: caps[i].head, body: caps[i].body }));
  slideImgs = imgs; draftDirty = true;
  // 카드 이미지에 장별로 보관 (다시 불러오기용)
  for (let i = 0; i < imgs.length; i++) {
    toast('슬라이드 ' + (i + 1) + ' / ' + imgs.length + '장 카드에 보관 중…');
    try {
      const blob = await shrink(imgs[i]);
      const r = await B().api('uploadImage', { id: card.id, fileName: stem() + '_슬라이드_' + String(i + 1).padStart(2, '0') + '.jpg', mimeType: 'image/jpeg', base64Data: await b64(blob) });
      B().applyResult?.(r); deck.slides[i].fileId = (r.image && r.image.fileId) || '';
    } catch (e) { toast('슬라이드 ' + (i + 1) + '장 보관 실패: ' + e.message, true); }
  }
  const sb = SB(); if (sb) await sb.from('content_media').insert({ card_id: card.id, kind: '노트북LM', name: label + ' (슬라이드 ' + imgs.length + '장)', drive_url: null });
  loadMedia();
}
function clearSlides() { deck.slides = []; slideImgs = []; renderSlidesBox(); redraw(); }
function renderSlidesBox() {
  const box = $('cmSlidesBox'); if (!box) return;
  const on = slideMode();
  box.hidden = !on; $('cmLayoutWrap').style.display = on ? 'none' : 'grid';
  if (!on) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="cm-row" style="justify-content:space-between;margin-bottom:6px"><b style="font-size:13px">📑 슬라이드 ${deck.slides.length}장 · 장면별 자막</b><button type="button" id="cmSlidesClear">슬라이드 빼기</button></div><div class="cm-slides">${deck.slides.map((s, i) => `<div class="cm-slide"><img src="${slideImgs[i].src}" alt="${i + 1}장"><div><input data-si="${i}" data-k="head" maxlength="40" placeholder="${i + 1}장 자막 제목 (비우면 자막 없음)" value="${esc(s.head)}"><textarea data-si="${i}" data-k="body" rows="2" maxlength="120" placeholder="설명 한두 줄 (선택)">${esc(s.body)}</textarea></div></div>`).join('')}</div>`;
}
function nlmUi() {
  const slides = $('cmNlmKind').value === 'slides';
  $('cmNlmNoTextWrap').hidden = slides;
  $('cmNlmSteps').innerHTML = slides
    ? '<li>스타일 고르고 <b>[프롬프트 복사]</b></li><li><b>[노트북LM 열기]</b> → 공식 자료를 소스로 넣고 → 스튜디오 <b>슬라이드</b>(연필 아이콘)에 붙여 넣기</li><li>완성되면 <b>PDF로 다운로드</b> → <b>[결과 올리기]</b></li><li>장면별 자막 확인 → <b>[모션 만들기]</b></li>'
    : '<li>스타일 고르고 <b>[프롬프트 복사]</b></li><li><b>[노트북LM 열기]</b> → 공식 자료를 소스로 넣고 → 스튜디오 <b>인포그래픽</b>(연필 아이콘)에 붙여 넣기</li><li>완성 그림을 <b>PNG로 다운로드</b> → <b>[결과 올리기]</b></li><li><b>[모션 만들기]</b></li>';
  $('cmNlmHint').textContent = slides
    ? '슬라이드는 가로(16:9)라서 세로 영상 가운데에 크게 놓고, 뒤는 같은 슬라이드를 흐리게 깔아요. 장마다 아래 자막이 붙고 마지막에 하이탑 연락처 장면이 나와요. 슬라이드 속 숫자는 원문과 대조하세요.'
    : '노트북LM이 정리한 글자를 그대로 살리고, 모션은 그림을 구역별로 확대·이동하며 훑으면서 핵심 문구만 아래 자막으로 강조해요. 그림 속 숫자는 원문과 대조하세요.';
  $('cmNlmText').value = nlmPrompt();
}

function install() {
  if (!$('detailModalBody') || $('contentMotion')) return;
  const st = document.createElement('style');
  st.textContent = `
  .cm-entry{border-top:1px solid var(--line);padding-top:14px;margin-top:14px;display:grid;gap:10px}
  .cm-entry-actions{display:flex;gap:8px;flex-wrap:wrap}
  #cmMediaList{display:flex;gap:8px;flex-wrap:wrap}.cm-media{font-size:12px;font-weight:700;padding:6px 10px;border-radius:8px;background:var(--navy-soft);color:var(--navy);border:1px solid var(--line)}.cm-media small{color:var(--mist);font-weight:500}
  .ct-box{border-top:1px solid var(--line);padding-top:14px;margin-top:14px;display:grid;gap:10px}
  .ct-grid{display:grid;grid-template-columns:150px 1fr 160px;gap:10px}.ct-grid label,.ct-box>label{display:grid;gap:5px;font-size:12px;font-weight:700;color:var(--mist)}
  .ct-grid select,.ct-grid input,.ct-box textarea{border:1px solid var(--line-strong);border-radius:9px;padding:9px;background:#fff;font-size:13px;width:100%}
  #ctPlatforms{display:flex;gap:6px;flex-wrap:wrap}#ctPlatforms label{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;padding:5px 9px;border:1px solid var(--line);border-radius:999px;background:#fff;cursor:pointer}
  #ctSimilar{font-size:12.5px;font-weight:700;color:var(--ink-2);display:flex;gap:6px;flex-wrap:wrap;align-items:center}.ct-sim{font-size:12px;border:1px solid #F3E0A4;background:#FBF5E6;color:#7C580F;border-radius:8px;padding:5px 9px;cursor:pointer}
  .ct-foot{display:flex;gap:10px;align-items:center}.ct-foot small{color:var(--mist)}
  #addDupWarn{font-size:12.5px;font-weight:700;color:#7C580F;background:#FBF5E6;border:1px solid #F3E0A4;border-radius:9px;padding:8px 10px;margin-top:6px;line-height:1.6}
  #contentMotion{position:fixed;inset:0;z-index:112;background:#eef1f7;display:flex;flex-direction:column;color:var(--ink)}#contentMotion[hidden]{display:none}
  .cm-top{background:var(--navy-deep);color:#fff;padding:13px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px}.cm-top h2{margin:0 0 3px;font-size:17px}.cm-top p{margin:0;font-size:12px;color:#dce4f7}.cm-top button{background:transparent;color:#fff;border:1px solid #65708e;border-radius:8px;padding:8px 14px;cursor:pointer}
  .cm-tabs{display:flex;gap:6px;padding:10px 18px;background:#fff;border-bottom:1px solid var(--line);overflow-x:auto}.cm-tab{height:36px;padding:0 14px;border-radius:9px;border:1px solid var(--line);background:#fff;font-weight:800;font-size:13px;cursor:pointer;white-space:nowrap}.cm-tab.active{background:var(--navy);color:#fff;border-color:var(--navy)}
  .cm-body{flex:1;overflow:auto;padding:16px 18px}.cm-grid{display:grid;grid-template-columns:minmax(300px,1fr) minmax(280px,420px);gap:16px;max-width:1100px;margin:auto}
  .cm-panel{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px;min-width:0}.cm-panel h3{margin:0 0 12px;font-size:14px}
  .cm-fields{display:grid;gap:12px}.cm-fields label{display:grid;gap:5px;font-size:12px;font-weight:700}.cm-fields input,.cm-fields textarea,.cm-fields select,#cmNlmPane select,#cmNlmPane textarea,#cmInfoSize{border:1px solid var(--line-strong);border-radius:9px;padding:9px;background:#fff;width:100%;font:inherit;font-size:13px}
  .cm-point{display:grid;grid-template-columns:30px 1fr 30px;gap:8px;align-items:start}.cm-point b{color:#cb6428;padding-top:9px}.cm-point>div{display:grid;gap:6px}.cm-point button{border:1px solid var(--line);background:#fff;border-radius:8px;height:34px;cursor:pointer}
  #cmPoints{display:grid;gap:10px}.cm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.cm-row button,.cm-foot button{border:1px solid var(--line-strong);background:#fff;border-radius:8px;padding:9px 12px;font-size:12.5px;font-weight:700;cursor:pointer}
  .cm-two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.cm-hint{font-size:11.5px;color:var(--mist);line-height:1.5}
  .cm-prev canvas{width:auto;max-width:100%;max-height:72vh;height:auto;display:block;margin:0 auto;border-radius:8px;box-shadow:0 4px 20px #10274718;background:#ddd}
  .cm-foot{padding:11px 18px;background:#fff;border-top:1px solid var(--line);display:flex;gap:8px;align-items:center;flex-wrap:wrap}.cm-foot .primary{background:var(--navy);color:#fff;border-color:var(--navy)}.cm-foot button:disabled{opacity:.45;cursor:not-allowed}
  #cmStatus{flex:1;min-width:200px;font-size:12.5px;line-height:1.5}#cmStatus.err{color:#b42318}
  .cm-slides{display:grid;gap:8px;margin-bottom:12px}.cm-slide{display:grid;grid-template-columns:96px 1fr;gap:8px;align-items:start;border:1px solid var(--line);border-radius:10px;padding:8px;background:#fff}.cm-slide img{width:96px;border-radius:6px;border:1px solid var(--line)}.cm-slide>div{display:grid;gap:5px}.cm-slide input,.cm-slide textarea{border:1px solid var(--line-strong);border-radius:8px;padding:7px;font:inherit;font-size:12.5px;width:100%}
  .cm-pickle{margin-top:14px;border-top:1px solid var(--line);padding-top:12px;display:grid;gap:8px}#cmPickleText{border:1px solid var(--line-strong);border-radius:9px;padding:9px;width:100%;font:inherit;font-size:12.5px;line-height:1.6}
  .cm-steps{margin:0 0 12px;padding-left:18px;font-size:13px;line-height:1.8}.cm-steps b{color:var(--navy)}
  @media(max-width:760px){.cm-grid{grid-template-columns:1fr}.cm-prev{max-width:360px;margin:auto;width:100%}.ct-grid{grid-template-columns:1fr 1fr}.ct-grid label:nth-child(2){grid-column:1/-1}}`;
  document.head.appendChild(st);

  // 카드 상세 안: 제작 버튼 + 주제 기록
  const entry = document.createElement('section'); entry.className = 'cm-entry';
  entry.innerHTML = `<strong>인포그래픽 · 모션 · 노트북LM</strong>
    <div class="cm-entry-actions"><button type="button" class="btn-sm" data-cm-open="info">📊 인포그래픽 만들기</button><button type="button" class="btn-sm" data-cm-open="motion">🎬 모션 영상 만들기</button><button type="button" class="btn-sm" data-cm-open="nlm">🧾 노트북LM으로 만들기</button></div>
    <small class="cm-hint">한글은 그림이 아니라 코드로 얹어요. 하단에 하이탑부동산 031-949-8969 띠가 항상 들어갑니다.</small>
    <div id="cmMediaList"></div>`;
  const topic = document.createElement('section'); topic.className = 'ct-box';
  topic.innerHTML = `<strong>🗂 주제 기록 <small style="font-weight:600;color:var(--mist)">— 같은 주제가 겹치지 않게 남겨요</small></strong>
    <div id="ctSimilar"></div>
    <div class="ct-grid"><label>파트<select id="ctPart">${PARTS.map(p => `<option>${p}</option>`).join('')}</select></label><label>사용한 소스 (출처 이름·링크)<input id="ctSources" maxlength="500" placeholder="예: 국세청 부가세 안내, 2026.12.01"></label><label>발행일<input type="date" id="ctDate"></label></div>
    <div id="ctPlatforms">${PLATFORMS.map(p => `<label><input type="checkbox" value="${p}">${p}</label>`).join('')}</div>
    <div class="ct-foot"><button type="button" class="btn-sm" id="ctSave">주제 기록 저장</button><small id="ctSaved"></small></div>`;
  // 카드뉴스 제작 섹션의 비활성 버튼(인포그래픽·모션)은 숨기고 여기 버튼을 씁니다
  document.querySelectorAll('.studio-entry button[disabled]').forEach(b => { b.hidden = true; });
  $('detailModalBody').appendChild(entry); $('detailModalBody').appendChild(topic);

  const dlg = document.createElement('section'); dlg.id = 'contentMotion'; dlg.hidden = true; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
  dlg.innerHTML = `<header class="cm-top"><div><h2>하이탑 인포그래픽 · 모션 제작</h2><p id="cmContext"></p></div><button type="button" id="cmClose">닫기</button></header>
  <nav class="cm-tabs"><button class="cm-tab" data-cm="info">📊 인포그래픽</button><button class="cm-tab" data-cm="motion">🎬 모션 영상</button><button class="cm-tab" data-cm="nlm">🧾 노트북LM</button></nav>
  <div class="cm-body"><div class="cm-grid">
    <section class="cm-panel"><h3>내용 편집</h3>${deckEditorHtml()}</section>
    <section class="cm-panel cm-prev">
      <div id="cmInfoPane"><h3>인포그래픽 미리보기</h3><div class="cm-two" style="margin-bottom:10px"><label style="font-size:12px;font-weight:700;display:grid;gap:5px">모양<select id="cmStyle" class="cm-sel" style="border:1px solid var(--line-strong);border-radius:9px;padding:9px"><option value="steps">① 단계 흐름형</option><option value="check">② 체크리스트형</option><option value="grid">③ 번호 카드형</option></select></label><label style="font-size:12px;font-weight:700;display:grid;gap:5px">크기<select id="cmInfoSize"><option value="1920">세로 1080×1920 (쇼츠·블로그)</option><option value="1350">인스타 1080×1350</option></select></label></div><canvas id="cmInfoCanvas" width="1080" height="1920"></canvas></div>
      <div id="cmMotionPane" hidden><h3>모션 미리보기 <small id="cmMotionTime" class="cm-hint"></small></h3><div id="cmSlidesBox" hidden></div><label id="cmLayoutWrap" style="font-size:12px;font-weight:700;display:grid;gap:5px;margin-bottom:10px">그림을 쓰는 방식<select id="cmLayout" style="border:1px solid var(--line-strong);border-radius:9px;padding:9px"><option value="overlay">그림 위에 큰 글자 (글자 없는 그림용)</option><option value="caption">그림을 훑고 아래 자막 (글자 있는 그림용)</option></select></label><canvas id="cmMotionCanvas" width="1080" height="1920"></canvas><video id="cmVideo" controls playsinline hidden style="width:100%;margin-top:10px;border-radius:8px"></video><div class="cm-pickle"><div class="cm-row" style="justify-content:space-between"><b style="font-size:13px">🤖 피클에게 음악·TTS 맡기기</b><button type="button" id="cmPickleMake">대본표 만들기</button></div><textarea id="cmPickleText" rows="12" hidden placeholder="대본표"></textarea><div class="cm-row" id="cmPickleBtns" hidden><button type="button" id="cmPickleCopy">📋 지시서 복사</button><span class="cm-hint">MP4를 먼저 드라이브에 저장하면 영상 링크가 함께 들어가요. 대본은 고쳐서 복사해도 돼요.</span></div></div></div>
      <div id="cmNlmPane" hidden><h3>노트북LM 반자동</h3>
        <ol class="cm-steps" id="cmNlmSteps"></ol><label style="font-size:12px;font-weight:700;display:grid;gap:5px;margin-bottom:10px">노트북LM에서 만들 것<select id="cmNlmKind"><option value="slides">📑 슬라이드 (여러 장 → 장면별 모션)</option><option value="info">🖼 인포그래픽 (한 장 → 훑는 모션)</option></select></label>
        <div class="cm-two" style="margin-bottom:10px"><label style="font-size:12px;font-weight:700;display:grid;gap:5px">노트북LM 스타일<select id="cmNlmStyle">${Object.keys(NLM_STYLES).map(s => `<option>${s}</option>`).join('')}</select></label><label id="cmNlmNoTextWrap" style="font-size:12px;font-weight:700;display:flex;gap:6px;align-items:center;margin-top:20px"><input type="checkbox" id="cmNlmNoText"> 글자 없이 받기</label></div>
        <textarea id="cmNlmText" rows="14"></textarea>
        <div class="cm-row" style="margin-top:10px"><button type="button" id="cmNlmCopy">📋 프롬프트 복사</button><button type="button" id="cmNlmOpen">🔗 노트북LM 열기</button><button type="button" id="cmNlmUpload">📥 결과 올리기 (PDF·PNG)</button><button type="button" id="cmNlmToMotion">🎬 모션 만들기</button></div>
        <p class="cm-hint" id="cmNlmHint"></p>
      </div>
    </section>
  </div></div>
  <footer class="cm-foot"><div id="cmStatus" role="status" aria-live="polite"></div><button type="button" id="cmDraftSave">💾 작업 저장</button><button type="button" id="cmMake" class="primary">⬇ PNG 다운로드</button><button type="button" id="cmSave">드라이브 + 카드에 저장</button></footer>`;
  document.body.appendChild(dlg);

  // 이벤트
  entry.addEventListener('click', e => { const b = e.target.closest('[data-cm-open]'); if (b) open(b.dataset.cmOpen); });
  topic.addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) B().openCard(b.dataset.open); });
  $('ctSave').onclick = () => saveTopic().catch(e => { $('ctSaved').textContent = '저장 실패: ' + e.message; });
  $('cmClose').onclick = close;
  $('cmDraftSave').onclick = async () => { if (busy) return; busy = true; updateSaveButtons(); try { await saveDraft(); } catch (e) { toast('저장 실패: ' + e.message, true); } finally { busy = false; updateSaveButtons(); } };
  dlg.querySelector('.cm-tabs').onclick = e => { const b = e.target.closest('[data-cm]'); if (b && !busy) setMode(b.dataset.cm); };
  $('cmTitle').oninput = () => { deck.title = $('cmTitle').value; redraw(); };
  $('cmSub').oninput = () => { deck.subtitle = $('cmSub').value; redraw(); };
  $('cmPart').onchange = () => { deck.part = $('cmPart').value; redraw(); };
  $('cmDate').oninput = () => { deck.date = $('cmDate').value || today(); redraw(); };
  $('cmSource').oninput = () => { deck.source = $('cmSource').value; redraw(); };
  $('cmStyle').onchange = () => { deck.style = $('cmStyle').value; redraw(); };
  $('cmInfoSize').onchange = redraw;
  $('cmLayout').onchange = () => { deck.layout = $('cmLayout').value; redraw(); };
  $('cmPickleMake').onclick = () => { $('cmPickleText').value = pickleScript(); $('cmPickleText').hidden = false; $('cmPickleBtns').hidden = false; toast('대본표를 만들었어요. 확인 후 [지시서 복사] → 피클에게 MP4와 함께 보내 주세요.'); };
  $('cmPickleText').addEventListener('input', () => { draftDirty = true; });
  $('cmPickleCopy').onclick = async () => { try { await navigator.clipboard.writeText($('cmPickleText').value); toast('피클 작업 지시서를 복사했어요.'); } catch (e) { $('cmPickleText').select(); toast('자동 복사가 막혀 있어요. 글을 길게 눌러 복사해 주세요.', true); } };
  $('cmPoints').addEventListener('input', e => { const el = e.target.closest('[data-pi]'); if (!el) return; deck.points[Number(el.dataset.pi)][el.dataset.k] = el.value; redraw(); });
  $('cmPoints').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; if (deck.points.length <= 2) return toast('항목은 2개 이상 있어야 해요.', true); deck.points.splice(Number(b.dataset.del), 1); renderPoints(); redraw(); });
  $('cmAddPoint').onclick = () => { if (deck.points.length >= 6) return toast('항목은 최대 6개까지예요.', true); deck.points.push({ head: '', body: '' }); renderPoints(); };
  const pick = () => $('cmImgFile').click();
  $('cmPickImg').onclick = pick; $('cmNlmUpload').onclick = pick;
  $('cmClearImg').onclick = () => { bgImg = null; bgName = ''; bgFileId = ''; syncFields(); redraw(); };
  $('cmImgFile').onchange = async () => {
    const files = [...$('cmImgFile').files]; $('cmImgFile').value = ''; if (!files.length) return;
    busy = true; updateSaveButtons(); toast('불러오는 중…');
    try {
      const pdf = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (pdf) {
        if (pdf.size > 60 * 1024 * 1024) throw new Error('PDF는 60MB 이하로 올려 주세요.');
        await setSlides(await pdfToBlobs(pdf), pdf.name); $('cmNlmKind').value = 'slides';
        toast('슬라이드 ' + deck.slides.length + '장을 불러왔어요.' + (mode === 'nlm' ? ' [모션 만들기]를 눌러 주세요.' : ''));
      } else if (files.length > 1) {
        const imgs = files.filter(f => /^image\/(png|jpeg|webp)$/.test(f.type)).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })).slice(0, MAX_SLIDES);
        if (!imgs.length) throw new Error('PNG·JPG·WEBP 그림이나 PDF만 올릴 수 있어요.');
        await setSlides(imgs, imgs[0].name); $('cmNlmKind').value = 'slides';
        toast('그림 ' + imgs.length + '장을 슬라이드로 불러왔어요. (파일 이름 순서)');
      } else {
        await setImage(files[0]); toast('그림을 적용했어요.' + (mode === 'nlm' ? ' [모션 만들기]를 눌러 주세요.' : ''));
      }
      syncFields(); renderSlidesBox(); redraw();
    }
    catch (e) { toast(e.message, true); } finally { busy = false; updateSaveButtons(); }
  };
  $('cmNlmStyle').onchange = () => { $('cmNlmText').value = nlmPrompt(); };
  $('cmNlmNoText').onchange = () => { $('cmNlmText').value = nlmPrompt(); };
  $('cmNlmCopy').onclick = async () => { try { await navigator.clipboard.writeText($('cmNlmText').value); toast('프롬프트를 복사했어요. 노트북LM 스튜디오에서 '+ ($('cmNlmKind').value === 'slides' ? '슬라이드' : '인포그래픽') + ' 맞춤 설정(연필)에 붙여 넣으세요.'); } catch (e) { $('cmNlmText').select(); toast('자동 복사가 막혀 있어요. 글을 길게 눌러 복사해 주세요.', true); } };
  $('cmNlmOpen').onclick = () => window.open('https://notebooklm.google.com/', '_blank', 'noopener');
  $('cmNlmToMotion').onclick = () => {
    if (slideMode()) return setMode('motion');
    if (!bgImg) return toast('먼저 노트북LM 결과(PDF·PNG)를 올려 주세요.', true);
    deck.layout = $('cmNlmNoText').checked ? 'overlay' : 'caption'; $('cmLayout').value = deck.layout; setMode('motion');
  };
  $('cmNlmKind').onchange = nlmUi;
  $('cmSlidesBox').addEventListener('input', e => { const el = e.target.closest('[data-si]'); if (!el) return; deck.slides[Number(el.dataset.si)][el.dataset.k] = el.value; redraw(); });
  $('cmSlidesBox').addEventListener('click', e => { if (e.target.id === 'cmSlidesClear' && confirm('슬라이드를 빼고 기본 모션으로 돌아갈까요?')) clearSlides(); });
  $('cmMake').onclick = async () => {
    if (busy) return; busy = true; updateSaveButtons();
    try {
      if (mode === 'info') {
        const cv = await drawInfographic(deck, Number($('cmInfoSize').value));
        lastPng = await canvasBlob(cv); download(lastPng, stem() + '_인포그래픽.png'); toast('PNG를 내려받았어요.');
      } else {
        cancelAnimationFrame(playing);
        lastVideo = await renderMp4(deck, p => toast('MP4 만드는 중… ' + Math.round(p * 100) + '%'));
        const v = $('cmVideo'); if (v.src) URL.revokeObjectURL(v.src); v.src = URL.createObjectURL(lastVideo); v.hidden = false;
        download(lastVideo, stem() + '_모션.mp4');
        toast('MP4 완성 (' + (lastVideo.size / 1048576).toFixed(1) + 'MB) · 내려받았어요. 배경음은 캡컷에서 얹어 주세요.');
      }
    } catch (e) { toast(e.message || '만들지 못했어요.', true); } finally { busy = false; updateSaveButtons(); }
  };
  $('cmSave').onclick = async () => {
    if (busy) return; busy = true; updateSaveButtons();
    try {
      if (mode === 'info') {
        if (!lastPng) lastPng = await canvasBlob(await drawInfographic(deck, Number($('cmInfoSize').value)));
        await uploadToCard(lastPng, stem() + '_인포그래픽.png', '인포그래픽');
      } else {
        if (!lastVideo) throw new Error('먼저 [MP4 만들기]를 눌러 주세요.');
        if (lastVideo.size > 20 * 1024 * 1024) throw new Error('영상이 20MB를 넘어 드라이브 저장이 안 돼요. 내려받은 파일을 써 주세요.');
        const asset = await uploadToCard(lastVideo, stem() + '_모션.mp4', '모션');
        savedVideoUrl = asset.driveUrl || '';
        if (!$('cmPickleText').hidden) $('cmPickleText').value = pickleScript();
      }
      toast('카드 드라이브 폴더에 저장했어요.'); loadMedia();
    } catch (e) { toast('저장 실패: ' + (e.message || e), true); } finally { busy = false; updateSaveButtons(); }
  };
  window.addEventListener('keydown', e => { if (!$('contentMotion').hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } }, true);

  // 새 소재 추가: 비슷한 주제 경고
  const addTitle = $('addTitle');
  if (addTitle) {
    const warn = document.createElement('div'); warn.id = 'addDupWarn'; warn.hidden = true; addTitle.insertAdjacentElement('afterend', warn);
    let tm; addTitle.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => {
      const sims = similarCards(addTitle.value, '');
      warn.hidden = !sims.length;
      warn.innerHTML = sims.length ? '⚠️ 비슷한 주제가 이미 있어요:<br>' + sims.map(c => '· ' + esc(clip(c['소재제목'], 40)) + ' (' + esc(c['상태']) + ')').join('<br>') : '';
    }, 250); });
  }
}

window.HitopContentMotion = {
  onCardOpen(c) { card = c; if ($('ctPart')) loadTopic().catch(() => {}); if ($('cmMediaList')) { $('cmMediaList').innerHTML = ''; loadMedia().catch(() => {}); } },
  test: { setSlidesFromBlobs: async b => { card = card || B().getActiveCard(); await setSlides(b, 't'); }, slideMode: () => slideMode(), pickleScript: () => pickleScript(), drawInfographic, drawFrame, timeline, deckFromCard, renderMp4, nlmPrompt: () => nlmPrompt(), setDeck: d => { deck = d; }, similar }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
