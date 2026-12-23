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
 *   <数据目录>/notes/            一条笔记一个 <id>.json（真正的数据源，可单独备份）
 *   <数据目录>/notes.json        全部笔记的单文件快照（兼容老版本，每次保存同步更新）
 *   <数据目录>/notes.json.bak    上一版快照
 *   <数据目录>/notes-trash/      删掉的笔记文件挪到这里，想找回就挪回 notes/
 *   <数据目录>/users.json    账号（scrypt 加盐）
 *   <数据目录>/config.json   初始化标记、设置时间等
 *   <数据目录>/secret.key    token 签名密钥（首次启动自动生成；删掉等于全体下线）
 *
 * 环境变量：
 *   PORT            监听端口，默认 8099
 *   HOST            监听地址，默认 0.0.0.0
 *   DATA_DIR        数据目录，默认 ./data（Docker 里是 /data）
 *   数据目录固定为 DATA_DIR，没有运行时切换入口
 *   DEFAULT_USER    首次初始化时创建的账号名，默认 admin
 *   SINGLE_USER     只填密码登录时比对哪个账号，默认自动（唯一账号）
 *   ALLOW_ORIGINS   允许的前端来源，逗号分隔，默认 *
 *   TOKEN_TTL       token 有效期（秒），默认 7 天
 *   TOKEN_SECRET    可选：固定 token 签名密钥（不设就首次启动自动生成 secret.key）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = '1.2.2';
const PORT = Number(process.env.PORT || 8099);
const HOST = process.env.HOST || '0.0.0.0';
const APP_DIR = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(APP_DIR, 'data'));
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

/* ---------------- 存储位置（固定，不提供运行时切换） ---------------- */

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

let dataDir = DATA_DIR;
let notesFile, notesDir, notesTrashDir, usersFile, secretFile, configFile, uploadsDir, foldersFile, accountsDir;
let logsDir = '';

function setPaths(dir) {
  dataDir = dir;
  notesFile = path.join(dir, 'notes.json');
  notesDir = path.join(dir, 'notes');            // 一条笔记一个 json 文件
  notesTrashDir = path.join(dir, 'notes-trash'); // 删除的笔记文件挪到这里，可手动改写恢复
  usersFile = path.join(dir, 'users.json');
  secretFile = path.join(dir, 'secret.key');
  configFile = path.join(dir, 'config.json');
  foldersFile = path.join(dir, 'folders.json');           // 老版本的文件夹快照（迁移后只读）
  accountsDir = path.join(dir, 'users');                  // 按账号存放：users/<用户名>.json
  uploadsDir = path.join(dir, 'uploads');
  logsDir = path.join(dir, 'logs');                       // 运行日志：logs/app-YYYYMMDD.log
}

/* ---------------- 运行日志（写进 DATA_DIR/logs，按天一个文件） ---------------- */

const LOG_KEEP_DAYS = Number(process.env.LOG_KEEP_DAYS || 14);

function two(n) { return String(n).padStart(2, '0'); }

/* 落盘失败绝不影响请求：整个函数吞异常，日志只是旁路 */
function logLine(level, msg) {
  const now = new Date();
  const line = '[' + now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate())
    + ' ' + two(now.getHours()) + ':' + two(now.getMinutes()) + ':' + two(now.getSeconds())
    + '] [' + level + '] ' + msg + '\n';
  try {
    if (!logsDir) return;
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFileSync(path.join(logsDir, 'app-' + now.getFullYear() + two(now.getMonth() + 1) + two(now.getDate()) + '.log'), line);
  } catch (e) { /* 磁盘满、只读挂载之类，忽略 */ }
}

/* 启动时清掉过期日志，免得长期跑把盘写满 */
function pruneLogs() {
  try {
    const limit = Date.now() - Math.max(1, LOG_KEEP_DAYS) * 86400000;
    for (const n of fs.readdirSync(logsDir)) {
      if (!/^app-\d{8}\.log$/.test(n)) continue;
      const f = path.join(logsDir, n);
      try { if (fs.statSync(f).mtimeMs < limit) fs.unlinkSync(f); } catch (e) {}
    }
  } catch (e) {}
}

/* 账号名 → 文件名（只留安全字符，避免路径穿越） */
function accountFile(username) {
  const safe = String(username).replace(/[^A-Za-z0-9_.-]/g, '_') || 'default';
  return path.join(accountsDir, safe + '.json');
}

/* 读所有账号文件；一个都没有就返回 null（说明还是老结构，下面走迁移） */
function readAccounts() {
  let names = [];
  try { names = fs.readdirSync(accountsDir).filter((n) => /\.json$/i.test(n)); } catch (e) { return null; }
  if (!names.length) return null;
  const notes = [];
  const folders = [];
  for (const n of names) {
    const file = path.join(accountsDir, n);
    let one = readJSON(file, null);
    if (!one || !Array.isArray(one.notes)) {
      const bak = readJSON(file + '.bak', null);
      if (bak && Array.isArray(bak.notes)) {
        one = bak;
        console.warn('[随手记] ' + n + ' 读不出来，已用 ' + n + '.bak 恢复');
      }
    }
    if (!one || !Array.isArray(one.notes)) { console.warn('[随手记] 跳过读不出来的账号文件：' + n); continue; }
    const owner = String(one.username || n.replace(/\.json$/i, ''));
    one.notes.forEach((x) => { if (x && x.id) { x.owner = x.owner || owner; notes.push(x); } });
    (Array.isArray(one.folders) ? one.folders : []).forEach((f) => { if (f && f.id) { f.owner = f.owner || owner; folders.push(f); } });
  }
  return { notes, folders };
}

/* 把内存里的数据按 owner 拆成 users/<用户名>.json（写前留一份 .bak） */
function persistAccounts() {
  db.folders = db.folders || [];
  try { fs.mkdirSync(accountsDir, { recursive: true }); } catch (e) {
    console.warn('[随手记] 建不了 ' + accountsDir + '（' + e.code + '）'); return;
  }
  const names = Object.keys(users);
  const fallback = names[0] || DEFAULT_USER;
  const bucket = {};
  const slot = (name) => {
    const key = String(name || fallback);
    if (!bucket[key]) bucket[key] = { notes: [], folders: [] };
    return bucket[key];
  };
  db.notes.forEach((n) => {
    const owner = users[n.owner] ? n.owner : (n.owner || fallback);
    n.owner = owner;
    slot(owner).notes.push(n);
  });
  db.folders.forEach((f) => {
    const owner = users[f.owner] ? f.owner : (f.owner || fallback);
    f.owner = owner;
    slot(owner).folders.push(f);
  });
  Object.keys(bucket).forEach((name) => {
    const file = accountFile(name);
    try {
      if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
    } catch (e) {}
    try {
      writeJSON(file, { username: name, notes: bucket[name].notes, folders: bucket[name].folders, updatedAt: Date.now() });
    } catch (e) {
      console.warn('[随手记] 写账号文件失败 ' + file + '：' + e.message);
    }
  });
}

/* 笔记 id → 单条笔记文件名（只留安全字符，避免路径穿越） */
function noteFilePath(id) {
  return path.join(notesDir, String(id).replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
}

/* 读 notes/ 目录里所有单条笔记文件 */
function readNotesFromDir() {
  let names = [];
  try {
    names = fs.readdirSync(notesDir).filter((n) => /\.json$/i.test(n));
  } catch (e) {
    return [];
  }
  const out = [];
  for (const n of names) {
    const one = readJSON(path.join(notesDir, n), null);
    if (one && typeof one === 'object' && !Array.isArray(one) && one.id) out.push(one);
    else console.warn('[随手记] 跳过读不出来的笔记文件：' + n);
  }
  return out;
}

let users = {};
let db = { notes: [], folders: [] };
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
  // 1) 想固定密钥（多实例共用登录态、容器无卷）就设 TOKEN_SECRET
  const fromEnv = String(process.env.TOKEN_SECRET || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  // 2) 否则读数据目录里的 secret.key
  try {
    const s = fs.readFileSync(secretFile, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch (e) { /* 还没有，下面生成 */ }
  // 3) 首次启动自动生成，写进数据目录；数据目录只读时退回内存密钥
  const s = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, s + '\n', { mode: 0o600 });
  } catch (e) {
    console.warn('[随手记] 写不了 ' + secretFile + '（' + e.code + '），本次用内存密钥：重启后需要重新登录');
  }
  return s;
}

/* 分享链接用哪个域名：优先 PUBLIC_BASE 环境变量 / config.publicBase，
   没配就按请求头自动识别（支持反代的 X-Forwarded-*） */
function publicBase(req) {
  const fixed = String((config && config.publicBase) || process.env.PUBLIC_BASE || '').trim();
  if (fixed) return fixed.replace(/\/+$/, '');
  const h = req.headers || {};
  const proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  return proto + '://' + host;
}

function loadAll() {
  setPaths(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });

  const u = readJSON(usersFile, null);
  users = u && typeof u === 'object' && !Array.isArray(u) ? u : {};

  // 0) 首选：按账号分开的 users/<用户名>.json
  const acc = readAccounts();
  if (acc) {
    db = { notes: acc.notes, folders: acc.folders };
    console.log('[随手记] 已按账号载入：' + Object.keys(users).map((n) => n + '.json').join('、'));
  }

  // 1) 老结构兜底：一条笔记一个 json 文件（notes/ 目录）
  const fromDir = acc ? [] : readNotesFromDir();
  if (acc) {
    /* 已经有账号文件，跳过老结构 */
  } else if (fromDir.length) {
    db = { notes: fromDir, folders: [] };
  } else {
    // 2) 退回单文件 notes.json，读坏了再用 .bak
    let raw = readJSON(notesFile, null);
    if (!(raw && Array.isArray(raw.notes))) {
      const bak = readJSON(notesFile + '.bak', null);
      if (bak && Array.isArray(bak.notes) && bak.notes.length) {
        raw = bak;
        console.log('[随手记] notes.json 读不出来，已从 notes.json.bak 恢复');
      }
    }
    db = raw && Array.isArray(raw.notes) ? raw : { notes: [] };
    // 3) 老数据：单文件里有笔记但还没有分文件，自动拆成一条一个 json
    if (db.notes.length) {
      try {
        persistNotes();
        console.log('[随手记] 已把 ' + db.notes.length + ' 条笔记迁移为按账号存储（' + accountsDir + '/<账号>.json）');
      } catch (e) { console.warn('[随手记] 迁移单条 json 失败：' + e.message); }
    }
  }

  // 文件夹分类：账号文件里带了就不再看 folders.json；老版本塞在 notes.json 里的也认
  const fd = acc ? null : readJSON(foldersFile, null);
  const fromFile = fd && Array.isArray(fd.folders) ? fd.folders : null;
  const fromDb = Array.isArray(db.folders) ? db.folders : [];
  db.folders = (fromFile || fromDb).filter((f) => f && f.id && f.name);
  if (!fromFile && db.folders.length && !acc) {
    try { writeJSON(foldersFile, { folders: db.folders }); } catch (e) {}
  }

  const c = readJSON(configFile, null);
  config = c && typeof c === 'object' && !Array.isArray(c) ? c : {};

  secret = loadSecret();

  // 单用户部署：历史上 owner 丢了、或者换了账号名的笔记，统一归到唯一账号，
  // 否则「数据明明还在，列表却是空的」
  adoptOrphanNotes();
  collapseToSingleUser();

  console.log('[随手记] 数据目录 ' + dataDir + ' · 载入 ' + db.notes.length + ' 条笔记 · 账号 '
    + (Object.keys(users).join(',') || '(还没初始化)'));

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

/* 笔记归属判断：老数据可能没写 owner，单账号部署时也不会因为换过账号名就"整库消失" */
function visibleTo(n, u) {
  if (!n) return false;
  if (!n.owner) return true;
  if (n.owner === u) return true;
  return Object.keys(users).length <= 1;
}

/* 启动时把"没归属 / 归属到不存在账号"的笔记认领给唯一账号 */
function adoptOrphanNotes() {
  const names = Object.keys(users);
  if (names.length !== 1) return;
  const me = names[0];
  let changed = 0;
  db.notes.forEach((n) => {
    if (!n || !n.id) return;
    if (!n.owner || (n.owner !== me && !users[n.owner])) { n.owner = me; changed++; }
  });
  if (changed) {
    try {
      persistNotes();
      console.log('[随手记] 已把 ' + changed + ' 条失去归属的笔记归到账号 ' + me);
    } catch (e) { console.warn('[随手记] 认领旧笔记失败：' + e.message); }
  }
}

function persistNotes() {
  // 数据源：每个账号一个 users/<用户名>.json（各自独立，互不影响）
  persistAccounts();
  return;
}

/* 老结构的写法（一条笔记一个文件），只留作迁移/排错参考，不再调用 */
function persistNotesLegacy() {
  try {
    fs.mkdirSync(notesDir, { recursive: true });
  } catch (e) {
    console.warn('[随手记] 建不了 ' + notesDir + '（' + e.code + '），本次只写 notes.json');
    return;
  }
  const keep = new Set();
  for (const n of db.notes) {
    const f = noteFilePath(n.id);
    try {
      writeJSON(f, n);
      keep.add(path.basename(f));
    } catch (e) {
      console.warn('[随手记] 写笔记文件失败 ' + f + '：' + e.message);
    }
  }

  // 3) 被删除的笔记文件不硬删，挪进 notes-trash，想找回就挪回来
  let names = [];
  try { names = fs.readdirSync(notesDir).filter((n) => /\.json$/i.test(n)); } catch (e) { return; }
  for (const n of names) {
    if (keep.has(n)) continue;
    try {
      fs.mkdirSync(notesTrashDir, { recursive: true });
      const target = path.join(notesTrashDir, n.replace(/\.json$/i, '') + '.' + Date.now() + '.json');
      fs.renameSync(path.join(notesDir, n), target);
    } catch (e) {
      console.warn('[随手记] 挪走旧笔记文件失败 ' + n + '：' + e.message);
    }
  }
}

// 管理员：显式 role=admin；老实例里最早的账号自动视为管理员
/* 单用户模式下的账号名：老实例里有多个账号时取第一个，其余笔记在启动时并过来 */
/* 升级整理：把当前版本不再使用的老结构文件挪进 legacy/<日期>/，不硬删，随时能挪回来 */
const LEGACY_ENTRIES = [
  { name: 'notes.json', desc: '第二代：全部笔记塞一个文件' },
  { name: 'notes.json.bak', desc: '第二代快照备份' },
  { name: 'folders.json', desc: '老文件夹快照' },
  { name: 'notes', desc: '第一代：一条笔记一个 json' },
  { name: 'notes-trash', desc: '第一代回收站' }
];

function archiveLegacyFiles() {
  if (process.env.KEEP_LEGACY_FILES === '1') return;   // 想原样留着看，就设这个环境变量
  const acc = readAccounts();
  if (!acc) return;                                   // 还没有账号文件，老结构就是唯一数据源，别动

  // 账号文件是空的、老文件却有内容时不动，避免把唯一副本藏起来
  let legacyCount = 0;
  try {
    const raw = readJSON(notesFile, null);
    legacyCount = raw && Array.isArray(raw.notes) ? raw.notes.length : 0;
  } catch (e) { void e; }
  if (legacyCount && !acc.notes.length) {
    logLine('WARN', 'notes.json 里还有 ' + legacyCount + ' 条笔记，但账号文件是空的，先不归档，请人工核对');
    console.warn('[随手记] notes.json 里还有 ' + legacyCount + ' 条笔记但账号文件是空的，先不归档，请人工核对');
    return;
  }

  const here = LEGACY_ENTRIES.filter((e) => fs.existsSync(path.join(dataDir, e.name)));
  if (!here.length) return;

  const stamp = new Date().toISOString().slice(0, 10);
  const dest = path.join(dataDir, 'legacy', stamp);
  try { fs.mkdirSync(dest, { recursive: true }); } catch (e) {
    logLine('WARN', '建不了 legacy 目录：' + e.message);
    return;
  }

  const moved = [];
  here.forEach((e) => {
    const from = path.join(dataDir, e.name);
    let to = path.join(dest, e.name);
    if (fs.existsSync(to)) to = path.join(dest, e.name.replace(/\./g, '_') + '-' + Date.now());
    try {
      fs.renameSync(from, to);
      moved.push(e.name);
    } catch (err) {
      logLine('WARN', '归档 ' + e.name + ' 失败：' + err.message);
    }
  });
  if (moved.length) {
    logLine('INFO', '升级整理：' + moved.join('、') + ' 已归档到 legacy/' + stamp + '/，需要的话直接挪回数据目录');
    console.log('[随手记] 老结构文件已归档到 legacy/' + stamp + '：' + moved.join('、') + '（设 KEEP_LEGACY_FILES=1 可保留原位）');
  }
}

function primaryUser() {
  if (SINGLE_USER && users[SINGLE_USER]) return SINGLE_USER;
  const names = Object.keys(users);
  return names[0] || '';
}

/* 多账号 → 单用户：把别人名下的笔记/文件夹都并到主账号，账号文件留在磁盘上不删 */
function collapseToSingleUser() {
  const keep = primaryUser();
  if (!keep) return;
  const names = Object.keys(users);
  if (names.length <= 1) return;
  let moved = 0;
  db.notes.forEach((n) => { if (n.owner !== keep) { n.owner = keep; moved++; } });
  db.folders.forEach((f) => { if (f.owner !== keep) f.owner = keep; });
  if (moved) {
    persistNotes();
    console.log('[随手记] 已切换为单用户：把 ' + moved + ' 条笔记并到账号 ' + keep
      + '（其余账号文件保留在 ' + accountsDir + '，没有删除）');
  }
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

// 面板背景存两种值：本机上传的只存文件名，外链存完整 http(s) 地址；对外统一给可访问地址
function bgUrlOf(v) {
  v = String(v || '');
  if (!v) return '';
  return /^https?:\/\//i.test(v) ? v : '/api/uploads/' + v;
}

loadAll();
archiveLegacyFiles();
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
  if (status >= 500) logLine('ERROR', (req && req.method || 'GET') + ' ' + (req && req.url || '/') + ' -> ' + status + (data && data.error ? ' ' + data.error : ''));
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...corsHeaders(req),
  });
  res.end(body);
}

// 发一个静态文件（不走 JSON 包装）
function serveFile(res, req, file, type, notFoundMsg) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, req, 404, { error: notFoundMsg || '文件不存在' });
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// 未知页面：返回统一的 404 页面（接口请求仍走 JSON 404）
function serve404Page(res, req) {
  const file = path.join(APP_DIR, '..', 'client', '404.html');
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(req),
    });
    res.end(buf);
  });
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
    shareId: n.shareId || '',
    folderId: n.folderId || '',
  };
}

function passProblem(pass) {
  if (typeof pass !== 'string' || !pass) return '请输入密码';
  if (pass.length > MAX_PASS) return '密码太长了';
  return '';
}

/* 数据目录已固定：只认 DATA_DIR（容器里是 /data），页面上不再提供切换入口 */

/* ---------------- 路由 ---------------- */

/* 兜住整个请求：未捕获异常落盘 + 回 500，不让进程带着半截响应活下去 */
const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    logLine('ERROR', (req.method || 'GET') + ' ' + (req.url || '/') + ' 未捕获异常: ' + ((err && err.stack) || err));
    try {
      if (!res.headersSent) send(res, req, (err && err.status) || 500, { error: '服务器内部错误' });
      else res.end();
    } catch (e) {}
  });
});

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }

  // 根路径就是这个程序本身（独立部署时直接能用）
  if (pathname === '/' || pathname === '/index.html') {
    return serveFile(res, req, path.join(APP_DIR, '..', 'client', 'index.html'),
      'text/html; charset=utf-8', '程序页面不存在，直接注入 /notepad.js 也可以');
  }

  // 404 提示页（直接访问 /404.html 时正常打开，状态 200）
  if (pathname === '/404.html' || pathname === '/404') {
    return serveFile(res, req, path.join(APP_DIR, '..', 'client', '404.html'),
      'text/html; charset=utf-8', '404 页面不存在');
  }

  // 手机 app 入口：先填服务器地址 + 密码，再载入完整的随手记
  if (pathname === '/m' || pathname === '/m/' || pathname === '/app' || pathname === '/app/') {
    return serveFile(res, req, path.join(APP_DIR, '..', 'client', 'app.html'),
      'text/html; charset=utf-8', '手机入口页不存在，直接打开 / 也能用');
  }

  // 主屏图标用的 manifest（名字跟后台称呼走）
  if (pathname === '/manifest.webmanifest') {
    const name = (config && config.displayName) ? config.displayName + ' · 拾光随手记' : '拾光随手记';
    const body = JSON.stringify({
      name, short_name: '随手记', start_url: '/m', scope: '/',
      display: 'standalone', background_color: '#0b1020', theme_color: '#0b1020',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }
      ]
    });
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(body);
    return;
  }

  // 联调页：模拟 Sun-Panel 的背景，验证注入脚本（带悬浮按钮的形态）
  if (pathname === '/demo' || pathname === '/demo/') {
    const demo = path.join(APP_DIR, '..', 'client', 'demo.html');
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

  // 站点图标 PNG（主屏图标 / 苹果 touch 图标）
  if (pathname === '/icon-192.png' || pathname === '/icon-512.png' || pathname === '/apple-touch-icon.png') {
    const pngFile = path.join(APP_DIR, '..', 'client', pathname.slice(1));
    fs.readFile(pngFile, (err, buf) => {
      if (err) return send(res, req, 404, { error: '图标不存在' });
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400',
        ...corsHeaders(req),
      });
      res.end(buf);
    });
    return;
  }

  // 站点图标（浏览器还会顺手请求 /favicon.ico，一起给它，避免 404）
  if (pathname === '/icon.svg' || pathname === '/favicon.ico' || pathname === '/favicon.svg') {
    const iconFile = path.join(APP_DIR, '..', 'client', 'icon.svg');
    fs.readFile(iconFile, (err, buf) => {
      if (err) return send(res, req, 404, { error: '图标不存在' });
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
        ...corsHeaders(req),
      });
      res.end(buf);
    });
    return;
  }

  if (pathname === '/api/health') {
    const mem = process.memoryUsage();
    return send(res, req, 200, {
      ok: true, name: 'suishouji', version: VERSION, time: Date.now(),
      mem: { rssMB: +(mem.rss / 1048576).toFixed(1), heapMB: +(mem.heapUsed / 1048576).toFixed(1) },
      notes: (db.notes || []).length
    });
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
      userNames: Object.keys(users),
      multiUser: false,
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
    users[username] = { ...newUser(body.password), role: 'admin' };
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
    const username = primaryUser();          // 单用户：账号名由服务端自己定，前端不用填
    const u = users[username];
    if (!u || !password) return send(res, req, 401, { error: '密码不对' });
    if (!checkPassword(u, password)) return send(res, req, 401, { error: '密码不对' });
    return send(res, req, 200, { token: signToken(username), username, expiresIn: TOKEN_TTL });
  }

  // 分享页（公开只读）：/s/<shareId>
  const sharePage = pathname.match(/^\/s\/([\w-]+)$/);
  if (sharePage && method === 'GET') {
    const file = path.join(APP_DIR, '..', 'client', 'share.html');
    if (!fs.existsSync(file)) return send(res, req, 404, { error: '分享页文件不存在' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(fs.readFileSync(file));
    return;
  }

  // 公开分享读取（不需要登录）：只给标题 + 正文
  const pubShareEarly = pathname.match(/^\/api\/share\/([\w-]+)$/);
  if (pubShareEarly && method === 'GET') {
    const note = db.notes.find((n) => n.shareId && n.shareId === pubShareEarly[1]);
    if (!note) return send(res, req, 404, { error: '这个分享链接已失效' });
    const owner = users[primaryUser()] || {};
    return send(res, req, 200, {
      title: note.title || '未命名笔记',
      content: note.content || '',
      updatedAt: note.updatedAt,
      author: String(owner.displayName || '').trim(),
    });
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
      currentUser: auth.u,
      displayName: users[auth.u].displayName || '',
      avatar: users[auth.u].avatar ? '/api/uploads/' + users[auth.u].avatar : '',
      bg: bgUrlOf(users[auth.u].bg),
      users: Object.keys(users),
      role: 'admin',
      isAdmin: true,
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

  // 称呼 + 头像
  if (pathname === '/api/settings/profile' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const me = users[auth.u] || {};
    const name = String(body.displayName == null ? '' : body.displayName).trim().slice(0, 24);
    const oldAvatar = String(me.avatar || '');
    let avatar = oldAvatar;
    if (typeof body.avatar === 'string') {
      if (!body.avatar) {
        avatar = '';
      } else {
        try {
          const saved = saveDataUrlImage(body.avatar);
          avatar = saved.file;
        } catch (e) {
          return send(res, req, e.status || 400, { error: e.message });
        }
      }
      // 换了或清了头像，把旧文件删掉，避免 uploads 里堆废弃文件
      if (oldAvatar && oldAvatar !== avatar) {
        try { fs.unlinkSync(path.join(uploadsDir, oldAvatar)); } catch (err) { void err; }
      }
    }
    users[auth.u] = { ...me, displayName: name, avatar };
    writeJSON(usersFile, users);
    return send(res, req, 200, {
      ok: true, displayName: name,
      avatar: avatar ? '/api/uploads/' + avatar : '',
    });
  }

  // 面板背景：可上传图片（dataURL），也可存一个 http(s) 图片地址（含返回图片的接口地址）
  if (pathname === '/api/settings/background' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const me = users[auth.u] || {};
    const old = String(me.bg || '');
    let bg = old;
    if (typeof body.bg === 'string') {
      const raw = body.bg.trim();
      if (!raw) {
        bg = '';
      } else if (/^data:image\//i.test(raw)) {
        try {
          bg = saveDataUrlImage(raw).file;
        } catch (e) {
          return send(res, req, e.status || 400, { error: e.message });
        }
      } else if (/^https?:\/\/[^\s"'<>]+$/i.test(raw)) {
        if (raw.length > 2000) return send(res, req, 400, { error: '地址太长了' });
        bg = raw;
      } else {
        return send(res, req, 400, { error: '填 http(s) 开头的图片地址，或者直接上传一张图' });
      }
    }
    // 换掉或清空时，删掉之前上传到本机的那张；外链不用管
    if (old && old !== bg && !/^https?:\/\//i.test(old)) {
      try { fs.unlinkSync(path.join(uploadsDir, old)); } catch (err) { void err; }
    }
    users[auth.u] = { ...me, bg };
    writeJSON(usersFile, users);
    return send(res, req, 200, { ok: true, bg: bgUrlOf(bg) });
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
    let dirty = 0;
    const wantAll = false;                       // 单用户：列表就是自己的全部笔记
    void wantAll;
    const notes = db.notes
      .filter((n) => {
        if (wantAll) return true;                    // 管理员看全部，用来分配
        if (!visibleTo(n, auth.u)) return false;
        // 顺手认领没归属的老笔记，避免"看得见文件、看不见列表"
        if (n.owner !== auth.u) { n.owner = auth.u; dirty++; }
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((n) => Object.assign(publicNote(n), wantAll ? { owner: n.owner || '' } : {}));
    if (dirty) persistNotes();
    if (!notes.length && db.notes.length) {
      const owners = {};
      db.notes.forEach((n) => { owners[n.owner || '(空)'] = (owners[n.owner || '(空)'] || 0) + 1; });
      console.warn('[随手记] 库里有 ' + db.notes.length + ' 条笔记，但没有一条属于当前账号 ' + auth.u
        + '；归属分布：' + JSON.stringify(owners));
    }
    return send(res, req, 200, { notes });
  }

  /* ---- 文件夹分类 ---- */

  if (pathname === '/api/folders' && method === 'GET') {
    const folders = (db.folders || [])
      .filter((f) => visibleTo(f, auth.u))
      .sort((a, b) => (a.order || 0) - (b.order || 0) || (a.createdAt || 0) - (b.createdAt || 0))
      .map((f) => ({ id: f.id, name: f.name, order: f.order || 0, parentId: f.parentId || '' }));
    return send(res, req, 200, { folders });
  }

  if (pathname === '/api/folders' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) return send(res, req, 400, { error: '文件夹名不能为空' });
    const parentId = String(body.parentId || '');
    if (parentId && !(db.folders || []).some((f) => f.id === parentId && visibleTo(f, auth.u))) {
      return send(res, req, 404, { error: '上级文件夹不存在' });
    }
    if ((db.folders || []).some((f) => visibleTo(f, auth.u) && f.name === name && (f.parentId || '') === parentId)) {
      return send(res, req, 409, { error: '这一层已经有同名文件夹了' });
    }
    const folder = { id: 'f_' + crypto.randomBytes(9).toString('hex'), name, owner: auth.u, order: Date.now(), createdAt: Date.now() };
    if (parentId) folder.parentId = parentId;
    db.folders.push(folder);
    persistNotes();
    return send(res, req, 201, { folder: { id: folder.id, name: folder.name, order: folder.order, parentId: folder.parentId || '' } });
  }

  const folderMatch = pathname.match(/^\/api\/folders\/([\w-]+)$/);
  if (folderMatch) {
    const fid = folderMatch[1];
    const folder = (db.folders || []).find((f) => f.id === fid && visibleTo(f, auth.u));
    if (!folder) return send(res, req, 404, { error: '文件夹不存在' });

    if (method === 'PUT') {
      let body;
      try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
      if (typeof body.name === 'string') {
        const name = body.name.trim().slice(0, 60);
        if (!name) return send(res, req, 400, { error: '文件夹名不能为空' });
        if ((db.folders || []).some((f) => f !== folder && visibleTo(f, auth.u) && f.name === name && (f.parentId || '') === (folder.parentId || ''))) {
          return send(res, req, 409, { error: '这一层已经有同名文件夹了' });
        }
        folder.name = name;
      }
      if (typeof body.parentId === 'string') {
        const pid = body.parentId;
        const oldPid = folder.parentId || '';
        if (pid) {
          if (pid === folder.id) return send(res, req, 400, { error: '不能挂到自己下面' });
          const target = (db.folders || []).find((f) => f.id === pid && visibleTo(f, auth.u));
          if (!target) return send(res, req, 404, { error: '上级文件夹不存在' });
          // 防环：往上顺着父级走一圈，遇到自己就拒
          let walk = target, guard = 0;
          while (walk && guard++ < 50) {
            if (walk.id === folder.id) return send(res, req, 400, { error: '不能挂到自己的子文件夹里' });
            walk = walk.parentId ? (db.folders || []).find((f) => f.id === walk.parentId) : null;
          }
          // 目标层不能重名
          if ((db.folders || []).some((f) => f !== folder && visibleTo(f, auth.u) && f.name === folder.name && (f.parentId || '') === pid)) {
            return send(res, req, 409, { error: '目标文件夹里已经有同名文件夹了' });
          }
          // 防层级过深：新父级的层数 + 自己这棵子树的高度，不能超过 4 层
          const depthOf = (id) => {
            let d = 0, cur = (db.folders || []).find((f) => f.id === id), g = 0;
            while (cur && cur.parentId && g++ < 40) { d++; cur = (db.folders || []).find((f) => f.id === cur.parentId); }
            return d;
          };
          const heightOf = (id) => {
            let h = 0;
            (db.folders || []).forEach((f) => { if (f.parentId === id) h = Math.max(h, 1 + heightOf(f.id)); });
            return h;
          };
          if (depthOf(pid) + 1 + heightOf(folder.id) > 3) {
            return send(res, req, 400, { error: '最多 4 层目录，别套太深了' });
          }
          folder.parentId = pid;
        } else {
          if ((db.folders || []).some((f) => f !== folder && visibleTo(f, auth.u) && f.name === folder.name && !f.parentId)) {
            return send(res, req, 409, { error: '顶层已经有同名文件夹了' });
          }
          delete folder.parentId;
        }
        // 真的换了层：默认排在这一层最后（除非请求里明确给了 order）
        if (typeof body.order !== 'number' && (folder.parentId || '') !== oldPid) {
          const sibs = (db.folders || []).filter((f) => f !== folder && visibleTo(f, auth.u) && (f.parentId || '') === (folder.parentId || ''));
          folder.order = sibs.reduce((m, f) => Math.max(m, f.order || 0), 0) + 1;
        }
      }
      if (typeof body.order === 'number') folder.order = body.order;
      persistNotes();
      return send(res, req, 200, { folder: { id: folder.id, name: folder.name, order: folder.order || 0, parentId: folder.parentId || '' } });
    }

    if (method === 'DELETE') {
      // 删文件夹不删笔记：里面的笔记退回「未分类」，子文件夹提到上一级，数据一条不少
      let moved = 0, promoted = 0;
      const up = folder.parentId || '';
      (db.notes || []).forEach((n) => { if (n.folderId === fid) { delete n.folderId; moved++; } });
      (db.folders || []).forEach((f) => {
        if (f !== folder && f.parentId === fid) {
          if (up) f.parentId = up; else delete f.parentId;
          promoted++;
        }
      });
      db.folders = (db.folders || []).filter((f) => f.id !== fid);
      persistNotes();
      return send(res, req, 200, { ok: true, id: fid, moved, promoted });
    }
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
    if (body.folderId && db.folders.some((f) => f.id === body.folderId && visibleTo(f, auth.u))) note.folderId = body.folderId;
    db.notes.push(note);
    persistNotes();
    return send(res, req, 201, { note: publicNote(note) });
  }

  const noteMatch = pathname.match(/^\/api\/notes\/([\w-]+)$/);
  if (noteMatch) {
    const id = noteMatch[1];
    const note = db.notes.find((n) => n.id === id && visibleTo(n, auth.u));
    if (!note) return send(res, req, 404, { error: '笔记不存在' });

    if (method === 'GET') return send(res, req, 200, { note: publicNote(note) });

    if (method === 'PUT') {
      let body;
      try { body = await readBody(req); } catch (e) { return send(res, req, e.status || 400, { error: e.message }); }
      if (typeof body.title === 'string') note.title = body.title.slice(0, 200);
      if (typeof body.content === 'string') note.content = body.content;
      if (typeof body.folderId === 'string') {
        if (!body.folderId) delete note.folderId;
        else if (db.folders.some((f) => f.id === body.folderId && visibleTo(f, auth.u))) note.folderId = body.folderId;
      }
      note.updatedAt = Date.now();
      persistNotes();
      return send(res, req, 200, { note: publicNote(note) });
    }

    if (method === 'DELETE') {
      db.notes = db.notes.filter((n) => !(n.id === id && visibleTo(n, auth.u)));
      persistNotes();
      return send(res, req, 200, { ok: true, id });
    }
  }

  /* ---- 单篇分享（公开只读链接） ---- */

  const shareMatch = pathname.match(/^\/api\/notes\/([\w-]+)\/share$/);
  if (shareMatch) {
    const id = shareMatch[1];
    const note = db.notes.find((n) => n.id === id && visibleTo(n, auth.u));
    if (!note) return send(res, req, 404, { error: '笔记不存在' });

    if (method === 'POST') {
      if (!note.shareId) note.shareId = 's' + crypto.randomBytes(9).toString('hex');
      note.updatedAt = note.updatedAt;
      persistNotes();
      return send(res, req, 200, { ok: true, shareId: note.shareId, url: publicBase(req) + '/s/' + note.shareId });
    }

    if (method === 'DELETE') {
      delete note.shareId;
      persistNotes();
      return send(res, req, 200, { ok: true, shareId: '' });
    }
  }

  // 公开读取：只给标题 + 正文，不给作者、不给其它笔记
  if (pathname.startsWith('/api/share/')) return send(res, req, 404, { error: '这个分享链接已失效' });

  // 未知接口仍返回 JSON；未知页面返回 404 页面
  if (pathname.startsWith('/api/')) return send(res, req, 404, { error: '接口不存在' });
  return serve404Page(res, req);
}

server.listen(PORT, HOST, () => {
  console.log(`拾光随手记服务已启动: http://${HOST}:${PORT}`);
  console.log(`数据目录: ${dataDir}`);
  console.log(`运行日志: ${logsDir}`);
  console.log(`注入脚本: http://<你的服务器>:${PORT}/notepad.js`);
  if (!isInitialized()) console.log('首次部署：打开页面完成初始化（只需设置访问密码）');
  logLine('INFO', '启动 v' + VERSION + ' · ' + HOST + ':' + PORT + ' · 数据目录 ' + dataDir
    + ' · 笔记 ' + db.notes.length + ' 条 · 账号 ' + Object.keys(users).length + ' 个');
  pruneLogs();
});

/* 进程级异常：先落盘再按默认行为退出，交给容器 restart 策略拉起 */
process.on('uncaughtException', (err) => {
  logLine('FATAL', 'uncaughtException: ' + ((err && err.stack) || err));
  console.error(err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  logLine('FATAL', 'unhandledRejection: ' + ((err && err.stack) || err));
  console.error(err);
  process.exit(1);
});
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    logLine('INFO', '收到 ' + sig + '，服务退出');
    process.exit(0);
  });
}
