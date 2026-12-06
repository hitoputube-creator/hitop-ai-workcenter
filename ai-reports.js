/* 보고서 데이터와 원본은 Drive에만 저장합니다. 로그인은 기존 업무센터 세션을 사용합니다. */
(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const agents = ['클로드','하크','르네','큐','피클','키링','부이','인스팅크트','팔리','루아','기타 AI'];
 const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const endpoint = SUPABASE_URL + '/functions/v1/ai-reports';
 const messages={DRIVE_NOT_CONFIGURED:'Google Drive 최초 연결이 필요합니다. Google Apps Script 배포와 서버 연결 설정 후 저장할 수 있습니다.',DRIVE_UNAVAILABLE:'Google Drive에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',UNAUTHORIZED:'로그인이 만료되었습니다. 다시 로그인해 주세요.',FORBIDDEN:'관리자만 게시판을 이용할 수 있습니다.',INVALID_REPORT:'보고서 입력값 또는 링크 길이를 확인해 주세요.',INVALID_REQUEST:'보고 날짜와 입력 내용을 확인해 주세요.',REQUEST_TOO_LARGE:'보고서가 너무 큽니다. 본문이나 출처 링크를 줄여 주세요.',REQUEST_ID_CONFLICT:'이미 사용한 등록 번호입니다. 내용을 확인한 뒤 다시 등록해 주세요.',BUSY:'다른 보고서를 저장 중입니다. 잠시 후 같은 내용으로 다시 시도해 주세요.'};
 let rows = [], authorized = false, loading = false, saving = false, generation = 0, pendingId = null, pendingPayload = null;
 const safeUrl = value => {try {const u = new URL(value);return u.protocol === 'https:' ? u.href : null;} catch {return null;}};
 function node(tag,text,className) {const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
 function status(text,error=false) {$('status').textContent=text;$('status').classList.toggle('error',error);}
 async function call(body) {
  const {data,error}=await hitopWcAuthClient.auth.getSession();
  if(error||!data.session)throw new Error('로그인이 만료되었습니다. 다시 로그인해 주세요.');
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',apikey:SUPABASE_KEY,Authorization:'Bearer '+data.session.access_token},body:JSON.stringify(body),signal:AbortSignal.timeout(65000)});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result?.ok)throw new Error(messages[result?.error]||result?.error?.message||'요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  return result;
 }
 function render() {
  const date=$('reportDate').value, query=$('search').value.trim().toLocaleLowerCase(), agent=$('agentFilter').value;
  const list=rows.filter(r=>(!agent||r.agent===agent)&&(!query||[r.title,r.summary,r.content,r.agent].join(' ').toLocaleLowerCase().includes(query)));
  $('dateHeading').textContent=date+' 보고';$('count').textContent=list.length+'건';
  const box=$('reports');box.replaceChildren();
  if(!list.length){box.append(node('div',loading?'보고서를 불러오고 있습니다.':'해당 날짜에 표시할 보고서가 없습니다. 날짜나 검색 조건을 확인해 주세요.','empty'));return;}
  for(const r of list) {
   const article=node('article',undefined,'report'),meta=node('div',undefined,'meta');
   meta.append(node('span',r.agent,'tag'),node('span',r.category||'업무 보고','tag'));
   const time=new Date(r.createdAt);meta.append(node('span',Number.isNaN(time.getTime())?'':time.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' 등록'));
   article.append(meta,node('h3',r.title));if(r.summary)article.append(node('p',r.summary));
   const detail=node('details');detail.append(node('summary','보고 내용 보기'),node('pre',r.content));
   const links=node('ul');for(const source of r.sourceUrls||[]) {const url=safeUrl(source);if(!url)continue;const li=node('li'),a=node('a',url);a.href=url;a.target='_blank';a.rel='noopener noreferrer';li.append(a);links.append(li);}if(links.childElementCount)detail.append(links);article.append(detail);
   const original=safeUrl(r.driveUrl);if(original){const a=node('a','Drive 원본 열기 ↗','original');a.href=original;a.target='_blank';a.rel='noopener noreferrer';article.append(a);}box.append(article);
  }
 }
 async function load() {
  if(!authorized)return;const date=$('reportDate').value;if(!date)return;
  const current=++generation;loading=true;rows=[];$('folderLink').hidden=true;render();status('Google Drive에서 '+date+' 보고서를 불러오고 있습니다.');
  try {const result=await call({action:'list',date});if(current!==generation)return;rows=Array.isArray(result.reports)?result.reports:[];
   const folder=safeUrl(result.folderUrl);if(folder){$('folderLink').href=folder;$('folderLink').hidden=false;}
   for(const r of rows){if(r.agent&&!Array.from($('agentFilter').options).some(o=>o.value===r.agent))$('agentFilter').append(new Option(r.agent,r.agent));}
   status(result.truncated?'보고서가 많아 일부만 표시됩니다. 전체 자료는 날짜 폴더에서 확인해 주세요.':date+' · Google Drive 조회 완료');
  } catch(error) {if(current!==generation)return;status(error.message,true);}
  finally {if(current===generation){loading=false;render();}}
 }
 for(const agent of agents){$('agentInput').append(new Option(agent,agent));$('agentFilter').append(new Option(agent,agent));}
 $('reportDate').value=today();$('reportDate').addEventListener('change',load);
 $('today').addEventListener('click',()=>{$('reportDate').value=today();load();});$('refresh').addEventListener('click',load);
 $('search').addEventListener('input',render);$('agentFilter').addEventListener('change',render);
 $('newReport').addEventListener('click',()=>{if(!authorized)return;if(!$('reportForm').elements.date.value)$('reportForm').elements.date.value=$('reportDate').value;$('editor').showModal();});
 function close(){if(!saving)$('editor').close();} $('closeEditor').addEventListener('click',close);$('cancelEditor').addEventListener('click',close);
 $('editor').addEventListener('cancel',event=>{if(saving)event.preventDefault();});
 $('reportForm').addEventListener('submit',async event=>{
  event.preventDefault();if(saving||!authorized)return;const fields=new FormData(event.target);
  const sourceUrls=String(fields.get('sourceUrls')||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(sourceUrls.length>20||sourceUrls.some(u=>!safeUrl(u))){$('formStatus').textContent='출처는 https:// 주소로 최대 20개까지 입력해 주세요.';return;}
  const payload={action:'create',date:fields.get('date'),agent:fields.get('agent'),title:String(fields.get('title')).trim(),category:fields.get('category'),summary:String(fields.get('summary')).trim(),content:String(fields.get('content')).trim(),sourceUrls};
  if(!payload.title||!payload.content){$('formStatus').textContent='제목과 보고 내용을 입력해 주세요.';return;}
  const fingerprint=JSON.stringify(payload);if(pendingPayload!==fingerprint){pendingId=crypto.randomUUID();pendingPayload=fingerprint;}
  saving=true;$('reportForm').querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=true);$('formStatus').textContent='Google Drive에 저장 중입니다. 창을 닫지 마세요.';
  try {const result=await call({...payload,requestId:pendingId});if(!result.report?.id)throw new Error('저장 결과를 확인할 수 없습니다. 같은 내용으로 재시도해 주세요.');
   $('editor').close();event.target.reset();pendingId=null;pendingPayload=null;$('reportDate').value=payload.date;$('agentFilter').value='';$('search').value='';await load();
   if($('status').classList.contains('error'))status('보고서는 Google Drive에 저장했습니다. 목록을 다시 불러오지 못했으니 새로고침해 주세요.',true);
   else status('Google Drive 저장 완료 · '+payload.date+' 보고서');
  } catch(error){$('formStatus').textContent=error.message+' 입력 내용은 유지됩니다.';}
  finally{saving=false;$('reportForm').querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=false);}
 });
 (async()=>{try{const {data,error}=await hitopWcAuthClient.auth.getUser();if(error||!data.user)throw new Error('로그인이 필요합니다.');const admin=await hitopWcAuthClient.rpc('is_admin');if(admin.error||admin.data!==true)throw new Error('관리자만 게시판을 이용할 수 있습니다.');authorized=true;$('newReport').disabled=false;$('refresh').disabled=false;await load();}catch(error){status(error.message,true);}})();
})();
