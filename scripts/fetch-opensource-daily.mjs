import fs from 'node:fs';
import path from 'node:path';

const DATA_PATH = path.resolve(process.cwd(), 'data/opensource-daily.json');
const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const GH_TOKEN = (process.env.GITHUB_TOKEN || '').trim();

function kstToday() {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}

function loadExisting() {
  try {
    const raw = fs.readFileSync(DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.days)) return parsed;
  } catch {}
  return { updatedAt: '', days: [] };
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'hitop-opensource-hub', ...headers } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchGithubCandidates(seenUrls) {
  const sinceRecent = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const sinceActive = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const queries = [
    `(ai OR agent OR mcp OR automation) created:>${sinceRecent} stars:>150`,
    `(video OR voice OR design OR ui) created:>${sinceRecent} stars:>150`,
    `(agent OR video OR design OR automation OR mcp) stars:>1000 pushed:>${sinceActive}`,
    `topic:ai stars:>2000 pushed:>${sinceActive}`
  ];
  const headers = GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {};
  const pool = [];
  const seenInPool = new Set();
  for (const q of queries) {
    try {
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=25`;
      const data = await fetchJson(url, headers);
      for (const r of data.items || []) {
        if (!r.html_url || seenUrls.has(r.html_url) || seenInPool.has(r.html_url)) continue;
        seenInPool.add(r.html_url);
        pool.push({
          source: 'github',
          name: r.full_name,
          title: r.name,
          url: r.html_url,
          stars: r.stargazers_count || 0,
          language: r.language || 'Open Source',
          topics: (r.topics || []).slice(0, 5),
          rawDesc: r.description || '',
          isHotNew: Boolean(r.created_at && r.created_at.slice(0, 10) >= sinceRecent)
        });
      }
    } catch (e) {
      console.warn('GitHub query failed:', e.message);
    }
  }
  pool.sort((a, b) => (b.isHotNew ? 1 : 0) - (a.isHotNew ? 1 : 0) || b.stars - a.stars);
  return pool;
}

async function fetchHuggingFaceCandidates(seenUrls) {
  const pool = [];
  try {
    const spaces = await fetchJson('https://huggingface.co/api/spaces?sort=likes&direction=-1&limit=25');
    for (const s of spaces || []) {
      const url = `https://huggingface.co/spaces/${s.id}`;
      if (!s.id || seenUrls.has(url)) continue;
      pool.push({
        source: 'huggingface',
        name: s.id,
        title: s.id.split('/').pop(),
        url,
        stars: s.likes || 0,
        language: s.sdk || 'Space',
        topics: (s.tags || []).filter(t => !t.includes(':')).slice(0, 5),
        rawDesc: s.cardData?.short_description || s.cardData?.title || `${s.id} Hugging Face 인기 AI 스페이스`
      });
    }
  } catch (e) {
    console.warn('HF spaces query failed:', e.message);
  }
  pool.sort((a, b) => b.stars - a.stars);
  return pool;
}

function fallbackKoreanGuide(item) {
  const text = `${item.name} ${item.rawDesc} ${(item.topics || []).join(' ')}`.toLowerCase();
  let category = 'AI · 자동화';
  let howTo = 'GitHub/Hugging Face 페이지를 열어 데모나 설치 가이드를 확인하고, 하이탑 업무센터의 반복 작업이나 콘텐츠 제작 파이프라인에 연결해 보세요.';
  if (/video|shorts|motion|edit|ffmpeg|remotion|manim/.test(text)) {
    category = '영상 · 쇼츠';
    howTo = '유튜브 쇼츠·매물 소개 영상의 자막, 모션 그래픽, 컷 편집 자동화에 적용해 제작 시간을 크게 줄일 수 있습니다.';
  } else if (/image|design|ui|css|figma|flux|diffusion|comfy/.test(text)) {
    category = '이미지 · 디자인';
    howTo = '매물 카드뉴스, 유튜브 썸네일, 블로그 인포그래픽 및 홈페이지 UI 시안을 빠르게 제작하는 데 활용할 수 있습니다.';
  } else if (/tts|voice|audio|speech|whisper|music/.test(text)) {
    category = '음성 · 오디오';
    howTo = '쇼츠 나레이션 생성, 고객 상담 녹음 요약, 매물 설명 오디오 자동 생성에 바로 적용할 수 있습니다.';
  } else if (/agent|mcp|workflow|n8n|dify|langchain|browser|crawl|scrape/.test(text)) {
    category = '에이전트 · 업무자동화';
    howTo = '부동산 시장 자료 수집, 블로그 초안 작성, 일일 보고 자동화 등 AI 드림팀 워크플로우에 연동해 업무를 자동화할 수 있습니다.';
  }

  return {
    koTitle: `${item.title} — ${category} 인기 오픈소스`,
    category,
    summary: item.rawDesc || `${item.name}에서 공개한 인기 ${category} 오픈소스 프로젝트입니다.`,
    features: [
      `커뮤니티 검증: ${item.source === 'github' ? `GitHub 별 ${item.stars.toLocaleString()}개` : `Hugging Face 좋아요 ${item.stars.toLocaleString()}개`} 기록`,
      `주요 기술/태그: ${[item.language, ...(item.topics || [])].filter(Boolean).slice(0, 4).join(', ')}`,
      `원본 저장소에서 무료 오픈소스 코드 및 실행 가이드를 바로 확인할 수 있습니다.`
    ],
    howToUse: howTo,
    difficulty: item.source === 'huggingface' ? '쉬움 (웹 바로 실행)' : '보통 (설치/연동)'
  };
}

async function enrichWithGemini(item) {
  if (!GEMINI_KEY) return fallbackKoreanGuide(item);
  const prompt = `다음 오픈소스 프로젝트를 한국 실무자(파주·운정 부동산 중개법인 하이탑부동산 대표 — 부동산 통합 계산기/매물관리/상가견적서/업무센터 웹앱 운영, 유튜브·쇼츠·네이버 블로그·스레드 콘텐츠 제작, 로컬 AI 비용 절감 및 업무 자동화)를 위해 JSON으로 정리해 주세요.
프로젝트: ${item.name} (${item.source}, 별/좋아요 ${item.stars})
원문 설명: ${item.rawDesc}
태그: ${(item.topics || []).join(', ')}
URL: ${item.url}

반드시 아래 JSON 스키마만 반환하세요:
{
  "koTitle": "한글 핵심 제목 (45자 이내)",
  "category": "AI · 자동화 | 영상 · 쇼츠 | 이미지 · 디자인 | 음성 · 오디오 | 에이전트 · 업무자동화 중 택1",
  "highlight": "오늘의 주목 포인트 한 줄 요약 (예: 무료 로컬 대안 · 원클릭 설치 지원 등 35자 이내)",
  "summary": "무엇을 하는 프로그램인지 쉬운 한국어 1~2문장",
  "features": ["핵심 기능 1", "핵심 기능 2", "핵심 기능 3"],
  "howToUse": "하이탑부동산 실무(매물/계약/웹앱/유튜브/쇼츠/블로그/자동화)에 바로 써먹을 수 있는 구체적 활용법 2~3문장",
  "difficulty": "쉬움 (웹 바로 실행) | 쉬움 (원클릭/스킬) | 보통 (설치/연동) | 개발자용 중 택1"
}`;

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 }
        })
      }
    );
    if (!res.ok) throw new Error('Gemini HTTP ' + res.status);
    const data = await res.json();
    const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(txt);
    if (!parsed.koTitle || !parsed.summary) throw new Error('Invalid JSON');
    return parsed;
  } catch (e) {
    console.warn('Gemini enrich fallback:', e.message);
    return fallbackKoreanGuide(item);
  }
}

async function main() {
  const today = kstToday();
  const db = loadExisting();
  const seenUrls = new Set();
  for (const d of db.days) {
    for (const it of d.items || []) {
      if (it.url) seenUrls.add(it.url);
    }
  }

  // Skip if today already has 5 items unless FORCE=1
  const existingToday = db.days.find(d => d.date === today);
  if (existingToday && existingToday.items.length >= 5 && process.env.FORCE !== '1') {
    console.log(`Already have ${existingToday.items.length} items for ${today}.`);
    return;
  }

  const [gh, hf] = await Promise.all([
    fetchGithubCandidates(seenUrls),
    fetchHuggingFaceCandidates(seenUrls)
  ]);

  // Pick 4 from GitHub (prioritizing newly trending + high star) + 1 from Hugging Face (total 5)
  const picks = [];
  for (const r of gh) { if (picks.length < 4) picks.push(r); }
  for (const s of hf) { if (picks.length < 5) picks.push(s); }
  for (const r of gh) { if (picks.length < 5 && !picks.some(p => p.url === r.url)) picks.push(r); }

  if (!picks.length) {
    console.log('No new candidates found.');
    return;
  }

  const enriched = [];
  for (const item of picks) {
    const guide = await enrichWithGemini(item);
    enriched.push({
      id: `${today}_${item.source}_${enriched.length + 1}`,
      date: today,
      source: item.source,
      name: item.name,
      url: item.url,
      stars: item.stars,
      language: item.language,
      topics: item.topics,
      koTitle: guide.koTitle,
      category: guide.category,
      highlight: guide.highlight || '',
      summary: guide.summary,
      features: Array.isArray(guide.features) ? guide.features.slice(0, 4) : [],
      howToUse: guide.howToUse,
      difficulty: guide.difficulty || '보통'
    });
  }

  db.days = db.days.filter(d => d.date !== today);
  db.days.unshift({ date: today, items: enriched });
  db.days = db.days.slice(0, 90); // Keep latest 90 days
  db.updatedAt = new Date().toISOString();

  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(db, null, 2) + '\n', 'utf8');
  console.log(`Saved ${enriched.length} items for ${today} to ${DATA_PATH}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
