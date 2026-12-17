/**
 * 하이탑 · 제미나이 모델 자동 선택 도우미
 * ---------------------------------------------------------------------------
 * 모델 이름을 코드에 고정해 두면 구글이 옛 모델을 닫을 때마다(예: 2.5 계열) 404로 멈춥니다.
 * 그래서 실행할 때마다 API 키로 "지금 쓸 수 있는 모델 목록"을 받아
 * 아래 선호 순서대로 가장 좋은 것을 고릅니다. 목록 조회가 실패하면 선호 목록을 그대로 차례로 시도합니다.
 *
 * - 환경변수 GEMINI_TEXT_MODEL / GEMINI_IMAGE_MODEL 이 있으면 그 모델을 1순위로 씁니다.
 * - 키 값은 절대 출력하지 않습니다.
 */

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const TEXT_PREFERENCE = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash'
];

export const IMAGE_PREFERENCE = [
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image'
];

function versionScore(name) {
  const m = String(name).match(/gemini-(\d+)(?:\.(\d+))?/);
  return m ? Number(m[1]) * 100 + Number(m[2] || 0) : 0;
}

function isTextFlash(name) {
  return /flash/.test(name) &&
    !/(image|tts|audio|live|embedding|thinking-exp|native|robotics|computer-use)/.test(name);
}

function isImageModel(name) {
  return /(image|nano-banana)/.test(name) && !/(imagen|edit-only)/.test(name);
}

let cache = null;
let loggedText = false;

/** 키로 쓸 수 있는 generateContent 모델 이름 목록 (실패 시 null) */
export async function listAvailableModels(apiKey) {
  if (cache) return cache;
  if (!apiKey) return null;
  try {
    const names = [];
    let pageToken = '';
    for (let i = 0; i < 5; i++) {
      const url = `${API_BASE}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fetch(url, { headers: { 'x-goog-api-key': apiKey } });
      if (!res.ok) {
        let reason = '';
        try { reason = (await res.json())?.error?.status || ''; } catch { /* ignore */ }
        console.warn(`[제미나이] 모델 목록 조회 실패 (HTTP ${res.status}${reason ? ' ' + reason : ''}) → 기본 목록으로 시도`);
        return null;
      }
      const data = await res.json();
      for (const m of data.models || []) {
        const methods = m.supportedGenerationMethods || [];
        if (methods.length && !methods.includes('generateContent')) continue;
        names.push(String(m.name || '').replace(/^models\//, ''));
      }
      pageToken = data.nextPageToken || '';
      if (!pageToken) break;
    }
    cache = names;
    return names;
  } catch (err) {
    console.warn(`[제미나이] 모델 목록 조회 오류 (${err.message}) → 기본 목록으로 시도`);
    return null;
  }
}

function rank(available, preference, filter, override) {
  const wanted = [override, ...preference].filter(Boolean);
  if (!available) return [...new Set(wanted)];
  const set = new Set(available);
  const picked = wanted.filter(n => set.has(n));
  const extra = available
    .filter(n => filter(n) && !picked.includes(n) && !/preview|exp/.test(n))
    .sort((a, b) => versionScore(b) - versionScore(a));
  const previews = available
    .filter(n => filter(n) && !picked.includes(n) && /preview|exp/.test(n))
    .sort((a, b) => versionScore(b) - versionScore(a));
  return [...new Set([...picked, ...extra, ...previews])];
}

/** 글(텍스트)용 모델 후보 — 앞에서부터 시도 */
export async function textModelCandidates(apiKey) {
  const available = await listAvailableModels(apiKey);
  const list = rank(available, TEXT_PREFERENCE, isTextFlash, (process.env.GEMINI_TEXT_MODEL || '').trim());
  return list.slice(0, 4);
}

/** 이미지용 모델 후보 — 앞에서부터 시도 */
export async function imageModelCandidates(apiKey) {
  const available = await listAvailableModels(apiKey);
  const list = rank(available, IMAGE_PREFERENCE, isImageModel, (process.env.GEMINI_IMAGE_MODEL || '').trim());
  return list.slice(0, 4);
}

/**
 * 텍스트 generateContent 호출. 후보 모델을 차례로 시도하고 성공한 응답(JSON)을 돌려준다.
 * 404(모델 없음)·400(모델 미지원)일 때만 다음 모델로 넘어가고, 그 외 오류는 바로 던진다.
 */
export async function generateText(apiKey, body, { timeoutMs = 30000 } = {}) {
  const models = await textModelCandidates(apiKey);
  let lastErr = null;
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      if (res.status === 404 || res.status === 400) {
        lastErr = new Error(`${model} HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new Error(`${model} HTTP ${res.status}`);
      if (!loggedText) { console.log(`[제미나이] 글 모델: ${model}`); loggedText = true; }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('사용할 수 있는 제미나이 글 모델이 없습니다');
}

/** 음성(TTS)용 모델 후보 — 이름에 tts가 들어간 모델 중 최신 순 */
export async function ttsModelCandidates(apiKey) {
  const available = await listAvailableModels(apiKey);
  const override = (process.env.GEMINI_TTS_MODEL || '').trim();
  const fallback = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'];
  if (!available) return [...new Set([override, ...fallback].filter(Boolean))];
  const tts = available.filter(n => /tts/.test(n))
    .sort((a, b) => (versionScore(b) - versionScore(a)) || (/flash/.test(b) - /flash/.test(a)));
  return [...new Set([override, ...tts].filter(Boolean))].slice(0, 4);
}
