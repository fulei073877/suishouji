'use strict';
/**
 * 拾光随手记 · 服务端（零依赖 Node.js）
 * ------------------------------------------------------------
 * 数据落在服务器本地 JSON 文件，原子写入，重启不丢。
 * 提供：首次部署初始化、登录鉴权、笔记增删改查、后台设置
 *（改密码 / 显示称呼 / 数据概览）、CORS、静态注入脚本。
 *
 * 数据目录固定，页面上不提供切换（避免误操作把数据写进容器临时层）。
 * 要搬家就改 DATA_DIR 环境变量 + 把旧目录文件复制过去。
 *
 * 目录结构：
 *   <数据目录>/notes.json    笔记
 *   <数据目录>/users.json    账号（scrypt 加盐）
 *   <数据目录>/config.json   初始化标记、设置时间等
 *   <数据目录>/secret.key    token 签名密钥（删掉等于全体下线）
 *
 * 环境变量：
 *   PORT            监听端口，默认 8099
 *   HOST            监听地址，默认 0.0.0.0
 *   DATA_DIR        数据目录，默认 ./data（Docker 里是 /data）
 *   INSTANCE_FILE   旧版指针文件，仅用于兼容老部署的读取，不再写入
 *   DEFAULT_USER    首次初始化时创建的账号名，默认 admin
 *   SINGLE_USER     只填密码登录时比对哪个账号，默认自动（唯一账号）
 *   ALLOW_ORIGINS   允许的前端来源，逗号分隔，默认 *
 *   TOKEN_TTL       token 有效期（秒），默认 7 天
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = '1.1.0';
const PORT = Number(process.env.PORT || 8099);
const HOST = process.env.HOST || '0.0.0.0';
const APP_DIR = __dirname;
const INSTANCE_FILE = process.env.INSTANCE_FILE || path.join(APP_DIR, 'instance.json');
const DEFAULT_DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(APP_DIR, 'data'));
const DEFAULT_USER = process.env.DEFAULT_USER || 'admin';
const SINGLE_USER = process.env.SINGLE_USER || '';
const ALLOW_ORIGINS = (process.env.ALLOW_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
const TOKEN_TTL = Number(process.env.TOKEN_TTL || 7 * 24 * 3600);
const BODY_LIMIT = 8 * 1024 * 1024;          // 笔记接口 2MB，图片上传放到 8MB
const NOTE_BYTES_LIMIT = 512 * 1024;
const UPLOAD_MAX = 5 * 1024 * 1024;          // 单张图片 5MB
const MIN_PASS = 1;   // 不强制最短长度，只要非空
const MAX_PASS = 1024; // 只是防止被塞超大字符串拖死 scrypt
const CLIENT_FILE = path.join(APP_DIR, '..', 'client', 'notepad.js');

/* ---------------- 存储位置 ---------------- */

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJSON(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function readInstance() {
  const inst = readJSON(INSTANCE_FILE, null);
  return inst && typeof inst === 'object' ? inst : {};
}

function resolveDataDir() {
  const inst = readInstance();
  const raw = typeof inst.dataDir === 'string' && inst.dataDir.trim() ? inst.dataDir.trim() : DEFAULT_DATA_DIR;
  return path.resolve(APP_DIR, raw);
}

let dataDir = resolveDataDir();
let notesFile, usersFile, secretFile, configFile, uploadsDir;

function setPaths(dir) {
  dataDir = dir;
  notesFile = path.join(dir, 'notes.json');
  usersFile = path.join(dir, 'users.json');
  secretFile = path.join(dir, 'secret.key');
  configFile = path.join(dir, 'config.json');
  uploadsDir = path.join(dir, 'uploads');
}

let users = {};
let db = { notes: [] };
let config = {};
let secret = '';
let startedAt = Date.now();

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function newUser(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: hashPassword(password, salt), createdAt: Date.now() };
}

function loadSecret() {
  try {
    const s = fs.readFileSync(secretFile, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch (e) { /* 还没有 */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, s + '\n');
  return s;
}

function loadAll() {
  setPaths(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });

  const u = readJSON(usersFile, null);
  users = u && typeof u === 'object' && !Array.isArray(u) ? u : {};

  const raw = readJSON(notesFile, null);
  db = raw && Array.isArray(raw.notes) ? raw : { notes: [] };

  const c = readJSON(configFile, null);
  config = c && typeof c === 'object' && !Array.isArray(c) ? c : {};

  secret = loadSecret();

  // 老版本升级上来的实例：已经有账号但没写初始化标记 → 视为已初始化，不弹引导
  if (config.initialized !== true && Object.keys(users).length) {
    config.initialized = true;
    config.legacy = true;
    writeJSON(configFile, config);
  }
}

function saveConfig() {
  writeJSON(configFile, config);
}

function persistNotes() {
  writeJSON(notesFile, db);
}

function isInitialized() {
  return config.initialized === true && Object.keys(users).length > 0;
}

function dirStats(dir) {
  const files = [];
  try {
    for (const name of fs.readdirSync(dir)) {
      try {
        const st = fs.statSync(path.join(dir, name));
        if (st.isFile()) files.push({ name, size: st.size });
      } catch (e) { /* 跳过 */ }
    }
  } catch (e) { /* 目录读不了就算了 */ }
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { files, bytes: files.reduce((sum, f) => sum + f.size, 0) };
}

/* ---------------- 图片上传 ---------------- */

const IMG_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const MIME_BY_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

function saveDataUrlImage(dataUrl) {
  const m = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
  if (!m) throw Object.assign(new Error('只支持 PNG / JPG / GIF / WebP 图片'), { status: 400 });
  const mime = m[1].toLowerCase();
  const ext = IMG_EXT[mime];
  if (!ext) throw Object.assign(new Error('这个图片格式不支持（PNG / JPG / GIF / WebP 可以）'), { status: 400 });
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length) throw Object.assign(new Error('图片是空的'), { status: 400 });
  if (buf.length > UPLOAD_MAX) throw Object.assign(new Error('图片超过 5MB，压小一点再传'), { status: 413 });
  fs.mkdirSync(uploadsDir, { recursive: true });
  const file = 'u_' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex') + ext;
  fs.writeFileSync(path.join(uploadsDir, file), buf);
  return { file, size: buf.length };
}

loadAll();
console.log(`[start] 数据目录：${dataDir}`);
if (!isInitialized()) {
  console.log('[start] 还没初始化，打开页面按引导设置密码即可');
}

/* ---------------- 鉴权 ---------------- */

function signToken(username) {
  const payload = Buffer.from(
    JSON.stringify({ u: username, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expect = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!p || !p.u || p.exp < Date.now() / 1000) return null;
    if (!users[p.u]) return null;
    return p;
  } catch (e) {
    return null;
  }
}

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

function checkPassword(user, password) {
  const got = Buffer.from(hashPassword(password, user.salt), 'hex');
  const want = Buffer.from(user.hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---------------- 工具 ---------------- */

const loginHits = new Map();
function tooManyTries(ip) {
  const now = Date.now();
  const rec = loginHits.get(ip) || { count: 0, ts: now };
  if (now - rec.ts > 60_000) { rec.count = 0; rec.ts = now; }
  rec.count += 1;
  loginHits.set(ip, rec);
  return rec.count > 10;
}

function originOf(req) {
  const o = req.headers.origin || '';
  if (ALLOW_ORIGINS.includes('*')) return o || '*';
  if (ALLOW_ORIGINS.includes(o)) return o;
  return '';
}

function corsHeaders(req) {
  const allow = originOf(req);
  const headers = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allow) headers['Access-Control-Allow-Origin'] = allow;
  return headers;
}

function send(res, req, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...corsHeaders(req),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        reject(Object.assign(new Error('内容过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function newId() {
  return 'n_' + crypto.randomBytes(9).toString('hex');
}

function publicNote(n) {
  return {
    id: n.id,
    title: n.title,
    content: n.content,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function passProblem(pass) {
  if (typeof pass !== 'string' || !pass) return '请输入密码';
  if (pass.length > MAX_PASS) return '密码太长了';
  return '';
}

/* 数据目录已固定：只认 DATA_DIR（容器里是 /data），页面上不再提供切换入口 */

/* ---------------- 路由 ---------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }

  // 演示页（部署后可直接打开根路径试用，不需要 Sun-Panel）
  if (pathname === '/' || pathname === '/index.html') {
    const demo = path.join(APP_DIR, '..', '本地测试.html');
    if (!fs.existsSync(demo)) return send(res, req, 404, { error: '没有演示页，直接注入 /notepad.js 即可' });
    const html = fs.readFileSync(demo, 'utf8')
      .replace(/http:\/\/127\.0\.0\.1:8099/g, `http://${req.headers.host || '127.0.0.1:8099'}`);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(html);
    return;
  }

  // 注入脚本（可直接 <script src="http://你的服务器:8099/notepad.js">）
  if (pathname === '/notepad.js' || pathname === '/随手记.js') {
    fs.readFile(CLIENT_FILE, (err, buf) => {
      if (err) return send(res, req, 404, { error: '客户端脚本不存在' });
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...corsHeaders(req),
      });
      res.end(buf);
    });
    return;
  }

  if (pathname === '/api/health') {
    return send(res, req, 200, { ok: true, name: 'suishouji', version: VERSION, time: Date.now() });
  }

  // 本地依赖（vditor 编辑器等），不依赖外网 CDN
  if (pathname.startsWith('/vendor/')) {
    const vendorRoot = path.resolve(APP_DIR, '..', 'client', 'vendor');
    const file = path.resolve(vendorRoot, decodeURIComponent(pathname.slice('/vendor/'.length)));
    if (!file.startsWith(vendorRoot)) return send(res, req, 403, { error: '不允许访问' });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, req, 404, { error: '文件不存在' });
      const type = {
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
      }[path.extname(file).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800', ...corsHeaders(req) });
      fs.createReadStream(file).pipe(res);
    });
    return;
  }

  // 笔记里引用的图片：公开读（文件名随机，不好猜），方便 <img> 直接加载
  const upMatch = pathname.match(/^\/api\/uploads\/([\w.-]+)$/);
  if (upMatch && method === 'GET') {
    const name = upMatch[1];
    if (name.indexOf('..') >= 0) return send(res, req, 400, { error: '文件名不合法' });
    const file = path.join(uploadsDir, name);
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, req, 404, { error: '图片不存在' });
      const type = MIME_BY_EXT[path.extname(name).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': st.size,
        'Cache-Control': 'public, max-age=31536000, immutable',
        ...corsHeaders(req),
      });
      fs.createReadStream(file).pipe(res);
    });
    return;
  }

  /* ---- 首次部署引导（不需要登录） ---- */

  if (pathname === '/api/setup/status' && method === 'GET') {
    return send(res, req, 200, {
      initialized: isInitialized(),
      dataDir,
      appDir: APP_DIR,
      version: VERSION,
      users: Object.keys(users).length,
    });
  }

  if (pathname === '/api/setup' && method === 'POST') {
    if (isInitialized()) return send(res, req, 403, { error: '这个服务已经初始化过了，直接登录即可' });
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const problem = passProblem(body.password);
    if (problem) return send(res, req, 400, { error: problem });
    if (body.password !== body.confirm) return send(res, req, 400, { error: '两次输入的密码不一致' });

    const username = String(body.username || DEFAULT_USER).trim() || DEFAULT_USER;
    users[username] = newUser(body.password);
    writeJSON(usersFile, users);
    config.initialized = true;
    config.setupAt = Date.now();
    config.passwordUpdatedAt = Date.now();
    config.version = VERSION;
    delete config.legacy;
    saveConfig();
    console.log(`[setup] 已初始化：账号 ${username}，数据目录 ${dataDir}`);
    return send(res, req, 200, { ok: true, username, token: signToken(username), dataDir, expiresIn: TOKEN_TTL });
  }

  if (pathname === '/api/config') {
    return send(res, req, 200, {
      authRequired: true,
      initialized: isInitialized(),
      version: VERSION,
      users: Object.keys(users).length,
      maxNoteBytes: 512 * 1024,
    });
  }

  // 登录（默认只要密码；也兼容带 username 的多账号写法）
  if (pathname === '/api/login' && method === 'POST') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (tooManyTries(ip)) return send(res, req, 429, { error: '尝试过于频繁，请 1 分钟后再试' });
    if (!isInitialized()) return send(res, req, 409, { error: '还没初始化，先完成首次设置' });
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const password = String(body.password || '');
    let username = String(body.username || '').trim();
    if (!username) {
      const names = Object.keys(users);
      if (SINGLE_USER && users[SINGLE_USER]) username = SINGLE_USER;
      else if (names.length === 1) username = names[0];
      else return send(res, req, 400, { error: '这个服务配了多个账号，请同时提供用户名' });
    }
    const u = users[username];
    if (!u || !password) return send(res, req, 401, { error: '密码不对' });
    if (!checkPassword(u, password)) return send(res, req, 401, { error: '密码不对' });
    return send(res, req, 200, { token: signToken(username), username, expiresIn: TOKEN_TTL });
  }

  // 以下接口都需要登录
  const auth = verifyToken(bearer(req));
  if (pathname.startsWith('/api/')) {
    if (!auth) return send(res, req, 401, { error: '登录已过期，请重新登录' });
  }

  if (pathname === '/api/me' && method === 'GET') {
    return send(res, req, 200, { username: auth.u });
  }

  /* ---- 后台设置 ---- */

  if (pathname === '/api/settings' && method === 'GET') {
    const stats = dirStats(dataDir);
    const upStats = dirStats(uploadsDir);
    return send(res, req, 200, {
      version: VERSION,
      initialized: isInitialized(),
      dataDir,
      appDir: APP_DIR,
      instanceFile: INSTANCE_FILE,
      currentUser: auth.u,
      displayName: users[auth.u].displayName || '',
      users: Object.keys(users),
      notes: {
        total: db.notes.length,
        mine: db.notes.filter((n) => n.owner === auth.u).length,
      },
      storage: stats,
      uploads: { count: upStats.files.length, bytes: upStats.bytes },
      maxUploadMb: Math.round(UPLOAD_MAX / 1024 / 1024),
      setupAt: config.setupAt || null,
      passwordUpdatedAt: config.passwordUpdatedAt || null,
      legacy: config.legacy === true,
      node: process.version,
      platform: process.platform,
      uptime: Math.round((Date.now() - startedAt) / 1000),
      serverTime: Date.now(),
    });
  }

  // 图片上传（dataURL，5MB 以内）
  if (pathname === '/api/uploads' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    try {
      const saved = saveDataUrlImage(body.data);
      return send(res, req, 201, { file: saved.file, size: saved.size, path: '/api/uploads/' + saved.file });
    } catch (e) {
      return send(res, req, e.status || 400, { error: e.message });
    }
  }

  // 称呼
  if (pathname === '/api/settings/profile' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const name = String(body.displayName == null ? '' : body.displayName).trim().slice(0, 24);
    users[auth.u] = { ...users[auth.u], displayName: name };
    writeJSON(usersFile, users);
    return send(res, req, 200, { ok: true, displayName: name });
  }

  if (pathname === '/api/settings/password' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const me = users[auth.u];
    if (!me) return send(res, req, 401, { error: '账号不存在' });
    if (!checkPassword(me, String(body.oldPassword || ''))) return send(res, req, 400, { error: '当前密码不对' });
    const problem = passProblem(body.newPassword);
    if (problem) return send(res, req, 400, { error: problem });
    if (body.newPassword !== body.confirm) return send(res, req, 400, { error: '两次输入的新密码不一致' });
    if (body.newPassword === body.oldPassword) return send(res, req, 400, { error: '新密码跟旧的一样' });
    users[auth.u] = { ...me, ...newUser(body.newPassword), createdAt: me.createdAt };
    writeJSON(usersFile, users);
    config.passwordUpdatedAt = Date.now();
    delete config.legacy;
    saveConfig();
    return send(res, req, 200, { ok: true, passwordUpdatedAt: config.passwordUpdatedAt });
  }

  /* ---- 笔记 ---- */

  if (pathname === '/api/notes' && method === 'GET') {
    const notes = db.notes
      .filter((n) => n.owner === auth.u)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(publicNote);
    return send(res, req, 200, { notes });
  }

  if (pathname === '/api/notes' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const now = Date.now();
    const note = {
      id: newId(),
      owner: auth.u,
      title: String(body.title || '未命名笔记').slice(0, 200),
      content: String(body.content || ''),
      createdAt: now,
      updatedAt: now,
    };
    db.notes.push(note);
    persistNotes();
    return send(res, req, 201, { note: publicNote(note) });
  }

  const noteMatch = pathname.match(/^\/api\/notes\/([\w-]+)$/);
  if (noteMatch) {
    const id = noteMatch[1];
    const note = db.notes.find((n) => n.id === id && n.owner === auth.u);
    if (!note) return send(res, req, 404, { error: '笔记不存在' });

    if (method === 'GET') return send(res, req, 200, { note: publicNote(note) });

    if (method === 'PUT') {
      let body;
      try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
      if (typeof body.title === 'string') note.title = body.title.slice(0, 200);
      if (typeof body.content === 'string') note.content = body.content;
      note.updatedAt = Date.now();
      persistNotes();
      return send(res, req, 200, { note: publicNote(note) });
    }

    if (method === 'DELETE') {
      db.notes = db.notes.filter((n) => !(n.id === id && n.owner === auth.u));
      persistNotes();
      return send(res, req, 200, { ok: true, id });
    }
  }

  return send(res, req, 404, { error: '接口不存在' });
});

server.listen(PORT, HOST, () => {
  console.log(`拾光随手记服务已启动: http://${HOST}:${PORT}`);
  console.log(`数据目录: ${dataDir}`);
  console.log(`注入脚本: http://<你的服务器>:${PORT}/notepad.js`);
  if (!isInitialized()) console.log('首次部署：打开页面完成初始化（只需设置访问密码）');
});
