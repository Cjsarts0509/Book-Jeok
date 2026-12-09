'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { rateKey } = require('./util');

const app = express();
app.set('trust proxy', 1); // Cloudflare / nginx 프록시 뒤에서 실제 IP 인식

// ── 보안 헤더 ───────────────────────────────────────
// CSP: 프런트를 같은 서버에서 서빙(SERVE_FRONTEND=1, compose 기본값)하므로 반드시 필요하다.
//  인라인 스크립트/핸들러를 전부 외부 .js 로 분리했기 때문에 'unsafe-inline' 없이 script-src 'self' 가 가능.
//  → XSS 가 생기더라도 스크립트 실행 자체가 차단되어 세션 탈취로 이어지지 않는다.
//  styleSrc 만 'unsafe-inline' 유지(코드 전반의 style="..." 속성 때문. 스타일은 스크립트 실행이 불가).
// 실제로 쓰는 출처만 열어둔다(하나라도 빠지면 기능이 깨지므로 근거를 함께 남긴다):
//  · API_ORIGIN  : 프런트가 분리 호스팅일 때 호출 대상(frontend/config.js 의 BOOKJEOK_API). CSP_API_ORIGIN 로 지정.
//  · 교보 표지    : app.js 가 표지 이미지를 직접 로드
//  · jsdelivr    : isbn.js 가 OCR(tesseract.js)을 동적 로드
//  · blob:(frame): PDF 미리보기를 <iframe src="blob:"> 로 띄움
const API_ORIGIN = (process.env.CSP_API_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
const TESS_CDN = 'https://cdn.jsdelivr.net';
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    // 기본은 위반 '보고만'(차단 안 함). 배포 후 콘솔에 위반이 없는지 확인하고
    // CSP_ENFORCE=1 로 실제 차단을 켠다 — 잘못된 정책으로 서비스가 멈추는 것을 막기 위함.
    reportOnly: process.env.CSP_ENFORCE !== '1',
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", TESS_CDN],
      styleSrc: ["'self'", "'unsafe-inline'"],   // 코드 전반의 style="..." 속성(스타일은 스크립트 실행 불가)
      imgSrc: ["'self'", 'data:', 'blob:', 'https://contents.kyobobook.co.kr'],
      connectSrc: ["'self'", 'blob:', TESS_CDN, ...API_ORIGIN],
      fontSrc: ["'self'", 'data:'],
      mediaSrc: ["'self'", 'blob:'],
      workerSrc: ["'self'", 'blob:'],
      frameSrc: ["'self'", 'blob:'],             // PDF 미리보기
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],                // 클릭재킹 차단(X-Frame-Options 보다 강함)
      baseUri: ["'self'"],
      formAction: ["'self'"],
      reportUri: ['/api/csp-report'],            // 위반을 서버 로그로 모아 정책을 안전하게 검증
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },  // 프런트/API 가 분리 호스트일 수 있어 유지
  hsts: { maxAge: 31536000, includeSubDomains: true },
}));

// Permissions-Policy — helmet 은 이 헤더를 붙이지 않는다. 화면이 쓰지 않는 기기 권한을 끈다(2026-12, Vigil 경량 체크).
// 값은 Cloudflare Pages 용 frontend/_headers 와 같다(카메라는 이 사이트만 — ISBN 촬영).
const PERMISSIONS_POLICY = 'geolocation=(), microphone=(), camera=(self), payment=(), usb=()';
app.use((req, res, next) => { res.setHeader('Permissions-Policy', PERMISSIONS_POLICY); next(); });

// 화면과 같은 주소에서 온 요청(SERVE_FRONTEND=1 로 새 도메인을 붙인 경우 등)은 목록에 없어도 허용한다.
// 브라우저는 같은 출처 POST 에도 Origin 을 붙이므로, 이걸 빼먹으면 주소를 하나 늘릴 때마다
// .env 를 고치기 전까지 로그인이 막힌다. Host 는 브라우저가 실제 접속한 주소라 위조할 수 없다.
function sameHost(origin, req) {
  try { return new URL(origin).host === req.get('host'); } catch { return false; }
}
const corsBase = {
  credentials: true,
  exposedHeaders: ['Content-Disposition'], // 브라우저 JS가 다운로드 파일명을 읽을 수 있도록
  // 화면(bookjeok…)과 API(bookjeok-api…)가 다른 주소라, 브라우저는 요청마다 '보내도 되나' 확인(OPTIONS)을 먼저 보낸다.
  // 이 값을 안 주면 확인 결과를 5초만 기억해서 거의 모든 요청이 왕복을 두 번 한다
  // (해외 거점을 거치는 회선에서는 클릭마다 체감될 만큼 느려진다). 크롬 상한인 2시간으로 둔다.
  maxAge: 7200,
};
// 재고조사 HTML 보고서의 자동 저장(/api/sa-report/…)은 파일로 연 HTML(출처 'null'·content://)에서 온다.
//  로그인·쿠키 없이 보고서 안의 열쇠로만 동작하므로 어디서 와도 받되, 자격증명은 싣지 않는다.
const SA_REPORT_PATH = /^\/api\/sa-report\//;
app.use(cors((req, cb) => {
  if (SA_REPORT_PATH.test(req.originalUrl || '')) return cb(null, { origin: '*', credentials: false, maxAge: 7200 });
  const origin = req.headers.origin;
  if (!origin || config.corsOrigins.includes(origin) || sameHost(origin, req)) return cb(null, { ...corsBase, origin: true });
  // status 를 붙이지 않으면 전역 핸들러가 500 으로 처리해 '서버 오류'로 보이고
  // 요청마다 스택트레이스가 로그에 쌓인다. 실제로는 설정 문제이므로 그렇게 알려 준다.
  cb(Object.assign(
    new Error(`허용되지 않은 접속 위치입니다: ${origin} — 서버 .env 의 CORS_ORIGINS 에 이 주소를 넣어 주세요.`),
    { status: 403 }
  ));
}));

// ── CSP 위반 수집 ───────────────────────────────────
// 브라우저가 정책 위반을 여기로 보고한다. Report-Only 로 운영하는 동안 실제 사용 경로에서
// 무엇이 막힐지 로그로 확인한 뒤 CSP_ENFORCE=1 로 켜기 위한 장치.
//   확인:  docker logs bookjeok-api | grep CSP
// 인증 불필요(브라우저가 보냄) → 자체 레이트리밋을 두고 전역 리밋 '앞'에 배치해
// 보고 폭주가 정상 API 호출 예산을 잠식하지 않게 한다. 같은 위반은 합산해 로그를 더럽히지 않는다.
const cspSeen = new Map();
app.post('/api/csp-report',
  rateLimit({ windowMs: 60 * 1000, max: 60, keyGenerator: rateKey, standardHeaders: false, legacyHeaders: false, message: {} }),
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '32kb' }),
  (req, res) => {
    res.status(204).end();   // 브라우저는 응답 본문을 쓰지 않는다 — 먼저 끊고 로깅
    try {
      const body = req.body || {};
      // report-uri(구형)는 {"csp-report":{...}}, Reporting API(신형)는 [{type,body},...]
      const items = Array.isArray(body) ? body.map((x) => x && x.body).filter(Boolean)
        : (body['csp-report'] ? [body['csp-report']] : []);
      for (const r of items) {
        const directive = r['effective-directive'] || r.effectiveDirective || r['violated-directive'] || r.violatedDirective || '?';
        const blocked = String(r['blocked-uri'] || r.blockedURL || '?').slice(0, 200);
        const page = String(r['document-uri'] || r.documentURL || '?').slice(0, 200);
        const key = `${directive}|${blocked}`;
        const n = (cspSeen.get(key) || 0) + 1;
        cspSeen.set(key, n);
        // 같은 위반은 1·10·100… 번째만 출력(정책 검증엔 '무엇이' 막히는지가 중요, 횟수는 부차)
        if (n === 1 || n === 10 || n === 100 || n % 1000 === 0) {
          console.warn(`[CSP] 위반 directive=${directive} blocked=${blocked} page=${page} (${n}회)`);
        }
      }
      if (cspSeen.size > 500) cspSeen.clear();   // 메모리 무한 증가 방지
    } catch (_) { /* 보고 파싱 실패는 무시 */ }
  });

app.use(express.json({ limit: '16mb' })); // 공지 리치텍스트(이미지 임베드) 대비
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// 전역 레이트 리밋 (실제 클라이언트 IP 기준 — 터널 뒤 전역버킷화 방지)
// 부하 테스트처럼 의도적으로 많이 때려봐야 할 때만 API_RATE_LIMIT_MAX 로 잠시 올린다.
// 운영 기본값은 분당 300건 — 값을 비워두면 항상 이 값이 쓰인다.
app.use('/api/', rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.API_RATE_LIMIT_MAX || '300', 10),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateKey,
}));

// ── 요청 결과 집계(에러율·응답시간) ─────────────────
// 라우트보다 먼저 붙여 모든 응답의 status 를 본다. 집계는 res 'finish' 에서만 하므로 지연이 없다.
const metrics = require('./metrics');
app.use('/api/', metrics.requestMetrics);
app.use('/api/', require('./uploadLog').middleware);   // 업로드마다 접속 주소·거점·받기/검사 시간 한 줄 기록
app.use('/api/', require('./edgeColo').middleware);    // 국내 접속이 서울(ICN) 거점으로 들어오는지 센다 — 고정 IP 경로가 틀어지면 경보

// ── 요청 타임아웃 (S33) ─────────────────────────────
// 응답이 영영 안 오는 요청은 브라우저를 무한 로딩에 빠뜨리고 DB 커넥션을 붙잡는다.
// 업로드·다운로드처럼 본래 오래 걸리는 경로는 middleware/timeout.js 에서 예외 처리한다.
app.use('/api/', require('./middleware/timeout').requestTimeout);

// ── 목록 캐시 무효화 (S21) ──────────────────────────
// 쓰기가 성공하면 그 계정의 목록 캐시를 버린다. 개별 라우트마다 무효화를 심으면
// 새 라우트가 생길 때마다 빠뜨리기 쉬우므로, 응답이 끝나는 지점에서 한 번에 처리한다.
const listcache = require('./listcache');
const MUTABLE = /^\/api\/(files|admin|upload-link|share|folder-share|sa-report)\b/;
app.use('/api/', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    if (!MUTABLE.test(req.originalUrl || '')) return;
    const owners = [];
    if (Array.isArray(req._bumpOwners)) owners.push(...req._bumpOwners);   // 여러 계정이 걸린 일괄 작업
    if (req.targetOwnerId != null) owners.push(req.targetOwnerId);
    if (req.user && req.user.id != null) owners.push(req.user.id);
    if (owners.length) listcache.bumpMany(owners);
    else listcache.clear();     // 대상을 특정 못 하면 안전하게 전부 버린다(드문 경로)
  });
  next();
});

// ── 라우트 ──────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  // ok 는 '프로세스가 응답한다'는 뜻. db 가 끊겨도 읽기 폴백(S32)으로 일부 기능은 살아 있으므로
  // ok:false 로 죽이지 않고 degraded 로 알린다 — 배포 건강검진은 ok 를 본다.
  let db = true;
  try { await require('./db').query('SELECT 1'); } catch (_) { db = false; }
  res.json({ ok: true, service: 'book-jeok', db, degraded: !db, time: new Date().toISOString() });
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/files', require('./routes/files'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/share', require('./routes/share'));
app.use('/api/upload-link', require('./routes/uploadLink')); // 공개 업로드 요청 링크
app.use('/api/sa-report', require('./routes/saReport').router); // 재고조사 HTML 보고서 자동 저장(열쇠)
app.use('/api/folder-share', require('./routes/folderShare')); // 공개 폴더 공유(읽기 전용)
app.use('/api/meta', require('./routes/meta')); // 영업점 목록·활성 공지 (로그인 사용자 공용)
// 바코드용 짧은 주소: /d/<숫자> → 바로 다운로드. 대소문자 무관(/D/ 도) · 없는 번호를 찔러 보는 것은 횟수 제한.
//  비밀번호 · 만료 · 횟수 소진 · 원본 삭제면 공유 페이지(share.html)로 보내 거기서 안내한다.
//  다운로드는 작은 안내 페이지가 곧바로 /api/share/<토큰>/download 로 넘겨 시작한다(새 탭이 빈 화면으로 남지 않게 파일 이름 · 안내를 보여 줌).
const shortLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 30, skipSuccessfulRequests: true, keyGenerator: rateKey, standardHeaders: false, legacyHeaders: false, message: '잠시 뒤 다시 시도하세요.' });
const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtBytes = (n) => { n = Number(n) || 0; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${n.toFixed(i ? 1 : 0)} ${u[i]}`; };
app.get('/d/:code', shortLimiter, async (req, res) => {
  const code = String(req.params.code || '').replace(/\D/g, '');
  try {
    const r = code.length >= 6 && code.length <= 12 ? await require('./db').query('SELECT token FROM share_links WHERE short_code=$1', [code]) : { rowCount: 0 };
    if (!r.rowCount) return res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui,sans-serif;padding:40px;text-align:center"><h2>링크를 찾을 수 없습니다</h2><p>바코드가 잘못 찍혔거나 공유가 폐기되었습니다. 다시 스캔해 보세요.</p></body>');
    const token = r.rows[0].token;
    res.set('Cache-Control', 'no-store');
    const s = await require('./routes/share').resolveShare(token);
    const exhausted = s && !s.expired && s.maxDownloads != null && s.downloadCount >= s.maxDownloads;
    if (!s || s.expired || s.passwordHash || exhausted) return res.redirect(302, `/share.html?t=${encodeURIComponent(token)}`);
    const dl = `/api/share/${encodeURIComponent(token)}/download`;
    res.type('html').send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${dl}"><title>다운로드 — ${escHtml(s.name)}</title>
<style>body{margin:0;font-family:"Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif;background:#f6f7f9;color:#1f2328;display:flex;min-height:100vh;align-items:center;justify-content:center}
.c{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:28px 30px;max-width:520px;width:calc(100% - 32px);text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 6px}.n{font-weight:700;word-break:break-all;margin:14px 0 2px}.m{color:#6b7280;font-size:13px}
a.b{display:inline-block;margin-top:18px;background:#f5b400;color:#1f2328;font-weight:800;text-decoration:none;padding:10px 18px;border-radius:10px}</style></head>
<body><div class="c"><h1>⬇️ 다운로드를 시작했습니다</h1><div class="m">북적북적 웹하드</div>
<div class="n">${escHtml(s.name)}</div><div class="m">${escHtml(fmtBytes(s.size))}</div>
<p class="m" style="margin-top:16px">브라우저의 <b>다운로드</b> 폴더에 저장됩니다. 받은 뒤 이 창은 닫아도 됩니다.</p>
<a class="b" href="${dl}">시작되지 않으면 여기를 누르세요</a></div></body></html>`);
  } catch (e) { res.status(500).type('text').send('오류가 났습니다. 잠시 뒤 다시 시도하세요.'); }
});

// (선택) 프런트엔드를 같은 서버에서 서빙하려면 SERVE_FRONTEND=1
if (process.env.SERVE_FRONTEND === '1') {
  // 화면 폴더 위치는 실행 환경마다 다르다.
  //   도커: 코드가 /app/src, 화면은 compose 가 /app/frontend 에 연결 → 한 단계 위
  //   저장소에서 직접 실행: backend/src → 두 단계 위의 frontend
  // 예전에는 '두 단계 위'만 봐서 도커에서는 /frontend 를 찾느라 화면이 하나도 안 나갔다.
  // FRONTEND_DIR 로 직접 지정할 수도 있다. index.html 이 있는 첫 후보를 쓴다.
  const candidates = [process.env.FRONTEND_DIR, path.join(__dirname, '..', 'frontend'), path.join(__dirname, '..', '..', 'frontend')]
    .filter(Boolean);
  const frontDir = candidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || candidates[candidates.length - 1];
  if (fs.existsSync(path.join(frontDir, 'index.html'))) console.log(`[front] 화면도 함께 서빙: ${frontDir}`);
  else console.warn(`[front] ⚠️ SERVE_FRONTEND=1 인데 화면 폴더를 찾지 못했습니다(찾아본 곳: ${candidates.join(', ')}). FRONTEND_DIR 로 지정하세요.`);
  // 주소에 ?v=<버전> 이 붙은 정적 파일은 그 버전에서 내용이 절대 바뀌지 않는다(바꾸면 v 를 올린다).
  // 그래서 1년 동안 '다시 묻지 말고 그대로 쓰라'고 알려 준다. 예전엔 매번 '바뀌었나?'를 물어서
  // 페이지를 열 때마다 왕복 한 번이 더 들었다. 버전 없는 요청(index.html 등)은 종전처럼 매번 확인한다.
  // html · js · css 는 frontVersion 이 `?v=NNN` 에 배포 판(BOOKJEOK_REV)을 붙여 내보낸다 — 배포마다 주소가 바뀌어
  // v 올리는 걸 빠뜨려도 Cloudflare · 브라우저가 예전 파일을 내주지 않는다. 그 밖(이미지 등)은 express.static.
  // 버전 없는 요청(index.html 등)은 '매번 서버에 바뀌었는지 물어보라'(no-cache). 안 적어 두면 브라우저가 제멋대로 한동안
  // 재사용해서, 배포한 뒤에도 Ctrl+F5 를 누르기 전까지 예전 화면(= 예전 js 버전 번호)을 쓴다. ETag 가 있어 안 바뀌었으면 304 로 가볍다.
  const fv = require('./frontVersion').create(frontDir, process.env.BOOKJEOK_REV);
  if (fv.rev) console.log(`[front] 화면 파일 버전 꼬리표: v=NNN-${fv.rev}`);
  app.use(fv.middleware);
  app.use(express.static(frontDir, {
    setHeaders(res) {
      // 글꼴은 폴더 이름에 판(pretendard-1.3.9)이 들어 있어 내용이 절대 안 바뀐다 → 조각 파일(woff2) 92개를 매번 재확인하지 않게.
      if (res.req && ((res.req.query && res.req.query.v) || res.req.path.startsWith('/fonts/'))) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    fv.sendIndex(req, res, () => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(frontDir, 'index.html')); });
  });
}

// ── 에러 핸들러 ─────────────────────────────────────
// multer 가 요청을 거절하는 경우는 대부분 '서버 잘못'이 아니라 '보낸 쪽 잘못'이다.
// 500 + "서버 오류" 로 뭉뚱그리면 사용자는 무엇을 고쳐야 할지 알 수 없다.
// body-parser 가 던지는 오류는 메시지가 영어라 그대로 나가면 사용자가 읽을 수 없다.
const BODY_MESSAGES = {
  'entity.too.large': [413, '보낸 내용이 너무 큽니다.'],
  'entity.parse.failed': [400, '요청 형식이 올바르지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.'],
  'entity.verify.failed': [400, '요청 형식이 올바르지 않습니다.'],
  'request.aborted': [400, '요청이 중간에 끊겼습니다. 다시 시도해 주세요.'],
};

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: [413, '파일 용량이 허용 한도를 초과했습니다.'],
  LIMIT_FILE_COUNT: [400, `한 번에 보낼 수 있는 파일은 ${config.uploadMaxFiles}개까지입니다. 나눠서 올려 주세요.`],
  LIMIT_UNEXPECTED_FILE: [400, '업로드 형식이 올바르지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.'],
  LIMIT_PART_COUNT: [400, '한 번에 보낸 항목이 너무 많습니다. 나눠서 올려 주세요.'],
  LIMIT_FIELD_COUNT: [400, '한 번에 보낸 항목이 너무 많습니다. 나눠서 올려 주세요.'],
  LIMIT_FIELD_KEY: [400, '업로드 형식이 올바르지 않습니다.'],
  LIMIT_FIELD_VALUE: [400, '입력값이 너무 깁니다.'],
};

app.use((err, req, res, next) => {
  const known = MULTER_MESSAGES[err.code] || BODY_MESSAGES[err.type] || BODY_MESSAGES[err.code];
  if (known) return res.status(known[0]).json({ error: known[1] });
  const status = err.status || 500;
  if (status >= 500) {
    // 내부 오류 상세는 서버 로그에만, 클라이언트엔 일반 메시지 (정보 노출 차단)
    console.error('[error]', err.stack || err.message);
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
  res.status(status).json({ error: err.message || '요청을 처리할 수 없습니다.' });
});

// ── 시작 ────────────────────────────────────────────
fs.mkdirSync(config.storageRoot, { recursive: true });
require('./settings').loadSettings(); // 허용 확장자 캐시 로드
require('./purge').startPurgeScheduler(); // 휴지통 1년 경과분 자동 영구삭제
require('./scheduler').start(); // 주간 리포트 자동 발송(SMTP 설정 시)
metrics.start(); // 이벤트루프·메모리·디스크·DB풀·에러율 상시 감시 + 예기치 않은 재시작 감지
require('./edgeColo').start();   // 접속 거점 비율 10분마다 판단(서울 비율이 떨어지면 관리자 알림)
require('./checkup').startScheduler(); // 정합성 검사(주간) · 좀비 리소스 정리 리포트(일간)
require('./mailQueue').start();        // 메일 재시도 큐(실패분 백오프 재발송)
const server = app.listen(config.port, () => {
  console.log(`북적북적 API 서버 실행 중 → http://localhost:${config.port}  (env: ${config.env})`);
  console.log(`파일 저장 경로: ${config.storageRoot}`);
});

// ── 프로세스 안전망 ──────────────────────────────────
// 미들웨어 체인 밖(스트림 콜백·타이머 등)에서 터진 예외/거부가 서버를 조용히 죽이는 것을 방지.
// 거부는 로깅만(가용성 우선), 미처리 예외는 상태 손상 가능성이 있어 정리 후 종료(컨테이너가 재시작).
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', (reason && (reason.stack || reason.message)) || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', (err && (err.stack || err.message)) || err);
  server.close(() => process.exit(1));
  setTimeout(() => process.exit(1), 5000).unref(); // 정상 종료가 지연되면 강제 종료
});
// 배포/재시작 시 진행 중 요청을 정리하고 DB 풀을 닫은 뒤 종료(무중단성·연결 누수 방지).
const { pool } = require('./db');
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[${sig}] 종료 신호 수신 — 서버 정리 중…`);
    metrics.markCleanShutdown();   // 계획된 종료임을 남긴다(S27 오탐 방지)
    server.close(() => { pool.end().catch(() => {}).finally(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
