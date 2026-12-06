/* 공통 유틸: 토스트, 포맷, 파일 아이콘 */
const UI = (() => {
  // opts: { action: { label, onClick }, duration }
  function toast(msg, type = '', opts = {}) {
    let wrap = document.getElementById('toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    const span = document.createElement('span');
    span.className = 'toast-msg'; span.textContent = msg;
    el.appendChild(span);
    let removed = false;
    const remove = () => { if (removed) return; removed = true; el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); };
    const dur = opts.duration || (opts.action ? 6000 : 2800);
    if (opts.action) {
      const btn = document.createElement('button');
      btn.className = 'toast-action'; btn.textContent = opts.action.label;
      btn.addEventListener('click', () => { remove(); try { opts.action.onClick(); } catch (_) {} });
      el.appendChild(btn);
    }
    wrap.appendChild(el);
    setTimeout(remove, dur);
    return { remove };
  }

  // 비동기 처리 중 버튼을 로딩 상태(비활성+스피너)로. fn() 반환 Promise 대기 후 원복.
  async function busy(btn, fn) {
    if (!btn) return fn();
    const html = btn.innerHTML; const wasDisabled = btn.disabled;
    btn.disabled = true; btn.classList.add('is-busy');
    btn.innerHTML = `<span class="btn-spin"></span>${html}`;
    try { return await fn(); }
    finally { btn.classList.remove('is-busy'); btn.disabled = wasDisabled; btn.innerHTML = html; }
  }

  function bytes(n) {
    n = Number(n) || 0;
    if (n === 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(n) / Math.log(1024));
    return (n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
  }

  function date(iso) {
    const d = new Date(iso);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  }

  // 대표 확장자 카탈로그 (관리자 선택 UI · 필터 · 아이콘 공용)
  const EXT_CATALOG = [
    { group: '문서', icon: '📄', exts: ['pdf', 'doc', 'docx', 'hwp', 'hwpx', 'txt', 'md', 'rtf', 'odt', 'pages'] },
    { group: '스프레드시트', icon: '📗', exts: ['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'] },
    { group: '프레젠테이션', icon: '📙', exts: ['ppt', 'pptx', 'odp', 'key'] },
    { group: '이미지', icon: '🖼️', exts: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'svg', 'heic', 'ico', 'psd', 'ai'] },
    { group: '동영상', icon: '🎬', exts: ['mp4', 'mov', 'avi', 'mkv', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', '3gp'] },
    { group: '오디오', icon: '🎵', exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus', 'aiff', 'mid'] },
    { group: '압축', icon: '🗜️', exts: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'iso', 'alz'] },
    { group: '코드/웹', icon: '📜', exts: ['html', 'css', 'js', 'ts', 'jsx', 'tsx', 'json', 'xml', 'yml', 'yaml', 'py', 'java', 'c', 'cpp', 'cs', 'go', 'rb', 'php', 'sh', 'sql', 'kt', 'swift', 'rs', 'vue'] },
    { group: '실행/설치', icon: '⚙️', exts: ['exe', 'msi', 'apk', 'dmg', 'deb', 'app', 'bat', 'jar'] },
    { group: '폰트', icon: '🔤', exts: ['ttf', 'otf', 'woff', 'woff2', 'eot'] },
    { group: '기타', icon: '🗂️', exts: ['epub', 'torrent', 'db', 'sqlite', 'log', 'dat', 'bak', 'ini', 'cfg', 'env'] },
  ];
  const ICON_OVERRIDE = { pdf: '📕', doc: '📘', docx: '📘', hwp: '📝', hwpx: '📝', csv: '📊', md: '📄', txt: '📄' };
  const EXT_ICONS = {};
  for (const g of EXT_CATALOG) for (const e of g.exts) EXT_ICONS[e] = ICON_OVERRIDE[e] || g.icon;
  const extIcon = (ext) => EXT_ICONS[String(ext || '').toLowerCase()] || '📄';
  function fileIcon(name) { return extIcon((name.split('.').pop() || '')); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // 공지 리치텍스트 등 HTML을 허용 태그/속성만 남기고 정화 (저장형 XSS 방지)
  const SANITIZE = {
    tags: new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'P', 'BR', 'DIV', 'SPAN', 'FONT', 'UL', 'OL', 'LI', 'A', 'IMG', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'PRE', 'CODE', 'HR']),
    remove: new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'BASE', 'TEMPLATE']),
    attrs: { A: ['href', 'target', 'rel'], IMG: ['src', 'alt', 'width', 'height', 'style'], FONT: ['color', 'size', 'face', 'style'], SPAN: ['style'], DIV: ['style'], P: ['style'], LI: ['style'], H1: ['style'], H2: ['style'], H3: ['style'], H4: ['style'] },
    styleProps: new Set(['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align', 'font-family']),
  };
  function safeUrl(u, allowData) {
    u = String(u || '').trim();
    if (/^\s*(https?:|mailto:|tel:)/i.test(u)) return u;
    if (allowData && /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(u)) return u;
    return '';
  }
  function cleanStyle(v) {
    return String(v || '').split(';').map((d) => {
      const i = d.indexOf(':'); if (i < 0) return '';
      const prop = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim();
      if (!SANITIZE.styleProps.has(prop)) return '';
      if (/url\s*\(|expression|javascript:|<|>/i.test(val)) return '';
      return `${prop}:${val}`;
    }).filter(Boolean).join(';');
  }
  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const walk = (node) => {
      [...node.childNodes].forEach((el) => {
        if (el.nodeType === 3) return; // 텍스트
        if (el.nodeType !== 1) { el.remove(); return; }
        const tag = el.tagName.toUpperCase(); // SVG/MathML 등 외부요소는 소문자 → 정규화
        if (SANITIZE.remove.has(tag) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') { el.remove(); return; }
        if (!SANITIZE.tags.has(tag)) { // 허용 안 된 태그는 내용만 남기고 벗김
          const parent = el.parentNode; while (el.firstChild) parent.insertBefore(el.firstChild, el); el.remove(); walk(parent); return;
        }
        const allow = SANITIZE.attrs[tag] || [];
        [...el.attributes].forEach((a) => {
          const n = a.name.toLowerCase();
          if (n.startsWith('on') || !allow.includes(n)) { el.removeAttribute(a.name); return; }
          if (n === 'href') { const s = safeUrl(a.value, false); if (s) el.setAttribute('href', s); else el.removeAttribute('href'); }
          else if (n === 'src') { const s = safeUrl(a.value, true); if (s) el.setAttribute('src', s); else el.remove(); }
          else if (n === 'style') { const s = cleanStyle(a.value); if (s) el.setAttribute('style', s); else el.removeAttribute('style'); }
        });
        if (tag === 'A') { el.setAttribute('rel', 'noopener noreferrer nofollow'); el.setAttribute('target', '_blank'); }
        walk(el);
      });
    };
    walk(doc.body);
    return doc.body.innerHTML;
  }

  // 최근성 판단 (기본 7일 이내)
  function isRecent(iso, days = 7) {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return !!t && (Date.now() - t) < days * 86400000;
  }

  // ── 모달 히스토리 연동: 모달이 열릴 때마다 히스토리 항목을 하나 쌓아,
  //    휴대폰 '뒤로가기'가 사이트를 벗어나지 않고 맨 위 모달만 닫도록 한다.
  //    (앱 레벨 뒤로가기 가드와 충돌하지 않게, common 이 처리한 popstate 는 플래그로 알림) ──────────
  const modalStack = [];
  let suppressPop = 0;
  const flagHandled = () => { window.__bjModalHandledPop = true; setTimeout(() => { window.__bjModalHandledPop = false; }, 0); };
  window.addEventListener('popstate', () => {
    if (suppressPop > 0) { suppressPop--; flagHandled(); return; }          // 프로그램적 닫기가 유발한 pop → 무시
    if (modalStack.length) { flagHandled(); modalStack[modalStack.length - 1].doClose(true); } // 뒤로가기 → 맨 위 모달 닫기
    // 모달과 무관하면 플래그를 세우지 않아 앱 레벨 핸들러가 처리
  });


  // 선 아이콘(SVG) — 이모지는 Windows·안드로이드·아이폰마다 모양·색이 달라 같은 버튼이 다르게 보였다.
  // 작업 버튼(icon-btn)에만 쓴다. 메뉴·폴더 표시용 이모지는 북적북적의 말투라 그대로 둔다.
  const ICON_PATHS = {
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    pencil: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="M15 5l4 4"/>',
    download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
    note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    up: '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  function icon(name) { return `<svg class="ic-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ''}</svg>`; }

  // 간단 모달
  function modal(html, { onClose } = {}) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true" tabindex="-1"><button class="modal-x" type="button" aria-label="닫기">✕</button><div class="modal-scroll">${html}</div></div>`;
    const opener = document.activeElement;   // 닫을 때 포커스를 돌려줄 자리
    document.body.appendChild(backdrop);
    // 부드러운 등장 애니메이션
    requestAnimationFrame(() => backdrop.classList.add('open'));
    // 이 모달용 히스토리 항목 하나 push → 뒤로가기 시 이 모달부터 닫힘
    let pushedState = false;
    try { history.pushState({ bjModal: 1 }, ''); pushedState = true; } catch (_) {}
    const entry = { doClose };
    modalStack.push(entry);
    let closed = false;
    function doClose(fromPop) {
      if (closed) return; closed = true;
      const i = modalStack.indexOf(entry); if (i >= 0) modalStack.splice(i, 1);
      backdrop.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => backdrop.remove(), 200);
      // X·ESC·버튼으로 닫을 땐 우리가 쌓은 히스토리 항목도 되돌려 정리(뒤로가기로 닫힌 경우는 이미 pop 됨)
      if (!fromPop && pushedState) { suppressPop++; try { history.back(); } catch (_) { suppressPop--; } }
      if (typeof onClose === 'function') onClose();
      // 키보드로 연 사람이 닫은 뒤 처음부터 다시 Tab 하지 않도록 연 버튼으로 돌아간다
      if (opener && opener.isConnected && typeof opener.focus === 'function' && !modalStack.length) { try { opener.focus({ preventScroll: true }); } catch (_) {} }
    }
    function close() { doClose(false); }
    // 바깥 클릭으로는 닫히지 않음 (요구사항). X 버튼 / 취소·닫기 버튼 / ESC 로만 닫힘.
    backdrop.querySelector('.modal-x').addEventListener('click', close);
    // ESC 는 '맨 위' 모달만 닫는다(스택된 모달이 한꺼번에 닫히지 않도록)
    const box = backdrop.querySelector('.modal');
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
    const focusables = () => [...box.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    const onKey = (e) => {
      if (modalStack[modalStack.length - 1] !== entry) return;
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      // Tab 이 창 밖(뒤의 화면)으로 나가지 않게 맨 위 창 안에서만 돈다
      if (e.key === 'Tab') {
        const f = focusables(); if (!f.length) { e.preventDefault(); box.focus(); return; }
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    // 제목을 창 이름으로 + 첫 입력칸(없으면 창 자체)으로 포커스를 옮긴다
    const head = box.querySelector('.modal-scroll h1, .modal-scroll h2, .modal-scroll h3');
    if (head) { if (!head.id) head.id = 'mh-' + Math.random().toString(36).slice(2, 8); box.setAttribute('aria-labelledby', head.id); }
    setTimeout(() => {
      if (closed || box.contains(document.activeElement)) return;
      const first = box.querySelector('.modal-scroll input:not([type="hidden"]):not([disabled]), .modal-scroll select, .modal-scroll textarea');
      // 휴대폰은 입력칸에 포커스하면 자판이 확 올라와 창을 가리므로 창 자체에만 둔다
      const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
      try { (first && !touch && first.offsetParent !== null ? first : box).focus({ preventScroll: true }); } catch (_) {}
    }, 30);
    // 내용이 바뀌어 크기가 변할 때 높이를 부드럽게 애니메이션
    function animate(mutate) {
      const start = box.offsetHeight;
      mutate();
      const end = box.offsetHeight;
      if (start === end) return;
      box.style.height = start + 'px';
      box.getBoundingClientRect(); // reflow
      box.style.transition = 'height .28s cubic-bezier(.2,.9,.25,1)';
      box.style.height = end + 'px';
      const clear = () => { box.style.height = ''; box.style.transition = ''; box.removeEventListener('transitionend', clear); };
      box.addEventListener('transitionend', clear);
      setTimeout(clear, 360);
    }
    return { el: backdrop, close, animate, q: (sel) => backdrop.querySelector(sel) };
  }

  // 삭제 등 위험 동작용 확인창 (Promise<boolean>)
  function confirm({ title = '확인', message = '', confirmText = '확인', danger = false }) {
    return new Promise((resolve) => {
      const m = modal(
        `<h3>${escapeHtml(title)}</h3>
         <p style="color:var(--text-muted);line-height:1.6;white-space:pre-line">${escapeHtml(message)}</p>
         <div class="modal-actions">
           <button class="btn btn-ghost" data-c>취소</button>
           <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${escapeHtml(confirmText)}</button>
         </div>`,
        { onClose: () => resolve(false) }
      );
      m.q('[data-c]').addEventListener('click', m.close);
      m.q('[data-ok]').addEventListener('click', () => { resolve(true); m.close(); });
    });
  }

  // 한 줄 입력을 받는 확인창. 취소하면 null, 확인하면 입력값(빈 문자열일 수 있음).
  function prompt({ title = '입력', message = '', label = '', value = '', placeholder = '', confirmText = '확인' }) {
    return new Promise((resolve) => {
      const m = modal(
        `<h3>${escapeHtml(title)}</h3>
         ${message ? `<p style="color:var(--text-muted);line-height:1.6;white-space:pre-line;font-size:13px">${escapeHtml(message)}</p>` : ''}
         <div class="field">${label ? `<label>${escapeHtml(label)}</label>` : ''}
           <input class="input" data-in value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}"></div>
         <div class="modal-actions">
           <button class="btn btn-ghost" data-c>취소</button>
           <button class="btn btn-primary" data-ok>${escapeHtml(confirmText)}</button>
         </div>`,
        { onClose: () => resolve(null) }
      );
      const input = m.q('[data-in]');
      const done = () => { const v = input.value; resolve(v); m.close(); };
      m.q('[data-c]').addEventListener('click', m.close);
      m.q('[data-ok]').addEventListener('click', done);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
      setTimeout(() => input.focus(), 30);
    });
  }

  // ── 폴더 계층 트리맵(SpaceSniffer식) ──────────────────────────
  // container: 렌더 대상 요소, folders: [{folder, used, files}], opts: {height, rootLabel}
  // 폴더를 한 단계씩 드릴다운(📁 하위 있음 / 📂 없음 / 📄 이 폴더 파일) + 브레드크럼.
  function folderTreemap(container, folders, opts = {}) {
    const H = opts.height || 460;
    const rootLabel = opts.rootLabel || '홈(최상위)';
    let path = '/';
    container.classList.add('tm-wrap');
    container.innerHTML = `<div class="tm-bar"><div class="tm-crumb"></div><div class="muted" style="font-size:12px">타일 크기 = 사용량 · 폴더를 클릭하면 하위로</div></div><div class="treemap"></div><div class="tm-tip" style="display:none"></div>`;
    const box = container.querySelector('.treemap');
    const crumbEl = container.querySelector('.tm-crumb');
    const tip = container.querySelector('.tm-tip');

    function buildTree() {
      const nodes = new Map();
      const parentOf = (p) => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const ensure = (p) => {
        if (nodes.has(p)) return nodes.get(p);
        const name = p === '/' ? rootLabel : p.slice(p.lastIndexOf('/') + 1);
        const node = { path: p, name, selfBytes: 0, selfFiles: 0, children: [] };
        nodes.set(p, node);
        if (p !== '/') ensure(parentOf(p)).children.push(node);
        return node;
      };
      ensure('/');
      for (const r of (folders || [])) { const n = ensure(r.folder || '/'); n.selfBytes += Number(r.used) || 0; n.selfFiles += Number(r.files) || 0; }
      const total = (n) => { let b = n.selfBytes, f = n.selfFiles; for (const c of n.children) { const [cb, cf] = total(c); b += cb; f += cf; } n.totalBytes = b; n.totalFiles = f; return [b, f]; };
      total(nodes.get('/'));
      return nodes;
    }
    function squarify(items, W, Ht) {
      const totalV = items.reduce((s, i) => s + i.value, 0) || 1;
      const scale = (W * Ht) / totalV;
      const data = items.map((i) => ({ ...i, area: Math.max(i.value * scale, 0) })).sort((a, b) => b.area - a.area);
      const out = []; let rect = { x: 0, y: 0, w: W, h: Ht }; let row = [];
      const worst = (r, len) => { const sum = r.reduce((s, x) => s + x.area, 0); const mx = Math.max(...r.map((x) => x.area)); const mn = Math.min(...r.map((x) => x.area)); const l2 = len * len, s2 = sum * sum; return Math.max((l2 * mx) / s2, s2 / (l2 * mn)); };
      const lay = (r, rc, horiz) => { const sum = r.reduce((s, x) => s + x.area, 0); let off = 0; if (horiz) { const rh = sum / rc.w; for (const x of r) { const rw = x.area / rh; out.push({ ...x, x: rc.x + off, y: rc.y, w: rw, h: rh }); off += rw; } return { x: rc.x, y: rc.y + rh, w: rc.w, h: rc.h - rh }; } const rw = sum / rc.h; for (const x of r) { const rh = x.area / rw; out.push({ ...x, x: rc.x, y: rc.y + off, w: rw, h: rh }); off += rh; } return { x: rc.x + rw, y: rc.y, w: rc.w - rw, h: rc.h }; };
      const rem = data.slice();
      while (rem.length) { const horiz = rect.w >= rect.h; const len = horiz ? rect.w : rect.h; if (!row.length) { row.push(rem.shift()); continue; } if (worst(row, len) >= worst([...row, rem[0]], len)) row.push(rem.shift()); else { rect = lay(row, rect, horiz); row = []; } }
      if (row.length) lay(row, rect, rect.w >= rect.h);
      return out;
    }
    const ocean = (t) => { t = Math.max(0.08, Math.min(1, t)); return `hsl(195,75%,${64 - t * 34}%)`; };

    function draw() {
      const tree = buildTree();
      const node = tree.get(path) || tree.get('/');
      const tiles = node.children.filter((c) => c.totalBytes > 0).map((c) => ({ value: c.totalBytes, node: c }));
      if (node.selfBytes > 0) tiles.push({ value: node.selfBytes, files: true, filesCount: node.selfFiles });
      // 브레드크럼
      const segs = path.split('/').filter(Boolean);
      let html = (segs.length ? `<a href="#" class="tm-link" data-path="/">${escapeHtml(rootLabel)}</a>` : `<b>${escapeHtml(rootLabel)}</b>`);
      let accP = '';
      segs.forEach((seg, i) => { accP += '/' + seg; const last = i === segs.length - 1; html += ' <span class="muted">/</span> ' + (last ? `<b>${escapeHtml(seg)}</b>` : `<a href="#" class="tm-link" data-path="${escapeHtml(accP)}">${escapeHtml(seg)}</a>`); });
      crumbEl.innerHTML = html;
      crumbEl.querySelectorAll('[data-path]').forEach((a) => a.onclick = (e) => { e.preventDefault(); path = a.dataset.path; draw(); });

      const W = box.clientWidth || 760;
      box.style.height = H + 'px';
      if (!tiles.length) { box.innerHTML = '<div class="empty" style="height:100%">이 폴더에는 파일이 없습니다.</div>'; return; }
      const rects = squarify(tiles, W, H);
      const maxV = Math.max(...tiles.map((t) => t.value));
      box.innerHTML = rects.map((r) => {
        let name, sub, color, drill = false, pathAttr = '';
        if (r.files) { color = '#8592a0'; name = '📄 이 폴더 파일'; sub = `${bytes(r.value)} · ${r.filesCount}개`; }
        else { const n = r.node; const kids = n.children.length; color = ocean(r.value / maxV); name = (kids ? '📁 ' : '📂 ') + n.name; sub = `${bytes(n.totalBytes)} · ${n.totalFiles}개${kids ? ' · 하위 ' + kids : ''}`; drill = kids > 0; pathAttr = ` data-tpath="${escapeHtml(n.path)}"`; }
        const small = r.w < 60 || r.h < 32;
        return `<div class="tm-tile${drill ? '' : ' nodrill'}" data-drill="${drill ? 1 : 0}"${pathAttr} style="left:${r.x}px;top:${r.y}px;width:${Math.max(0, r.w - 2)}px;height:${Math.max(0, r.h - 2)}px;background:${color}" data-name="${escapeHtml(name)}" data-sub="${escapeHtml(sub)}">${small ? '' : `<div class="tm-name">${escapeHtml(name)}</div><div class="tm-sub">${escapeHtml(sub)}</div>`}</div>`;
      }).join('');
      box.querySelectorAll('.tm-tile').forEach((el) => {
        el.addEventListener('mousemove', (e) => {
          tip.style.display = 'block'; tip.innerHTML = `<b>${el.dataset.name}</b><br>${el.dataset.sub}`;
          const cr = container.getBoundingClientRect(); const tw = tip.offsetWidth, th = tip.offsetHeight;
          let x = e.clientX - cr.left + 14; if (x + tw > cr.width) x = e.clientX - cr.left - tw - 14; if (x < 2) x = 2;
          let y = e.clientY - cr.top + 14; if (y + th > cr.height) y = e.clientY - cr.top - th - 14; if (y < 2) y = 2;
          tip.style.left = x + 'px'; tip.style.top = y + 'px';
        });
        el.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
        if (el.dataset.drill === '1') el.addEventListener('click', () => { path = el.dataset.tpath; draw(); });
      });
    }
    draw();
    return { redraw: draw };
  }

  // ── 1차원 바코드(Code128) → SVG ──────────
  //  QR 을 못 읽는 일반 바코드 스캐너용. 글자 부분은 B 세트, 숫자가 4개 이상 이어지면 C 세트(숫자 2개를 한 칸에)로 짧게.
  //  module: 가장 가는 막대 너비(px), height: 막대 높이(px). 양옆 여백(quiet zone)은 10 모듈.
  const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
  function code128Codes(text) {
    const s = String(text); const codes = []; let set = '', i = 0;
    const digitRun = (k) => { let n = 0; while (k + n < s.length && s[k + n] >= '0' && s[k + n] <= '9') n++; return n; };
    while (i < s.length) {
      const run = digitRun(i);
      if (run >= 4 || (run >= 2 && run === s.length - i && run % 2 === 0 && set === 'C')) {
        const use = run - (run % 2);
        if (set !== 'C') { codes.push(set ? 99 : 105); set = 'C'; }
        for (let k = 0; k < use; k += 2) codes.push(Number(s.substr(i + k, 2)));
        i += use; continue;
      }
      const ch = s.charCodeAt(i);
      if (ch < 32 || ch > 126) throw new Error('바코드에 넣을 수 없는 글자: ' + s[i]);
      if (set !== 'B') { codes.push(set ? 100 : 104); set = 'B'; }
      codes.push(ch - 32); i++;
    }
    let sum = codes[0]; for (let k = 1; k < codes.length; k++) sum += codes[k] * k;
    codes.push(sum % 103, 106);
    return codes;
  }
  function code128Svg(text, opts = {}) {
    const mod = opts.module || 2, h = opts.height || 90, quiet = 10;
    const pattern = code128Codes(text).map((c) => C128[c]).join('');
    let x = quiet * mod, bars = '';
    for (let k = 0; k < pattern.length; k++) { const w = Number(pattern[k]) * mod; if (k % 2 === 0) bars += `<rect x="${x}" y="0" width="${w}" height="${h}"/>`; x += w; }
    const W = x + quiet * mod;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" shape-rendering="crispEdges" role="img" aria-label="바코드 ${escapeHtml(text)}"><rect width="${W}" height="${h}" fill="#fff"/><g fill="#000">${bars}</g></svg>`;
  }

  return { toast, busy, bytes, date, fileIcon, extIcon, EXT_CATALOG, escapeHtml, sanitizeHtml, isRecent, modal, confirm, prompt, folderTreemap, code128Svg, code128Codes, icon };
})();

/* 키보드·스크린리더 보조(화면 전체에 한 번만 건다)
   1) role="link"/"button" 만 붙은 span·div 도 Enter(·Space) 로 누를 수 있게
   2) 글자 없이 이모지·기호만 있는 버튼(⬇️ 👁️ ✕ …)에 title 을 이름으로 붙인다 —
      안 그러면 화면낭독기가 '아래쪽 화살표'처럼 기호 이름을 읽는다(아이콘 버튼 67개가 그랬다). */
(() => {
  document.addEventListener('keydown', (e) => {
    const t = e.target; if (!(t instanceof Element) || t.matches('a, button, input, select, textarea, [contenteditable="true"]')) return;
    const role = t.getAttribute('role');
    if ((role === 'link' && e.key === 'Enter') || (role === 'button' && (e.key === 'Enter' || e.key === ' '))) { e.preventDefault(); t.click(); }
  });
  const SYMBOLS = /[\p{Extended_Pictographic}\p{So}\p{Sm}\uFE0F\u200D\s◀▶▲▼▸▾▴▿☰✕⊞⊟▦…·+\-]/gu;
  function nameIconButtons(root) {
    root.querySelectorAll('button:not([aria-label]), a.icon-btn:not([aria-label])').forEach((b) => {
      if (!b.title || b.textContent.replace(SYMBOLS, '')) return;
      b.setAttribute('aria-label', b.title.split(/ [—(]/)[0].trim());
    });
  }
  let queued = false;
  const run = () => { queued = false; nameIconButtons(document); };
  const start = () => { run(); new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); } }).observe(document.body, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
