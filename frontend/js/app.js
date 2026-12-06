/* 북적북적 메인 앱 — 파일 웹하드 (v3) */
const App = (() => {
  // 화면을 새로고침(F5)하면 브라우저가 보던 스크롤 위치로 되돌리는데, 목록이 다시 그려지는 동안
  // 엉뚱한 중간 지점에 멈춰 있게 된다. 항상 맨 위에서 시작한다.
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (_) {}
  const state = {
    user: null, folder: '/', ownerId: null, ownerName: null,
    rev: null, stale: false,
    files: [], folders: [], treeFolders: [], usage: null, accounts: [],
    view: localStorage.getItem('bj_view') || 'list',
    branches: [],
    allowedExt: ['csv', 'xls', 'xlsx', 'jpg', 'png', 'gif', 'ppt', 'pptx', 'doc', 'docx', 'txt'],
    maxFiles: 30,        // 한 요청에 담을 파일 수. 서버가 알려 주면 그 값으로 덮어쓴다.
    selected: new Map(), // key -> {type:'file'|'folder', id, path, name}
    treeStyles: {},      // path -> {icon, color}
    expanded: new Set(['/']), // 펼쳐진 폴더 경로 (기본: 루트만 = 최상위만 보임)
    sort: { key: 'name', dir: 'asc' }, // 리스트 정렬 기준
    nav: { stack: ['/'], idx: 0 }, // 폴더 이동 히스토리(뒤로/앞으로)
    search: { on: false, q: '' }, // 이름 검색 모드
    anchor: null, cursor: null, drag: null, // 선택 앵커 / 키보드 커서 / 드래그 중 항목
    extFilter: new Set(), // 확장자 필터(비어있으면 전체)
    foldersOnly: false,   // 폴더만 보기
    favOnly: false,       // 즐겨찾기만 보기
    tagFilter: null,      // 태그로 필터(태그 id)
    tags: [],             // 현재 계정(owner)의 태그 목록
    qrEnabled: true,      // 공유 QR 사용 여부(관리자 설정)
    seenAt: 0,            // 현재 폴더를 '직전에' 열람한 시각(이 이후 생긴 항목만 NEW/수정)
    seenFolder: null,     // seenAt이 캡처된 폴더 키(리프레시 시 재캡처 방지)
  };
  const root = () => document.getElementById('app');
  const isPriv = () => state.user && (state.user.role === 'admin' || state.user.role === 'manager');
  const roleLabel = (r) => ({ admin: '관리자', manager: '담당자', user: '외부업체', branch: '영업점' }[r] || r);
  const selKey = (i) => (i.type === 'file' ? `file:${i.id}` : `folder:${i.path}`);
  // 폴더 아이콘(모양)·색상 프리셋
  const FOLDER_ICONS = ['📁', '📂', '🗂️', '🗃️', '📦', '📚', '⭐', '🏷️', '🎁', '🔖', '💼', '🎨'];
  const FOLDER_COLORS = ['', '#EA4B54', '#F39C12', '#F0BC3C', '#37B34A', '#118AB2', '#8B5CF6', '#868E96'];
  const folderStyle = (path) => state.treeStyles[path] || {};

  async function boot() {
    setupGlobal();
    if (API.hasToken()) {
      // 로그인 확인을 먼저 보내고(화면이 기다리는 건 이것), 첫 화면 목록도 곧바로 같이 출발시킨다.
      const mePromise = API.me();
      prefetchFirstScreen();
      try {
        state.user = (await mePromise).user;
        state.qrEnabled = state.user.qrEnabled !== false;
        if (state.user.role === 'admin' && !state.user.totpEnabled) return force2faSetup();
        return renderApp();
      } catch { API.setToken(null); }
    }
    renderLogin();
  }
  // 첫 화면에서 부를 GET 들을 /auth/me 와 같이 보낸다(api.js 의 prefetch 설명 참고).
  // 폴더는 restoreLoc 과 같은 규칙으로 예측한다 — 틀려도 그 요청 하나가 안 쓰일 뿐이다.
  function prefetchFirstScreen() {
    let folder = '/';
    try {
      const s = JSON.parse(localStorage.getItem(LOC_KEY) || 'null');
      if (!state.ownerId && s && !s.ownerId && s.folder && Date.now() - (s.at || 0) <= 60 * 60 * 1000) folder = s.folder;
    } catch (_) {}
    const o = state.ownerId;
    API.prefetch(() => {
      API.tree(o); API.listFiles(folder, o); API.usage(o); API.tags(o);
      API.allowedExtensions(); API.branches(); API.activeNotices(); API.notifications(1); API.accounts();
    });
  }
  // 관리자 2FA 필수: 설정 완료 전까지 앱 진입 차단
  function force2faSetup() {
    root().innerHTML = `<div class="login-screen"><div class="login-card" style="max-width:460px">
      <img src="assets/logo.svg?v=64" class="login-logo" alt="북적북적">
      <div class="login-title">2단계 인증 설정</div>
      <p class="muted" style="text-align:center;font-size:13px;margin:6px 0 12px">관리자 계정은 보안을 위해 <b>2단계 인증이 필수</b>입니다.<br>설정을 완료해야 계속할 수 있습니다.</p>
      <div id="tf-host"></div>
      <button class="btn btn-ghost" id="tf-logout" style="width:100%;margin-top:10px">로그아웃</button>
    </div></div>`;
    document.getElementById('tf-logout').addEventListener('click', doLogout);
    twoFactorEnroll(document.getElementById('tf-host'), () => { UI.toast('2단계 인증이 설정되었습니다 🔐', 'success'); boot(); });
  }

  function renderLogin() {
    root().innerHTML = `
      <div class="login-screen">
        <form class="login-card" id="login-form">
          <img src="assets/logo.svg?v=64" class="login-logo" alt="북적북적">
          <div class="login-title">북적북적</div>
          <div class="login-sub">Book-Jeok · 우리끼리 나누는 파일 창고</div>
          <div class="field"><label>아이디</label><input class="input" name="username" autocomplete="username" placeholder="아이디" required></div>
          <div class="field"><label>비밀번호</label><input class="input" name="password" type="password" autocomplete="current-password" placeholder="비밀번호" required></div>
          <div class="field hidden" id="tfa-field"><label>2단계 인증 코드</label><input class="input num" name="token" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="인증 앱의 6자리"></div>
          <button class="btn btn-primary" style="width:100%;margin-top:6px" type="submit">로그인</button>
        </form>
      </div>`;
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target, btn = f.querySelector('button');
      try {
        await UI.busy(btn, async () => {
          const r = await API.login(f.username.value.trim(), f.password.value, f.token.value.trim());
          API.setToken(r.token); state.user = r.user; state.qrEnabled = r.user.qrEnabled !== false;
          if (r.mustSetup2fa) return force2faSetup();
          UI.toast(`${r.user.displayName}님 환영합니다 🎉`, 'success'); renderApp();
        });
      } catch (err) {
        if (err.data && err.data.need2fa) {
          f.querySelector('#tfa-field').classList.remove('hidden'); f.token.focus();
          UI.toast(err.message, err.data.need2fa && f.token.value ? 'error' : 'info');
        } else UI.toast(err.message, 'error');
      }
    });
  }

  function setNavMore(open) {
    const box = document.getElementById('nav-more'); if (!box) return;
    box.classList.toggle('open', !!open);
    document.getElementById('nav-more-btn')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function renderApp() {
    const admin = state.user.role === 'admin';
    root().innerHTML = `
      <div class="layout">
        <header class="appbar">
          <button class="icon-btn appbar-menu" id="menu-toggle" title="폴더">${UI.icon('menu')}</button>
          <button type="button" class="brand" id="brand-home" title="홈으로"><img src="assets/logo.svg?v=64" alt=""><span class="brand-name">북적북적</span></button>
          ${isPriv() ? `<select class="input account-switcher" id="account-switcher"><option value="">내 파일</option></select>` : ''}
          <button class="offq-badge hidden" id="offq-badge" title="업로드 대기열 — 연결이 돌아오면 자동으로 올라갑니다"></button>
          <div class="topbar-spacer"></div>
          <button class="icon-btn appbar-navmenu" id="nav-menu-toggle" title="메뉴" aria-label="메뉴">☰<span class="notif-badge hidden" id="notif-badge-menu">0</span></button>
          <nav class="appbar-nav" id="appbar-nav">
            <div class="nav-user">${UI.escapeHtml(state.user.displayName)} · ${roleLabel(state.user.role)}</div>
            <button type="button" class="nav-item" data-nav="files" title="내 파일"><span class="ico">📁</span><span class="t">내 파일</span></button>
            <button type="button" class="nav-item" data-nav="shares" title="공유"><span class="ico">🔗</span><span class="t">공유</span></button>
            <button type="button" class="nav-item" data-nav="trash" title="휴지통"><span class="ico">🗑️</span><span class="t">휴지통</span></button>
            <button type="button" class="nav-item" data-nav="activity" title="최근 활동"><span class="ico">🕘</span><span class="t">최근 활동</span></button>
            <button type="button" class="nav-item nav-bell" data-nav="notif" title="알림"><span class="ico">🔔</span><span class="t">알림</span><span class="notif-badge hidden" id="notif-badge">0</span></button>
            ${isPriv() ? '<button type="button" class="nav-item" data-nav="stockaudit" title="재고조사 오차체크"><span class="ico">📊</span><span class="t">재고조사</span></button>' : ''}
            ${admin ? '<a class="nav-item" href="admin.html" title="관리자"><span class="ico">🛡️</span><span class="t">관리자</span></a>' : ''}
            <div class="nav-more" id="nav-more">
              <button type="button" class="nav-item nav-more-btn" id="nav-more-btn" aria-haspopup="true" aria-expanded="false" aria-controls="nav-more-menu" title="내 메뉴 — 서버 상태 · 도움말 · 설정 · 로그아웃"><span class="ico">👤</span><span class="t">${UI.escapeHtml(state.user.displayName)}</span><span class="caret" aria-hidden="true">▾</span></button>
              <div class="nav-more-menu" id="nav-more-menu">
                <div class="nm-user">${UI.escapeHtml(state.user.displayName)} · ${roleLabel(state.user.role)}</div>
                <button type="button" class="nav-item" data-nav="serverstatus" title="서버 상태"><span class="ico">🖥️</span><span class="t">서버 상태</span></button>
                <button type="button" class="nav-item" data-nav="help" title="도움말"><span class="ico">❓</span><span class="t">도움말</span></button>
                <button type="button" class="nav-item" data-nav="settings" title="설정"><span class="ico">⚙️</span><span class="t">설정</span></button>
                <button type="button" class="nav-item" data-nav="logout" title="로그아웃"><span class="ico">🚪</span><span class="t">로그아웃</span></button>
              </div>
            </div>
          </nav>
        </header>
        <div class="body">
          <aside class="tree-sidebar" id="tree-sidebar">
            <div class="tree-head"><span>폴더</span><div class="tree-head-btns"><button class="tree-hbtn" id="expand-all" title="전체 펴기">⊞</button><button class="tree-hbtn" id="collapse-all" title="전체 닫기">⊟</button></div></div>
            <div id="tree"></div>
          </aside>
          <div class="tree-backdrop" id="tree-backdrop"></div>
          <main class="content" id="view"></main>
          <aside class="preview-panel hidden" id="preview-panel" aria-hidden="true">
            <div class="pp-head">
              <button class="icon-btn" id="pp-prev" title="이전 파일 (←)">${UI.icon('left')}</button>
              <span class="pp-pos num" id="pp-pos"></span>
              <button class="icon-btn" id="pp-next" title="다음 파일 (→)">${UI.icon('right')}</button>
              <span class="pp-name" id="pp-name" title=""></span>
              <button class="icon-btn" id="pp-dl" title="다운로드">${UI.icon('download')}</button>
              <button class="icon-btn" id="pp-close" title="닫기">${UI.icon('close')}</button>
            </div>
            <div class="pp-body" id="pp-body"></div>
          </aside>
          <div class="preview-backdrop" id="preview-backdrop"></div>
        </div>
      </div>
      <nav class="mobile-tabbar" id="mobile-tabbar">
        <button class="mtab" data-mtab="files"><span class="mt-ic">📁</span><span class="mt-l">파일</span></button>
        <button class="mtab" data-mtab="search"><span class="mt-ic">🔎</span><span class="mt-l">검색</span></button>
        <button class="mtab mtab-fab" data-mtab="upload" aria-label="업로드"><span class="mt-ic">⬆️</span></button>
        <button class="mtab" data-mtab="notif"><span class="mt-ic">🔔</span><span class="notif-badge hidden" id="notif-badge-tab">0</span><span class="mt-l">알림</span></button>
        <button class="mtab" data-mtab="menu"><span class="mt-ic">☰</span><span class="mt-l">메뉴</span></button>
      </nav>
      <div class="drop-overlay hidden" id="drop-overlay"><div class="drop-inner"><div class="drop-ic">📥</div>여기에 놓아 업로드<div class="drop-sub">현재 폴더로 올라갑니다</div></div></div>`;
    root().querySelectorAll('#mobile-tabbar [data-mtab]').forEach((el) => el.addEventListener('click', (e) => {
      e.stopPropagation(); // 상단 nav 드롭다운을 닫는 document 클릭 핸들러와 충돌 방지(메뉴 즉시 닫힘 버그)
      const t = el.dataset.mtab;
      if (t === 'menu') { document.getElementById('appbar-nav')?.classList.toggle('open'); return; }
      closeNavMenu(); // 다른 탭 이동 시 열려있던 메뉴는 닫기
      if (t === 'files') goTo('/');
      else if (t === 'search') { const si = document.getElementById('search-input'); if (si) { window.scrollTo({ top: 0, behavior: 'smooth' }); si.focus(); } }
      else if (t === 'upload') uploadSheet();
      else if (t === 'notif') notifModal();
    }));
    root().querySelectorAll('.appbar-nav [data-nav]').forEach((el) => el.addEventListener('click', () => {
      const n = el.dataset.nav;
      closeNavMenu(); setNavMore(false);
      if (n === 'logout') doLogout(); else if (n === 'settings') settingsModal(); else if (n === 'files') resetToOwn(); else if (n === 'help') helpModal(); else if (n === 'trash') trashModal(); else if (n === 'activity') activityModal(); else if (n === 'shares') shareManageModal(); else if (n === 'notif') notifModal(); else if (n === 'serverstatus') serverStatusModal(); else if (n === 'stockaudit') stockAuditModal();
    }));
    // 모바일: 상단바 메뉴(햄버거) → 텍스트 리스트 드롭다운
    const navMenuBtn = document.getElementById('nav-menu-toggle');
    navMenuBtn.addEventListener('click', (e) => { e.stopPropagation(); document.getElementById('appbar-nav').classList.toggle('open'); });
    document.addEventListener('click', (e) => { if (!e.target.closest('#appbar-nav, #nav-menu-toggle')) closeNavMenu(); if (!e.target.closest('#nav-more')) setNavMore(false); });
    // '내 메뉴'(서버 상태·도움말·설정·로그아웃) — 클릭으로 펼치고, 바깥 클릭·Esc 로 닫는다
    const moreBtn = document.getElementById('nav-more-btn');
    moreBtn.addEventListener('click', (e) => { e.stopPropagation(); setNavMore(!document.getElementById('nav-more').classList.contains('open')); });
    document.getElementById('nav-more').addEventListener('keydown', (e) => { if (e.key === 'Escape') { setNavMore(false); moreBtn.focus(); } });
    document.getElementById('menu-toggle').addEventListener('click', toggleTree);
    refreshNotifBadge(); startNotifPolling(); setupBackTrap();
    // U29 · 대기열: 배지 표시 + 연결이 돌아오면 자동 재시도 + 시작할 때 한 번
    document.getElementById('offq-badge')?.addEventListener('click', offlineQueueModal);
    renderOfflineBadge();
    if (!offlineHooked) {
      offlineHooked = true;
      window.addEventListener('online', () => { UI.toast('인터넷이 돌아왔습니다 — 대기 중이던 업로드를 이어서 올립니다', 'info'); offlineFlush.auto = true; offlineFlush(); });
      window.addEventListener('offline', () => UI.toast('인터넷이 끊겼습니다. 지금 올리는 파일은 대기열에 보관됩니다', 'info'));
    }
    setTimeout(() => offlineFlush(true), 2500);   // 로그인 직후 조용히 한 번
    document.getElementById('tree-backdrop').addEventListener('click', toggleTree);
    // 우측 미리보기 패널: 닫기·다운로드·배경탭·ESC
    document.getElementById('pp-close')?.addEventListener('click', closePreview);
    document.getElementById('preview-backdrop')?.addEventListener('click', closePreview);
    document.getElementById('pp-dl')?.addEventListener('click', () => { if (pvCurrentId) downloadFile(pvCurrentId); });
    document.getElementById('pp-prev')?.addEventListener('click', () => pvStep(-1));
    document.getElementById('pp-next')?.addEventListener('click', () => pvStep(1));
    if (!pvKeysHooked) { pvKeysHooked = true; document.addEventListener('keydown', (e) => {
      if (!document.body.classList.contains('pv-open')) return;
      if (e.key === 'Escape') return closePreview();
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (document.querySelector('.modal-backdrop')) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); pvStep(-1); }        // U5 · 미리보기 좌우 넘기기
      else if (e.key === 'ArrowRight') { e.preventDefault(); pvStep(1); }
    }); }
    document.getElementById('brand-home').addEventListener('click', () => goTo('/'));
    document.getElementById('expand-all').addEventListener('click', expandAll);
    document.getElementById('collapse-all').addEventListener('click', collapseAll);
    if (isPriv()) setupAccountSwitcher();
    restoreLoc();   // 마지막 폴더로 복귀(모바일 재로딩 대비) — loadAll 전에 folder 설정
    loadAll();
    loadBranches();
    // 재고조사 작업 중 재로딩됐다면(닫지 않고 이탈) 모달을 자동으로 다시 열어 그 목록 복원
    try { if (isPriv() && saSessionActive()) setTimeout(() => stockAuditModal(true), 350); } catch (_) {}
    loadAllowedExt();
    showNotices();
  }

  // 한 요청에 담을 수 있는 파일 수는 서버가 정한다(기본 30). 그보다 많이 고르면
  // 예전에는 요청 전체가 거절돼 한 개도 올라가지 않았다 — 조용히 나눠 보낸다.
  // items: [{ file, title, note }] · title/note 는 촬영 업로드에서만 쓴다.
  async function uploadInBatches(items, folder, ownerId, onProgress) {
    const size = Math.max(1, state.maxFiles || 30);
    let sent = 0, rejected = 0;
    for (let i = 0; i < items.length; i += size) {
      const slice = items.slice(i, i + size);
      const fd = new FormData();
      fd.append('folder', folder);
      for (const it of slice) {
        fd.append('file', it.file);
        if (it.title !== undefined) fd.append('titles', it.title);
        if (it.note !== undefined) fd.append('notes', it.note);
      }
      const r = await API.upload(fd, ownerId);      // 한 묶음이 실패하면 그대로 위로 던진다
      rejected += (r && r.rejected && r.rejected.length) || 0;
      sent += slice.length;
      if (onProgress && items.length > size) onProgress(sent, items.length);
    }
    return { sent, rejected };
  }

  async function loadBranches() { try { state.branches = (await API.branches()).branches; } catch {} }
  async function loadAllowedExt() { try { const r = await API.allowedExtensions(); if (r.extensions?.length) { state.allowedExt = r.extensions; refreshDropzoneHint(); } if (r.maxFiles > 0) state.maxFiles = r.maxFiles; } catch {} }
  function refreshDropzoneHint() {
    const input = document.getElementById('file-input'); const btn = document.getElementById('upload-btn');
    if (input) input.setAttribute('accept', state.allowedExt.map((e) => '.' + e).join(','));
    if (btn) btn.title = '허용: ' + state.allowedExt.join(' · ');
  }

  // ── 공지사항 팝업 (로그인 후) ──────────
  // '그만 보기'를 누를 때까지 열 때마다 뜬다. 누른 것은 서버가 계정별로 기억해 목록에서 빼 준다(다른 기기에서도 안 뜸).
  // 여러 개면 닫을 때마다 다음 것을 이어서 — 예전엔 한 번에 하나만 띄우고 나머지는 다음 접속까지 기다렸다.
  async function showNotices() {
    try {
      const { notices } = await API.activeNotices();
      const queue = notices.slice();
      const next = () => { const n = queue.shift(); if (n) noticePopup(n, next); };
      next();
    } catch {}
  }
  function noticePopup(n, onDone) {
    const period = (n.start_at || n.end_at)
      ? `<p class="muted" style="font-size:12px;margin-bottom:10px">${n.start_at ? new Date(n.start_at).toLocaleDateString('ko-KR') : ''} ~ ${n.end_at ? new Date(n.end_at).toLocaleDateString('ko-KR') : ''}</p>` : '';
    const m = UI.modal(`<h3>📢 ${UI.escapeHtml(n.title)}</h3>${period}
      <div class="notice-body">${UI.sanitizeHtml(n.body || '')}</div>
      <div class="modal-actions" style="align-items:center">
        <button class="btn btn-ghost" id="stop" title="이 공지를 이 계정에서 다시 띄우지 않습니다(다른 기기 포함)" style="margin-right:auto">🔕 그만 보기</button>
        <button class="btn btn-primary" id="close">닫기</button>
      </div>`, { onClose: () => { if (onDone) setTimeout(onDone, 250); } });   // X · 닫기 · 그만 보기 어느 것으로 닫혀도 다음 공지
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#close').addEventListener('click', m.close);   // 닫기 = 다음에 열면 또 뜸
    m.q('#stop').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { await API.dismissNotice(n.id); } catch (_) { UI.toast('저장하지 못했습니다 — 다음에 또 뜰 수 있어요', 'error'); }
      m.close();
    });
  }

  function toggleTree() { document.getElementById('tree-sidebar').classList.toggle('open'); document.getElementById('tree-backdrop').classList.toggle('show'); }
  function closeNavMenu() { document.getElementById('appbar-nav')?.classList.remove('open'); }
  const isMobile = () => window.matchMedia('(max-width: 640px)').matches;
  // 클라우드(계정)를 옮길 때는 보던 흔적을 전부 지우고 '처음 들어온 상태'로 만든다.
  //  스크롤 위치·검색·필터·정렬·펼친 폴더가 남아 있으면 다른 계정에서 엉뚱한 화면이 보인다.
  function resetViewState() {
    state.folder = '/'; state.selected.clear(); resetNav();
    state.search = { on: false, q: '' };
    state.extFilter = new Set(); state.foldersOnly = false; state.favOnly = false; state.tagFilter = null;
    state.sort = { key: 'name', dir: 'asc' };
    state.expanded = new Set(['/']);
    state.anchor = null; state.cursor = null; state.drag = null;
    thumbClear();
    const v = document.getElementById('view'); if (v) v.scrollTop = 0;
  }
  // 렌더가 끝난 뒤에도 한 번 더 올려준다(목록이 길면 브라우저가 스크롤을 유지하는 경우가 있음)
  // 업로드 중 화면을 떠나려 할 때 확인 — 계정 전환·로그아웃 공용 (U11)
  async function confirmLeaveWhileUploading(what) {
    const n = Xfer.uploading();
    if (!n) return true;
    return UI.confirm({ title: '업로드가 진행 중입니다', danger: true, confirmText: '그래도 이동',
      message: `아직 ${n}건을 올리는 중이에요.\n지금 ${what} 진행 중인 업로드가 취소됩니다.` });
  }
  async function switchTo(fn, fromHistory = false) {
    if (!(await confirmLeaveWhileUploading('이동하면'))) return false;
    resetViewState(); fn();
    if (!fromHistory) histPush();   // 계정을 옮긴 것도 뒤로가기 한 칸(되돌리면 원래 계정 · 폴더로)
    await loadAll();
    const v = document.getElementById('view'); if (v) v.scrollTop = 0;
    return true;
  }
  // 드롭다운은 이미 값이 바뀐 뒤 호출되므로, 이동이 취소되면 현재 계정으로 되돌린다
  function syncSwitcher() { const sw = document.getElementById('account-switcher'); if (sw) sw.value = state.ownerId ? String(state.ownerId) : ''; }
  async function resetToOwn() {
    const ok = await switchTo(() => {
      state.ownerId = null; state.ownerName = null;
      const sw = document.getElementById('account-switcher'); if (sw) sw.value = '';
    });
    if (!ok) syncSwitcher();
  }
  // 다른 계정(외부업체·영업점) 공간으로 진입 — 계정전환 드롭다운/폴더카드 공용.
  async function enterAccount(a) {
    if (!a) return;
    const ok = await switchTo(() => {
      state.ownerId = a.id; state.ownerName = a.displayName;
      const sw = document.getElementById('account-switcher'); if (sw) sw.value = String(a.id);
    });
    if (!ok) syncSwitcher();
  }

  async function setupAccountSwitcher() {
    try {
      const { accounts } = await API.accounts();
      state.accounts = accounts.filter((a) => a.id !== state.user.id);
      const sw = document.getElementById('account-switcher');
      if (sw) {
        for (const a of state.accounts) { const o = document.createElement('option'); o.value = a.id; o.textContent = `${a.displayName} (@${a.username}·${roleLabel(a.role)})`; sw.appendChild(o); }
        sw.addEventListener('change', () => { if (!sw.value) return resetToOwn(); enterAccount(state.accounts.find((x) => String(x.id) === sw.value)); });
      }
      renderAccountShortcuts();   // 계정 목록이 늦게 도착해도 홈 화면의 폴더카드에 반영
    } catch {}
  }

  // ── 계정 폴더 바로가기(관리자·담당자) ──
  // 담당자/관리자의 '내 공간 홈' 최상위에, 다룰 수 있는 계정을 폴더처럼 보여준다.
  //  · 외부업체(user): 담당자·관리자 모두  · 영업점(branch): 관리자만 (API.accounts 가 역할별로 이미 필터)
  //  클릭 시 그 계정 공간으로 들어가 파일을 보고 올릴 수 있고, 용량은 그 계정에 반영된다.
  function showAccountShortcuts() { return isPriv() && !state.ownerId && state.folder === '/' && !state.search.on; }
  const hintOff = (k) => { try { return localStorage.getItem('bj_hint_off_' + k) === '1'; } catch (_) { return false; } };
  function accountShortcutsHTML() {
    const esc = UI.escapeHtml;
    const vendors = state.accounts.filter((a) => a.role === 'user');
    const branches = state.accounts.filter((a) => a.role === 'branch');
    if (!vendors.length && !branches.length) return '';
    const card = (a) => `<button class="acct-card" data-acct="${a.id}" title="${esc(a.displayName)} (@${esc(a.username)}) 공간 열기">
        <span class="acct-ico">${a.role === 'branch' ? '🏬' : '🏢'}</span>
        <span class="acct-meta"><span class="acct-name">${esc(a.displayName)}</span><span class="acct-sub">@${esc(a.username)}</span></span></button>`;
    const group = (title, arr) => arr.length ? `<div class="acct-group"><div class="acct-group-title">${title} <span class="muted">${arr.length}</span></div><div class="acct-cards">${arr.map(card).join('')}</div></div>` : '';
    return `<div class="acct-shortcuts">
        ${hintOff('acct') ? '' : `<div class="acct-shortcuts-hint"><span>🗂️ 계정 폴더를 열면 그 계정 공간에서 파일을 보고 올릴 수 있어요 (용량은 그 계정에 반영).</span><button type="button" class="hint-x" data-hint-off="acct" title="이 안내 닫기" aria-label="이 안내 닫기">✕</button></div>`}
        ${group('🏢 외부업체', vendors)}${group('🏬 영업점', branches)}
      </div>`;
  }
  function renderAccountShortcuts() {
    const box = document.getElementById('acct-shortcuts'); if (!box) return;
    box.innerHTML = showAccountShortcuts() ? accountShortcutsHTML() : '';
    box.querySelectorAll('[data-acct]').forEach((b) => b.addEventListener('click', () => enterAccount(state.accounts.find((x) => String(x.id) === b.dataset.acct))));
    box.querySelectorAll('[data-hint-off]').forEach((b) => b.addEventListener('click', () => { try { localStorage.setItem('bj_hint_off_' + b.dataset.hintOff, '1'); } catch (_) {} b.closest('.acct-shortcuts-hint')?.remove(); }));
  }

  async function doLogout() {
    if (!(await confirmLeaveWhileUploading('로그아웃하면'))) return;
    try { await API.logout(); } catch {} thumbClear(); API.setToken(null); state.user = null; renderLogin();
  }

  async function loadAll() { await Promise.all([loadTree(), loadFiles(), loadTags(), loadActivity()]); markFresh(); }

  // ── 상단 메뉴 '최근 활동': 이 클라우드(계정)의 최근 활동 30개 ──
  //  예전엔 사이드바 아래에 붙어 있었는데, 폴더가 많으면 트리에 밀려 한참 아래로 내려가 안 보였다.
  //  창이 열려 있을 때만 불러온다(loadAll 이 부르면 열린 창만 새로 고침).
  // 행위=큰 글씨, 경로/대상·수행자·시각=작은 글씨. 담당자·관리자가 남의 계정에 올린 것도 그 계정 기준으로 보인다.
  const ACT_LABEL = {
    upload: '업로드', download: '다운로드', rename: '이름 변경', update_note: '비고 수정',
    trash_file: '파일 삭제', restore_file: '파일 복원', self_restore_file: '파일 복원',
    create_folder: '폴더 생성', rename_folder: '폴더 이름변경', trash_folder: '폴더 삭제',
    folder_note: '폴더 비고', folder_style: '폴더 색상/아이콘',
    bulk_move: '일괄 이동', bulk_copy: '일괄 복사', bulk_trash: '일괄 삭제', bulk_zip: '압축 다운로드',
    create_share: '공유 생성', delete_share: '공유 삭제',
    create_folder_share: '폴더 공유', delete_folder_share: '폴더 공유 삭제',
    create_upload_request: '업로드 요청 생성', delete_upload_request: '업로드 요청 삭제',
    stock_audit_deliver: '재고조사 전달', stock_audit_save: '재고조사 저장',
    lock_file: '파일 잠금', unlock_file: '잠금 해제',
    create_template: '템플릿 저장', delete_template: '템플릿 삭제', apply_template: '템플릿 적용',
  };
  const actAgo = (iso) => {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    if (s < 7 * 86400) return Math.floor(s / 86400) + '일 전';
    return UI.date(iso);
  };
  async function loadActivity() {
    const box = document.getElementById('act-list'); if (!box) return;
    try {
      const { items } = await API.activity(state.ownerId, 30);
      // U24 · 서버가 '아직 휴지통에 남아 되돌릴 수 있는' 삭제에만 undo 를 실어 준다
      state.actUndo = new Map(items.filter((it) => it.undo).map((it) => [String(it.id), it.undo]));
      box.innerHTML = items.length ? items.map((it) => `
        <div class="act-item">
          <div class="act-act">${UI.escapeHtml(ACT_LABEL[it.action] || it.action)}${it.undo ? `<button type="button" class="act-undo" data-undo="${it.id}" title="이 삭제를 되돌립니다">↩ 되돌리기</button>` : ''}</div>
          ${it.detail ? `<div class="act-sub" title="${UI.escapeHtml(it.detail)}">${UI.escapeHtml(it.detail)}</div>` : ''}
          <div class="act-sub">${UI.escapeHtml(it.by)} · ${UI.escapeHtml(actAgo(it.at))}</div>
        </div>`).join('') : '<div class="act-empty">아직 기록이 없습니다.</div>';
      box.querySelectorAll('[data-undo]').forEach((el) => el.addEventListener('click', () => undoActivity(el.dataset.undo, el)));
    } catch (_) { box.innerHTML = '<div class="act-empty">활동을 불러오지 못했습니다.</div>'; }
  }
  function activityModal() {
    const m = UI.modal(`<h3 class="act-mhead">🕘 최근 활동 <span class="muted" style="font-size:13px;font-weight:400">· ${UI.escapeHtml(state.ownerName || '내 파일')} · 최근 30개</span><button class="act-refresh" id="act-refresh" title="새로고침">🔄</button></h3>
      <div class="act-list act-list-modal" id="act-list"><div class="act-empty">불러오는 중…</div></div>
      <div class="modal-actions"><button class="btn btn-primary" id="act-close">닫기</button></div>`);
    m.q('#act-close').addEventListener('click', m.close);
    m.q('#act-refresh').addEventListener('click', loadActivity);
    loadActivity();
  }
  // 최근 활동의 '되돌리기' — 휴지통에서 원래 자리로 복원(보관기간이 지났으면 서버가 거절).
  async function undoActivity(auditId, btn) {
    const u = (state.actUndo || new Map()).get(String(auditId)); if (!u) return;
    const oid = state.ownerId || undefined;
    if (btn) { btn.disabled = true; btn.textContent = '되돌리는 중…'; }
    let ok = 0, fail = 0;
    for (const id of u.ids) {
      try { await (u.type === 'folder' ? API.restoreSelfFolder(id, oid) : API.restoreSelfFile(id, oid)); ok++; }
      catch (_) { fail++; }
    }
    if (ok) UI.toast(fail ? `${ok}개 복원 · ${fail}개 실패` : '복원되었습니다', fail ? 'info' : 'success');
    else UI.toast('되돌릴 수 없습니다 (이미 복원됐거나 보관기간이 지났습니다)', 'error');
    loadAll();
  }

  // 다른 세션(같은 계정을 함께 쓰는 사람)이 파일을 바꾸면 목록이 오래됨 → 새로고침 힌트 표시.
  // loadAll 시 현재 리비전을 기억하고, 30초 폴링에서 더 최신이면 🔄 버튼에 표시 + 1회 안내.
  async function markFresh() {
    try { const r = await API.rev(state.ownerId); state.rev = r.rev || null; } catch {}
    state.stale = false;
    const b = document.getElementById('refresh-btn'); if (b) { b.classList.remove('has-update'); b.title = '목록 새로고침'; }
  }
  async function checkStale() {
    if (!state.user || state.search.on || state.stale) return;
    if (document.querySelector('.modal-backdrop')) return; // 모달 조작 중이면 방해 않기
    try {
      const r = await API.rev(state.ownerId);
      if (state.rev && r.rev && r.rev > state.rev) {
        state.stale = true;
        const b = document.getElementById('refresh-btn'); if (b) { b.classList.add('has-update'); b.title = '다른 곳에서 변경됨 · 새로고침'; }
        UI.toast('다른 곳에서 목록이 변경되었습니다 · 🔄 새로고침', 'info');
      }
    } catch {}
  }
  async function loadTags() { try { state.tags = (await API.tags(state.ownerId)).tags || []; } catch { state.tags = []; } }
  async function loadTree() { try { const t = await API.tree(state.ownerId); state.treeFolders = t.folders; state.treeStyles = t.styles || {}; renderTree(); } catch {} }
  async function loadFiles(silent) {
    if (!silent) { if (state.search.on) leaveSearchState(); const view = document.getElementById('view'); view.innerHTML = '<div class="empty"><div class="big">⏳</div>불러오는 중…</div>'; }
    const view = document.getElementById('view');
    try {
      const [list, usage] = await Promise.all([API.listFiles(state.folder, state.ownerId), API.usage(state.ownerId)]);
      // S32 · 서버가 '마지막으로 성공했던 목록'을 준 경우 — 그대로 밝힌다
      // (state.stale 은 '다른 곳에서 목록이 바뀜'이라는 다른 뜻으로 이미 쓰고 있다)
      state.degraded = !!list.stale;
      state.degradedAt = list.staleAt || null;
      // 방어적 정규화 (구버전 백엔드가 문자열 배열을 줘도 안전)
      state.folders = (list.folders || [])
        .map((f) => (typeof f === 'string' ? { path: f } : f))
        .filter((f) => f && f.path)
        .map((f) => ({ ...f, name: f.name || f.path.split('/').filter(Boolean).pop() || '(이름없음)' }));
      state.files = list.files || []; state.usage = usage; state.selected.clear(); captureSeen(); renderContent();
      saveLoc();
    } catch (err) { view.innerHTML = `<div class="empty"><div class="big">⚠️</div>${UI.escapeHtml(err.message)}</div>`; }
  }

  // ── 마지막 위치 기억: 모바일에서 앱이 재로딩돼도 하던 폴더로 돌아오게 ──
  const LOC_KEY = 'bj_lastloc';
  function saveLoc() {
    try { localStorage.setItem(LOC_KEY, JSON.stringify({ folder: state.folder, ownerId: state.ownerId || null, uid: state.user && state.user.id, at: Date.now() })); } catch (_) {}
  }
  function restoreLoc() {
    try {
      const s = JSON.parse(localStorage.getItem(LOC_KEY) || 'null');
      if (!s || s.uid !== (state.user && state.user.id)) return;   // 다른 사용자면 무시
      if (Date.now() - (s.at || 0) > 60 * 60 * 1000) return;       // 1시간 지나면 홈에서 시작
      if (s.ownerId) return;                                        // 다른 계정 열람 상태였으면 내 파일 홈에서 시작
      if (s.folder && s.folder !== '/') { state.folder = s.folder; state.nav = { stack: [s.folder], idx: 0 }; state.expanded = pathChain(s.folder); }
    } catch (_) {}
  }

  function buildTreeNodes(paths) {
    const rootNode = { name: '홈', path: '/', children: {} };
    for (const p of paths) { const parts = p.split('/').filter(Boolean); let node = rootNode, acc = ''; for (const part of parts) { acc += '/' + part; if (!node.children[part]) node.children[part] = { name: part, path: acc, children: {} }; node = node.children[part]; } }
    return rootNode;
  }
  function allTreePaths() { const s = new Set(['/']); for (const p of state.treeFolders) { const parts = p.split('/').filter(Boolean); let acc = ''; for (const part of parts) { acc += '/' + part; s.add(acc); } } return s; }
  function renderTree() {
    const el = document.getElementById('tree'); const rootNode = buildTreeNodes(state.treeFolders);
    const render = (node, depth) => {
      const kids = Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      const hasKids = kids.length > 0;
      const isOpen = state.expanded.has(node.path);
      const active = node.path === state.folder ? ' active' : '';
      const st = folderStyle(node.path);
      const icon = depth === 0 ? '🏠' : (st.icon || '📁');
      const icoStyle = (depth > 0 && st.color) ? folderIcoStyle(st.color) : '';
      const caret = hasKids ? `<span class="tcaret ${isOpen ? 'open' : ''}" data-toggle="${UI.escapeHtml(node.path)}">▸</span>` : '<span class="tcaret-empty"></span>';
      // 키보드: Tab 으로 들어와 ↑↓ 이동, → 펼치기, ← 접기, Enter 열기 (아래 keydown)
      const aria = `role="treeitem" tabindex="${active ? 0 : -1}"${active ? ' aria-current="page"' : ''}${hasKids ? ` aria-expanded="${isOpen}"` : ''}`;
      let html = `<div class="tree-item${active}" data-folder="${UI.escapeHtml(node.path)}" ${aria} style="padding-left:${6 + depth * 14}px;">${caret}<span class="tico${icoStyle ? ' tint' : ''}" style="${icoStyle}">${icon}</span><span class="tname">${UI.escapeHtml(node.name)}</span></div>`;
      if (hasKids && isOpen) for (const k of kids) html += render(k, depth + 1);
      return html;
    };
    const hadFocus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.folder : null;
    el.innerHTML = render(rootNode, 0);
    el.setAttribute('role', 'tree'); el.setAttribute('aria-label', '폴더');
    if (!el.querySelector('.tree-item[tabindex="0"]')) el.querySelector('.tree-item')?.setAttribute('tabindex', '0');
    if (hadFocus != null) [...el.querySelectorAll('.tree-item')].find((t) => t.dataset.folder === hadFocus)?.focus();
    if (!el.dataset.kb) {
      el.dataset.kb = '1';
      el.addEventListener('keydown', (e) => {
        const it = e.target.closest('.tree-item'); if (!it) return;
        const items = [...el.querySelectorAll('.tree-item')], i = items.indexOf(it);
        const go = (t) => { if (!t) return; items.forEach((x) => x.setAttribute('tabindex', '-1')); t.setAttribute('tabindex', '0'); t.focus(); };
        if (e.key === 'ArrowDown') { e.preventDefault(); go(items[i + 1]); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); go(items[i - 1]); }
        else if (e.key === 'ArrowRight' && it.getAttribute('aria-expanded') === 'false') { e.preventDefault(); it.querySelector('[data-toggle]')?.click(); }
        else if (e.key === 'ArrowLeft' && it.getAttribute('aria-expanded') === 'true') { e.preventDefault(); it.querySelector('[data-toggle]')?.click(); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); it.click(); }
      });
    }
    const toggleExpand = (p) => { if (p === '/') return; if (state.expanded.has(p)) state.expanded.delete(p); else state.expanded.add(p); renderTree(); };
    // 캐럿 버튼: 한 번 클릭으로 하위트리 열고 닫기
    el.querySelectorAll('[data-toggle]').forEach((c) => c.addEventListener('click', (e) => { e.stopPropagation(); toggleExpand(c.dataset.toggle); }));
    // 트리 폴더 클릭: 해당 폴더로 이동(경로에 맞춰 트리 자동 펼침). 열고닫기는 ▸ 캐럿으로.
    // 드래그해서 트리 폴더에 놓으면 그 폴더로 이동.
    el.querySelectorAll('.tree-item[data-folder]').forEach((n) => {
      n.addEventListener('click', () => goTo(n.dataset.folder));
      n.addEventListener('dragover', (e) => { if (state.drag) { e.preventDefault(); n.classList.add('drop-target'); } });
      n.addEventListener('dragleave', () => n.classList.remove('drop-target'));
      n.addEventListener('drop', (e) => { if (!state.drag) return; e.preventDefault(); n.classList.remove('drop-target'); moveDraggedTo(n.dataset.folder); });
    });
  }
  function expandAll() { state.expanded = allTreePaths(); renderTree(); }
  function collapseAll() { state.expanded = new Set(['/']); renderTree(); }

  function renderContent() {
    const u = state.usage; const pct = u.quotaBytes > 0 ? Math.min(100, (u.usedBytes / u.quotaBytes) * 100) : 0;
    document.getElementById('view').innerHTML = `
      ${state.ownerId ? `<div class="impersonate-banner">👁️ <b>${UI.escapeHtml(state.ownerName || '')}</b> 계정의 파일을 보는 중<div style="flex:1"></div><button class="btn btn-sm btn-secondary" id="exit-imp">내 파일로</button></div>` : ''}
      <div class="content-head">
        <div class="tools-left">
          <div class="navcon">
            <button class="icon-btn nav-btn" id="nav-back" title="뒤로 (Backspace)" ${state.nav.idx > 0 ? '' : 'disabled'}>◀</button>
            <button class="icon-btn nav-btn" id="nav-fwd" title="앞으로" ${state.nav.idx < state.nav.stack.length - 1 ? '' : 'disabled'}>${UI.icon('right')}</button>
            <button class="icon-btn nav-btn" id="nav-up" title="상위 폴더로" ${state.folder !== '/' ? '' : 'disabled'}>${UI.icon('up')}</button>
          </div>
          <div class="viewtoggle">
            <button class="vt ${state.view === 'grid' ? 'on' : ''}" data-view="grid" title="미리보기">▦</button>
            <button class="vt ${state.view === 'list' ? 'on' : ''}" data-view="list" title="리스트">☰</button>
          </div>
          <button class="btn btn-primary btn-sm" id="upload-btn" title="허용: ${state.allowedExt.join(' · ')}">⬆️ <span class="label">업로드</span></button>
          <button class="btn btn-outline btn-sm" id="smart-btn" title="파일명(지점·날짜)으로 폴더를 추천해 업로드">🧭 <span class="label">추천</span></button>
          <button class="btn btn-outline btn-sm" id="new-folder">📂 <span class="label">새 폴더</span></button>
          <button class="btn btn-outline btn-sm" id="tpl-btn" title="폴더 템플릿 — 자주 쓰는 구조를 한 번에 만들기">📐 <span class="label">템플릿</span></button>
          <button class="btn btn-outline btn-sm btn-icon-only" id="refresh-btn" title="목록 새로고침" aria-label="새로고침">🔄</button>
          <button class="btn btn-outline btn-sm${state.search.recent ? ' on' : ''}" id="recent-btn" title="모든 폴더에서 최근 올라온 파일을 최신순으로">🕒 <span class="label">최근 업로드</span></button>
          <input type="file" id="file-input" multiple hidden accept="${state.allowedExt.map((e) => '.' + e).join(',')}">
          <input type="file" id="cam-input" accept="image/*" capture="environment" multiple hidden>
          <div class="tools-break"></div>
          <form class="searchbox" id="searchform">
            <input class="input" id="search-input" type="search" placeholder="이름 검색…" autocomplete="off" aria-label="이름 검색">
            <button class="btn btn-outline btn-sm" type="submit" title="검색">🔎 <span class="label">조회</span></button>
          </form>
          <div class="extfilter" id="extfilter">
            <button type="button" class="btn btn-outline btn-sm${(state.extFilter.size || state.foldersOnly) ? ' on' : ''}" id="extfilter-btn" title="보기 필터(확장자·폴더만)">🧩 <span class="label">필터</span><span id="extfilter-count">${state.foldersOnly ? ' (폴더)' : (state.extFilter.size ? ` (${state.extFilter.size})` : '')}</span></button>
            <div class="extfilter-panel hidden" id="extfilter-panel"></div>
          </div>
        </div>
        <div class="head-right">
          <div class="breadcrumb" id="crumbs"></div>
          <div class="usage-line"><span class="num">${UI.bytes(u.usedBytes)}</span><span class="muted">${u.unlimited ? '· 무제한' : (u.quotaBytes > 0 ? '/ ' + UI.bytes(u.quotaBytes) : '· 미할당')}${u.pooled && !u.unlimited ? ' · <span title="여러 계정이 함께 쓰는 공유 용량입니다">공유 용량</span>' : ''} · ${u.fileCount}개 파일</span>${!u.unlimited && u.quotaBytes > 0 ? `<span class="usage-bar"><span style="width:${pct}%"></span></span>` : ''}<button class="btn btn-ghost btn-sm" id="usage-report" title="용량 리포트">📊</button></div>
        </div>
      </div>
      ${state.degraded ? `<div class="degraded-banner">⚠️ <b>지금 서버에 문제가 있어 마지막으로 확인된 목록</b>을 보여주고 있습니다${state.degradedAt ? ` (${UI.escapeHtml(new Date(state.degradedAt).toLocaleString('ko-KR'))} 기준)` : ''}.<br><span class="muted">이 상태에서는 업로드·삭제 같은 변경이 되지 않습니다. 잠시 뒤 🔄 새로고침으로 다시 시도해 주세요.</span></div>` : ''}
      ${state.search.recent ? recentBannerHTML() : state.search.on ? `<div class="search-banner">🔎 <b>${UI.escapeHtml(state.search.q)}</b> 검색 결과 · ${state.folders.length + state.files.length}건<div style="flex:1"></div><button class="btn btn-sm btn-ghost" id="search-exit">✕ 검색 나가기</button></div>` : ''}
      <div id="acct-shortcuts"></div>
      <div id="selbar" class="selbar empty"></div>
      <div id="size-glance"></div>
      <div id="listing"></div>`;
    renderCrumbs(); renderAccountShortcuts(); renderListing(); wireContent();
  }

  function renderCrumbs() {
    const parts = state.folder.split('/').filter(Boolean); let acc = '', html = `<span data-folder="/" role="link" tabindex="0">🏠 홈</span>`;
    for (const p of parts) { acc += '/' + p; html += `<span class="sep" aria-hidden="true">/</span><span data-folder="${UI.escapeHtml(acc)}" role="link" tabindex="0">${UI.escapeHtml(p)}</span>`; }
    const el = document.getElementById('crumbs'); el.innerHTML = html;
    el.querySelectorAll('[data-folder]').forEach((s) => s.addEventListener('click', () => goTo(s.dataset.folder)));
  }

  // ── 정렬 ──────────────────────────────
  const SORT_KEYS = { name: '이름', size: '크기', createdAt: '등록일', updatedAt: '수정일', note: '비고' };
  function sortVal(f, key, isFolder) {
    switch (key) {
      case 'size': return Number(f.size) || 0;
      case 'createdAt': return f.createdAt ? new Date(f.createdAt).getTime() : 0;
      case 'updatedAt': return new Date((isFolder ? f.noteUpdatedAt : f.updatedAt) || f.createdAt || 0).getTime();
      case 'note': return (f.note || '').toLowerCase();
      default: return (f.name || '').toLowerCase();
    }
  }
  function sortItems(arr, isFolder) {
    const { key, dir } = state.sort;
    const s = [...arr].sort((a, b) => {
      if (!!a.fav !== !!b.fav) return a.fav ? -1 : 1; // 즐겨찾기는 항상 상단 고정
      const va = sortVal(a, key, isFolder), vb = sortVal(b, key, isFolder);
      const c = (typeof va === 'string') ? va.localeCompare(vb, 'ko') : (va - vb);
      return dir === 'desc' ? -c : c;
    });
    return s;
  }
  function toggleSort(key) {
    if (state.sort.key === key) state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
    else state.sort = { key, dir: 'asc' };
    renderListing();
  }
  const sortArrow = (key) => state.sort.key === key ? (state.sort.dir === 'asc' ? ' ▲' : ' ▼') : '';

  // ── 폴더 열람('봤음') 상태 ──────
  // NEW/수정 태그는 해당 폴더를 한 번 열람하면(다운로드 여부와 무관) 사라진다.
  // 뷰어(로그인 사용자)·대상 계정별로 폴더의 마지막 열람 시각을 브라우저에 저장한다.
  const SEEN_KEY = 'bj_seen';
  function seenMap() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch { return {}; } }
  const seenId = (folder) => `${state.ownerId || 'me'}|${folder}`;
  const getSeen = (folder) => seenMap()[seenId(folder)] || 0;
  function markSeen(folder) { const m = seenMap(); m[seenId(folder)] = Date.now(); try { localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch {} }
  // 폴더 진입 시 1회: 직전 열람 시각을 seenAt에 담고(태그 판정용), 지금을 '봤음'으로 기록.
  function captureSeen() {
    const key = seenId(state.folder);
    if (state.seenFolder === key) return; // 같은 폴더 리프레시면 유지(방문 중 태그 안정)
    state.seenAt = getSeen(state.folder);
    markSeen(state.folder);
    state.seenFolder = key;
  }

  // ── 업데이트 태그 (최근 추가/수정) ──────
  // 최근(7일 이내)이면서, 이 폴더를 마지막으로 열람한 시각 이후에 생긴 항목만 표시.
  function updateBadge(f, isFolder) {
    const created = f.createdAt ? new Date(f.createdAt).getTime() : 0;
    const upd = new Date((isFolder ? f.noteUpdatedAt : f.updatedAt) || 0).getTime();
    const seen = state.seenAt || 0;
    if (upd && upd - created > 60000 && UI.isRecent(upd) && upd > seen) return '<span class="badge-upd" title="최근 수정됨">수정</span>';
    if (created && UI.isRecent(created) && created > seen) return '<span class="badge-new" title="최근 추가됨">NEW</span>';
    return '';
  }

  // 폴더 색상 → 아이콘에 입히기 (테두리 대신)
  function folderIcoStyle(color) {
    return color ? `background:${color}22;box-shadow:inset 0 0 0 1.6px ${color};` : '';
  }

  // 즐겨찾기 별 버튼 / 태그 칩
  const favBtn = (isFolder, ref, on) => `<button class="fav-btn${on ? ' on' : ''}" data-fav-${isFolder ? 'folder' : 'file'}="${UI.escapeHtml(String(ref))}" title="${on ? '즐겨찾기 해제' : '즐겨찾기'}" aria-label="즐겨찾기">${on ? '⭐' : '☆'}</button>`;
  const tagChips = (tags) => (tags && tags.length)
    ? `<span class="tag-chips">${tags.map((t) => `<span class="tag-chip" style="--tc:${UI.escapeHtml(t.color || '#0B7A9E')}">${UI.escapeHtml(t.name)}</span>`).join('')}</span>` : '';
  function renderListing() {
    const box = document.getElementById('listing');
    const glance = document.getElementById('size-glance');
    if (state.folders.length === 0 && state.files.length === 0) { if (glance) glance.innerHTML = ''; box.innerHTML = `<div class="empty"><div class="big">🗂️</div>아직 파일이 없어요. 첫 파일을 올려보세요!</div>`; return; }
    if (filteredFolders().length === 0 && filteredFiles().length === 0) { if (glance) glance.innerHTML = ''; box.innerHTML = `<div class="empty"><div class="big">🔍</div>필터에 해당하는 항목이 없습니다.</div>`; updateSelbar(); return; }
    // 모바일 리스트 뷰: 항목을 눌러 펼치는 아코디언 카드 + 텍스트 버튼
    computeListingMax();
    if (isMobile() && state.view === 'list') box.innerHTML = mobileListHTML();
    else box.innerHTML = state.view === 'grid' ? gridHTML() : listHTML();
    wireListing(); updateSelbar(); renderSizeGlance(); loadThumbs(); // 그리드 파일 썸네일 + 모든 뷰의 폴더 커버
  }

  // ── U3 · 폴더 용량 한눈에 보기 ──────────
  // 지금 보고 있는 폴더에서 무엇이 자리를 차지하는지 상위 항목을 막대로 보여준다.
  const SG_KEY = 'bj_sizeglance';
  const sgOpen = () => { try { return localStorage.getItem(SG_KEY) === '1'; } catch (_) { return false; } };   // 기본 접힘 — 첫 화면에서 파일 목록을 밀어내지 않게
  function renderSizeGlance() {
    const box = document.getElementById('size-glance'); if (!box) return;
    if (state.search.recent) { box.innerHTML = ''; return; }   // 여러 폴더에 걸친 목록이라 '이 폴더 용량'이 아님
    const items = [
      ...filteredFolders().map((f) => ({ name: f.name, size: Number(f.size) || 0, folder: true, key: `folder:${f.path}` })),
      ...filteredFiles().map((f) => ({ name: f.name, size: Number(f.size) || 0, folder: false, key: `file:${f.id}` })),
    ].filter((x) => x.size > 0).sort((a, b) => b.size - a.size);
    if (items.length < 2) { box.innerHTML = ''; return; }
    const total = items.reduce((a, b) => a + b.size, 0);
    const top = items.slice(0, 6);
    const rest = items.length - top.length;
    const restBytes = total - top.reduce((a, b) => a + b.size, 0);
    const max = top[0].size || 1, esc = UI.escapeHtml, open = sgOpen();
    const row = (it) => `<button type="button" class="sg-row" data-sg="${esc(it.key)}" title="${esc(it.name)} · ${UI.bytes(it.size)}">
        <span class="sg-name">${it.folder ? '📁' : UI.fileIcon(it.name)} ${esc(it.name)}</span>
        <span class="sg-bar"><span style="width:${Math.max(2, it.size / max * 100).toFixed(1)}%"></span></span>
        <span class="sg-size num">${UI.bytes(it.size)}</span>
        <span class="sg-pct num muted">${(it.size / total * 100).toFixed(0)}%</span>
      </button>`;
    box.innerHTML = `<div class="sizeglance${open ? '' : ' closed'}">
      <button type="button" class="sg-head" id="sg-toggle" aria-expanded="${open}">
        <span class="sg-caret">${open ? '▾' : '▸'}</span><b>📊 이 폴더 용량</b>
        <span class="muted">합계 ${UI.bytes(total)} · ${items.length}개 항목</span>
      </button>
      <div class="sg-body">${top.map(row).join('')}${rest > 0 ? `<div class="sg-rest muted">그 외 ${rest}개 · ${UI.bytes(restBytes)}</div>` : ''}</div>
    </div>`;
    box.querySelector('#sg-toggle').addEventListener('click', () => { localStorage.setItem(SG_KEY, sgOpen() ? '0' : '1'); renderSizeGlance(); });
    box.querySelectorAll('[data-sg]').forEach((el) => el.addEventListener('click', () => {
      const key = el.dataset.sg;
      const order = orderedItems(); const hit = order.find((o) => o.key === key); if (!hit) return;
      state.selected.clear(); state.selected.set(hit.key, hit.item); state.anchor = state.cursor = hit.key;
      applySelectionClasses(); scrollRowIntoView(hit.key);
    }));
  }
  // 목록 크기칸에 붙는 비중 막대(현재 목록에서 가장 큰 항목 대비)
  function sizeBar(bytes) {
    const b = Number(bytes) || 0; if (!b || !listingMaxSize) return '';
    return `<span class="cell-bar"><span style="width:${Math.max(2, Math.min(100, b / listingMaxSize * 100)).toFixed(1)}%"></span></span>`;
  }
  let listingMaxSize = 0;
  function computeListingMax() {
    const sizes = [...filteredFolders().map((f) => Number(f.size) || 0), ...filteredFiles().map((f) => Number(f.size) || 0)];
    listingMaxSize = sizes.length ? Math.max(...sizes) : 0;
  }

  // 모바일 전용: 기본정보(이름·크기·등록일)만 보이고, 탭하면 상세+기능이 펼쳐지는 카드
  function mobileListHTML() {
    const esc = UI.escapeHtml, isSel = (key) => state.selected.has(key);
    const folders = sortItems(filteredFolders(), true).map((f) => {
      const key = `folder:${f.path}`;
      return `<div class="mcard fade-in${isSel(key) ? ' sel' : ''}" data-folder-row="${esc(f.path)}" data-row-key="${esc(key)}" data-drop-folder="${esc(f.path)}">
        <div class="mcard-head">
          <input type="checkbox" class="rowcheck" data-sel-folder="${esc(f.path)}" data-name="${esc(f.name)}" ${isSel(key) ? 'checked' : ''}>
          <div class="mcard-main">
            <div class="mcard-name"><span class="ic${f.color ? ' tint' : ''}${f.cover ? ' has-cover' : ''}"${f.cover ? ` data-thumb="${f.cover}"` : ''} style="${folderIcoStyle(f.color)}">${f.icon || '📁'}</span> ${esc(f.name)}${updateBadge(f, true)}</div>
            <div class="mcard-sub">${UI.bytes(f.size)} · ${f.createdAt ? UI.date(f.createdAt) : '폴더'}</div>
          </div>
          ${favBtn(true, f.path, f.fav)}
          <span class="mcard-caret">▾</span>
        </div>
        <div class="mcard-body">
          ${f.noteUpdatedAt ? `<div class="mcard-info"><span class="k">수정</span> ${UI.date(f.noteUpdatedAt)}</div>` : ''}
          ${f.note ? `<div class="mcard-info"><span class="k">비고</span> ${esc(f.note)}</div>` : ''}
          <div class="mcard-acts">
            <button class="mbtn mbtn-primary" data-open="${esc(f.path)}">📂 열기</button>
            <button class="mbtn" data-fshare="${esc(f.path)}">🔗 폴더공유</button>
            <button class="mbtn" data-freq="${esc(f.path)}">📥 업로드요청</button>
            <button class="mbtn" data-fnote="${esc(f.path)}">📝 비고</button>
            <button class="mbtn" data-fedit="${esc(f.path)}">⚙️ 설정</button>
            <button class="mbtn mbtn-danger" data-fdel="${esc(f.path)}">🗑️ 삭제</button>
          </div>
        </div>
      </div>`;
    }).join('');
    const files = withDayHeads(sortItems(filteredFiles(), false), (f) => {
      const key = `file:${f.id}`;
      return `<div class="mcard fade-in${isSel(key) ? ' sel' : ''}" data-file="${f.id}" data-row-key="${esc(key)}">
        <div class="mcard-head">
          <input type="checkbox" class="rowcheck" data-sel-file="${f.id}" data-name="${esc(f.name)}" ${isSel(key) ? 'checked' : ''}>
          <div class="mcard-main">
            <div class="mcard-name"><span class="ic">${UI.fileIcon(f.name)}</span> ${esc(f.name)}${lockBadge(f)}${updateBadge(f, false)}</div>
            <div class="mcard-sub">${UI.bytes(f.size)} · ${UI.date(f.createdAt)}</div>
            ${state.search.recent ? `<div class="mcard-sub">${uploaderLabel(f)}</div>` : ''}
            ${state.search.on ? `<div class="mcard-sub mcard-path" data-goto="${esc(f.folder || '/')}">📁 ${esc(prettyPath(f.folder))}</div>` : ''}
            ${tagChips(f.tags)}
          </div>
          ${favBtn(false, f.id, f.fav)}
          <span class="mcard-caret">▾</span>
        </div>
        <div class="mcard-body">
          <div class="mcard-info"><span class="k">수정</span> ${UI.date(f.updatedAt || f.createdAt)}</div>
          ${f.note ? `<div class="mcard-info"><span class="k">비고</span> ${esc(f.note)}</div>` : ''}
          <div class="mcard-acts">
            ${isStockAuditFile(f.name) ? `<button class="mbtn mbtn-primary" data-saopen="${f.id}" data-name="${esc(f.name)}">📊 재고조사 열기</button>` : ''}
            <button class="mbtn ${isStockAuditFile(f.name) ? '' : 'mbtn-primary'}" data-dl="${f.id}">⬇️ 다운로드</button>
            ${canPreview(f.name) ? `<button class="mbtn" data-preview="${f.id}">👁️ 미리보기</button>` : ''}
            <button class="mbtn" data-share="${f.id}">🔗 공유</button>
            <button class="mbtn" data-tags="${f.id}">🏷️ 태그</button>
            <button class="mbtn" data-note="${f.id}">📝 비고</button>
            <button class="mbtn" data-rename="${f.id}">✏️ 이름변경</button>
            <button class="mbtn mbtn-danger" data-del="${f.id}">🗑️ 삭제</button>
          </div>
        </div>
      </div>`;
    }, (label, n) => `<div class="day-head">${label} <span class="muted">· ${n}건</span></div>`);
    return `<div class="mlist fade-in">${folders}${files}</div>`;
  }

  function gridHTML() {
    const folders = sortItems(filteredFolders(), true).map((f) => `
      <div class="file-card fade-in${state.selected.has(`folder:${f.path}`) ? ' sel' : ''}" data-folder-card="${UI.escapeHtml(f.path)}" data-row-key="folder:${UI.escapeHtml(f.path)}" data-drop-folder="${UI.escapeHtml(f.path)}" draggable="true" title="더블클릭하여 열기">
        <div class="file-actions">
          <button class="icon-btn" data-fshare="${UI.escapeHtml(f.path)}" title="폴더 공유(읽기전용)">${UI.icon('link')}</button>
          <button class="icon-btn" data-freq="${UI.escapeHtml(f.path)}" title="업로드 요청 링크">${UI.icon('inbox')}</button>
          <button class="icon-btn" data-fedit="${UI.escapeHtml(f.path)}" title="폴더 설정">${UI.icon('gear')}</button>
          <button class="icon-btn" data-fnote="${UI.escapeHtml(f.path)}" title="비고">${UI.icon('note')}</button>
          <button class="icon-btn" data-fdel="${UI.escapeHtml(f.path)}" title="삭제">${UI.icon('trash')}</button>
        </div>
        ${favBtn(true, f.path, f.fav)}
        ${f.cover
          ? `<div class="file-ico folder-cover" data-thumb="${f.cover}">${f.icon || '📁'}</div>`
          : `<div class="file-ico${f.color ? ' tint' : ''}" style="${folderIcoStyle(f.color)}">${f.icon || '📁'}</div>`}
        <div class="file-name">${UI.escapeHtml(f.name)}${updateBadge(f, true)}</div>
        <div class="file-meta num">${UI.bytes(f.size)} · ${f.createdAt ? UI.date(f.createdAt) : '폴더'}</div>
        ${f.note ? `<div class="file-note" title="${UI.escapeHtml(f.note)}">📝 ${UI.escapeHtml(f.note)}</div>` : ''}
      </div>`).join('');
    const files = withDayHeads(sortItems(filteredFiles(), false), (f) => `
      <div class="file-card fade-in${state.selected.has(`file:${f.id}`) ? ' sel' : ''}" data-file="${f.id}" data-row-key="file:${f.id}" draggable="true">
        <div class="file-actions">
          ${canPreview(f.name) ? `<button class="icon-btn" data-preview="${f.id}" title="미리보기">${UI.icon('eye')}</button>` : ''}
          <button class="icon-btn" data-share="${f.id}" title="공유링크">${UI.icon('link')}</button>
          <button class="icon-btn" data-tags="${f.id}" title="태그">${UI.icon('tag')}</button>
          <button class="icon-btn" data-note="${f.id}" title="비고">${UI.icon('note')}</button>
          <button class="icon-btn" data-rename="${f.id}" title="이름변경">${UI.icon('pencil')}</button>
          <button class="icon-btn" data-dl="${f.id}" title="다운로드">${UI.icon('download')}</button>
          <button class="icon-btn" data-del="${f.id}" title="삭제">${UI.icon('trash')}</button>
        </div>
        ${favBtn(false, f.id, f.fav)}
        <div class="file-ico${isImage(f.name) ? ' thumb' : ''}"${isImage(f.name) ? ` data-thumb="${f.id}"` : ''}>${isImage(f.name) ? '🖼️' : UI.fileIcon(f.name)}</div>
        <div class="file-name">${UI.escapeHtml(f.name)}${lockBadge(f)}${updateBadge(f, false)}</div>
        <div class="file-meta num">${UI.bytes(f.size)} · ${UI.date(f.createdAt)}</div>
        ${state.search.recent ? `<div class="file-meta up-by-g">${uploaderLabel(f)}</div>` : ''}
        ${tagChips(f.tags)}
        ${f.note ? `<div class="file-note" title="${UI.escapeHtml(f.note)}">📝 ${UI.escapeHtml(f.note)}</div>` : ''}
      </div>`, (label, n) => `<div class="day-head">${label} <span class="muted">· ${n}건</span></div>`);
    return `<div class="file-grid">${folders}${files}</div>`;
  }

  // 파일 폴더 경로를 보기 좋게 (홈 / 세그먼트 › ...)
  const prettyPath = (folder) => (!folder || folder === '/') ? '🏠 홈' : folder.split('/').filter(Boolean).join(' › ');
  // 목록용 짧은 날짜: 2026.07.09 → 26.07.09
  const sdate = (iso) => { const s = UI.date(iso); return s ? s.replace(/^20/, '') : s; };
  // 목록 날짜셀: 날짜(년월일) 아래에 작게 오전/오후 시:분
  const sdt = (iso) => { if (!iso) return '—'; const d = new Date(iso); const p = (x) => String(x).padStart(2, '0'); const h = d.getHours(); const ap = h < 12 ? '오전' : '오후'; const h12 = h % 12 || 12; return `${sdate(iso)}<span class="cell-time">${ap} ${p(h12)}:${p(d.getMinutes())}</span>`; };

  // 파일명 기반 폴더 추천: 파일명 속 지점명(영업점) + 날짜(YYYYMMDD/YYYY-MM 등)와 매칭되는 폴더를 경로째 추천
  function recommendFolders(fileItems) {
    const folders = (state.treeFolders || []).filter((p) => p && p !== '/');
    const core = (s) => String(s || '').replace(/\s+/g, '').replace(/점$/, ''); // 공백·끝 '점' 제거
    const branchCores = (state.branches || []).map((b) => core(b.name)).filter((c) => c.length >= 2);
    const score = new Map();
    for (const it of fileItems) {
      const name = String(it.name || '');
      const nameC = core(name);
      // 장소 토큰: 등록 지점(코어 매칭) + 파일명 선두 토큰(날짜·구분자 앞) — '~점' 유무/미등록 대응
      const places = new Set(branchCores.filter((bc) => nameC.includes(bc)));
      const leadC = core((name.split(/[_\-\s]|20\d{2}/)[0] || ''));
      if (leadC.length >= 2) places.add(leadC);
      const dm = name.match(/(20\d{2})[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])/);
      const ymd = dm ? dm[1] + dm[2] + dm[3] : null;   // 20251021
      const ym = dm ? dm[1] + dm[2] : null;            // 202510
      const yr = dm ? dm[1] : null;                    // 2025
      if (!places.size && !ymd) continue;
      for (const p of folders) {
        const pc = core(p);
        const placeHit = [...places].some((pl) => pc.includes(pl));
        const pdates = p.match(/20\d{6}/g) || [];        // 폴더 속 8자리 날짜들
        const dateHit = ymd && pdates.includes(ymd);
        const monthHit = ym && pdates.some((d) => d.slice(0, 6) === ym);
        let s = 0;
        if (placeHit) {                                  // 지점 맞으면 후보. 날짜/월/연도로 우선순위(동점 방지)
          s = 6;
          if (dateHit) s += 5;
          else if (monthHit) s += 3;
          else if (yr && p.includes(yr)) s += 2;         // 같은 연도 폴더 우선 → 다른 연도(2021~) 폴더에 안 밀림
        } else if (dateHit) { s = 6; }                   // 지점 못 맞춰도 '날짜 완전일치'면 후보
        // 지점도 없고 날짜 완전일치도 아니면(월만 일치 등) 추천 안 함 → 노이즈 차단
        if (s > 0) score.set(p, (score.get(p) || 0) + s);
      }
    }
    return [...score.entries()].filter(([, s]) => s >= 6).sort((a, b) => b[1] - a[1]).slice(0, 6).map((e) => e[0]);
  }

  // 추천 업로드: 파일 선택 → 파일명으로 폴더 추천 → 파일별 대상 확인/수정 후 업로드
  function pickForSmartUpload() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = (state.allowedExt || []).map((e) => '.' + e).join(','); inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => { const files = [...inp.files]; inp.remove(); if (files.length) smartUpload(files); });
    inp.click();
  }
  function smartUpload(files) {
    const esc = UI.escapeHtml;
    const recs = recommendFolders(files.map((f) => ({ name: f.name })));
    let dest = recs[0] || state.folder;
    const picked = () => (dest === '/' ? '🏠 홈(최상위)' : dest);
    const label = files.length === 1 ? esc(files[0].name) : `${files.length}개 파일`;
    const m = UI.modal(`<h3>🧭 추천 업로드</h3>
      <p class="muted" style="font-size:13px;margin-bottom:8px">${label} → 올릴 폴더를 선택하세요. (파일명으로 추천)</p>
      <div class="rec-box" id="rec-box"></div>
      <div class="folder-picker" id="picker"></div>
      <div class="picked-bar">업로드 위치: <b id="picked">${esc(picked())}</b></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">여기로 업로드</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    const openSet = pathChain(dest);
    function drawPicker() {
      const rootNode = buildTreeNodes(state.treeFolders);
      const render = (node, depth) => {
        const kids = Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        const hasKids = kids.length > 0;
        const isOpen = openSet.has(node.path);
        const sel = node.path === dest ? ' sel' : '';
        const caret = hasKids ? `<span class="pk-caret ${isOpen ? 'open' : ''}" data-tog="${esc(node.path)}">▸</span>` : '<span class="pk-caret-empty"></span>';
        let html = `<div class="pick-row${sel}" data-path="${esc(node.path)}" style="padding-left:${4 + depth * 16}px">${caret}<span class="pk-ic">${depth === 0 ? '🏠' : '📁'}</span><span class="pk-name">${esc(node.name)}</span></div>`;
        if (hasKids && isOpen) for (const k of kids) html += render(k, depth + 1);
        return html;
      };
      const box = m.q('#picker'); box.innerHTML = render(rootNode, 0);
      box.querySelectorAll('.pk-caret[data-tog]').forEach((c) => c.addEventListener('click', (e) => { e.stopPropagation(); const p = c.dataset.tog; if (openSet.has(p)) openSet.delete(p); else openSet.add(p); drawPicker(); }));
      box.querySelectorAll('.pick-row').forEach((r) => r.addEventListener('click', () => { dest = r.dataset.path; m.q('#picked').textContent = picked(); drawPicker(); }));
    }
    drawPicker();
    if (recs.length) {
      m.q('#rec-box').innerHTML = `<div class="rec-title">📂 파일명 기반 추천 위치 <span class="muted">(눌러서 선택)</span></div>`
        + recs.map((p) => `<button type="button" class="rec-row" data-rec="${esc(p)}"><span class="pk-ic">📁</span><span class="rec-path">${esc(prettyPath(p))}</span></button>`).join('');
      m.q('#rec-box').querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', () => {
        dest = b.dataset.rec; m.q('#picked').textContent = picked();
        for (const seg of pathChain(dest)) openSet.add(seg);
        drawPicker();
      }));
    }
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => {
      m.close();
      UI.toast(`${files.length}개 업로드 중… (백그라운드)`, 'info');
      try {
        const { sent, rejected } = await uploadInBatches([...files].map((f) => ({ file: f })), dest, state.ownerId,
          (done, total) => UI.toast(`업로드 중… ${done}/${total}`, 'info'));
        UI.toast(`업로드 완료 ✅ ${sent - rejected}개${rejected ? ` · ${rejected}개 차단` : ''}`, rejected ? 'error' : 'success');
      }
      catch (err) { UI.toast('업로드 실패: ' + err.message, 'error'); }
      loadAll();
    });
  }

  function listHTML() {
    const isSel = (key) => state.selected.has(key);
    const folders = sortItems(filteredFolders(), true).map((f) => {
      const key = `folder:${f.path}`;
      const par = f.path.replace(/\/[^/]*$/, '') || '/';
      return `<tr data-folder-row="${UI.escapeHtml(f.path)}" data-row-key="${UI.escapeHtml(key)}" data-drop-folder="${UI.escapeHtml(f.path)}" draggable="true" class="${isSel(key) ? 'sel' : ''}">
        <td><input type="checkbox" class="rowcheck" data-sel-folder="${UI.escapeHtml(f.path)}" data-name="${UI.escapeHtml(f.name)}" ${isSel(key) ? 'checked' : ''}></td>
        <td class="open-cell name-cell" data-open="${UI.escapeHtml(f.path)}" title="더블클릭하여 열기">${favBtn(true, f.path, f.fav)}<span class="ic${f.color ? ' tint' : ''}" style="${folderIcoStyle(f.color)}">${f.icon || '📁'}</span> ${UI.escapeHtml(f.name)}${updateBadge(f, true)}</td>
        <td class="path-cell" data-goto="${UI.escapeHtml(par)}" title="${UI.escapeHtml(par)}">${UI.escapeHtml(prettyPath(par))}</td>
        <td class="num muted size-cell" data-label="크기">${UI.bytes(f.size)}${sizeBar(f.size)}</td>
        <td class="num muted" data-label="등록">${sdt(f.createdAt)}</td>
        <td class="num muted" data-label="수정">${sdt(f.noteUpdatedAt)}</td>
        <td class="note-cell" data-fnote="${UI.escapeHtml(f.path)}" title="클릭하여 비고 편집">${f.note ? UI.escapeHtml(f.note) : '<span class="muted">+ 비고</span>'}</td>
        <td class="row-actions"><button class="icon-btn" data-fshare="${UI.escapeHtml(f.path)}" title="폴더 공유(읽기전용)">${UI.icon('link')}</button><button class="icon-btn" data-freq="${UI.escapeHtml(f.path)}" title="업로드 요청 링크">${UI.icon('inbox')}</button><button class="icon-btn" data-fedit="${UI.escapeHtml(f.path)}" title="폴더 설정">${UI.icon('gear')}</button></td>
      </tr>`;
    }).join('');
    const files = withDayHeads(sortItems(filteredFiles(), false), (f) => {
      const key = `file:${f.id}`;
      return `<tr data-file="${f.id}" data-row-key="${UI.escapeHtml(key)}" draggable="true" class="${isSel(key) ? 'sel' : ''}">
        <td><input type="checkbox" class="rowcheck" data-sel-file="${f.id}" data-name="${UI.escapeHtml(f.name)}" ${isSel(key) ? 'checked' : ''}></td>
        <td class="name-cell">${favBtn(false, f.id, f.fav)}<span class="ic">${UI.fileIcon(f.name)}</span> ${UI.escapeHtml(f.name)}${lockBadge(f)}${updateBadge(f, false)}${tagChips(f.tags)}${upBy(f)}</td>
        <td class="path-cell" data-goto="${UI.escapeHtml(f.folder || '/')}" title="${UI.escapeHtml(f.folder || '/')}">${UI.escapeHtml(prettyPath(f.folder))}</td>
        <td class="num muted size-cell" data-label="크기">${UI.bytes(f.size)}${sizeBar(f.size)}</td>
        <td class="num muted" data-label="등록">${sdt(f.createdAt)}</td>
        <td class="num muted" data-label="수정">${sdt(f.updatedAt || f.createdAt)}</td>
        <td class="note-cell" data-note="${f.id}" title="클릭하여 비고 편집">${f.note ? UI.escapeHtml(f.note) : '<span class="muted">+ 비고</span>'}</td>
        <td class="row-actions">${canPreview(f.name) ? `<button class="icon-btn" data-preview="${f.id}" title="미리보기">${UI.icon('eye')}</button>` : ''}<button class="icon-btn" data-share="${f.id}" title="공유">${UI.icon('link')}</button><button class="icon-btn" data-tags="${f.id}" title="태그">${UI.icon('tag')}</button><button class="icon-btn" data-dl="${f.id}" title="다운로드">${UI.icon('download')}</button></td>
      </tr>`;
    }, (label, n) => `<tr class="day-row"><td colspan="8">${label} <span class="muted">· ${n}건</span></td></tr>`);
    const th = (key, label, style = '') => `<th class="sortable${state.sort.key === key ? ' sorted' : ''}" data-sort="${key}"${style ? ` style="${style}"` : ''}>${label}${sortArrow(key)}</th>`;
    const vf = filteredFiles(); const vfo = filteredFolders();
    const total = vfo.length + vf.length;
    const allSel = total > 0 && vfo.every((f) => isSel(`folder:${f.path}`)) && vf.every((f) => isSel(`file:${f.id}`));
    return `<div class="table-wrap fade-in"><table class="filetable">
      <thead><tr><th style="width:3%"><input type="checkbox" id="check-all" title="전체선택/해제" ${allSel ? 'checked' : ''}></th>${th('name', '이름', 'width:31%')}<th class="path-col">경로</th>${th('size', '크기', 'width:6%')}${th('createdAt', '등록일', 'width:6%')}${th('updatedAt', '수정일', 'width:6%')}${th('note', '비고', 'width:10%')}<th style="width:12%"></th></tr></thead>
      <tbody>${folders}${files}</tbody></table></div>`;
  }

  function wireContent() {
    document.getElementById('exit-imp')?.addEventListener('click', resetToOwn);
    document.querySelectorAll('.viewtoggle .vt').forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.view; localStorage.setItem('bj_view', state.view); state.selected.clear(); renderContent(); }));
    const input = document.getElementById('file-input');
    document.getElementById('upload-btn').addEventListener('click', () => input.click());
    input.addEventListener('change', () => { if (input.files.length) uploadFiles(input.files); input.value = ''; });
    // 촬영은 모바일 하단 ⬆️ 시트에서만(PC에선 미사용). cam-input 자체는 시트가 재사용하므로 유지.
    const cam = document.getElementById('cam-input');
    cam.addEventListener('change', () => { if (cam.files.length) cameraReviewModal([...cam.files]); cam.value = ''; });
    document.getElementById('smart-btn')?.addEventListener('click', pickForSmartUpload);
    document.getElementById('new-folder').addEventListener('click', newFolderModal);
    document.getElementById('tpl-btn')?.addEventListener('click', templateModal);
    document.getElementById('refresh-btn')?.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true; b.classList.add('spinning');
      try { if (state.search.recent) await openRecent(state.search.recent.days); else await loadAll(); scrollListTop(); UI.toast('목록을 새로고침했습니다', 'success'); }
      catch { UI.toast('새로고침 실패', 'error'); }
      finally { b.disabled = false; b.classList.remove('spinning'); }
    });
    document.getElementById('nav-back').addEventListener('click', navBack);
    document.getElementById('nav-fwd').addEventListener('click', navForward);
    document.getElementById('nav-up').addEventListener('click', navUp);
    document.getElementById('usage-report').addEventListener('click', usageReportModal);
    const sf = document.getElementById('searchform'), si = document.getElementById('search-input');
    si.value = state.search.recent ? '' : state.search.q;   // 최근 업로드는 검색어가 아님
    sf.addEventListener('submit', (e) => { e.preventDefault(); doSearch(si.value); });
    document.getElementById('search-exit')?.addEventListener('click', clearSearch);
    document.getElementById('recent-btn')?.addEventListener('click', () => (state.search.recent ? clearSearch() : openRecent(state.recentDays || 7)));
    document.querySelectorAll('[data-rdays]').forEach((b) => b.addEventListener('click', () => openRecent(Number(b.dataset.rdays))));
    document.querySelectorAll('[data-rby]').forEach((b) => b.addEventListener('click', () => {
      state.search.recent.by = b.dataset.rby; state.selected.clear(); state.anchor = null; renderContent();
    }));
    // 확장자 필터
    const efb = document.getElementById('extfilter-btn'), panel = document.getElementById('extfilter-panel');
    efb.addEventListener('click', (e) => { e.stopPropagation(); if (panel.classList.contains('hidden')) buildExtFilterPanel(); panel.classList.toggle('hidden'); });
    // 바깥 클릭 시 패널 닫기 핸들러는 setupGlobal 에서 '한 번만' 위임 등록(렌더마다 누적 방지)
  }

  // ── 확장자·즐겨찾기·태그 필터 ──────────────────────────
  const extOf = (name) => (name.split('.').pop() || '').toLowerCase();
  function filteredFiles() {
    if (state.foldersOnly) return [];
    let out = state.files;
    if (state.extFilter.size) out = out.filter((f) => state.extFilter.has(extOf(f.name)));
    if (state.favOnly) out = out.filter((f) => f.fav);
    if (state.tagFilter) out = out.filter((f) => (f.tags || []).some((t) => String(t.id) === String(state.tagFilter)));
    if (state.search.recent && state.search.recent.by) out = out.filter((f) => uploaderKey(f) === state.search.recent.by);
    return out;
  }
  // 폴더도 즐겨찾기 필터 반영(태그는 파일 전용)
  function filteredFolders() {
    let out = state.folders;
    if (state.favOnly) out = out.filter((f) => f.fav);
    if (state.tagFilter) out = []; // 태그로 필터 시 폴더는 숨김
    return out;
  }
  const filterActive = () => state.extFilter.size > 0 || state.foldersOnly || state.favOnly || !!state.tagFilter;
  function updateExtCount() {
    const c = document.getElementById('extfilter-count'), b = document.getElementById('extfilter-btn');
    const extra = [state.favOnly ? '⭐' : '', state.tagFilter ? '🏷️' : ''].filter(Boolean).join('');
    if (c) c.textContent = state.foldersOnly ? ' (폴더)' : ((state.extFilter.size || extra) ? ` (${extra}${state.extFilter.size || ''})` : '');
    if (b) b.classList.toggle('on', filterActive());
  }
  function buildExtFilterPanel() {
    const panel = document.getElementById('extfilter-panel'); if (!panel) return;
    const chips = state.allowedExt.map((e) => `<label class="ext-chip${state.extFilter.has(e) ? ' on' : ''}"><input type="checkbox" value="${e}" ${state.extFilter.has(e) ? 'checked' : ''}><span class="ei">${UI.extIcon(e)}</span> .${UI.escapeHtml(e)}</label>`).join('');
    const tagChipsHtml = state.tags.length
      ? state.tags.map((t) => `<label class="ext-chip tagf${String(state.tagFilter) === String(t.id) ? ' on' : ''}" data-tagf="${t.id}"><span class="ei" style="color:${UI.escapeHtml(t.color)}">●</span> ${UI.escapeHtml(t.name)}</label>`).join('')
      : '<span class="muted" style="font-size:12px">태그가 없습니다.</span>';
    panel.innerHTML = `<div class="ext-panel-head"><b>보기 필터</b><button class="btn btn-sm btn-ghost" id="ext-clear">전체 해제</button></div>
      <label class="ext-chip only-folders${state.foldersOnly ? ' on' : ''}" style="margin-bottom:6px"><input type="checkbox" id="only-folders" ${state.foldersOnly ? 'checked' : ''}><span class="ei">📁</span> 폴더만 보기</label>
      <label class="ext-chip only-folders${state.favOnly ? ' on' : ''}" style="margin-bottom:8px"><input type="checkbox" id="fav-only" ${state.favOnly ? 'checked' : ''}><span class="ei">⭐</span> 즐겨찾기만</label>
      <div class="ext-chip-grid"${state.foldersOnly ? ' style="opacity:.4;pointer-events:none"' : ''}>${chips || '<span class="muted">허용 확장자가 없습니다.</span>'}</div>
      <div class="ext-panel-head" style="margin-top:10px"><b>태그</b><button class="btn btn-sm btn-ghost" id="tag-manage">관리</button></div>
      <div class="ext-chip-grid"${state.foldersOnly ? ' style="opacity:.4;pointer-events:none"' : ''}>${tagChipsHtml}</div>
      <button class="btn btn-sm btn-secondary" id="adv-search" style="width:100%;margin-top:10px">🔎 고급 검색(기간·크기)</button>`;
    panel.querySelector('#only-folders').addEventListener('change', (e) => { state.foldersOnly = e.target.checked; state.selected.clear(); state.anchor = null; buildExtFilterPanel(); updateExtCount(); renderListing(); });
    panel.querySelector('#fav-only').addEventListener('change', (e) => { state.favOnly = e.target.checked; state.selected.clear(); state.anchor = null; buildExtFilterPanel(); updateExtCount(); renderListing(); });
    panel.querySelectorAll('.ext-chip-grid input[type=checkbox]').forEach((c) => c.addEventListener('change', () => {
      if (c.checked) state.extFilter.add(c.value); else state.extFilter.delete(c.value);
      c.closest('.ext-chip').classList.toggle('on', c.checked);
      state.selected.clear(); state.anchor = null; updateExtCount(); renderListing();
    }));
    panel.querySelectorAll('[data-tagf]').forEach((el) => el.addEventListener('click', () => {
      state.tagFilter = String(state.tagFilter) === el.dataset.tagf ? null : el.dataset.tagf;
      state.selected.clear(); state.anchor = null; buildExtFilterPanel(); updateExtCount(); renderListing();
    }));
    panel.querySelector('#tag-manage')?.addEventListener('click', () => { panel.classList.add('hidden'); tagManageModal(); });
    panel.querySelector('#adv-search')?.addEventListener('click', () => { panel.classList.add('hidden'); advancedSearchModal(); });
    panel.querySelector('#ext-clear')?.addEventListener('click', () => { state.extFilter.clear(); state.foldersOnly = false; state.favOnly = false; state.tagFilter = null; buildExtFilterPanel(); updateExtCount(); state.selected.clear(); renderListing(); });
  }

  // ── 이름 검색 ──────────────────────────
  function doSearch(q) {
    q = (q || '').trim();
    if (!q) { if (state.search.on) clearSearch(); return; }
    API.search(q, state.ownerId).then((r) => {
      if (!state.search.on) histPush('search');   // 뒤로가기 → 검색 나가기
      state.search = { on: true, q };
      state.folders = r.folders || []; state.files = r.files || [];
      state.selected.clear(); state.anchor = null; renderContent();
    }).catch((e) => UI.toast(e.message, 'error'));
  }
  function leaveSearchState() {
    if (state.search.recent && state.search.recent.prevSort) state.sort = state.search.recent.prevSort;   // 최근 업로드가 바꾼 정렬 되돌리기
    state.search = { on: false, q: '' };
  }
  function clearSearch() { leaveSearchState(); loadFiles(); }

  // ── 최근 업로드 (이 웹하드의 모든 폴더 · 최신순) ──────────
  // 폴더 나무로만 보면 '최근에 뭐가 올라왔지'를 폴더마다 열어 봐야 했다. 검색 결과 화면을 그대로 쓰고
  // (경로를 누르면 그 폴더로) 날짜별로 묶어, 누가 · 어떤 경로로 올렸는지와 함께 보여 준다.
  const RECENT_DAYS = [[0, '오늘'], [7, '7일'], [30, '30일'], [90, '90일']];
  // 올린 사람 — 계정이면 이름, 아니면 경로(외부 링크 · 재고조사 보고서 …), 둘 다 없으면 기록 없음(이 기능 전 · 외부 업로드)
  const NO_UPLOADER = '__none';   // '전체'(빈 값)와 겹치지 않게
  const uploaderKey = (f) => f.uploaderName || f.uploadVia || NO_UPLOADER;
  function uploaderLabel(f) {
    if (f.uploaderName) return `👤 ${UI.escapeHtml(f.uploaderName)}${f.uploadVia ? ` · ${UI.escapeHtml(f.uploadVia)}` : ''}`;
    if (f.uploadVia) return `🔗 ${UI.escapeHtml(f.uploadVia)}`;
    return '<span class="muted">👤 기록 없음</span>';
  }
  const upBy = (f) => (state.search.recent ? `<span class="up-by">${uploaderLabel(f)}</span>` : '');
  async function openRecent(days) {
    const d = RECENT_DAYS.some(([v]) => v === days) ? days : 7;
    let r;
    try { r = await API.recentUploads(d, state.ownerId); }
    catch (e) { UI.toast(e.message, 'error'); return; }
    if (!state.search.on) histPush('recent');                       // 뒤로가기 → 최근 업로드 나가기
    const prev = state.search.recent ? state.search.recent.prevSort : (state.search.on ? null : { ...state.sort });
    const by = state.search.recent && state.search.recent.days === d ? state.search.recent.by : '';
    state.recentDays = d;
    state.search = { on: true, q: '최근 업로드', recent: { days: d, by, prevSort: prev || { key: 'name', dir: 'asc' }, truncated: !!r.truncated } };
    state.sort = { key: 'createdAt', dir: 'desc' };
    state.folders = []; state.files = r.files || [];
    if (by && !state.files.some((f) => uploaderKey(f) === by)) state.search.recent.by = '';
    state.selected.clear(); state.anchor = null; renderContent(); scrollListTop();
  }
  function recentBannerHTML() {
    const rc = state.search.recent, esc = UI.escapeHtml;
    const counts = new Map();
    for (const f of state.files) { const k = uploaderKey(f); counts.set(k, (counts.get(k) || 0) + 1); }
    const who = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const shown = filteredFiles().length;
    const chip = (k, label, n) => `<button type="button" class="rc-chip${rc.by === k ? ' on' : ''}" data-rby="${esc(k)}">${label} <span class="num">${n}</span></button>`;
    return `<div class="search-banner recent-banner">
      <div class="rb-top">🕒 <b>최근 업로드</b>
        <span class="rb-days">${RECENT_DAYS.map(([v, l]) => `<button type="button" class="rc-chip${rc.days === v ? ' on' : ''}" data-rdays="${v}">${l}</button>`).join('')}</span>
        <span class="muted">${rc.by ? `${shown}건 / ` : ''}${state.files.length}건${rc.truncated ? ' · 최근 500건까지만' : ''}</span>
        <div style="flex:1"></div><button class="btn btn-sm btn-ghost" id="search-exit">✕ 나가기</button></div>
      ${who.length > 1 ? `<div class="rb-who"><span class="muted">올린 사람</span>${chip('', '전체', state.files.length)}${who.map(([k, n]) => chip(k, k === NO_UPLOADER ? '기록 없음' : esc(k), n)).join('')}</div>` : ''}
    </div>`;
  }
  // 날짜 묶음 머리 — 최근 업로드에서 등록일 내림차순일 때만
  const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  function dayLabel(iso) {
    const d = new Date(iso), t = new Date(), y = new Date(Date.now() - 86400000);
    const md = `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`;
    return dayKey(iso) === dayKey(t) ? `오늘 · ${md}` : dayKey(iso) === dayKey(y) ? `어제 · ${md}` : md;
  }
  // files(정렬된 것)에서 날짜가 바뀌는 자리마다 head(라벨, 건수)를 끼워 HTML 을 만든다
  function withDayHeads(files, row, head) {
    const grouping = state.search.recent && state.sort.key === 'createdAt';
    if (!grouping) return files.map(row).join('');
    const counts = new Map(); for (const f of files) { const k = dayKey(f.createdAt); counts.set(k, (counts.get(k) || 0) + 1); }
    let last = null, out = '';
    for (const f of files) { const k = dayKey(f.createdAt); if (k !== last) { out += head(dayLabel(f.createdAt), counts.get(k)); last = k; } out += row(f); }
    return out;
  }

  // ── 폴더 이동(히스토리 · 트리 동기화) ──────────────
  function normFolder(p) { if (!p || p === '/') return '/'; return '/' + String(p).split('/').filter(Boolean).join('/'); }
  function pathChain(folder) { const s = new Set(['/']); let acc = ''; for (const p of folder.split('/').filter(Boolean)) { acc += '/' + p; s.add(acc); } return s; }
  function syncTreeToFolder() { state.expanded = pathChain(state.folder); } // 현재 위치의 경로만 펼침
  // 목록 맨 위로. 페이지 전체(창)가 스크롤되는 화면과 목록 칸(#view)이 스크롤되는 화면 둘 다 올린다.
  function scrollListTop() { window.scrollTo(0, 0); const v = document.getElementById('view'); if (v) v.scrollTop = 0; }
  function goTo(path, record = true) {
    path = normFolder(path);
    if (record) { const n = state.nav; if (n.stack[n.idx] !== path) { n.stack = n.stack.slice(0, n.idx + 1); n.stack.push(path); n.idx = n.stack.length - 1; histPush(); } }
    if (state.folder === path) { syncTreeToFolder(); renderTree(); scrollListTop(); return; }
    // 다른 폴더로 가면 이전 폴더에서 내려가 있던 위치가 아니라 맨 위부터 보여 준다.
    //  목록이 그려진 뒤에 한 번 더 올린다(새 목록이 짧다가 길어지는 사이 브라우저가 위치를 붙잡는 경우).
    state.folder = path; syncTreeToFolder(); scrollListTop(); Promise.resolve(loadFiles()).then(scrollListTop, () => {}); renderTree();
    if (window.innerWidth <= 768 && document.getElementById('tree-sidebar')?.classList.contains('open')) toggleTree();
  }
  // ◀ · Backspace · 브라우저 뒤로가 같은 길로 간다: 폴더마다 브라우저 기록이 하나씩 있으니 기록을 한 칸 되돌리고,
  // 실제 이동은 popstate 가 한다(아래 setupBackTrap). 기록이 우리 것이 아니면(예전 탭 등) 앱 안에서만 이동.
  function navBack() {
    const n = state.nav; if (n.idx <= 0) return;
    if (history.state && history.state.bj) { history.back(); return; }
    n.idx--; goTo(n.stack[n.idx], false); histReplace();
  }
  function navForward() {
    const n = state.nav; if (n.idx >= n.stack.length - 1) return;
    n.idx++; goTo(n.stack[n.idx], false); histPush();   // ▶ 는 클릭이라 새 기록을 쌓는다(앞쪽 기록은 모달 항목이 섞일 수 있어 믿지 않음)
  }
  function navUp() { if (state.folder === '/') return; goTo(state.folder.slice(0, state.folder.lastIndexOf('/')) || '/'); }
  function resetNav() { state.nav = { stack: [state.folder || '/'], idx: 0 }; }
  function openFolder(path) { goTo(path); }

  // ── 브라우저 뒤로/앞으로 = 웹하드 안에서 이동 ──────────
  // 폴더를 옮길 때마다(검색 · 최근 업로드 · 계정 전환 포함) 브라우저 기록을 하나씩 쌓는다 → 뒤로가기가 백스페이스와 같이
  // 이전 폴더로 가고, 앞으로가기도 된다. 맨 아래에는 '바닥' 기록을 하나 두어, 홈에서 뒤로가기는 "한 번 더 누르면 나갑니다".
  //
  // 예전엔 가드 기록 하나를 popstate 안에서 다시 쌓았다. 크롬(PC 포함)은 사용자 동작 없이 쌓은 기록을 뒤로가기에서
  // 건너뛰므로(history manipulation intervention) 두 번째 뒤로가기가 그 기록과 함께 사이트 밖(이전에 보던 다른 사이트)으로 나갔다.
  // 지금은 기록을 '클릭한 그 순간'에 쌓고, popstate 에서는 쌓지 않는다.
  //   기록 모양: { bj: 1, i: 폴더 기록 순번, f: 폴더, o: 보고 있는 계정(내 것이면 null), q?: 'search' | 'recent' }
  function histEntry(q) { const n = state.nav; return { bj: 1, i: n.idx, f: n.stack[n.idx] || state.folder || '/', o: state.ownerId ? String(state.ownerId) : null, ...(q ? { q } : {}) }; }
  function histPush(q) { if (!backHooked) return; try { history.pushState(histEntry(q), ''); } catch (_) {} }
  function histReplace(q) { if (!backHooked) return; try { history.replaceState(histEntry(q), ''); } catch (_) {} }
  function setupBackTrap() {
    if (backHooked) return; backHooked = true;
    // 지금 기록을 '바닥'으로 바꾸고, 첫 사용자 동작 때 지금 화면의 기록을 그 위에 쌓는다.
    // (로드 직후 바로 쌓으면 사용자 동작이 없어 크롬이 뒤로가기에서 건너뛴다)
    try { history.replaceState({ bjBase: 1 }, ''); } catch (_) {}
    const ensureEntry = () => {
      if (!state.user || document.querySelector('.modal-backdrop')) return;
      const h = history.state;
      if (h && h.bj) return;
      if (h && h.bjModal) histReplace();          // 닫힌 모달이 남긴 항목 위에 서 있으면 그 자리를 우리 것으로
      else { if (!h || !h.bjBase) { try { history.replaceState({ bjBase: 1 }, ''); } catch (_) {} } histPush(); }
    };
    ['pointerdown', 'touchstart', 'keydown', 'click'].forEach((ev) => window.addEventListener(ev, ensureEntry, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ensureEntry(); });
    window.addEventListener('pageshow', ensureEntry);
    let exitArmed = false, exitTimer = null;
    window.addEventListener('popstate', (e) => {
      if (window.__bjModalHandledPop) return; // 모달은 common.js 가 처리(자체 히스토리 항목)
      if (!state.user) return; // 로그아웃 상태면 그냥 통과
      if (document.querySelector('.modal-backdrop')) return; // 안전망: 모달이 남아있으면 아무것도 안 함
      const h = e.state;
      if (h && h.bj) {
        exitArmed = false;
        const o = h.o || null, cur = state.ownerId ? String(state.ownerId) : null;
        if (o !== cur) { histGoOwner(o, h.f); return; }           // 다른 계정을 보던 기록 → 그 계정으로
        const n = state.nav;
        if (n.stack[h.i] === h.f) n.idx = h.i; else { n.stack = [h.f]; n.idx = 0; }
        if (state.selected && state.selected.size) { state.selected.clear(); }
        if (state.search.on && normFolder(h.f) === state.folder) { clearSearch(); return; }   // 검색 · 최근 업로드에서 뒤로 → 그 폴더로
        goTo(h.f, false);
        return;
      }
      if (h && h.bjBase) {
        // 바닥까지 내려옴 = 홈에서 더 갈 데가 없음. 한 번 더 누르면 실제로 나간다.
        // 그 사이 화면을 누르면(ensureEntry) 지금 화면의 기록이 다시 쌓여 다시 안전해진다.
        if (state.search.on) clearSearch();
        if (state.folder !== '/') goTo('/', false);
        if (!exitArmed) { exitArmed = true; UI.toast('뒤로가기를 한 번 더 누르면 나갑니다', 'info'); clearTimeout(exitTimer); exitTimer = setTimeout(() => { exitArmed = false; }, 2000); }
        return;
      }
      // 닫힌 모달이 남긴 항목 등 우리 것이 아닌 기록 → 지금 화면 그대로, 그 자리를 우리 것으로
      histReplace();
    });
  }
  // 다른 계정을 보던 기록으로 돌아감 — 기록을 새로 쌓지 않고 그 계정 · 그 폴더로
  async function histGoOwner(o, folder) {
    const a = o ? (state.accounts || []).find((x) => String(x.id) === o) : null;
    if (o && !a) { histReplace(); return; }                       // 이제 볼 수 없는 계정이면 지금 화면 그대로
    const ok = await switchTo(() => {
      state.ownerId = a ? a.id : null; state.ownerName = a ? a.displayName : null;
      const sw = document.getElementById('account-switcher'); if (sw) sw.value = a ? String(a.id) : '';
    }, true);
    if (!ok) { syncSwitcher(); histReplace(); return; }
    if (normFolder(folder) !== '/') goTo(folder, false);
    histReplace();
  }

  // ── 전역: 화면 어디든 드롭 업로드 · 백스페이스=폴더 뒤로 ──
  let globalsBound = false;
  function setupGlobal() {
    if (globalsBound) return; globalsBound = true;
    // 백그라운드로 갈 때(촬영·앱전환 등) 진행 중 재고조사 세션 시각을 갱신 → 돌아오면 항상 복원 창 안
    const touchSA = () => { try { const s = saSessionLoad(); if (s && !s.closed && Array.isArray(s.disc) && s.disc.length) saSessionSave({ at: Date.now() }); } catch (_) {} };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') touchSA(); });
    window.addEventListener('pagehide', touchSA);
    // 확장자 필터 패널: 바깥 클릭 시 닫기(위임 · 한 번만 등록 → 렌더마다 리스너 누적 방지)
    document.addEventListener('click', (e) => {
      const panel = document.getElementById('extfilter-panel');
      if (panel && !panel.classList.contains('hidden') && !e.target.closest('#extfilter')) panel.classList.add('hidden');
    });
    // U11 · 업로드가 진행 중이면 새로고침·창닫기 전에 브라우저 경고를 띄운다(전송이 끊기는 것을 방지)
    window.addEventListener('beforeunload', (e) => {
      if (!Xfer.uploading()) return;
      e.preventDefault(); e.returnValue = ''; return '';   // 문구는 브라우저가 정한다(커스텀 문구 불가)
    });
    let dragDepth = 0;
    const overlay = () => document.getElementById('drop-overlay');
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => { if (!state.user || !hasFiles(e)) return; e.preventDefault(); dragDepth++; overlay()?.classList.remove('hidden'); });
    window.addEventListener('dragover', (e) => { if (state.user && hasFiles(e)) e.preventDefault(); });
    window.addEventListener('dragleave', (e) => { if (!state.user || !hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) overlay()?.classList.add('hidden'); });
    window.addEventListener('drop', (e) => { if (!state.user || !hasFiles(e)) return; e.preventDefault(); dragDepth = 0; overlay()?.classList.add('hidden'); if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files); });
    document.addEventListener('keydown', (e) => {
      if (!state.user) return;
      const t = e.target;
      const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      const modalOpen = !!document.querySelector('.modal-backdrop');
      if (e.key === 'Backspace') { if (inField || modalOpen) return; e.preventDefault(); navBack(); return; } // 브라우저 뒤로가기 차단→폴더 뒤로
      if (inField || modalOpen || !document.getElementById('listing')) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); selectAllItems(); return; }
      if (e.key === 'Escape') { if (state.selected.size) { state.selected.clear(); applySelectionClasses(); } return; }
      if (e.key === 'Delete') { if (state.selected.size) { e.preventDefault(); bulkDelete(); } return; }
      if (e.key === 'F2') { if (state.selected.size === 1) { e.preventDefault(); const it = [...state.selected.values()][0]; inlineRename(it.type, it.type === 'file' ? it.id : it.path); } return; }
      if (e.key === 'Enter') {
        if (state.selected.size === 1) { const it = [...state.selected.values()][0]; if (it.type === 'folder') openFolder(it.path); else if (isStockAuditFile(it.name)) openStockAuditFile(it); else downloadFile(it.id); }
        return;
      }
      // U32 · 방향키/Home/End 로 목록 이동 (Shift = 범위 확장, Ctrl+Space = 개별 토글)
      if (document.body.classList.contains('pv-open')) return;   // 미리보기 열려 있으면 좌우는 미리보기 몫
      if (e.key === ' ' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); toggleCursorItem(); return; }
      const cols = gridCols();
      const step = { ArrowUp: -cols, ArrowDown: cols, ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step !== undefined) { e.preventDefault(); moveCursor(step, e.shiftKey); return; }
      if (e.key === 'Home') { e.preventDefault(); moveCursorTo(0, e.shiftKey); return; }
      if (e.key === 'End') { e.preventDefault(); moveCursorTo(orderedItems().length - 1, e.shiftKey); return; }
    });
  }

  // ── 선택 모델(클릭/Ctrl/Shift) · 드래그 이동 ──────────
  function orderedItems() {
    const fol = sortItems(filteredFolders(), true).map((f) => ({ key: `folder:${f.path}`, item: { type: 'folder', path: f.path, name: f.name } }));
    const fil = sortItems(filteredFiles(), false).map((f) => ({ key: `file:${f.id}`, item: { type: 'file', id: String(f.id), name: f.name } }));
    return [...fol, ...fil];
  }
  function applySelectionClasses() {
    document.querySelectorAll('#listing [data-row-key]').forEach((el) => {
      const on = state.selected.has(el.dataset.rowKey);
      el.classList.toggle('sel', on);
      el.classList.toggle('previewing', pvCurrentId != null && el.dataset.file != null && String(el.dataset.file) === String(pvCurrentId));
      el.classList.toggle('kbcursor', state.cursor === el.dataset.rowKey);   // U32 키보드 커서 표시
      const cb = el.querySelector('.rowcheck'); if (cb) cb.checked = on;
    });
    const all = document.getElementById('check-all');
    if (all) { const o = orderedItems(); all.checked = o.length > 0 && o.every((x) => state.selected.has(x.key)); }
    updateSelbar();
  }
  function selectAllItems() { state.selected.clear(); orderedItems().forEach((o) => state.selected.set(o.key, o.item)); applySelectionClasses(); }

  // ── U32 · 키보드 커서 이동 ──────────
  // 그리드 뷰는 실제 렌더된 열 수만큼 위/아래로 뛴다. 리스트/모바일 카드는 1행씩.
  function gridCols() {
    const g = document.querySelector('#listing .file-grid');
    if (!g) return 1;
    const n = getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length;
    return Math.max(1, n);
  }
  function cursorIndex(order) {
    if (state.cursor) { const i = order.findIndex((o) => o.key === state.cursor); if (i >= 0) return i; }
    if (state.anchor) { const i = order.findIndex((o) => o.key === state.anchor); if (i >= 0) return i; }
    const last = [...state.selected.keys()].pop();
    if (last) { const i = order.findIndex((o) => o.key === last); if (i >= 0) return i; }
    return -1;
  }
  function moveCursor(delta, extend) {
    const order = orderedItems(); if (!order.length) return;
    const cur = cursorIndex(order);
    moveCursorTo(cur < 0 ? (delta > 0 ? 0 : order.length - 1) : cur + delta, extend, order);
  }
  function moveCursorTo(idx, extend, order) {
    order = order || orderedItems(); if (!order.length) return;
    const i = Math.max(0, Math.min(order.length - 1, idx));
    if (extend && state.anchor) {
      const a = order.findIndex((o) => o.key === state.anchor);
      if (a >= 0) {
        state.selected.clear();
        const [lo, hi] = a < i ? [a, i] : [i, a];
        for (let k = lo; k <= hi; k++) state.selected.set(order[k].key, order[k].item);
      }
    } else { state.selected.clear(); state.selected.set(order[i].key, order[i].item); state.anchor = order[i].key; }
    state.cursor = order[i].key;
    applySelectionClasses(); scrollRowIntoView(order[i].key);
  }
  function toggleCursorItem() {
    const order = orderedItems(); const i = cursorIndex(order); if (i < 0) return;
    const o = order[i];
    if (state.selected.has(o.key)) state.selected.delete(o.key); else state.selected.set(o.key, o.item);
    applySelectionClasses();
  }
  function scrollRowIntoView(key) {
    const el = document.querySelector(`#listing [data-row-key="${CSS.escape(key)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function selectClick(e, key, item) {
    const order = orderedItems();
    if (e.shiftKey && state.anchor) {
      const ia = order.findIndex((o) => o.key === state.anchor), ib = order.findIndex((o) => o.key === key);
      if (ia >= 0 && ib >= 0) { state.selected.clear(); const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]; for (let i = lo; i <= hi; i++) state.selected.set(order[i].key, order[i].item); }
    } else if (e.ctrlKey || e.metaKey) {
      if (state.selected.has(key)) state.selected.delete(key); else state.selected.set(key, item);
      state.anchor = key;
    } else { state.selected.clear(); state.selected.set(key, item); state.anchor = key; }
    state.cursor = key;
    applySelectionClasses();
  }
  function moveDraggedTo(targetPath) {
    const items = state.drag || []; state.drag = null;
    if (!items.length) return;
    const files = items.filter((i) => i.type === 'file'), folders = items.filter((i) => i.type === 'folder');
    if (folders.some((fo) => targetPath === fo.path || targetPath.startsWith(fo.path + '/'))) return UI.toast('폴더를 자기 자신/하위로 옮길 수 없습니다', 'error');
    (async () => {
      try {
        let lockedMoved = 0;
        if (files.length) { const r = await API.bulkMove(files.map((f) => f.id), targetPath); lockedMoved = r.locked || 0; }
        for (const fo of folders) { const target = (targetPath === '/' ? '' : targetPath) + '/' + fo.name; if (target !== fo.path) await API.renameFolder(fo.path, target, state.ownerId); }
        UI.toast(lockedMoved ? `이동 완료 · 잠긴 ${lockedMoved}개는 그대로 뒀습니다 🔒` : '이동 완료', lockedMoved ? 'info' : 'success'); loadAll();
      } catch (err) { UI.toast(err.message, 'error'); }
    })();
  }

  function wireListing() {
    const box = document.getElementById('listing');
    const actionSel = '.file-actions, .row-actions, .rowcheck, button, a, input';
    // 모바일 아코디언 카드: 헤더 탭 = 펼치기/접기 (선택은 체크박스, 열기/다운로드는 버튼)
    box.querySelectorAll('.mcard').forEach((el) => {
      el.querySelector('.mcard-head').addEventListener('click', (e) => {
        if (e.target.closest('.rowcheck, button, a')) return;
        el.classList.toggle('expanded');
      });
    });
    box.querySelectorAll('button[data-open]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); openFolder(el.dataset.open); }));
    // 항목: 클릭=선택, 더블클릭=열기/다운로드, 드래그=이동 (모바일 카드는 위에서 별도 처리)
    box.querySelectorAll('[data-row-key]').forEach((el) => {
      if (el.classList.contains('mcard')) return;
      const key = el.dataset.rowKey; const isFolder = key.startsWith('folder:');
      const found = isFolder ? state.folders.find((f) => `folder:${f.path}` === key) : state.files.find((f) => `file:${f.id}` === key);
      const item = isFolder ? { type: 'folder', path: key.slice(7), name: found ? found.name : '' } : { type: 'file', id: key.slice(5), name: found ? found.name : '' };
      el.addEventListener('click', (e) => { if (e.target.closest(actionSel)) return; selectClick(e, key, item); });
      el.addEventListener('dblclick', (e) => { if (e.target.closest(actionSel)) return; if (isFolder) openFolder(item.path); else if (isStockAuditFile(item.name)) openStockAuditFile(item); else downloadFile(item.id); });
      el.addEventListener('contextmenu', (e) => { if (e.target.closest('input, a')) return; e.preventDefault(); openContextFor(e, isFolder, item); });
      el.addEventListener('dragstart', (e) => {
        if (!state.selected.has(key)) { state.selected.clear(); state.selected.set(key, item); state.anchor = key; applySelectionClasses(); }
        state.drag = [...state.selected.values()]; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/bookjeok', '1');
      });
      el.addEventListener('dragend', () => { state.drag = null; document.querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target')); });
    });
    // 폴더 드롭 대상 (리스트 행/그리드 카드)
    box.querySelectorAll('[data-drop-folder]').forEach((el) => {
      el.addEventListener('dragover', (e) => { if (state.drag) { e.preventDefault(); el.classList.add('drop-target'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
      el.addEventListener('drop', (e) => { if (!state.drag) return; e.preventDefault(); el.classList.remove('drop-target'); moveDraggedTo(el.dataset.dropFolder); });
    });
    // 파일 액션
    box.querySelectorAll('.path-cell[data-goto], .mcard-path[data-goto]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); goTo(el.dataset.goto); }));
    box.querySelectorAll('[data-preview]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); openPreview(el.dataset.preview); }));
    box.querySelectorAll('[data-dl]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); downloadFile(el.dataset.dl); }));
    box.querySelectorAll('[data-saopen]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); openStockAuditFile({ id: el.dataset.saopen, name: el.dataset.name }); }));
    box.querySelectorAll('[data-del]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); deleteFile(el.dataset.del); }));
    box.querySelectorAll('[data-share]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); shareModal(el.dataset.share); }));
    box.querySelectorAll('[data-note]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); noteModal(el.dataset.note); }));
    box.querySelectorAll('[data-rename]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); inlineRename('file', el.dataset.rename); }));
    box.querySelectorAll('[data-tags]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); tagPickerModal(el.dataset.tags); }));
    // 즐겨찾기 별
    box.querySelectorAll('[data-fav-file]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); toggleFavFile(el.dataset.favFile); }));
    box.querySelectorAll('[data-fav-folder]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); toggleFavFolder(el.dataset.favFolder); }));
    // 폴더 액션
    box.querySelectorAll('[data-fnote]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); folderNoteModal(el.dataset.fnote); }));
    box.querySelectorAll('[data-fedit]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); folderSettingsModal(el.dataset.fedit); }));
    box.querySelectorAll('[data-freq]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); uploadRequestModal(el.dataset.freq); }));
    box.querySelectorAll('[data-fshare]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); folderShareModal(el.dataset.fshare); }));
    box.querySelectorAll('[data-fdel]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); deleteFolder(el.dataset.fdel); }));
    // 체크박스
    box.querySelectorAll('.rowcheck').forEach((c) => {
      c.addEventListener('click', (e) => e.stopPropagation());
      c.addEventListener('change', () => {
        const item = c.dataset.selFile ? { type: 'file', id: c.dataset.selFile, name: c.dataset.name } : { type: 'folder', path: c.dataset.selFolder, name: c.dataset.name };
        const key = selKey(item);
        if (c.checked) state.selected.set(key, item); else state.selected.delete(key);
        state.anchor = key; applySelectionClasses();
      });
    });
    // 칼럼 정렬 (헤더 클릭)
    box.querySelectorAll('th.sortable').forEach((th) => th.addEventListener('click', () => toggleSort(th.dataset.sort)));
    const all = document.getElementById('check-all');
    if (all) all.addEventListener('change', () => { if (all.checked) selectAllItems(); else { state.selected.clear(); applySelectionClasses(); } });
  }

  // 선택바: 선택했을 때만 화면 아래에 떠서 보인다(비어 있으면 숨김 — CSS .selbar.empty)
  function updateSelbar() {
    const bar = document.getElementById('selbar'); if (!bar) { document.body.classList.remove('has-sel'); return; }
    const n = state.selected.size, dis = n === 0;
    bar.classList.remove('hidden', 'closing');
    bar.classList.toggle('empty', dis);
    document.body.classList.toggle('has-sel', !dis);
    bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', '선택한 항목 작업');
    const nImg = window.ISBN ? [...state.selected.values()].filter((it) => it.type === 'file' && isImage(it.name)).length : 0;
    const nFile = [...state.selected.values()].filter((it) => it.type === 'file').length;
    // 단일 '파일'이면 압축 없이(다운로드/공유링크), 그 외(다중·단일 폴더)는 ZIP
    const singleFile = state.selected.size === 1 && [...state.selected.values()][0].type === 'file';
    bar.innerHTML = `<b>${n > 0 ? `${n}개 선택` : '항목을 선택하세요'}</b><div style="flex:1"></div>
      <button class="btn btn-sm btn-ghost" id="sel-rename" ${n !== 1 ? 'disabled' : ''}>✏️ 이름변경</button>
      <button class="btn btn-sm btn-ghost" id="sel-bulkname" ${nFile < 2 ? 'disabled' : ''} title="선택 파일을 규칙(원본·연번·날짜)으로 한 번에 이름변경">🔢 일괄이름</button>
      ${window.ISBN ? `<button class="btn btn-sm btn-ghost" id="sel-barcode" ${nImg === 0 ? 'disabled' : ''} title="이미지에서 바코드/ISBN을 읽어 제목 변경">📕 바코드 제목변경</button>` : ''}
      <button class="btn btn-sm btn-primary" id="sel-dl" ${dis ? 'disabled' : ''}>${singleFile ? '⬇️ 다운로드' : '⬇️ 다운로드(ZIP)'}</button>
      <button class="btn btn-sm btn-secondary" id="sel-move" ${dis ? 'disabled' : ''}>📂 폴더이동</button>
      <button class="btn btn-sm btn-ghost" id="sel-copy" ${nFile === 0 ? 'disabled' : ''} title="선택 파일을 다른 폴더로 복사">📄 복사</button>
      <button class="btn btn-sm btn-danger" id="sel-del" ${dis ? 'disabled' : ''}>🗑️ 삭제</button>
      <button class="btn btn-sm btn-ghost" id="sel-clear" ${dis ? 'disabled' : ''}>선택해제</button>`;
    bar.querySelector('#sel-clear').addEventListener('click', () => { state.selected.clear(); applySelectionClasses(); });
    bar.querySelector('#sel-del').addEventListener('click', bulkDelete);
    bar.querySelector('#sel-dl').addEventListener('click', bulkDownload);
    bar.querySelector('#sel-move').addEventListener('click', () => bulkMoveModal('move'));
    const cp = bar.querySelector('#sel-copy'); if (cp && !cp.disabled) cp.addEventListener('click', () => bulkMoveModal('copy'));
    const bc = bar.querySelector('#sel-barcode');
    if (bc && !bc.disabled) bc.addEventListener('click', () => barcodeRename([...state.selected.values()]));
    const brn = bar.querySelector('#sel-bulkname');
    if (brn && !brn.disabled) brn.addEventListener('click', () => bulkRenameModal([...state.selected.values()].filter((it) => it.type === 'file')));
    const rn = bar.querySelector('#sel-rename');
    if (!rn.disabled) rn.addEventListener('click', () => {
      const item = [...state.selected.values()][0];
      if (item.type === 'file') renameFileModal(item.id); else folderSettingsModal(item.path);
    });
  }

  async function bulkDelete() {
    const items = [...state.selected.values()];
    const folders = items.filter((i) => i.type === 'folder'), files = items.filter((i) => i.type === 'file');
    const ok = await UI.confirm({ title: '선택 항목 삭제', danger: true, confirmText: '휴지통으로',
      message: `선택한 ${items.length}개 항목을 삭제할까요?${folders.length ? `\n(폴더 ${folders.length}개는 하위 파일도 함께 삭제됩니다)` : ''}\n삭제된 항목은 관리자 휴지통에서 복원할 수 있습니다.` });
    if (!ok) return;
    const fileIds = files.map((f) => f.id);
    const folderIds = folders.map((fo) => (state.folders.find((x) => x.path === fo.path) || {}).id).filter(Boolean);
    try {
      let lockedCount = 0, deletedFiles = 0;
      if (files.length) { const r = await API.bulkDelete(fileIds); lockedCount = r.locked || 0; deletedFiles = r.deleted || 0; }
      for (const fo of folders) await API.deleteFolder(fo.path, state.ownerId);
      const n = deletedFiles + folders.length;
      // 잠긴 파일은 건너뛰었다는 것을 분명히 알린다 — 조용히 빠지면 지운 줄 안다(U10)
      UI.toast(lockedCount ? `${n}개 삭제됨 · 잠긴 ${lockedCount}개는 건너뜀 🔒` : `${n}개 삭제됨 (휴지통 이동)`,
        lockedCount ? 'info' : 'success', undoOpts(fileIds, folderIds));
      loadAll();
    } catch (err) { UI.toast(err.message, 'error'); }
  }

  // 삭제 직후 "실행취소" 토스트 옵션 — 열람 중인 계정(state.ownerId) 기준으로 복원
  function undoOpts(fileIds, folderIds) {
    const oid = state.ownerId || undefined;
    return { action: { label: '↩ 실행취소', onClick: async () => {
      try {
        for (const id of (fileIds || [])) await API.restoreSelfFile(id, oid).catch(() => {});
        for (const id of (folderIds || [])) await API.restoreSelfFolder(id, oid).catch(() => {});
        UI.toast('복원되었습니다', 'success'); loadAll();
      } catch (e) { UI.toast(e.message, 'error'); }
    } } };
  }

  const lastSeg = (p) => (p && p !== '/') ? p.split('/').filter(Boolean).pop() : '';
  async function bulkDownload() {
    const items = [...state.selected.values()];
    // 단일 '파일'(폴더 아님)이면 압축 없이 처리 — 그대로 다운로드 or 공유링크
    if (items.length === 1 && items[0].type === 'file') return singleFileActionModal(items[0]);
    const ids = items.filter((i) => i.type === 'file').map((i) => i.id);
    const folders = items.filter((i) => i.type === 'folder').map((i) => i.path);
    if (!ids.length && !folders.length) return;
    // 압축 파일명 기준: 폴더 하나만 선택했으면 그 폴더명, 그 외엔 현재 보고 있는 폴더명
    const zipBase = (folders.length === 1 && ids.length === 0)
      ? lastSeg(folders[0])
      : (lastSeg(state.folder) || '북적북적');

    const btn = document.getElementById('sel-dl');
    if (btn) { btn.disabled = true; btn.textContent = '압축 중…'; }
    let bundle;
    try {
      // 파일이 많으면 몇 분씩 걸린다 — 끝나면 알려준다(U20)
      bundle = await withCompletionNotice('압축', () => API.bulkZip(ids, folders, state.folder, zipBase, state.ownerId));
    } catch (err) { UI.toast(err.message || '압축 실패', 'error'); return; }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = '⬇️ 다운로드(ZIP)'; } }
    zipActionModal(bundle);
  }

  // 단일 파일: 압축 없이 그대로 다운로드 하거나 공유링크 생성
  function singleFileActionModal(item) {
    const m = UI.modal(`<h3>⬇️ ${UI.escapeHtml(item.name)}</h3>
      <p class="muted" style="font-size:12px;margin-bottom:14px">단일 파일은 압축 없이 그대로 받거나 공유링크를 만들 수 있어요.</p>
      <div class="zip-actions">
        <button class="btn btn-primary" id="fdl">⬇️ 내 기기로 다운로드</button>
        <button class="btn btn-secondary" id="fshare">🔗 공유링크 만들기</button>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost" id="fclose">닫기</button></div>`);
    m.q('#fclose').addEventListener('click', m.close);
    m.q('#fdl').addEventListener('click', () => { m.close(); downloadFile(item.id); });
    m.q('#fshare').addEventListener('click', () => { m.close(); shareModal(item.id); });
  }

  // 압축 완료 후: 내 기기로 다운로드 / 공유링크 만들기 선택
  function zipActionModal(bundle) {
    const m = UI.modal(`<h3>🗜️ 압축 완료</h3>
      <p class="muted" style="font-size:13px;margin-bottom:4px">${UI.escapeHtml(bundle.name)}</p>
      <p class="muted" style="font-size:12px;margin-bottom:14px">크기: ${UI.bytes(bundle.size)}</p>
      <div class="zip-actions">
        <button class="btn btn-primary" id="zdl">⬇️ 내 기기로 다운로드</button>
        <button class="btn btn-secondary" id="zshare">🔗 공유링크 만들기</button>
      </div>
      <div id="zresult"></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="zclose">닫기</button></div>`);
    m.q('#zclose').addEventListener('click', m.close);
    m.q('#zdl').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = API.bundleDownloadUrl(bundle.bundleId); a.download = bundle.name;
      // 인증이 필요하므로 fetch로 blob 받아 저장
      fetch(a.href, { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' })
        .then((r) => { if (!r.ok) throw new Error('다운로드 실패'); return r.blob(); })
        .then((b) => { const u = URL.createObjectURL(b); const el = document.createElement('a'); el.href = u; el.download = bundle.name; el.click(); URL.revokeObjectURL(u); UI.toast('다운로드 시작 ✅', 'success'); })
        .catch((err) => UI.toast(err.message, 'error'));
    });
    m.q('#zshare').addEventListener('click', () => {
      m.animate(() => {
        m.q('#zresult').innerHTML = `${shareOptionFields()}<button class="btn btn-primary btn-sm" id="zgen">링크 생성</button><div id="result"></div>`;
      });
      m.q('#zgen').addEventListener('click', async () => {
        try { const r = await API.bundleShare(bundle.bundleId, shareOptionValues(m)); shareResult(m, r.url); }
        catch (err) { UI.toast(err.message, 'error'); }
      });
    });
  }

  function bulkMoveModal(mode) {
    const isCopy = mode === 'copy';
    const items = [...state.selected.values()];
    const nFolders = items.filter((i) => i.type === 'folder').length;
    const movingFolders = items.filter((i) => i.type === 'folder').map((i) => i.path);
    // 폴더 자신·하위로는 이동 불가
    const blocked = new Set();
    for (const mf of movingFolders) { blocked.add(mf); for (const p of state.treeFolders) if (p === mf || p.startsWith(mf + '/')) blocked.add(p); }
    let dest = state.folder;
    const picked = () => (dest === '/' ? '🏠 홈(최상위)' : dest);
    const verb = isCopy ? '복사' : '이동';
    const note = isCopy && nFolders ? `<p class="muted" style="font-size:12px;margin-bottom:8px">※ 복사는 파일만 됩니다. 선택한 폴더 ${nFolders}개는 제외됩니다.</p>` : '';
    const m = UI.modal(`<h3>선택 항목 ${verb}</h3>
      <p class="muted" style="font-size:13px;margin-bottom:8px">아래에서 ${verb}할 폴더를 선택하세요.</p>${note}
      <div class="rec-box" id="rec-box"></div>
      <div class="folder-picker" id="picker"></div>
      <div class="picked-bar">${verb} 위치: <b id="picked">${UI.escapeHtml(picked())}</b></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">여기로 ${verb}</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    // 펼침 상태(피커 전용) — 기본은 현재 경로까지 펼침
    const openSet = pathChain(state.folder);
    function drawPicker() {
      const rootNode = buildTreeNodes(state.treeFolders);
      const render = (node, depth) => {
        const kids = Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        const hasKids = kids.length > 0;
        const isOpen = openSet.has(node.path);
        const isBlocked = blocked.has(node.path);
        const sel = node.path === dest ? ' sel' : '';
        const caret = hasKids ? `<span class="pk-caret ${isOpen ? 'open' : ''}" data-tog="${UI.escapeHtml(node.path)}">▸</span>` : '<span class="pk-caret-empty"></span>';
        let html = `<div class="pick-row${sel}${isBlocked ? ' disabled' : ''}" data-path="${UI.escapeHtml(node.path)}" style="padding-left:${4 + depth * 16}px">${caret}<span class="pk-ic">${depth === 0 ? '🏠' : '📁'}</span><span class="pk-name">${UI.escapeHtml(node.name)}</span></div>`;
        if (hasKids && isOpen) for (const k of kids) html += render(k, depth + 1);
        return html;
      };
      const box = m.q('#picker'); box.innerHTML = render(rootNode, 0);
      box.querySelectorAll('.pk-caret[data-tog]').forEach((c) => c.addEventListener('click', (e) => { e.stopPropagation(); const p = c.dataset.tog; if (openSet.has(p)) openSet.delete(p); else openSet.add(p); drawPicker(); }));
      box.querySelectorAll('.pick-row:not(.disabled)').forEach((r) => r.addEventListener('click', () => { dest = r.dataset.path; m.q('#picked').textContent = picked(); drawPicker(); }));
    }
    drawPicker();
    // 파일명 기반 폴더 추천 (지점명·날짜 매칭) — 경로째 보여줌
    const recs = recommendFolders(items.filter((i) => i.type === 'file'));
    if (recs.length) {
      m.q('#rec-box').innerHTML = `<div class="rec-title">📂 파일명 기반 추천 위치 <span class="muted">(눌러서 선택)</span></div>`
        + recs.map((p) => `<button type="button" class="rec-row" data-rec="${UI.escapeHtml(p)}"><span class="pk-ic">📁</span><span class="rec-path">${UI.escapeHtml(prettyPath(p))}</span></button>`).join('');
      m.q('#rec-box').querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', () => {
        dest = b.dataset.rec; m.q('#picked').textContent = picked();
        for (const seg of pathChain(dest)) openSet.add(seg);
        drawPicker();
      }));
    }
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => {
      const files = items.filter((i) => i.type === 'file'), folders = items.filter((i) => i.type === 'folder');
      try {
        if (isCopy) {
          if (!files.length) { UI.toast('복사할 파일이 없습니다.', 'info'); return; }
          const r = await API.bulkCopy(files.map((f) => f.id), dest);
          m.close(); state.selected.clear(); UI.toast(`${(r && r.copied) || files.length}개 복사 완료`, 'success'); loadAll();
        } else {
          let lockedMoved2 = 0;
          if (files.length) { const r = await API.bulkMove(files.map((f) => f.id), dest); lockedMoved2 = r.locked || 0; }
          for (const fo of folders) { const target = (dest === '/' ? '' : dest) + '/' + fo.name; if (target !== fo.path) await API.renameFolder(fo.path, target, state.ownerId); }
          m.close(); UI.toast(lockedMoved2 ? `이동 완료 · 잠긴 ${lockedMoved2}개는 그대로 뒀습니다 🔒` : '이동 완료', lockedMoved2 ? 'info' : 'success'); loadAll();
        }
      } catch (err) { UI.toast(err.message, 'error'); }
    });
  }

  // ── 전송(업로드/다운로드) 현황 패널 ── 하단 고정, 다건·실시간 진행바·취소·실패사유 표시
  // 진행률 갱신 시 전체를 다시 그리지 않고 각 행의 막대/퍼센트만 직접 수정(버튼 DOM 유지 → 클릭 안정)
  const Xfer = (() => {
    let panel = null, listEl = null, countEl = null, activeCount = 0, activeUp = 0;
    function ensurePanel() {
      if (panel) return;
      panel = document.createElement('div');
      panel.id = 'xfer-panel'; panel.className = 'hidden';
      panel.innerHTML = `<div class="xfer-head"><span class="xfer-title">전송 현황</span><span class="xfer-count" id="xfer-count"></span><div style="flex:1"></div><button class="xfer-btn" id="xfer-clear" title="완료·실패 항목 지우기">지우기</button><button class="xfer-btn" id="xfer-min" title="접기/펼치기">▾</button></div><div class="xfer-list" id="xfer-list"></div>`;
      document.body.appendChild(panel);
      listEl = panel.querySelector('#xfer-list');
      countEl = panel.querySelector('#xfer-count');
      panel.querySelector('#xfer-clear').addEventListener('click', () => { [...listEl.children].forEach((el) => { if (!el.classList.contains('is-active')) el.remove(); }); refreshCount(); });
      panel.querySelector('#xfer-min').addEventListener('click', () => panel.classList.toggle('collapsed'));
    }
    function refreshCount() {
      const rows = listEl.children.length;
      panel.classList.toggle('hidden', rows === 0);
      countEl.textContent = activeCount ? `· ${activeCount}건 진행 중` : `· ${rows}건`;
    }
    function add(name, dir) {
      ensurePanel();
      const row = document.createElement('div');
      row.className = 'xfer-row is-active';
      row.innerHTML = `<div class="xfer-line"><span class="xfer-ic">${dir === 'up' ? '⬆️' : '⬇️'}</span><span class="xfer-name" title="${UI.escapeHtml(name)}">${UI.escapeHtml(name)}</span><span class="xfer-pct">…</span><button class="xfer-x" type="button" title="취소">✕</button></div><div class="xfer-bar"><span></span></div><div class="xfer-err" hidden></div>`;
      listEl.appendChild(row);
      const barEl = row.querySelector('.xfer-bar > span');
      const pctEl = row.querySelector('.xfer-pct');
      const errEl = row.querySelector('.xfer-err');
      const xBtn = row.querySelector('.xfer-x');
      let status = 'active', total = 0, aborter = null;
      activeCount++; if (dir === 'up') activeUp++; refreshCount();
      function end(kind, label, errMsg) {
        if (status !== 'active') return;
        status = kind;
        row.classList.remove('is-active');
        row.classList.add(kind === 'done' ? 'done' : 'err');
        pctEl.textContent = label;
        if (errMsg) { errEl.textContent = errMsg; errEl.title = errMsg; errEl.hidden = false; }
        xBtn.remove();
        activeCount = Math.max(0, activeCount - 1);
        if (dir === 'up') activeUp = Math.max(0, activeUp - 1);
        refreshCount();
        setTimeout(() => { row.remove(); refreshCount(); }, 4000);
      }
      xBtn.addEventListener('click', () => { if (status !== 'active') return; try { if (aborter) aborter(); } catch (_) { /* noop */ } end('canceled', '취소', '취소됨'); });
      return {
        update(loaded, tot) {
          if (status !== 'active') return;
          if (tot != null) total = tot;
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          barEl.style.transform = `scaleX(${pct / 100})`;   // 폭(width) 대신 transform — 매 진행마다 레이아웃을 다시 계산하지 않는다
          pctEl.textContent = total > 0 ? pct + '%' : '…';
        },
        done() { if (status !== 'active') return; barEl.style.transform = 'scaleX(1)'; end('done', '완료'); },
        fail(msg) { if (status !== 'active') return; end('error', '실패', msg || '실패'); },
        setAbort(fn) { aborter = fn; },
        canceled: () => status === 'canceled',
      };
    }
    return { add, uploading: () => activeUp, busy: () => activeCount };
  })();

  // 업로드 진행률을 얻기 위해 XHR 사용(fetch는 업로드 진행 이벤트 미지원). t로 취소(abort) 연결.
  function xhrPost(path, formData, onProgress, t) {
    return new Promise((resolve, reject) => {
      const base = (window.BOOKJEOK_API || '').replace(/\/$/, '') || '';
      const xhr = new XMLHttpRequest();
      xhr.open('POST', base + '/api' + path);
      const tk = API.getToken(); if (tk) xhr.setRequestHeader('Authorization', 'Bearer ' + tk);
      xhr.withCredentials = true;
      if (t) t.setAbort(() => xhr.abort());
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total); };
      xhr.onabort = () => { const err = new Error('취소됨'); err.canceled = true; reject(err); };
      xhr.onload = () => {
        let data = null; try { data = JSON.parse(xhr.responseText); } catch (_) { /* noop */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else { const err = new Error((data && data.error) || `요청 실패 (${xhr.status})`); err.status = xhr.status; reject(err); }
      };
      xhr.onerror = () => reject(new Error('네트워크 오류로 전송에 실패했습니다.'));
      xhr.send(formData);
    });
  }

  // Cloudflare 무료플랜 본문 100MB 제한 → 80MB 초과 파일은 50MB 청크로 분할 업로드
  const CHUNK_THRESHOLD = 80 * 1024 * 1024;
  const CHUNK_SIZE = 50 * 1024 * 1024;

  // 파일들을 하나씩 순차 업로드(각 파일이 전송 패널에 개별 항목·진행바로 표시)
  async function uploadFiles(fileList) {
    let files = [...fileList];
    if (!files.length) return;
    files = await prepareForUpload(files);   // U22 · 사진 자동 회전·압축
    let ok = 0, fail = 0, queued = 0;
    for (const f of files) {
      const t = Xfer.add(f.name, 'up');
      try {
        if (f.size > CHUNK_THRESHOLD) { await chunkedUploadFile(f, state.folder, state.ownerId, t); t.done(); ok++; }
        else {
          const fd = new FormData(); fd.append('folder', state.folder); fd.append('file', f);
          const r = await xhrPost(`/files/upload${state.ownerId ? '?ownerId=' + state.ownerId : ''}`, fd, (l, tot) => t.update(l, tot), t);
          if (r && r.rejected && r.rejected.length) { t.fail(r.rejected.map((x) => x.reason || '보안 정책').join(' · ')); fail++; }
          else { t.done(); ok++; }
        }
      } catch (err) {
        t.fail(err.message);
        if (!t.canceled() && !err.canceled) {
          fail++;
          // U29 · 네트워크 때문에 실패했으면 버리지 말고 대기열에 넣는다 —
          // 연결이 돌아오면 사람이 기억하지 않아도 알아서 올라간다.
          if (isNetworkFailure(err) && await offlineEnqueue(f, state.folder, state.ownerId, err.message)) queued++;
        }
      }
    }
    loadAll();
    if (queued) UI.toast(`${queued}개는 연결이 끊겨 대기열에 넣었습니다 📥 · 인터넷이 돌아오면 자동으로 올라갑니다`, 'info');
    if (ok && !fail) UI.toast('업로드 완료 ✅', 'success');
    else if (fail > queued) UI.toast(`${fail - queued}개 실패 · ${ok}개 완료 (전송 현황 참고)`, 'error');
  }

  // 대용량(>80MB): 50MB 조각으로 순차 전송 후 서버에서 합침. 진행률은 전송 패널 항목 t에 반영. 취소 시 중단.
  let offlineHooked = false;
  // ── U29 · 오프라인 업로드 대기열 ───────────
  // 지점에서 사진을 올리다 인터넷이 끊기면 지금까지는 그냥 실패하고 끝이었다.
  // 파일을 브라우저에 넣어 두었다가(IndexedDB — 파일이 커서 localStorage 로는 안 된다)
  // 연결이 돌아오면 알아서 다시 올린다. 사람이 기억하고 다시 고를 필요가 없게.
  const OQ_DB = 'bookjeok-offline', OQ_STORE = 'queue';
  let oqDbPromise = null;
  function oqOpen() {
    if (oqDbPromise) return oqDbPromise;
    oqDbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('이 브라우저는 오프라인 대기열을 지원하지 않습니다.'));
      const r = indexedDB.open(OQ_DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(OQ_STORE)) r.result.createObjectStore(OQ_STORE, { keyPath: 'id', autoIncrement: true }); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error('대기열을 열지 못했습니다.'));
    });
    return oqDbPromise;
  }
  function oqTx(mode, fn) {
    return oqOpen().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(OQ_STORE, mode);
      const store = tx.objectStore(OQ_STORE);
      let out;
      try { out = fn(store); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      tx.onerror = () => reject(tx.error);
    }));
  }
  const oqAll = () => oqTx('readonly', (s) => s.getAll());
  const oqPut = (rec) => oqTx('readwrite', (s) => s.add(rec));
  const oqDel = (id) => oqTx('readwrite', (s) => s.delete(id));
  const oqUpdate = (rec) => oqTx('readwrite', (s) => s.put(rec));

  // 실패한 업로드를 대기열에 넣는다. 넣을 수 없으면(용량 등) 조용히 포기 — 실패는 이미 알렸다.
  async function offlineEnqueue(file, folder, ownerId, reason) {
    try {
      await oqPut({ name: file.name, type: file.type || '', size: file.size, blob: file, folder, ownerId: ownerId || null, at: Date.now(), tries: 0, lastError: reason || '' });
      renderOfflineBadge();
      return true;
    } catch (_) { return false; }
  }
  // 네트워크 때문에 실패했는가? (권한·용량초과·확장자 거부는 다시 시도해도 소용없다)
  //  사람이 ✕ 로 취소한 건 네트워크 실패가 아니다 — 예전엔 '취소됨'도 여기 걸려서, 대기분을 취소해도
  //  대기열에 남아 새로고침할 때마다 다시 올라갔다.
  const isNetworkFailure = (err) => !err.canceled && (!err.status || err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504
    || /네트워크|Failed to fetch|NetworkError/i.test(err.message || ''));

  // 대기열 파일이 이미 그 폴더에 있는가? (같은 크기 + 같은 이름 또는 서버가 붙인 'name (2).ext')
  // 실패로 알았던 업로드가 실제로는 서버에 저장됐거나, 실패 뒤 사람이 직접 다시 올린 경우
  // 대기열이 또 올리면 사본이 생긴다 — 예전에 '하나 올렸는데 여러 개'가 된 원인.
  const stemExt = (n) => { const i = String(n).lastIndexOf('.'); return i > 0 ? [n.slice(0, i), n.slice(i)] : [n, '']; };
  function sameUpload(serverFile, it) {
    if (Number(serverFile.size) !== Number(it.size)) return false;
    if (serverFile.name === it.name) return true;
    const [st, ex] = stemExt(it.name);
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${esc(st)} \\(\\d+\\)${esc(ex)}$`).test(serverFile.name);
  }
  // 자동으로(로그인 직후·인터넷 복구 시) 다시 올리는 건 하루 안에 실패한 것만.
  // 며칠 지난 건 사람이 대기열을 열어 보고 '지금 올리기'를 눌러야 올라간다 — 잊고 있던 파일이
  // 어느 날 갑자기 올라오면 그게 더 혼란스럽다.
  const OQ_AUTO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  // 자동으로는 이만큼까지만 다시 시도한다. 계속 실패하는 파일이 새로고침할 때마다 올라가다 끊기기를
  // 반복하지 않게 — 그 뒤로는 📥 대기열에서 '지금 올리기'를 눌러야 올라간다.
  const OQ_AUTO_MAX_TRIES = 3;

  let oqFlushing = false;
  async function offlineFlush(quiet) {
    if (oqFlushing || !navigator.onLine || !state.user) return;
    let items = [];
    try { items = await oqAll(); } catch (_) { return; }
    const manual = !quiet && !offlineFlush.auto;
    if (offlineFlush.auto) offlineFlush.auto = false;
    if (!manual) items = items.filter((it) => Date.now() - (it.at || 0) < OQ_AUTO_MAX_AGE_MS && (it.tries || 0) < OQ_AUTO_MAX_TRIES);
    if (!items.length) { renderOfflineBadge(); return; }
    oqFlushing = true;
    let ok = 0, fail = 0, dup = 0, dropped = 0;
    if (!quiet) UI.toast(`대기 중이던 ${items.length}건을 올립니다…`, 'info');
    const listed = new Map();   // '계정|폴더' → 그 폴더의 파일 목록(한 번만 조회)
    for (const it of items) {
      // 이미 올라가 있으면 다시 보내지 않고 대기열에서만 뺀다
      const lk = `${it.ownerId || ''}|${it.folder}`;
      if (!listed.has(lk)) { try { listed.set(lk, (await API.listFiles(it.folder, it.ownerId)).files || []); } catch (_) { listed.set(lk, null); } }
      const there = listed.get(lk);
      if (there && there.some((f) => sameUpload(f, it))) { await oqDel(it.id).catch(() => {}); dup++; continue; }
      const t = Xfer.add(it.name + ' (대기분)', 'up');
      try {
        const fd = new FormData();
        fd.append('folder', it.folder);
        fd.append('file', it.blob, it.name);
        await xhrPost(`/files/upload${it.ownerId ? '?ownerId=' + it.ownerId : ''}`, fd, (l, tot) => t.update(l, tot), t);
        t.done(); await oqDel(it.id); ok++;
      } catch (err) {
        // ✕ 로 취소했으면 '이 파일은 안 올리겠다'는 뜻 — 대기열에서 뺀다(다시 올라오지 않게)
        if (t.canceled() || err.canceled) { await oqDel(it.id).catch(() => {}); dropped++; continue; }
        t.fail(err.message);
        fail++;
        // 네트워크 문제가 아니면(형식 거부 등) 계속 두어도 소용없으니 대기열에서 뺀다
        if (!isNetworkFailure(err)) { await oqDel(it.id).catch(() => {}); }
        else { it.tries = (it.tries || 0) + 1; it.lastError = err.message; await oqUpdate(it).catch(() => {}); }
        if (!navigator.onLine) break;      // 또 끊겼으면 나머지는 다음 기회에
      }
    }
    oqFlushing = false;
    renderOfflineBadge();
    const dupNote = dup ? ` · ${dup}건은 이미 올라가 있어 건너뜀` : '';
    if (ok) { UI.toast(`대기분 ${ok}건 업로드 완료${fail ? ` · ${fail}건 실패` : ''}${dupNote}`, fail ? 'info' : 'success'); loadAll(); }
    else if (dup) UI.toast(`대기열 정리 — ${dup}건은 이미 올라가 있어 다시 올리지 않았습니다`, 'info');
    if (dropped) UI.toast(`취소한 ${dropped}건은 대기열에서 뺐습니다 — 다시 올라가지 않습니다`, 'info');
  }

  // 대기 중인 게 있으면 상단바에 조용히 알린다. 눌러서 목록을 보고 지금 올리거나 버릴 수 있다.
  async function renderOfflineBadge() {
    const el = document.getElementById('offq-badge');
    if (!el) return;
    let n = 0;
    try { n = (await oqAll()).length; } catch (_) { n = 0; }
    el.textContent = n ? `📥 대기 ${n}` : '';
    el.classList.toggle('hidden', n === 0);
  }
  async function offlineQueueModal() {
    const items = await oqAll().catch(() => []);
    const esc = UI.escapeHtml;
    const m = UI.modal(`<h3>📥 업로드 대기열</h3>
      <p class="muted" style="font-size:12px;margin:-6px 0 12px">인터넷이 끊겨 올리지 못한 파일입니다. 하루 안에 실패한 것은 연결이 돌아오거나 다시 접속하면 자동으로 올라갑니다(최대 ${OQ_AUTO_MAX_TRIES}번). 그보다 오래됐거나 계속 실패한 것은 '지금 올리기'를 눌러야 올라갑니다. 올라가는 중에 ✕ 로 취소하면 대기열에서 빠집니다. 이미 그 폴더에 같은 파일이 있으면 다시 올리지 않습니다.</p>
      <div class="oq-list">${items.length ? items.map((it) => `
        <div class="oq-row"><div class="oq-main"><b>${esc(it.name)}</b>
          <div class="muted" style="font-size:11px">${UI.bytes(it.size)} · ${esc(prettyPath(it.folder))} · ${new Date(it.at).toLocaleString('ko-KR')}${it.tries ? ` · 시도 ${it.tries}회` : ''}</div>
          ${it.lastError ? `<div class="muted" style="font-size:11px;color:var(--danger)">${esc(it.lastError)}</div>` : ''}</div>
          <button class="btn btn-sm btn-ghost" data-oqdel="${it.id}" title="대기열에서 빼기">🗑️</button></div>`).join('')
        : '<p class="muted">대기 중인 파일이 없습니다.</p>'}</div>
      <div class="modal-actions">
        ${items.length ? '<button class="btn btn-ghost" id="oq-clear">전부 비우기</button>' : ''}
        ${items.length ? '<button class="btn btn-secondary" id="oq-now">지금 올리기</button>' : ''}
        <button class="btn btn-primary" id="oq-close">닫기</button></div>`);
    m.q('#oq-close').addEventListener('click', m.close);
    m.el.querySelectorAll('[data-oqdel]').forEach((el) => el.addEventListener('click', async () => {
      await oqDel(Number(el.dataset.oqdel)); m.close(); renderOfflineBadge(); offlineQueueModal();
    }));
    m.q('#oq-now')?.addEventListener('click', () => { m.close(); offlineFlush(); });
    m.q('#oq-clear')?.addEventListener('click', async () => {
      if (!(await UI.confirm({ title: '대기열 비우기', danger: true, message: '대기 중인 파일을 모두 버립니다. 올라가지 않은 파일은 사라집니다.' }))) return;
      for (const it of items) await oqDel(it.id).catch(() => {});
      m.close(); renderOfflineBadge(); UI.toast('대기열을 비웠습니다', 'info');
    });
  }

  // ── S4 · 끊긴 업로드 이어올리기 ────────────
  // 큰 파일을 올리다 끊기면 처음부터 다시 올리는 게 가장 억울하다.
  // 어디까지 올렸는지(uploadId)를 브라우저에 적어 두고, 같은 파일을 다시 올리면
  // 서버에 "몇 번 조각까지 갖고 있냐"고 물어 나머지만 보낸다.
  // 파일 식별은 이름+크기+수정시각으로 한다(내용 해시는 대용량에서 너무 느리다).
  const RESUME_KEY = 'bj_resume';
  const RESUME_TTL_MS = 20 * 60 * 60 * 1000;   // 서버가 조각을 하루 보관 → 그보다 짧게
  const fileKey = (f, folder, ownerId) => `${ownerId || 0}|${folder}|${f.name}|${f.size}|${f.lastModified}`;
  function resumeLoad() { try { return JSON.parse(localStorage.getItem(RESUME_KEY) || '{}'); } catch (_) { return {}; } }
  function resumeSave(map) {
    const now = Date.now();
    for (const k of Object.keys(map)) if (now - (map[k].at || 0) > RESUME_TTL_MS) delete map[k];
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(map)); } catch (_) { /* 저장 실패는 무시 — 이어올리기만 못 할 뿐 */ }
  }
  function resumeRemember(key, uploadId, total) { const m = resumeLoad(); m[key] = { uploadId, total, at: Date.now() }; resumeSave(m); }
  function resumeForget(key) { const m = resumeLoad(); delete m[key]; resumeSave(m); }

  async function chunkedUploadFile(file, folder, ownerId, t) {
    const total = Math.ceil(file.size / CHUNK_SIZE);
    const key = fileKey(file, folder, ownerId);
    let uid = null, have = new Set();

    // 전에 올리다 만 것이 있으면 이어서
    const prev = resumeLoad()[key];
    if (prev && prev.total === total) {
      try {
        const st = await API.uploadStatus(prev.uploadId);
        if (st.exists && st.received.length) {
          uid = prev.uploadId;
          have = new Set(st.received);
          t.update(have.size * CHUNK_SIZE, file.size);
          UI.toast(`${file.name} — ${have.size}/${total}조각까지 올라가 있어 이어서 올립니다`, 'info');
        }
      } catch (_) { /* 조각이 이미 정리됐거나 서버가 모르면 처음부터 */ }
    }
    if (!uid) {
      // 시작 전 서버에 크기·형식·할당량 확인 → uploadId 발급(초과 시 조각 올리기 전에 즉시 실패)
      const init = await API.uploadInit({ folder, filename: file.name, size: file.size }, ownerId);
      uid = init.uploadId;
      resumeForget(key);
    }
    resumeRemember(key, uid, total);

    for (let i = 0; i < total; i++) {
      if (t.canceled()) { const e = new Error('취소됨'); e.canceled = true; throw e; } // 조각 사이에서 취소 확인
      const start = i * CHUNK_SIZE;
      if (have.has(i)) { t.update(Math.min(file.size, start + CHUNK_SIZE), file.size); continue; }   // 이미 올라간 조각은 건너뛴다
      const blob = file.slice(start, Math.min(file.size, start + CHUNK_SIZE));
      const fd = new FormData();
      fd.append('uploadId', uid); fd.append('index', String(i)); fd.append('chunk', blob, 'chunk');
      await xhrPost('/files/upload/chunk', fd, (l) => t.update(start + l, file.size), t); // 조각별 진행분 누적
      t.update(Math.min(file.size, start + blob.size), file.size);
    }
    await API.uploadComplete({ uploadId: uid, filename: file.name, folder, totalChunks: total, mime: file.type || '' }, ownerId);
    resumeForget(key);     // 끝났으니 이어올리기 표시는 지운다
  }

  // ── 모바일 하단 FAB(⬆️) → 파일/촬영/스캔 선택 시트 ──────────
  function uploadSheet() {
    const m = UI.modal(`<h3>⬆️ 업로드</h3>
      <div class="upload-sheet">
        <button class="btn btn-primary" id="us-file">📁 파일 선택</button>
        <button class="btn btn-secondary" id="us-smart">🧭 추천 업로드 <span class="muted" style="font-weight:400;font-size:12px">· 파일명으로 폴더 추천</span></button>
        <button class="btn btn-accent" id="us-cam">📷 사진 촬영</button>
        ${window.ISBN ? `<button class="btn btn-secondary" id="us-scan">📷 바코드 단건 연속 촬영</button>` : ''}
        ${window.ISBN ? `<button class="btn btn-secondary" id="us-books">📷 바코드 다건 촬영</button>` : ''}
      </div>
      <div class="modal-actions"><button class="btn btn-ghost" id="us-cancel">취소</button></div>`);
    m.q('#us-file').addEventListener('click', () => { m.close(); document.getElementById('file-input')?.click(); });
    m.q('#us-smart').addEventListener('click', () => { m.close(); pickForSmartUpload(); });
    m.q('#us-cam').addEventListener('click', () => { m.close(); document.getElementById('cam-input')?.click(); });
    m.q('#us-scan')?.addEventListener('click', () => { m.close(); continuousBarcodeCapture(); });
    m.q('#us-books')?.addEventListener('click', () => { m.close(); multiBarcodeCapture(); });
    m.q('#us-cancel').addEventListener('click', m.close);
  }

  // ── 바코드 연속 촬영: '촬영' 버튼으로 한 장씩 찍으면 자동으로 바코드 인식→ISBN 이름 저장 ──────────
  //  · 저장 버튼 없음(백그라운드 자동 저장), 촬영 버튼을 다시 눌러 다음 장
  //  · 한 사진에 바코드가 여러 개면 이미지 위에 위치를 표시하고 선택 → 그 코드로 저장
  function continuousBarcodeCapture() {
    if (!window.ISBN) return UI.toast('바코드 모듈을 사용할 수 없습니다', 'error');
    const shots = []; let seq = 0;
    const cam = document.createElement('input');
    cam.type = 'file'; cam.accept = 'image/*'; cam.capture = 'environment'; cam.style.display = 'none';
    document.body.appendChild(cam);
    const m = UI.modal(`<h3>📷 바코드 단건 연속 촬영</h3><p class="muted" style="font-size:12px;margin:-8px 0 12px">한 장에 한 권씩 자동 저장</p>
      <div id="cap-pick" class="cap-pick" hidden></div>
      <button type="button" class="btn btn-primary cap-shoot" id="cap-shoot">📷 촬영</button>
      <div class="scan-list" id="cap-list"></div>
      <div class="modal-actions"><span style="flex:1"></span><button class="btn btn-primary" id="cap-done">완료</button></div>`,
      { onClose: () => { try { cam.remove(); } catch (_) {} loadAll(); } });
    m.el.querySelector('.modal').classList.add('modal-wide');
    const beep = () => { try { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; const ac = new A(); const o = ac.createOscillator(); const g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 880; g.gain.value = 0.07; o.start(); setTimeout(() => { o.stop(); ac.close(); }, 90); } catch (_) {} };
    const feedback = () => { beep(); if (navigator.vibrate) try { navigator.vibrate(45); } catch (_) {} };
    const stLabel = (s) => ({ processing: '⏳ 인식중', choosing: '👆 선택필요', saving: '⏳ 저장중', done: '✓ 저장됨', nobar: '⚠️ 바코드없음', error: '✗ 실패' }[s] || s);
    function renderList() {
      m.q('#cap-list').innerHTML = shots.length
        ? shots.slice().reverse().map((x) => `<div class="cap-row">${x.thumb ? `<img class="cap-thumb" src="${x.thumb}" alt="">` : '<span class="cap-thumb cap-thumb-ph">🖼️</span>'}<span class="cap-code">${UI.escapeHtml(x.name || '…')}</span><span class="cap-status cap-${x.status}">${stLabel(x.status)}</span></div>`).join('')
        : '<p class="muted" style="text-align:center;padding:14px">📷 촬영 버튼을 눌러 책을 찍으세요</p>';
    }
    const setShoot = (on) => { const b = m.q('#cap-shoot'); if (b) b.disabled = !on; };
    function thumbData(img) { const s = Math.min(1, 120 / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.6); }

    async function saveShot(file, code, shot) {
      const ext = ((file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')) || 'jpg';
      const p2 = (x) => String(x).padStart(2, '0'); const d = new Date();
      const base = code || `촬영_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
      shot.name = base; shot.status = 'saving'; renderList();
      const fd = new FormData(); fd.append('folder', state.folder); fd.append('file', new File([file], `${base}.${ext}`, { type: file.type || 'image/jpeg' }));
      try { const r = await API.upload(fd, state.ownerId); shot.status = (r && r.rejected && r.rejected.length) ? 'error' : (code ? 'done' : 'nobar'); }
      catch (_) { shot.status = 'error'; }
      renderList();
    }

    // 여러 개일 때: 촬영 사진을 크게 띄우고, 감지된 바코드를 캡션(번호) 목록으로 탭 선택
    function showPicker(url, nw, nh, items, onPick, onSkip) {
      const box = m.q('#cap-pick'); box.hidden = false;
      m.q('#cap-shoot').style.display = 'none'; m.q('#cap-list').style.display = 'none';
      const caps = items.map((b) => `<button type="button" class="cap-cap" data-code="${b.code}">${b.code}</button>`).join('');
      box.innerHTML = `<p class="cap-pick-title">저장할 바코드 선택</p>
        <div class="cap-pick-img"><img src="${url}" alt=""></div>
        <p class="cap-pick-hint">저장할 바코드를 탭하세요</p>
        <div class="cap-caps">${caps}</div>
        <div class="cap-pick-actions"><button type="button" class="btn btn-ghost btn-sm" id="cap-skip">이 사진 건너뛰기</button></div>`;
      const finish = (fn, arg) => { box.hidden = true; box.innerHTML = ''; m.q('#cap-shoot').style.display = ''; m.q('#cap-list').style.display = ''; setShoot(true); fn(arg); };
      box.querySelectorAll('[data-code]').forEach((el) => el.addEventListener('click', () => finish(onPick, el.dataset.code)));
      box.querySelector('#cap-skip').addEventListener('click', () => finish(onSkip));
    }

    async function handleFile(file) {
      const shot = { id: ++seq, name: null, status: 'processing', thumb: null };
      shots.push(shot); renderList(); feedback();
      let img, url;
      try { url = URL.createObjectURL(file); img = await loadImgEl(url); shot.thumb = thumbData(img); renderList(); }
      catch (_) { shot.status = 'error'; renderList(); return; }
      // 사진 속 바코드를 모두 수집(하나 찾고 멈추지 않음)
      let found = []; try { found = await window.ISBN.scanMulti(img); } catch (_) {}
      if (found.length >= 2) { // 여러 개 → 사진 위 박스에서 선택
        shot.status = 'choosing'; renderList(); setShoot(false);
        showPicker(url, img.naturalWidth, img.naturalHeight, found,
          (code) => { URL.revokeObjectURL(url); saveShot(file, code, shot); },
          () => { URL.revokeObjectURL(url); const i = shots.indexOf(shot); if (i >= 0) shots.splice(i, 1); renderList(); });
        return;
      }
      URL.revokeObjectURL(url);
      if (found.length === 1) return saveShot(file, found[0].code, shot);
      // 0개 → OCR 포함 견고 단일 재시도
      let res; try { res = await window.ISBN.scan(img, { useOcr: true }); } catch (_) {}
      saveShot(file, (res && res.candidates && res.candidates[0]) || null, shot);
    }

    cam.addEventListener('change', async () => { const files = [...cam.files]; cam.value = ''; for (const f of files) await handleFile(f); });
    m.q('#cap-shoot').addEventListener('click', () => { try { cam.click(); } catch (_) {} });
    m.q('#cap-done').addEventListener('click', m.close);
    renderList();
  }

  // ── 책장/도서 스캔 → 도서 목록 테이블 (바코드 우선 · 제목검색 폴백 · CSV 내보내기) ──────────
  //  · 바코드가 보이면 scanMulti로 읽어 ISBN→교보 상세로 자동 채움
  //  · 바코드가 없으면(책등 사진 등) 제목으로 검색 → 후보 중 선택해 추가
  // ── 바코드 다건 촬영: 한 장에 여러 바코드면 각각 파일 생성(ISBN명 저장), 바코드 없으면 책등 OCR→검색→선택→저장 ──
  // ── 바코드 다건 촬영: 자동으로 여러 바코드면 각각 ISBN 파일로 저장. 0~1개만 잡히면 영역을 직접 지정 ──
  function multiBarcodeCapture() {
    if (!window.ISBN) return UI.toast('바코드 모듈을 사용할 수 없습니다', 'error');
    const shots = []; let seq = 0;
    const esc = UI.escapeHtml;
    const cam = document.createElement('input');
    cam.type = 'file'; cam.accept = 'image/*'; cam.capture = 'environment'; cam.multiple = true; cam.style.display = 'none';
    document.body.appendChild(cam);
    const m = UI.modal(`<h3>📷 바코드 다건 촬영</h3><p class="muted" style="font-size:12px;margin:-8px 0 12px">한 장에 여러 권 · ISBN 이름으로 저장</p>
      <button type="button" class="btn btn-primary cap-shoot" id="mb-shoot">📷 촬영·사진</button>
      <div class="bl-status" id="mb-status" hidden></div>
      <div class="scan-list" id="mb-list"></div>
      <div class="modal-actions"><span style="flex:1"></span><button class="btn btn-primary" id="mb-done">완료</button></div>`,
      { onClose: () => { try { cam.remove(); } catch (_) {} loadAll(); } });
    m.el.querySelector('.modal').classList.add('modal-wide');

    function setStatus(msg, kind) { const el = m.q('#mb-status'); if (!el) return; if (!msg) { el.hidden = true; el.textContent = ''; return; } el.hidden = false; el.textContent = msg; el.className = 'bl-status' + (kind ? ' bl-status-' + kind : ''); }
    function feedback() { try { const A = window.AudioContext || window.webkitAudioContext; if (A) { const ac = new A(); const o = ac.createOscillator(); const g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 880; g.gain.value = 0.06; o.start(); setTimeout(() => { o.stop(); ac.close(); }, 80); } } catch (_) {} if (navigator.vibrate) try { navigator.vibrate(40); } catch (_) {} }
    const stLabel = (s) => ({ saving: '⏳ 저장중', done: '✓ 저장됨', dup: '· 중복', error: '✗ 실패' }[s] || s);
    function renderList() {
      m.q('#mb-list').innerHTML = shots.length
        ? shots.slice().reverse().map((x) => `<div class="cap-row">${x.thumb ? `<img class="cap-thumb" src="${x.thumb}" alt="">` : '<span class="cap-thumb cap-thumb-ph">📕</span>'}<span class="cap-code">${esc(x.name || '…')}</span><span class="cap-status cap-${x.status}">${stLabel(x.status)}</span></div>`).join('')
        : '<p class="muted" style="text-align:center;padding:14px">📷 촬영해서 책을 담으세요 (한 장에 여러 권도 OK)</p>';
    }
    function thumbData(img) { const s = Math.min(1, 90 / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.6); }

    const savedIsbns = new Set();
    // 업로드 전 다운스케일(속도·용량) — 이미 작으면 원본 그대로
    function downscaleBlob(file, maxDim, q) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file); const im = new Image();
        im.onload = () => {
          const s = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
          if (s >= 1) { try { URL.revokeObjectURL(url); } catch (_) {} return resolve(file); }
          const w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
          const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
          try { URL.revokeObjectURL(url); } catch (_) {}
          c.toBlob((b) => resolve(b || file), 'image/jpeg', q);
        };
        im.onerror = () => { try { URL.revokeObjectURL(url); } catch (_) {} resolve(file); };
        im.src = url;
      });
    }
    async function saveFile(blob, isbn, thumb) {
      if (savedIsbns.has(isbn)) { shots.push({ id: ++seq, name: isbn, status: 'dup', thumb }); renderList(); return; }
      savedIsbns.add(isbn);
      const shot = { id: ++seq, name: `${isbn}.jpg`, status: 'saving', thumb };
      shots.push(shot); renderList(); feedback();
      const fd = new FormData(); fd.append('folder', state.folder);
      fd.append('file', new File([blob], `${isbn}.jpg`, { type: 'image/jpeg' }));
      try { const r = await API.upload(fd, state.ownerId); shot.status = (r && r.rejected && r.rejected.length) ? 'error' : 'done'; }
      catch (_) { shot.status = 'error'; }
      renderList();
    }

    async function handleFile(file) {
      let img, url;
      try { url = URL.createObjectURL(file); img = await loadImgEl(url); } catch (_) { setStatus('⚠️ 이미지를 열 수 없습니다', 'bad'); return; }
      const thumb = thumbData(img);
      setStatus('⏳ 바코드 인식 중…');
      let found = []; try { found = await window.ISBN.scanMulti(img); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
      const upBlob = await downscaleBlob(file, 1600, 0.85);
      // 위치(위→아래) 순서 유지 + 위치 정보(box)까지 넘겨 확인 모달에서 순번·중복위치 표시
      const seen = new Set();
      const items = found.filter((f) => window.ISBN.isBookIsbn(f.code) && !seen.has(f.code) && seen.add(f.code));
      if (items.length >= 2) { confirmMulti(items, upBlob, thumb, file); return; } // 저장 전 확인(오인식 대비)
      setStatus(items.length === 1 ? '바코드 1개만 자동 인식 — 영역 지정에서 나머지를 추가하세요' : '자동 인식 실패 — 바코드 영역을 지정하세요', 'bad');
      regionPicker(file, img, upBlob, thumb, found);
    }

    // 인식된 바코드가 여러 개면 저장 전에 확인 — 위→아래(세로 위치) 순서로 정렬한 체크리스트.
    // 잘못 인식된 것은 체크 해제 후 저장.
    function confirmMulti(items, upBlob, thumb, file) {
      const url = URL.createObjectURL(file);
      const cy = (b) => (b ? b.y + b.h / 2 : Infinity);              // 박스 세로 중심으로 정렬(위→아래)
      const ordered = items.map((it, i) => ({ code: it.code, box: it.box || null, _i: i }))
        .sort((a, b) => (cy(a.box) - cy(b.box)) || (a._i - b._i));
      const rows = ordered.map((it, idx) => `<label class="mb-chk"><input type="checkbox" checked data-code="${it.code}"><span class="mb-pos">${idx + 1}</span><span class="mb-isbn">${it.code}</span></label>`).join('');
      const cm = UI.modal(`<h3>✅ 인식된 바코드 확인 <span class="muted" style="font-size:12px;font-weight:400">· ${ordered.length}개 (위→아래)</span></h3>
        <p class="muted" style="font-size:12px;margin:-6px 0 10px">위에서 아래 순서로 정렬했습니다. 책과 비교해 <b>저장할 것만 체크</b>하세요.</p>
        <div class="mb-confirm-img"><img src="${url}" alt=""></div>
        <div class="mb-chks">${rows}</div>
        <div class="modal-actions"><button class="btn btn-ghost" id="mbc-cancel">취소</button><span style="flex:1"></span><button class="btn btn-primary" id="mbc-save">선택 저장</button></div>`,
        { onClose: () => { try { URL.revokeObjectURL(url); } catch (_) {} } });
      cm.el.querySelector('.modal').classList.add('modal-wide');
      cm.q('#mbc-cancel').addEventListener('click', cm.close);
      cm.q('#mbc-save').addEventListener('click', async () => {
        const sel = [...cm.el.querySelectorAll('.mb-chks input:checked')].map((x) => x.dataset.code);
        if (!sel.length) return UI.toast('저장할 바코드를 하나 이상 선택하세요', 'error');
        cm.close();
        setStatus(`⏳ ${sel.length}개 저장 중…`);
        for (const c of sel) await saveFile(upBlob, c, thumb);
        setStatus(`✓ ${sel.length}개 저장 완료`, 'ok');
      });
    }

    // 영역 지정 v2: 자동 후보 제시(구조텐서) + 박스별 실시간 ✓/✗ + 자동 인식분 미리 표시
    function regionPicker(file, img, upBlob, thumb, prefound) {
      const url = URL.createObjectURL(file);
      const boxes = []; let sx = 0, sy = 0, drawing = false, cur = null;
      const rm = UI.modal(`<h3>🎯 바코드 영역 지정 <span class="muted" style="font-size:12px;font-weight:400">· 바코드마다 드래그</span></h3>
        <div class="region-wrap" id="rpw"><img class="region-img" id="rpimg" src="${url}" alt=""><div class="rp-layer" id="rpboxes"></div></div>
        <p class="muted" id="rp-hint" style="font-size:12px;margin:8px 0">바코드 위를 드래그로 감싸면 즉시 인식됩니다. 초록 ✓ = 인식됨, 빨강 ✗ = 실패(더 넓게). 사각형을 탭하면 삭제.</p>
        <div class="modal-actions"><button class="btn btn-ghost" id="rp-clear">전체 지우기</button><span style="flex:1"></span><button class="btn btn-ghost" id="rp-cancel">취소</button><button class="btn btn-primary" id="rp-go">저장</button></div>`,
        { onClose: () => { try { URL.revokeObjectURL(url); } catch (_) {} } });
      rm.el.querySelector('.modal').classList.add('modal-wide');
      const imgEl = rm.q('#rpimg'), layer = rm.q('#rpboxes');
      const dispScale = () => (imgEl.clientWidth || img.naturalWidth) / img.naturalWidth;
      const fromNat = (r) => { const s = dispScale(); return { x: r.x * s, y: r.y * s, w: r.w * s, h: r.h * s }; };
      const toNat = (b, pad) => {
        const s = img.naturalWidth / (imgEl.clientWidth || img.naturalWidth);
        let x = b.x * s, y = b.y * s, w = b.w * s, h = b.h * s;
        const px = w * (pad || 0), py = h * (pad || 0);
        x = Math.max(0, x - px); y = Math.max(0, y - py);
        w = Math.min(img.naturalWidth - x, w + px * 2); h = Math.min(img.naturalHeight - y, h + py * 2);
        return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      };
      const overlap = (a, b) => {
        const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        return (ix * iy) / (Math.min(a.w * a.h, b.w * b.h) || 1) > 0.4;
      };
      function updateHint() {
        const ok = boxes.filter((b) => b.status === 'ok').length, bad = boxes.filter((b) => b.status === 'fail').length;
        const h = rm.q('#rp-hint'); if (h) h.textContent = `인식됨 ${ok}개${bad ? ` · 미인식 ${bad}개(더 넓게)` : ''} — 저장하면 각 ISBN 이름으로 저장됩니다.`;
      }
      function render() {
        layer.innerHTML = boxes.map((b, i) => {
          const label = b.status === 'ok' ? '✓ ' + String(b.code).slice(-4) : b.status === 'scanning' ? '⏳' : b.status === 'fail' ? '✗' : (i + 1);
          return `<div class="region-box rp-box rp-${b.status}" data-i="${i}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"><span class="rp-num">${label}</span></div>`;
        }).join('') + (cur ? `<div class="region-box" style="left:${cur.x}px;top:${cur.y}px;width:${cur.w}px;height:${cur.h}px"></div>` : '');
        layer.querySelectorAll('.rp-box').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); boxes.splice(+el.dataset.i, 1); render(); updateHint(); }));
      }
      async function decodeBox(b) {
        b.status = 'scanning'; render();
        let code = null;
        try { const r = await window.ISBN.scan(img, { region: toNat(b, 0.2), useOcr: false }); code = (r.candidates && r.candidates[0]) || null; } catch (_) {}
        if (!code) { try { const r = await window.ISBN.scan(img, { region: toNat(b, 0.45), useOcr: true }); code = (r.candidates && r.candidates[0]) || null; } catch (_) {} }
        b.code = (code && window.ISBN.isBookIsbn(code)) ? code : null;
        b.status = b.code ? 'ok' : 'fail'; render(); updateHint();
      }
      const pos = (e) => { const r = imgEl.getBoundingClientRect(); return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) }; };
      imgEl.addEventListener('pointerdown', (e) => { e.preventDefault(); drawing = true; const p = pos(e); sx = p.x; sy = p.y; cur = { x: sx, y: sy, w: 0, h: 0 }; try { imgEl.setPointerCapture(e.pointerId); } catch (_) {} render(); });
      imgEl.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pos(e); cur = { x: Math.min(sx, p.x), y: Math.min(sy, p.y), w: Math.abs(p.x - sx), h: Math.abs(p.y - sy) }; render(); });
      imgEl.addEventListener('pointerup', () => {
        drawing = false;
        if (cur && cur.w > 8 && cur.h > 8) { const b = { x: cur.x, y: cur.y, w: cur.w, h: cur.h, code: null, status: 'pending' }; boxes.push(b); cur = null; render(); decodeBox(b); }
        else { cur = null; render(); }
      });
      rm.q('#rp-clear').addEventListener('click', () => { boxes.length = 0; render(); updateHint(); });
      rm.q('#rp-cancel').addEventListener('click', rm.close);
      rm.q('#rp-go').addEventListener('click', async () => {
        if (boxes.some((b) => b.status === 'scanning' || b.status === 'pending')) return UI.toast('인식 중인 영역이 있어요. 잠시 후 다시.', 'info');
        const okBoxes = boxes.filter((b) => b.status === 'ok' && b.code);
        if (!okBoxes.length) return UI.toast('인식된 바코드가 없어요. 영역을 넉넉히 그려보세요.', 'info');
        rm.close();
        let n = 0; const seen = new Set();
        for (const b of okBoxes) { if (seen.has(b.code)) continue; seen.add(b.code); await saveFile(upBlob, b.code, thumb); n++; }
        const failN = boxes.filter((b) => b.status === 'fail').length;
        setStatus(`✓ ${n}개 저장${failN ? ` · ✗ ${failN}개 미인식` : ''}`, 'ok');
      });
      // 초기화: 자동 인식분(6) 미리 ✓ + 구조텐서 후보(1) 자동 제시→디코드→✓만 유지
      async function init() {
        for (const f of (prefound || [])) {
          if (f.box && f.code && window.ISBN.isBookIsbn(f.code)) boxes.push({ ...fromNat(f.box), code: f.code, status: 'ok' });
        }
        render(); updateHint();
        let regions = []; try { regions = window.ISBN.findBarcodeRegions(img) || []; } catch (_) {}
        for (const reg of regions.slice(0, 6)) {
          const db = fromNat(reg);
          if (boxes.some((b) => overlap(b, db))) continue;
          const b = { ...db, code: null, status: 'pending' }; boxes.push(b); render();
          await decodeBox(b);
          if (b.status !== 'ok') { const i = boxes.indexOf(b); if (i >= 0) boxes.splice(i, 1); render(); updateHint(); }
        }
      }
      if (imgEl.complete && imgEl.clientWidth) init(); else imgEl.addEventListener('load', init, { once: true });
      render();
    }

    cam.addEventListener('change', async () => { const files = [...cam.files]; cam.value = ''; for (const f of files) await handleFile(f); });
    m.q('#mb-shoot').addEventListener('click', () => { try { cam.click(); } catch (_) {} });
    m.q('#mb-done').addEventListener('click', m.close);
    renderList();
  }

  // ── 카메라(사진) 업로드: 촬영 → 각 사진 제목·비고 입력 → 업로드 ──────────
  function cameraReviewModal(files) {
    const urls = files.map((f) => URL.createObjectURL(f));
    const cleanup = () => urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} });
    const rows = files.map((f, i) => `
      <div class="cam-item" data-i="${i}">
        <img class="cam-thumb" src="${urls[i]}" alt="">
        <div class="cam-fields">
          <input class="input cam-title" placeholder="제목(선택)">
          <input class="input cam-note" placeholder="비고(선택)">
        </div>
        <button class="icon-btn cam-rm" data-rm="${i}" title="제거">${UI.icon('close')}</button>
      </div>`).join('');
    const loc = state.folder === '/' ? '홈' : state.folder;
    const m = UI.modal(`<h3>📷 촬영 업로드 <span class="muted" style="font-size:13px;font-weight:400">· ${files.length}장 → ${UI.escapeHtml(loc)}</span></h3>
      <p class="muted" style="font-size:12px;margin-bottom:10px">각 사진의 제목·비고를 입력하고 업로드하세요. (제목 비우면 자동 이름) · 바코드로 ISBN 파일을 만들려면 <b>📷 바코드 다건 촬영</b>을 이용하세요.</p>
      <div id="cam-list">${rows}</div>
      <div class="modal-actions"><button class="btn btn-ghost" id="cam-cancel">취소</button><button class="btn btn-primary" id="cam-go">⬆️ ${files.length}장 업로드</button></div>`,
      { onClose: cleanup });   // ✕·ESC·뒤로가기로 닫아도 objectURL 해제
    m.el.querySelector('.modal').classList.add('modal-wide');
    const kept = new Set(files.map((_, i) => i));
    const itemEl = (i) => m.el.querySelector(`.cam-item[data-i="${i}"]`);

    m.q('#cam-cancel').addEventListener('click', () => { cleanup(); m.close(); });
    m.el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      kept.delete(Number(b.dataset.rm)); b.closest('.cam-item').remove();
      if (!kept.size) { cleanup(); m.close(); }
      else m.q('#cam-go').textContent = `⬆️ ${kept.size}장 업로드`;
    }));

    m.q('#cam-go').addEventListener('click', () => {
      const count = kept.size;
      const targetOwner = state.ownerId;
      const targetFolder = state.folder;
      const items = [...kept].map((i) => {
        const item = itemEl(i);
        return {
          file: files[i],
          title: item.querySelector('.cam-title').value.trim(),
          note: item.querySelector('.cam-note').value.trim(),
        };
      });
      cleanup(); m.close();
      UI.toast(`${count}장 업로드 중… (백그라운드)`, 'info');
      uploadInBatches(items, targetFolder, targetOwner, (done, total) => UI.toast(`업로드 중… ${done}/${total}`, 'info'))
        .then(({ rejected }) => {
          if (rejected) UI.toast(`⚠️ ${rejected}장 차단됨`, 'error');
          UI.toast('촬영 업로드 완료 ✅', 'success');
          loadAll();
        })
        .catch((err) => UI.toast('업로드 실패: ' + err.message, 'error'));
    });
  }

  // ── 업로드된 이미지 파일을 바코드 스캔해 ISBN으로 제목 변경 (개별·다건) ──────────
  function loadImgEl(url) {
    return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('이미지 로드 실패')); im.src = url; });
  }
  // 저장된 파일 이미지를 받아 ISBN 스캔 → { isbn, candidates, method } (실패 시 null)
  async function scanStoredImage(id) {
    const res = await fetch(API.downloadUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' });
    if (!res.ok) throw new Error('이미지 불러오기 실패');
    const url = URL.createObjectURL(await res.blob());
    try { const img = await loadImgEl(url); return await window.ISBN.scan(img, { useOcr: true }); }
    finally { URL.revokeObjectURL(url); }
  }
  // items: 선택 항목 배열({type,id,name}) 또는 단일 파일. 이미지 파일만 대상.
  function barcodeRename(items) {
    if (!window.ISBN) return UI.toast('ISBN 인식 모듈을 사용할 수 없습니다', 'error');
    const imgs = items.filter((it) => it.type === 'file' && isImage(it.name));
    if (!imgs.length) return UI.toast('이미지 파일을 선택하세요', 'info');
    // 장수가 많으면 오래 걸린다 — 다른 탭에 가 있어도 끝난 걸 알 수 있게(U20)
    return withCompletionNotice(`바코드 제목변경 ${imgs.length}장`, () => barcodeRenameRun(imgs));
  }
  async function barcodeRenameRun(imgs) {
    const m = UI.modal(`<h3>📕 바코드로 제목 변경 <span class="muted" style="font-size:13px;font-weight:400">· ${imgs.length}개</span></h3>
      <div id="bc-prog" class="muted" style="padding:8px 0">준비 중…</div>
      <div class="modal-actions"><button class="btn btn-ghost" id="bc-cancel">중단</button></div>`);
    let cancelled = false; m.q('#bc-cancel').addEventListener('click', () => { cancelled = true; m.close(); });
    let done = 0, renamed = 0, titled = 0; const failed = []; const noteQueue = [];
    for (const it of imgs) {
      if (cancelled) break;
      m.q('#bc-prog').textContent = `${done + 1}/${imgs.length} 스캔 중… (${it.name})`;
      try {
        const r = await scanStoredImage(it.id);
        if (r && r.isbn) {
          const ext = (it.name.split('.').pop() || '').toLowerCase();
          // U12 · 도서정보가 설정돼 있으면 ISBN 숫자 대신 '제목(ISBN)' 으로 붙인다.
          // 조회가 안 되면 지금까지처럼 ISBN 만 쓴다 — 이름변경 자체가 실패하면 안 되므로.
          const book = bookLookupOn === false ? null : await lookupBook(r.isbn);
          const base = book && book.title ? `${sanitizeName(book.title)} (${r.isbn})` : r.isbn;
          await API.renameFile(it.id, base + (ext ? '.' + ext : ''));
          if (book && book.title) { titled++; if (book.author || book.publisher) noteQueue.push({ id: it.id, note: [book.author, book.publisher, book.pubDate].filter(Boolean).join(' · ') }); }
          renamed++;
        } else failed.push(it.name);
      } catch (_) { failed.push(it.name); }
      done++;
    }
    // 저자·출판사는 비고에 남겨 둔다(파일명이 길어지지 않게)
    for (const q of noteQueue) { try { await API.setNote(q.id, q.note); } catch (_) { /* 비고 실패는 넘어간다 */ } }
    if (!cancelled) m.close();
    if (renamed) { state.selected.clear(); await loadFiles(); }
    if (!cancelled) {
      const msg = `📕 ${renamed}개 제목 변경${titled ? ` · ${titled}개는 도서명까지` : ''}${failed.length ? ` · ${failed.length}개 실패(ISBN 못 찾음)` : ''}`;
      UI.toast(msg, failed.length && !renamed ? 'error' : 'success');
    }
  }

  // ── U12 · ISBN → 도서정보 ──────────────────
  // 서버가 대신 조회한다. 설정이 안 돼 있으면 한 번만 알려주고 그 뒤로는 조용히 건너뛴다.
  let bookLookupOn = null;            // null=모름 · false=미설정 · true=사용 가능
  const bookCache = new Map();
  const sanitizeName = (s) => String(s).replace(/[/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  async function lookupBook(isbn) {
    if (bookCache.has(isbn)) return bookCache.get(isbn);
    try {
      const r = await API.bookInfo(isbn);
      bookLookupOn = true;
      bookCache.set(isbn, r.book || null);
      return r.book || null;
    } catch (e) {
      if (e.status === 501 || (e.data && e.data.notConfigured)) {
        if (bookLookupOn === null) UI.toast('도서정보 자동 채우기가 아직 설정되지 않아 ISBN 만 사용합니다', 'info');
        bookLookupOn = false;
      }
      bookCache.set(isbn, null);
      return null;
    }
  }

  // ── 일괄 이름변경 (구성요소를 골라 조합: 앞텍스트·원본이름·날짜·연번) ──────────
  function bulkRenameModal(items) {
    const files = (items || []).filter((it) => it.type === 'file');
    if (files.length < 2) return UI.toast('파일을 2개 이상 선택하세요', 'info');
    files.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const splitExt = (nm) => { const i = nm.lastIndexOf('.'); return i > 0 ? [nm.slice(0, i), nm.slice(i)] : [nm, '']; };
    const now = new Date(); const p2 = (x) => String(x).padStart(2, '0');
    const todayIso = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
    const fmtDate = (iso, fmt) => { if (!iso) return ''; const [Y, M, D] = iso.split('-'); if (fmt === 'YYYYMMDD') return `${Y}${M}${D}`; if (fmt === 'YYMMDD') return `${Y.slice(2)}${M}${D}`; return `${Y}-${M}-${D}`; };
    const m = UI.modal(`<h3>🔢 일괄 이름변경 <span class="muted" style="font-size:13px;font-weight:400">· ${files.length}개</span></h3>
      <p class="muted" style="font-size:12px;margin-bottom:10px">넣을 항목을 켜서 순서대로 조합됩니다. (확장자는 유지)</p>
      <div class="br-build">
        <div class="br-item">
          <label class="br-opt"><input type="checkbox" id="br-usePrefix"><span class="br-name">앞 텍스트</span><input class="input br-inline" id="br-prefix" placeholder="예: 정산" maxlength="40" disabled></label>
          <p class="br-desc">이름 맨 앞에 붙일 고정 글자</p>
        </div>
        <div class="br-item">
          <label class="br-opt"><input type="checkbox" id="br-useName" checked><span class="br-name">원본 이름</span></label>
          <p class="br-desc">기존 파일 이름을 그대로 사용</p>
        </div>
        <div class="br-item">
          <label class="br-opt"><input type="checkbox" id="br-useDate"><span class="br-name">날짜</span><input class="input br-inline" id="br-datepick" type="date" value="${todayIso}" disabled><select class="input br-inline" id="br-date" disabled><option>YYYY-MM-DD</option><option>YYYYMMDD</option><option>YYMMDD</option></select></label>
          <p class="br-desc">기본은 오늘 · 원하면 특정 날짜 선택</p>
        </div>
        <div class="br-item">
          <label class="br-opt"><input type="checkbox" id="br-useSeq"><span class="br-name">연번</span><span class="br-inline2">시작 <input class="input" id="br-start" type="number" value="1" min="0" style="width:64px" disabled> 자릿수 <select class="input" id="br-pad" disabled><option value="1">1</option><option value="2">2</option><option value="3" selected>3</option><option value="4">4</option></select></span></label>
          <p class="br-desc">001, 002 … 순서대로 번호를 붙입니다</p>
        </div>
        <div class="br-item br-sep-row">
          <span class="br-name">구분자</span>
          <select class="input br-inline" id="br-sep"><option value="_">_ (밑줄)</option><option value="-">- (하이픈)</option><option value=" ">공백</option><option value="">없음</option></select>
          <p class="br-desc">항목 사이를 잇는 문자</p>
        </div>
      </div>
      <div class="field" style="margin-top:12px"><label>미리보기</label><div id="br-prev" class="br-prev"></div></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="br-cancel">취소</button><button class="btn btn-primary" id="br-go">적용</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    // 체크박스로 개별 입력 활성/비활성
    const bind = (cb, ...ctrls) => { const on = m.q(cb).checked; ctrls.forEach((c) => { const el = m.q(c); if (el) el.disabled = !on; }); };
    const syncEnabled = () => { bind('#br-usePrefix', '#br-prefix'); bind('#br-useDate', '#br-datepick', '#br-date'); bind('#br-useSeq', '#br-start', '#br-pad'); };
    const buildName = (base, idx) => {
      const sep = m.q('#br-sep').value;
      const parts = [];
      if (m.q('#br-usePrefix').checked && m.q('#br-prefix').value.trim()) parts.push(m.q('#br-prefix').value.trim());
      if (m.q('#br-useName').checked) parts.push(base);
      if (m.q('#br-useDate').checked) parts.push(fmtDate(m.q('#br-datepick').value || todayIso, m.q('#br-date').value));
      if (m.q('#br-useSeq').checked) { const start = parseInt(m.q('#br-start').value, 10) || 0; const pad = parseInt(m.q('#br-pad').value, 10) || 1; parts.push(String(start + idx).padStart(pad, '0')); }
      return parts.join(sep).replace(/[/\\]/g, '_').replace(/[\x00-\x1f]/g, '').trim();
    };
    function renderPrev() {
      syncEnabled();
      const rows = files.slice(0, 8).map((f, i) => { const [base, ext] = splitExt(f.name); const nb = buildName(base, i); return `<div class="br-line"><span class="old">${UI.escapeHtml(f.name)}</span><span class="arr">→</span><span class="new ${nb ? '' : 'bad'}">${UI.escapeHtml(nb ? nb + ext : '(빈 이름)')}</span></div>`; }).join('');
      m.q('#br-prev').innerHTML = rows + (files.length > 8 ? `<div class="muted" style="font-size:12px;margin-top:4px">… 외 ${files.length - 8}개</div>` : '');
    }
    m.el.querySelectorAll('.br-build input, .br-build select').forEach((el) => { el.addEventListener('input', renderPrev); el.addEventListener('change', renderPrev); });
    renderPrev();
    m.q('#br-cancel').addEventListener('click', m.close);
    m.q('#br-go').addEventListener('click', async () => {
      const plan = files.map((f, i) => { const [base, ext] = splitExt(f.name); const nb = buildName(base, i); return { id: f.id, nb, nn: nb + ext }; });
      if (plan.some((p) => !p.nb)) return UI.toast('빈 이름이 생깁니다. 항목을 하나 이상 켜주세요.', 'error');
      const btn = m.q('#br-go'); btn.disabled = true; btn.innerHTML = '<span class="btn-spin"></span>변경 중…';
      let ok = 0; const fail = [];
      for (const p of plan) { try { await API.renameFile(p.id, p.nn); ok++; } catch (_) { fail.push(p.nn); } }
      m.close(); state.selected.clear(); await loadFiles();
      UI.toast(`🔢 ${ok}개 이름변경${fail.length ? ` · ${fail.length}개 실패` : ''}`, fail.length && !ok ? 'error' : 'success');
    });
  }

  // Content-Disposition에서 파일명 추출 (filename*=UTF-8'' 우선, 없으면 filename=)
  function filenameFromCD(cd, fallback) {
    cd = cd || '';
    let m = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(cd);
    if (m) { try { return decodeURIComponent(m[1].trim().replace(/^["']|["']$/g, '')); } catch { return m[1].trim(); } }
    m = /filename="?([^";]+)"?/i.exec(cd);
    return m ? m[1].trim() : fallback;
  }

  // ── 이미지 썸네일 (그리드 뷰, 지연 로딩) ──────────
  // objectURL 은 원본 blob 을 잡아둠 → LRU 상한 + 폐기 시 revoke, 계정전환·로그아웃 시 전체 해제(메모리 누수 방지)
  const thumbCache = new Map(); // fileId -> objectURL (삽입순 = LRU)
  const THUMB_MAX = 120;
  function thumbGet(id) { if (!thumbCache.has(id)) return null; const u = thumbCache.get(id); thumbCache.delete(id); thumbCache.set(id, u); return u; } // 최근 사용을 뒤로
  function thumbPut(id, url) {
    thumbCache.set(id, url);
    while (thumbCache.size > THUMB_MAX) { const oldest = thumbCache.keys().next().value; const ou = thumbCache.get(oldest); thumbCache.delete(oldest); try { URL.revokeObjectURL(ou); } catch (_) {} }
  }
  function thumbClear() { for (const u of thumbCache.values()) { try { URL.revokeObjectURL(u); } catch (_) {} } thumbCache.clear(); }
  const isImage = (name) => ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes((name.split('.').pop() || '').toLowerCase());
  function loadThumbsIn(root) {
    const els = (root || document).querySelectorAll('[data-thumb]'); if (!els.length || !('IntersectionObserver' in window)) return;
    const setImg = (el, url) => { el.innerHTML = `<img class="thumb-img" alt="" src="${url}">`; };
    const io = new IntersectionObserver((ents) => {
      ents.forEach((en) => {
        if (!en.isIntersecting) return; const el = en.target; io.unobserve(el); const id = el.dataset.thumb;
        const cached = thumbGet(id); if (cached) return setImg(el, cached);
        fetch(API.downloadUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' })
          .then((r) => r.ok ? r.blob() : Promise.reject()).then((b) => { const u = URL.createObjectURL(b); thumbPut(id, u); setImg(el, u); }).catch(() => {});
      });
    }, { rootMargin: '150px' });
    els.forEach((el) => io.observe(el));
  }
  function loadThumbs() { loadThumbsIn(document.getElementById('listing')); }

  // ── 파일 미리보기 (우측 패널) ──────────────────────────
  const PV_IMG = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico']);
  const PV_TXT = new Set(['txt', 'md', 'log', 'json', 'xml', 'yml', 'yaml', 'html', 'css', 'js', 'ts', 'sql', 'ini', 'cfg', 'env']);
  const PV_OFFICE = new Set(['xlsx', 'xls', 'xlsm', 'csv']);   // 표 형식(엑셀/CSV)은 표로 렌더
  const PV_PPT = new Set(['pptx', 'ppsx']);                    // 서버 변환 실패 시 텍스트+이미지 폴백 가능
  const PV_DOC = new Set(['ppt', 'pptx', 'ppsx', 'pps', 'doc', 'docx', 'odp', 'odt', 'rtf']); // 서버 PDF 로 완전 레이아웃 렌더
  const canPreview = (name) => { const e = (name.split('.').pop() || '').toLowerCase(); return PV_IMG.has(e) || PV_TXT.has(e) || PV_OFFICE.has(e) || PV_DOC.has(e) || e === 'pdf'; };
  let pvObjUrl = null, pvCurrentId = null, pvExtraUrls = [], pvKeysHooked = false;
  function revokeExtra() { pvExtraUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} }); pvExtraUrls = []; }
  function closePreview() {
    const panel = document.getElementById('preview-panel'); if (!panel) return;
    panel.classList.add('hidden'); panel.setAttribute('aria-hidden', 'true');
    document.getElementById('preview-backdrop')?.classList.remove('show');
    document.body.classList.remove('pv-open');
    const body = document.getElementById('pp-body'); if (body) body.innerHTML = '';
    if (pvObjUrl) { URL.revokeObjectURL(pvObjUrl); pvObjUrl = null; }
    revokeExtra();
    pvCurrentId = null; applySelectionClasses();
  }
  // U5 · 지금 목록(정렬·필터 반영)에서 미리보기 가능한 파일들 — 좌우 넘기기 대상
  function pvSiblings() {
    return sortItems(filteredFiles(), false).filter((f) => canPreview(f.name)).map((f) => ({ id: String(f.id), name: f.name }));
  }
  function pvStep(delta) {
    const sib = pvSiblings(); if (sib.length < 2 || pvCurrentId == null) return;
    const i = sib.findIndex((f) => f.id === String(pvCurrentId));
    if (i < 0) return;
    const next = sib[(i + delta + sib.length) % sib.length];   // 끝에서 순환
    if (next && next.id !== String(pvCurrentId)) openPreview(next.id);
  }
  function pvUpdateNav() {
    const pos = document.getElementById('pp-pos'), prev = document.getElementById('pp-prev'), next = document.getElementById('pp-next');
    if (!pos || !prev || !next) return;
    const sib = pvSiblings(); const i = sib.findIndex((f) => f.id === String(pvCurrentId));
    const many = sib.length > 1 && i >= 0;
    pos.textContent = many ? `${i + 1}/${sib.length}` : '';
    prev.disabled = next.disabled = !many;
    prev.classList.toggle('hidden', !many); next.classList.toggle('hidden', !many); pos.classList.toggle('hidden', !many);
  }
  function openPreview(id) {
    const panel = document.getElementById('preview-panel'); if (!panel) return;
    const f = state.files.find((x) => String(x.id) === String(id));
    const name = f ? f.name : '파일'; const ext = (name.split('.').pop() || '').toLowerCase();
    if (pvObjUrl) { URL.revokeObjectURL(pvObjUrl); pvObjUrl = null; }
    revokeExtra();
    pvCurrentId = id;
    panel.classList.remove('hidden'); panel.setAttribute('aria-hidden', 'false');
    document.getElementById('preview-backdrop')?.classList.add('show');
    document.body.classList.add('pv-open');
    const nm = document.getElementById('pp-name'); nm.textContent = name; nm.title = name;
    pvUpdateNav();
    applySelectionClasses();
    const body = document.getElementById('pp-body');
    body.innerHTML = '<p class="muted pp-msg">불러오는 중…</p>';
    if (PV_DOC.has(ext)) { renderDocPdf(body, id, ext); return; } // PPT·워드 등은 서버 PDF 로 완전 렌더
    fetch(API.downloadUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error('불러오기 실패'); return r.blob(); })
      .then(async (blob) => {
        if (pvCurrentId !== id) return;                       // 그 사이 다른 파일을 열었으면 무시
        if (PV_IMG.has(ext)) { pvObjUrl = URL.createObjectURL(blob); body.innerHTML = `<img class="pp-img" alt="" src="${pvObjUrl}">`; }
        else if (ext === 'pdf') { pvObjUrl = URL.createObjectURL(blob); body.innerHTML = `<iframe class="pp-frame" src="${pvObjUrl}"></iframe>`; }
        else if (PV_OFFICE.has(ext)) { await renderSheetPreview(body, blob); }
        else { let text = await blob.text(); if (text.length > 200000) text = text.slice(0, 200000) + '\n…(생략됨)'; const pre = document.createElement('pre'); pre.className = 'pp-text'; pre.textContent = text; body.innerHTML = ''; body.appendChild(pre); }
      })
      .catch((e) => { if (pvCurrentId === id) body.innerHTML = `<p class="muted pp-msg" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; });
  }
  // 오피스 문서 → 서버에서 PDF 로 변환해 완전한 레이아웃으로 렌더. 변환 불가/실패 시 폴백(사유 표시).
  async function renderDocPdf(body, id, ext) {
    body.innerHTML = '<p class="muted pp-msg">📄 레이아웃 변환 중… (처음 한 번만 잠시 걸려요)</p>';
    let status = 0;
    try {
      const r = await fetch(API.pdfUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' });
      status = r.status;
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      if (pvCurrentId !== id) return;
      pvObjUrl = URL.createObjectURL(blob);
      body.innerHTML = `<iframe class="pp-frame" src="${pvObjUrl}"></iframe>`;
      return;
    } catch (_) { /* 아래에서 폴백 */ }
    if (pvCurrentId !== id) return;
    const reason = status === 404 ? '백엔드가 아직 업데이트되지 않았습니다(서버 재배포 필요).'
      : status === 501 ? '서버에 문서 변환기(LibreOffice)가 설치되어 있지 않습니다.'
        : status === 415 ? '변환할 수 없는 형식입니다.'
          : status ? `변환 실패(${status}).` : '서버에 연결하지 못했습니다.';
    const banner = `<div class="pp-sheet-note">⚠️ 완전 레이아웃(PDF) 미리보기를 못 불러왔습니다 — ${UI.escapeHtml(reason)} 아래는 내용 미리보기입니다.</div>`;
    if (PV_PPT.has(ext)) {                                     // pptx·ppsx 는 텍스트+이미지 폴백 + 사유 배너
      try {
        const fb = await (await fetch(API.downloadUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' })).blob();
        if (pvCurrentId !== id) return;
        await renderPptPreview(body, fb, id);
        if (pvCurrentId === id) body.insertAdjacentHTML('afterbegin', banner);
      } catch (_) { if (pvCurrentId === id) body.innerHTML = banner; }
    } else if (pvCurrentId === id) {
      body.innerHTML = banner + '<p class="muted pp-msg">다운로드해서 확인해 주세요.</p>';
    }
  }
  // 엑셀/CSV 미리보기 — 표가 크면 앞 N행 × M열만 읽어 렌더(로딩 지연 방지)
  const PV_MAX_ROWS = 100, PV_MAX_COLS = 40;
  let xlsxLoading = null;
  function ensureXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (xlsxLoading) return xlsxLoading;
    xlsxLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.min.js?v=95'; s.onload = () => res(window.XLSX); s.onerror = () => { xlsxLoading = null; rej(new Error('엑셀 뷰어를 불러오지 못했습니다.')); }; document.head.appendChild(s); });
    return xlsxLoading;
  }
  // U21 · 시트 탭: 탭 줄은 위에 고정하고 표만 갈아끼운다(탭을 눌러도 탭 위치가 흔들리지 않게).
  //   탭마다 행×열 규모를 함께 보여주고, 빈 시트는 흐리게 표시한다.
  async function renderSheetPreview(body, blob) {
    let XLSX; try { XLSX = await ensureXLSX(); } catch (e) { body.innerHTML = `<p class="muted pp-msg">${UI.escapeHtml(e.message)}</p>`; return; }
    let wb; try { wb = XLSX.read(await blob.arrayBuffer(), { type: 'array' }); } catch (_) { body.innerHTML = '<p class="muted pp-msg">시트를 읽을 수 없습니다.</p>'; return; }
    const names = wb.SheetNames || []; const esc = UI.escapeHtml;
    if (!names.length) { body.innerHTML = '<p class="muted pp-msg">시트가 없습니다.</p>'; return; }
    const dims = {};
    for (const n of names) {
      const ws = wb.Sheets[n];
      if (ws && ws['!ref']) { const r = XLSX.utils.decode_range(ws['!ref']); dims[n] = { rows: r.e.r - r.s.r + 1, cols: r.e.c - r.s.c + 1 }; }
      else dims[n] = { rows: 0, cols: 0 };
    }
    const tabs = names.length > 1
      ? `<div class="pp-sheet-tabs" role="tablist">${names.map((n) => `<button type="button" role="tab" class="pp-sheet-tab${dims[n].rows ? '' : ' pp-tab-blank'}" data-sheet="${esc(n)}" title="${esc(n)} · ${dims[n].rows}행 × ${dims[n].cols}열">${esc(n)}<span class="pp-tab-dim num">${dims[n].rows ? `${dims[n].rows}×${dims[n].cols}` : '비어있음'}</span></button>`).join('')}</div>`
      : '';
    body.innerHTML = tabs + '<div class="pp-sheet-pane" id="pp-sheet-pane"></div>';
    const pane = body.querySelector('#pp-sheet-pane');
    const renderSheet = (sn) => {
      const ws = wb.Sheets[sn];
      body.querySelectorAll('[data-sheet]').forEach((el) => el.classList.toggle('on', el.dataset.sheet === sn));
      if (!ws || !ws['!ref']) { pane.innerHTML = '<p class="muted pp-msg">빈 시트입니다.</p>'; return; }
      const range = XLSX.utils.decode_range(ws['!ref']);
      const totalRows = dims[sn].rows, totalCols = dims[sn].cols;
      let truncated = false;
      if (range.e.r > range.s.r + PV_MAX_ROWS - 1) { range.e.r = range.s.r + PV_MAX_ROWS - 1; truncated = true; }
      if (range.e.c > range.s.c + PV_MAX_COLS - 1) { range.e.c = range.s.c + PV_MAX_COLS - 1; truncated = true; }
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, range: XLSX.utils.encode_range(range), blankrows: false, defval: '' });
      const note = truncated ? `<div class="pp-sheet-note">📏 표가 커서 앞 ${Math.min(PV_MAX_ROWS, totalRows)}행 × ${Math.min(PV_MAX_COLS, totalCols)}열만 표시 · 전체 ${totalRows}행 × ${totalCols}열 (전체는 다운로드)</div>` : '';
      const table = `<div class="pp-sheet-scroll"><table class="pp-sheet"><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c == null ? '' : String(c))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      pane.innerHTML = note + table;
      pane.scrollTop = 0;
    };
    body.querySelectorAll('[data-sheet]').forEach((el) => el.addEventListener('click', () => renderSheet(el.dataset.sheet)));
    renderSheet(names.find((n) => dims[n].rows) || names[0]);   // 첫 '내용 있는' 시트부터
  }
  // ── PPTX 미리보기 — 슬라이드별 이미지 + 텍스트 (pptx 는 XML 압축파일) ──────────
  const PV_MAX_SLIDES = 40;
  let jszipLoading = null;
  function ensureJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (jszipLoading) return jszipLoading;
    jszipLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jszip.min.js?v=96'; s.onload = () => res(window.JSZip); s.onerror = () => { jszipLoading = null; rej(new Error('슬라이드 뷰어를 불러오지 못했습니다.')); }; document.head.appendChild(s); });
    return jszipLoading;
  }
  const decodeXml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, '&');
  function resolveZipPath(base, target) {          // base='ppt/slides/slide1.xml', target='../media/x.png'
    if (target.startsWith('/')) return target.slice(1);
    const parts = (base.replace(/\/[^/]*$/, '') + '/' + target).split('/'), out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.' && p !== '') out.push(p); }
    return out.join('/');
  }
  async function renderPptPreview(body, blob, id) {
    let JSZip; try { JSZip = await ensureJSZip(); } catch (e) { body.innerHTML = `<p class="muted pp-msg">${UI.escapeHtml(e.message)}</p>`; return; }
    let zip; try { zip = await JSZip.loadAsync(await blob.arrayBuffer()); } catch (_) { body.innerHTML = '<p class="muted pp-msg">슬라이드를 읽을 수 없습니다.</p>'; return; }
    if (pvCurrentId !== id) return;
    const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => parseInt(a.match(/(\d+)/)[1], 10) - parseInt(b.match(/(\d+)/)[1], 10));
    if (!slides.length) { body.innerHTML = '<p class="muted pp-msg">슬라이드가 없습니다.</p>'; return; }
    const total = slides.length, shown = slides.slice(0, PV_MAX_SLIDES), esc = UI.escapeHtml;
    const cards = [];
    for (let i = 0; i < shown.length; i++) {
      const sname = shown[i];
      let xml = ''; try { xml = await zip.file(sname).async('string'); } catch (_) {}
      if (pvCurrentId !== id) return;                // 그 사이 다른 파일 열림
      const texts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1])).filter((t) => t.trim());
      const imgs = [];
      const relFile = zip.file(sname.replace(/slides\/(slide\d+)\.xml$/, 'slides/_rels/$1.xml.rels'));
      if (relFile) {
        let rel = ''; try { rel = await relFile.async('string'); } catch (_) {}
        const map = {};
        for (const m of rel.matchAll(/<Relationship\b[^>]*>/g)) { const t = m[0], idm = t.match(/Id="([^"]+)"/), tg = t.match(/Target="([^"]+)"/), ty = t.match(/Type="([^"]+)"/); if (idm && tg && ty && /image/i.test(ty[1])) map[idm[1]] = tg[1]; }
        for (const m of xml.matchAll(/r:embed="([^"]+)"/g)) {
          const tgt = map[m[1]]; if (!tgt) continue;
          const mf = zip.file(resolveZipPath(sname, tgt)); if (!mf) continue;
          try { const u = URL.createObjectURL(await mf.async('blob')); pvExtraUrls.push(u); imgs.push(u); } catch (_) {}
          if (imgs.length >= 6) break;
        }
      }
      cards.push({ n: i + 1, texts, imgs });
    }
    if (pvCurrentId !== id) return;
    const note = total > shown.length ? `<div class="pp-sheet-note">📏 슬라이드가 많아 앞 ${shown.length}장만 표시 · 전체 ${total}장 (전체는 다운로드)</div>` : '';
    body.innerHTML = note + '<div class="pp-ppt">' + cards.map((c) => `
      <div class="pp-slide"><div class="pp-slide-n">슬라이드 ${c.n} / ${total}</div>
        ${c.imgs.length ? `<div class="pp-slide-imgs">${c.imgs.map((u) => `<img src="${u}" alt="">`).join('')}</div>` : ''}
        ${c.texts.length ? `<div class="pp-slide-text">${c.texts.map((t) => `<p>${esc(t)}</p>`).join('')}</div>` : (c.imgs.length ? '' : '<p class="pp-slide-empty">(텍스트 없음)</p>')}
      </div>`).join('') + '</div>';
  }

  // 재고조사 '가상 파일'(.bjsa): 더블클릭하면 다운로드 대신 재고조사 화면(사진·체크)을 그 목록으로 연다.
  const isStockAuditFile = (name) => /\.bjsa$/i.test(String(name || ''));
  async function openStockAuditFile(item) {
    try {
      const res = await fetch(API.downloadUrl(item.id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include' });
      if (!res.ok) throw new Error('파일을 열 수 없습니다 (' + res.status + ')');
      const j = await res.json();
      const disc = Array.isArray(j) ? j : (j.disc || j.data || []);
      if (!Array.isArray(disc) || !disc.length) return UI.toast('열 수 있는 재고조사 목록이 없습니다.', 'error');
      stockAuditModal(false, { disc, folder: state.folder || '/', branchName: j.branchName || '' });   // 파일이 있는 현재 폴더 = 사진 저장 폴더
    } catch (e) { UI.toast(e.message || '열기 실패', 'error'); }
  }
  async function downloadFile(id) {
    // 이미 목록에 아는 파일명이 있으면 그것을 기본값으로 (헤더를 못 읽어도 이름 보존)
    const known = state.files.find((x) => String(x.id) === String(id));
    const name0 = known ? known.name : 'download';
    const t = Xfer.add(name0, 'down');
    const ctrl = new AbortController(); t.setAbort(() => ctrl.abort());
    try {
      const res = await fetch(API.downloadUrl(id), { headers: { Authorization: 'Bearer ' + API.getToken() }, credentials: 'include', signal: ctrl.signal });
      if (!res.ok) throw new Error('다운로드 실패 (' + res.status + ')');
      const name = filenameFromCD(res.headers.get('content-disposition'), name0);
      const total = Number(res.headers.get('content-length')) || 0;
      let blob;
      if (res.body && res.body.getReader) { // 스트림으로 받아 진행률 표시
        const reader = res.body.getReader(); const parts = []; let loaded = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); loaded += value.length; t.update(loaded, total || loaded); }
        blob = new Blob(parts);
      } else { blob = await res.blob(); }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
      t.done();
    } catch (err) { if (t.canceled() || err.name === 'AbortError') { t.fail('취소됨'); } else { t.fail(err.message); UI.toast(err.message, 'error'); } }
  }

  async function deleteFile(id) {
    const f = state.files.find((x) => String(x.id) === String(id));
    const ok = await UI.confirm({ title: '파일 삭제', danger: true, confirmText: '휴지통으로', message: `'${f?.name || '이 파일'}'을(를) 삭제할까요?\n관리자 휴지통에서 복원할 수 있습니다.` });
    if (!ok) return;
    try { await API.deleteFile(id); UI.toast('삭제됨 (휴지통 이동)', 'success', undoOpts([id], [])); loadFiles(); } catch (err) { UI.toast(err.message, 'error'); }
  }

  async function deleteFolder(path) {
    const name = path.split('/').pop();
    const fid = (state.folders.find((x) => x.path === path) || {}).id;
    const ok = await UI.confirm({ title: '폴더 삭제', danger: true, confirmText: '휴지통으로', message: `'${name}' 폴더와 그 안의 모든 파일을 삭제할까요?\n관리자 휴지통에서 복원할 수 있습니다.` });
    if (!ok) return;
    try { await API.deleteFolder(path, state.ownerId); UI.toast('폴더 삭제됨 (휴지통 이동)', 'success', undoOpts([], fid ? [fid] : [])); loadAll(); } catch (err) { UI.toast(err.message, 'error'); }
  }

  function newFolderModal() {
    const parent = state.folder === '/' ? '' : state.folder;
    const short = (s) => (s.length > 8 ? s.slice(0, 8) + '…' : s);
    const branchCells = state.branches.map((b) =>
      `<label class="branch-cell" title="${UI.escapeHtml(b.name)}"><input type="checkbox" value="${UI.escapeHtml(b.name)}"><span>${UI.escapeHtml(short(b.name))}</span></label>`
    ).join('');
    const m = UI.modal(`<h3>새 폴더 (현재 위치: ${UI.escapeHtml(state.folder)})</h3>
      <div class="seg" id="seg"><button class="seg-btn on" data-mode="normal">일반 폴더</button><button class="seg-btn" data-mode="branch">영업점 폴더</button></div>
      <div class="pane-wrap">
        <div class="pane" id="pane-normal"><div class="field" style="margin-top:14px"><label>폴더 이름</label><input class="input" id="fn" placeholder="예: 2026-보고서"></div>${stylePickerHTML('📁', '')}</div>
        <div class="pane hidden" id="pane-branch">
          <div style="display:flex;align-items:center;margin:12px 0 10px">
            <span class="muted" style="font-size:13px">현재 폴더 아래에 선택한 영업점 폴더를 생성합니다.</span>
            <div style="flex:1"></div>
            <label class="autosort"><input type="checkbox" id="branch-all"> 전체 선택</label>
          </div>
          <div class="branch-grid">${branchCells || '<span class="muted">등록된 영업점이 없습니다. 관리자 페이지에서 추가하세요.</span>'}</div>
        </div>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">만들기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    const picker = wireStylePicker(m);
    let mode = 'normal';
    m.el.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.mode === mode) return;
      mode = b.dataset.mode;
      m.el.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      m.animate(() => {
        m.q('#pane-normal').classList.toggle('hidden', mode !== 'normal');
        m.q('#pane-branch').classList.toggle('hidden', mode !== 'branch');
      });
    }));
    m.q('#branch-all')?.addEventListener('change', (e) => {
      m.el.querySelectorAll('#pane-branch input[type=checkbox][value]').forEach((c) => { c.checked = e.target.checked; c.closest('.branch-cell').classList.toggle('on', e.target.checked); });
    });
    m.el.querySelectorAll('.branch-cell input').forEach((c) => c.addEventListener('change', () => c.closest('.branch-cell').classList.toggle('on', c.checked)));
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => {
      try {
        if (mode === 'normal') {
          const name = m.q('#fn').value.trim().replace(/\//g, ''); if (!name) return;
          await API.createFolder(parent + '/' + name, state.ownerId, picker.icon, picker.color);
        } else {
          const picked = [...m.el.querySelectorAll('#pane-branch input[value]:checked')].map((x) => x.value);
          if (picked.length === 0) return UI.toast('영업점을 하나 이상 선택하세요', 'error');
          for (const name of picked) await API.createFolder(parent + '/' + name, state.ownerId);
        }
        m.close(); UI.toast('폴더 생성됨', 'success'); loadAll();
      } catch (err) { UI.toast(err.message, 'error'); }
    });
    setTimeout(() => m.q('#fn')?.focus(), 50);
  }

  function noteModal(id) {
    const f = state.files.find((x) => String(x.id) === String(id));
    const m = UI.modal(`<h3>비고 — ${UI.escapeHtml(f.name)}</h3><div class="field"><label>메모 (최대 2000자)</label><textarea class="input" id="note" rows="4" placeholder="예: 2분기 매출 원본">${UI.escapeHtml(f.note || '')}</textarea></div>${f.noteUpdatedAt ? `<p class="muted" style="font-size:12px">최근 수정: ${new Date(f.noteUpdatedAt).toLocaleString('ko-KR')}</p>` : ''}<div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">저장</button></div>`);
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => { try { await API.setNote(id, m.q('#note').value); m.close(); UI.toast('비고 저장됨', 'success'); loadFiles(); } catch (err) { UI.toast(err.message, 'error'); } });
    setTimeout(() => m.q('#note').focus(), 50);
  }

  function folderNoteModal(path) {
    const f = state.folders.find((x) => x.path === path) || { name: path.split('/').pop(), note: '' };
    const m = UI.modal(`<h3>폴더 비고 — ${UI.escapeHtml(f.name)}</h3><div class="field"><label>메모 (최대 2000자)</label><textarea class="input" id="note" rows="4" placeholder="예: 2026년 지점별 정산자료">${UI.escapeHtml(f.note || '')}</textarea></div><div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">저장</button></div>`);
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => { try { await API.setFolderNote(path, m.q('#note').value, state.ownerId); m.close(); UI.toast('폴더 비고 저장됨', 'success'); loadFiles(); } catch (err) { UI.toast(err.message, 'error'); } });
    setTimeout(() => m.q('#note').focus(), 50);
  }

  // ── 인라인 이름변경 (모달 없이 항목에서 바로 편집) ──────────
  function inlineRename(type, ref) {
    const key = type === 'folder' ? `folder:${ref}` : `file:${ref}`;
    let row; try { row = document.querySelector(`#listing [data-row-key="${CSS.escape(key)}"]`); } catch { row = null; }
    const nameEl = row && row.querySelector('.name-cell, .file-name, .mcard-name');
    if (!nameEl) return type === 'file' ? renameFileModal(ref) : folderSettingsModal(ref); // 폴백: 모달
    if (nameEl.querySelector('.inline-rename')) return;
    const cur = type === 'folder' ? String(ref).split('/').pop() : ((state.files.find((f) => String(f.id) === String(ref)) || {}).name || '');
    const orig = nameEl.innerHTML;
    const input = document.createElement('input');
    input.className = 'input inline-rename'; input.value = cur;
    nameEl.innerHTML = ''; nameEl.appendChild(input);
    input.focus();
    const dot = cur.lastIndexOf('.');
    input.setSelectionRange(0, (type === 'file' && dot > 0) ? dot : cur.length);
    let done = false;
    const cancel = () => { if (done) return; done = true; nameEl.innerHTML = orig; };
    const commit = async () => {
      if (done) return; const v = input.value.trim();
      if (!v || v === cur) return cancel();
      done = true;
      try {
        if (type === 'file') {
          // 확장자 유지: 새 이름에 원래 확장자가 없으면 자동으로 붙임
          const od = cur.lastIndexOf('.'); const ext = od > 0 ? cur.slice(od) : '';
          const finalName = (ext && !v.toLowerCase().endsWith(ext.toLowerCase())) ? v + ext : v;
          await API.renameFile(ref, finalName);
        } else { const parent = String(ref).slice(0, String(ref).lastIndexOf('/')) || ''; await API.renameFolder(ref, parent + '/' + v, state.ownerId); }
        UI.toast('이름 변경됨', 'success'); loadAll();
      } catch (e) { UI.toast(e.message, 'error'); nameEl.innerHTML = orig; }
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); cancel(); } });
    input.addEventListener('blur', commit);
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  // ── 우클릭 컨텍스트 메뉴 ──────────
  let ctxEl = null;
  const ctxKey = (e) => { if (e.key === 'Escape') closeCtx(); };
  function closeCtx() { if (!ctxEl) return; ctxEl.remove(); ctxEl = null; document.removeEventListener('click', closeCtx); document.removeEventListener('keydown', ctxKey); window.removeEventListener('scroll', closeCtx, true); }
  function showContextMenu(x, y, items) {
    closeCtx();
    const el = document.createElement('div'); el.className = 'ctx-menu';
    el.innerHTML = items.map((it, i) => it.sep ? '<div class="ctx-sep"></div>' : `<button class="ctx-item${it.danger ? ' danger' : ''}" data-ci="${i}"><span class="ci-ic">${it.icon || ''}</span>${UI.escapeHtml(it.label)}</button>`).join('');
    document.body.appendChild(el);
    el.style.left = Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top = Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 8)) + 'px';
    el.querySelectorAll('[data-ci]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const it = items[Number(b.dataset.ci)]; closeCtx(); it.onClick(); }));
    ctxEl = el;
    setTimeout(() => { document.addEventListener('click', closeCtx); document.addEventListener('keydown', ctxKey); window.addEventListener('scroll', closeCtx, true); }, 0);
  }
  // 잠긴 파일에 자물쇠를 붙인다. 사유가 있으면 툴팁으로.
  const lockBadge = (f) => (f && f.lockedBy ? `<span class="lock-badge" title="${UI.escapeHtml(f.lockNote || '잠긴 파일 — 지우기·이름변경·이동이 막혀 있습니다')}">🔒</span>` : '');

  // ── U10 · 파일 잠금 ───────────────────────
  const lockedFile = (id) => { const f = state.files.find((x) => String(x.id) === String(id)); return f && f.lockedBy ? f : null; };
  async function toggleLock(id) {
    const f = state.files.find((x) => String(x.id) === String(id));
    if (!f) return;
    try {
      if (f.lockedBy) { await API.unlockFile(id); UI.toast('잠금을 풀었습니다', 'success'); }
      else {
        const note = await UI.prompt({ title: '🔒 파일 잠그기', label: '왜 잠그는지(선택)', placeholder: '예: 결산 확정본 — 수정 금지',
          message: '잠긴 파일은 누구도 지우거나 이름을 바꾸거나 옮길 수 없습니다.\n(읽기·다운로드는 그대로 됩니다)' });
        if (note === null) return;
        await API.lockFile(id, note);
        UI.toast('잠갔습니다 🔒', 'success');
      }
      loadFiles(true);
    } catch (e) { UI.toast(e.message, 'error'); }
  }

  // ── U6 · 다운로드 이력 ────────────────────
  const HIST_LABEL = { download: '⬇️ 다운로드', bulk_zip: '📦 압축 다운로드', create_share: '🔗 공유 생성',
    lock_file: '🔒 잠금', unlock_file: '🔓 잠금 해제', rename: '✏️ 이름 변경', upload: '⬆️ 업로드' };
  async function historyModal(id) {
    const m = UI.modal(`<h3>📜 이 파일의 이력</h3><div id="hist-body"><p class="muted">불러오는 중…</p></div>
      <div class="modal-actions"><button class="btn btn-primary" id="hc">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#hc').addEventListener('click', m.close);
    try {
      const d = await API.fileHistory(id);
      const esc = UI.escapeHtml;
      const rows = d.items.map((it) => `<tr>
        <td>${esc(HIST_LABEL[it.action] || it.action)}</td>
        <td>${esc(it.by)}</td>
        <td class="num muted">${new Date(it.at).toLocaleString('ko-KR')}</td>
        <td class="muted" style="font-size:11px">${esc(it.ip || '')}</td></tr>`).join('');
      m.q('#hist-body').innerHTML = `
        <p class="muted" style="font-size:12px;margin:-4px 0 10px">${esc(d.file.folder)} · ${esc(d.file.name)}</p>
        ${d.shares.links ? `<div class="hist-share">🔗 공유 링크 ${d.shares.links}개 · 이 링크로 ${d.shares.downloads}회 받아 갔습니다. <span class="muted">${esc(d.note)}</span></div>` : ''}
        ${rows ? `<div class="table-wrap"><table class="hl-table"><thead><tr><th>행위</th><th>사람</th><th class="num">시각</th><th>IP</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : '<p class="muted">아직 기록이 없습니다.</p>'}`;
    } catch (e) { m.q('#hist-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
  }

  // ── U9 · 폴더 템플릿 ──────────────────────
  async function templateModal() {
    const m = UI.modal(`<h3>📐 폴더 템플릿</h3>
      <p class="muted" style="font-size:12px;margin:-6px 0 12px">자주 쓰는 폴더 구조를 저장해 두고, 원하는 위치에 한 번에 만듭니다.</p>
      <div id="tpl-list"><p class="muted">불러오는 중…</p></div>
      <div class="tpl-new">
        <div class="dash-h" style="margin:14px 0 8px">새 템플릿 만들기</div>
        <div class="field"><label>이름</label><input class="input" id="tpl-name" placeholder="예: 영업점 도면 세트"></div>
        <div class="field"><label>폴더 구조 <span class="muted" style="font-weight:400">— 한 줄에 하나. <code>도면/1층</code> 처럼 하위 폴더도 가능</span></label>
          <textarea class="input" id="tpl-paths" rows="5" placeholder="도면&#10;도면/1층&#10;도면/지하&#10;사진"></textarea></div>
        ${state.user.role === 'admin' ? '<label class="tpl-shared"><input type="checkbox" id="tpl-shared"> 모든 계정이 쓰는 공용 템플릿으로 저장</label>' : ''}
        <button class="btn btn-secondary btn-sm" id="tpl-save" style="margin-top:8px">저장</button>
      </div>
      <div class="modal-actions"><button class="btn btn-primary" id="tc">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#tc').addEventListener('click', m.close);

    async function refresh() {
      try {
        const { templates } = await API.folderTemplates(state.ownerId);
        const esc = UI.escapeHtml;
        m.q('#tpl-list').innerHTML = templates.length ? templates.map((t) => `
          <div class="tpl-row">
            <div class="tpl-main"><b>${esc(t.name)}</b>${t.shared ? '<span class="tpl-badge">공용</span>' : ''}
              <div class="muted" style="font-size:11px">${esc(t.paths.slice(0, 6).join(' · '))}${t.paths.length > 6 ? ` 외 ${t.paths.length - 6}개` : ''}</div></div>
            <button class="btn btn-sm btn-primary" data-apply="${t.id}">여기에 만들기</button>
            <button class="btn btn-sm btn-ghost" data-tdel="${t.id}" title="템플릿 삭제">🗑️</button>
          </div>`).join('') : '<p class="muted">아직 저장된 템플릿이 없습니다.</p>';
        m.el.querySelectorAll('[data-apply]').forEach((el) => el.addEventListener('click', async () => {
          el.disabled = true;
          try {
            const r = await API.applyTemplate(el.dataset.apply, state.folder, state.ownerId);
            UI.toast(`${r.created.length}개 폴더를 만들었습니다 (${prettyPath(state.folder)})`, 'success');
            m.close(); loadAll();
          } catch (e) { UI.toast(e.message, 'error'); el.disabled = false; }
        }));
        m.el.querySelectorAll('[data-tdel]').forEach((el) => el.addEventListener('click', async () => {
          if (!(await UI.confirm({ title: '템플릿 삭제', danger: true, message: '이 템플릿을 지울까요? (이미 만든 폴더는 그대로 남습니다)' }))) return;
          try { await API.deleteFolderTemplate(el.dataset.tdel, state.ownerId); refresh(); } catch (e) { UI.toast(e.message, 'error'); }
        }));
      } catch (e) { m.q('#tpl-list').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    m.q('#tpl-save').addEventListener('click', async () => {
      const name = m.q('#tpl-name').value.trim();
      const paths = m.q('#tpl-paths').value.split('\n').map((x) => x.trim()).filter(Boolean);
      if (!name) return UI.toast('이름을 입력하세요', 'error');
      if (!paths.length) return UI.toast('폴더를 한 줄에 하나씩 입력하세요', 'error');
      try {
        await API.saveFolderTemplate({ name, paths, shared: !!m.q('#tpl-shared')?.checked }, state.ownerId);
        m.q('#tpl-name').value = ''; m.q('#tpl-paths').value = '';
        UI.toast('템플릿을 저장했습니다', 'success'); refresh();
      } catch (e) { UI.toast(e.message, 'error'); }
    });
    refresh();
  }

  // ── U20 · 긴 작업 백그라운드 알림 ──────────
  // 압축·일괄 처리는 몇 분씩 걸린다. 사람들은 그동안 다른 탭으로 가 있고,
  // 돌아왔을 때 "끝났는지" 알 방법이 없다. 끝나면 알려준다 —
  // 화면을 보고 있으면 토스트로, 다른 탭에 가 있었으면 브라우저 알림으로.
  let notifPermAsked = false;
  async function ensureDesktopNotice() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    if (notifPermAsked) return false;
    notifPermAsked = true;
    try { return (await Notification.requestPermission()) === 'granted'; } catch (_) { return false; }
  }
  // 오래 걸릴 수 있는 작업을 감싸면, 끝났을 때 상황에 맞게 알려준다.
  //   label: 작업 이름 · minMs: 이보다 짧게 끝나면 굳이 알리지 않는다
  async function withCompletionNotice(label, fn, { minMs = 4000 } = {}) {
    const started = Date.now();
    let wentAway = false;
    const onHide = () => { if (document.visibilityState === 'hidden') wentAway = true; };
    document.addEventListener('visibilitychange', onHide);
    // 오래 걸릴 낌새가 보이면 미리 알림 권한을 물어 둔다(끝난 뒤에 묻는 건 늦다)
    const askTimer = setTimeout(() => { ensureDesktopNotice(); }, 3000);
    try {
      const out = await fn();
      const took = Date.now() - started;
      if (took >= minMs) {
        const msg = `${label} 완료 · ${Math.round(took / 1000)}초 걸렸습니다`;
        if (wentAway && document.visibilityState === 'hidden' && await ensureDesktopNotice()) {
          try {
            const n = new Notification('북적북적', { body: msg, tag: 'bj-job', icon: 'assets/logo.svg?v=227' });
            n.onclick = () => { window.focus(); n.close(); };
          } catch (_) { UI.toast(msg, 'success'); }
        } else UI.toast(msg, 'success');
      }
      return out;
    } finally {
      clearTimeout(askTimer);
      document.removeEventListener('visibilitychange', onHide);
    }
  }

  // ── U22 · 이미지 자동 회전·압축 ────────────
  // 휴대폰 사진은 대개 4000px에 5MB가 넘고, EXIF 방향값 때문에 옆으로 누워 보이기도 한다.
  // 올리기 전에 브라우저에서 바로 세우고 줄인다 — 전송도 빠르고 용량도 아낀다.
  const IMG_MAX_SIDE = 2400;          // 긴 변 상한(문서·도면을 읽기엔 충분)
  const IMG_MIN_BYTES = 900 * 1024;   // 이보다 작으면 건드리지 않는다
  const IMG_QUALITY = 0.82;
  const shrinkable = (f) => /^image\/(jpeg|png|webp)$/i.test(f.type || '') && f.size >= IMG_MIN_BYTES;

  async function shrinkImage(file) {
    try {
      // createImageBitmap 이 EXIF 방향을 반영해 준다(imageOrientation:'from-image').
      // 지원하지 않는 브라우저에서는 원본을 그대로 쓴다 — 실패해도 업로드는 되어야 한다.
      let bmp;
      try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
      catch (_) { bmp = await createImageBitmap(file); }
      const long = Math.max(bmp.width, bmp.height);
      const scale = long > IMG_MAX_SIDE ? IMG_MAX_SIDE / long : 1;
      const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
      bmp.close && bmp.close();
      const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', IMG_QUALITY));
      if (!blob || blob.size >= file.size) return null;      // 오히려 커지면 원본이 낫다
      const name = file.name.replace(/\.(png|webp|jpeg)$/i, '.jpg');
      return { file: new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified }), before: file.size, after: blob.size };
    } catch (_) { return null; }     // 무슨 일이 있어도 원본으로 넘어간다
  }

  // 업로드 직전에 이미지들을 손봐 준다. 바뀐 게 있으면 얼마나 줄었는지 알려준다.
  async function prepareForUpload(files) {
    const list = [...files];
    const targets = list.filter(shrinkable);
    if (!targets.length) return list;
    let saved = 0, changed = 0;
    const out = [];
    for (const f of list) {
      if (!shrinkable(f)) { out.push(f); continue; }
      const r = await shrinkImage(f);
      if (r) { out.push(r.file); saved += r.before - r.after; changed++; }
      else out.push(f);
    }
    if (changed) UI.toast(`사진 ${changed}장을 자동으로 바로 세우고 줄였습니다 · ${UI.bytes(saved)} 절약`, 'info');
    return out;
  }

  function openContextFor(e, isFolder, item) {
    const items = isFolder ? [
      { icon: '📂', label: '열기', onClick: () => openFolder(item.path) },
      { icon: '🔗', label: '폴더 공유', onClick: () => folderShareModal(item.path) },
      { icon: '📥', label: '업로드 요청', onClick: () => uploadRequestModal(item.path) },
      { icon: '⚙️', label: '폴더 설정', onClick: () => folderSettingsModal(item.path) },
      { icon: '📐', label: '템플릿으로 하위 폴더 만들기', onClick: () => { openFolder(item.path); setTimeout(templateModal, 250); } },
      { icon: '📝', label: '비고', onClick: () => folderNoteModal(item.path) },
      { icon: '✏️', label: '이름 변경', onClick: () => inlineRename('folder', item.path) },
      { sep: true },
      { icon: (state.folders.find((x) => x.path === item.path) || {}).fav ? '⭐' : '☆', label: '즐겨찾기', onClick: () => toggleFavFolder(item.path) },
      { icon: '🗑️', label: '삭제', danger: true, onClick: () => deleteFolder(item.path) },
    ] : [
      { icon: '⬇️', label: '다운로드', onClick: () => downloadFile(item.id) },
      ...(canPreview(item.name) ? [{ icon: '👁️', label: '미리보기', onClick: () => openPreview(item.id) }] : []),
      { icon: '🔗', label: '공유 링크', onClick: () => shareModal(item.id) },
      { icon: '🏷️', label: '태그', onClick: () => tagPickerModal(item.id) },
      { icon: '📝', label: '비고', onClick: () => noteModal(item.id) },
      { icon: '✏️', label: '이름 변경', onClick: () => inlineRename('file', item.id) },
      { icon: '📜', label: '이력 보기', onClick: () => historyModal(item.id) },
      { icon: lockedFile(item.id) ? '🔓' : '🔒', label: lockedFile(item.id) ? '잠금 해제' : '파일 잠금', onClick: () => toggleLock(item.id) },
      ...((window.ISBN && isImage(item.name)) ? [{ icon: '📕', label: '바코드로 제목변경', onClick: () => barcodeRename([{ type: 'file', id: String(item.id), name: item.name }]) }] : []),
      { sep: true },
      { icon: (state.files.find((x) => String(x.id) === String(item.id)) || {}).fav ? '⭐' : '☆', label: '즐겨찾기', onClick: () => toggleFavFile(item.id) },
      { icon: '🗑️', label: '삭제', danger: true, onClick: () => deleteFile(item.id) },
    ];
    showContextMenu(e.clientX, e.clientY, items);
  }

  function renameFileModal(id) {
    const f = state.files.find((x) => String(x.id) === String(id));
    const m = UI.modal(`<h3>파일 이름 변경</h3><div class="field"><label>새 파일 이름 (확장자 포함)</label><input class="input" id="nm" value="${UI.escapeHtml(f.name)}"></div><div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">변경</button></div>`);
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => { try { await API.renameFile(id, m.q('#nm').value.trim()); m.close(); UI.toast('이름 변경됨', 'success'); loadFiles(); } catch (err) { UI.toast(err.message, 'error'); } });
    setTimeout(() => { const i = m.q('#nm'); i.focus(); const dot = f.name.lastIndexOf('.'); i.setSelectionRange(0, dot > 0 ? dot : f.name.length); }, 50);
  }

  // 아이콘/색상 선택 UI HTML 생성
  function stylePickerHTML(curIcon, curColor) {
    const icons = FOLDER_ICONS.map((ic) => `<button type="button" class="ipick ${ic === (curIcon || '📁') ? 'on' : ''}" data-icon="${ic}">${ic}</button>`).join('');
    const colors = FOLDER_COLORS.map((c) => `<button type="button" class="cpick ${c === (curColor || '') ? 'on' : ''}" data-color="${c}" style="${c ? `background:${c}` : ''}" title="${c || '기본'}">${c ? '' : '✕'}</button>`).join('');
    return `<div class="field"><label>폴더 모양</label><div class="icon-picker">${icons}</div></div>
      <div class="field"><label>폴더 색상</label><div class="color-picker">${colors}</div></div>`;
  }
  function wireStylePicker(m) {
    let icon = m.el.querySelector('.ipick.on')?.dataset.icon || '📁';
    let color = m.el.querySelector('.cpick.on')?.dataset.color || '';
    m.el.querySelectorAll('.ipick').forEach((b) => b.addEventListener('click', () => { icon = b.dataset.icon; m.el.querySelectorAll('.ipick').forEach((x) => x.classList.toggle('on', x === b)); }));
    m.el.querySelectorAll('.cpick').forEach((b) => b.addEventListener('click', () => { color = b.dataset.color; m.el.querySelectorAll('.cpick').forEach((x) => x.classList.toggle('on', x === b)); }));
    return { get icon() { return icon; }, get color() { return color; } };
  }

  function folderSettingsModal(path) {
    const name = path.split('/').pop(); const parent = path.slice(0, path.lastIndexOf('/'));
    const f = state.folders.find((x) => x.path === path) || {};
    const st = f.icon || f.color ? f : folderStyle(path);
    const curCover = f.cover || folderStyle(path).cover || null;
    const m = UI.modal(`<h3>폴더 설정</h3>
      <div class="field"><label>폴더 이름</label><input class="input" id="nm" value="${UI.escapeHtml(name)}"></div>
      ${stylePickerHTML(st.icon, st.color)}
      <div class="field"><label>커버 이미지 <span class="muted" style="font-weight:400;font-size:12px">· 폴더 안 사진 하나를 대표로</span></label>
        <div class="cover-picker" id="cover-pick"><p class="muted" style="font-size:13px">불러오는 중…</p></div>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost" id="c">취소</button><button class="btn btn-primary" id="ok">저장</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    const picker = wireStylePicker(m);
    let coverSel = curCover ? String(curCover) : '';
    // 폴더 안 이미지 목록을 불러와 커버 후보로 표시
    (async () => {
      try {
        const list = await API.listFiles(path, state.ownerId);
        const imgs = (list.files || []).filter((x) => isImage(x.name));
        const box = m.q('#cover-pick');
        if (!imgs.length) { box.innerHTML = '<p class="muted" style="font-size:13px">이 폴더에 이미지 파일이 없습니다.</p>'; return; }
        box.innerHTML = `<button type="button" class="cover-opt cover-none${coverSel ? '' : ' on'}" data-cover="">없음</button>` +
          imgs.map((x) => `<button type="button" class="cover-opt${coverSel === String(x.id) ? ' on' : ''}" data-cover="${x.id}" data-thumb="${x.id}" title="${UI.escapeHtml(x.name)}">🖼️</button>`).join('');
        box.querySelectorAll('[data-cover]').forEach((b) => b.addEventListener('click', () => { coverSel = b.dataset.cover; box.querySelectorAll('.cover-opt').forEach((x) => x.classList.toggle('on', x === b)); }));
        loadThumbsIn(box); // 썸네일 지연 로딩
      } catch (_) { m.q('#cover-pick').innerHTML = '<p class="muted" style="font-size:13px">목록을 불러오지 못했습니다.</p>'; }
    })();
    m.q('#c').addEventListener('click', m.close);
    m.q('#ok').addEventListener('click', async () => {
      const nn = m.q('#nm').value.trim().replace(/\//g, ''); if (!nn) return;
      try {
        let target = path;
        if (nn !== name) { const r = await API.renameFolder(path, (parent || '') + '/' + nn, state.ownerId); target = r.path || (parent || '') + '/' + nn; if (state.folder === path || state.folder.startsWith(path + '/')) state.folder = target; }
        await API.setFolderStyle(target, picker.icon, picker.color, state.ownerId, coverSel || '');
        m.close(); UI.toast('폴더 설정 저장됨', 'success'); loadAll();
      } catch (err) { UI.toast(err.message, 'error'); }
    });
    setTimeout(() => m.q('#nm').focus(), 50);
  }

  // 업로드 요청 링크: 생성 + 목록 + 취소
  function uploadRequestModal(folder) {
    const fname = folder === '/' ? '홈(최상위)' : folder.split('/').filter(Boolean).pop();
    const m = UI.modal(`<h3>📥 업로드 요청 링크</h3>
      <p class="muted" style="font-size:13px;margin-bottom:10px"><b>${UI.escapeHtml(fname)}</b> 폴더로 외부인이 로그인 없이 업로드할 수 있는 링크를 만듭니다.</p>
      <div class="field"><label>링크 이름(외부에 표시)</label><input class="input" id="ur-label" value="${UI.escapeHtml(fname)}"></div>
      <div style="display:flex;gap:10px">
        <div class="field" style="flex:1"><label>만료</label><select class="input" id="ur-exp"><option value="0">무기한</option><option value="1">1일</option><option value="7" selected>7일</option><option value="30">30일</option></select></div>
        <div class="field" style="flex:1"><label>최대 개수</label><input class="input num" id="ur-mf" type="number" min="1" placeholder="무제한"></div>
        <div class="field" style="flex:1"><label>최대 용량(GB)</label><input class="input num" id="ur-mg" type="number" min="0.1" step="0.1" placeholder="무제한"></div>
      </div>
      <div class="field"><label>비밀번호 (선택, 권장)</label><input class="input" id="ur-pw" type="text" placeholder="비우면 없음"></div>
      ${reasonField()}
      ${notifyFields('수신')}
      <div style="text-align:right"><button class="btn btn-primary btn-sm" id="ur-gen">＋ 링크 생성</button></div>
      <div id="ur-result"></div>
      <hr class="manual-hr" style="margin:16px 0 12px">
      <div class="muted" style="font-size:12px;margin-bottom:6px">이 폴더의 기존 링크</div>
      <div id="ur-list"><p class="muted" style="font-size:13px">불러오는 중…</p></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="ur-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#ur-close').addEventListener('click', m.close);
    async function refresh() {
      try {
        const { requests } = await API.uploadRequests(state.ownerId);
        const mine = requests.filter((r) => r.folder === folder);
        if (!mine.length) { m.q('#ur-list').innerHTML = '<p class="muted" style="font-size:13px">아직 없습니다.</p>'; return; }
        m.q('#ur-list').innerHTML = mine.map((r) => {
          const cap = [r.maxFiles ? `${r.uploadedCount}/${r.maxFiles}개` : `${r.uploadedCount}개`, r.maxBytes ? `${UI.bytes(r.uploadedBytes)}/${UI.bytes(r.maxBytes)}` : UI.bytes(r.uploadedBytes)].join(' · ');
          const badges = [r.hasPassword ? '🔒' : '', r.disabled ? '중지' : '', r.expiresAt ? UI.date(r.expiresAt) + '까지' : '무기한'].filter(Boolean).join(' · ');
          return `<div class="ur-row"><div style="flex:1;min-width:0"><b>${UI.escapeHtml(r.label)}</b> <span class="muted" style="font-size:12px">${badges}</span><br><span class="muted" style="font-size:11px">받음 ${cap}</span></div>
            <button class="btn btn-sm btn-ghost" data-copy="${UI.escapeHtml(location.origin + '/upload.html?t=' + r.token)}">📋 복사</button>
            <button class="btn btn-sm btn-danger" data-del="${r.id}">취소</button></div>`;
        }).join('');
        m.el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard?.writeText(b.dataset.copy); UI.toast('링크 복사됨', 'success'); }));
        m.el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { try { await API.deleteUploadRequest(b.dataset.del, state.ownerId); UI.toast('취소됨', 'success'); refresh(); } catch (e) { UI.toast(e.message, 'error'); } }));
      } catch (e) { m.q('#ur-list').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    m.q('#ur-gen').addEventListener('click', async () => {
      try {
        const r = await API.createUploadRequest({
          folder, ownerId: state.ownerId, label: m.q('#ur-label').value.trim(),
          expiresInDays: parseInt(m.q('#ur-exp').value, 10) || 0, password: m.q('#ur-pw').value.trim(),
          maxFiles: parseInt(m.q('#ur-mf').value, 10) || 0, maxGb: parseFloat(m.q('#ur-mg').value) || 0,
          reason: reasonVal(m), ...notifyValues(m),
        });
        m.animate(() => { m.q('#ur-result').innerHTML = `<div class="field" style="margin-top:10px"><label>업로드 링크</label><input class="input" id="ur-lnk" readonly value="${UI.escapeHtml(r.url)}"></div><button class="btn btn-secondary btn-sm" id="ur-copy">📋 복사</button>`; });
        m.q('#ur-lnk').select();
        m.q('#ur-copy').addEventListener('click', () => { m.q('#ur-lnk').select(); navigator.clipboard?.writeText(r.url); UI.toast('링크 복사됨', 'success'); });
        refresh();
      } catch (e) { UI.toast(e.message, 'error'); }
    });
    refresh();
  }

  // 폴더 단위 공유(읽기 전용) 링크: 생성 + 목록 + 취소
  function folderShareModal(folder) {
    const fname = folder === '/' ? '홈(최상위)' : folder.split('/').filter(Boolean).pop();
    const m = UI.modal(`<h3>🔗 폴더 공유 (읽기 전용)</h3>
      <p class="muted" style="font-size:13px;margin-bottom:10px"><b>${UI.escapeHtml(fname)}</b> 폴더와 그 하위를 외부인이 <b>다운로드만</b> 할 수 있는 링크입니다. (업로드·이동·다른 폴더 접근 불가)</p>
      <div class="field"><label>링크 이름(외부에 표시)</label><input class="input" id="fs-label" value="${UI.escapeHtml(fname)}"></div>
      <div style="display:flex;gap:10px">
        <div class="field" style="flex:1"><label>만료</label><select class="input" id="fs-exp"><option value="0">무기한</option><option value="1">1일</option><option value="7" selected>7일</option><option value="30">30일</option></select></div>
        <div class="field" style="flex:1"><label>비밀번호 (선택)</label><input class="input" id="fs-pw" type="text" placeholder="비우면 없음"></div>
      </div>
      ${reasonField()}
      ${notifyFields('다운로드')}
      <div style="text-align:right"><button class="btn btn-primary btn-sm" id="fs-gen">＋ 링크 생성</button></div>
      <div id="fs-result"></div>
      <hr class="manual-hr" style="margin:16px 0 12px">
      <div class="muted" style="font-size:12px;margin-bottom:6px">이 폴더의 기존 공유</div>
      <div id="fs-list"><p class="muted" style="font-size:13px">불러오는 중…</p></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="fs-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#fs-close').addEventListener('click', m.close);
    async function refresh() {
      try {
        const { shares } = await API.folderShares(state.ownerId);
        const mine = shares.filter((r) => r.folder === folder);
        m.q('#fs-list').innerHTML = mine.length ? mine.map((r) => `<div class="ur-row"><div style="flex:1;min-width:0"><b>${UI.escapeHtml(r.label)}</b> <span class="muted" style="font-size:12px">${[r.hasPassword ? '🔒' : '', r.expiresAt ? UI.date(r.expiresAt) + '까지' : '무기한', '조회 ' + r.viewCount].join(' · ')}</span></div>
          <button class="btn btn-sm btn-ghost" data-copy="${UI.escapeHtml(location.origin + '/folder.html?t=' + r.token)}">📋</button><button class="btn btn-sm btn-danger" data-del="${r.id}">취소</button></div>`).join('') : '<p class="muted" style="font-size:13px">아직 없습니다.</p>';
        m.el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard?.writeText(b.dataset.copy); UI.toast('링크 복사됨', 'success'); }));
        m.el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { try { await API.deleteFolderShare(b.dataset.del, state.ownerId); UI.toast('취소됨', 'success'); refresh(); } catch (e) { UI.toast(e.message, 'error'); } }));
      } catch (e) { m.q('#fs-list').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    m.q('#fs-gen').addEventListener('click', async () => {
      try {
        const r = await API.createFolderShare({ folder, ownerId: state.ownerId, label: m.q('#fs-label').value.trim(), expiresInDays: parseInt(m.q('#fs-exp').value, 10) || 0, password: m.q('#fs-pw').value.trim(), reason: reasonVal(m), ...notifyValues(m) });
        m.animate(() => { m.q('#fs-result').innerHTML = `<div class="field" style="margin-top:10px"><label>공유 링크</label><input class="input" id="fs-lnk" readonly value="${UI.escapeHtml(r.url)}"></div><button class="btn btn-secondary btn-sm" id="fs-copy">📋 복사</button>`; });
        m.q('#fs-lnk').select();
        m.q('#fs-copy').addEventListener('click', () => { m.q('#fs-lnk').select(); navigator.clipboard?.writeText(r.url); UI.toast('링크 복사됨', 'success'); });
        refresh();
      } catch (e) { UI.toast(e.message, 'error'); }
    });
    refresh();
  }

  // 공유 링크 관리 (내가 만든 파일/압축/폴더 공유)
  function shareManageModal() {
    const m = UI.modal(`<h3>🔗 공유 관리</h3><div id="sm-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-primary" id="sm-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#sm-close').addEventListener('click', m.close);
    async function load() {
      try {
        const [a, b, c] = await Promise.all([API.myShares(), API.folderShares(state.ownerId), API.uploadRequests(state.ownerId)]);
        const kindIco = { file: '📄', zip: '🗜️' };
        const fileRows = a.shares.map((s) => {
          const meta = [s.hasPassword ? '🔒' : '', s.maxDownloads != null ? `${s.downloadCount}/${s.maxDownloads}회` : `${s.downloadCount}회`, s.expiresAt ? UI.date(s.expiresAt) + '까지' : '무기한'].filter(Boolean).join(' · ');
          return `<div class="ur-row"><div style="flex:1;min-width:0">${kindIco[s.kind] || '📄'} <b>${UI.escapeHtml(s.name)}</b><br><span class="muted" style="font-size:11px">${meta}</span>${s.reason ? `<br><span class="muted" style="font-size:11px">💬 ${UI.escapeHtml(s.reason)}</span>` : ''}</div>
            <button class="btn btn-sm btn-ghost" data-bar="${UI.escapeHtml(s.token)}" data-barname="${UI.escapeHtml(s.name)}" title="바코드로 받기(1차원 바코드 스캐너)">▮▯▮</button><button class="btn btn-sm btn-ghost" data-copy="${UI.escapeHtml(location.origin + '/share.html?t=' + s.token)}">📋</button><button class="btn btn-sm btn-danger" data-dels="${s.id}">폐기</button></div>`;
        }).join('') || '<p class="muted" style="font-size:13px">파일/압축 공유가 없습니다.</p>';
        const folderRows = b.shares.map((s) => {
          const meta = [s.hasPassword ? '🔒' : '', s.expiresAt ? UI.date(s.expiresAt) + '까지' : '무기한', '조회 ' + s.viewCount].filter(Boolean).join(' · ');
          return `<div class="ur-row"><div style="flex:1;min-width:0">📁 <b>${UI.escapeHtml(s.label)}</b> <span class="muted" style="font-size:11px">${UI.escapeHtml(s.folder)}</span><br><span class="muted" style="font-size:11px">${meta}</span>${s.reason ? `<br><span class="muted" style="font-size:11px">💬 ${UI.escapeHtml(s.reason)}</span>` : ''}</div>
            <button class="btn btn-sm btn-ghost" data-copy="${UI.escapeHtml(location.origin + '/folder.html?t=' + s.token)}">📋</button><button class="btn btn-sm btn-danger" data-delf="${s.id}">폐기</button></div>`;
        }).join('') || '<p class="muted" style="font-size:13px">폴더 공유가 없습니다.</p>';
        const reqRows = c.requests.map((r) => {
          const cap = [r.maxFiles ? `${r.uploadedCount}/${r.maxFiles}개` : `${r.uploadedCount}개`, r.maxBytes ? `${UI.bytes(r.uploadedBytes)}/${UI.bytes(r.maxBytes)}` : UI.bytes(r.uploadedBytes)].join(' · ');
          const meta = [r.hasPassword ? '🔒' : '', r.disabled ? '중지' : '', r.expiresAt ? UI.date(r.expiresAt) + '까지' : '무기한', '받음 ' + cap].filter(Boolean).join(' · ');
          return `<div class="ur-row"><div style="flex:1;min-width:0">📥 <b>${UI.escapeHtml(r.label)}</b> <span class="muted" style="font-size:11px">${UI.escapeHtml(r.folder)}</span><br><span class="muted" style="font-size:11px">${meta}</span>${r.reason ? `<br><span class="muted" style="font-size:11px">💬 ${UI.escapeHtml(r.reason)}</span>` : ''}</div>
            <button class="btn btn-sm btn-ghost" data-copy="${UI.escapeHtml(location.origin + '/upload.html?t=' + r.token)}">📋</button><button class="btn btn-sm btn-danger" data-delu="${r.id}">폐기</button></div>`;
        }).join('') || '<p class="muted" style="font-size:13px">업로드 요청 링크가 없습니다.</p>';
        m.q('#sm-body').innerHTML = `<div class="muted" style="font-size:12px;margin-bottom:4px">파일 · 압축 공유</div>${fileRows}
          <hr class="manual-hr" style="margin:14px 0 10px"><div class="muted" style="font-size:12px;margin-bottom:4px">폴더 공유(읽기 전용)</div>${folderRows}
          <hr class="manual-hr" style="margin:14px 0 10px"><div class="muted" style="font-size:12px;margin-bottom:4px">업로드 요청(외부 업로드)</div>${reqRows}`;
        m.el.querySelectorAll('[data-copy]').forEach((x) => x.addEventListener('click', () => { navigator.clipboard?.writeText(x.dataset.copy); UI.toast('링크 복사됨', 'success'); }));
        m.el.querySelectorAll('[data-bar]').forEach((x) => x.addEventListener('click', () => shareBarcode(x.dataset.bar, x.dataset.barname)));
        m.el.querySelectorAll('[data-dels]').forEach((x) => x.addEventListener('click', async () => { try { await API.deleteShare(x.dataset.dels); UI.toast('폐기됨', 'success'); load(); } catch (e) { UI.toast(e.message, 'error'); } }));
        m.el.querySelectorAll('[data-delf]').forEach((x) => x.addEventListener('click', async () => { try { await API.deleteFolderShare(x.dataset.delf, state.ownerId); UI.toast('폐기됨', 'success'); load(); } catch (e) { UI.toast(e.message, 'error'); } }));
        m.el.querySelectorAll('[data-delu]').forEach((x) => x.addEventListener('click', async () => { try { await API.deleteUploadRequest(x.dataset.delu, state.ownerId); UI.toast('폐기됨', 'success'); load(); } catch (e) { UI.toast(e.message, 'error'); } }));
      } catch (e) { m.q('#sm-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    load();
  }

  // 공유 옵션(만료·비밀번호·횟수) 공통 필드/값/결과
  // 공유별 알림 옵트인 (인앱) — 활동 발생 시 만든 사람에게 알림(상단 🔔)
  function notifyFields(kindLabel) {
    return `<div class="field"><label class="set-check"><input type="checkbox" id="nt-inapp"> 🔔 ${kindLabel || '활동'} 시 인앱 알림 받기</label></div>`;
  }
  const notifyValues = (m) => ({ notifyInapp: !!(m.q('#nt-inapp') && m.q('#nt-inapp').checked) });
  // 공유 생성 사유(선택 메모) — 공유 관리에서 표시
  function reasonField() { return `<div class="field"><label>생성 사유 (선택)</label><input class="input" id="sh-reason" maxlength="300" placeholder="예: 2분기 정산 자료 전달용"></div>`; }
  const reasonVal = (m) => (m.q('#sh-reason') ? m.q('#sh-reason').value.trim() : '');
  function shareOptionFields() {
    return `<div class="field"><label>만료 기간</label><select class="input" id="exp"><option value="0">무기한</option><option value="1">1일</option><option value="7">7일</option><option value="30">30일</option></select></div>
      <div class="field"><label>비밀번호 (선택)</label><input class="input" id="spw" type="text" placeholder="비우면 없음"></div>
      <div class="field"><label>다운로드 횟수 제한 (선택)</label><input class="input num" id="smax" type="number" min="1" placeholder="비우면 무제한"></div>
      ${reasonField()}
      ${notifyFields('다운로드')}`;
  }
  const shareOptionValues = (m) => ({ expiresInDays: parseInt(m.q('#exp').value, 10) || 0, password: m.q('#spw').value.trim(), maxDownloads: parseInt(m.q('#smax').value, 10) || 0, reason: reasonVal(m), ...notifyValues(m) });
  function shareResult(m, url) {
    const qrBtn = (state.qrEnabled ? `<button class="btn btn-secondary btn-sm" id="qrbtn">📱 QR 코드</button>` : '') + `<button class="btn btn-secondary btn-sm" id="barbtn" title="QR 을 못 읽는 일반 바코드 스캐너로 여는 1차원 바코드">▮▯▮ 바코드</button>`;
    m.animate(() => { m.q('#result').innerHTML = `<div class="field" style="margin-top:14px"><label>공유 링크 (누구나 접근 가능)</label><input class="input" id="lnk" readonly value="${UI.escapeHtml(url)}"></div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-secondary btn-sm" id="copy">📋 링크 복사</button>${qrBtn}</div><div id="qrbox" style="text-align:center;margin-top:12px"></div>`; });
    m.q('#lnk').select();
    m.q('#copy').addEventListener('click', () => { m.q('#lnk').select(); navigator.clipboard?.writeText(url); UI.toast('링크 복사됨', 'success'); });
    m.q('#qrbtn')?.addEventListener('click', () => showQr(m, url));
    m.q('#barbtn')?.addEventListener('click', () => { const t = (String(url).match(/[?&]t=([^&#]+)/) || [])[1]; if (t) shareBarcode(decodeURIComponent(t)); });
  }
  // 공유 링크 → 바코드 화면. 짧은 숫자 주소(/d/숫자)를 Code128 로 크게 그린다.
  //  노트북: 브라우저 주소창을 누르고 스캔 → 스캐너가 주소를 치고 Enter → 바로 다운로드. 화면에 띄우거나 인쇄해 여러 대가 차례로 찍는다.
  async function shareBarcode(token, name) {
    let r; try { r = await API.shareShort(token); } catch (e) { return UI.toast(e.message || '바코드 주소를 만들지 못했습니다', 'error'); }
    // 바코드에는 'https://' 를 빼서 짧게(크롬 · 엣지 · 웨일은 주소만 쳐도 https 로 연다). 막대는 줄이지 않는다 — 1px 밑으로 줄면 스캐너가 못 읽는다.
    const code = /^https:\/\//i.test(r.url) ? r.url.replace(/^https:\/\//i, '') : r.url;
    const bars = UI.code128Svg(code, { module: 2, height: 110 });
    const exp = r.expiresAt ? `${UI.date(r.expiresAt)}까지` : '무기한';
    const m = UI.modal(`<h3>▮▯▮ 바코드로 받기${name ? ` <small class="muted" style="font-weight:400">${UI.escapeHtml(name)}</small>` : ''}</h3>
      <div class="bc-card" id="bc-card"><div class="bc-svg">${bars}</div><div class="bc-url">${UI.escapeHtml(r.url)}</div></div>
      <ol class="bc-how">
        <li>노트북에서 브라우저(크롬 · 엣지 · 웨일)를 열고 <b>주소창을 한 번 누릅니다</b>.</li>
        <li>키보드가 <b>영문 상태</b>인지 확인합니다 (한글이면 <b>한/영</b> 키). 한글 상태면 주소가 깨져 들어갑니다.</li>
        <li>위 바코드를 스캔합니다 → 주소가 입력되고 Enter 가 눌려 <b>바로 다운로드</b>됩니다(다운로드 폴더). Enter 가 안 눌리면 직접 Enter. 비밀번호를 건 공유는 다운로드 화면이 먼저 열립니다.</li>
      </ol>
      <p class="muted" style="font-size:12px;margin:4px 0 0">공유 기간: ${UI.escapeHtml(exp)} · 바코드 대신 주소를 직접 입력해도 됩니다. 모니터에서 잘 안 찍히면 「크게 보기」를 누르거나 밝기를 올리거나 인쇄해서 찍으세요. 휴대폰 화면처럼 좁으면 바코드가 잘리니 옆으로 밀어 보거나 크게 보기를 쓰세요.</p>
      <div class="modal-actions"><button class="btn btn-ghost" id="bc-copy">📋 주소 복사</button><button class="btn btn-ghost" id="bc-print">🖨️ 인쇄</button><button class="btn btn-secondary" id="bc-full">⛶ 크게 보기</button><button class="btn btn-primary" id="bc-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide', 'modal-barcode');
    m.q('#bc-close').addEventListener('click', m.close);
    m.q('#bc-copy').addEventListener('click', () => { navigator.clipboard?.writeText(r.url); UI.toast('주소 복사됨', 'success'); });
    m.q('#bc-full').addEventListener('click', () => { const el = m.q('#bc-card'); (el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).catch(() => UI.toast('이 브라우저는 전체 화면을 지원하지 않습니다', 'info')); });
    m.q('#bc-print').addEventListener('click', () => {
      const w = window.open('', '_blank'); if (!w) return UI.toast('팝업이 막혀 있습니다 — 팝업을 허용해 주세요', 'error');
      const card = `<div style="margin:0 0 18mm;text-align:center">${UI.code128Svg(code, { module: 2, height: 110 }).replace('<svg ', '<svg style="width:150mm;height:auto" ')}<div style="font:14px monospace;margin-top:6px">${UI.escapeHtml(r.url)}</div></div>`;
      w.document.write(`<!doctype html><meta charset="utf-8"><title>바코드</title><body style="margin:15mm;font-family:sans-serif"><h3 style="margin:0 0 10mm">${UI.escapeHtml(name || '공유 파일')} — 바코드로 받기</h3>${card.repeat(4)}<script>window.onload=()=>{window.print()}<\/script></body>`);
      w.document.close();
    });
  }
  // 공유 링크 QR 표시(토글). 관리자가 껐으면 버튼이 없으므로 호출되지 않음.
  async function showQr(m, url) {
    const box = m.q('#qrbox'); if (!box) return;
    if (box.dataset.shown) { m.animate(() => { box.innerHTML = ''; box.dataset.shown = ''; }); return; }
    try { const { qr } = await API.qr(url); m.animate(() => { box.innerHTML = `<img src="${qr}" alt="QR" style="width:200px;height:200px;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--surface)"><div class="muted" style="font-size:12px;margin-top:6px">카메라로 스캔해 열기</div>`; box.dataset.shown = '1'; }); }
    catch (e) { UI.toast(e.message, 'error'); }
  }

  // ── 즐겨찾기 토글 ──────────
  async function toggleFavFile(id) {
    try { const r = await API.toggleFav({ kind: 'file', id: Number(id) }); const f = state.files.find((x) => String(x.id) === String(id)); if (f) f.fav = r.fav; renderListing(); }
    catch (e) { UI.toast(e.message, 'error'); }
  }
  async function toggleFavFolder(path) {
    try { const r = await API.toggleFav({ kind: 'folder', path, ownerId: state.ownerId || undefined }); const f = state.folders.find((x) => x.path === path); if (f) f.fav = r.fav; renderListing(); }
    catch (e) { UI.toast(e.message, 'error'); }
  }


  // ── 파일 태그 지정 ──────────
  function tagPickerModal(fileId) {
    const file = state.files.find((f) => String(f.id) === String(fileId));
    const current = new Set((file?.tags || []).map((t) => String(t.id)));
    const m = UI.modal(`<h3>🏷️ 태그 지정</h3><p class="muted" style="font-size:13px;margin-bottom:10px">${UI.escapeHtml(file?.name || '')}</p>
      <div id="tp-list"></div>
      <div class="field" style="margin-top:12px"><label>새 태그 추가</label><div style="display:flex;gap:6px"><input class="input" id="tp-new" placeholder="태그 이름" maxlength="40"><input type="color" id="tp-color" value="#118AB2" style="width:46px;padding:2px"><button class="btn btn-secondary btn-sm" id="tp-add">추가</button></div></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="tp-cancel">취소</button><button class="btn btn-primary" id="tp-save">저장</button></div>`);
    function renderList() {
      m.q('#tp-list').innerHTML = state.tags.length
        ? state.tags.map((t) => `<label class="tag-pick"><input type="checkbox" value="${t.id}" ${current.has(String(t.id)) ? 'checked' : ''}><span class="tag-chip" style="--tc:${UI.escapeHtml(t.color)}">${UI.escapeHtml(t.name)}</span></label>`).join('')
        : '<p class="muted" style="font-size:13px">태그가 없습니다. 아래에서 추가하세요.</p>';
      m.el.querySelectorAll('#tp-list input').forEach((c) => c.addEventListener('change', () => { if (c.checked) current.add(c.value); else current.delete(c.value); }));
    }
    renderList();
    m.q('#tp-cancel').addEventListener('click', m.close);
    m.q('#tp-add').addEventListener('click', async () => {
      const name = m.q('#tp-new').value.trim(); if (!name) return;
      try { const t = await API.createTag({ name, color: m.q('#tp-color').value, ownerId: state.ownerId }); state.tags.push({ id: t.id, name: t.name, color: t.color, count: 0 }); state.tags.sort((a, b) => a.name.localeCompare(b.name, 'ko')); current.add(String(t.id)); m.q('#tp-new').value = ''; renderList(); }
      catch (e) { UI.toast(e.message, 'error'); }
    });
    m.q('#tp-save').addEventListener('click', async () => {
      try { await API.setFileTags(fileId, [...current].map(Number)); UI.toast('태그 저장됨', 'success'); m.close(); await loadFiles(true); }
      catch (e) { UI.toast(e.message, 'error'); }
    });
  }

  // ── 태그 관리 ──────────
  function tagManageModal() {
    const m = UI.modal(`<h3>🏷️ 태그 관리</h3><div id="tm-list"><p class="muted">불러오는 중…</p></div>
      <div class="field" style="margin-top:12px"><label>새 태그</label><div style="display:flex;gap:6px"><input class="input" id="tm-new" placeholder="이름" maxlength="40"><input type="color" id="tm-color" value="#118AB2" style="width:46px;padding:2px"><button class="btn btn-secondary btn-sm" id="tm-add">추가</button></div></div>
      <div class="modal-actions"><button class="btn btn-primary" id="tm-close">닫기</button></div>`);
    m.q('#tm-close').addEventListener('click', () => { m.close(); loadTags().then(() => { if (document.getElementById('listing')) renderListing(); }); });
    async function load() {
      try {
        const { tags } = await API.tags(state.ownerId); state.tags = tags;
        m.q('#tm-list').innerHTML = tags.length
          ? tags.map((t) => `<div class="tag-row"><span class="tag-chip" style="--tc:${UI.escapeHtml(t.color)}">${UI.escapeHtml(t.name)}</span><span class="muted" style="font-size:12px;margin-left:8px">${t.count}개</span><div style="flex:1"></div><button class="btn btn-sm btn-ghost" data-td="${t.id}">삭제</button></div>`).join('')
          : '<p class="muted" style="font-size:13px">태그가 없습니다.</p>';
        m.el.querySelectorAll('[data-td]').forEach((b) => b.addEventListener('click', async () => { if (!(await UI.confirm({ title: '태그 삭제', message: '이 태그를 삭제할까요? 파일에서도 제거됩니다.', danger: true, confirmText: '삭제' }))) return; try { await API.deleteTag(b.dataset.td, state.ownerId); load(); } catch (e) { UI.toast(e.message, 'error'); } }));
      } catch (e) { m.q('#tm-list').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    m.q('#tm-add').addEventListener('click', async () => { const name = m.q('#tm-new').value.trim(); if (!name) return; try { await API.createTag({ name, color: m.q('#tm-color').value, ownerId: state.ownerId }); m.q('#tm-new').value = ''; load(); } catch (e) { UI.toast(e.message, 'error'); } });
    load();
  }

  // ── 고급 검색 (유형·기간·크기·태그·즐겨찾기) ──────────
  function advancedSearchModal() {
    const m = UI.modal(`<h3>🔎 고급 검색</h3>
      <div class="field"><label>이름 포함</label><input class="input" id="as-q" placeholder="파일 이름"></div>
      <div class="field"><label>유형(확장자)</label><div class="ext-chip-grid" id="as-exts">${state.allowedExt.map((e) => `<label class="ext-chip"><input type="checkbox" value="${e}"><span class="ei">${UI.extIcon(e)}</span> .${UI.escapeHtml(e)}</label>`).join('')}</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="field"><label>등록일(부터)</label><input class="input" type="date" id="as-from"></div>
        <div class="field"><label>등록일(까지)</label><input class="input" type="date" id="as-to"></div>
        <div class="field"><label>최소 크기(MB)</label><input class="input" type="number" id="as-min" min="0" step="0.1"></div>
        <div class="field"><label>최대 크기(MB)</label><input class="input" type="number" id="as-max" min="0" step="0.1"></div>
      </div>
      <div class="field"><label>태그</label><select class="input" id="as-tag"><option value="">전체</option>${state.tags.map((t) => `<option value="${t.id}">${UI.escapeHtml(t.name)}</option>`).join('')}</select></div>
      <label class="autosort" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="as-fav"> ⭐ 즐겨찾기만</label>
      <div class="modal-actions"><button class="btn btn-ghost" id="as-cancel">취소</button><button class="btn btn-primary" id="as-go">검색</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#as-cancel').addEventListener('click', m.close);
    m.q('#as-go').addEventListener('click', () => {
      const params = {
        q: m.q('#as-q').value.trim(),
        exts: [...m.el.querySelectorAll('#as-exts input:checked')].map((c) => c.value).join(','),
        dateFrom: m.q('#as-from').value, dateTo: m.q('#as-to').value,
        minSize: m.q('#as-min').value, maxSize: m.q('#as-max').value,
        tagId: m.q('#as-tag').value, favOnly: m.q('#as-fav').checked,
      };
      m.close(); runAdvancedSearch(params);
    });
  }
  function runAdvancedSearch(params) {
    API.searchAdvanced(params, state.ownerId).then((r) => {
      if (!state.search.on) histPush('search');
      state.search = { on: true, q: params.q || '고급검색' };
      state.folders = r.folders || []; state.files = r.files || [];
      state.selected.clear(); state.anchor = null; renderContent();
    }).catch((e) => UI.toast(e.message, 'error'));
  }

  async function shareModal(id) {
    const f = state.files.find((x) => String(x.id) === String(id));
    const m = UI.modal(`<h3>🔗 공유 링크</h3><p class="muted" style="font-size:13px;margin-bottom:8px">${UI.escapeHtml(f ? f.name : '')}</p>${shareOptionFields()}<div class="modal-actions"><button class="btn btn-ghost" id="c">닫기</button><button class="btn btn-primary" id="gen">링크 생성</button></div><div id="result"></div>`);
    m.q('#c').addEventListener('click', m.close);
    m.q('#gen').addEventListener('click', (e) => UI.busy(e.currentTarget, async () => {
      try { const r = await API.share(id, shareOptionValues(m)); shareResult(m, r.url); }
      catch (err) { UI.toast(err.message, 'error'); }
    }));
  }

  function trashModal() {
    const oid = state.ownerId || undefined; // 담당자·관리자가 다른 계정 열람 중이면 그 계정의 휴지통
    const who = oid ? (state.ownerName ? `${state.ownerName} 계정 휴지통` : '열람 계정 휴지통') : '내 휴지통';
    const m = UI.modal(`<h3>🗑️ ${UI.escapeHtml(who)} <span class="muted" id="trash-sub" style="font-size:13px;font-weight:400"></span></h3><div id="trash-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-danger" id="empty" style="margin-right:auto">휴지통 비우기</button><button class="btn btn-ghost" id="tc">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#tc').addEventListener('click', m.close);
    let days = 30;
    const daysLeft = (iso) => Math.max(0, days - Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
    m.q('#empty').addEventListener('click', async () => {
      if (!(await UI.confirm({ title: '휴지통 비우기', danger: true, confirmText: '영구 삭제', message: '휴지통의 모든 항목을 영구 삭제합니다. 복원할 수 없습니다.' }))) return;
      try { await API.emptySelfTrash(oid); UI.toast('휴지통을 비웠습니다', 'success'); load(); loadAll(); } catch (e) { UI.toast(e.message, 'error'); }
    });
    async function purge(kind, id) {
      if (!(await UI.confirm({ title: '영구 삭제', danger: true, confirmText: '영구 삭제', message: '이 항목을 영구 삭제합니다. 복원할 수 없습니다.' }))) return;
      try { await (kind === 'folder' ? API.purgeSelfFolder(id, oid) : API.purgeSelfFile(id, oid)); UI.toast('영구 삭제됨', 'success'); load(); loadAll(); } catch (e) { UI.toast(e.message, 'error'); }
    }
    async function load() {
      try {
        const res = await API.selfTrash(oid); const { folders, files } = res; days = res.days || 30;
        m.q('#trash-sub').textContent = `· 최근 ${days}일 이내 복원 가능`;
        m.q('#empty').style.display = (folders.length || files.length) ? '' : 'none';
        if (!folders.length && !files.length) { m.q('#trash-body').innerHTML = '<p class="muted" style="text-align:center;padding:24px">휴지통이 비어 있습니다.</p>'; return; }
        const acts = (kind, id, restore) => `<button class="btn btn-sm btn-secondary" data-${restore}="${id}">복원</button> <button class="btn btn-sm btn-ghost" data-p${kind}="${id}" title="영구 삭제">🗑️</button>`;
        const frows = folders.map((f) => `<tr><td>📁 <b>${UI.escapeHtml(f.name)}</b> <span class="muted" style="font-size:12px">(${f.fileCount}개)</span><br><span class="muted" style="font-size:11px">${UI.escapeHtml(f.path)}</span></td><td class="num muted">${daysLeft(f.deletedAt)}일 남음</td><td style="text-align:right;white-space:nowrap">${acts('folder', f.id, 'rf')}</td></tr>`).join('');
        const rows = files.map((f) => `<tr><td>📄 ${UI.escapeHtml(f.name)}<br><span class="muted" style="font-size:11px">${UI.escapeHtml(f.folder)} · ${UI.bytes(f.size)}</span></td><td class="num muted">${daysLeft(f.deletedAt)}일 남음</td><td style="text-align:right;white-space:nowrap">${acts('file', f.id, 'rfile')}</td></tr>`).join('');
        m.q('#trash-body').innerHTML = `<div class="table-wrap"><table><tbody>${frows}${rows}</tbody></table></div>`;
        m.el.querySelectorAll('[data-rf]').forEach((b) => b.addEventListener('click', async () => { try { await API.restoreSelfFolder(b.dataset.rf, oid); UI.toast('폴더 복원됨', 'success'); load(); loadAll(); } catch (e) { UI.toast(e.message, 'error'); } }));
        m.el.querySelectorAll('[data-rfile]').forEach((b) => b.addEventListener('click', async () => { try { await API.restoreSelfFile(b.dataset.rfile, oid); UI.toast('파일 복원됨', 'success'); load(); loadAll(); } catch (e) { UI.toast(e.message, 'error'); } }));
        m.el.querySelectorAll('[data-pfolder]').forEach((b) => b.addEventListener('click', () => purge('folder', b.dataset.pfolder)));
        m.el.querySelectorAll('[data-pfile]').forEach((b) => b.addEventListener('click', () => purge('file', b.dataset.pfile)));
      } catch (e) { m.q('#trash-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    load();
  }

  // 서버(호스트 VM) 실시간 상태 — 일반 사용자 포함 전원 열람 가능. 열려 있는 동안 4초 폴링.
  function serverStatusModal() {
    const m = UI.modal(`<h3>🖥️ 서버 상태 <span class="muted" id="ss-time" style="font-size:12px;font-weight:400"></span></h3><div id="ss-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-primary" id="ss-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    const stop = () => clearInterval(timer);
    m.q('#ss-close').addEventListener('click', () => { stop(); m.close(); });
    const dur = (s) => { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), mi = Math.floor((s % 3600) / 60); return d ? `${d}일 ${h}시간` : h ? `${h}시간 ${mi}분` : `${mi}분`; };
    const bar = (label, pct, detail) => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      const color = p >= 90 ? 'var(--danger)' : p >= 70 ? '#f0a500' : 'var(--accent)';
      return `<div class="ss-row"><div class="ss-head"><span>${label}</span><span class="num">${detail}</span></div><div class="ss-bar"><span style="width:${p}%;background:${color}"></span></div></div>`;
    };
    // 무엇이 CPU·메모리를 쓰고 있는지(상위 프로세스)
    const procHtml = (p) => {
      if (!p) return '';
      const cpu = (p.topCpu || []).filter((x) => x.cpu >= 0.1).map((x) => `<li><span class="pn">${UI.escapeHtml(x.name)}</span><span class="pv">${x.cpu.toFixed(1)}%</span></li>`).join('') || '<li class="pmuted">거의 유휴</li>';
      const mem = (p.topMem || []).map((x) => `<li><span class="pn">${UI.escapeHtml(x.name)}</span><span class="pv">${UI.bytes(x.rss)}</span></li>`).join('');
      const note = p.scope === 'container' ? '<div class="pnote">※ 현재 이 앱 컨테이너 기준입니다. 서버 전체를 보려면 배포 설정 반영이 필요합니다.</div>' : '';
      return `<div class="ss-sec">무엇이 쓰고 있나</div><div class="ss-procs"><div><div class="ss-pt">🔥 CPU 상위</div><ul class="ss-plist">${cpu}</ul></div><div><div class="ss-pt">🧠 메모리 상위</div><ul class="ss-plist">${mem}</ul></div></div>${note}`;
    };
    // 관리자만: 업로드 현황 — 지금 올라가는 중인 것 + 최근 결과(완료·실패·끊김). 서버 재시작(배포) 이후 것만.
    const isAdmin = state.user && state.user.role === 'admin';
    const esc = UI.escapeHtml;
    const hm = (iso) => { const d = new Date(iso); const p2 = (x) => String(x).padStart(2, '0'); return `${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
    const secs = (ms) => (ms == null ? '-' : (ms / 1000).toFixed(1) + 's');
    const speed = (bytes, ms) => (bytes && ms > 0 ? UI.bytes(bytes / (ms / 1000)) + '/s' : '-');
    const where = (r) => `${esc(r.colo)}${r.colo === 'ICN' ? '' : r.colo === '-' ? '' : ' ⚠️'} · <span class="muted">${esc(r.host)}</span>`;
    const uploadsHtml = (u) => {
      if (!u) return '';
      const act = u.active.length ? u.active.map((a) => {
        const pct = a.total ? Math.round((a.bytes / a.total) * 100) : 0;
        return `<div class="ss-up-act"><b>${esc(a.user)}</b> · ${esc(a.stage)} · <span class="num">${UI.bytes(a.bytes)} / ${UI.bytes(a.total)} (${pct}%)</span> · ${secs(a.elapsedMs)} · ${speed(a.bytes, a.elapsedMs)} · ${where(a)}
          <div class="ss-bar"><span style="width:${pct}%;background:var(--secondary)"></span></div></div>`;
      }).join('') : '<p class="muted" style="font-size:12px;margin:2px 0 8px">지금 올라가는 중인 업로드는 없습니다.</p>';
      const badge = (r) => (r.result === 'ok' ? '<span class="ss-ok">✅ 완료</span>' : r.result === 'cut' ? '<span class="ss-cut">✂️ 끊김</span>' : `<span class="ss-fail">⚠️ 실패 ${r.code || ''}</span>`);
      const rows = u.recent.length ? u.recent.map((r) => {
        const name = r.files && r.files.length ? esc(r.files[0]) + (r.fileCount > 1 ? ` 외 ${r.fileCount - 1}개` : '')
          : `<span class="muted">${r.kind === '파일' ? '(이름 받기 전)' : esc(r.kind)}</span>`;
        const size = r.result === 'cut' ? `${UI.bytes(r.bytes)} / ${UI.bytes(r.total)}` : UI.bytes(r.total);
        // 걸린 시간: 받기(속도) · 검사 · 전체. 끊긴 건 받은 만큼의 평균 속도.
        const time = r.result === 'cut'
          ? `${secs(r.totalMs)} 만에 끊김 <span class="muted">(${speed(r.bytes, r.totalMs)})</span>`
          : `<b>전체 ${secs(r.totalMs)}</b><div class="muted">받기 ${secs(r.recvMs)} (${speed(r.total, r.recvMs)}) · 검사 ${secs(r.scanMs)}</div>`;
        return `<tr class="${r.result !== 'ok' ? 'ss-up-bad' : ''}"><td class="num">${hm(r.at)}</td><td>${badge(r)}<div class="ss-up-where">${where(r)}</div></td><td>${esc(r.user)}</td><td class="ss-up-name" title="${esc((r.files || []).join(', '))}">${name}<div class="muted">${size}</div></td><td class="num ss-up-time">${time}</td></tr>`
          + (r.error ? `<tr class="ss-up-err"><td></td><td colspan="4">${esc(r.error)}</td></tr>` : '');
      }).join('') : '<tr><td colspan="5" class="muted">아직 기록이 없습니다.</td></tr>';
      const bad = u.recent.filter((r) => r.result !== 'ok').length;
      return `<div class="ss-sec">⬆️ 업로드 현황 <span class="muted" style="font-weight:400;font-size:12px">· ${hm(u.since)} 서버 시작 이후 · 최근 ${u.recent.length}건${bad ? ` 중 실패·끊김 <b style="color:var(--danger)">${bad}</b>건` : ''}</span></div>
        ${act}
        <div class="ss-up-wrap"><table class="ss-up"><thead><tr><th>시각</th><th>결과 · 거점</th><th>누가</th><th>파일 · 크기</th><th>걸린 시간</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="muted" style="font-size:12px;margin-top:6px">받기가 길면 회선·경로 문제, 검사가 길면 서버 문제입니다. 거점이 ICN(서울)이 아니면 ⚠️ — 해외를 돌아온 접속입니다.</p>`;
    };
    // 관리자만: 접속 거점 — 새 주소(hosting.kr 에 고정한 Cloudflare IP)로 국내 접속이 서울(ICN)에 들어오는지.
    //   비율이 떨어지면 서버가 알림도 보낸다(backend/src/edgeColo.js). 대체 IP 는 KT 회선 PC 에서 진단 스크립트로 찾는다.
    const edgeHtml = (e) => {
      if (!e) return '';
      const chips = (st) => st.colos.length
        ? st.colos.map((c) => `<span class="ss-colo${c.home ? '' : ' ss-colo-far'}">${esc(c.colo)} ${c.clients}명${c.home ? '' : ' ⚠️'}</span>`).join(' ')
        : '<span class="muted">아직 기록이 없습니다</span>';
      const line = (label, st) => {
        const pct = st.homePct;
        const color = pct == null ? 'var(--text-muted)' : pct < e.thresholds.dangerPct ? 'var(--danger)' : pct < e.thresholds.warnPct ? '#f0a500' : 'var(--accent)';
        return `<div class="ss-edge-row"><span class="ss-edge-l">${label}</span><b style="color:${color}">${pct == null ? '-' : pct + '%'}</b> <span class="muted">서울 ${st.homeClients}/${st.clients}명</span><div class="ss-edge-chips">${chips(st)}</div></div>`;
      };
      return `<div class="ss-sec">🌐 접속 거점 <span class="muted" style="font-weight:400;font-size:12px">· ${esc(e.hosts.join(', '))} 국내 접속 · 서버 시작 이후</span></div>
        ${line('최근 1시간', e.hour)}${line('최근 24시간', e.day)}
        <p class="muted" style="font-size:12px;margin-top:6px">서울(${esc(e.homeColos.join('/'))}) 비율이 ${e.thresholds.warnPct}% 아래로 내려가면 알림이 갑니다(국내 접속 ${e.thresholds.minClients}명 이상일 때만 판단).
        해외 거점이 늘면 <a href="/tools/cf-ip-probe.ps1" download>🧭 거점 진단 스크립트</a>를 KT 회선 PC 에서 실행해 서울로 가는 IP 를 찾고, hosting.kr 의 A 레코드(bookjeok · projectmanager)를 바꾸세요.
        실행: 받은 파일이 있는 폴더에서 <code>powershell -ExecutionPolicy Bypass -File cf-ip-probe.ps1</code></p>`;
    };
    async function load() {
      if (!document.body.contains(m.el)) { stop(); return; } // 배경클릭·ESC 등으로 닫혔으면 폴링 종료
      try {
        const [s, up, edge] = await Promise.all([API.serverStatus(), isAdmin ? API.adminUploads(40).catch(() => null) : null, isAdmin ? API.adminEdge().catch(() => null) : null]);
        m.q('#ss-time').textContent = '· ' + new Date(s.time).toLocaleTimeString('ko-KR');
        m.q('#ss-body').innerHTML =
          bar('CPU 부하', s.cpu.loadPct, `${s.cpu.loadPct}% · load ${s.cpu.load1.toFixed(2)} / ${s.cpu.cores}코어`) +
          bar('메모리', s.memory.usedPct, `${s.memory.usedPct}% · ${UI.bytes(s.memory.used)} / ${UI.bytes(s.memory.total)}`) +
          bar('디스크', s.disk.usedPct, `${s.disk.usedPct}% · ${UI.bytes(s.disk.used)} / ${UI.bytes(s.disk.total)}`) +
          `<div class="ss-meta">
            <div><span class="muted">서버 가동</span><b>${dur(s.uptime.server)}</b></div>
            <div><span class="muted">서비스 가동</span><b>${dur(s.uptime.process)}</b></div>
            <div><span class="muted">데이터베이스</span><b style="color:${s.db.connected ? 'var(--accent)' : 'var(--danger)'}">${s.db.connected ? '정상' : '끊김'}</b></div>
          </div>` +
          procHtml(s.procs) + edgeHtml(edge) + uploadsHtml(up);
      } catch (e) { m.q('#ss-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    load();
    const timer = setInterval(load, 4000);
  }

  // ── 재고조사 오차체크(영업점) : 두 엑셀 → 오차 추출 + 서가별 실사수량 병합 표 ──────────
  // 진행 중 세션 자동 보관(브라우저) — 모바일 재로딩으로 모달이 닫혀도 하던 목록으로 자동 복귀
  const SA_SESSION_KEY = 'bj_sa_session';
  function saSessionSave(patch) {
    try {
      const cur = JSON.parse(localStorage.getItem(SA_SESSION_KEY) || 'null') || {};
      localStorage.setItem(SA_SESSION_KEY, JSON.stringify({ ...cur, uid: state.user && state.user.id, ...patch }));
    } catch (_) {}
  }
  function saSessionLoad() {
    try {
      const s = JSON.parse(localStorage.getItem(SA_SESSION_KEY) || 'null');
      if (!s || s.uid !== (state.user && state.user.id)) return null;
      return s;
    } catch (_) { return null; }
  }
  // 재로딩 후 자동 복귀 대상인가? (닫지 않음 · 6시간 이내 · 항목 있음 · 같은 계정)
  function saSessionActive() {
    const s = saSessionLoad();
    return (s && !s.closed && Array.isArray(s.disc) && s.disc.length &&
      Date.now() - (s.at || 0) < 6 * 60 * 60 * 1000 && (s.ownerId || null) === (state.ownerId || null)) ? s : null;
  }
  // ── 재고조사 엑셀 파일의 년도 · 영업점 알아보기(오차체크 창과 전 지점 비교가 같이 쓴다) ──
  const SA_PICK = {
    '#sa-f1': (n) => n.includes('결과확인'),
    '#sa-f2': (n) => n.includes('서가') || n.includes('스캔'),
  };
  // 파일의 영업점: 파일이 들어 있는 '폴더 이름'에 등록된 영업점명이 있으면 그 영업점.
  //   '/광화문점/…' · '/2025 광화문 재고조사/…' → 광화문점. 공백과 끝의 '점'은 무시하고 비교한다.
  //   안쪽 폴더부터 보고, 한 폴더에 여러 이름이 걸리면 가장 긴 이름(더 구체적인 것)을 고른다.
  const brCore = (x) => String(x || '').replace(/\s+/g, '').replace(/점$/, '');
  const stripExt = (n) => String(n || '').replace(/\.[^.]+$/, '');
  function branchOf(f) {
    const names = (state.branches || []).map((b) => ({ name: b.name, c: brCore(b.name) })).filter((b) => b.c.length >= 2);
    // 안쪽 폴더부터 보고, 폴더에 없으면 파일 이름에서도 찾는다('광화문점_결과확인리스트_2026.xlsx')
    const segs = [...String(f.folder || '').split('/').filter(Boolean).reverse(), stripExt(f.name)];
    for (const seg of segs) {
      const sc = String(seg).replace(/\s+/g, '');
      const hit = names.filter((b) => sc.includes(b.c)).sort((a, b) => b.c.length - a.c.length)[0];
      if (hit) return hit.name;
    }
    return '';
  }
  const dayStr = (v) => { const d = new Date(v); const p2 = (x) => String(x).padStart(2, '0'); return isNaN(d) ? '' : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const noSpace = (x) => String(x || '').replace(/\s+/g, '');
  // 파일의 년도: '파일 이름'에 적힌 20xx(또는 20xxMMDD). 폴더 이름은 보지 않는다.
  //   '결과확인리스트_2025.xlsx' · '결과확인리스트_20250928.xlsx' → 2025
  //   이름에 년도가 없으면 올린 날짜의 년도.
  //   ISBN 같은 긴 숫자 안의 20xx 는 년도로 보지 않는다(앞뒤가 숫자가 아니어야 인정).
  function fileYear(f) {
    const m1 = String(f.name || '').match(/(?:^|[^0-9])(20\d{2})(?:[01]\d[0-3]\d)?(?![0-9])/);
    if (m1) return m1[1];
    const d = new Date(f.createdAt);
    return isNaN(d) ? '' : String(d.getFullYear());
  }

  function stockAuditModal(auto, preload) {
    // 전달받은 파일(.bjsa)로 열린 '작업 모드' — 엑셀 업로드/분석/영업점 전달은 필요 없음(이미 만들어 준 목록).
    const isOpened = !!(preload && Array.isArray(preload.disc));
    const m = UI.modal(`<h3>📊 재고조사 오차체크</h3>
      <p class="muted" style="font-size:12px;margin:-6px 0 12px">${isOpened ? '전달받은 재고조사 오차 목록입니다. 상품을 보고 사진 촬영·체크를 진행하세요.' : '웹하드에 올려 둔 두 엑셀을 고르면 오차 항목(예외 제외·차이≠0)을 뽑아 서가별 실사수량과 함께 표로 보여줍니다.'}</p>
      <div id="sa-resume"></div>
      ${isOpened ? '' : `<div class="sa-inputs">
        <div class="sa-src"><span class="sa-lbl">📅 년도</span><select class="input" id="sa-year" disabled><option>불러오는 중…</option></select></div>
        <div class="sa-src"><span class="sa-lbl">🏬 영업점</span><select class="input" id="sa-sbranch" disabled><option>불러오는 중…</option></select></div>
        <div class="sa-src"><span class="sa-lbl">① 결과확인리스트</span><select class="input" id="sa-f1" disabled><option>웹하드 파일 불러오는 중…</option></select></div>
        <div class="sa-src"><span class="sa-lbl">② 서가별스캔데이터</span><select class="input" id="sa-f2" disabled><option>웹하드 파일 불러오는 중…</option></select></div>
        <div class="sa-src-foot muted"><span id="sa-srcinfo"></span><button type="button" class="btn btn-ghost btn-sm" id="sa-reload">🔄 목록 새로고침</button></div>
      </div>`}
      <div class="modal-actions"><span class="muted" id="sa-status" style="flex:1;font-size:12px"></span>${!isOpened && isPriv() ? '<button class="btn btn-ghost" id="sa-compare" title="영업점에 전달된 결과로 두 해를 지점별 · 분야별로 비교">📈 전 지점 비교</button>' : ''}<button class="btn btn-ghost" id="sa-close">닫기</button>${isOpened ? '' : '<button class="btn btn-primary" id="sa-run">분석</button>'}</div>
      <div id="sa-result" style="margin-top:12px"></div>`,
      { onClose: () => saSessionSave({ closed: true }) });   // 닫으면 자동 복귀 대상에서 제외
    m.el.querySelector('.modal').classList.add('sa-modal');
    m.q('#sa-close').addEventListener('click', m.close);
    m.q('#sa-compare')?.addEventListener('click', stockAuditCompareModal);
    const status = (t) => { const s = m.q('#sa-status'); if (s) s.textContent = t || ''; };
    let lastAoa = null; // 다운로드용(헤더+데이터)

    // ── 두 엑셀은 PC 에 내려받은 것이 아니라 '지금 보고 있는 계정의 웹하드'에서 바로 읽는다 ──
    // 이름에 '결과확인' / '서가' 가 든 가장 최근 파일을 자동으로 골라 두고, 다른 걸 원하면 바꿀 수 있게 한다.
    let saXlsFiles = [];   // 이 계정 웹하드의 엑셀 파일(최신순)
    let saAnalyzedYear = null;   // 분석에 쓴 년도 — 영업점 전달 폴더(재고조사오차_<년도>)에도 쓴다
    let saAnalyzedBranch = '';   // 분석에 쓴 영업점 — '영업점에 전달' 대상 계정을 미리 골라 둔다
    async function loadWebhardXls() {
      const sy = m.q('#sa-year'), s1 = m.q('#sa-f1'), s2 = m.q('#sa-f2'); if (!s1) return;
      const sb = m.q('#sa-sbranch');
      const keepYear = sy.value;
      [sy, sb, s1, s2].forEach((sel) => { sel.disabled = true; sel.innerHTML = '<option>웹하드 파일 불러오는 중…</option>'; });
      try {
        if (!(state.branches || []).length) await loadBranches();   // 영업점명 목록(폴더 이름 대조용)
        const r = await API.searchAdvanced({ exts: 'xlsx,xls', sort: 'createdAt' }, state.ownerId);
        saXlsFiles = (r.files || []).map((f) => ({ ...f, year: fileYear(f), branch: branchOf(f) }));
      } catch (e) { saXlsFiles = []; UI.toast('웹하드 파일 목록을 불러오지 못했습니다: ' + (e.message || ''), 'error'); }
      const info = m.q('#sa-srcinfo');
      if (!saXlsFiles.length) {
        [sy, sb, s1, s2].forEach((sel) => { sel.innerHTML = '<option value="">웹하드에 엑셀 파일이 없습니다</option>'; });
        if (info) info.textContent = '이 계정 웹하드에 두 엑셀을 먼저 올린 뒤 🔄 을 눌러 주세요.';
        return;
      }
      // 년도 목록(최신 년도가 위). 기본값: 두 파일이 모두 있는 가장 최근 년도 → 없으면 가장 최근 년도.
      const years = [...new Set(saXlsFiles.map((f) => f.year).filter(Boolean))].sort((a, b) => b.localeCompare(a));
      const hasBoth = (y) => ['#sa-f1', '#sa-f2'].every((id) => saXlsFiles.some((f) => f.year === y && SA_PICK[id](noSpace(f.name))));
      const def = years.includes(keepYear) ? keepYear : (years.find(hasBoth) || years[0]);
      sy.innerHTML = years.map((y) => {
        const n = saXlsFiles.filter((f) => f.year === y).length;
        return `<option value="${y}"${y === def ? ' selected' : ''}>${y}년 (엑셀 ${n}개)${hasBoth(y) ? '' : ' · 두 파일 중 일부 없음'}</option>`;
      }).join('');
      sy.disabled = false;
      fillBranchesForYear(true);
    }
    // 고른 년도 안에서 영업점 목록을 만든다(폴더 이름 기준). 등록 순서대로, 폴더에 영업점명이 없는 파일은 맨 끝.
    function fillBranchesForYear(keepPick) {
      const y = m.q('#sa-year').value, sb = m.q('#sa-sbranch');
      const inYear = saXlsFiles.filter((f) => f.year === y);
      const order = (state.branches || []).map((b) => b.name);
      const present = [...new Set(inYear.map((f) => f.branch))]
        .sort((a, b) => (a === '' ? 1 : b === '' ? -1 : order.indexOf(a) - order.indexOf(b)));
      const hasBoth = (br) => ['#sa-f1', '#sa-f2'].every((id) => inYear.some((f) => f.branch === br && SA_PICK[id](noSpace(f.name))));
      const prev = keepPick ? sb.dataset.v : undefined;
      const def = present.includes(prev) ? prev : (present.find(hasBoth) ?? present[0] ?? '');
      sb.innerHTML = present.map((br) => {
        const n = inYear.filter((f) => f.branch === br).length;
        return `<option value="${esc(br)}"${br === def ? ' selected' : ''}>${br ? esc(br) : '영업점 구분 없음 (폴더 이름에 영업점명 없음)'} · 엑셀 ${n}개${hasBoth(br) ? '' : ' · 두 파일 중 일부 없음'}</option>`;
      }).join('');
      sb.dataset.v = def; sb.disabled = !present.length;
      fillFilesForYear(keepPick);
    }
    // 고른 년도의 파일만 ①② 목록에 넣는다. keepPick=true 면 (새로고침 때) 이미 고른 파일을 유지.
    function fillFilesForYear(keepPick) {
      const y = m.q('#sa-year').value, br = m.q('#sa-sbranch').value;
      const s1 = m.q('#sa-f1'), s2 = m.q('#sa-f2');
      const list = saXlsFiles.filter((f) => f.year === y && f.branch === br);
      for (const [id, sel] of [['#sa-f1', s1], ['#sa-f2', s2]]) {
        const prev = keepPick ? sel.value : '';
        const auto = list.find((f) => SA_PICK[id](noSpace(f.name)));
        const chosen = prev && list.some((f) => String(f.id) === prev) ? prev : (auto ? String(auto.id) : '');
        sel.innerHTML = '<option value="">— 웹하드에서 선택 —</option>' + list.map((f) =>
          `<option value="${f.id}"${String(f.id) === chosen ? ' selected' : ''}>${esc(f.name)} · ${UI.bytes(f.size || 0)} · ${esc(f.folder === '/' ? '홈' : f.folder)} · ${dayStr(f.createdAt)}</option>`).join('');
        sel.disabled = false;
      }
      const info = m.q('#sa-srcinfo');
      if (info) info.textContent = `${y}년${br ? ' · ' + br : ''} 엑셀 ${list.length.toLocaleString()}개 (최신순) — 이름으로 자동 선택했어요. 다르면 바꿔 주세요. 년도는 파일 이름의 20xx(없으면 올린 날짜), 영업점은 폴더 이름으로 정합니다.`;
    }
    if (!isOpened) {
      m.q('#sa-reload')?.addEventListener('click', loadWebhardXls);
      m.q('#sa-year')?.addEventListener('change', () => fillBranchesForYear(false));
      m.q('#sa-sbranch')?.addEventListener('change', (e) => { e.target.dataset.v = e.target.value; fillFilesForYear(false); });
      loadWebhardXls();
    }

    const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return isNaN(n) ? 0 : n; };
    let saReadInfo = null;   // 마지막 분석에서 읽은 줄 수 · 합계(오차 0건일 때 왜 0건인지 보여 주려고)

    const esc = UI.escapeHtml;
    let disc = [];                 // 오차 항목(상세·바코드검색·다운로드 공용)
    let isbnSet = new Set();        // 리스트에 있는 ISBN 집합(빠른 조회)
    let saCurrentFolder = (preload && preload.folder) || state.folder || '/';  // 사진 저장·확인 대상 폴더
    let saBranches = [];   // 전달 가능한 영업점 목록(담당자·관리자만 로드됨)
    // 담당자·관리자면 전달 대상 영업점 목록을 불러온다(영업점 계정 자체는 이 목록 안 씀).
    if (isPriv() && !isOpened) API.stockAuditBranches().then((r) => { saBranches = r.branches || []; const sel = m.q('#sa-branch'); if (sel) fillBranchSelect(sel); }).catch(() => {});
    let saPhotoStems = new Set();   // 현재 폴더에 이미 사진이 있는 ISBN
    let saSort = { col: null, dir: 1 };  // 항목 정렬 열(null=원래 순서)·방향. 서가는 '항목 안에서' 중분류로 정렬.
    let saFilterFields = new Set();  // 분야 필터(비어있으면 전체, 아니면 선택된 분야만)
    let saFilterPhoto = '';         // 사진 필터('' 전체 · 'has' 있음 · 'no' 없음)
    // 예외(결과확인리스트 예외여부 Y) 필터: '' 예외 빼기(기본) · 'all' 예외 포함 · 'only' 예외만.
    //  예전엔 분석에서 아예 버렸는데, 볼지 말지를 고를 수 있게 목록에는 남기고 여기서 거른다.
    let saFilterExc = '';
    // 교차 스캔 의심(비슷한 책을 바꿔 찍은 짝 — js/crossscan.js). 목록이 바뀔 때마다 renderResult 에서 다시 센다.
    let saFilterCross = '';          // '' 전체 · 'only' 의심만(짝끼리 붙여서)
    let saCross = { pairs: [], byKey: new Map(), groupOf: new Map() };
    function computeCross() {
      saCross = window.CrossScan
        ? window.CrossScan.find(disc.filter((d) => !isExc(d)).map((d) => ({ key: d.isbn, name: d.name, pub: d.pub, diff: scanDiff(d), shelves: (d.shelves || []).map((x) => x[0]) })))
        : { pairs: [], byKey: new Map(), groupOf: new Map() };
    }
    const discByIsbn = () => new Map(disc.map((d) => [d.isbn, d]));
    const sgn = (v) => (v > 0 ? `+${v}` : String(v));
    // 표 · 상세에 붙는 표시: 가장 의심이 큰 짝의 판단 + 마우스를 올리면 짝 목록
    function crossBadge(d, by) {
      const list = saCross.byKey.get(d.isbn); if (!list || !list.length) return '';
      const best = Math.max(...list.map((x) => x.grade));
      const tip = list.map((x) => { const o = by.get(x.other); return `${o ? o.name : x.other} ${o ? sgn(scanDiff(o)) : ''} (${x.label}: ${x.why.join(' · ')})`; }).join('\n');
      return ` <span class="sa-xb g${best}" title="교차 스캔 의심 — 같이 확인할 책\n${esc(tip)}">🔀 ${window.CrossScan.GRADE[best]}</span>`;
    }
    const isExc = (d) => String(d.exc == null ? '' : d.exc).trim().toUpperCase() === 'Y';
    const excOk = (d) => (saFilterExc === 'all' ? true : saFilterExc === 'only' ? isExc(d) : !isExc(d));
    // 표·엑셀 열(13열). 실재고·예외여부·스캔재고·차이는 쓰지 않는다(누락재고는 스캔차이에 더한다)
    //   (예외여부 Y 는 분석에서 이미 빠지고, 원본 차이 = 스캔재고 − 전산재고 = 스캔차이라 겹친다).
    //   shelf=true 는 서가 분해값(수불처코드·대/중/소분류·스캔수량)으로 disc 항목이 아닌 '행'에서 취함.
    //   calc 는 항목 값으로 계산하는 열(스캔합계·스캔차이).
    const SA_HEADERS = ['분야', 'ISBN', '도서명', '출판사', '수불처코드', '대분류', '중분류', '소분류', '스캔수량', '전산재고', '누락재고', '스캔합계', '스캔차이'];
    const SA_COLS = [
      { k: 'field', num: false }, { k: 'isbn', num: false }, { k: 'name', num: false }, { k: 'pub', num: false },
      { k: 'code', num: false, shelf: true }, { k: 'maj', num: false, shelf: true }, { k: 'mid', num: false, shelf: true }, { k: 'min', num: false, shelf: true },
      { k: 'qty', num: true, shelf: true }, { k: 'sys', num: true }, { k: 'miss', num: true, calc: (d) => missing(d) },
      { k: 'ssum', num: true, calc: (d) => scanSum(d) }, { k: 'sdiff', num: true, calc: (d) => scanDiff(d) },
    ];

    // ── 목록 저장/불러오기(서버 보관 · 계정별) — 같은 계정이면 어느 기기서든 이어서 작업 ──
    async function persist() {
      const btn = m.q('#sa-save'); if (btn) btn.disabled = true;
      try {
        await API.stockAuditSave(disc, state.ownerId);
        UI.toast(`목록 저장됨 (${disc.length.toLocaleString()}건) — 다른 기기에서도 이어서 볼 수 있어요`, 'success');
      } catch (e) { UI.toast('저장 실패: ' + (e.message || '네트워크 오류'), 'error'); }
      finally { if (btn) btn.disabled = false; }
    }
    async function loadStored() {
      try { const r = await API.stockAuditGet(state.ownerId); return (r && Array.isArray(r.data) && r.data.length) ? r : null; }
      catch (_) { return null; }
    }

    // ── 폴더 사진 유무 확인 → 표에 음영 표시 ──
    const stem = (name) => String(name || '').replace(/\.[^.]+$/, '');
    async function refreshPhotos() {
      try {
        const list = await API.listFiles(saCurrentFolder, state.ownerId);
        const s = new Set();
        for (const f of (list.files || [])) { const st = stem(f.name); if (isbnSet.has(st)) s.add(st); }
        saPhotoStems = s;
      } catch (_) { saPhotoStems = new Set(); }
      if (saFilterPhoto) renderTable(); else applyShade();   // 사진 필터 중이면 행 구성이 바뀌므로 다시 그림
    }
    function applyShade() {
      let n = 0;   // 현재 폴더 기준 사진있음 건수(전체 disc 기준)
      for (const d of disc) if (saPhotoStems.has(d.isbn)) n++;
      m.el.querySelectorAll('.sa-table tbody tr').forEach((tr) => {
        const d = disc[+tr.dataset.ri]; tr.classList.toggle('sa-has', !!(d && saPhotoStems.has(d.isbn)));
      });
      const c = m.q('#sa-photocount'); if (c) c.textContent = n ? ` · 📷 사진있음 ${n.toLocaleString()}건` : '';
    }
    // 한 항목(ISBN)의 서가들을 [수불처코드·대/중/소분류·수량]으로 분해하고 '항목 안에서' 서가 위치 순으로 정렬.
    // 대분류(2)+중분류(4)는 예전 6자리 중분류를 나눈 것이라, 둘을 이어 붙인 값으로 정렬해야 예전과 순서가 같다.
    function itemShelves(d) {
      const arr = (d.shelves && d.shelves.length)
        ? d.shelves.map((s) => { const [code, maj, mid, min] = splitShelf(s[0]); return { code, maj, mid, min, qty: s[1] }; })
        : [];
      arr.sort((a, b) => String(a.maj + a.mid).localeCompare(String(b.maj + b.mid), 'ko', { numeric: true }));
      return arr;
    }
    // 스캔합계 = 이 ISBN 을 '모든 서가'에서 센 수량의 합. 분석 때 계산해 둔 값(ssum)을 쓰고,
    //   예전에 저장한 목록엔 없으니 실린 서가로 계산한다.
    // 스캔차이 = 스캔합계 − 전산(수불)재고. 원본 '차이'(스캔재고 − 전산재고)와 같은 방향 — 모자라면 음수.
    //   서가가 여러 개여도 수불재고는 한 번만 빼므로, 서가별로 나눠 합쳐도 부풀지 않는다.
    function scanSum(d) {
      if (d.ssum != null && d.ssum !== '') return num(d.ssum);
      return (d.shelves || []).reduce((a, s) => a + num(s[1]), 0);
    }
    // 누락재고: 시스템이 '있는 것으로 맞춰 둔' 수량(실재고 = 스캔재고 + 누락재고). 오차는 이걸 더해서 — 엑셀의 '차이'와 같은 기준.
    const missing = (d) => num(d.miss);
    const scanDiff = (d) => scanSum(d) + missing(d) - num(d.sys);
    // 표시할 항목(disc) 순서: 필터 적용 + (열 클릭 시) 항목 정렬. 서가 열로 정렬하면 그 항목의 '첫(=중분류 최소)' 서가값 기준.
    function buildOrder() {
      let idx = disc.map((_, i) => i).filter((i) => {
        const d = disc[i];
        if (saFilterFields.size && !saFilterFields.has(String(d.field == null ? '' : d.field))) return false;
        if (!excOk(d)) return false;
        if (saFilterPhoto === 'has' && !saPhotoStems.has(d.isbn)) return false;
        if (saFilterPhoto === 'no' && saPhotoStems.has(d.isbn)) return false;
        if (saFilterCross === 'only' && !saCross.byKey.has(d.isbn)) return false;
        return true;
      });
      // 교차 의심만: 짝끼리 붙여서(의심이 큰 묶음부터), 묶음 안에서는 더 찍힌 책(+) 먼저
      if (saFilterCross === 'only' && saSort.col == null) {
        idx.sort((a, b) => (saCross.groupOf.get(disc[a].isbn) - saCross.groupOf.get(disc[b].isbn)) || (scanDiff(disc[b]) - scanDiff(disc[a])));
      }
      if (saSort.col != null) {
        const c = SA_COLS[saSort.col];
        const keyOf = (i) => { if (c.calc) return c.calc(disc[i]); if (!c.shelf) return disc[i][c.k]; const sh = itemShelves(disc[i]); return sh.length ? sh[0][c.k] : ''; };
        idx.sort((a, b) => {
          const va = keyOf(a), vb = keyOf(b);
          const r = c.num ? (num(va) - num(vb)) : String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'ko', { numeric: true });
          return r * saSort.dir;
        });
      }
      return idx;
    }
    // 표를 다시 그림. 항목당 1행, 서가가 여러 개면 수불처코드·대/중/소분류·스캔수량 칸에 '서가 위치 순서대로 위→아래' 여러 줄로.
    function renderTable() {
      const wrap = m.q('#sa-tablewrap'); if (!wrap) return;
      const order = buildOrder();
      const arrow = (i) => (saSort.col === i ? (saSort.dir > 0 ? ' ▲' : ' ▼') : '');
      const thead = `<thead><tr>${SA_HEADERS.map((h, i) => `<th class="sa-sortable" data-col="${i}">${esc(h)}${arrow(i)}</th>`).join('')}</tr></thead>`;
      const by = discByIsbn();
      const tbody = order.map((ri) => {
        const d = disc[ri];
        const sh = itemShelves(d);
        const stack = (arr) => (arr.length ? arr.map((v) => esc(String(v == null ? '' : v))).join('<br>') : '');
        const b4 = [d.field, d.isbn, d.name, d.pub]
          .map((c, idx) => `<td class="${idx === 1 ? 'sa-isbn' : ''}">${esc(String(c == null ? '' : c))}${idx === 2 ? crossBadge(d, by) : ''}</td>`).join('');
        const shelfTd = (h) => `<td class="sa-shelf">${h}</td>`;
        const shc = [stack(sh.map((x) => x.code)), stack(sh.map((x) => x.maj)), stack(sh.map((x) => x.mid)), stack(sh.map((x) => x.min))].map(shelfTd).join('');
        const sd = scanDiff(d);
        const tail = `${shelfTd(stack(sh.map((x) => x.qty)))}<td>${esc(String(d.sys == null ? '' : d.sys))}</td><td>${missing(d) || ''}</td><td>${scanSum(d)}</td><td class="${sd ? 'sa-sdiff' : ''}">${sd}</td>`;
        const grp = saFilterCross === 'only' ? saCross.groupOf.get(d.isbn) : 0;
        return `<tr data-ri="${ri}"${grp ? ` class="sa-xgrp${grp % 2 ? ' odd' : ''}"` : ''}>${b4}${shc}${tail}</tr>`;
      }).join('');
      wrap.innerHTML = order.length
        ? `<table class="sa-table">${thead}<tbody>${tbody}</tbody></table>`
        : '<p class="muted" style="padding:14px">조건에 맞는 항목이 없습니다.</p>';
      // 정렬/행 클릭은 renderResult 에서 wrap 에 위임 1회 등록(여기서 개별 바인딩하지 않음)
      applyShade();
      const sh = m.q('#sa-shown'); if (sh) sh.textContent = order.length !== disc.length ? ` · 표시 ${order.length.toLocaleString()}건` : '';
    }
    async function setFolder(f) {
      saCurrentFolder = f || '/';
      const ls = m.q('#sa-folder'); if (ls && ls.value !== saCurrentFolder) ls.value = saCurrentFolder;
      await refreshPhotos();
    }

    // ── 저장 폴더 옵션 / 이미지 다운스케일 / 파일 저장 ──
    function folderOptions(sel) {
      const paths = ['/', ...(state.treeFolders || []).filter((p) => p && p !== '/')];
      const uniq = [...new Set(paths)].sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
      return uniq.map((p) => `<option value="${esc(p)}"${p === sel ? ' selected' : ''}>${esc(p === '/' ? '🏠 (최상위)' : p)}</option>`).join('');
    }
    function downscale(file, maxDim, q) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file); const im = new Image();
        im.onload = () => {
          const s = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
          if (s >= 1) { try { URL.revokeObjectURL(url); } catch (_) {} return resolve(file); }
          const w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
          const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
          try { URL.revokeObjectURL(url); } catch (_) {}
          c.toBlob((b) => resolve(b || file), 'image/jpeg', q);
        };
        im.onerror = () => { try { URL.revokeObjectURL(url); } catch (_) {} resolve(file); };
        im.src = url;
      });
    }
    async function saveOne(blob, isbn, folder, note) {
      const fd = new FormData();
      fd.append('folder', folder || '/');
      fd.append('file', new File([blob], `${isbn}.jpg`, { type: 'image/jpeg' }));
      if (note) fd.append('notes', note);   // 백엔드 /upload 는 notes[index] 로 비고 저장
      try { const r = await API.upload(fd, state.ownerId); return !(r && r.rejected && r.rejected.length); }
      catch (_) { return false; }
    }
    // 교보문고 표지(ISBN) — 클라이언트에서 직접 로드(실패 시 다음 후보→플레이스홀더)
    //  · 추가 이미지(addt/{ISBN}_01.jpg, _02 …)가 있으면 탭할 때마다 원본→_01→_02→…→원본 순환
    function attachCover(coverEl, isbn) {
      const i = String(isbn || '').replace(/[^0-9Xx]/g, '');
      if (i.length < 10) { coverEl.classList.add('sad-nocover'); return; }
      const mainUrls = [
        `https://contents.kyobobook.co.kr/sih/fit-in/400x0/pdt/${i}.jpg`,
        `https://contents.kyobobook.co.kr/sih/fit-in/458x0/pdt/${i}.jpg`,
      ];
      const addtUrl = (n) => `https://contents.kyobobook.co.kr/sih/fit-in/400x0/pdt/addt/${i}_${String(n).padStart(2, '0')}.jpg`;
      const img = document.createElement('img'); img.alt = '표지';
      let mIdx = 0, mainSrc = null, view = 0;   // view 0=원본 · 1..N=추가
      const extra = [];                          // 존재 확인된 추가 이미지 URL(순서대로)
      function onErr() {
        if (view !== 0) return;                  // 추가 보기 중 오류는 무시(존재 확인된 것)
        mIdx++;
        if (mIdx < mainUrls.length) img.src = mainUrls[mIdx];
        else { img.removeEventListener('error', onErr); img.remove(); coverEl.classList.add('sad-nocover'); }
      }
      img.addEventListener('error', onErr);
      img.addEventListener('load', () => { if (view === 0) mainSrc = img.currentSrc || img.src; });
      img.src = mainUrls[0];
      coverEl.appendChild(img);
      const updateBadge = () => { const b = coverEl.querySelector('.sad-more'); if (b) b.textContent = `⇄ ${view + 1}/${1 + extra.length}`; };
      const ensureBadge = () => {
        coverEl.classList.add('sad-toggle');
        if (!coverEl.querySelector('.sad-more')) { const b = document.createElement('span'); b.className = 'sad-more'; coverEl.appendChild(b); }
        updateBadge();
      };
      // 없는 번호도 교보가 '이미지 준비중' 기본 이미지(200)를 주므로, 먼저 존재할 수 없는 번호(_97)를
      // 받아 그 크기를 '없음' 기준(placeholder)으로 삼는다. 이후 추가 이미지가 이 크기와 같으면 없는 것으로 간주.
      let placeholderSig = null;
      const ref = new Image();
      ref.onload = () => { placeholderSig = ref.naturalWidth > 1 ? ref.naturalWidth + 'x' + ref.naturalHeight : null; probe(1); };
      ref.onerror = () => { placeholderSig = null; probe(1); };   // 없으면 404 방식 → 크기 비교 불필요
      ref.src = addtUrl(97);
      // 추가 이미지 _01, _02 … 를 순차 확인 → 없는 번호(에러 또는 기본이미지)에서 중단(교보는 연속 번호)
      function probe(n) {
        if (n > 20) return;                       // 안전 상한
        const p = new Image();
        p.onload = () => {
          const sig = p.naturalWidth + 'x' + p.naturalHeight;
          if (p.naturalWidth > 1 && sig !== placeholderSig) { extra.push(addtUrl(n)); ensureBadge(); probe(n + 1); }
        };
        p.onerror = () => {};                     // 없으면 여기서 멈춤
        p.src = addtUrl(n);
      }
      coverEl.addEventListener('click', () => {
        if (!extra.length || coverEl.classList.contains('sad-nocover')) return;
        view = (view + 1) % (1 + extra.length);
        img.src = view === 0 ? (mainSrc || mainUrls[0]) : extra[view - 1];
        updateBadge();
      });
    }

    // ── 오차 항목 상세(모바일): 표지 + 재고 + 서가 + 폴더지정 + 촬영저장 ──
    // 상세의 '교차 스캔 의심' 칸 — 짝 책을 누르면 그 책 상세가 위에 열린다
    function crossDetailHTML(d) {
      const list = saCross.byKey.get(d.isbn); if (!list || !list.length) return '';
      const by = discByIsbn();
      const mine = scanDiff(d);
      const rows = list.map((x) => {
        const o = by.get(x.other); if (!o) return '';
        const od = scanDiff(o);
        const where = (o.shelves || []).slice(0, 3).map((s) => esc(String(s[0]))).join(', ');
        return `<button type="button" class="sad-xrow g${x.grade}" data-xopen="${esc(o.isbn)}">
          <span class="sad-xgrade">${esc(x.label)}</span>
          <span class="sad-xname">${esc(String(o.name == null ? '' : o.name))}<small>${esc(o.isbn)}${where ? ' · 서가 ' + where : ''} · ${esc(x.why.join(' · '))}</small></span>
          <span class="sad-xdiff ${od < 0 ? 'neg' : 'pos'}">${sgn(od)}</span></button>`;
      }).join('');
      return `<div class="sad-cross"><div class="lbl">🔀 교차 스캔 의심 — 이 책이 <b>${mine > 0 ? '더' : '덜'} 찍혔고</b>, 비슷한 아래 책은 <b>${mine > 0 ? '덜' : '더'} 찍혔어요</b>. 같은 자리에서 바꿔 찍었는지 확인하세요.</div>${rows}</div>`;
    }
    function openDetail(d) {
      saSessionSave({ at: Date.now(), lastIsbn: d.isbn });   // 활동 중 → 창 갱신 + 열려있던 항목 기억(촬영 중 재로딩 대비)
      const shelfChips = (d.shelves && d.shelves.length)
        ? `<div class="sad-chips">${d.shelves.map((s) => `<span class="sad-chip">${esc(String(s[0]))} <b>(${esc(String(s[1]))})</b></span>`).join('')}</div>`
        : '<p class="muted" style="font-size:13px">서가 스캔 데이터 없음</p>';
      const dm = UI.modal(`<h3>📖 도서 상세</h3>
        <div class="sad-top">
          <div class="sad-cover" id="sad-cover"></div>
          <div class="sad-meta">
            <div class="sad-title">${esc(String(d.name == null ? '(제목없음)' : d.name))}</div>
            <div class="sad-sub">${esc(String(d.pub == null ? '' : d.pub))}${d.field ? ' · ' + esc(String(d.field)) : ''}</div>
            <div class="sad-isbn">ISBN ${esc(d.isbn)}</div>
            <div class="sad-stock"><span>전산재고<b>${esc(String(d.sys == null ? '' : d.sys))}</b></span><span>스캔재고<b>${esc(String(d.scan == null ? '' : d.scan))}</b></span><span class="diff">차이<b>${esc(String(d.diff == null ? '' : d.diff))}</b></span><span>누락재고<b>${missing(d)}</b></span><span>스캔합계<b>${scanSum(d)}</b></span><span class="diff">스캔차이<b>${scanDiff(d)}</b></span></div>
          </div>
        </div>
        <div class="sad-shelves"><div class="lbl">서가번호 (실사수량)</div>${shelfChips}</div>
        ${crossDetailHTML(d)}
        <div class="sad-folder"><span>저장 폴더</span><b class="sad-foldercur">${esc(saCurrentFolder === '/' ? '🏠 (최상위)' : saCurrentFolder)}</b><span class="muted" style="font-size:11px">· 목록에서 변경</span></div>
        <div id="sad-stage"></div>
        <div class="modal-actions"><button class="btn btn-ghost" id="sad-close">닫기</button><span style="flex:1"></span><button class="btn btn-primary" id="sad-shoot">📷 사진 촬영</button></div>
        <div class="scan-list" id="sad-saved" style="margin-top:10px"></div>`,
        { onClose: () => { try { if (stageUrl) URL.revokeObjectURL(stageUrl); } catch (_) {} saSessionSave({ lastIsbn: null }); } });
      dm.el.querySelector('.modal').classList.add('modal-wide');
      attachCover(dm.q('#sad-cover'), d.isbn);
      dm.q('#sad-close').addEventListener('click', dm.close);
      dm.el.querySelectorAll('[data-xopen]').forEach((b) => b.addEventListener('click', () => { const o = disc.find((x) => x.isbn === b.dataset.xopen); if (o) openDetail(o); }));

      let stageUrl = null;   // 미리보기 objectURL (저장/취소/닫기 시 해제)
      const cam = document.createElement('input');
      cam.type = 'file'; cam.accept = 'image/*'; cam.capture = 'environment'; cam.style.display = 'none';
      dm.el.appendChild(cam);
      const savedRows = [];
      const renderSaved = () => {
        dm.q('#sad-saved').innerHTML = savedRows.length
          ? savedRows.slice().reverse().map((x) => `<div class="cap-row"><span class="cap-code">${esc(x.isbn)}.jpg</span><span class="cap-status cap-${x.status}">${x.status === 'done' ? '✓ 저장됨' : x.status === 'saving' ? '⏳ 저장중' : '✗ 실패'}</span></div>`).join('')
          : '';
      };
      dm.q('#sad-shoot').addEventListener('click', () => { try { cam.click(); } catch (_) {} });

      // 촬영: 바로 저장하지 않고 미리보기 + 비고 입력 단계로 → 저장 버튼을 눌러야 저장
      cam.addEventListener('change', async () => {
        const file = cam.files[0]; cam.value = ''; if (!file) return;
        const shootBtn = dm.q('#sad-shoot'); shootBtn.disabled = true;
        try {
          // 사진 속 바코드를 모두 인식 → 현재 항목 + (리스트에 있는) 다른 바코드도 저장 대상
          let found = [];
          try { const img = await loadImgEl(URL.createObjectURL(file)); found = await window.ISBN.scanMulti(img); } catch (_) {}
          const targets = new Set([d.isbn]); let skipped = 0;
          for (const f of found) { const c = window.ISBN.clean(f.code); if (c === d.isbn) continue; if (isbnSet.has(c)) targets.add(c); else skipped++; }
          const blob = await downscale(file, 1600, 0.85);
          showStage(blob, [...targets], skipped);
        } catch (_) { UI.toast('사진 처리 실패', 'error'); }
        finally { shootBtn.disabled = false; }
      });

      function clearStage() { try { if (stageUrl) URL.revokeObjectURL(stageUrl); } catch (_) {} stageUrl = null; const s = dm.q('#sad-stage'); if (s) s.innerHTML = ''; }
      function showStage(blob, targets, skipped) {
        clearStage();
        stageUrl = URL.createObjectURL(blob);
        const chips = targets.map((t) => `<span class="sad-chip${t === d.isbn ? ' cur' : ''}">${esc(t)}</span>`).join('');
        dm.q('#sad-stage').innerHTML = `<div class="sad-stage">
          <img class="sad-preview" src="${stageUrl}" alt="">
          <div class="sad-stage-body">
            <div class="sad-stage-tgt">저장 대상 <b>${targets.length}건</b> <span class="sad-chips inline">${chips}</span></div>
            ${skipped ? `<div class="muted" style="font-size:12px">· 리스트에 없는 ${skipped}건은 저장하지 않음</div>` : ''}
            <input type="text" id="sad-note" class="sad-note" placeholder="비고(선택) — 예: 파본·위치 등" maxlength="200">
            <div class="sad-stage-actions"><button class="btn btn-ghost btn-sm" id="sad-cancel">취소</button><button class="btn btn-primary btn-sm" id="sad-save">💾 저장</button></div>
          </div></div>`;
        dm.q('#sad-cancel').addEventListener('click', clearStage);
        dm.q('#sad-save').addEventListener('click', async () => {
          const note = (dm.q('#sad-note').value || '').trim();
          const folder = saCurrentFolder || '/';   // 맨 처음 모달에서 정한 저장 폴더를 그대로 사용
          const sv = dm.q('#sad-save'), cx = dm.q('#sad-cancel'); sv.disabled = true; cx.disabled = true;
          for (const t of targets) {
            const row = { isbn: t, status: 'saving' }; savedRows.push(row); renderSaved();
            const ok = await saveOne(blob, t, folder, note); row.status = ok ? 'done' : 'error'; renderSaved();
            if (ok && folder === saCurrentFolder) saPhotoStems.add(t);   // 뒤 목록 음영 즉시 반영
          }
          if (saFilterPhoto) renderTable(); else applyShade();
          const extra = targets.length - 1;
          UI.toast(`${targets.length}건 저장${extra ? ` (추가 바코드 ${extra}건)` : ''}`, 'success');
          clearStage();
        });
      }
    }

    // ── 바코드로 항목 찾기: 카메라 → 인식된 ISBN 중 리스트에 있는 것 열기 ──
    function scanFind() {
      const cam = document.createElement('input');
      cam.type = 'file'; cam.accept = 'image/*'; cam.capture = 'environment'; cam.style.display = 'none';
      document.body.appendChild(cam);
      cam.addEventListener('change', async () => {
        const file = cam.files[0];
        try {
          if (!file) return;
          UI.toast('바코드 인식 중…');
          let found = [];
          try { const img = await loadImgEl(URL.createObjectURL(file)); found = await window.ISBN.scanMulti(img); } catch (_) {}
          const hits = [];
          const seen = new Set();
          for (const f of found) { const c = window.ISBN.clean(f.code); if (seen.has(c)) continue; seen.add(c); const d = disc.find((x) => x.isbn === c); if (d) hits.push(d); }
          if (!hits.length) return UI.toast(found.length ? '인식된 바코드가 오차 목록에 없습니다' : '바코드를 인식하지 못했습니다', 'error');
          if (hits.length === 1) return openDetail(hits[0]);
          // 여러 개 → 선택
          const cm = UI.modal(`<h3>🔎 찾은 항목 ${hits.length}건</h3><div class="scan-list">${hits.map((d, i) => `<button type="button" class="btn btn-ghost sf-pick" data-i="${i}" style="width:100%;justify-content:flex-start;text-align:left;margin-bottom:6px">${esc(d.isbn)} · ${esc(String(d.name || ''))}</button>`).join('')}</div><div class="modal-actions"><button class="btn btn-primary" id="sf-close">닫기</button></div>`);
          cm.el.querySelector('.modal').classList.add('modal-wide');
          cm.q('#sf-close').addEventListener('click', cm.close);
          cm.el.querySelectorAll('.sf-pick').forEach((el) => el.addEventListener('click', () => { cm.close(); openDetail(hits[+el.dataset.i]); }));
        } finally { try { cam.remove(); } catch (_) {} }
      });
      try { cam.click(); } catch (_) {}
    }

    function renderResult() {
      if (!disc.length) {
        // 왜 0건인지 같이 보여 준다 — 파일을 못 읽은 것(줄 수 0~1)과 정말 오차가 없는 것(합계가 같음)을 구분할 수 있게
        const ri = saReadInfo;
        const why = ri ? `<br><small>① 파일에서 ${ri.rows1.toLocaleString('ko-KR')}줄을 읽었습니다 · 전산재고 합계 ${ri.sumSys.toLocaleString('ko-KR')} · 스캔재고 합계 ${ri.sumScan.toLocaleString('ko-KR')}${ri.head1 < 10 ? ` · 머리글 ${ri.head1}/10개만 알아봄(나머지는 기본 열 자리로 읽음)` : ''}${ri.rows1 <= 1 ? '<br>⚠️ 줄을 거의 못 읽었습니다 — ① 에 고른 파일이 결과확인리스트(첫 줄 근처에 ISBN 머리글)가 맞는지 확인해 주세요.' : ''}</small>` : '';
        m.q('#sa-result').innerHTML = `<p class="muted" style="padding:14px">오차 항목이 없습니다.${why}</p>`; return;
      }
      // 필터 상태 초기화(새 목록/이어서 보기 시)
      saSort = { col: null, dir: 1 }; saFilterFields = new Set(); saFilterPhoto = ''; saFilterExc = ''; saFilterCross = '';
      computeCross();
      const nCross = saCross.pairs.length;
      const nExc = disc.filter(isExc).length;
      const matched = disc.filter((d) => d.shelves && d.shelves.length).length;
      const fields = [...new Set(disc.map((d) => String(d.field == null ? '' : d.field)).filter((x) => x !== ''))].sort((a, b) => a.localeCompare(b, 'ko'));
      m.q('#sa-result').innerHTML = `
        <div class="sa-resulthead">
          <div class="sa-summary">오차 항목 <b>${(disc.length - nExc).toLocaleString()}건</b>${nExc ? ` <span class="muted" style="font-size:12px">(+ 예외 ${nExc}건)</span>` : ''} · 서가 매칭 <b>${matched.toLocaleString()}건</b><span id="sa-photocount" class="muted" style="font-size:12px"></span><span id="sa-shown" class="muted" style="font-size:12px"></span>${nCross ? ` · <button type="button" class="sa-xsum" id="sa-xsum" title="비슷한 책(1권·2권, 1-1·1-2, 판 차이…)이 한쪽은 더, 한쪽은 덜 찍힌 짝 — 바꿔 찍었을 수 있어요">🔀 교차 스캔 의심 <b>${nCross}쌍</b></button>` : ''} <span class="muted" style="font-size:12px">· 열 제목으로 정렬 · 행을 누르면 상세</span></div>
          <label class="sa-foldersel">📁 <select id="sa-folder">${folderOptions(saCurrentFolder)}</select></label>
          <button type="button" class="sa-fieldbtn" id="sa-ffield-btn">분야 <span id="sa-ffield-lbl">전체</span> <span class="sa-caret">▾</span></button>
          <label class="sa-foldersel">사진 <select id="sa-fphoto"><option value="">전체</option><option value="has">있음</option><option value="no">없음</option></select></label>
          ${nExc ? `<label class="sa-foldersel" title="결과확인리스트의 예외여부 Y — 엑셀·HTML 다운로드도 이 선택을 따릅니다">예외 <select id="sa-fexc"><option value="">빼기 (${nExc}건)</option><option value="all">포함</option><option value="only">예외만</option></select></label>` : ''}
          ${nCross ? `<label class="sa-foldersel" title="비슷한 책을 바꿔 찍은 것으로 보이는 짝">교차 <select id="sa-fcross"><option value="">전체</option><option value="only">의심만 (${nCross}쌍)</option></select></label>` : ''}
          ${window.ISBN ? '<button class="btn btn-secondary btn-sm" id="sa-scan">📷 바코드로 찾기</button>' : ''}
          <button class="btn btn-secondary btn-sm" id="sa-save">💾 저장</button>
          <button class="btn btn-primary btn-sm" id="sa-dl">⬇ 엑셀 다운로드</button>
          <button class="btn btn-secondary btn-sm" id="sa-dlhtml" title="필터·정렬이 되는 보고서 파일(HTML) — 브라우저로 열립니다">🌐 HTML 다운로드</button>
          ${isPriv() && !isOpened ? `<span class="sa-deliver-wrap"><label class="sa-foldersel">🏬 <select id="sa-branch"><option value="">영업점 선택…</option>${saBranches.map((a) => `<option value="${a.id}">${esc(a.displayName)}</option>`).join('')}</select></label><button class="btn btn-accent btn-sm" id="sa-deliver" title="선택한 영업점의 재고조사오차_&lt;년도&gt; 폴더에 재고조사 파일을 전달(영업점이 열어 사진·체크)">📤 영업점에 전달</button></span>` : ''}
        </div>
        <div class="table-wrap sa-tablewrap" id="sa-tablewrap"></div>`;
      m.q('#sa-dl')?.addEventListener('click', downloadXlsx);
      m.q('#sa-dlhtml')?.addEventListener('click', downloadHtml);
      m.q('#sa-deliver')?.addEventListener('click', deliverToBranch);
      m.q('#sa-scan')?.addEventListener('click', scanFind);
      m.q('#sa-save')?.addEventListener('click', persist);
      m.q('#sa-folder')?.addEventListener('change', (e) => setFolder(e.target.value));
      m.q('#sa-fphoto')?.addEventListener('change', (e) => { saFilterPhoto = e.target.value; renderTable(); });
      m.q('#sa-fexc')?.addEventListener('change', (e) => { saFilterExc = e.target.value; renderTable(); });
      m.q('#sa-fcross')?.addEventListener('change', (e) => { saFilterCross = e.target.value; renderTable(); });
      m.q('#sa-xsum')?.addEventListener('click', () => { const sel = m.q('#sa-fcross'); saFilterCross = saFilterCross === 'only' ? '' : 'only'; if (sel) sel.value = saFilterCross; renderTable(); });
      // 정렬 헤더·행 클릭을 wrap 에 위임 1회 등록(renderTable 마다 1000+ 개별 바인딩 안 함)
      m.q('#sa-tablewrap')?.addEventListener('click', (e) => {
        const th = e.target.closest('.sa-sortable');
        if (th && th.dataset.col != null) {
          const c = +th.dataset.col;
          if (saSort.col === c) saSort.dir = -saSort.dir; else { saSort.col = c; saSort.dir = 1; }
          renderTable(); return;
        }
        const tr = e.target.closest('tbody tr[data-ri]');
        if (tr) openDetail(disc[+tr.dataset.ri]);
      });
      wireFieldFilter(fields);
      renderTable();
      refreshPhotos();   // 선택된 폴더에 이미 사진이 있는 항목 음영 표시(+사진 필터 시 반영)
      // 진행 중 세션 자동 보관 → 재로딩돼도 자동 복귀(저장 버튼 없이도)
      saSessionSave({ ownerId: state.ownerId || null, folder: saCurrentFolder, disc, at: Date.now(), closed: false });
    }

    // 분야 다중선택 — 별도 모달(전체선택/전체해제). 팝오버가 모달 스크롤 영역에 잘려서 모달로 띄움.
    function wireFieldFilter(fields) {
      const btn = m.q('#sa-ffield-btn'), lbl = m.q('#sa-ffield-lbl');
      if (!btn) return;
      const updateLabel = () => {
        const n = saFilterFields.size;
        lbl.textContent = (n === 0 || n === fields.length) ? '전체' : (n === 1 ? [...saFilterFields][0] : `${n}개`);
      };
      updateLabel();
      btn.addEventListener('click', () => {
        const rows = fields.map((f) => `<label class="sa-fieldopt"><input type="checkbox" value="${esc(f)}"${saFilterFields.has(f) ? ' checked' : ''}> ${esc(f)}</label>`).join('');
        const fm = UI.modal(`<h3>분야 선택 <span class="muted" style="font-size:12px;font-weight:400">· 여러 개 선택 가능</span></h3>
          <div class="sa-fieldpop-head"><button type="button" class="btn btn-ghost btn-sm" id="ff-all">전체선택</button><button type="button" class="btn btn-ghost btn-sm" id="ff-none">전체해제</button></div>
          <div class="sa-fieldpop-list sa-fieldpop-modal">${rows}</div>
          <div class="modal-actions"><button class="btn btn-primary" id="ff-close">닫기</button></div>`);
        fm.el.querySelector('.modal').classList.add('modal-wide');
        const boxes = () => [...fm.el.querySelectorAll('.sa-fieldopt input')];
        const sync = () => { updateLabel(); renderTable(); };
        boxes().forEach((cb) => cb.addEventListener('change', () => { if (cb.checked) saFilterFields.add(cb.value); else saFilterFields.delete(cb.value); sync(); }));
        fm.q('#ff-all').addEventListener('click', () => { saFilterFields = new Set(fields); boxes().forEach((cb) => { cb.checked = true; }); sync(); });
        fm.q('#ff-none').addEventListener('click', () => { saFilterFields = new Set(); boxes().forEach((cb) => { cb.checked = false; }); sync(); });
        fm.q('#ff-close').addEventListener('click', fm.close);
      });
    }

    // 서가번호(11자리) → [수불처코드(3), 대분류(2), 중분류(4), 소분류(2)]. 형식이 다르면 통째로 수불처코드 칸에.
    //   예) 001 12 3456 78  →  수불처 001 · 대분류 12 · 중분류 3456 · 소분류 78
    function splitShelf(num) {
      const s = String(num == null ? '' : num).trim();
      if (s.length >= 11) return [s.slice(0, 3), s.slice(3, 5), s.slice(5, 9), s.slice(9)];
      return [s, '', '', ''];
    }
    // 오차 목록 → 워크북(시트 2개). 열은 화면 표와 같다(SA_HEADERS).
    //  ① '서가별' — ISBN 마다 서가 수만큼 행. 항목 칸(분야·ISBN·도서명·출판사·전산재고·스캔합계·스캔차이)은
    //     그 ISBN 의 행들을 세로로 '병합'해 한 번만 보인다. 값은 맨 위 칸에만 있으므로 서가번호별로 합쳐도
    //     두 번 세어지지 않는다(예전엔 행마다 반복돼 2~3배로 부풀었다).
    //     단, 엑셀은 크기가 다른 병합 칸이 섞이면 정렬을 못 한다 → 정렬은 ②에서.
    //  ② '항목별(정렬용)' — ISBN 당 한 행, 서가는 한 칸에 '036-04-0021-01 스캔 1 / …' 로. 병합이 없어 어느 열로든 정렬·필터 가능.
    function buildDiscWorkbook(XLSX) {
      const enc = XLSX.utils.encode_cell;
      // 앞자리 0이 있는 코드 칸은 '텍스트' 셀로 못박는다(셀 타입 + 서식 @ — 편집·재저장해도 숫자로 안 바뀜).
      const asText = (ws, nRows, cols) => {
        for (let r = 1; r <= nRows; r++) for (const c of cols) {
          const cell = ws[enc({ r, c })];
          if (!cell || cell.v === '' || cell.v == null) continue;
          cell.t = 's'; cell.v = String(cell.v); cell.z = '@';
        }
      };
      const widths = (arr) => arr.map((wch) => ({ wch }));
      const filterAll = (ws, nRows, nCols) => { ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: nRows, c: nCols - 1 } }) }; };

      // 내보낼 항목: 화면의 '예외' 선택을 따른다(기본 예외 빼기). 예외를 넣으면 끝에 '예외' 칸이 붙는다.
      const list = disc.filter(excOk);
      const withExc = list.some(isExc);
      const H1 = withExc ? [...SA_HEADERS, '예외'] : SA_HEADERS;

      // ① 서가별(병합) — 분야 ISBN 도서명 출판사 | 수불처코드 대 중 소 | 스캔수량 | 전산재고 | 스캔합계 스캔차이 (| 예외)
      const MERGE_COLS = withExc ? [0, 1, 2, 3, 9, 10, 11, 12, 13] : [0, 1, 2, 3, 9, 10, 11, 12];
      const rows = []; const merges = [];
      for (const d of list) {
        const sh = itemShelves(d);                        // 항목 내 서가 위치 순 정렬
        const shelves = sh.length ? sh : [{ code: '', maj: '', mid: '', min: '', qty: '' }];
        const top = rows.length + 1;                      // 머리글 다음 줄부터(0=머리글)
        // 병합 칸의 '가려진 줄'에도 같은 값을 넣는다 — 엑셀 필터는 줄마다 자기 칸 값을 보기 때문에,
        //  비어 있으면 '0 빼기' 같은 필터에서 첫 줄만 숨고 나머지 줄은 (빈 값이라) 남았다.
        //  숫자 칸(전산재고·스캔합계·스캔차이)의 가려진 줄은 '글자'로 넣는다: 필터 목록에선 같은 값으로 묶이고,
        //  SUM·피벗 합계는 글자를 세지 않아 서가별로 합쳐도 두 번 세어지지 않는다.
        const sys = d.sys, ms = missing(d), ss = scanSum(d), sd = scanDiff(d);
        const asStr = (v) => (v === '' || v == null ? '' : String(v));
        shelves.forEach((s, k) => {
          const first = k === 0;
          const row = [
            d.field, d.isbn, d.name, d.pub,
            s.code, s.maj, s.mid, s.min,
            s.qty, first ? sys : asStr(sys), first ? ms : asStr(ms),
            first ? ss : asStr(ss), first ? sd : asStr(sd),
          ];
          if (withExc) row.push(isExc(d) ? 'Y' : '');
          rows.push(row);
        });
        if (shelves.length > 1) for (const c of MERGE_COLS) merges.push({ s: { r: top, c }, e: { r: top + shelves.length - 1, c } });
      }
      const ws = XLSX.utils.aoa_to_sheet([H1, ...rows]);
      asText(ws, rows.length, [1, 4, 5, 6, 7]);   // ISBN, 수불처코드, 대분류, 중분류, 소분류
      ws['!merges'] = merges;
      ws['!cols'] = widths([12, 15, 34, 14, 10, 8, 7, 7, 8, 8, 8, 8, 8, 6]);
      filterAll(ws, rows.length, H1.length);

      // ② 항목별(정렬용)
      const h2 = ['분야', 'ISBN', '도서명', '출판사', '전산재고', '누락재고', '스캔합계', '스캔차이', '서가수', '서가 (스캔수량)', ...(withExc ? ['예외'] : [])];
      const rows2 = list.map((d) => {
        const sh = itemShelves(d);
        const where = sh.map((s) => (s.maj ? `${s.code}-${s.maj}-${s.mid}-${s.min}` : s.code) + ` 스캔 ${s.qty}`).join(' / ');
        return [d.field, d.isbn, d.name, d.pub, d.sys, missing(d), scanSum(d), scanDiff(d), sh.length, where, ...(withExc ? [isExc(d) ? 'Y' : ''] : [])];
      });
      const ws2 = XLSX.utils.aoa_to_sheet([h2, ...rows2]);
      asText(ws2, rows2.length, [1]);
      ws2['!cols'] = widths([12, 15, 34, 14, 8, 8, 8, 8, 6, 60]);
      filterAll(ws2, rows2.length, h2.length);

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '서가별');
      XLSX.utils.book_append_sheet(wb, ws2, '항목별(정렬용)');
      // 교차 스캔 의심 — 짝마다 두 줄(더 찍힘 · 덜 찍힘). 예외 선택과 상관없이 예외가 아닌 항목끼리의 짝.
      if (saCross.pairs.length) {
        const by = discByIsbn();
        const h3 = ['짝', '판단', '근거', '구분', '분야', 'ISBN', '도서명', '출판사', '전산재고', '누락재고', '스캔합계', '스캔차이', '서가 (스캔수량)'];
        const rows3 = [];
        saCross.pairs.forEach((p, i) => {
          for (const [k, tag] of [[p.plus, '더 찍힘(+)'], [p.minus, '덜 찍힘(−)']]) {
            const d = by.get(k); if (!d) continue;
            const where = itemShelves(d).map((x) => (x.maj ? `${x.code}-${x.maj}-${x.mid}-${x.min}` : x.code) + ` 스캔 ${x.qty}`).join(' / ');
            rows3.push([i + 1, p.label, p.why.join(' · '), tag, d.field, d.isbn, d.name, d.pub, d.sys, missing(d), scanSum(d), scanDiff(d), where]);
          }
        });
        const ws3 = XLSX.utils.aoa_to_sheet([h3, ...rows3]);
        asText(ws3, rows3.length, [5]);
        ws3['!cols'] = widths([5, 6, 34, 10, 12, 15, 40, 14, 8, 8, 8, 8, 50]);
        filterAll(ws3, rows3.length, h3.length);
        XLSX.utils.book_append_sheet(wb, ws3, '교차스캔의심');
      }
      return wb;
    }
    // 저장 이름: <영업점명>_재고조사오차_<년월일>. '영업점'만 쓴다 — 사용자(계정) 이름은 쓰지 않는다.
    //  분석에 쓴 파일의 영업점(폴더·파일 이름) → 전달받은 파일에 적힌 영업점 →
    //  보고 있는 계정이 영업점 계정이면 그 이름 → 내가 영업점 계정이면 내 이름. 못 찾으면 영업점명 없이.
    function saBranchLabel() {
      const viewing = state.ownerId ? (state.accounts || []).find((a) => String(a.id) === String(state.ownerId)) : null;
      return saAnalyzedBranch || (preload && preload.branchName)
        || (viewing && viewing.role === 'branch' ? viewing.displayName : '')
        || (!state.ownerId && state.user && state.user.role === 'branch' ? state.user.displayName : '') || '';
    }
    function saFileBase() {
      const dt = new Date(); const p2 = (x) => String(x).padStart(2, '0');
      const br = String(saBranchLabel()).replace(/[\\/:*?"<>|]/g, '').trim();
      return `${br ? br + '_' : ''}재고조사오차_${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}`;
    }
    async function downloadXlsx() {
      try {
        const XLSX = await ensureXLSX();
        const wb = buildDiscWorkbook(XLSX);
        XLSX.writeFile(wb, saFileBase() + '.xlsx');
      } catch (e) { UI.toast(e.message || '다운로드 실패', 'error'); }
    }
    // 혼자 열리는 HTML 보고서(필터·정렬·합계). 보고서 코드는 처음 누를 때만 불러온다.
    async function downloadHtml() {
      try {
        if (!window.SAReport) {
          await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'js/sa-report.js?v=227'; sc.onload = res; sc.onerror = () => rej(new Error('보고서 모듈을 불러오지 못했습니다.')); document.head.appendChild(sc); });
        }
        const br = saBranchLabel();
        const dt = new Date(); const p2 = (x) => String(x).padStart(2, '0');
        // 예외 항목도 넣고(e) 보고서의 '예외' 필터로 고른다(기본 빼기)
        const items = disc.map((d) => ({
          f: String(d.field == null ? '' : d.field), i: String(d.isbn), n: d.name == null ? '' : String(d.name), p: d.pub == null ? '' : String(d.pub),
          s: num(d.sys), m: missing(d), ss: scanSum(d), sd: scanDiff(d), e: isExc(d),
          sh: itemShelves(d).map((x) => [x.code, x.maj, x.mid, x.min, num(x.qty)]),
          ...(saCross.byKey.has(d.isbn) ? { x: saCross.byKey.get(d.isbn).map((c) => [c.other, c.grade, c.label, c.why.join(' · ')]), xg: saCross.groupOf.get(d.isbn) } : {}),
        }));
        // 바코드 인식 모듈을 보고서 안에 넣는다(인터넷 없이 📷 바코드로 찾기·사진 속 바코드 인식). 못 가져오면 사진만.
        const grab = (u) => fetch(u).then((r) => (r.ok ? r.text() : '')).catch(() => '');
        const [zxing, isbn] = await Promise.all([grab('vendor/zxing.min.js?v=227'), grab('js/isbn.js?v=227')]);
        // 웹하드 자동 저장 열쇠(60일): 전달할 영업점을 골라 뒀으면 그 영업점의 재고조사오차_<년도> 폴더,
        //  아니면 지금 공간의 사진 저장 폴더(앱에서 찍을 때와 같은 곳). 못 받으면 자동 저장 없이 만든다.
        let sync = null;
        try {
          const bid = m.q('#sa-branch') && m.q('#sa-branch').value;
          const target = bid
            ? { ownerId: Number(bid), folder: `/재고조사오차_${saAnalyzedYear || dt.getFullYear()}` }
            : { ownerId: state.ownerId || undefined, folder: saCurrentFolder || '/' };
          const k = await API.stockAuditReportKey({ ...target, label: `${br ? br + ' ' : ''}재고조사 오차` });
          sync = { api: (window.BOOKJEOK_API || location.origin).replace(/\/$/, ''), token: k.token, expiresAt: k.expiresAt, folder: k.folder, owner: k.owner };
        } catch (e) { UI.toast('웹하드 자동 저장 열쇠를 받지 못해, 파일 저장만 되는 보고서로 만듭니다: ' + (e.message || ''), 'info'); }
        const html = window.SAReport.build({
          title: `${br ? br + ' ' : ''}재고조사 오차`,
          source: [saAnalyzedYear ? `${saAnalyzedYear}년` : '', br].filter(Boolean).join(' · '),
          generatedAt: `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}`,
          fileBase: saFileBase(),
          sync,
        }, items, { zxing, isbn });
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = saFileBase() + '.html';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        if (sync) UI.toast(`보고서에서 찍은 사진·확인은 ${sync.owner} 웹하드 ${sync.folder === '/' ? '최상위 폴더' : sync.folder}에 자동 저장됩니다(${new Date(sync.expiresAt).toLocaleDateString('ko-KR')}까지)`, 'success');
      } catch (e) { UI.toast(e.message || '다운로드 실패', 'error'); }
    }
    // 영업점 선택 드롭다운 채우기(목록이 늦게 도착해도 반영)
    function fillBranchSelect(sel) {
      const cur = sel.value;
      sel.innerHTML = '<option value="">영업점 선택…</option>' + saBranches.map((a) => `<option value="${a.id}">${esc(a.displayName)}</option>`).join('');
      if (cur) sel.value = cur; else preselectDeliver();
    }
    // 분석한 영업점과 이름이 맞는 영업점 계정을 '영업점에 전달' 대상으로 미리 골라 둔다(바꿀 수 있음).
    function preselectDeliver() {
      const sel = m.q('#sa-branch'); if (!sel || sel.value || !saAnalyzedBranch) return;
      const c = brCore(saAnalyzedBranch);
      const acct = saBranches.find((a) => brCore(a.displayName) === c) || saBranches.find((a) => brCore(a.displayName).includes(c));
      if (acct) sel.value = String(acct.id);
    }
    // 결과 오차목록을 '선택한 영업점' 계정의 재고조사오차_<년도> 폴더에 '가상 파일(.bjsa)'로 전달.
    // 년도는 분석할 때 고른 년도(작년 자료를 지금 분석해도 작년 폴더로 간다). 저장 목록을 이어 본 경우엔 올해.
    // 영업점이 그 파일을 더블클릭하면 재고조사 화면(사진·체크)이 이 목록으로 열린다. 용량은 관리자 풀(무제한).
    async function deliverToBranch() {
      if (!disc.length) return UI.toast('먼저 분석을 실행하세요.', 'error');
      const sel = m.q('#sa-branch'); const bid = sel && sel.value;
      if (!bid) return UI.toast('전달할 영업점을 선택하세요.', 'error');
      const acct = saBranches.find((a) => String(a.id) === String(bid));
      const branchName = acct ? acct.displayName : '영업점';
      const year = saAnalyzedYear || new Date().getFullYear();
      const ok = await UI.confirm({ title: '영업점에 전달', confirmText: '전달', message: `'${branchName}' 계정의 재고조사오차_${year} 폴더에\n재고조사 파일을 전달합니다 (오차 ${disc.length.toLocaleString()}건).\n영업점이 이 파일을 열어 사진 촬영·체크를 진행합니다.` });
      if (!ok) return;
      const btn = m.q('#sa-deliver'); if (btn) { btn.disabled = true; btn.textContent = '전달 중…'; }
      try {
        const res = await API.stockAuditDeliver({ branchId: Number(bid), branchName, year, data: disc });
        UI.toast(`'${branchName}'에 전달 완료 — ${res.folder}/${res.name}`, 'success');
      } catch (e) { UI.toast(e.message || '전달 실패', 'error'); }
      finally { if (btn) { btn.disabled = false; btn.textContent = '📤 영업점에 전달'; } }
    }

    // 전달받은 재고조사 파일(.bjsa)로 열린 경우: 그 오차 목록을 바로 표시(영업점이 사진·체크)
    (function initResume() {
      if (preload && Array.isArray(preload.disc)) {
        disc = preload.disc.map((d) => ({ ...d, shelves: d.shelves || [] }));
        isbnSet = new Set(disc.map((d) => d.isbn));
        status(''); renderResult();
        UI.toast(`전달받은 재고조사 오차 ${disc.length.toLocaleString()}건을 열었습니다 — 사진 촬영·체크를 진행하세요`, 'info');
        return;
      }
      if (auto) {
        const s = saSessionActive();
        if (s) {
          if (s.folder) saCurrentFolder = s.folder;
          disc = s.disc.map((d) => ({ ...d, shelves: d.shelves || [] }));
          isbnSet = new Set(disc.map((d) => d.isbn));
          status(''); renderResult();
          UI.toast('하던 재고조사 목록을 이어서 표시합니다', 'info');
          // 촬영 중(항목 상세)이었다면 그 항목 상세를 다시 열어줌
          if (s.lastIsbn) { const d = disc.find((x) => x.isbn === s.lastIsbn); if (d) setTimeout(() => openDetail(d), 200); }
          return;
        }
      }
      showResume();   // 그 외엔 서버 저장 목록 '이어서 보기' 배너
    })();

    // 저장된 목록이 있으면(같은 계정 · 서버) 재업로드 없이 이어서 볼 수 있게 안내
    async function showResume() {
      const st = await loadStored();   // 서버가 계정(owner)별로 보관 → 다른 계정 목록은 애초에 안 옴
      if (!st || !Array.isArray(st.data) || !st.data.length) return;
      const dt = new Date(st.updatedAt || 0); const p2 = (x) => String(x).padStart(2, '0');
      const when = st.updatedAt ? `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}` : '';
      const box = m.q('#sa-resume'); if (!box) return;
      box.innerHTML = `<div class="sa-resume">💾 저장된 목록 <b>${st.data.length.toLocaleString()}건</b>${when ? ` <span class="muted">(${when})</span>` : ''}<span style="flex:1"></span><button class="btn btn-sm btn-primary" id="sa-resume-go">이어서 보기</button><button class="btn btn-sm btn-ghost" id="sa-resume-del">삭제</button></div>`;
      m.q('#sa-resume-go').addEventListener('click', () => {
        saAnalyzedYear = null; saAnalyzedBranch = '';   // 저장 목록은 년도·영업점을 모른다 → 전달은 올해 폴더로
        disc = st.data.map((d) => ({ ...d, shelves: d.shelves || [] }));
        isbnSet = new Set(disc.map((d) => d.isbn));
        box.innerHTML = ''; status(''); renderResult();
      });
      m.q('#sa-resume-del').addEventListener('click', async () => {
        try { await API.stockAuditDelete(state.ownerId); box.innerHTML = ''; UI.toast('저장된 목록을 삭제했습니다', 'success'); }
        catch (e) { UI.toast('삭제 실패: ' + (e.message || ''), 'error'); }
      });
    }

    m.q('#sa-run')?.addEventListener('click', async () => {
      const yr = m.q('#sa-year').value;
      const id1 = m.q('#sa-f1').value, id2 = m.q('#sa-f2').value;
      if (!yr) return UI.toast('먼저 년도를 선택하세요', 'error');
      if (!id1 || !id2) return UI.toast(`${yr}년 파일 중에서 두 파일을 모두 선택하세요`, 'error');
      if (id1 === id2) return UI.toast('① 과 ② 에 같은 파일을 골랐습니다', 'error');
      const btn = m.q('#sa-run'); btn.disabled = true;
      try {
        // 두 엑셀은 서버가 흘려 읽어(xlsxStream) 오차 항목만 돌려준다 — 932,122행 · 63MB 도 몇 초. 브라우저 · 휴대폰 메모리와 무관.
        const f1 = saXlsFiles.find((x) => String(x.id) === String(id1)), f2 = saXlsFiles.find((x) => String(x.id) === String(id2));
        const totalMb = (((f1 && f1.size) || 0) + ((f2 && f2.size) || 0)) / 1048576;
        status(`서버에서 두 파일을 읽는 중…${totalMb > 20 ? ' (수십만 줄이라 30초쯤 걸릴 수 있어요)' : ''}`);
        const r = await API.stockAuditAnalyze({ id1: Number(id1), id2: Number(id2) });
        disc = Array.isArray(r.disc) ? r.disc : []; isbnSet = new Set(disc.map((d) => d.isbn));
        saReadInfo = r.info || null;
        saAnalyzedYear = Number(yr) || null;
        const fb = (id) => ((saXlsFiles.find((f) => String(f.id) === String(id)) || {}).branch || '');
        saAnalyzedBranch = m.q('#sa-sbranch').value || fb(id1) || fb(id2) || '';
        status('');
        renderResult();
        preselectDeliver();
      } catch (err) {
        status(''); m.q('#sa-result').innerHTML = `<p class="muted" style="color:var(--danger)">${esc(err.message)}</p>`;
      } finally { btn.disabled = false; }
    });
  }

  // ── 전 지점 재고조사 오차 비교(두 해) ──────────
  //  서버가 영업점 계정에 전달된 .bjsa(가장 최근 파일, '문구' 폴더 제외)를 읽어 지점 · 분야별 숫자를 준다.
  //  표 만들기는 순수 함수(cmpBuild · cmpTableHTML)로 — 시험하기 쉽게. 증감은 앞 해(y1) − 뒤 해(y2).
  const CMP_KEYS = ['items', 'negN', 'neg', 'posN', 'pos', 'abs', 'sd', 'sys'];
  function cmpEmpty() { return { items: 0, negN: 0, neg: 0, posN: 0, pos: 0, abs: 0, sd: 0, sys: 0 }; }
  function cmpAdd(a, b) { for (const k of CMP_KEYS) a[k] += Number(b && b[k]) || 0; return a; }
  // 서버 응답 → { y1, y2, branches: [{ id, name, a, b, fileA, fileB, fields: [{ name, a, b }] }], total: { a, b, nA, nB }, fields: [{ name, a, b }] }
  function cmpBuild(data) {
    const { y1, y2 } = data;
    const branches = (data.rows || []).map((r) => {
      const A = r.years[y1] || null, B = r.years[y2] || null;
      const names = new Set([...Object.keys(A ? A.fields : {}), ...Object.keys(B ? B.fields : {})]);
      const fields = [...names].map((n) => ({ name: n, a: A ? A.fields[n] || null : null, b: B ? B.fields[n] || null : null }))
        .sort((x, y) => ((y.a ? y.a.abs : 0) + (y.b ? y.b.abs : 0)) - ((x.a ? x.a.abs : 0) + (x.b ? x.b.abs : 0)));
      return { id: r.branchId, name: r.branchName, a: A, b: B, fileA: A ? A.file : null, fileB: B ? B.file : null, fields };
    });
    const total = { a: cmpEmpty(), b: cmpEmpty(), nA: 0, nB: 0 };
    const fm = new Map();
    for (const br of branches) {
      if (br.a) { cmpAdd(total.a, br.a); total.nA++; } if (br.b) { cmpAdd(total.b, br.b); total.nB++; }
      for (const f of br.fields) { let e = fm.get(f.name); if (!e) { e = { name: f.name, a: cmpEmpty(), b: cmpEmpty() }; fm.set(f.name, e); } if (f.a) cmpAdd(e.a, f.a); if (f.b) cmpAdd(e.b, f.b); }
    }
    const fields = [...fm.values()].sort((x, y) => (y.a.abs + y.b.abs) - (x.a.abs + x.b.abs));
    return { y1, y2, branches, total, fields };
  }
  function cmpTableHTML(built, opts = {}) {
    const esc = UI.escapeHtml, fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
    const { y1, y2 } = built;
    const dash = '<span class="muted">—</span>';
    // 증감: 건수 · 오차 수량은 늘면 나빠진 것(빨강)
    const dcell = (a, b) => { if (a == null || b == null) return `<td class="num">${dash}</td>`; const d = a - b; return `<td class="num ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${fmt(d)}</td>`; };
    const np = (o, nk, qk) => (o ? `${fmt(o[nk])}<small class="muted"> / ${fmt(o[qk])}</small>` : dash);
    const head = (first, withFile) => `<thead><tr><th rowspan="2">${first}</th><th colspan="3">오차 건수</th><th colspan="2">부족 (건 / 수량)</th><th colspan="2">초과 (건 / 수량)</th><th colspan="3">오차 수량 (부족+초과)</th><th colspan="2">스캔차이 합계</th>${withFile ? '<th rowspan="2">전달 파일</th>' : ''}</tr>
      <tr><th class="num">${y1}</th><th class="num">${y2}</th><th class="num">증감</th><th class="num">${y1}</th><th class="num">${y2}</th><th class="num">${y1}</th><th class="num">${y2}</th><th class="num">${y1}</th><th class="num">${y2}</th><th class="num">증감</th><th class="num">${y1}</th><th class="num">${y2}</th></tr></thead>`;
    const line = (label, a, b, cls, file) => `<tr class="${cls || ''}"><td>${label}</td>
      <td class="num">${a ? fmt(a.items) : dash}</td><td class="num">${b ? fmt(b.items) : dash}</td>${dcell(a ? a.items : null, b ? b.items : null)}
      <td class="num">${np(a, 'negN', 'neg')}</td><td class="num">${np(b, 'negN', 'neg')}</td>
      <td class="num">${np(a, 'posN', 'pos')}</td><td class="num">${np(b, 'posN', 'pos')}</td>
      <td class="num">${a ? fmt(a.abs) : dash}</td><td class="num">${b ? fmt(b.abs) : dash}</td>${dcell(a ? a.abs : null, b ? b.abs : null)}
      <td class="num">${a ? fmt(a.sd) : dash}</td><td class="num">${b ? fmt(b.sd) : dash}</td>${file == null ? '' : `<td class="cmp-file">${file}</td>`}</tr>`;
    const fileTxt = (br) => [br.fileA ? `${y1}: ${esc(br.fileA.name)}` : `${y1}: 없음`, br.fileB ? `${y2}: ${esc(br.fileB.name)}` : `${y2}: 없음`].join('<br>');   // 엑셀로 계산한 것은 '① + ②' 두 이름
    let body = '';
    for (const br of built.branches) {
      body += line(`<b>${esc(br.name)}</b>`, br.a, br.b, 'br', fileTxt(br));
      if (opts.fields) for (const f of br.fields) body += line(`<span class="cmp-sub">↳ ${esc(f.name)}</span>`, f.a, f.b, 'sub', '');
    }
    const tot = line(`<b>합계</b> <small class="muted">(${y1}: ${built.total.nA}지점 · ${y2}: ${built.total.nB}지점)</small>`, built.total.nA ? built.total.a : null, built.total.nB ? built.total.b : null, 'tot', '');
    const fieldsAll = built.fields.length
      ? `<h4 style="margin:16px 0 6px">분야별 (전 지점 합)</h4><div class="sa-tablewrap" style="max-height:40vh"><table class="sa-table cmp-table">${head('분야', false)}<tbody>${built.fields.map((f) => line(esc(f.name), f.a, f.b, '', null)).join('')}</tbody></table></div>`
      : '';
    return `<div class="sa-tablewrap" style="max-height:52vh"><table class="sa-table cmp-table">${head('지점', true)}<tbody>${body}</tbody><tfoot>${tot}</tfoot></table></div>${fieldsAll}`;
  }
  // 웹하드(외부업체 등)의 엑셀 ①②로 지점 · 년도별 요약을 채운다 — 영업점에 전달해 둔 결과(.bjsa)가 없는 지점 · 년도만.
  //  지점 · 년도마다 가장 최근 결과확인리스트 + 가장 최근 서가별스캔데이터 한 쌍. '문구'가 든 폴더 · 파일은 뺀다.
  //  서버는 한 번에 하나만 계산하므로 차례로 부르고(큰 지점 10~20초), 다른 사람이 돌리는 중(429)이면 잠시 기다려 다시.
  async function cmpFillFromXlsx(r, y1, y2, ownerIds, progress) {
    if (!(state.branches || []).length) await loadBranches();
    const files = [];
    for (const oid of ownerIds) {
      try { const rr = await API.searchAdvanced({ exts: 'xlsx,xls', sort: 'createdAt' }, oid); for (const f of rr.files || []) files.push({ ...f, ownerId: oid, year: fileYear(f), branch: branchOf(f) }); }
      catch (_) { /* 접근 못 하는 계정은 건너뜀 */ }
    }
    const isMungu = (f) => /문구/.test(String(f.folder || '')) || /문구/.test(String(f.name || ''));
    const groups = new Map();
    for (const f of files) {
      if (!f.branch || isMungu(f) || (f.year !== String(y1) && f.year !== String(y2))) continue;
      const k = brCore(f.branch) + '|' + f.year; const g = groups.get(k) || { branch: f.branch, year: Number(f.year), f1: null, f2: null };
      const n = noSpace(f.name); const newer = (a, b) => !a || new Date(b.createdAt) > new Date(a.createdAt);
      if (SA_PICK['#sa-f1'](n)) { if (newer(g.f1, f)) g.f1 = f; } else if (SA_PICK['#sa-f2'](n)) { if (newer(g.f2, f)) g.f2 = f; }
      groups.set(k, g);
    }
    const rowOf = (branch) => r.rows.find((x) => brCore(x.branchName) === brCore(branch));
    const todo = [...groups.values()].filter((g) => g.f1 && g.f2 && !(rowOf(g.branch) && rowOf(g.branch).years[g.year]));
    r.errors = r.errors || [];
    for (const g of groups.values()) if ((g.f1 && !g.f2) || (!g.f1 && g.f2)) r.errors.push({ branchName: g.branch, year: g.year, name: (g.f1 || g.f2).name, error: g.f1 ? '서가별스캔데이터 없음' : '결과확인리스트 없음' });
    let k = 0;
    for (const g of todo) {
      k++; progress(`웹하드 엑셀로 계산 중 ${k}/${todo.length} — ${g.branch} ${g.year} (큰 지점은 10~20초)`);
      let res = null, err = null;
      for (let tries = 0; tries < 6 && !res; tries++) {
        try { res = await API.stockAuditSummary({ id1: g.f1.id, id2: g.f2.id }); }
        catch (e) { err = e; if (!/진행 중/.test(e.message || '')) break; await new Promise((w) => setTimeout(w, 5000)); }
      }
      if (!res) { r.errors.push({ branchName: g.branch, year: g.year, name: g.f1.name, error: (err && err.message) || '계산 실패' }); continue; }
      let row = rowOf(g.branch);
      if (!row) { row = { branchId: 'x:' + brCore(g.branch), branchName: g.branch, years: {} }; r.rows.push(row); }
      row.years[g.year] = { ...res.summary, file: { name: `${g.f1.name} + ${g.f2.name}`, folder: g.f1.folder, at: g.f1.createdAt, src: 'xlsx', cached: !!res.cached } };
    }
  }
  function stockAuditCompareModal() {
    const thisYear = new Date().getFullYear();
    // 엑셀을 찾을 웹하드: 외부업체(role user) 계정들 + 내 웹하드
    const vendors = (state.accounts || []).filter((a) => a.role === 'user');
    const srcList = [...vendors.map((a) => ({ id: a.id, name: a.displayName })), { id: state.user.id, name: `내 웹하드 (${state.user.displayName})` }];
    const srcOpts = srcList.map((a) => `<option value="${a.id}">${UI.escapeHtml(a.name)}</option>`).join('');
    const yearOpts = (sel) => Array.from({ length: 6 }, (_, k) => thisYear - k).map((y) => `<option value="${y}"${y === sel ? ' selected' : ''}>${y}</option>`).join('');
    const m = UI.modal(`<h3>📈 전 지점 재고조사 오차 비교</h3>
      <p class="muted" style="font-size:12px;margin:-6px 0 10px">웹하드에 있는 <b>결과확인리스트 · 서가별스캔데이터</b> 엑셀을 지점 · 년도별로 찾아 서버가 계산합니다(영업점에 전달해 둔 결과가 있으면 그것을 먼저 씀). 파일의 년도는 이름의 20xx, 지점은 폴더 · 파일 이름의 영업점명으로 알아봅니다. 예외 항목과 <b>'문구'</b> 폴더 · 파일은 뺍니다. 스캔차이 = 스캔합계 + 누락재고 − 전산재고. 증감 = 앞 해 − 뒤 해(빨강이 나빠진 것). 한 번 계산한 파일은 서버가 기억해 다음부터 바로 나옵니다.</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label>📅 <select class="input" id="cmp-y1">${yearOpts(thisYear)}</select></label><span class="muted">vs</span>
        <label><select class="input" id="cmp-y2">${yearOpts(thisYear - 1)}</select></label>
        <label>🗂 <select class="input" id="cmp-src"><option value="all">모든 외부업체 웹하드</option>${srcOpts}<option value="">(영업점에 전달된 결과만)</option></select></label>
        <button class="btn btn-primary btn-sm" id="cmp-run">비교</button>
        <label class="muted" style="font-size:12px;display:flex;gap:4px;align-items:center"><input type="checkbox" id="cmp-fields"> 지점마다 분야별 펼치기</label>
        <span style="flex:1"></span><button class="btn btn-ghost btn-sm" id="cmp-html" disabled title="혼자 열리는 HTML 보고서(필터 · 정렬 · 분야별 · 엑셀 받기 · 인쇄)">📄 HTML</button><button class="btn btn-ghost btn-sm" id="cmp-xlsx" disabled>📥 엑셀</button>
      </div>
      <div id="cmp-body" style="margin-top:10px"><p class="muted">년도를 고르고 「비교」를 누르세요.</p></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="cmp-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#cmp-close').addEventListener('click', m.close);
    let built = null, note = '';
    const draw = () => { if (built) m.q('#cmp-body').innerHTML = `<p class="muted" style="font-size:12px;margin:0 0 6px">${UI.escapeHtml(note)}</p>` + cmpTableHTML(built, { fields: m.q('#cmp-fields').checked }); };
    m.q('#cmp-fields').addEventListener('change', draw);
    m.q('#cmp-run').addEventListener('click', async () => {
      const y1 = Number(m.q('#cmp-y1').value), y2 = Number(m.q('#cmp-y2').value);
      if (y1 === y2) return UI.toast('서로 다른 두 해를 고르세요', 'error');
      const btn = m.q('#cmp-run'); btn.disabled = true; m.q('#cmp-body').innerHTML = '<p class="muted">지점별 결과 파일을 읽는 중… (큰 지점은 몇 초 걸려요)</p>';
      try {
        const r = await API.stockAuditCompare(y1, y2);   // 영업점에 전달된 결과(.bjsa)
        const src = m.q('#cmp-src').value;
        if (src !== '') await cmpFillFromXlsx(r, y1, y2, src === 'all' ? srcList.map((a) => a.id) : [Number(src)], (t) => { m.q('#cmp-body').innerHTML = `<p class="muted">${UI.escapeHtml(t)}</p>`; });
        r.rows.sort((a, b) => String(a.branchName).localeCompare(String(b.branchName), 'ko'));
        built = cmpBuild(r);
        const withAny = built.branches.filter((b) => b.a || b.b).length;
        note = [`지점 ${built.branches.length}곳 중 결과 있는 곳 ${withAny}곳`, r.errors && r.errors.length ? `읽지 못한 파일 ${r.errors.length}개(${r.errors.map((e) => e.branchName + ' ' + e.year).join(', ')})` : ''].filter(Boolean).join(' · ');
        draw(); m.q('#cmp-xlsx').disabled = false; m.q('#cmp-html').disabled = false;
      } catch (e) { m.q('#cmp-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message || '비교 실패')}</p>`; }
      finally { btn.disabled = false; }
    });
    // 혼자 열리는 HTML 보고서 — 보고서 코드는 처음 누를 때만 불러온다
    m.q('#cmp-html').addEventListener('click', async () => {
      if (!built) return;
      try {
        if (!window.SACompareReport) {
          await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'js/sa-compare-report.js?v=227'; sc.onload = res; sc.onerror = () => rej(new Error('보고서 모듈을 불러오지 못했습니다.')); document.head.appendChild(sc); });
        }
        const dt = new Date(); const p2 = (x) => String(x).padStart(2, '0');
        const base = `재고조사오차_지점비교_${built.y1}vs${built.y2}_${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}`;
        const html = window.SACompareReport.build({ title: `전 지점 재고조사 오차 비교 ${built.y1} vs ${built.y2}`, generatedAt: `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}`, fileBase: base, note }, built);
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = base + '.html'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      } catch (e) { UI.toast(e.message || 'HTML 저장 실패', 'error'); }
    });
    m.q('#cmp-xlsx').addEventListener('click', async () => {
      if (!built) return;
      try {
        const XLSX = await ensureXLSX(); const { y1, y2 } = built;
        const H = (lbl) => [lbl, `오차건수 ${y1}`, `오차건수 ${y2}`, '증감', `부족건수 ${y1}`, `부족수량 ${y1}`, `부족건수 ${y2}`, `부족수량 ${y2}`, `초과건수 ${y1}`, `초과수량 ${y1}`, `초과건수 ${y2}`, `초과수량 ${y2}`, `오차수량 ${y1}`, `오차수량 ${y2}`, '증감', `스캔차이합계 ${y1}`, `스캔차이합계 ${y2}`];
        const R = (lbl, a, b, extra) => [lbl, a ? a.items : '', b ? b.items : '', a && b ? a.items - b.items : '', a ? a.negN : '', a ? a.neg : '', b ? b.negN : '', b ? b.neg : '', a ? a.posN : '', a ? a.pos : '', b ? b.posN : '', b ? b.pos : '', a ? a.abs : '', b ? b.abs : '', a && b ? a.abs - b.abs : '', a ? a.sd : '', b ? b.sd : '', ...(extra || [])];
        const s1 = [[...H('지점'), `파일 ${y1}`, `파일 ${y2}`], ...built.branches.map((br) => R(br.name, br.a, br.b, [br.fileA ? br.fileA.name : '', br.fileB ? br.fileB.name : ''])), R('합계', built.total.nA ? built.total.a : null, built.total.nB ? built.total.b : null)];
        const s2 = [['지점', ...H('분야')], ...built.branches.flatMap((br) => br.fields.map((f) => [br.name, ...R(f.name, f.a, f.b)]))];
        const s3 = [H('분야'), ...built.fields.map((f) => R(f.name, f.a, f.b))];
        const wb = XLSX.utils.book_new();
        for (const [name, aoa] of [['지점별', s1], ['지점×분야', s2], ['분야별(전 지점)', s3]]) { const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: aoa[0].length - 1 } }) }; XLSX.utils.book_append_sheet(wb, ws, name); }
        XLSX.writeFile(wb, `재고조사오차_지점비교_${y1}vs${y2}.xlsx`);
      } catch (e) { UI.toast(e.message || '엑셀 저장 실패', 'error'); }
    });
  }

  function usageReportModal() {
    const m = UI.modal(`<h3>📊 용량 리포트</h3><div id="rep-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-primary" id="rc">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#rc').addEventListener('click', m.close);
    API.usageReport(state.ownerId).then((r) => {
      const pct = r.quotaBytes > 0 ? Math.min(100, r.usedBytes / r.quotaBytes * 100) : 0;
      m.q('#rep-body').innerHTML = `
        <div class="rep-summary"><b class="num">${UI.bytes(r.usedBytes)}</b> <span class="muted">${r.unlimited ? '· 무제한' : (r.quotaBytes > 0 ? '/ ' + UI.bytes(r.quotaBytes) + ` (${pct.toFixed(0)}%)` : '· 미할당')} · 총 ${r.fileCount}개 파일</span></div>
        ${!r.unlimited && r.quotaBytes > 0 ? `<div class="usage-bar" style="max-width:none;margin:6px 0 14px"><span style="width:${pct}%"></span></div>` : '<div style="height:8px"></div>'}
        <div id="rep-map"></div>`;
      if (r.tree && r.tree.length) UI.folderTreemap(m.q('#rep-map'), r.tree, { height: 380, rootLabel: '내 폴더' });
      else m.q('#rep-map').innerHTML = '<p class="muted">파일이 없습니다.</p>';
    }).catch((e) => { m.q('#rep-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; });
  }

  function helpModal() {
    const m = UI.modal(`${Manual.userHTML(state.user && state.user.role)}<div class="modal-actions"><button class="btn btn-primary" id="mclose">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-help');
    m.q('#mclose').addEventListener('click', m.close);
  }

  // ── 인앱 알림 ──────────
  let notifTimer = null, lastUnread = -1, visHooked = false, resizeHooked = false, lastMobile = null, backHooked = false;
  // S15 · 폴링 백오프
  // 서버가 잠깐 죽으면 열려 있는 모든 브라우저가 30초마다 계속 두드린다 — 서버가
  // 일어나려는 순간에 가장 세게 맞는 셈이다. 실패가 이어지면 간격을 늘리고,
  // 한 번 성공하면 원래대로 돌아온다. 지터를 섞어 여러 탭이 같은 순간에 몰리지 않게 한다.
  const POLL_BASE_MS = 30000, POLL_MAX_MS = 300000;
  let pollFails = 0;
  function pollDelay() {
    const backoff = Math.min(POLL_MAX_MS, POLL_BASE_MS * Math.pow(2, pollFails));
    return Math.round(backoff * (0.85 + Math.random() * 0.3));
  }
  async function refreshNotifBadge() {
    try {
      const d = await API.notifications(1);
      if (pollFails) { pollFails = 0; reschedulePoll(); }   // 회복 → 즉시 정상 간격으로
      const badges = [document.getElementById('notif-badge'), document.getElementById('notif-badge-menu'), document.getElementById('notif-badge-tab')].filter(Boolean);
      if (!badges.length) return;
      badges.forEach((badge) => {
        if (d.unread > 0) { badge.textContent = d.unread > 99 ? '99+' : d.unread; badge.classList.remove('hidden'); }
        else badge.classList.add('hidden');
      });
      // 새 알림이 늘었으면 토스트로만 알림(목록 자동 새로고침 없음 → 상단 🔄 버튼으로 수동)
      if (lastUnread >= 0 && d.unread > lastUnread) UI.toast(`🔔 새 알림 ${d.unread - lastUnread}건 · 🔄로 새로고침`, 'info');
      lastUnread = d.unread;
    } catch (e) {
      // 401(세션 만료)은 물러선다고 나아지지 않지만, 그래도 두드릴 이유는 없다
      pollFails = Math.min(pollFails + 1, 4);
      reschedulePoll();
    }
    checkStale(); // 같은 계정을 다른 곳에서 변경했는지 함께 확인
  }
  // 폴링은 '화면에 보일 때만' 돈다(백그라운드 탭의 불필요한 트래픽 제거).
  // setInterval 대신 매번 다시 예약한다 — 간격이 상황에 따라 바뀌기 때문.
  function reschedulePoll() {
    if (!notifTimer) return;                 // 멈춰 있으면 다시 켜지 않는다
    clearTimeout(notifTimer);
    notifTimer = setTimeout(pollTick, pollDelay());
  }
  async function pollTick() {
    await refreshNotifBadge();
    if (notifTimer) { clearTimeout(notifTimer); notifTimer = setTimeout(pollTick, pollDelay()); }
  }
  function pollResume() {
    if (notifTimer) return;
    notifTimer = setTimeout(pollTick, 0);    // 지금 한 번 확인하고 이어서 예약
  }
  function pollPause() { if (notifTimer) { clearTimeout(notifTimer); notifTimer = null; } }
  function startNotifPolling() {
    if (document.visibilityState === 'visible') pollResume(); else pollPause();  // 알림 배지 30초 폴링(보일 때만)
    if (!visHooked) { visHooked = true; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollResume(); else pollPause(); }); }
    if (!resizeHooked) {
      resizeHooked = true; lastMobile = isMobile();
      window.addEventListener('resize', () => {
        const m = isMobile(); if (m === lastMobile) return; lastMobile = m; // 브레이크포인트 넘을 때만 다시 그림
        if (state.user && document.getElementById('listing')) renderListing();
      });
    }
  }
  function notifModal() {
    const m = UI.modal(`<h3>🔔 알림</h3><div id="nf-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-ghost" id="nf-read">모두 읽음</button><button class="btn btn-primary" id="nf-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#nf-close').addEventListener('click', m.close);
    const when = (iso) => { const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000); if (s < 60) return '방금'; if (s < 3600) return Math.floor(s / 60) + '분 전'; if (s < 86400) return Math.floor(s / 3600) + '시간 전'; return UI.date(iso); };
    const ico = { upload: '📤', upload_request: '📥', share_download: '⬇️', folder_share_download: '📁' };
    async function load() {
      try {
        const d = await API.notifications(30);
        m.q('#nf-body').innerHTML = d.items.length ? d.items.map((n) => `<div class="nf-item${n.isRead ? '' : ' unread'}">
          <span class="nf-ic">${ico[n.type] || '🔔'}</span>
          <div style="flex:1;min-width:0"><div class="nf-title">${UI.escapeHtml(n.title)}</div><div class="nf-body">${UI.escapeHtml(n.body)}</div><div class="nf-time muted">${when(n.createdAt)}</div></div></div>`).join('') : '<div class="empty" style="padding:24px">알림이 없습니다.</div>';
        // 열람 시 자동으로 모두 읽음 처리
        if (d.unread > 0) { await API.markNotificationsRead(); refreshNotifBadge(); }
      } catch (e) { m.q('#nf-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; }
    }
    m.q('#nf-read').addEventListener('click', async () => { try { await API.markNotificationsRead(); UI.toast('모두 읽음 처리됨', 'success'); refreshNotifBadge(); load(); } catch (e) { UI.toast(e.message, 'error'); } });
    load();
  }

  // 2FA 등록 UI를 host 요소에 렌더(QR + 시크릿 + 코드 확인). 완료 시 onDone().
  async function twoFactorEnroll(host, onDone) {
    host.innerHTML = '<p class="muted" style="text-align:center">준비 중…</p>';
    let data;
    try { data = await API.setup2fa(); } catch (e) { host.innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; return; }
    host.innerHTML = `
      <p class="muted" style="font-size:13px;margin-bottom:8px">① 인증 앱(Google Authenticator, Authy 등)으로 아래 QR을 스캔하거나 키를 입력하세요.</p>
      <div style="text-align:center"><img src="${data.qr}" alt="QR" style="width:180px;height:180px;border:1px solid var(--border);border-radius:8px"></div>
      <div class="field" style="margin-top:8px"><label>설정 키(수동 입력용)</label><input class="input" readonly value="${UI.escapeHtml(data.secret)}" style="font-family:monospace;letter-spacing:1px"></div>
      <p class="muted" style="font-size:13px;margin:10px 0 6px">② 앱에 표시된 6자리 코드를 입력하세요.</p>
      <div class="field"><input class="input num" id="tf-code" inputmode="numeric" maxlength="6" placeholder="6자리 코드"></div>
      <button class="btn btn-primary" id="tf-confirm" style="width:100%">확인하고 켜기</button>
      <p id="tf-msg" class="muted" style="text-align:center;font-size:13px;margin-top:8px"></p>`;
    const confirm = async () => {
      const msg = host.querySelector('#tf-msg'); const btn = host.querySelector('#tf-confirm');
      btn.disabled = true; msg.style.color = ''; msg.textContent = '확인 중…';
      try { await API.enable2fa(host.querySelector('#tf-code').value.trim()); onDone(); }
      catch (e) { msg.style.color = 'var(--danger)'; msg.textContent = e.message; btn.disabled = false; }
    };
    host.querySelector('#tf-confirm').addEventListener('click', confirm);
    host.querySelector('#tf-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') confirm(); });
  }

  async function settingsModal() {
    const m = UI.modal(`<h3>⚙️ 내 설정</h3><div id="set-body"><p class="muted">불러오는 중…</p></div><div class="modal-actions"><button class="btn btn-primary" id="set-close">닫기</button></div>`);
    m.el.querySelector('.modal').classList.add('modal-wide');
    m.q('#set-close').addEventListener('click', m.close);
    let u;
    try { u = (await API.me()).user; } catch (e) { m.q('#set-body').innerHTML = `<p class="muted" style="color:var(--danger)">${UI.escapeHtml(e.message)}</p>`; return; }
    m.q('#set-body').innerHTML = `
      <div class="set-sec">
        <div class="dash-h">⬆️ 업로드</div>
        <label class="muted" style="font-size:13px">같은 이름 파일을 올릴 때</label>
        <label class="set-radio"><input type="radio" name="s-conf" value="rename" ${u.uploadConflict !== 'overwrite' ? 'checked' : ''}> 번호 붙여 보관 <span class="muted">— 기존 파일 그대로 두고 (2), (3)…</span></label>
        <label class="set-radio"><input type="radio" name="s-conf" value="overwrite" ${u.uploadConflict === 'overwrite' ? 'checked' : ''}> 덮어쓰기 <span class="muted">— 이전 파일은 휴지통으로(30일 복원 가능)</span></label>
        <div style="text-align:right;margin-top:8px"><button class="btn btn-primary btn-sm" id="s-save">저장</button></div>
      </div>
      <hr class="manual-hr" style="margin:16px 0">
      <div class="set-sec">
        <div class="dash-h">🔐 2단계 인증 (TOTP)</div>
        <div id="tf-section"></div>
      </div>
      <hr class="manual-hr" style="margin:16px 0">
      <div class="set-sec">
        <div class="dash-h">🔑 비밀번호 변경</div>
        <div class="field"><label>현재 비밀번호</label><input class="input" type="password" id="cur"></div>
        <div class="field"><label>새 비밀번호 (8자 이상)</label><input class="input" type="password" id="nw"></div>
        <div class="field"><label>새 비밀번호 확인</label><input class="input" type="password" id="nw2"><span class="pw-match muted" id="match"></span></div>
        <div style="text-align:right"><button class="btn btn-secondary btn-sm" id="pw-save">비밀번호 변경</button></div>
      </div>`;
    const tf = m.q('#tf-section');
    function renderTf(enabled) {
      if (enabled) {
        tf.innerHTML = `<p style="font-size:14px"><span class="badge on">사용 중</span> 로그인 시 인증 앱의 6자리 코드를 요구합니다.</p>${u.role === 'admin' ? '<p class="muted" style="font-size:12px">관리자 계정은 필수라 해제할 수 없습니다.</p>' : '<div style="text-align:right"><button class="btn btn-sm btn-danger" id="tf-disable">해제</button></div>'}`;
        const db = tf.querySelector('#tf-disable');
        if (db) db.addEventListener('click', () => {
          tf.innerHTML = `<div class="field"><label>해제하려면 비밀번호 확인</label><input class="input" type="password" id="tf-pw" placeholder="현재 비밀번호"></div><div style="text-align:right"><button class="btn btn-sm btn-ghost" id="tf-cancel">취소</button> <button class="btn btn-sm btn-danger" id="tf-do">해제</button></div>`;
          tf.querySelector('#tf-cancel').addEventListener('click', () => renderTf(true));
          tf.querySelector('#tf-do').addEventListener('click', async () => {
            try { await API.disable2fa(tf.querySelector('#tf-pw').value); UI.toast('2단계 인증이 해제되었습니다', 'success'); renderTf(false); } catch (e) { UI.toast(e.message, 'error'); }
          });
        });
      } else {
        tf.innerHTML = `<p class="muted" style="font-size:13px">로그인 보안을 위해 인증 앱 기반 2단계 인증을 켤 수 있습니다.</p><div style="text-align:right"><button class="btn btn-sm btn-primary" id="tf-start">＋ 설정</button></div>`;
        tf.querySelector('#tf-start').addEventListener('click', () => twoFactorEnroll(tf, () => { UI.toast('2단계 인증이 켜졌습니다 🔐', 'success'); renderTf(true); }));
      }
    }
    renderTf(!!u.totpEnabled);
    m.q('#s-save').addEventListener('click', async () => {
      try {
        await API.updateSettings({ uploadConflict: m.el.querySelector('input[name=s-conf]:checked').value });
        UI.toast('설정이 저장되었습니다 ✅', 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
    });
    const check = () => { const a = m.q('#nw').value, b = m.q('#nw2').value; const el = m.q('#match'); if (!b) { el.textContent = ''; return; } if (a === b) { el.textContent = '✓ 일치'; el.className = 'pw-match ok'; } else { el.textContent = '✗ 불일치'; el.className = 'pw-match bad'; } };
    m.q('#nw').addEventListener('input', check); m.q('#nw2').addEventListener('input', check);
    m.q('#pw-save').addEventListener('click', async () => {
      if (m.q('#nw').value !== m.q('#nw2').value) return UI.toast('새 비밀번호가 일치하지 않습니다', 'error');
      try { await API.changePassword(m.q('#cur').value, m.q('#nw').value); UI.toast('비밀번호가 변경되었습니다 🔐', 'success'); m.q('#cur').value = m.q('#nw').value = m.q('#nw2').value = ''; } catch (err) { UI.toast(err.message, 'error'); }
    });
  }

  function checkImpersonate() { const p = new URLSearchParams(location.search); if (p.get('ownerId')) { state.ownerId = p.get('ownerId'); state.ownerName = p.get('name') || ''; } }

  return { boot, checkImpersonate };
})();

document.addEventListener('DOMContentLoaded', () => { App.checkImpersonate(); App.boot(); });
