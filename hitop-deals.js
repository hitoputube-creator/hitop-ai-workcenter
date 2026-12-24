/* 상가 조사 · 공장·창고 조사: 건물 정보(건축물대장)와 파주 실거래 (2026-12-24)
 * - 건물 정보: 매물관리와 같은 서버 기능(lookup-building-register)
 * - 실거래: 국토교통부 매매 실거래가(lookup-real-deals). 임대는 공개되지 않는다.
 * - 평당가는 가운데 값(중간값). 지분 거래와 해제된 계약은 뺀다. */
(function(){
  'use strict';
  var C=window.HITOP_RESEARCH||{},KIND=C.deals,$=function(i){return document.getElementById(i)};
  if(!KIND)return;
  var PY=3.305785,DAY=864e5,CACHE='hitop_deals_v1_'+KIND;
  var TYPES=KIND==='shop'?[['unit','구분상가'],['office','사무실'],['whole','통건물'],['stay','숙박시설']]:[['whole','공장·창고 (토지 포함)'],['unit','구분 소유 (지식산업센터 등)']];
  var st={type:TYPES[0][0],area:'',lot:'',span:12,broker:false,n:15,allAreas:false},rows=[],months=[],loadedSpan=0,busy=false;
  var esc=function(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
  var num=function(v){var n=Number(String(v==null?'':v).replace(/,/g,''));return isFinite(n)?n:0};
  var fm=function(n,d){return n.toLocaleString('ko-KR',{maximumFractionDigits:d||0})};
  function won(m){var e=Math.floor(m/10000),r=m%10000;return(e?fm(e)+'억':'')+(r?(e?' ':'')+fm(r)+'만':'')+(e||r?'원':'0원')}
  function area(a){return a?fm(a,1)+'㎡ ('+fm(a/PY,1)+'평)':''}
  function median(a){if(!a.length)return 0;a=a.slice().sort(function(x,y){return x-y});var h=a.length>>1;return a.length%2?a[h]:(a[h-1]+a[h])/2}

  async function invoke(name,body){
    var r=await hitopWcAuthClient.functions.invoke(name,{body:body});
    if(!r.error)return r.data;
    var m='';try{m=(await r.error.context.json()).error}catch(e){}
    throw new Error(m||'연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
  }

  /* ---------- 건물 정보 ---------- */
  var seq=0;
  async function building(addr){
    var box=$('bldg'),me=++seq;box.hidden=false;box.innerHTML='<div id="binfo"><p class="bmsg">건축물대장을 찾는 중입니다. 정부 서버가 붐비면 20초쯤 걸립니다…</p></div><div id="same"></div>';nearby(addr,me);
    var d,err='';
    // 정부 서버가 잠깐 막히면(429·5xx) 조금 쉬었다 한 번 더 묻는다
    var ask=async function(b){try{return await invoke('lookup-building-register',b)}catch(e){if(!/\((429|5\d\d)\)/.test(e.message))throw e;await new Promise(function(z){setTimeout(z,1300)});return invoke('lookup-building-register',b)}};
    try{d=await ask({address:addr})}
    catch(e){
      err=e.message;
      // 한 번지에 건물이 여러 동이면 전체(총괄표제부)로 한 번 더 찾는다
      if(/여러 건물/.test(err)){try{d=await ask({address:addr,scope:'complex'});err=''}catch(e2){err=e2.message}}
      if(/여러 건물|표제부/.test(err))err='이 번지로는 건축물대장을 하나로 찾지 못했습니다. 건물이 여러 동이거나 대장이 옆 번지로 되어 있을 수 있으니 세움터에서 확인해 주세요.';
      else if(/법정동코드를/.test(err))err='이 동네는 건물 자동 조회가 되지 않았습니다. 동네 이름을 확인하거나 세움터에서 찾아 주세요.';
      else if(/\((429|5\d\d)\)/.test(err))err='정부 서버가 지금 붐빕니다. 잠시 뒤 다시 눌러 주세요.';
    }
    if(me!==seq)return;
    var lot='';
    if(!err){
      var y=String(d.use_apr_day||''),yr=/^\d{8}/.test(y)?y.slice(0,4)+'.'+y.slice(4,6)+'.'+y.slice(6,8)+' ('+(new Date().getFullYear()-y.slice(0,4))+'년 지남)':'';
      var it=[['주용도',d.main_purpose],['층수',d.floor_info],['연면적',area(num(d.total_area_m2))],['대지면적',area(num(d.land_area_m2))],['사용승인',yr],['구조',d.structure],['주차',d.parking_count!=null?fm(num(d.parking_count))+'대':'']].filter(function(x){return x[1]});
      lot='<div class="bh"><b>'+esc(String(d.building_name||'').trim()||'건물 이름 없음')+'</b>'+(d.building_scope?'<span class="t">'+esc(d.building_scope)+'</span>':'')+'<small>건축물대장 참고용. 위반 여부와 계약용 확인은 세움터 발급본으로 하세요.</small></div><dl>'+it.map(function(x){return'<div><dt>'+x[0]+'</dt><dd>'+esc(x[1])+'</dd></div>'}).join('')+'</dl>';
    }else lot='<p class="bmsg">'+esc(err)+'</p>';
    $('binfo').innerHTML=lot;
  }
  // 적은 주소에서 동네와 번지를 읽어 최근 1년 실거래 건수를 보여준다 (건축물대장과 따로 진행)
  async function nearby(addr,me){
    try{await load(12)}catch(e){return}
    if(me!==seq)return;
    var q=null,p=addr.match(/([가-힣]+[동리가])\s*(\d+(?:-\d+)?)/);if(p)q={dong:p[1],bun:p[2].split('-')[0],ji:p[2].split('-')[1]||0};
    var a=(q&&areaOf(q.dong,addr))||areaFrom(addr);if(!a)return;
    var j=q?String(Number(q.bun))+(Number(q.ji)?'-'+Number(q.ji):''):'',mine=j?rows.filter(function(r){return r.lot===j&&r.umd.split(' ').pop()===q.dong&&!r.off}):[],near=rows.filter(function(r){return r.g===a&&!r.off});
    if(!near.length)return;
    // 종류(구분상가·사무실…)별로 건수를 나눠, 누르면 그 건수가 그대로 보이게 한다
    var links=function(l,lotNo,name){return TYPES.map(function(t){var n=l.filter(function(r){return r.type===t[0]}).length;return n?'<button type="button" class="lk" data-lot="'+esc(lotNo)+'" data-area="'+esc(a)+'" data-type="'+t[0]+'">'+esc(name+' '+t[1].replace(/ \(.*/,'')+' '+n)+'건</button>':''}).join('')};
    $('same').innerHTML='<p class="same">최근 1년 매매 실거래 '+(mine.length?links(mine,j,'이 번지'):links(near,'',a))+'</p>';
  }
  function areaOf(dong,addr){var r=rows.find(function(x){return x.umd.split(' ').pop()===dong&&(x.umd.indexOf(' ')<0||addr.indexOf(x.g)>=0)});return r?r.g:''}
  function areaFrom(addr){var g='';rows.forEach(function(r){if(!g&&addr.indexOf(r.g)>=0)g=r.g});return g}

  /* ---------- 실거래 불러오기 ---------- */
  function ymList(n){var k=new Date(Date.now()+9*36e5),o=[];for(var i=0;i<n;i++){var d=new Date(Date.UTC(k.getUTCFullYear(),k.getUTCMonth()-i,1));o.push(d.toISOString().slice(0,7).replace('-',''))}return o}
  var pending=null;
  function load(n){
    if(loadedSpan>=n)return Promise.resolve();
    if(pending)return pending.then(function(){return load(n)});
    pending=fetchAll(n);var clear=function(){pending=null};pending.then(clear,clear);return pending;
  }
  async function fetchAll(n){
    var c={};try{c=JSON.parse(localStorage.getItem(CACHE))||{}}catch(e){}
    var want=ymList(n),now=Date.now();
    // 최근 넉 달은 신고·해제가 계속 들어와 반나절마다, 그 전 달은 일주일마다 새로 받는다
    var need=want.filter(function(m,i){return!c[m]||now-c[m].t>(i<4?DAY/2:7*DAY)}),failed=[];
    for(var i=0;i<need.length;i+=12){
      try{var r=await invoke('lookup-real-deals',{kind:KIND,months:need.slice(i,i+12)});Object.keys(r.months).forEach(function(m){c[m]={t:now,d:r.months[m]}});failed=failed.concat(r.failed||[])}
      catch(e){if(!want.some(function(m){return c[m]}))throw e;failed=failed.concat(need.slice(i,i+12))}
    }
    try{localStorage.setItem(CACHE,JSON.stringify(c))}catch(e){}
    months=want;missing=failed.filter(function(m){return!c[m]});
    rows=[];want.forEach(function(m){((c[m]||{}).d||[]).forEach(function(x){rows.push(norm(x,m))})});
    rows.sort(function(a,b){return b.date.localeCompare(a.date)});
    loadedSpan=missing.length?0:n;
  }
  var missing=[];
  function norm(x,m){
    var unit=x.buildingType==='집합',ar=num(x.buildingAr),land=num(x.plottageAr),amt=num(x.dealAmount),use=x.buildingUse||'';
    var type=!unit?'whole':KIND==='shop'&&use==='업무'?'office':KIND==='shop'&&use==='숙박'?'stay':'unit';
    var base=unit?ar:land,p=String(x.umdNm||'').trim();
    return{m:m,umd:p,g:p.split(' ')[0]||'기타',lot:String(x.jibun||''),use:use,zone:x.landUse||'',type:type,ar:ar,land:land,amt:amt,fl:x.floor?Number(x.floor):null,by:x.buildYear||'',
      share:/지분/.test(x.shareDealingType||''),off:x.cdealType==='O'||!!x.cdealDay,direct:x.dealingGbn==='직거래',pp:base&&amt?amt/(base/PY):0,
      date:x.dealYear+'-'+('0'+x.dealMonth).slice(-2)+'-'+('0'+x.dealDay).slice(-2)};
  }

  /* ---------- 실거래 화면 ---------- */
  function pool(){return rows.filter(function(r){return r.type===st.type&&!r.off&&(!st.broker||!r.direct)})}
  function pp(list,f){var a=list.filter(function(r){return r.pp&&!r.share&&(!f||f(r))}).map(function(r){return r.pp});return a.length?'<b>'+fm(Math.round(median(a)))+'만</b>'+(a.length<3?'<i>'+a.length+'건뿐</i>':''):'<span class="no">-</span>'}
  function draw(){
    var all=pool(),byFloor=st.type==='unit'&&KIND==='shop',whole=st.type==='whole',unitName=whole?'토지 평당가':'전용 평당가';
    $('dTypes').innerHTML=TYPES.map(function(t){return'<button type="button" data-type="'+t[0]+'" class="'+(st.type===t[0]?'on':'')+'" aria-pressed="'+(st.type===t[0])+'">'+t[1]+'<small>'+rows.filter(function(r){return r.type===t[0]&&!r.off}).length+'</small></button>'}).join('');
    var g={};all.forEach(function(r){(g[r.g]=g[r.g]||[]).push(r)});
    var names=Object.keys(g).sort(function(a,b){return g[b].length-g[a].length||a.localeCompare(b)});
    $('dArea').innerHTML='<option value="">파주 전체</option>'+names.concat(st.area&&!g[st.area]?[st.area]:[]).map(function(a){return'<option value="'+esc(a)+'">'+esc(a)+' ('+(g[a]||[]).length+')</option>'}).join('');$('dArea').value=st.area;
    var list=all.filter(function(r){return(!st.area||r.g===st.area)&&(!st.lot||r.lot===st.lot)});
    // 동네별
    var show=st.allAreas?names:names.slice(0,8);
    $('dAreas').innerHTML='<table><thead><tr><th>동네</th><th>거래</th>'+(byFloor?'<th>1층</th><th>2층 이상</th>':'<th>'+unitName+'</th>')+'</tr></thead><tbody>'+show.map(function(a){var l=g[a];return'<tr class="'+(st.area===a?'on':'')+'"><td><button type="button" class="lk" data-pick="'+esc(a)+'">'+esc(a)+'</button></td><td>'+l.length+'건</td>'+(byFloor?'<td>'+pp(l,function(r){return r.fl===1})+'</td><td>'+pp(l,function(r){return r.fl>1})+'</td>':'<td>'+pp(l)+'</td>')+'</tr>'}).join('')+'</tbody></table>'+(names.length>8?'<button type="button" class="lk more" id="dAll">'+(st.allAreas?'접기':'나머지 '+(names.length-8)+'곳 더 보기')+'</button>':'');
    // 월별
    var ms=months.slice(0,st.span).reverse(),cnt=ms.map(function(m){return list.filter(function(r){return r.m===m}).length}),mx=Math.max.apply(null,cnt.concat(1));
    $('dBars').style.setProperty('--n',ms.length);
    $('dBars').innerHTML=ms.map(function(m,i){var late=i>=ms.length-2;return'<div class="'+(late?'late':'')+'" title="'+m.slice(0,4)+'년 '+Number(m.slice(4))+'월 '+cnt[i]+'건"><span>'+(cnt[i]||'')+'</span><i style="height:'+Math.round(cnt[i]/mx*84)+'px"></i><small>'+(i===0||m.slice(4)==='01'?"'"+m.slice(2,4)+'.':'')+Number(m.slice(4))+'</small></div>'}).join('');
    $('dBarT').textContent=(st.lot&&st.area?st.area+' '+st.lot:st.area||'파주 전체')+' 월별 거래';
    // 목록
    $('dCount').innerHTML='<b>'+(st.lot?esc(st.area+' '+st.lot):esc(st.area||'파주 전체'))+'</b> '+list.length+'건'+(list.length?' · '+unitName+' '+pp(list).replace(/<i>.*<\/i>/,''):'')+(st.lot||st.area?' <button type="button" class="lk" id="dClear">전체 보기</button>':'');
    $('dList').innerHTML=list.slice(0,st.n).map(function(r){
      var sub=[r.use,r.zone,r.fl!=null?(r.fl<0?'지하 '+-r.fl:r.fl)+'층':'',r.by?r.by+'년 준공':'',r.direct?'직거래':''].filter(Boolean).join(' · ');
      return'<li><span class="d">'+r.date.slice(2).replace(/-/g,'.')+'</span><span class="w"><b>'+esc(r.umd+' '+r.lot)+(r.share?'<em>지분 거래</em>':'')+'</b><small>'+esc(sub)+'</small></span><span class="a">'+(whole?(r.land?'토지 '+area(r.land):'')+'<br>건물 '+area(r.ar):'전용 '+area(r.ar))+'</span><span class="p"><b>'+won(r.amt)+'</b><small>'+(r.pp&&!r.share?'평당 '+fm(Math.round(r.pp))+'만원':'')+'</small></span></li>';
    }).join('')||'<li class="none">이 조건의 거래가 없습니다. 기간을 늘리거나 동네를 바꿔 보세요.</li>';
    $('dMore').hidden=list.length<=st.n;$('dMore').textContent='더 보기 ('+(list.length-st.n)+'건 남음)';
    var off=rows.filter(function(r){return r.type===st.type&&r.off}).length;
    $('dNote').textContent=(whole?'평당가는 건물값까지 포함한 총액을 토지 면적으로 나눈 값입니다. 건물 상태에 따라 차이가 큽니다. ':'평당가는 전용면적 기준입니다. 분양면적으로 계산한 평당가보다 높게 나옵니다. ')+'여러 거래의 가운데 값이고, 지분 거래와 해제된 계약'+(off?' '+off+'건':'')+'은 뺐습니다. 신고 기한이 계약 후 30일이라 옅은 색 최근 두 달은 더 늘어납니다. 한 건물이 한꺼번에 팔리면 숫자가 치우칠 수 있습니다.'+(whole?' 통건물은 지번이 일부만 공개됩니다.':'')+(missing.length?' 일부 달('+missing.map(function(m){return Number(m.slice(4))+'월'}).join(', ')+')은 받지 못했습니다.':'');
  }
  async function open(){
    if(busy)return;busy=true;$('dLoad').hidden=false;$('dLoad').textContent='국토교통부 실거래가를 불러오는 중입니다…';
    try{await load(st.span);$('dLoad').hidden=true;$('dBody').hidden=false;draw()}
    catch(e){$('dBody').hidden=true;$('dLoad').innerHTML=esc(e.message)+' <button type="button" class="lk" id="dRetry">다시 불러오기</button>'}
    busy=false;
  }
  function tab(name){
    document.querySelectorAll('#tabs button').forEach(function(b){var on=b.dataset.tab===name;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
    $('vSites').hidden=name!=='sites';$('vDeals').hidden=name!=='deals';
    try{history.replaceState(null,'',name==='deals'?'#deals':location.pathname+location.search)}catch(e){}
    if(name==='deals')open();
  }

  $('vDeals').innerHTML='<div class="dbar"><div class="seg" id="dTypes" role="group" aria-label="건물 종류"></div><div class="dsel"><select id="dArea" aria-label="동네"></select><select id="dSpan" aria-label="기간"><option value="12">최근 1년</option><option value="24">최근 2년</option><option value="36">최근 3년</option></select><label><input type="checkbox" id="dBroker">중개거래만</label></div></div>'+
    '<p class="dload" id="dLoad" role="status"></p><div id="dBody" hidden><div class="dtop"><section class="card" aria-label="동네별 평당가"><h2>동네별 가운데 값</h2><div id="dAreas"></div></section><section class="card" aria-label="월별 거래 건수"><h2 id="dBarT"></h2><div class="bars" id="dBars"></div></section></div><p class="dcount" id="dCount"></p><ul class="dlist" id="dList"></ul><button type="button" class="dmore" id="dMore" hidden></button><p class="dnote" id="dNote"></p><p class="dnote">출처: 국토교통부 실거래가 공개시스템. 매매만 공개되고 월세와 권리금은 없습니다. 손님 자료에 쓸 때 출처와 조회한 날을 적어 주세요.</p></div>';
  $('tabs').addEventListener('click',function(e){var b=e.target.closest('[data-tab]');if(b)tab(b.dataset.tab)});
  $('bldg').addEventListener('click',function(e){var b=e.target.closest('[data-area]');if(!b)return;st.type=b.dataset.type;st.area=b.dataset.area;st.lot=b.dataset.lot;st.broker=false;$('dBroker').checked=false;st.n=15;tab('deals')});
  $('vDeals').addEventListener('click',function(e){
    var b=e.target.closest('button');if(!b)return;
    if(b.dataset.type){st.type=b.dataset.type;st.lot='';st.allAreas=false}
    else if(b.dataset.pick){st.area=st.area===b.dataset.pick?'':b.dataset.pick;st.lot=''}
    else if(b.id==='dAll')st.allAreas=!st.allAreas;
    else if(b.id==='dClear'){st.area='';st.lot=''}
    else if(b.id==='dMore'){st.n+=30;draw();return}
    else if(b.id==='dRetry'){open();return}
    st.n=15;draw();
  });
  $('vDeals').addEventListener('change',function(e){
    if(e.target.id==='dArea'){st.area=e.target.value;st.lot=''}
    if(e.target.id==='dBroker')st.broker=e.target.checked;
    st.n=15;
    if(e.target.id==='dSpan'){st.span=Number(e.target.value);loadedSpan=0;open();return}
    draw();
  });
  window.hitopLookup=building;
  if(location.hash==='#deals')tab('deals');
})();
