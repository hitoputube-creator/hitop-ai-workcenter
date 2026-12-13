/* 하이탑 의견정리 보드 · 마크다운 보기 (opinion-md.js)  2026-12-13
 * - 의견·결론 칸의 마크다운을 서식 있는 화면으로 바꿉니다. 원문(시트에 저장된 글)은 건드리지 않습니다.
 * - 지원: 제목(#), 목록(-, 1.), 할 일 목록(- [ ]), 굵게/기울임/취소선, 인용(>), 코드블록(```), 인라인 코드,
 *         구분선, 표, [이름](URL) 링크, 그냥 적은 URL, 이미지, 유튜브 미리보기, 링크 카드.
 * - 안전: 모든 글자를 먼저 이스케이프한 뒤 허용된 태그만 만듭니다. 그 결과를 한 번 더
 *         허용 목록(sanitize)으로 걸러 스크립트·이벤트 속성·위험한 주소를 지웁니다. 링크는 http/https만.
 */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) {
    u = String(u || '').trim();
    if (!/^https?:\/\/[^\s"'<>\\]+$/i.test(u)) return '';
    return u;
  }
  function host(u) { var m = String(u).match(/^https?:\/\/([^\/?#]+)/i); return m ? m[1].replace(/^www\./i, '') : u; }

  var IMG_RE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)(?:[?#].*)?$/i;
  function youtubeInfo(u) {
    var m = String(u).match(/^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i);
    if (!m) return null;
    var t = String(u).match(/[?&#](?:t|start)=(\d+)(?:s)?(?:&|$)/);
    return { id: m[1], shorts: /\/shorts\//i.test(u), start: t ? Number(t[1]) : 0 };
  }

  // 서버가 '[이름]'으로 시작하는 줄 앞에 공백 하나를 붙여 저장하므로(의견 구분용) 보기·고치기에서는 되돌립니다.
  function unguard(text) { return String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/^ \[/gm, '['); }

  /* ---------- 인라인 ---------- */
  var A_ATTR = ' target="_blank" rel="noopener noreferrer nofollow"';
  function linkTag(url, labelHtml) { return '<a href="' + esc(url) + '"' + A_ATTR + '>' + labelHtml + '</a>'; }
  function imgTag(url, alt) {
    return '<a class="md-imglink" href="' + esc(url) + '"' + A_ATTR + '><img class="md-img" src="' + esc(url) + '" alt="' + esc(alt || '') + '" loading="lazy" referrerpolicy="no-referrer"></a>';
  }
  function trimUrl(u) {
    // 문장 끝 문장부호·닫는 괄호는 주소에서 뺍니다
    var tail = '';
    while (/[.,!?;:'"’”」』>\]]$/.test(u) || (/\)$/.test(u) && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length)) {
      tail = u.slice(-1) + tail; u = u.slice(0, -1);
    }
    return [u, tail];
  }

  function inline(src, noLinks) {
    var store = [];
    function keep(html) { store.push(html); return '\u0000' + (store.length - 1) + '\u0000'; }
    var s = String(src).replace(/\u0000/g, '');
    // 인라인 코드
    s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, function (_, t, c) { return keep('<code class="md-ic">' + esc(c.replace(/^ (.*) $/, '$1')) + '</code>'); });
    if (!noLinks) {
      // 이미지 ![설명](주소)
      s = s.replace(/!\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/gi, function (m, alt, u) {
        var url = safeUrl(u); return url ? keep(imgTag(url, alt)) : m;
      });
      // 링크 [이름](주소)
      s = s.replace(/\[([^\]\n]+)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, function (m, label, u) {
        var url = safeUrl(u);
        return url ? keep(linkTag(url, inline(label, true))) : keep(esc(label));
      });
      // <https://…> 꼴
      s = s.replace(/<(https?:\/\/[^\s>]+)>/gi, function (m, u) { var url = safeUrl(u); return url ? keep(linkTag(url, esc(url))) : m; });
      // 그냥 적은 주소
      s = s.replace(/https?:\/\/[^\s<>"'`\u0000]+/gi, function (m) {
        var p = trimUrl(m); var url = safeUrl(p[0]);
        return url ? keep(linkTag(url, esc(url))) + p[1] : m;
      });
    }
    s = esc(s);
    s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>');
    s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![_\w])/g, '$1<em>$2</em>');
    s = s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return store[Number(i)]; });
    return s;
  }

  /* ---------- 줄 하나짜리 미리보기 ---------- */
  function standalone(line) {
    var t = line.trim();
    var m = t.match(/^<?(https?:\/\/\S+?)>?$/i);
    var img = t.match(/^!\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)$/i);
    if (img) { var iu = safeUrl(img[2]); return iu ? '<figure class="md-fig">' + imgTag(iu, img[1]) + (img[1] ? '<figcaption>' + esc(img[1]) + '</figcaption>' : '') + '</figure>' : null; }
    var lm = t.match(/^\[([^\]\n]+)\]\(\s*<?(https?:\/\/[^\s)>]+)>?\s*\)$/i);
    var url = m ? safeUrl(m[1]) : (lm ? safeUrl(lm[2]) : '');
    if (!url) return null;
    var label = lm ? lm[1] : '';
    var yt = youtubeInfo(url);
    if (yt) {
      var src = 'https://www.youtube-nocookie.com/embed/' + yt.id + (yt.start ? '?start=' + yt.start : '');
      return '<div class="md-yt' + (yt.shorts ? ' md-yt-short' : '') + '"><div class="md-yt-frame"><iframe src="' + esc(src) + '" title="' + esc(label || '유튜브 영상') + '" loading="lazy" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>' +
        '<a class="md-yt-link" href="' + esc(url) + '"' + A_ATTR + '>' + esc(label || '유튜브에서 열기') + '</a></div>';
    }
    if (IMG_RE.test(url.replace(/[?#].*$/, ''))) return '<figure class="md-fig">' + imgTag(url, label) + (label ? '<figcaption>' + esc(label) + '</figcaption>' : '') + '</figure>';
    return '<a class="md-card" href="' + esc(url) + '"' + A_ATTR + '><span class="md-card-h">' + esc(host(url)) + '</span><span class="md-card-t">' + esc(label || url) + '</span></a>';
  }

  /* ---------- 블록 ---------- */
  var LIST_RE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
  function isTableSep(l) { return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.indexOf('-') >= 0; }
  function cells(l) { var t = l.trim().replace(/^\|/, '').replace(/\|$/, ''); return t.split(/(?<!\\)\|/).map(function (c) { return c.trim().replace(/\\\|/g, '|'); }); }

  function renderList(items) {
    // items: [{indent, ordered, text, start}]
    var html = ''; var i = 0;
    function build(level) {
      var first = items[i]; var ordered = first.ordered;
      var out = ordered ? '<ol' + (first.start > 1 ? ' start="' + first.start + '"' : '') + '>' : '<ul>';
      while (i < items.length && items[i].indent >= level) {
        if (items[i].indent === level && items[i].ordered !== ordered) break;
        if (items[i].indent > level) { out = out.replace(/<\/li>$/, '') + build(items[i].indent) + '</li>'; continue; }
        var it = items[i]; i++;
        var task = it.text.match(/^\[( |x|X)\]\s+(.*)$/);
        var body = task ? '<label class="md-task"><input type="checkbox" disabled' + (task[1] !== ' ' ? ' checked' : '') + '><span>' + inline(task[2]) + '</span></label>' : inline(it.text);
        out += '<li' + (task ? ' class="md-tli"' : '') + '>' + body + '</li>';
      }
      return out + (ordered ? '</ol>' : '</ul>');
    }
    while (i < items.length) html += build(items[i].indent);
    return html;
  }

  function blocks(text, depth) {
    var lines = text.split('\n');
    var out = []; var para = [];
    function flush() {
      if (!para.length) return;
      out.push('<p>' + para.map(function (l) { return inline(l); }).join('<br>') + '</p>');
      para = [];
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fence = line.match(/^\s{0,3}(```+|~~~+)\s*([^`\s]*)[^`]*$/);
      if (fence) {
        flush();
        var mark = fence[1]; var lang = fence[2]; var code = [];
        i++;
        while (i < lines.length && !(lines[i].trim().indexOf(mark.charAt(0) === '`' ? '```' : '~~~') === 0 && lines[i].trim().replace(/[`~]/g, '') === '')) { code.push(lines[i]); i++; }
        out.push('<div class="md-code"><div class="md-code-h"><span>' + esc(lang || '코드') + '</span><button type="button" class="md-copy">복사</button></div><pre><code>' + esc(code.join('\n')) + '</code></pre></div>');
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      var h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (h) { flush(); var lv = h[1].length; out.push('<div class="md-h md-h' + lv + '" role="heading" aria-level="' + Math.min(6, lv + 3) + '">' + inline(h[2]) + '</div>'); continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
      if (/^\s{0,3}>/.test(line)) {
        flush(); var q = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { q.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++; }
        i--;
        out.push('<blockquote>' + (depth < 4 ? blocks(q.join('\n'), depth + 1) : esc(q.join('\n'))) + '</blockquote>');
        continue;
      }
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flush();
        var head = cells(line); i += 2; var rows = [];
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) { rows.push(cells(lines[i])); i++; }
        i--;
        out.push('<div class="md-tbl"><table><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr>' + head.map(function (_, k) { return '<td>' + inline(r[k] || '') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
        continue;
      }
      var lm = line.match(LIST_RE);
      if (lm) {
        flush(); var items = [];
        while (i < lines.length) {
          var l2 = lines[i]; var m2 = l2.match(LIST_RE);
          if (m2) { items.push({ indent: m2[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m2[2]), start: parseInt(m2[2], 10) || 1, text: m2[3] }); i++; continue; }
          if (l2.trim() && /^\s{2,}\S/.test(l2) && items.length) { items[items.length - 1].text += ' ' + l2.trim(); i++; continue; }
          break;
        }
        i--;
        // 들여쓰기 단계를 0,1,2…로 정리
        var levels = []; items.forEach(function (it) { if (levels.indexOf(it.indent) < 0) levels.push(it.indent); });
        levels.sort(function (a, b) { return a - b; });
        items.forEach(function (it) { it.indent = levels.indexOf(it.indent); });
        out.push(renderList(items));
        continue;
      }
      var sa = standalone(line);
      if (sa) { flush(); out.push(sa); continue; }
      para.push(line);
    }
    flush();
    return out.join('');
  }

  /* ---------- 허용 목록 걸러내기 (브라우저에서만) ---------- */
  var ALLOW = {
    P: [], BR: [], STRONG: [], EM: [], DEL: [], CODE: ['class'], PRE: [], BLOCKQUOTE: [], HR: [],
    UL: [], OL: ['start'], LI: ['class'], DIV: ['class', 'role', 'aria-level'], SPAN: ['class'],
    A: ['href', 'target', 'rel', 'class'], IMG: ['src', 'alt', 'loading', 'referrerpolicy', 'class'],
    FIGURE: ['class'], FIGCAPTION: [], TABLE: [], THEAD: [], TBODY: [], TR: [], TH: [], TD: [],
    BUTTON: ['type', 'class'], LABEL: ['class'], INPUT: ['type', 'disabled', 'checked'],
    IFRAME: ['src', 'title', 'loading', 'allow', 'allowfullscreen', 'referrerpolicy']
  };
  function sanitize(html) {
    if (typeof document === 'undefined' || !document.createElement) return html;
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (el) {
        if (el.nodeType === 3) return;
        if (el.nodeType !== 1) { el.remove(); return; }
        var allowed = ALLOW[el.tagName];
        if (!allowed) { el.replaceWith(document.createTextNode(el.textContent || '')); return; }
        Array.prototype.slice.call(el.attributes).forEach(function (a) {
          var name = a.name.toLowerCase();
          if (allowed.indexOf(name) < 0) { el.removeAttribute(a.name); return; }
          if (name === 'href' || name === 'src') {
            var v = a.value.trim();
            var ok = el.tagName === 'IFRAME' ? /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}(\?start=\d+)?$/.test(v) : /^https?:\/\//i.test(v);
            if (!ok) el.removeAttribute(a.name);
          }
        });
        if (el.tagName === 'INPUT' && el.getAttribute('type') !== 'checkbox') { el.remove(); return; }
        if (el.tagName === 'IFRAME' && !el.getAttribute('src')) { el.remove(); return; }
        if (el.tagName === 'A') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow'); }
        walk(el);
      });
    })(tpl.content);
    return tpl.innerHTML;
  }

  function render(text) {
    var t = unguard(text).replace(/\u0000/g, '');
    if (!t.trim()) return '';
    return sanitize(blocks(t, 0));
  }

  // 목록 한 줄 요약용: 기호를 빼고 글만
  function plain(text) {
    return unguard(text)
      .replace(/```[\s\S]*?(```|$)/g, ' [코드] ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[( |x|X)\]\s+)?/gm, '· ')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/(^|\s)[*_](\S[^*_\n]*?)[*_](?=\s|$)/g, '$1$2')
      .replace(/\s+/g, ' ').trim();
  }

  var api = { render: render, plain: plain, unguard: unguard, _blocks: function (t) { return blocks(unguard(t), 0); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HitopMD = api;
})(typeof window !== 'undefined' ? window : this);
