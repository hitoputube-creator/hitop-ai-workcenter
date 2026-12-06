// No privileged database key: authorization uses the caller's verified JWT.
const ALLOWED_ORIGIN = 'https://hitoputube-creator.github.io';
const MAX_BODY_BYTES = 150000;

function headers(origin) {
  return {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin'
  };
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(date + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0,10) === date;
}

function equalSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i=0; i<b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readBody(req) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error('INVALID_REQUEST');
  let size = 0;
  const parts = [];
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error('REQUEST_TOO_LARGE');
      parts.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part,offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function validateCreate(body) {
  for (const [key,max,required] of [['title',200,true],['agent',80,true],['category',60,false],['summary',1000,false],['content',50000,true]]) {
    const value = body[key];
    if (!required && (value === undefined || value === null)) { body[key] = ''; continue; }
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) return false;
    body[key] = value.trim();
  }
  if (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(body.requestId)) return false;
  if (body.sourceUrls === undefined) body.sourceUrls = [];
  if (!Array.isArray(body.sourceUrls) || body.sourceUrls.length > 20) return false;
  return body.sourceUrls.every(value => {
    if (typeof value !== 'string' || value.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
    try { const url = new URL(value); return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password; } catch { return false; }
  });
}

Deno.serve(async (req) => {
  const responseHeaders = headers(req.headers.get('origin'));
  const reply = (data,status=200) => new Response(JSON.stringify(data),{status,headers:responseHeaders});
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers:responseHeaders});
  if (req.method !== 'POST') return reply({ok:false,error:'METHOD_NOT_ALLOWED'},405);
  if (req.headers.get('origin') && req.headers.get('origin') !== ALLOWED_ORIGIN) return reply({ok:false,error:'ORIGIN_NOT_ALLOWED'},403);
  try {
    const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization') || '')?.[1];
    if (!bearer) return reply({ok:false,error:'UNAUTHORIZED'},401);
    let body;
    try { body = await readBody(req); }
    catch (err) {
      const tooLarge = err instanceof Error && err.message === 'REQUEST_TOO_LARGE';
      return reply({ok:false,error:tooLarge ? 'REQUEST_TOO_LARGE' : 'INVALID_REQUEST'},tooLarge ? 413 : 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !['list','create'].includes(body.action) || !validDate(body.date)) return reply({ok:false,error:'INVALID_REQUEST'},400);
    let aiAgent = '';
    const configuredTokens = JSON.parse(Deno.env.get('AI_REPORT_TOKENS') || '{}');
    for (const [token,agent] of Object.entries(configuredTokens)) {
      if (token.length >= 32 && equalSecret(bearer,token) && typeof agent === 'string' && agent.trim() && agent.length <= 80) aiAgent = agent.trim();
    }
    if (aiAgent) {
      if (body.action !== 'create') return reply({ok:false,error:'WRITE_ONLY_TOKEN'},403);
      body.agent = aiAgent;
    } else {
      const url = Deno.env.get('SUPABASE_URL');
      const key = Deno.env.get('SUPABASE_ANON_KEY');
      if (!url || !key) return reply({ok:false,error:'NOT_CONFIGURED'},503);
      const authHeaders = {apikey:key,Authorization:'Bearer ' + bearer,'Content-Type':'application/json'};
      const userResponse = await fetch(url + '/auth/v1/user',{headers:authHeaders,signal:AbortSignal.timeout(10000)});
      if (!userResponse.ok || !(await userResponse.json()).id) return reply({ok:false,error:'UNAUTHORIZED'},401);
      const adminResponse = await fetch(url + '/rest/v1/rpc/is_admin',{method:'POST',headers:authHeaders,body:'{}',signal:AbortSignal.timeout(10000)});
      if (!adminResponse.ok || await adminResponse.json() !== true) return reply({ok:false,error:'FORBIDDEN'},403);
    }
    if (body.action === 'create' && !validateCreate(body)) return reply({ok:false,error:'INVALID_REPORT'},400);
    const webapp = Deno.env.get('GOOGLE_REPORTS_WEBAPP_URL');
    const secret = Deno.env.get('GOOGLE_REPORTS_BRIDGE_TOKEN');
    if (!webapp || !secret) return reply({ok:false,error:'DRIVE_NOT_CONFIGURED'},503);
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(webapp)) return reply({ok:false,error:'DRIVE_NOT_CONFIGURED'},503);
    const payload = body.action === 'list' ? {action:'list',date:body.date} : {
      action:'create',date:body.date,requestId:body.requestId,title:body.title,agent:body.agent,
      category:body.category,summary:body.summary,content:body.content,sourceUrls:body.sourceUrls
    };
    const upstream = await fetch(webapp,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,token:secret}),signal:AbortSignal.timeout(45000)});
    if (!upstream.ok) return reply({ok:false,error:'DRIVE_UNAVAILABLE'},502);
    const data = await upstream.json();
    if (!data || data.ok !== true) {
      const errors = ['INVALID_DATE','INVALID_REPORT','REQUEST_ID_CONFLICT','BUSY'];
      const error = errors.includes(data?.error) ? data.error : 'DRIVE_UNAVAILABLE';
      return reply({ok:false,error},error === 'REQUEST_ID_CONFLICT' ? 409 : error === 'BUSY' ? 503 : error === 'DRIVE_UNAVAILABLE' ? 502 : 400);
    }
    if (body.action === 'create' && (!data.report || typeof data.report.id !== 'string' || !data.report.id || data.report.date !== body.date)) return reply({ok:false,error:'DRIVE_UNAVAILABLE'},502);
    if (body.action === 'list' && !Array.isArray(data.reports)) return reply({ok:false,error:'DRIVE_UNAVAILABLE'},502);
    // Upload tokens cannot list or read back report contents, including duplicate requests.
    if (aiAgent) return reply({ok:true,id:data.report?.id,date:body.date,duplicate:!!data.duplicate});
    return reply(data);
  } catch (_) { return reply({ok:false,error:'REQUEST_FAILED'},502); }
});
