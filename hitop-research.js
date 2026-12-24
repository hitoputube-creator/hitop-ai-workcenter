/* 상가 조사 · 공장·창고 조사 공통 동작 (2026-12-24)
 * 주소를 한 번 적고 사이트를 누르면 주소가 복사된 채 새 창으로 열린다.
 * 사이트 목록은 각 화면(shop-research.html, factory-research.html)의 HITOP_RESEARCH 에 있다. */
(function(){
  var C=window.HITOP_RESEARCH||{},STEPS=C.steps||[],GROUPS=C.groups||[];
  var KEY=C.key,$=function(i){return document.getElementById(i)},inp=$('addr'),timer;
  function load(){try{return JSON.parse(localStorage.getItem(KEY))||{}}catch(e){return{}}}
  function save(d){try{localStorage.setItem(KEY,JSON.stringify(d))}catch(e){}}
  function el(n,c,t){var e=document.createElement(n);if(c)e.className=c;if(t!=null)e.textContent=t;return e}
  function say(t){var s=$('say');s.textContent=t;s.classList.add('on');clearTimeout(timer);timer=setTimeout(function(){s.classList.remove('on')},2600)}
  function copy(t){
    var old=function(){var a=el('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.append(a);a.select();var ok=false;try{ok=document.execCommand('copy')}catch(e){}a.remove();return ok?Promise.resolve():Promise.reject()};
    return navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(t).catch(old):old();
  }
  function remember(a){var d=load();d.recent=[a].concat((d.recent||[]).filter(function(x){return x!==a})).slice(0,5);save(d);drawRec()}
  function drawRec(){
    var r=$('rec'),l=load().recent||[];r.replaceChildren();if(!l.length)return;r.append('최근 주소');
    l.forEach(function(a){var b=el('button','',a);b.type='button';b.onclick=function(){inp.value=a;send();links()};r.append(b)});
    var x=el('button','del','기록 지우기');x.type='button';x.onclick=function(){var d=load();d.recent=[];save(d);drawRec();say('최근 주소를 지웠습니다.')};r.append(x);
  }
  function send(){
    var a=inp.value.trim();if(!a){say('주소를 먼저 적어 주세요.');inp.focus();return}
    remember(a);if(window.hitopLookup)window.hitopLookup(a);
    copy(a).then(function(){say('주소도 복사했습니다: '+a)},function(){});
  }
  function url(u){var a=inp.value.trim();return u.indexOf('{q}')<0?u:a?u.replace('{q}',encodeURIComponent(a)):u.replace(/(\/p)?\/(link\/)?search\/\{q\}$/,'/')}
  function link(x,step){
    var a=el('a');a.target='_blank';a.rel='noopener noreferrer';a.dataset.u=x[1];a.href=url(x[1]);
    a.addEventListener('click',function(){
      var v=inp.value.trim();a.href=url(x[1]);
      if(v){copy(v).then(function(){remember(v);if(x[4]!=='doc')say(x[1].indexOf('{q}')<0?x[0]+'에서 붙여넣기 하세요.':x[0]+'에서 주소를 찾습니다.')},function(){say('주소를 복사하지 못했습니다.')})}
      if(step!=null&&v){var d=load();if(d.addr!==v){d.addr=v;d.done=[]}if(d.done.indexOf(step)<0)d.done.push(step);save(d);marks()}
    });
    return a;
  }
  function links(){document.querySelectorAll('a[data-u]').forEach(function(a){a.href=url(a.dataset.u)});marks()}
  function marks(){var d=load(),on=d.addr&&d.addr===inp.value.trim()?d.done||[]:[];[].forEach.call($('steps').children,function(li,i){li.classList.toggle('done',on.indexOf(i)>=0)});$('again').hidden=!on.length}
  $('steps').style.setProperty('--n',STEPS.length);
  STEPS.forEach(function(x,i){var li=el('li'),a=link(x,i);a.append(el('b','',x[0]),el('span','',x[2]));li.append(a);$('steps').append(li)});
  // PC에서는 세 칸에 나눠 위아래로 쌓고, 좁은 화면에서는 GROUPS 순서대로 보인다.
  var cols=[0,1,2].map(function(){var c=el('div','col');$('groups').append(c);return c});
  GROUPS.forEach(function(g,gi){var s=el('section'),u=el('ul');s.append(el('h2','',g[0]),u);g[1].forEach(function(x){var li=el('li'),a=link(x),n;n=el('span','n');n.append(el('b','',x[0]));if(x[3]==='pub')n.append(el('span','t','손님 자료 가능'));a.append(n,el('small','',x[2]));li.append(a);u.append(li)});s.style.order=gi;cols[gi%3].append(s)});
  $('form').addEventListener('submit',function(e){e.preventDefault();send();links()});
  inp.addEventListener('input',links);
  $('again').onclick=function(){var d=load();d.done=[];save(d);marks()};
  drawRec();links();
})();
