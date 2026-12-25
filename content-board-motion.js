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
const LISTING_OFFICE = {
  name: '하이탑부동산공인중개사사무소',
  short: '하이탑부동산',
  addr: '경기도 파주시 책향기로 830, 1층',
  rep: '주현희',
  reg: '41480-2016-00026',
  phone: '031-949-8969'
};
const LISTING_TYPES = ['상가', '사무실', '공장·창고', '토지', '아파트', '오피스텔', '지식산업센터', '주택·빌라', '기타'];
const LISTING_DEALS = ['월세', '전세', '매매', '임대'];
const L_STYLE = {
  font: 'Pretendard, "Noto Sans KR", "Malgun Gothic", sans-serif',
  terracotta: '#9E472A',
  goldLine: '#D9B26F',
  white: '#FFFFFF',
  yellow: '#FFE055',
  charcoal: '#1A1614',
  chipBg: 'rgba(26, 22, 20, 0.80)'
};
const BANNED_RE = /(수익\s*보장|무조건|대박|확정|최고\s*수익|원금\s*보장|100%\s*수익|절대\s*손해)/g;
const PARTS = ['법률세금', '통계', '개발교통', '매물', 'AI·도구', '로망드림', '기타'];
const PLATFORMS = ['블로그', '홈페이지', '네이버카페', '유튜브', '인스타', '스레드', '페이스북', '네이버클립'];
const C = { navy: '#102747', deep: '#081840', orange: '#ED7C36', ivory: '#FFFAF0', gold: '#F6C991', mist: '#5B6478' };

let card = null, deck = null, mode = 'info', bgImg = null, bgName = '', playing = 0, lastVideo = null, lastPng = null, busy = false, savedVideoUrl = '', bgFileId = '', draftDirty = false, slideImgs = [];
let listingPhotos = [], listingVoice = null, listingBgm = null, listingPrevAspect = 'vertical', listingOut = null, listingDragIdx = -1;
const slideMode = () => !!(deck && Array.isArray(deck.slides) && deck.slides.length && slideImgs.length === deck.slides.length);

/* ───────────── 공통 ───────────── */
function toast(msg, err) { const el = $('cmStatus'); if (el) { el.textContent = msg; el.classList.toggle('err', !!err); } }
async function fonts() {
  if (!document.fonts) return;
  try { await document.fonts.load('800 80px Paperlogy', '하이탑부동산 가나다 031'); } catch (e) {}
  try { await document.fonts.load('500 40px Paperlogy', '한글'); } catch (e) {}
  try { await document.fonts.load('900 80px Pretendard', '하이탑부동산 월 65만 원 031-949-8969'); } catch (e) {}
  try { await document.fonts.load('700 48px Pretendard', '파주 운정신도시 매물 정보'); } catch (e) {}
  try { await document.fonts.load('500 32px Pretendard', '소재지 등록번호'); } catch (e) {}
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
    const lines = String(c['확인포인트'] || '').split('\n').filter(l => !/^\s*\[검사/.test(l)).map(l => l.replace(/^[\s\-•·*\d.)■▶✔]+/, '').trim()).filter(l => l.length > 3);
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
function measureText(c, text, w, h, size, weight, maxLines = 4, lh = 1.28, font = 'Paperlogy') {
  if (!flat(text)) return 0;
  let lines;
  for (; size > 14; size -= 2) { c.font = weight + ' ' + size + 'px ' + font; lines = wrap(c, text, w); if (lines.length <= maxLines && lines.length * size * lh <= h) break; }
  c.font = weight + ' ' + size + 'px ' + font;
  return Math.min(maxLines, wrap(c, text, w).length) * size * lh;
}
function fitText(c, text, x, y, w, h, size, weight, color, maxLines = 4, align = 'left', lh = 1.28, font = 'Paperlogy') {
  let lines;
  for (; size > 14; size -= 2) { c.font = weight + ' ' + size + 'px ' + font; lines = wrap(c, text, w); if (lines.length <= maxLines && lines.length * size * lh <= h) break; }
  c.font = weight + ' ' + size + 'px ' + font; lines = wrap(c, text, w).slice(0, maxLines);
  c.fillStyle = color; c.textBaseline = 'top'; c.textAlign = align;
  const ax = align === 'center' ? x + w / 2 : align === 'right' ? x + w : x;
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
  const font = opts.font || 'Paperlogy', lhK = opts.lh || 1.22, maxLines = opts.maxLines || 3;
  if (opts.maxH) {
    let lines;
    for (; size > 18; size -= 2) {
      c.font = weight + ' ' + size + 'px ' + font;
      lines = wrap(c, text, w);
      if (lines.length <= maxLines && lines.length * size * lhK <= opts.maxH) break;
    }
  }
  c.font = weight + ' ' + size + 'px ' + font;
  const lines = wrap(c, text, w).slice(0, maxLines), lh = size * lhK;
  let k = 0; const total = lines.reduce((a, l) => a + l.split(' ').length, 0);
  lines.forEach((line, li) => {
    const words = line.split(' '); const lw = c.measureText(line).width;
    let cx = opts.center ? x + (w - lw) / 2 : x;
    words.forEach(word => {
      const ww = c.measureText(word).width, local = clamp((t - k * (opts.step ?? 0.07)) / (opts.wordDur ?? 0.45));
      if (local > 0) {
        const s = .55 + .45 * easeBack(local), a = clamp(local * 2);
        c.save(); c.globalAlpha = a; c.translate(cx + ww / 2, y + li * lh + size / 2 + (1 - easeOut(local)) * (opts.rise ?? 40)); c.scale(s, s);
        if (opts.shadow) { c.shadowColor = 'rgba(0,0,0,.72)'; c.shadowBlur = 16; c.shadowOffsetY = 4; }
        if (opts.highlight && k === 0) { c.fillStyle = C.orange; rr(c, -ww / 2 - 12, -size / 2 - 4, ww + 24, size + 12, 12); c.fill(); c.fillStyle = '#fff'; }
        else c.fillStyle = color;
        c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(word, 0, 2); c.restore();
      }
      cx += ww + c.measureText(' ').width; k++;
    });
  });
  return { height: lines.length * lh, words: total, size };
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
async function renderMp4(d, onProgress, opts = {}) {
  if (!('VideoEncoder' in window)) throw new Error('이 브라우저는 영상 만들기를 지원하지 않아요. PC 크롬·엣지 또는 최신 갤럭시 크롬에서 열어 주세요.');
  await fonts();
  const { Muxer, ArrayBufferTarget } = await loadMuxer();
  const vw = opts.width || W, vh = opts.height || H, fps = opts.fps || FPS;
  const bitrate = opts.bitrate || (vw * vh >= 1920 * 1080 ? 8e6 : 6e6);
  let codec = null;
  for (const cand of ['avc1.640029', 'avc1.640028', 'avc1.4d0029', 'avc1.4d0028', 'avc1.42e029', 'avc1.42e028']) {
    try { const s = await VideoEncoder.isConfigSupported({ codec: cand, width: vw, height: vh, bitrate, framerate: fps }); if (s.supported) { codec = cand; break; } } catch (e) {}
  }
  if (!codec) throw new Error('이 기기에서 MP4 인코딩을 지원하지 않아요. PC 크롬에서 다시 시도해 주세요.');

  let useAudio = false, audioCfg = null;
  const audioBuffer = opts.audioBuffer || null;
  if (audioBuffer && 'AudioEncoder' in window && 'AudioData' in window) {
    try {
      const cand = { codec: 'mp4a.40.2', sampleRate: audioBuffer.sampleRate, numberOfChannels: audioBuffer.numberOfChannels, bitrate: 128000 };
      const sup = await AudioEncoder.isConfigSupported(cand);
      if (sup.supported) { useAudio = true; audioCfg = cand; }
    } catch (e) {}
    if (!useAudio && opts.onAudioFallback) opts.onAudioFallback();
  } else if (audioBuffer && opts.onAudioFallback) {
    opts.onAudioFallback();
  }

  const muxerOpts = { target: new ArrayBufferTarget(), video: { codec: 'avc', width: vw, height: vh }, fastStart: 'in-memory' };
  if (useAudio) muxerOpts.audio = { codec: 'aac', numberOfChannels: audioCfg.numberOfChannels, sampleRate: audioCfg.sampleRate };
  const muxer = new Muxer(muxerOpts);

  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { encErr = e; } });
  enc.configure({ codec, width: vw, height: vh, bitrate, framerate: fps });

  let aEnc = null, aErr = null;
  if (useAudio) {
    aEnc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: e => { aErr = e; } });
    aEnc.configure(audioCfg);
  }

  const cv = document.createElement('canvas'); cv.width = vw; cv.height = vh; const c = cv.getContext('2d');
  const tl = opts.tl || timeline(d), draw = opts.draw || drawFrame, frames = Math.max(1, Math.ceil(tl.total * fps));
  for (let f = 0; f < frames; f++) {
    if (encErr) throw encErr;
    draw(c, d, tl, f / fps, vw, vh);
    const vf = new VideoFrame(cv, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
    enc.encode(vf, { keyFrame: f % (fps * 2) === 0 }); vf.close();
    if (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 0));
    if (f % 10 === 0) { onProgress && onProgress(f / frames * (useAudio ? 0.92 : 1)); await new Promise(r => setTimeout(r, 0)); }
  }
  await enc.flush(); enc.close();

  if (useAudio && aEnc) {
    const ch = audioBuffer.numberOfChannels, sr = audioBuffer.sampleRate, len = audioBuffer.length, step = 1024;
    const chData = []; for (let i = 0; i < ch; i++) chData.push(audioBuffer.getChannelData(i));
    for (let off = 0; off < len; off += step) {
      if (aErr) throw aErr;
      const n = Math.min(step, len - off);
      const planar = new Float32Array(n * ch);
      for (let i = 0; i < ch; i++) planar.set(chData[i].subarray(off, off + n), i * n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round(off * 1e6 / sr), data: planar });
      aEnc.encode(ad); ad.close();
      if (aEnc.encodeQueueSize > 16) await new Promise(r => setTimeout(r, 0));
    }
    await aEnc.flush(); aEnc.close();
    onProgress && onProgress(1);
  }

  muxer.finalize();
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
  box.innerHTML = (data || []).length ? data.map(m => `<a class="cm-media" href="${esc(m.drive_url || '#')}" target="_blank" rel="noopener">${m.kind === '모션' ? '🎬' : m.kind === '노트북LM' ? '🧾' : m.kind === '매물영상' ? '🏠' : '📊'} ${esc(m.name || m.kind)} <small>${esc(String(m.created_at).slice(0, 10))}</small></a>`).join('') : '';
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

/* ───────────── 매물 영상 (🏠 사진 → 쇼츠 · 본영상 자동 제작) ───────────── */
const MAX_LISTING_PHOTOS = 15;
const LISTING_LEGAL_LINES = [
  LISTING_OFFICE.name,
  '소재지: ' + LISTING_OFFICE.addr,
  '대표 공인중개사: ' + LISTING_OFFICE.rep,
  '중개사무소 등록번호: ' + LISTING_OFFICE.reg,
  '전화: ' + LISTING_OFFICE.phone
];
const cleanHype = s => flat(String(s || '').replace(BANNED_RE, '').replace(/\s{2,}/g, ' '));
function emptyListing() {
  return { type: '', location: '', area: '', deal: '', deposit: '', rent: '', salePrice: '', maint: '', pros: ['', '', ''], coverIdx: 0, photos: [] };
}
function listingFromCard(c) {
  const l = emptyListing();
  if (!c) return l;
  const title = flat(c['소재제목']), comment = flat(c['한줄코멘트']), points = String(c['확인포인트'] || '').split('\n').filter(l => !/^\s*\[검사/.test(l)).join('\n'), body = String(c['본문'] || '');
  const full = [title, comment, points, body].join('\n');
  for (const t of LISTING_TYPES) {
    if (t === '기타') continue;
    const pat = t === '공장·창고' ? /공장|창고/ : t === '주택·빌라' ? /주택|빌라|타운하우스|전원/ : new RegExp(t);
    if (pat.test(title) || pat.test(c['분류'] || '') || pat.test(comment)) { l.type = t; break; }
  }
  if (/월세/.test(title) || /월세/.test(comment)) l.deal = '월세';
  else if (/전세/.test(title) || /전세/.test(comment)) l.deal = '전세';
  else if (/매매/.test(title) || /매매/.test(comment)) l.deal = '매매';
  else if (/임대/.test(title) || /임대/.test(comment)) l.deal = '임대';
  else if (/\d[\d,]*\s*\/\s*\d[\d,]*/.test(title + ' ' + comment)) l.deal = '월세';

  const locLabel = full.match(/(?:소재지|위치|입지)\s*[:：]\s*([^\n,.]{2,36})/);
  if (locLabel) l.location = clip(locLabel[1], 34);
  else {
    const locM = (title + ' ' + comment).match(/(?:운정|야당|와동|동패|목동|다율|산내|가람|해솔|한빛|금촌|교하|파주|문산|탄현|조리|광탄|월롱|법원)[가-힣0-9\s·]{0,16}?(?:역\s*도보\s*\d+분|신도시|지구|단지|동|읍|면|로\s*\d+)/);
    if (locM && flat(locM[0]).length >= 3) l.location = clip(locM[0], 34);
  }
  const areaM = full.match(/(?:전용|공급|연면적|대지|계약)?\s*\d+(?:\.\d+)?\s*(?:평|㎡|m²|m2)(?:\s*\(\s*\d+(?:\.\d+)?\s*(?:평|㎡|m²|m2)\s*\))?/i);
  if (areaM) l.area = flat(areaM[0]);

  const slashM = (title + ' ' + comment).match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
  if (slashM) { l.deposit = slashM[1]; l.rent = slashM[2]; if (!l.deal) l.deal = '월세'; }
  const depM = full.match(/(?:보증금|전세(?:가)?)\s*[:：]?\s*(\d[\d.,]*(?:\s*억)?(?:\s*\d[\d,]*)?\s*(?:천|만)?\s*원?)/);
  if (depM && !l.deposit) l.deposit = flat(depM[1]).replace(/[.,]+$/, '');
  const rentM = full.match(/월세?\s*[:：]?\s*(\d[\d.,]*\s*(?:만|천)?\s*원?)/);
  if (rentM && !l.rent && (l.deal === '월세' || l.deal === '임대' || /월세/.test(rentM[0]))) l.rent = flat(rentM[1]).replace(/[.,]+$/, '');
  const saleM = full.match(/매매(?:가)?\s*[:：]?\s*(\d[\d.,]*(?:\s*억)?(?:\s*\d[\d,]*)?\s*(?:천|만)?\s*원?)/);
  if (saleM && !l.salePrice) l.salePrice = flat(saleM[1]).replace(/[.,]+$/, '');
  const maintM = full.match(/관리비\s*[:：]?\s*([^\n,.]{1,18})/);
  if (maintM) l.maint = clip(maintM[1].replace(/[.,]+$/, ''), 18);

  const candPros = [];
  if (comment && comment.length >= 4 && comment.length <= 50) candPros.push(cleanHype(comment));
  points.split('\n').map(x => cleanHype(x.replace(/^[\s\-•·*\d.)■▶✔]+/, ''))).filter(x => x.length >= 4 && x.length <= 50).forEach(x => { if (!candPros.includes(x)) candPros.push(x); });
  for (let i = 0; i < 3; i++) l.pros[i] = clip(candPros[i] || '', 42);
  return l;
}
function ensureListing() {
  if (!deck) deck = deckFromCard(card || {});
  if (!deck.listing) deck.listing = listingFromCard(card);
  if (!Array.isArray(deck.listing.pros)) deck.listing.pros = ['', '', ''];
  while (deck.listing.pros.length < 3) deck.listing.pros.push('');
  if (!Array.isArray(deck.listing.photos)) deck.listing.photos = [];
  return deck.listing;
}
function fmtMoney(raw) {
  const s = flat(raw); if (!s) return '';
  if (/별도|없음|문의|협의/.test(s)) return s;
  if (/^\d[\d,]*$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    if (!Number.isFinite(n)) return s;
    return n.toLocaleString('ko-KR') + '만 원';
  }
  return s.replace(/만원/g, '만 원').replace(/억원/g, '억 원').replace(/천원/g, '천 원').replace(/\s+/g, ' ').trim();
}
function listingHasPrice(l) {
  if (!l) return false;
  if (l.deal === '매매') return !!flat(l.salePrice);
  if (l.deal === '전세') return !!flat(l.deposit);
  if (l.deal === '월세' || l.deal === '임대') return !!(flat(l.rent) || flat(l.deposit));
  return !!(flat(l.salePrice) || flat(l.rent) || flat(l.deposit));
}
function heroPriceInfo(l) {
  const deal = flat(l.deal), dep = fmtMoney(l.deposit), rent = fmtMoney(l.rent), sale = fmtMoney(l.salePrice);
  if (deal === '월세' || deal === '임대') {
    if (rent) return { main: '월 ' + rent, sub: [dep ? '보증금 ' + dep : '', flat(l.area)].filter(Boolean).join('  ·  ') };
    if (dep) return { main: '보증금 ' + dep, sub: [deal, flat(l.area)].filter(Boolean).join('  ·  ') };
  } else if (deal === '전세') {
    if (dep) return { main: '전세 ' + dep, sub: [flat(l.type), flat(l.area)].filter(Boolean).join('  ·  ') };
  } else if (deal === '매매') {
    if (sale) return { main: '매매 ' + sale, sub: [flat(l.type), flat(l.area)].filter(Boolean).join('  ·  ') };
  } else {
    if (sale) return { main: sale, sub: [flat(l.type), flat(l.area)].filter(Boolean).join('  ·  ') };
    if (rent) return { main: '월 ' + rent, sub: [dep ? '보증금 ' + dep : '', flat(l.area)].filter(Boolean).join('  ·  ') };
    if (dep) return { main: dep, sub: [flat(l.type), flat(l.area)].filter(Boolean).join('  ·  ') };
  }
  return { main: [flat(l.type), flat(l.area)].filter(Boolean).join(' ') || flat(l.location) || '파주 운정 매물 안내', sub: flat(l.location) && (l.type || l.area) ? flat(l.location) : '' };
}
function listingPriceRows(l) {
  const rows = [];
  if (flat(l.deal)) rows.push({ k: '거래 형태', v: flat(l.deal), accent: false });
  if (l.deal === '매매') {
    if (flat(l.salePrice)) rows.push({ k: '매매가', v: fmtMoney(l.salePrice), accent: true });
  } else if (l.deal === '전세') {
    if (flat(l.deposit)) rows.push({ k: '전세가', v: fmtMoney(l.deposit), accent: true });
  } else {
    if (flat(l.deposit)) rows.push({ k: '보증금', v: fmtMoney(l.deposit), accent: true });
    if (flat(l.rent)) rows.push({ k: '월세', v: fmtMoney(l.rent), accent: true });
    if (!l.deal && flat(l.salePrice)) rows.push({ k: '매매가', v: fmtMoney(l.salePrice), accent: true });
  }
  if (flat(l.maint)) rows.push({ k: '관리비', v: fmtMoney(l.maint), accent: false });
  if (flat(l.area)) rows.push({ k: '면적', v: flat(l.area), accent: false });
  if (flat(l.location)) rows.push({ k: '위치', v: flat(l.location), accent: false });
  return rows;
}
function missingListingFields(l) {
  const m = [];
  if (!flat(l.location)) m.push('위치(소재지)');
  if (!flat(l.area)) m.push('면적');
  if (!flat(l.deal)) m.push('거래 형태');
  if (!listingHasPrice(l)) m.push('가격');
  return m;
}
function listingBannedMatches(l) {
  const texts = [l.type, l.location, l.area, l.deal, l.deposit, l.rent, l.salePrice, l.maint, ...(l.pros || []), ...listingPhotos.map(p => p.caption || '')].join(' ');
  return [...new Set((texts.match(BANNED_RE) || []).map(x => flat(x)))];
}

/* ───────────── 한글 숫자 읽기 (내레이션용) ───────────── */
function intToKorean(num) {
  const n = Math.floor(Math.abs(Number(num)));
  if (!Number.isFinite(n)) return String(num);
  if (n === 0) return '영';
  const digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const small = ['', '십', '백', '천'];
  const big = ['', '만', '억', '조'];
  const read4 = v => {
    let out = '';
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(v / Math.pow(10, i)) % 10;
      if (!d) continue;
      if (d === 1 && i > 0) out += small[i];
      else out += digits[d] + small[i];
    }
    return out;
  };
  let rem = n, unit = 0, parts = [];
  while (rem > 0 && unit < big.length) {
    const chunk = rem % 10000;
    if (chunk > 0) {
      const txt = (chunk === 1 && unit === 1) ? '' : read4(chunk);
      parts.unshift(txt + big[unit]);
    }
    rem = Math.floor(rem / 10000); unit++;
  }
  return parts.join(' ').trim();
}
function numToKorean(text) {
  let s = String(text || '');
  s = s.replace(/031-949-8969/g, '공삼일 구사구에 팔구육구');
  s = s.replace(/㎡|m²|m2/gi, ' 제곱미터');
  s = s.replace(/%/g, ' 퍼센트');
  s = s.replace(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/g, (_, a, b) => '보증금 ' + intToKorean(a.replace(/,/g, '')) + '만 원, 월세 ' + intToKorean(b.replace(/,/g, '')) + '만 원');
  s = s.replace(/(\d[\d,]*)\.(\d+)/g, (_, a, b) => {
    const digs = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
    return intToKorean(a.replace(/,/g, '')) + ' 점 ' + b.split('').map(ch => digs[Number(ch)] || ch).join('');
  });
  s = s.replace(/\d[\d,]*/g, m => intToKorean(m.replace(/,/g, '')));
  return flat(s);
}

/* ───────────── 매물 사진 자동 회전·축소 + 음성 구간 분석 ───────────── */
async function loadListingPhotoFile(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    throw new Error('사진 파일(JPG·PNG·WEBP)만 올릴 수 있어요.');
  }
  let src = null, closeBitmap = false;
  if (typeof createImageBitmap === 'function') {
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); closeBitmap = true; } catch (e) {}
  }
  if (!src) {
    src = await blobImage(file);
  }
  const blob = await shrink(src, 1920);
  if (closeBitmap && src.close) src.close();
  const img = await blobImage(blob);
  return { img, url: img.src, blob, name: file.name, w: img.width, h: img.height, fileId: '', caption: '' };
}
function detectSpeechSegments(audioBuf) {
  const sr = audioBuf.sampleRate, len = audioBuf.length, ch = audioBuf.numberOfChannels;
  const mono = new Float32Array(len);
  for (let c = 0; c < ch; c++) { const d = audioBuf.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += d[i] / ch; }
  const win = Math.max(1, Math.floor(sr * 0.05)), nWin = Math.floor(len / win);
  const rms = new Float32Array(nWin);
  let peak = 0;
  for (let w = 0; w < nWin; w++) {
    let sum = 0, base = w * win;
    for (let i = 0; i < win; i++) { const v = mono[base + i]; sum += v * v; }
    const r = Math.sqrt(sum / win); rms[w] = r; if (r > peak) peak = r;
  }
  const thresh = Math.max(0.012, peak * 0.085);
  const minSil = 7; // 0.35s
  const minSp = 9; // 0.45s
  const segs = [];
  let inSp = false, spStart = 0, silCount = 0;
  for (let w = 0; w < nWin; w++) {
    const loud = rms[w] >= thresh;
    if (loud) {
      if (!inSp) { inSp = true; spStart = w; }
      silCount = 0;
    } else if (inSp) {
      silCount++;
      if (silCount >= minSil) {
        const spEnd = w - silCount + 1;
        if (spEnd - spStart >= minSp) segs.push({ start: spStart * 0.05, end: spEnd * 0.05 });
        inSp = false; silCount = 0;
      }
    }
  }
  if (inSp && nWin - spStart >= minSp) segs.push({ start: spStart * 0.05, end: audioBuf.duration });
  return segs;
}
async function decodeAudioFile(file) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('이 브라우저는 음성 파일 읽기를 지원하지 않아요.');
  const ctx = new AC();
  try { return await ctx.decodeAudioData(await file.arrayBuffer()); }
  finally { ctx.close().catch(() => {}); }
}
async function mixListingAudio(totalSec, voiceBuf, bgmBuf) {
  if (!voiceBuf && !bgmBuf) return null;
  const sr = 48000, frames = Math.max(1, Math.ceil(totalSec * sr));
  const off = new OfflineAudioContext(2, frames, sr);
  if (voiceBuf) {
    const src = off.createBufferSource(); src.buffer = voiceBuf;
    const g = off.createGain(); g.gain.setValueAtTime(1.0, 0);
    src.connect(g); g.connect(off.destination); src.start(0);
  }
  if (bgmBuf) {
    const src = off.createBufferSource(); src.buffer = bgmBuf; src.loop = true;
    const g = off.createGain();
    const vol = voiceBuf ? 0.14 : 0.28;
    g.gain.setValueAtTime(vol, 0);
    if (totalSec > 1.5) {
      g.gain.setValueAtTime(vol, Math.max(0, totalSec - 1.2));
      g.gain.linearRampToValueAtTime(0.001, totalSec);
    }
    src.connect(g); g.connect(off.destination); src.start(0);
  }
  return await off.startRendering();
}

/* ───────────── 매물 영상 타임라인 · 대본 · 텍스트 생성 ───────────── */
function getCoverIdx(l, photos) {
  if (!photos.length) return 0;
  return clamp(Math.floor(l.coverIdx || 0), 0, photos.length - 1);
}
function listingSceneNarration(sc, l) {
  const loc = cleanHype(l.location), type = flat(l.type), area = flat(l.area);
  if (sc.type === 'hero') {
    const hp = heroPriceInfo(l);
    const lead = [loc, type].filter(Boolean).join(' ');
    const line = lead ? `${lead} 매물, ${hp.main} 조건으로 나왔습니다.` : `${hp.main} 매물을 소개합니다.`;
    return numToKorean(cleanHype(line));
  }
  if (sc.type === 'location') {
    const extra = [type, area].filter(Boolean).join(' ');
    return numToKorean(cleanHype(extra ? `위치는 ${loc}이며, ${extra} 구성입니다.` : `위치는 ${loc}입니다.`));
  }
  if (sc.type === 'photo') {
    if (flat(sc.caption)) return numToKorean(endP(cleanHype(sc.caption)));
    return numToKorean(`${sc.photoIndex + 1}번째 현장 공간 모습입니다.`);
  }
  if (sc.type === 'price') {
    const parts = [];
    if (l.deal === '매매' && flat(l.salePrice)) parts.push('매매가 ' + fmtMoney(l.salePrice));
    else if (l.deal === '전세' && flat(l.deposit)) parts.push('전세가 ' + fmtMoney(l.deposit));
    else {
      if (flat(l.deposit)) parts.push('보증금 ' + fmtMoney(l.deposit));
      if (flat(l.rent)) parts.push('월세 ' + fmtMoney(l.rent));
      if (!l.deal && flat(l.salePrice)) parts.push('매매가 ' + fmtMoney(l.salePrice));
    }
    if (flat(l.maint)) parts.push('관리비 ' + fmtMoney(l.maint));
    if (area) parts.push('면적 ' + area);
    return numToKorean(cleanHype(parts.length ? '거래 조건은 ' + parts.join(', ') + '입니다.' : '거래 조건을 확인해 주세요.'));
  }
  return OUTRO_LINE;
}
function buildListingTimeline(l, photos, aspect = 'vertical', voice = null) {
  const isWide = aspect === 'horizontal';
  const coverIdx = getCoverIdx(l, photos);
  const pros = (l.pros || []).map(p => cleanHype(p)).filter(Boolean);
  const scenes = [];
  scenes.push({ type: 'hero', photoIdx: coverIdx, label: '첫 장면' });
  if (flat(l.location)) {
    scenes.push({ type: 'location', photoIdx: photos.length > 1 ? (coverIdx + 1) % photos.length : coverIdx, label: '위치 안내' });
  }
  let proCursor = 0;
  photos.forEach((p, idx) => {
    let cap = cleanHype(p.caption || '');
    if (!cap && proCursor < pros.length) { cap = pros[proCursor++]; }
    scenes.push({ type: 'photo', photoIdx: idx, photoIndex: idx, photoCount: photos.length, caption: cap, camIdx: idx % 6, label: '사진 ' + String(idx + 1).padStart(2, '0') });
  });
  const priceRows = listingPriceRows(l);
  if (priceRows.length) {
    scenes.push({ type: 'price', photoIdx: coverIdx, rows: priceRows, label: '가격·조건' });
  }
  scenes.push({ type: 'outro', photoIdx: coverIdx, label: '문의·사무소' });

  scenes.forEach(sc => { sc.narration = listingSceneNarration(sc, l); });

  let voiceSyncNote = '';
  if (voice && voice.buffer && voice.duration > 1) {
    const segs = voice.segments || [];
    if (segs.length === scenes.length) {
      let prev = 0;
      for (let i = 0; i < scenes.length; i++) {
        const end = i < scenes.length - 1 ? (segs[i].end + segs[i + 1].start) / 2 : voice.duration;
        scenes[i].start = prev;
        scenes[i].dur = Math.max(0.8, end - prev);
        prev += scenes[i].dur;
      }
      voiceSyncNote = `음성 문장 ${segs.length}개와 장면 ${scenes.length}개가 일치해 쉬는 구간 기준으로 길이를 자동 맞춤했어요.`;
    } else {
      const each = voice.duration / scenes.length;
      scenes.forEach((sc, i) => { sc.start = i * each; sc.dur = each; });
      voiceSyncNote = `음성 문장(${segs.length}개)과 장면 수(${scenes.length}개)가 달라 전체 음성 길이(${voice.duration.toFixed(1)}초)를 균등 분할했어요.`;
    }
    return { scenes, total: scenes.reduce((a, s) => a + s.dur, 0), voiceSyncNote };
  }

  // 음성 없음: 세로 25~40초 / 가로 45~90초 (사진 장면을 가로에서 더 길고 천천히)
  const photoScenes = scenes.filter(s => s.type === 'photo');
  const nP = photoScenes.length;
  const fixedDur = isWide
    ? { hero: 4.2, location: 4.0, price: 5.2, outro: 5.2 }
    : { hero: 3.0, location: 2.6, price: 3.4, outro: 3.4 };
  let baseSum = 0;
  scenes.forEach(s => { if (s.type !== 'photo') { s.dur = fixedDur[s.type] || 3.0; baseSum += s.dur; } });
  if (nP > 0) {
    const targetTotal = isWide ? clamp(48 + nP * 2.8, 52, 84) : clamp(25 + nP * 1.1, 29, 38);
    const minP = isWide ? 4.2 : 1.75, maxP = isWide ? 9.5 : 4.2;
    const perPhoto = Math.round(clamp((targetTotal - baseSum) / nP, minP, maxP) * 10) / 10;
    photoScenes.forEach(s => { s.dur = perPhoto; });
  }
  let t = 0;
  scenes.forEach(s => { s.start = Math.round(t * 10) / 10; t += s.dur; });
  return { scenes, total: Math.round(t * 10) / 10, voiceSyncNote: '' };
}
function listingTextBundle(l, vTl, hTl) {
  const loc = cleanHype(l.location), type = flat(l.type), area = flat(l.area), deal = flat(l.deal);
  const hp = heroPriceInfo(l);
  const pros = (l.pros || []).map(cleanHype).filter(Boolean);
  const locShort = loc || '파주 운정';
  const typeLabel = type || '매물';
  const priceTag = listingHasPrice(l) ? hp.main : [deal, area].filter(Boolean).join(' ');

  const t1 = cleanHype([locShort, typeLabel, priceTag].filter(Boolean).join(' ') + (pros[0] ? ' | ' + clip(pros[0], 22) : ' 현장 안내'));
  const t2 = cleanHype([priceTag, locShort, typeLabel, area].filter(Boolean).join(' · ') + ' | 하이탑부동산');
  const t3 = cleanHype(`파주 운정 ${[typeLabel, deal].filter(Boolean).join(' ')} ${loc ? '· ' + loc : ''}${area ? ' (' + area + ')' : ''} 실제 현장 사진`);
  const titles = [t1, t2, t3].map(x => clip(x, 80));

  const specLines = [];
  if (type) specLines.push(`- 매물 종류: ${type}`);
  if (loc) specLines.push(`- 위치: ${loc}`);
  if (area) specLines.push(`- 면적: ${area}`);
  if (deal) specLines.push(`- 거래 형태: ${deal}`);
  if (l.deal === '매매' && flat(l.salePrice)) specLines.push(`- 매매가: ${fmtMoney(l.salePrice)}`);
  else if (l.deal === '전세' && flat(l.deposit)) specLines.push(`- 전세가: ${fmtMoney(l.deposit)}`);
  else {
    if (flat(l.deposit)) specLines.push(`- 보증금: ${fmtMoney(l.deposit)}`);
    if (flat(l.rent)) specLines.push(`- 월세: ${fmtMoney(l.rent)}`);
    if (!l.deal && flat(l.salePrice)) specLines.push(`- 가격: ${fmtMoney(l.salePrice)}`);
  }
  if (flat(l.maint)) specLines.push(`- 관리비: ${fmtMoney(l.maint)}`);

  const description = [
    titles[0],
    '',
    '■ 매물 정보',
    ...(specLines.length ? specLines : ['- 자세한 조건은 전화로 안내해 드립니다.']),
    ...(pros.length ? ['', '■ 매물 특징', ...pros.map(p => '- ' + p)] : []),
    '',
    '■ 상담 및 현장 방문 문의',
    `전화: ${LISTING_OFFICE.phone}`,
    '',
    '■ 중개사무소 표시 정보',
    ...LISTING_LEGAL_LINES
  ].join('\n');

  const rawTags = [
    '파주부동산', '운정신도시', '하이탑부동산', '파주매물', '운정매물',
    type ? '파주' + type.replace(/·/g, '') : '',
    type ? '운정' + type.replace(/·/g, '') : '',
    type && deal ? type.replace(/·/g, '') + deal : '',
    deal ? '파주' + deal : '',
    deal ? '운정' + deal : '',
    loc ? loc.split(/\s+/)[0] : '',
    loc && type ? loc.split(/\s+/)[0] + type.replace(/·/g, '') : '',
    '파주공인중개사', '운정공인중개사', '파주운정', '경기도파주', '파주임대', '운정상가', '파주사무실', '파주창고', '매물소개'
  ];
  const tags = [];
  for (const tg of rawTags) {
    const clean = cleanHype(tg).replace(/[^0-9A-Za-z가-힣]/g, '');
    if (clean.length >= 2 && !tags.includes(clean)) tags.push(clean);
    if (tags.length >= 15) break;
  }

  const script = vTl.scenes.map((sc, i) => `${i + 1}. [${sc.label}] ${sc.narration}`).join('\n');

  const vRows = vTl.scenes.map(sc => `${tc(sc.start)} ~ ${tc(sc.start + sc.dur)} | ${sc.label}\n   내레이션: "${sc.narration}"`);
  const hRows = hTl.scenes.map(sc => `${tc(sc.start)} ~ ${tc(sc.start + sc.dur)} | ${sc.label}\n   내레이션: "${sc.narration}"`);
  const pickle = [
    '[피클 작업 요청] 하이탑부동산 매물 영상에 배경음악 + 내레이션(TTS) 입히기',
    '',
    '■ 영상 정보',
    `- 매물: ${titles[0]}`,
    `- 세로 쇼츠: ${vTl.total.toFixed(1)}초 · 1080×1920 · 30fps · ${listingOut?.verticalUrl || '(첨부 MP4 참고)'}`,
    `- 가로 본영상: ${hTl.total.toFixed(1)}초 · 1920×1080 · 30fps · ${listingOut?.horizontalUrl || '(첨부 MP4 참고)'}`,
    '',
    '■ 세로 쇼츠 장면별 대본 (시간 안에 끝나게)',
    ...vRows,
    '',
    '■ 가로 본영상 장면별 대본 (시간 안에 끝나게)',
    ...hRows,
    '',
    '■ 내레이션(TTS)',
    '- 차분하고 신뢰감 있는 한국어 여성 목소리, 또렷한 발음',
    '- 각 장면 시작 0.2초 뒤에 시작해서 장면이 끝나기 전에 마치기 (장면 길이는 바꾸지 말 것)',
    '- 숫자·전화번호는 대본의 한글 그대로 읽기 ("공삼일 구사구에 팔구육구")',
    '',
    '■ 배경음악',
    '- 잔잔하고 편안한 분위기(매물 안내용), 저작권 무료·상업 이용 가능한 음원만',
    '- 내레이션보다 확실히 작게 깔고, 마지막 1초 서서히 줄이기',
    '',
    '■ 결과물',
    '- 소리를 입힌 세로·가로 MP4 (화면 수정 금지)',
    '- 파일 이름 끝에 "_소리" 붙여서 저장하고 음원 출처(라이선스) 함께 알려주기'
  ].join('\n');

  return { titles, description, tags, script, pickle };
}

/* ───────────── 매물 영상 캔버스 렌더러 (세로 1080×1920 · 가로 1920×1080) ───────────── */
function drawListingFooter(c, vw, vh, label) {
  const isWide = vw > vh;
  const fh = isWide ? 84 : 112;
  const y = vh - fh;
  c.fillStyle = L_STYLE.terracotta;
  c.fillRect(0, y, vw, fh);
  c.fillStyle = L_STYLE.goldLine;
  c.fillRect(0, y, vw, isWide ? 5 : 6);
  const fSize = isWide ? 32 : 40;
  c.save();
  c.font = `800 ${fSize}px ${L_STYLE.font}`;
  c.fillStyle = L_STYLE.white;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(label || (LISTING_OFFICE.short + '  |  ' + LISTING_OFFICE.phone), vw / 2, y + fh / 2 + 2);
  c.restore();
  return fh;
}
function kenBurnsParams(camIdx, g) {
  const p = clamp(g, 0, 1);
  switch (camIdx % 6) {
    case 0: return { z: 1.00 + 0.10 * p, fx: 0.5, fy: 0.5 };
    case 1: return { z: 1.09, fx: 0.22 + 0.56 * p, fy: 0.5 };
    case 2: return { z: 1.09, fx: 0.78 - 0.56 * p, fy: 0.5 };
    case 3: return { z: 1.11 - 0.09 * p, fx: 0.5, fy: 0.5 };
    case 4: return { z: 1.03 + 0.09 * p, fx: 0.34 + 0.32 * p, fy: 0.36 + 0.28 * p };
    default: return { z: 1.09, fx: 0.68 - 0.36 * p, fy: 0.64 - 0.28 * p };
  }
}
function drawListingPhotoFramed(c, img, vw, vh, fh, kb, opts = {}) {
  const usableH = vh - fh;
  if (!img) {
    c.fillStyle = L_STYLE.charcoal; c.fillRect(0, 0, vw, usableH);
    return { framed: false, box: { x: 0, y: 0, w: vw, h: usableH } };
  }
  const isWideCanvas = vw > vh;
  const imgRatio = img.width / Math.max(1, img.height);
  const landInPort = !isWideCanvas && imgRatio > 1.05;
  const portInLand = isWideCanvas && imgRatio < 0.85;

  if (landInPort || portInLand) {
    // 뒤: 같은 사진을 흐리게 깔기
    c.save();
    c.beginPath(); c.rect(0, 0, vw, usableH); c.clip();
    c.filter = 'blur(28px)';
    cover(c, img, -50, -50, vw + 100, usableH + 100, 1.12, 0.5, 0.5);
    c.restore();
    c.fillStyle = 'rgba(20, 16, 14, 0.58)';
    c.fillRect(0, 0, vw, usableH);

    // 앞: 사진을 가운데 크게 (가로 사진→세로 영상 / 세로 사진→가로 영상)
    let bx, by, bw, bh;
    if (landInPort) {
      bw = vw - 56;
      bh = Math.min(opts.hasCaption ? 860 : 1020, Math.round(bw / imgRatio));
      bx = Math.round((vw - bw) / 2);
      const topLim = opts.hero ? 340 : 210;
      const botLim = opts.hero ? usableH - 470 : opts.hasCaption ? usableH - 360 : usableH - 120;
      by = Math.round(topLim + Math.max(0, (botLim - topLim - bh) / 2));
    } else {
      bh = usableH - (opts.hasCaption ? 250 : 120);
      bw = Math.min(vw - 200, Math.round(bh * imgRatio));
      bx = Math.round((vw - bw) / 2);
      by = Math.round(opts.hasCaption ? 56 : (usableH - bh) / 2);
    }
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = 36; c.shadowOffsetY = 12;
    c.fillStyle = '#111'; rr(c, bx, by, bw, bh, 24); c.fill();
    c.restore();
    c.save();
    rr(c, bx, by, bw, bh, 24); c.clip();
    cover(c, img, bx, by, bw, bh, kb.z, kb.fx, kb.fy);
    c.restore();
    c.save();
    c.strokeStyle = 'rgba(255,255,255,0.18)'; c.lineWidth = 2; rr(c, bx, by, bw, bh, 24); c.stroke();
    c.restore();
    return { framed: true, box: { x: bx, y: by, w: bw, h: bh } };
  }

  c.save();
  c.beginPath(); c.rect(0, 0, vw, usableH); c.clip();
  cover(c, img, 0, 0, vw, usableH, kb.z, kb.fx, kb.fy);
  c.restore();
  return { framed: false, box: { x: 0, y: 0, w: vw, h: usableH } };
}
function drawListingPill(c, text, cx, y, maxW, fontSize, bg, fg, border) {
  if (!flat(text)) return { h: 0, w: 0 };
  let fs = fontSize;
  for (; fs > 18; fs -= 2) {
    c.font = `700 ${fs}px ${L_STYLE.font}`;
    if (c.measureText(text).width + 56 <= maxW) break;
  }
  c.font = `700 ${fs}px ${L_STYLE.font}`;
  const tw = Math.min(maxW - 56, c.measureText(text).width);
  const pw = tw + 56, ph = fs + 30, px = cx - pw / 2;
  c.save();
  c.fillStyle = bg; rr(c, px, y, pw, ph, ph / 2); c.fill();
  if (border) { c.strokeStyle = border; c.lineWidth = 2; c.stroke(); }
  c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(text, cx, y + ph / 2 + 1, maxW - 44);
  c.restore();
  return { h: ph, w: pw };
}
function drawListingSingleScene(c, l, photos, tl, sc, lt, t, vw, vh) {
  const isWide = vw > vh;
  const fh = isWide ? 84 : 112;
  const usableH = vh - fh;
  const g = clamp(lt / Math.max(0.1, sc.dur), 0, 1);
  const txtT = Math.max(0, lt - 0.26); // 글자는 장면 시작 0.2~0.4초 뒤 단어 단위 등장
  const img = photos[sc.photoIdx]?.img || photos[0]?.img || null;
  const padX = isWide ? 96 : 64;

  if (sc.type === 'hero') {
    const kb = { z: 1.02 + 0.08 * g, fx: 0.5, fy: 0.5 };
    const fr = drawListingPhotoFramed(c, img, vw, vh, fh, kb, { hero: true });
    // 가독성 스크림
    if (!fr.framed) {
      const topG = c.createLinearGradient(0, 0, 0, usableH * 0.35);
      topG.addColorStop(0, 'rgba(18,15,13,0.68)'); topG.addColorStop(1, 'rgba(18,15,13,0)');
      c.fillStyle = topG; c.fillRect(0, 0, vw, usableH * 0.35);
    }
    const botG = c.createLinearGradient(0, usableH * 0.45, 0, usableH);
    botG.addColorStop(0, 'rgba(18,15,13,0)'); botG.addColorStop(0.55, 'rgba(18,15,13,0.58)'); botG.addColorStop(1, 'rgba(18,15,13,0.88)');
    c.fillStyle = botG; c.fillRect(0, usableH * 0.45, vw, usableH * 0.55);

    // 위치 칩
    const chipText = [flat(l.location) ? '📍 ' + flat(l.location) : '', flat(l.type)].filter(Boolean).join('  ·  ');
    const chipA = easeOut(clamp((lt - 0.15) / 0.35));
    if (chipText) {
      c.save(); c.globalAlpha = chipA;
      drawListingPill(c, chipText, vw / 2, isWide ? 62 : 165, vw - padX * 2, isWide ? 34 : 38, L_STYLE.chipBg, L_STYLE.white, 'rgba(217,178,111,0.65)');
      c.restore();
    }
    // 큰 가격 글씨
    const hp = heroPriceInfo(l);
    const bandH = isWide ? 290 : 380;
    const bandY = usableH - bandH - (isWide ? 34 : 56);
    c.save();
    c.fillStyle = 'rgba(20, 16, 14, 0.58)'; rr(c, padX - 12, bandY, vw - (padX - 12) * 2, bandH, 28); c.fill();
    c.strokeStyle = 'rgba(217, 178, 111, 0.35)'; c.lineWidth = 2; c.stroke();
    c.restore();

    const k = kineticWords(c, hp.main, padX + 20, bandY + (isWide ? 44 : 58), vw - (padX + 20) * 2, isWide ? 104 : 112, 900, L_STYLE.yellow, txtT, {
      font: L_STYLE.font, center: true, maxLines: 2, maxH: isWide ? 140 : 190, shadow: true, rise: 32
    });
    if (hp.sub) {
      c.save();
      c.globalAlpha = easeOut(clamp((lt - 0.55) / 0.4));
      c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 10;
      fitText(c, hp.sub, padX + 20, bandY + (isWide ? 56 : 74) + k.height, vw - (padX + 20) * 2, 90, isWide ? 38 : 42, 700, L_STYLE.white, 2, 'center', 1.25, L_STYLE.font);
      c.restore();
    }
  } else if (sc.type === 'location') {
    const kb = kenBurnsParams(1, g);
    drawListingPhotoFramed(c, img, vw, vh, fh, kb, { hasCaption: true });
    c.fillStyle = 'rgba(20, 16, 14, 0.56)'; c.fillRect(0, 0, vw, usableH);
    const cardW = isWide ? Math.min(1380, vw - 160) : vw - 104;
    const cardH = isWide ? 340 : 440;
    const cx = (vw - cardW) / 2, cy = (usableH - cardH) / 2;
    c.save();
    c.fillStyle = 'rgba(24, 19, 17, 0.82)'; rr(c, cx, cy, cardW, cardH, 30); c.fill();
    c.strokeStyle = 'rgba(217, 178, 111, 0.55)'; c.lineWidth = 2; c.stroke();
    c.restore();
    drawListingPill(c, '📍 입지 · 위치', vw / 2, cy + 40, cardW - 80, isWide ? 30 : 34, L_STYLE.terracotta, L_STYLE.white);
    const k = kineticWords(c, flat(l.location), cx + 48, cy + (isWide ? 128 : 148), cardW - 96, isWide ? 78 : 76, 900, L_STYLE.yellow, txtT, {
      font: L_STYLE.font, center: true, maxLines: 2, maxH: isWide ? 120 : 165, shadow: true, rise: 26
    });
    const meta = [flat(l.type), flat(l.area)].filter(Boolean).join('  ·  ');
    if (meta) {
      c.save(); c.globalAlpha = easeOut(clamp((lt - 0.5) / 0.35));
      fitText(c, meta, cx + 48, cy + (isWide ? 142 : 168) + k.height, cardW - 96, 68, isWide ? 34 : 38, 700, L_STYLE.white, 1, 'center', 1.2, L_STYLE.font);
      c.restore();
    }
  } else if (sc.type === 'photo') {
    const hasCap = !!flat(sc.caption);
    const kb = kenBurnsParams(sc.camIdx, g);
    const fr = drawListingPhotoFramed(c, img, vw, vh, fh, kb, { hasCaption: hasCap });
    // 상단 진행 막대 + 사진 번호
    c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(padX, isWide ? 28 : 54, vw - padX * 2, 6);
    c.fillStyle = L_STYLE.goldLine; c.fillRect(padX, isWide ? 28 : 54, (vw - padX * 2) * clamp(t / Math.max(0.1, tl.total)), 6);
    const badge = String(sc.photoIndex + 1).padStart(2, '0') + ' / ' + String(sc.photoCount).padStart(2, '0');
    drawListingPill(c, badge, vw - padX - 78, isWide ? 50 : 82, 160, isWide ? 24 : 28, 'rgba(20,16,14,0.68)', '#F5EFE9', 'rgba(255,255,255,0.22)');

    if (hasCap) {
      if (!fr.framed) {
        const bg = c.createLinearGradient(0, usableH - 360, 0, usableH);
        bg.addColorStop(0, 'rgba(18,15,13,0)'); bg.addColorStop(1, 'rgba(18,15,13,0.72)');
        c.fillStyle = bg; c.fillRect(0, usableH - 360, vw, 360);
      }
      const boxW = isWide ? Math.min(1440, vw - padX * 2) : vw - 88;
      const boxX = (vw - boxW) / 2;
      const maxTextH = isWide ? 112 : 176;
      const boxH = isWide ? 148 : 216;
      const boxY = usableH - boxH - (isWide ? 32 : 52);
      const slideIn = easeOut(clamp((lt - 0.14) / 0.34));
      c.save();
      c.globalAlpha = slideIn;
      c.fillStyle = 'rgba(20, 16, 14, 0.82)'; rr(c, boxX, boxY + (1 - slideIn) * 20, boxW, boxH, 24); c.fill();
      c.fillStyle = L_STYLE.yellow; rr(c, boxX + 20, boxY + 26 + (1 - slideIn) * 20, 8, boxH - 52, 4); c.fill();
      c.restore();
      const capH = measureText(c, sc.caption, boxW - 84, maxTextH, isWide ? 50 : 54, 800, isWide ? 2 : 3, 1.22, L_STYLE.font);
      const capY = boxY + Math.max(22, Math.round((boxH - capH) / 2));
      kineticWords(c, sc.caption, boxX + 48, capY, boxW - 84, isWide ? 50 : 54, 800, L_STYLE.white, txtT, {
        font: L_STYLE.font, maxLines: isWide ? 2 : 3, maxH: maxTextH, shadow: true, rise: 22
      });
    }
  } else if (sc.type === 'price') {
    c.save(); c.beginPath(); c.rect(0, 0, vw, usableH); c.clip();
    if (img) { c.filter = 'blur(28px)'; cover(c, img, -60, -60, vw + 120, usableH + 120, 1.12); }
    else { c.fillStyle = L_STYLE.charcoal; c.fillRect(0, 0, vw, usableH); }
    c.restore();
    c.fillStyle = 'rgba(20, 16, 14, 0.80)'; c.fillRect(0, 0, vw, usableH);

    const cardW = isWide ? Math.min(1340, vw - 160) : vw - 96;
    const rows = sc.rows || [];
    const rowH = isWide ? Math.min(96, Math.floor(540 / Math.max(1, rows.length))) : Math.min(156, Math.floor(960 / Math.max(1, rows.length)));
    const headH = isWide ? 145 : 200;
    const cardH = Math.min(usableH - 110, headH + rows.length * rowH + 44);
    const cx = (vw - cardW) / 2, cy = (usableH - cardH) / 2;

    c.save();
    c.fillStyle = 'rgba(32, 26, 23, 0.92)'; rr(c, cx, cy, cardW, cardH, 30); c.fill();
    c.strokeStyle = 'rgba(217, 178, 111, 0.5)'; c.lineWidth = 2; c.stroke();
    c.restore();

    kineticWords(c, '거래 조건 한눈에 보기', cx + 48, cy + (isWide ? 34 : 50), cardW - 96, isWide ? 50 : 58, 900, L_STYLE.white, txtT, {
      font: L_STYLE.font, center: true, maxLines: 1, maxH: 76, rise: 20
    });
    const sub = [flat(l.type), flat(l.location)].filter(Boolean).join('  ·  ');
    if (sub) {
      fitText(c, sub, cx + 48, cy + (isWide ? 98 : 126), cardW - 96, 48, isWide ? 28 : 32, 600, L_STYLE.goldLine, 1, 'center', 1.2, L_STYLE.font);
    }
    const tableY = cy + headH;
    rows.forEach((r, idx) => {
      const a = easeOut(clamp((lt - 0.24 - idx * 0.1) / 0.35));
      const ry = tableY + idx * rowH;
      c.save(); c.globalAlpha = a;
      if (idx > 0) { c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(cx + 48, ry, cardW - 96, 2); }
      const labelW = isWide ? 260 : 220;
      const valW = cardW - 96 - labelW - 24;
      const vy = ry + (1 - a) * 14;
      fitText(c, r.k, cx + 48, vy + Math.round((rowH - (isWide ? 36 : 42)) / 2), labelW, rowH - 16, isWide ? 32 : 36, 700, '#D7CFC8', 1, 'left', 1.2, L_STYLE.font);
      const valSize = r.accent ? (isWide ? 52 : 60) : (isWide ? 36 : 42);
      const valColor = r.accent ? L_STYLE.yellow : L_STYLE.white;
      const mh = measureText(c, r.v, valW, rowH - 16, valSize, r.accent ? 900 : 700, 2, 1.15, L_STYLE.font);
      fitText(c, r.v, cx + 48 + labelW + 24, vy + Math.max(8, Math.round((rowH - mh) / 2)), valW, rowH - 16, valSize, r.accent ? 900 : 700, valColor, 2, 'right', 1.15, L_STYLE.font);
      c.restore();
    });
  } else {
    // 마지막 장면: 문의 안내 + 온라인 매물 광고 표시 의무 사무소 정보
    c.save(); c.beginPath(); c.rect(0, 0, vw, usableH); c.clip();
    if (img) { c.filter = 'blur(28px)'; cover(c, img, -60, -60, vw + 120, usableH + 120, 1.12); }
    else { c.fillStyle = L_STYLE.charcoal; c.fillRect(0, 0, vw, usableH); }
    c.restore();
    c.fillStyle = 'rgba(18, 15, 13, 0.86)'; c.fillRect(0, 0, vw, usableH);

    const pulse = 1 + 0.025 * Math.sin(lt * 5.5);
    const ctaTop = isWide ? 120 : 340;
    kineticWords(c, '자세한 상담 · 현장 방문 문의', padX, ctaTop, vw - padX * 2, isWide ? 54 : 62, 800, L_STYLE.white, txtT, {
      font: L_STYLE.font, center: true, maxLines: 1, maxH: 80, rise: 24
    });

    c.save();
    c.globalAlpha = easeOut(clamp((lt - 0.35) / 0.4));
    c.translate(vw / 2, ctaTop + (isWide ? 145 : 210));
    c.scale(pulse, pulse);
    c.font = `900 ${isWide ? 104 : 114}px ${L_STYLE.font}`;
    c.fillStyle = L_STYLE.yellow;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 18;
    c.fillText(LISTING_OFFICE.phone, 0, 0);
    c.restore();

    c.save();
    c.globalAlpha = easeOut(clamp((lt - 0.5) / 0.4));
    fitText(c, LISTING_OFFICE.short + ' · 파주 운정신도시', padX, ctaTop + (isWide ? 225 : 300), vw - padX * 2, 54, isWide ? 34 : 40, 600, '#EFE6DD', 1, 'center', 1.2, L_STYLE.font);
    c.restore();

    // 필수 중개사무소 표시 카드
    const infoW = isWide ? Math.min(1260, vw - 180) : vw - 104;
    const infoH = isWide ? 290 : 370;
    const infoX = (vw - infoW) / 2;
    const infoY = usableH - infoH - (isWide ? 44 : 72);
    c.save();
    c.globalAlpha = easeOut(clamp((lt - 0.2) / 0.45));
    c.fillStyle = 'rgba(255, 255, 255, 0.08)'; rr(c, infoX, infoY, infoW, infoH, 24); c.fill();
    c.strokeStyle = 'rgba(217, 178, 111, 0.45)'; c.lineWidth = 2; c.stroke();
    let iy = infoY + (isWide ? 28 : 38);
    const lSize = isWide ? 27 : 31;
    LISTING_LEGAL_LINES.forEach((line, idx) => {
      const r = fitText(c, line, infoX + 36, iy, infoW - 72, 54, idx === 0 ? lSize + 4 : lSize, idx === 0 ? 800 : 500, idx === 0 ? L_STYLE.white : '#E9E1D9', 1, 'center', 1.25, L_STYLE.font);
      iy += r.height + (isWide ? 10 : 16);
    });
    c.restore();
  }
  drawListingFooter(c, vw, vh);
}
function drawListingFrame(c, l, tl, t, vw, vh, photos = listingPhotos) {
  let idx = tl.scenes.findIndex(s => t >= s.start && t < s.start + s.dur);
  if (idx < 0) idx = tl.scenes.length - 1;
  const sc = tl.scenes[idx], lt = Math.max(0, t - sc.start);
  const xfade = 0.35;
  if (idx > 0 && lt < xfade) {
    const prev = tl.scenes[idx - 1];
    drawListingSingleScene(c, l, photos, tl, prev, prev.dur, t, vw, vh);
    c.save();
    c.globalAlpha = easeOut(clamp(lt / xfade));
    drawListingSingleScene(c, l, photos, tl, sc, lt, t, vw, vh);
    c.restore();
    drawListingFooter(c, vw, vh);
  } else {
    drawListingSingleScene(c, l, photos, tl, sc, lt, t, vw, vh);
  }
}
async function drawListingCover(l, photos, vw, vh) {
  await fonts();
  const cv = document.createElement('canvas'); cv.width = vw; cv.height = vh;
  const c = cv.getContext('2d');
  const isWide = vw > vh;
  const fh = isWide ? 68 : 112;
  const usableH = vh - fh;
  const img = photos[getCoverIdx(l, photos)]?.img || photos[0]?.img || null;
  const padX = isWide ? 72 : 64;

  let fr = { framed: false };
  if (img) {
    fr = drawListingPhotoFramed(c, img, vw, vh, fh, { z: 1.03, fx: 0.5, fy: 0.5 }, { hero: true });
  } else {
    c.fillStyle = L_STYLE.charcoal; c.fillRect(0, 0, vw, usableH);
  }
  if (!fr.framed) {
    const grad = c.createLinearGradient(0, 0, 0, usableH);
    grad.addColorStop(0, 'rgba(18,15,13,0.52)');
    grad.addColorStop(0.45, 'rgba(18,15,13,0.10)');
    grad.addColorStop(1, 'rgba(18,15,13,0.86)');
    c.fillStyle = grad; c.fillRect(0, 0, vw, usableH);
  } else {
    const botG = c.createLinearGradient(0, usableH * 0.55, 0, usableH);
    botG.addColorStop(0, 'rgba(18,15,13,0)'); botG.addColorStop(1, 'rgba(18,15,13,0.78)');
    c.fillStyle = botG; c.fillRect(0, usableH * 0.55, vw, usableH * 0.45);
  }

  const locChip = [flat(l.location) ? '📍 ' + flat(l.location) : '', flat(l.type)].filter(Boolean).join('  ·  ');
  if (locChip) {
    drawListingPill(c, locChip, vw / 2, isWide ? 44 : 170, vw - padX * 2, isWide ? 32 : 40, L_STYLE.terracotta, L_STYLE.white, 'rgba(217,178,111,0.75)');
  }
  const hp = heroPriceInfo(l);
  const boxH = isWide ? 240 : 410;
  const boxY = usableH - boxH - (isWide ? 32 : 64);
  c.save();
  c.fillStyle = 'rgba(20, 16, 14, 0.64)'; rr(c, padX - 8, boxY, vw - (padX - 8) * 2, boxH, 26); c.fill();
  c.strokeStyle = 'rgba(217, 178, 111, 0.45)'; c.lineWidth = 2; c.stroke();
  c.restore();

  c.save();
  c.shadowColor = 'rgba(0,0,0,0.75)'; c.shadowBlur = 16; c.shadowOffsetY = 4;
  const pr = fitText(c, hp.main, padX + 20, boxY + (isWide ? 34 : 58), vw - (padX + 20) * 2, isWide ? 110 : 210, isWide ? 96 : 124, 900, L_STYLE.yellow, 2, 'center', 1.15, L_STYLE.font);
  if (hp.sub) {
    fitText(c, hp.sub, padX + 20, boxY + (isWide ? 46 : 74) + pr.height, vw - (padX + 20) * 2, 84, isWide ? 34 : 44, 700, L_STYLE.white, 2, 'center', 1.2, L_STYLE.font);
  }
  c.restore();

  // 하단 띠 ("하이탑부동산 031-949-8969")
  c.fillStyle = L_STYLE.terracotta; c.fillRect(0, vh - fh, vw, fh);
  c.fillStyle = L_STYLE.goldLine; c.fillRect(0, vh - fh, vw, isWide ? 4 : 6);
  c.font = `800 ${isWide ? 28 : 42}px ${L_STYLE.font}`;
  c.fillStyle = L_STYLE.white; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(LISTING_OFFICE.short + ' ' + LISTING_OFFICE.phone, vw / 2, vh - fh / 2 + 2);
  c.textAlign = 'left';
  return cv;
}

/* ───────────── 매물 영상 UI & 상호작용 ───────────── */
function listingEditorHtml() {
  return `<div id="cmListingEditor" class="cm-fields" hidden>
    <div id="clWarnBox" class="cl-warn" hidden></div>
    <div id="clHypeWarn" class="cl-warn cl-warn-danger" hidden></div>
    <div class="cl-sec">
      <div class="cm-row" style="justify-content:space-between">
        <b style="font-size:13px">📷 매물 사진 <small id="clPhotoCount" class="cm-hint">0 / 15장</small></b>
        <div class="cm-row">
          <button type="button" id="clPickPhotos">+ 사진 올리기 (5~15장)</button>
          <button type="button" id="clClearPhotos">모두 빼기</button>
        </div>
        <input type="file" id="clPhotoInput" accept="image/*" multiple hidden>
      </div>
      <small class="cm-hint">휴대폰 사진도 자동 회전·최적화돼요. 썸네일을 끌어 순서를 바꾸고, ⭐로 대표 사진을 고르세요.</small>
      <div id="clPhotoList" class="cl-photos"></div>
    </div>
    <div class="cm-two">
      <label>매물 종류
        <select id="clType"><option value="">선택해 주세요</option>${LISTING_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}</select>
      </label>
      <label>거래 형태 <span class="cl-req">*필수</span>
        <select id="clDeal"><option value="">선택해 주세요</option>${LISTING_DEALS.map(d => `<option value="${d}">${d}</option>`).join('')}</select>
      </label>
    </div>
    <label>위치 (소재지) <span class="cl-req">*필수</span>
      <input id="clLocation" maxlength="40" placeholder="예: 운정역 도보 5분, 파주 야당동">
    </label>
    <label>면적 <span class="cl-req">*필수</span>
      <input id="clArea" maxlength="36" placeholder="예: 전용 25평 (82.6㎡)">
    </label>
    <div id="clPriceRent" class="cm-two">
      <label id="clDepLabel">보증금 <span class="cl-req">*필수</span>
        <input id="clDeposit" maxlength="24" placeholder="예: 1,000만 원 또는 1000">
      </label>
      <label id="clRentWrap">월세 <span class="cl-req">*필수</span>
        <input id="clRent" maxlength="24" placeholder="예: 65만 원 또는 65">
      </label>
    </div>
    <div id="clPriceSale" hidden>
      <label>매매가 <span class="cl-req">*필수</span>
        <input id="clSalePrice" maxlength="28" placeholder="예: 3억 5,000만 원">
      </label>
    </div>
    <label>관리비 (선택)
      <input id="clMaint" maxlength="24" placeholder="예: 10만 원 또는 별도">
    </label>
    <div class="cl-pros">
      <label>장점 1 (선택)<input id="clPro0" maxlength="44" placeholder="예: 남향 채광이 좋고 바로 입주 가능해요"></label>
      <label>장점 2 (선택)<input id="clPro1" maxlength="44" placeholder="예: 1층 코너 자리로 유동인구가 많아요"></label>
      <label>장점 3 (선택)<input id="clPro2" maxlength="44" placeholder="예: 주차 넉넉하고 대로변 접근이 편해요"></label>
    </div>
    <div class="cl-sec">
      <b style="font-size:13px">🎙 음성 · 배경음악 (선택)</b>
      <small class="cm-hint">기본은 소리 없는 영상 + 피클용 대본표예요. 직접 녹음한 음성을 올리면 쉬는 구간에 맞춰 장면 길이를 자동 조정해요.</small>
      <div class="cm-row">
        <button type="button" id="clPickVoice">🎙 녹음 음성 올리기 (mp3·m4a·wav)</button>
        <button type="button" id="clClearVoice" hidden>음성 빼기</button>
        <input type="file" id="clVoiceInput" accept="audio/*,.mp3,.m4a,.wav" hidden>
      </div>
      <small id="clVoiceInfo" class="cm-hint">음성 없음 (피클 작업 지시서로 내레이션을 맡길 수 있어요)</small>
      <div class="cm-row" style="margin-top:4px">
        <button type="button" id="clPickBgm">🎵 배경음악 올리기 (선택)</button>
        <button type="button" id="clClearBgm" hidden>배경음 빼기</button>
        <input type="file" id="clBgmInput" accept="audio/*,.mp3,.m4a,.wav" hidden>
      </div>
      <small id="clBgmInfo" class="cm-hint">배경음악 없음</small>
    </div>
  </div>`;
}
function listingPaneHtml() {
  return `<div id="cmListingPane" hidden>
    <div class="cm-row" style="justify-content:space-between;margin-bottom:8px">
      <h3 style="margin:0">🏠 매물 영상 미리보기 <small id="clPrevTime" class="cm-hint"></small></h3>
      <div class="cm-row">
        <button type="button" class="cl-asp active" data-asp="vertical">세로 쇼츠 (9:16)</button>
        <button type="button" class="cl-asp" data-asp="horizontal">가로 본영상 (16:9)</button>
      </div>
    </div>
    <canvas id="clPrevCanvas" width="1080" height="1920"></canvas>
    <div id="clProgWrap" class="cl-prog" hidden>
      <div id="clProgLabel" class="cl-prog-lbl">준비 중…</div>
      <div class="cl-prog-track"><div id="clProgBar" class="cl-prog-bar"></div></div>
    </div>
    <div class="cm-row" style="margin-top:10px">
      <button type="button" id="clBuildBtn" class="cl-primary-btn">🎬 영상 만들기 (쇼츠 · 본영상 · 표지 · 텍스트 한 번에)</button>
    </div>
    <div id="clOutputs" class="cl-outputs" hidden>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>📱 세로 쇼츠·릴스 MP4 (1080×1920)</b><small id="clOutVMeta" class="cm-hint"></small></div>
        <video id="clOutVVideo" controls playsinline style="width:100%;max-height:320px;border-radius:8px;background:#111"></video>
        <div class="cm-row"><button type="button" id="clDlV">⬇ 다운로드</button><button type="button" id="clSaveV">💾 카드에 저장</button></div>
      </div>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>🖥 가로 유튜브 본영상 MP4 (1920×1080)</b><small id="clOutHMeta" class="cm-hint"></small></div>
        <video id="clOutHVideo" controls playsinline style="width:100%;max-height:240px;border-radius:8px;background:#111"></video>
        <div class="cm-row"><button type="button" id="clDlH">⬇ 다운로드</button><button type="button" id="clSaveH">💾 카드에 저장</button></div>
      </div>
      <div class="cl-out-card">
        <b>🖼 표지 이미지 PNG</b>
        <div class="cl-covers">
          <div>
            <small class="cm-hint">세로 1080×1920</small>
            <img id="clCoverVImg" alt="세로 표지">
            <div class="cm-row"><button type="button" id="clDlCV">⬇ 다운로드</button><button type="button" id="clSaveCV">💾 카드에 저장</button></div>
          </div>
          <div>
            <small class="cm-hint">가로 1280×720</small>
            <img id="clCoverHImg" alt="가로 표지">
            <div class="cm-row"><button type="button" id="clDlCH">⬇ 다운로드</button><button type="button" id="clSaveCH">💾 카드에 저장</button></div>
          </div>
        </div>
      </div>
      <div class="cl-out-card">
        <b>📝 유튜브 제목 후보 3개</b>
        <div id="clTitlesBox" class="cl-titles"></div>
      </div>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>📄 유튜브 설명란 (사무소 필수 정보 포함)</b><button type="button" id="clCopyDesc">📋 복사</button></div>
        <textarea id="clOutDesc" rows="9"></textarea>
      </div>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>🏷 태그 15개</b><button type="button" id="clCopyTags">📋 복사</button></div>
        <textarea id="clOutTags" rows="3"></textarea>
      </div>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>🗣 장면별 나레이션 대본</b><button type="button" id="clCopyScript">📋 복사</button></div>
        <textarea id="clOutScript" rows="7"></textarea>
      </div>
      <div class="cl-out-card">
        <div class="cm-row" style="justify-content:space-between"><b>🤖 피클용 음성·배경음 작업 지시서</b><button type="button" id="clCopyPickle">📋 복사</button></div>
        <textarea id="clOutPickle" rows="10"></textarea>
      </div>
    </div>
  </div>`;
}
function syncListingPriceFields() {
  const deal = $('clDeal')?.value || '';
  const isSale = deal === '매매', isJeonse = deal === '전세';
  if ($('clPriceSale')) $('clPriceSale').hidden = !isSale;
  if ($('clPriceRent')) $('clPriceRent').hidden = isSale;
  if ($('clRentWrap')) $('clRentWrap').hidden = isJeonse;
  if ($('clDepLabel')) {
    const lbl = $('clDepLabel').firstChild;
    if (lbl && lbl.nodeType === 3) lbl.textContent = isJeonse ? '전세가 ' : '보증금 ';
  }
}
function updateListingWarnings() {
  const l = ensureListing();
  const miss = missingListingFields(l);
  const wb = $('clWarnBox');
  if (wb) {
    wb.hidden = !miss.length;
    wb.textContent = miss.length ? '⚠️ 광고에 꼭 필요한 정보예요: ' + miss.join(', ') + ' 칸이 비어 있어요. (비운 채로 만들 수는 있지만 올리기 전에 채워 주세요)' : '';
  }
  const banned = listingBannedMatches(l);
  const hb = $('clHypeWarn');
  if (hb) {
    hb.hidden = !banned.length;
    hb.textContent = banned.length ? '⚠️ 과장 표현("' + banned.join('", "') + '")은 매물 광고에 쓰지 않는 게 안전해요. 제목·대본에서는 자동으로 빼고 만들어요.' : '';
  }
}
function syncListingFields() {
  const l = ensureListing();
  if (!$('clType')) return;
  $('clType').value = LISTING_TYPES.includes(l.type) ? l.type : '';
  $('clDeal').value = LISTING_DEALS.includes(l.deal) ? l.deal : '';
  $('clLocation').value = l.location || '';
  $('clArea').value = l.area || '';
  $('clDeposit').value = l.deposit || '';
  $('clRent').value = l.rent || '';
  $('clSalePrice').value = l.salePrice || '';
  $('clMaint').value = l.maint || '';
  for (let i = 0; i < 3; i++) { const el = $('clPro' + i); if (el) el.value = l.pros[i] || ''; }
  syncListingPriceFields();
  renderListingPhotoList();
  updateListingWarnings();
}
function syncListingPhotoMeta() {
  const l = ensureListing();
  l.photos = listingPhotos.map(p => ({ fileId: p.fileId || '', name: p.name || '', caption: p.caption || '', w: p.w || 0, h: p.h || 0 }));
  l.coverIdx = getCoverIdx(l, listingPhotos);
}
function renderListingPhotoList() {
  const box = $('clPhotoList'), cnt = $('clPhotoCount'); if (!box) return;
  const l = ensureListing();
  const cov = getCoverIdx(l, listingPhotos);
  if (cnt) cnt.textContent = `${listingPhotos.length} / ${MAX_LISTING_PHOTOS}장` + (listingPhotos.length > 0 && listingPhotos.length < 5 ? ' (5장 이상 추천)' : '');
  if (!listingPhotos.length) {
    box.innerHTML = '<div class="cl-empty">사진을 5~15장 올려 주세요. 첫 번째 사진이 자동으로 대표 사진이 돼요.</div>';
    return;
  }
  box.innerHTML = listingPhotos.map((p, i) => `
    <div class="cl-photo${i === cov ? ' cover' : ''}" draggable="true" data-lpi="${i}">
      <div class="cl-photo-thumb">
        <img src="${p.url}" alt="${i + 1}번 사진">
        <span class="cl-photo-no">${i + 1}</span>
        ${i === cov ? '<span class="cl-cover-tag">대표</span>' : ''}
      </div>
      <div class="cl-photo-body">
        <div class="cl-photo-acts">
          <button type="button" data-lcov="${i}" title="대표 사진 지정">${i === cov ? '⭐ 대표 사진' : '☆ 대표로'}</button>
          <button type="button" data-lmv="${i}:-1" ${i === 0 ? 'disabled' : ''} title="앞으로">◀</button>
          <button type="button" data-lmv="${i}:1" ${i === listingPhotos.length - 1 ? 'disabled' : ''} title="뒤로">▶</button>
          <button type="button" data-ldel="${i}" title="사진 빼기">✕</button>
        </div>
        <input type="text" data-lcap="${i}" maxlength="44" placeholder="사진 한 줄 설명 (선택)" value="${esc(p.caption || '')}">
      </div>
    </div>`).join('');
}
function moveListingPhoto(from, to) {
  if (from === to || from < 0 || to < 0 || from >= listingPhotos.length || to >= listingPhotos.length) return;
  const l = ensureListing();
  const covObj = listingPhotos[getCoverIdx(l, listingPhotos)];
  const [moved] = listingPhotos.splice(from, 1);
  listingPhotos.splice(to, 0, moved);
  l.coverIdx = Math.max(0, listingPhotos.indexOf(covObj));
  syncListingPhotoMeta();
  draftDirty = true;
  renderListingPhotoList();
  previewListing();
}
function previewListing() {
  cancelAnimationFrame(playing);
  const cv = $('clPrevCanvas'); if (!cv || mode !== 'listing') return;
  const l = ensureListing();
  const isWide = listingPrevAspect === 'horizontal';
  const vw = isWide ? 1920 : 1080, vh = isWide ? 1080 : 1920;
  cv.width = vw; cv.height = vh;
  cv.classList.toggle('wide', isWide);
  const c = cv.getContext('2d');
  if (!listingPhotos.length) {
    fonts().then(() => {
      c.fillStyle = L_STYLE.charcoal; c.fillRect(0, 0, vw, vh);
      fitText(c, '왼쪽에서 매물 사진 5~15장을 올려 주세요', 80, vh / 2 - 60, vw - 160, 120, isWide ? 48 : 54, 700, '#EAE2DA', 2, 'center', 1.3, L_STYLE.font);
      drawListingFooter(c, vw, vh);
      if ($('clPrevTime')) $('clPrevTime').textContent = '사진을 올리면 미리보기가 재생돼요';
    });
    return;
  }
  const tl = buildListingTimeline(l, listingPhotos, listingPrevAspect, listingVoice);
  const t0 = performance.now();
  const loop = now => {
    if (mode !== 'listing') return;
    const t = ((now - t0) / 1000) % Math.max(0.5, tl.total);
    drawListingFrame(c, l, tl, t, vw, vh, listingPhotos);
    if ($('clPrevTime')) $('clPrevTime').textContent = `${t.toFixed(1)} / ${tl.total.toFixed(1)}초 · ${tl.scenes.length}장면`;
    playing = requestAnimationFrame(loop);
  };
  fonts().then(() => { playing = requestAnimationFrame(loop); });
}
function setListingProg(show, pct = 0, label = '') {
  const w = $('clProgWrap'); if (!w) return;
  w.hidden = !show;
  if ($('clProgBar')) $('clProgBar').style.width = Math.round(clamp(pct) * 100) + '%';
  if ($('clProgLabel')) $('clProgLabel').textContent = label;
}
function listingStem() {
  const l = ensureListing();
  const base = [flat(l.location), flat(l.type), flat(l.deal)].filter(Boolean).join('_') || deck?.title || '하이탑매물';
  return base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, '_').slice(0, 48);
}
async function copyFieldText(text, label) {
  try { await navigator.clipboard.writeText(text); toast(label + ' 복사했어요.'); }
  catch (e) { toast('자동 복사가 막혀 있어요. 글자를 선택해 직접 복사해 주세요.', true); }
}
async function generateListingAll() {
  if (busy) return;
  const l = ensureListing();
  if (!listingPhotos.length) { toast('먼저 매물 사진을 1장 이상 올려 주세요.', true); return; }
  const miss = missingListingFields(l);
  updateListingWarnings();
  if (miss.length) {
    toast('⚠️ 광고에 꼭 필요한 정보예요(' + miss.join(', ') + '). 우선 현재 입력값으로 영상을 만들게요.');
  }
  busy = true; updateSaveButtons(); cancelAnimationFrame(playing);
  if ($('clBuildBtn')) $('clBuildBtn').disabled = true;
  let audioFallbackNotified = false;
  const onAudioFallback = () => { if (!audioFallbackNotified) { audioFallbackNotified = true; toast('이 브라우저는 음성 합치기를 지원하지 않아 소리 없는 영상으로 만들어요.'); } };

  try {
    await fonts();
    setListingProg(true, 0.04, '표지 이미지(세로·가로) 만드는 중…');
    const vCoverCv = await drawListingCover(l, listingPhotos, 1080, 1920);
    const hCoverCv = await drawListingCover(l, listingPhotos, 1280, 720);
    const verticalCover = await canvasBlob(vCoverCv);
    const horizontalCover = await canvasBlob(hCoverCv);

    const vTl = buildListingTimeline(l, listingPhotos, 'vertical', listingVoice);
    const hTl = buildListingTimeline(l, listingPhotos, 'horizontal', listingVoice);

    // 1편: 세로 쇼츠 MP4 (1080x1920)
    setListingProg(true, 0.1, '세로 쇼츠 오디오·장면 준비 중…');
    const vAudio = await mixListingAudio(vTl.total, listingVoice?.buffer || null, listingBgm?.buffer || null);
    const vBitrate = Math.min(5e6, Math.max(2e6, Math.floor(16.5 * 1048576 * 8 / Math.max(10, vTl.total))));
    const verticalMp4 = await renderMp4(l, p => {
      setListingProg(true, 0.10 + p * 0.40, '세로 쇼츠(1080×1920) 만드는 중… ' + Math.round(p * 100) + '%');
      toast('세로 쇼츠 만드는 중… ' + Math.round(p * 100) + '%');
    }, {
      width: 1080, height: 1920, fps: 30, bitrate: vBitrate, tl: vTl,
      draw: (c, data, tl, t, vw, vh) => drawListingFrame(c, data, tl, t, vw, vh, listingPhotos),
      audioBuffer: vAudio, onAudioFallback
    });

    // 2편: 가로 유튜브 본영상 MP4 (1920x1080) — 한 편씩 차례로 렌더링
    setListingProg(true, 0.52, '가로 본영상 오디오·장면 준비 중…');
    const hAudio = await mixListingAudio(hTl.total, listingVoice?.buffer || null, listingBgm?.buffer || null);
    const hBitrate = Math.min(5.5e6, Math.max(1.8e6, Math.floor(16.5 * 1048576 * 8 / Math.max(15, hTl.total))));
    const horizontalMp4 = await renderMp4(l, p => {
      setListingProg(true, 0.52 + p * 0.45, '가로 유튜브 본영상(1920×1080) 만드는 중… ' + Math.round(p * 100) + '%');
      toast('가로 유튜브 본영상 만드는 중… ' + Math.round(p * 100) + '%');
    }, {
      width: 1920, height: 1080, fps: 30, bitrate: hBitrate, tl: hTl,
      draw: (c, data, tl, t, vw, vh) => drawListingFrame(c, data, tl, t, vw, vh, listingPhotos),
      audioBuffer: hAudio, onAudioFallback
    });

    if (listingOut?.vObjUrl) URL.revokeObjectURL(listingOut.vObjUrl);
    if (listingOut?.hObjUrl) URL.revokeObjectURL(listingOut.hObjUrl);
    if (listingOut?.cvObjUrl) URL.revokeObjectURL(listingOut.cvObjUrl);
    if (listingOut?.chObjUrl) URL.revokeObjectURL(listingOut.chObjUrl);

    listingOut = {
      verticalMp4, horizontalMp4, verticalCover, horizontalCover,
      vDur: vTl.total, hDur: hTl.total, vTl, hTl,
      vObjUrl: URL.createObjectURL(verticalMp4),
      hObjUrl: URL.createObjectURL(horizontalMp4),
      cvObjUrl: URL.createObjectURL(verticalCover),
      chObjUrl: URL.createObjectURL(horizontalCover),
      verticalUrl: '', horizontalUrl: ''
    };
    const texts = listingTextBundle(l, vTl, hTl);
    Object.assign(listingOut, texts);

    // 결과 UI 채우기
    $('clOutVVideo').src = listingOut.vObjUrl;
    $('clOutVMeta').textContent = `${vTl.total.toFixed(1)}초 · ${(verticalMp4.size / 1048576).toFixed(1)}MB`;
    $('clOutHVideo').src = listingOut.hObjUrl;
    $('clOutHMeta').textContent = `${hTl.total.toFixed(1)}초 · ${(horizontalMp4.size / 1048576).toFixed(1)}MB`;
    $('clCoverVImg').src = listingOut.cvObjUrl;
    $('clCoverHImg').src = listingOut.chObjUrl;
    $('clTitlesBox').innerHTML = texts.titles.map((t, i) => `<div class="cl-title-row"><span>${i + 1}. ${esc(t)}</span><button type="button" data-ctitle="${i}">복사</button></div>`).join('');
    $('clOutDesc').value = texts.description;
    $('clOutTags').value = texts.tags.join(', ');
    $('clOutScript').value = texts.script;
    $('clOutPickle').value = texts.pickle;
    $('clOutputs').hidden = false;

    setListingProg(true, 1, '완성했어요! 아래에서 다운로드하거나 카드에 저장하세요.');
    toast((miss.length ? '⚠️ 필수 항목(' + miss.join(', ') + ')을 확인해 주세요 · ' : '') + '세로 쇼츠·가로 본영상·표지 2종·텍스트를 모두 만들었어요!' + (vTl.voiceSyncNote ? ' ' + vTl.voiceSyncNote : ''));
  } catch (e) {
    setListingProg(false);
    toast(e.message || '매물 영상을 만들지 못했어요.', true);
  } finally {
    busy = false; updateSaveButtons();
    if ($('clBuildBtn')) $('clBuildBtn').disabled = false;
    previewListing();
  }
}

/* ───────────── 화면 ───────────── */
function deckEditorHtml() {
  return `<div id="cmDeckEditor" class="cm-fields">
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
  syncListingFields();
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
    else if (mode === 'listing') previewListing();
  }, 120);
}
function updateSaveButtons() {
  if ($('cmSave')) $('cmSave').disabled = busy || !(mode === 'info' ? true : !!lastVideo);
  if ($('cmMake')) $('cmMake').disabled = busy;
  if ($('clBuildBtn')) $('clBuildBtn').disabled = busy;
}
function setMode(m) {
  mode = m; cancelAnimationFrame(playing);
  document.querySelectorAll('.cm-tab').forEach(b => b.classList.toggle('active', b.dataset.cm === m));
  const isListing = m === 'listing';
  if ($('cmDeckEditor')) $('cmDeckEditor').hidden = isListing;
  if ($('cmListingEditor')) $('cmListingEditor').hidden = !isListing;
  if ($('cmLeftHeading')) $('cmLeftHeading').textContent = isListing ? '매물 사진 · 정보 입력' : '내용 편집';
  $('cmInfoPane').hidden = m !== 'info'; $('cmMotionPane').hidden = m !== 'motion'; $('cmNlmPane').hidden = m !== 'nlm';
  if ($('cmListingPane')) $('cmListingPane').hidden = !isListing;
  $('cmMake').hidden = m === 'nlm';
  $('cmSave').hidden = m === 'nlm' || isListing;
  $('cmMake').textContent = m === 'info' ? '⬇ PNG 다운로드' : isListing ? '🎬 영상 만들기' : '🎬 MP4 만들기';
  $('cmSave').textContent = m === 'info' ? '드라이브 + 카드에 저장' : 'MP4 드라이브 + 카드에 저장';
  if (m === 'nlm') nlmUi();
  if (m === 'motion') renderSlidesBox();
  if (isListing) syncListingFields();
  toast(m === 'info' ? '항목을 고치면 바로 미리보기에 반영돼요.' : m === 'motion' ? '미리보기는 반복 재생돼요. 마음에 들면 [MP4 만들기]를 누르세요.' : isListing ? '사진 5~15장과 매물 정보를 입력하고 [영상 만들기]를 누르면 쇼츠·본영상·표지·글이 한 번에 완성돼요.' : '프롬프트를 복사해 노트북LM에 붙여 넣고, 받은 그림을 올리면 모션으로 이어져요.');
  const wasDirty = draftDirty; redraw(); draftDirty = wasDirty; updateSaveButtons();
}
async function open(which) {
  card = B()?.getActiveCard?.(); if (!card) return;
  deck = deckFromCard(card); deck.listing = listingFromCard(card);
  slideImgs = []; deck.slides = []; bgImg = null; bgName = ''; bgFileId = ''; lastPng = null; lastVideo = null; savedVideoUrl = ''; draftDirty = false;
  listingPhotos = []; listingVoice = null; listingBgm = null; listingOut = null; listingPrevAspect = 'vertical';
  if ($('clOutputs')) $('clOutputs').hidden = true;
  if ($('clProgWrap')) $('clProgWrap').hidden = true;
  if ($('clVoiceInfo')) $('clVoiceInfo').textContent = '음성 없음 (피클 작업 지시서로 내레이션을 맡길 수 있어요)';
  if ($('clClearVoice')) $('clClearVoice').hidden = true;
  if ($('clBgmInfo')) $('clBgmInfo').textContent = '배경음악 없음';
  if ($('clClearBgm')) $('clClearBgm').hidden = true;
  document.querySelectorAll('.cl-asp').forEach(b => b.classList.toggle('active', b.dataset.asp === 'vertical'));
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
  if (!confirm('이 카드에 저장된 영상·인포그래픽 작업이 있어요 (' + String(data.updated_at).slice(0, 16).replace('T', ' ') + ').\n이어서 불러올까요?\n[취소]를 누르면 카드 내용으로 새로 시작해요.')) return;
  deck = Object.assign(deckFromCard(card), data.deck);
  if (!Array.isArray(deck.points) || !deck.points.length) deck.points = deckFromCard(card).points;
  deck.listing = Object.assign(listingFromCard(card), data.deck.listing || {});
  if (!Array.isArray(deck.listing.pros)) deck.listing.pros = ['', '', ''];
  while (deck.listing.pros.length < 3) deck.listing.pros.push('');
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
  if (Array.isArray(deck.listing.photos) && deck.listing.photos.length) {
    const loaded = [];
    for (let i = 0; i < deck.listing.photos.length; i++) {
      const pm = deck.listing.photos[i];
      if (!pm || !pm.fileId) continue;
      toast('저장된 매물 사진 ' + (i + 1) + ' / ' + deck.listing.photos.length + '장 불러오는 중…');
      try {
        const r = await B().api('getImage', { fileId: pm.fileId });
        const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = r.dataUrl; });
        loaded.push({ img, url: r.dataUrl, blob: null, name: pm.name || r.name || ('사진_' + (i + 1)), w: img.width, h: img.height, fileId: pm.fileId, caption: pm.caption || '' });
      } catch (e) {}
    }
    listingPhotos = loaded;
    syncListingPhotoMeta();
  }
  syncFields(); renderSlidesBox(); redraw(); draftDirty = false;
  toast('저장된 작업을 불러왔어요. 이어서 고치시면 돼요.');
}
async function saveDraft() {
  const sb = SB(); if (!sb) throw new Error('로그인 정보를 찾지 못했어요. 업무센터에 다시 로그인해 주세요.');
  syncListingPhotoMeta();
  const row = { card_id: card.id, deck: { ...deck }, bg_file_id: bgFileId || null, bg_name: bgName || null, info_size: Number($('cmInfoSize').value) || 1920, pickle_text: $('cmPickleText').value || null };
  const { error } = await sb.from('content_motion_drafts').upsert(row);
  if (error) throw new Error(error.message);
  draftDirty = false;
  const unstoredPhotos = listingPhotos.some(p => !p.fileId);
  toast('작업을 저장했어요. 다음에 열면 이어서 고칠 수 있어요.' + (bgImg && !bgFileId ? ' (그림은 카드에 보관되지 않아 다시 올려야 해요)' : '') + (slideMode() && deck.slides.some(x => !x.fileId) ? ' (일부 슬라이드는 카드에 보관되지 않았어요)' : '') + (unstoredPhotos ? ' (일부 매물 사진은 카드에 보관되지 않아 다시 올려야 해요)' : ''));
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
  .cl-warn{font-size:12px;font-weight:700;color:#854D0E;background:#FEF9C3;border:1px solid #FDE047;border-radius:9px;padding:9px 11px;line-height:1.55}
  .cl-warn-danger{color:#991B1B;background:#FEF2F2;border-color:#FECACA}
  .cl-req{color:#B45309;font-size:11px;font-weight:700}
  .cl-sec{border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:7px;background:#FAFBFD}
  .cl-pros{display:grid;gap:8px}
  .cl-photos{display:grid;gap:8px;max-height:360px;overflow:auto;padding-right:2px}
  .cl-empty{font-size:12px;color:var(--mist);padding:14px;text-align:center;border:1px dashed var(--line-strong);border-radius:9px;background:#fff}
  .cl-photo{display:grid;grid-template-columns:76px 1fr;gap:8px;align-items:start;border:1px solid var(--line);border-radius:10px;padding:7px;background:#fff;cursor:grab}
  .cl-photo.cover{border-color:#9E472A;background:#FFF8F5}
  .cl-photo.dragging{opacity:.45}
  .cl-photo-thumb{position:relative;width:76px;height:76px;border-radius:7px;overflow:hidden;background:#1A1614;flex:none}
  .cl-photo-thumb img{width:100%;height:100%;object-fit:cover;display:block}
  .cl-photo-no{position:absolute;top:4px;left:4px;background:rgba(0,0,0,.72);color:#fff;font-size:10px;font-weight:800;padding:1px 5px;border-radius:5px}
  .cl-cover-tag{position:absolute;bottom:4px;left:4px;background:#9E472A;color:#fff;font-size:10px;font-weight:800;padding:1px 6px;border-radius:5px}
  .cl-photo-body{display:grid;gap:6px;min-width:0}
  .cl-photo-body input{padding:6px 8px!important;font-size:12px!important}
  .cl-photo-acts{display:flex;gap:4px;flex-wrap:wrap}
  .cl-photo-acts button{border:1px solid var(--line-strong);background:#fff;border-radius:6px;padding:4px 7px;font-size:11px;font-weight:700;cursor:pointer}
  .cl-photo-acts button:disabled{opacity:.4;cursor:not-allowed}
  .cl-asp{padding:6px 10px!important;font-size:11.5px!important}
  .cl-asp.active{background:#9E472A!important;color:#fff!important;border-color:#9E472A!important}
  #clPrevCanvas.wide{width:100%;height:auto;max-height:300px}
  .cl-primary-btn{width:100%;background:#9E472A!important;color:#fff!important;border-color:#9E472A!important;padding:11px 14px!important;font-size:13.5px!important}
  .cl-primary-btn:disabled{opacity:.5;cursor:not-allowed}
  .cl-prog{margin-top:10px;display:grid;gap:6px}
  .cl-prog-lbl{font-size:12px;font-weight:700;color:#7C2D12}
  .cl-prog-track{height:9px;border-radius:999px;background:#E5E7EB;overflow:hidden}
  .cl-prog-bar{height:100%;width:0;background:linear-gradient(90deg,#9E472A,#D9B26F);transition:width .15s}
  .cl-outputs{margin-top:14px;display:grid;gap:12px}
  .cl-out-card{border:1px solid var(--line);border-radius:10px;padding:11px;background:#FAFBFD;display:grid;gap:8px;min-width:0}
  .cl-out-card textarea{border:1px solid var(--line-strong);border-radius:8px;padding:8px;width:100%;font:inherit;font-size:12px;line-height:1.55;background:#fff}
  .cl-covers{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .cl-covers>div{display:grid;gap:6px;align-content:start;min-width:0}
  .cl-covers img{width:100%;max-height:210px;object-fit:contain;border-radius:7px;background:#1A1614;border:1px solid var(--line)}
  .cl-titles{display:grid;gap:6px}
  .cl-title-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:12.5px}
  .cl-title-row button{border:1px solid var(--line-strong);background:#fff;border-radius:6px;padding:4px 8px;font-size:11.5px;font-weight:700;cursor:pointer}
  @media(max-width:760px){.cm-grid{grid-template-columns:1fr}.cm-prev{max-width:100%;margin:auto;width:100%}.ct-grid{grid-template-columns:1fr 1fr}.ct-grid label:nth-child(2){grid-column:1/-1}.cm-body{padding:10px}.cm-two{grid-template-columns:1fr}.cl-covers{grid-template-columns:1fr}.cm-top{padding:10px 12px}.cm-tabs{padding:8px 10px}}`;
  document.head.appendChild(st);

  // 카드 상세 안: 제작 버튼 + 주제 기록
  const entry = document.createElement('section'); entry.className = 'cm-entry';
  entry.innerHTML = `<strong>인포그래픽 · 모션 · 노트북LM · 매물 영상</strong>
    <div class="cm-entry-actions"><button type="button" class="btn-sm" data-cm-open="info">📊 인포그래픽 만들기</button><button type="button" class="btn-sm" data-cm-open="motion">🎬 모션 영상 만들기</button><button type="button" class="btn-sm" data-cm-open="nlm">🧾 노트북LM으로 만들기</button><button type="button" class="btn-sm" data-cm-open="listing">🏠 매물 영상 만들기</button></div>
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
  <nav class="cm-tabs"><button class="cm-tab" data-cm="info">📊 인포그래픽</button><button class="cm-tab" data-cm="motion">🎬 모션 영상</button><button class="cm-tab" data-cm="nlm">🧾 노트북LM</button><button class="cm-tab" data-cm="listing">🏠 매물 영상</button></nav>
  <div class="cm-body"><div class="cm-grid">
    <section class="cm-panel"><h3 id="cmLeftHeading">내용 편집</h3>${deckEditorHtml()}${listingEditorHtml()}</section>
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
      ${listingPaneHtml()}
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
    if (mode === 'listing') { await generateListingAll(); return; }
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

  // 매물 영상 탭 이벤트
  const onListingFieldChange = () => {
    const l = ensureListing();
    l.type = $('clType').value;
    l.deal = $('clDeal').value;
    l.location = $('clLocation').value;
    l.area = $('clArea').value;
    l.deposit = $('clDeposit').value;
    l.rent = $('clRent').value;
    l.salePrice = $('clSalePrice').value;
    l.maint = $('clMaint').value;
    l.pros = [$('clPro0').value, $('clPro1').value, $('clPro2').value];
    syncListingPriceFields();
    updateListingWarnings();
    redraw();
  };
  ['clType', 'clDeal'].forEach(id => { $(id).onchange = onListingFieldChange; });
  ['clLocation', 'clArea', 'clDeposit', 'clRent', 'clSalePrice', 'clMaint', 'clPro0', 'clPro1', 'clPro2'].forEach(id => { $(id).oninput = onListingFieldChange; });

  $('clPickPhotos').onclick = () => $('clPhotoInput').click();
  $('clClearPhotos').onclick = () => {
    if (!listingPhotos.length || !confirm('올린 매물 사진을 모두 뺄까요?')) return;
    listingPhotos = []; ensureListing().coverIdx = 0; syncListingPhotoMeta(); draftDirty = true;
    renderListingPhotoList(); previewListing(); toast('매물 사진을 모두 뺐어요.');
  };
  $('clPhotoInput').onchange = async () => {
    const files = [...$('clPhotoInput').files]; $('clPhotoInput').value = '';
    if (!files.length) return;
    const remain = MAX_LISTING_PHOTOS - listingPhotos.length;
    if (remain <= 0) { toast('매물 사진은 최대 ' + MAX_LISTING_PHOTOS + '장까지 올릴 수 있어요.', true); return; }
    const batch = files.slice(0, remain);
    if (files.length > remain) toast('최대 ' + MAX_LISTING_PHOTOS + '장까지만 추가돼요. 앞의 ' + remain + '장을 불러옵니다.');
    busy = true; updateSaveButtons();
    try {
      for (let i = 0; i < batch.length; i++) {
        toast(`사진 ${i + 1} / ${batch.length}장 정리 중… (자동 회전·최적화)`);
        const item = await loadListingPhotoFile(batch[i]);
        listingPhotos.push(item);
        if (card && B()?.api) {
          try {
            const r = await B().api('uploadImage', { id: card.id, fileName: listingStem() + '_사진_' + String(listingPhotos.length).padStart(2, '0') + '.jpg', mimeType: 'image/jpeg', base64Data: await b64(item.blob) });
            B().applyResult?.(r);
            item.fileId = (r.image && r.image.fileId) || '';
          } catch (e) {}
        }
      }
      syncListingPhotoMeta(); draftDirty = true;
      renderListingPhotoList(); previewListing();
      toast(`매물 사진 ${listingPhotos.length}장이 준비됐어요.`);
    } catch (e) { toast(e.message || '사진을 읽지 못했어요.', true); }
    finally { busy = false; updateSaveButtons(); }
  };

  $('clPhotoList').addEventListener('click', e => {
    const covBtn = e.target.closest('[data-lcov]');
    if (covBtn) {
      ensureListing().coverIdx = Number(covBtn.dataset.lcov);
      syncListingPhotoMeta(); draftDirty = true; renderListingPhotoList(); previewListing(); return;
    }
    const mvBtn = e.target.closest('[data-lmv]');
    if (mvBtn) {
      const [i, d] = mvBtn.dataset.lmv.split(':').map(Number);
      moveListingPhoto(i, i + d); return;
    }
    const delBtn = e.target.closest('[data-ldel]');
    if (delBtn) {
      const i = Number(delBtn.dataset.ldel);
      const l = ensureListing();
      listingPhotos.splice(i, 1);
      if (l.coverIdx >= listingPhotos.length) l.coverIdx = Math.max(0, listingPhotos.length - 1);
      syncListingPhotoMeta(); draftDirty = true; renderListingPhotoList(); previewListing();
    }
  });
  $('clPhotoList').addEventListener('input', e => {
    const inp = e.target.closest('[data-lcap]');
    if (!inp) return;
    const i = Number(inp.dataset.lcap);
    if (listingPhotos[i]) { listingPhotos[i].caption = inp.value; syncListingPhotoMeta(); updateListingWarnings(); redraw(); }
  });
  $('clPhotoList').addEventListener('dragstart', e => {
    const row = e.target.closest('.cl-photo'); if (!row) return;
    listingDragIdx = Number(row.dataset.lpi);
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  $('clPhotoList').addEventListener('dragend', e => {
    const row = e.target.closest('.cl-photo'); if (row) row.classList.remove('dragging');
    listingDragIdx = -1;
  });
  $('clPhotoList').addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
  $('clPhotoList').addEventListener('drop', e => {
    e.preventDefault();
    const row = e.target.closest('.cl-photo');
    if (!row || listingDragIdx < 0) return;
    moveListingPhoto(listingDragIdx, Number(row.dataset.lpi));
    listingDragIdx = -1;
  });

  $('clPickVoice').onclick = () => $('clVoiceInput').click();
  $('clClearVoice').onclick = () => {
    listingVoice = null;
    $('clVoiceInfo').textContent = '음성 없음 (피클 작업 지시서로 내레이션을 맡길 수 있어요)';
    $('clClearVoice').hidden = true; draftDirty = true; previewListing();
  };
  $('clVoiceInput').onchange = async () => {
    const file = $('clVoiceInput').files[0]; $('clVoiceInput').value = ''; if (!file) return;
    busy = true; updateSaveButtons(); toast('음성 파일을 분석하는 중…');
    try {
      const buf = await decodeAudioFile(file);
      const segs = detectSpeechSegments(buf);
      listingVoice = { name: file.name, buffer: buf, duration: buf.duration, segments: segs };
      $('clVoiceInfo').textContent = `🎙 ${file.name} (${buf.duration.toFixed(1)}초 · 문장 ${segs.length}개 감지)`;
      $('clClearVoice').hidden = false; draftDirty = true;
      const tl = buildListingTimeline(ensureListing(), listingPhotos, listingPrevAspect, listingVoice);
      toast(tl.voiceSyncNote || '음성을 적용했어요.');
      previewListing();
    } catch (e) { toast('음성 파일을 읽지 못했어요: ' + (e.message || e), true); }
    finally { busy = false; updateSaveButtons(); }
  };

  $('clPickBgm').onclick = () => $('clBgmInput').click();
  $('clClearBgm').onclick = () => {
    listingBgm = null; $('clBgmInfo').textContent = '배경음악 없음'; $('clClearBgm').hidden = true; draftDirty = true;
  };
  $('clBgmInput').onchange = async () => {
    const file = $('clBgmInput').files[0]; $('clBgmInput').value = ''; if (!file) return;
    busy = true; updateSaveButtons(); toast('배경음악 읽는 중…');
    try {
      const buf = await decodeAudioFile(file);
      listingBgm = { name: file.name, buffer: buf, duration: buf.duration };
      $('clBgmInfo').textContent = `🎵 ${file.name} (${buf.duration.toFixed(1)}초 · 작게 깔려요)`;
      $('clClearBgm').hidden = false; draftDirty = true;
      toast('배경음악을 올렸어요.');
    } catch (e) { toast('배경음악을 읽지 못했어요: ' + (e.message || e), true); }
    finally { busy = false; updateSaveButtons(); }
  };

  dlg.querySelectorAll('.cl-asp').forEach(btn => {
    btn.onclick = () => {
      listingPrevAspect = btn.dataset.asp;
      dlg.querySelectorAll('.cl-asp').forEach(b => b.classList.toggle('active', b === btn));
      previewListing();
    };
  });
  $('clBuildBtn').onclick = generateListingAll;

  const saveListingAsset = async (blob, suffix, isVideo, urlKey) => {
    if (busy || !blob) return;
    if (isVideo && blob.size > 20 * 1024 * 1024) { toast('영상이 20MB를 넘어 드라이브 저장이 안 돼요. [다운로드] 버튼을 써 주세요.', true); return; }
    busy = true; updateSaveButtons();
    try {
      const asset = await uploadToCard(blob, listingStem() + suffix, '매물영상');
      if (urlKey && listingOut && asset.driveUrl) {
        listingOut[urlKey] = asset.driveUrl;
        const texts = listingTextBundle(ensureListing(), listingOut.vTl, listingOut.hTl);
        $('clOutPickle').value = texts.pickle;
      }
      toast('카드 드라이브 폴더에 저장했어요.'); loadMedia();
    } catch (e) { toast('저장 실패: ' + (e.message || e), true); }
    finally { busy = false; updateSaveButtons(); }
  };
  $('clDlV').onclick = () => listingOut?.verticalMp4 && download(listingOut.verticalMp4, listingStem() + '_쇼츠.mp4');
  $('clSaveV').onclick = () => saveListingAsset(listingOut?.verticalMp4, '_쇼츠.mp4', true, 'verticalUrl');
  $('clDlH').onclick = () => listingOut?.horizontalMp4 && download(listingOut.horizontalMp4, listingStem() + '_본영상.mp4');
  $('clSaveH').onclick = () => saveListingAsset(listingOut?.horizontalMp4, '_본영상.mp4', true, 'horizontalUrl');
  $('clDlCV').onclick = () => listingOut?.verticalCover && download(listingOut.verticalCover, listingStem() + '_세로표지.png');
  $('clSaveCV').onclick = () => saveListingAsset(listingOut?.verticalCover, '_세로표지.png', false);
  $('clDlCH').onclick = () => listingOut?.horizontalCover && download(listingOut.horizontalCover, listingStem() + '_가로표지.png');
  $('clSaveCH').onclick = () => saveListingAsset(listingOut?.horizontalCover, '_가로표지.png', false);
  $('clTitlesBox').addEventListener('click', e => {
    const b = e.target.closest('[data-ctitle]'); if (!b || !listingOut) return;
    copyFieldText(listingOut.titles[Number(b.dataset.ctitle)] || '', '제목 후보를');
  });
  $('clCopyDesc').onclick = () => copyFieldText($('clOutDesc').value, '유튜브 설명란을');
  $('clCopyTags').onclick = () => copyFieldText($('clOutTags').value, '태그 15개를');
  $('clCopyScript').onclick = () => copyFieldText($('clOutScript').value, '나레이션 대본을');
  $('clCopyPickle').onclick = () => copyFieldText($('clOutPickle').value, '피클 작업 지시서를');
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
  test: {
    setSlidesFromBlobs: async b => { card = card || B().getActiveCard(); await setSlides(b, 't'); },
    slideMode: () => slideMode(),
    pickleScript: () => pickleScript(),
    drawInfographic, drawFrame, timeline, deckFromCard, renderMp4,
    nlmPrompt: () => nlmPrompt(),
    setDeck: d => { deck = d; },
    similar,
    open: which => open(which),
    setMode: m => setMode(m),
    listingFromCard,
    buildListingTimeline: (l, aspect) => buildListingTimeline(l || ensureListing(), listingPhotos, aspect || 'vertical', listingVoice),
    drawListingFrame: (c, l, tl, t, vw, vh) => drawListingFrame(c, l || ensureListing(), tl, t, vw, vh, listingPhotos),
    drawListingCover: (l, vw, vh) => drawListingCover(l || ensureListing(), listingPhotos, vw, vh),
    listingTextBundle: (l, vTl, hTl) => listingTextBundle(l || ensureListing(), vTl, hTl),
    numToKorean,
    missingListingFields,
    setListingPhotosFromBlobs: async (blobs, captions = []) => {
      listingPhotos = [];
      for (let i = 0; i < blobs.length; i++) {
        const item = await loadListingPhotoFile(blobs[i]);
        item.caption = captions[i] || '';
        listingPhotos.push(item);
      }
      syncListingPhotoMeta();
      renderListingPhotoList();
      previewListing();
      return listingPhotos.length;
    },
    getListingOut: () => listingOut,
    generateListingAll
  }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
