'use strict';
/**
 * 账号管理小工具
 *   node adduser.js <用户名> <密码>     新增或重置密码
 *   node adduser.js list                查看现有账号
 *   node adduser.js del <用户名>        删除账号
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 数据目录优先看 instance.json（后台设置里改过就照那里），其次环境变量，最后默认 ./data
function resolveDataDir() {
  try {
    const inst = JSON.parse(fs.readFileSync(path.join(__dirname, 'instance.json'), 'utf8'));
    if (inst && typeof inst.dataDir === 'string' && inst.dataDir.trim()) {
      return path.resolve(__dirname, inst.dataDir.trim());
    }
  } catch (e) { /* 没有指针文件 */ }
  return path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
}

const DATA_DIR = resolveDataDir();
const USERS_FILE = path.join(DATA_DIR, 'users.json');
console.log('数据目录：' + DATA_DIR);

fs.mkdirSync(DATA_DIR, { recursive: true });

let users = {};
try { users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch (e) { users = {}; }

const [cmd, arg1, arg2] = process.argv.slice(2);

if (!cmd || cmd === 'list') {
  const names = Object.keys(users);
  console.log(names.length ? '现有账号：\n' + names.map((n) => '  - ' + n).join('\n') : '还没有账号，先执行：node adduser.js admin 你的密码');
  process.exit(0);
}

if (cmd === 'del') {
  if (!arg1 || !users[arg1]) {
    console.error('账号不存在：' + (arg1 || '(空)'));
    process.exit(1);
  }
  delete users[arg1];
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
  console.log('已删除账号：' + arg1);
  process.exit(0);
}

if (!arg2) {
  console.error('用法：node adduser.js <用户名> <密码>');
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
users[cmd] = {
  salt,
  hash: crypto.scryptSync(String(arg2), salt, 64).toString('hex'),
  createdAt: (users[cmd] && users[cmd].createdAt) || Date.now()
};
fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
console.log(`账号已${arg2 ? '写入' : '创建'}：${cmd}（重启服务端后生效，笔记按用户名隔离）`);
