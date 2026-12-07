/**
 * 하이탑 콘텐츠 보드 2단계 · 매일 밤 소재 자동 추천 스크립트
 * ---------------------------------------------------------------------------
 * - 읽기 전용 소스: https://hitoputube-creator.github.io/hitop-content-studio/data/property-news.json
 * - 기사 본문을 크롤링하거나 복사하지 않으며, 제목·링크·분류·출처명만 사용합니다.
 * - 비밀값(CONTENT_BOARD_URL, CONTENT_BOARD_TOKEN, GEMINI_API_KEY)은
 *   환경변수(GitHub Secrets)로만 읽으며 코드·로그에 절대 출력하지 않습니다.
 */

const NEWS_URL = 'https://hitoputube-creator.github.io/hitop-content-studio/data/property-news.json';
const WINDOW_HOURS = 36;
const MAX_DAILY_CARDS = 5;

const BOARD_URL = (process.env.CONTENT_BOARD_URL || '').trim();
const BOARD_TOKEN = (process.env.CONTENT_BOARD_TOKEN || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const DRY_RUN = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const FORCE_RUN = process.env.FORCE_RUN === '1' || process.env.FORCE_RUN === 'true';

const ALLOWED_CHANNELS = ['블로그', '스레드', '인스타', '페이스북', '유튜브'];
const ALLOWED_FORMATS = ['글', '인포그래픽', '카드뉴스', '모션그래픽'];

/* ==========================================================================
 * 우선순위 & 유사 제목 중복 제거
 * ========================================================================== */

function categoryPriority(category) {
  const c = String(category || '').trim();
  if (c.includes('LH 토지공고') || c.includes('LH')) return 1;
  if (c.includes('파주')) return 2;
  if (c.includes('시장') || c.includes('거래')) return 3;
  if (c.includes('정책') || c.includes('금융') || c.includes('세금') || c.includes('법률')) return 4;
  return 5;
}

function normalizeTitleText(title) {
  return String(title || '')
    .normalize('NFKC')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[“”"'‘’`·…‥,.!?:;~\-–—/\\|<>%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripKoParticle(word) {
  if (word.length >= 4 && /(에서|까지|부터|으로|보다|처럼)$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.length >= 3 && /[은는이가을를의에도로와과]$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

function titleTokens(title) {
  const stopWords = new Set(['뉴스', '단독', '속보', '종합', '기획', '심층기획', '기자', '오늘', '올해', '관련', '대한', '통해', '위해', '한다', '했다', '된다', '됐다', '만에', '연속', '이상', '이하', '기준']);
  const norm = normalizeTitleText(title);
  const parts = norm
    .split(' ')
    .map(w => stripKoParticle(w.trim()))
    .filter(w => w.length >= 2 && !stopWords.has(w) && !/^\d+$/.test(w));
  return new Set(parts);
}

function titleBigrams(title) {
  const compact = normalizeTitleText(title).replace(/\s+/g, '');
  const grams = new Set();
  for (let i = 0; i < compact.length - 1; i++) {
    grams.add(compact.slice(i, i + 2));
  }
  return grams;
}

function isNearDuplicateTitle(titleA, titleB) {
  const compactA = normalizeTitleText(titleA).replace(/\s+/g, '');
  const compactB = normalizeTitleText(titleB).replace(/\s+/g, '');
  if (!compactA || !compactB) return false;
  if (compactA === compactB) return true;
  if (Math.min(compactA.length, compactB.length) >= 10 && (compactA.includes(compactB) || compactB.includes(compactA))) {
    return true;
  }

  const tokA = titleTokens(titleA);
  const tokB = titleTokens(titleB);
  if (tokA.size > 0 && tokB.size > 0) {
    let inter = 0;
    for (const t of tokA) {
      if (tokB.has(t)) inter++;
    }
    const union = tokA.size + tokB.size - inter;
    const jaccard = union > 0 ? inter / union : 0;
    const minOverlap = inter / Math.min(tokA.size, tokB.size);
    if (jaccard >= 0.38 || (inter >= 3 && minOverlap >= 0.35)) return true;
  }

  const bgA = titleBigrams(titleA);
  const bgB = titleBigrams(titleB);
  if (bgA.size >= 4 && bgB.size >= 4) {
    let inter = 0;
    for (const g of bgA) {
      if (bgB.has(g)) inter++;
    }
    const dice = (2 * inter) / (bgA.size + bgB.size);
    if (dice >= 0.52) return true;
  }

  return false;
}

function selectCandidates(items, seenNewsIds, existingTitles, nowMs = Date.now()) {
  const cutoffMs = nowMs - WINDOW_HOURS * 3600 * 1000;
  const maxFutureMs = nowMs + 15 * 60 * 1000;

  const recent = [];
  for (const item of items) {
    if (!item || !item.id || !item.title || !item.url) continue;
    if (seenNewsIds.has(String(item.id))) continue;
    const ts = Date.parse(item.date);
    if (!Number.isFinite(ts)) continue;
    if (ts < cutoffMs || ts > maxFutureMs) continue;
    recent.push({
      id: String(item.id),
      title: String(item.title).trim(),
      url: String(item.url).trim(),
      source: String(item.source || '').trim(),
      date: String(item.date),
      ts,
      category: String(item.category || '').trim(),
      score: Number(item.score) || 0,
      priority: categoryPriority(item.category)
    });
  }

  // 우선순위(1->4) -> 같은 순위 내 score 높은 순 -> 최신순
  recent.sort((a, b) =>
    (a.priority - b.priority) ||
    (b.score - a.score) ||
    (b.ts - a.ts)
  );

  // 기존 보드/휴지통 제목 및 선택된 후보 제목과 유사한 중복 기사 제거
  const picked = [];
  const comparedTitles = [...existingTitles];
  for (const cand of recent) {
    const dup = comparedTitles.some(t => isNearDuplicateTitle(cand.title, t));
    if (dup) continue;
    picked.push(cand);
    comparedTitles.push(cand.title);
    if (picked.length >= 12) break; // Gemini 선별 여유 풀 최대 12건
  }

  return picked;
}

/* ==========================================================================
 * 외부 통신 (뉴스 JSON / Apps Script POST / Gemini API)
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

async function fetchPropertyNews() {
  const res = await fetchWithTimeout(NEWS_URL, {
    headers: { 'User-Agent': 'hitop-content-board-suggest' }
  }, 20000);
  if (!res.ok) throw new Error(`소식 JSON 조회 실패 (HTTP ${res.status})`);
  const data = await res.json();
  if (!data || !Array.isArray(data.items)) {
    throw new Error('소식 JSON 형식이 올바르지 않습니다.');
  }
  return data;
}

async function callBoardApi(action, payload = {}) {
  if (!BOARD_URL || !BOARD_TOKEN) {
    throw new Error('CONTENT_BOARD_URL 또는 CONTENT_BOARD_TOKEN 시크릿이 설정되지 않았습니다.');
  }
  const res = await fetchWithTimeout(BOARD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=utf-8' },
    body: JSON.stringify({ ...payload, action, token: BOARD_TOKEN })
  }, 30000);

  if (!res.ok) {
    throw new Error(`콘텐츠 보드 API 오류 (action=${action}, HTTP ${res.status})`);
  }
  const data = await res.json();
  if (!data || data.ok !== true) {
    throw new Error(`콘텐츠 보드 API 거부 (action=${action}, code=${data?.error || 'UNKNOWN'})`);
  }
  return data;
}

function fallbackEnrich(item) {
  const cat = item.category || '부동산';
  let format = '글';
  if (/LH|토지공고|세금|정책|금융/.test(cat)) format = '인포그래픽';
  else if (/시장|거래/.test(cat)) format = '카드뉴스';

  let reason = `파주·운정 지역 매수·임차 고객이 의사결정 전 챙겨봐야 할 ${cat} 핵심 이슈입니다.`;
  if (cat.includes('LH')) {
    reason = '경기권 LH 토지·필지 공급 조건은 파주·운정 토지·상가 투자 고객의 관심이 매우 높은 소재입니다.';
  } else if (cat.includes('파주')) {
    reason = '파주 지역 교통·개발·생활 변화는 운정신도시 실수요자와 상가·토지 문의로 직결되는 핵심 소재입니다.';
  }

  const cleanWords = normalizeTitleText(item.title).split(' ').filter(w => w.length >= 2).slice(0, 3);
  const baseKw = cleanWords.join(' ') || cat;
  const kw1 = baseKw.includes('파주') ? baseKw : `파주 ${baseKw}`;
  return {
    relevant: true,
    reason,
    channel: '블로그',
    format,
    keywords: [
      kw1,
      `운정 ${cat.replace(/\s*\([^)]*\)/g, '')} 정리`,
      `파주 하이탑부동산 ${cleanWords[0] || '부동산'}`
    ]
  };
}

async function enrichWithGemini(item) {
  if (!GEMINI_API_KEY) {
    return fallbackEnrich(item);
  }

  const prompt = `너는 경기도 파주 운정신도시 "하이탑부동산" 대표의 블로그·SNS 콘텐츠 기획 보조다.
아래 부동산 뉴스의 [제목·분류·출처명]만 보고(기사 원문 추측·과장 금지), 파주·운정 손님(아파트·상가·토지·공장창고 매수·임차 고객)을 위한 콘텐츠 추천 정보를 순수 JSON으로 작성해라.

- 제목: ${item.title}
- 분류: ${item.category}
- 출처: ${item.source || '언론 보도'}

규칙:
1. 파주·운정 손님의 부동산 판단(매매·임대·토지·상가·세금·대출·법령·교통개발)과 전혀 무관한 지방 단순 사건·정쟁 기사라면 "relevant": false로 표시해라.
   단, LH 토지공고·파주 교통/개발·수도권 부동산 시장·전국 공통 세금/법령/대출 정책은 "relevant": true다.
2. "reason": 파주·운정 손님에게 왜 의미 있는지 1줄(40~85자, 과장·투자권유 금지, 담백한 실무 톤).
3. "channel": 반드시 ["블로그", "스레드", "인스타", "페이스북", "유튜브"] 중 1개 (블로그 소재 중심이므로 특별한 이유 없으면 "블로그").
4. "format": 반드시 ["글", "인포그래픽", "카드뉴스", "모션그래픽"] 중 1개 (수치·조건 비교는 "인포그래픽", 요약 정리는 "카드뉴스", 해설은 "글").
5. "keywords": 네이버 블로그 검색 유입용 롱테일 키워드 후보 정확히 3개 배열 (예: "파주 지하철 3호선 연장 노선", "운정신도시 3호선 수혜 지역", "파주 철도망 부동산 영향").

반드시 아래 JSON 스키마만 반환:
{
  "relevant": true,
  "reason": "추천 이유 1줄",
  "channel": "블로그",
  "format": "글",
  "keywords": ["키워드1", "키워드2", "키워드3"]
}`;

  try {
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': GEMINI_API_KEY
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.25,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                relevant: { type: 'BOOLEAN' },
                reason: { type: 'STRING' },
                channel: { type: 'STRING', enum: ALLOWED_CHANNELS },
                format: { type: 'STRING', enum: ALLOWED_FORMATS },
                keywords: { type: 'ARRAY', items: { type: 'STRING' } }
              },
              required: ['relevant', 'reason', 'channel', 'format', 'keywords']
            }
          }
        })
      },
      30000
    );

    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const raw = (data?.candidates?.[0]?.content?.parts || [])
      .filter(p => !p.thought && typeof p.text === 'string')
      .map(p => p.text)
      .join('');
    const parsed = JSON.parse(raw);

    const channel = ALLOWED_CHANNELS.includes(parsed.channel) ? parsed.channel : '블로그';
    const format = ALLOWED_FORMATS.includes(parsed.format) ? parsed.format : '글';
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map(k => String(k || '').trim()).filter(Boolean).slice(0, 3)
      : [];

    return {
      relevant: parsed.relevant !== false,
      reason: String(parsed.reason || '').trim() || fallbackEnrich(item).reason,
      channel,
      format,
      keywords: keywords.length ? keywords : fallbackEnrich(item).keywords
    };
  } catch (err) {
    console.warn(`Gemini 호출 폴백 사용 (${err.message})`);
    return fallbackEnrich(item);
  }
}

/* ==========================================================================
 * 메인 실행
 * ========================================================================== */

async function main() {
  console.log(`=== 하이탑 콘텐츠 보드 소재 자동 추천 시작 (DRY_RUN=${DRY_RUN}) ===`);

  const newsData = await fetchPropertyNews();
  console.log(`소식 원본: 총 ${newsData.items.length}건 (updated: ${newsData.updated || '-'})`);

  let seenNewsIds = new Set();
  let existingTitles = [];
  let todayAiCount = 0;

  if (!DRY_RUN) {
    const state = await callBoardApi('listNewsIds');
    seenNewsIds = new Set(Array.isArray(state.newsIds) ? state.newsIds.map(String) : []);
    existingTitles = Array.isArray(state.titles) ? state.titles.map(String) : [];
    todayAiCount = Number(state.todayAiCount) || 0;
    console.log(`기존 기록: newsId ${seenNewsIds.size}건, 오늘 AI 등록 ${todayAiCount}건`);

    if (!FORCE_RUN && todayAiCount >= MAX_DAILY_CARDS) {
      console.log(`오늘 이미 AI 추천 카드가 ${todayAiCount}건 등록되어 종료합니다.`);
      return;
    }
  }

  const remainingSlots = FORCE_RUN ? MAX_DAILY_CARDS : Math.max(0, MAX_DAILY_CARDS - todayAiCount);
  const pool = selectCandidates(newsData.items, seenNewsIds, existingTitles);
  console.log(`최근 ${WINDOW_HOURS}시간 필터·중복제거 후 후보 풀: ${pool.length}건 (등록 한도: ${remainingSlots}건)`);

  if (!pool.length || remainingSlots === 0) {
    console.log('추천할 신규 소식이 없어 등록하지 않고 종료합니다.');
    return;
  }

  let createdCount = 0;
  let skippedCount = 0;

  for (const item of pool) {
    if (createdCount >= remainingSlots) break;

    const ai = await enrichWithGemini(item);
    if (!ai.relevant) {
      skippedCount++;
      console.log(`[제외] (${item.category}, score=${item.score}) ${item.title}`);
      continue;
    }

    const cardPayload = {
      '소재제목': item.title,
      '출처링크': item.url,
      '분류': item.category,
      '한줄코멘트': item.source ? `출처: ${item.source} (점수 ${item.score})` : `점수 ${item.score}`,
      '채널': ai.channel,
      '형식': ai.format,
      '상태': '소재 대기',
      'newsId': item.id,
      '추천이유': ai.reason,
      '키워드후보': ai.keywords.join(', '),
      '등록자': 'AI'
    };

    if (DRY_RUN) {
      createdCount++;
      console.log(`[DRY_RUN #${createdCount}] [${item.category} | score=${item.score}] ${item.title}`);
      console.log(`   추천: ${ai.channel}+${ai.format} | 이유: ${ai.reason}`);
      console.log(`   키워드: ${ai.keywords.join(', ')}`);
      continue;
    }

    const res = await callBoardApi('create', cardPayload);
    if (res.duplicate) {
      console.log(`[중복 건너뜀] ${item.title}`);
      continue;
    }
    createdCount++;
    console.log(`[등록 #${createdCount}] [${item.category} | ${ai.channel}+${ai.format}] ${item.title}`);
  }

  console.log(`=== 완료: 신규 등록 ${createdCount}건, 부적합 제외 ${skippedCount}건 ===`);
}

main().catch(err => {
  // 시크릿(URL/토큰)이 로그에 남지 않도록 메시지만 안전하게 출력
  const msg = String(err && err.message ? err.message : err)
    .replace(/https:\/\/script\.google\.com\/macros\/s\/[^\s"']+/g, '[REDACTED_BOARD_URL]');
  console.error('실행 오류:', msg);
  process.exit(1);
});
