# 拾光随手记 · Sun-Panel 挂件（复刻版）

复刻原「Sun-Panel-Helper 随手记」的完整功能，但把**笔记存在自己的服务器上**，前端是一段注入脚本，可以直接挂到 Sun-Panel 首页（或任何页面）。

- 悬浮按钮 → 玻璃面板，左边笔记列表（可一键收起，状态会记住）、右边编辑区
- **一排功能按钮**：标题、粗体、斜体、删除线、列表、编号、待办、引用、插图、链接、表格、代码、表情、提示/警告框、注释、分割线、清除样式 —— 点按钮就帮你写 Markdown，不用记语法
- 图片能直接**粘贴、拖进来或点「插图」上传**，存到你自己服务器的 `uploads/` 目录；也能在「插图」里直接粘一个图片网址
- 「链接」会弹一个小表单填**显示文字 + 地址**，不用自己拼 `[]()`
- 预览（markdown-it + highlight.js，代码块带语言标签和复制按钮，待办清单显示勾选框）
- **登录后存服务器；不登录只存这台电脑的浏览器**，登录时自动把本地草稿传上去
- 新建 / 搜索 / 编辑 / 删除 / 自动保存（1.2s 防抖）/ 手动保存（Ctrl+S）
- 导入 `.md` `.txt` `.json`，导出当前笔记或全部笔记
- 深色 / 浅色自适配（跟随系统），手机端全屏布局
- 多用户：每人只能看到自己的笔记
- **首次部署引导**：打开页面只设访问密码，点完成即自动登录
- **后台设置**（右上角齿轮）：分三页 —— 称呼、密码、概览（数据目录在这里只读显示）

## 目录

```
suishouji/
├── client/notepad.js      # 注入脚本：按钮 + 面板 + 编辑器 + 设置（单文件，无构建）
├── server/
│   ├── server.js          # 零依赖 Node 服务：初始化 + 鉴权 + 笔记 + 后台设置
│   ├── adduser.js         # 账号命令行工具（忘记密码时用）
│   ├── package.json
│   └── Dockerfile
├── docker-compose.yml
└── 本地测试.html           # 模拟 Sun-Panel 背景的联调页
```

数据目录由部署时定死（Docker 里是 `/data`，裸 Node 默认 `server/data`），页面上没有切换入口——想搬家就改 `DATA_DIR` 再把旧目录的文件复制过去。

## 一、先在本机跑起来

```bash
cd server
node server.js
```

打开 <http://127.0.0.1:8099>（自带演示页）。**第一次打开会直接弹引导**：只设访问密码（长度随意，只要别忘），点「完成初始化」就自动登录了。
数据默认落在 `server/data/`，重启不丢。

## 二、部署到服务器

**方式 A：Docker（推荐，和 Sun-Panel 放一起）**

```bash
docker compose up -d --build
```

- 端口 `8099`，数据挂在 `./data`（容器内 `/data`），重建容器不丢数据
- **首次部署不用配密码**：起来后打开页面按引导设密码即可
- 想换账号：用 `node adduser.js`，或删掉 `data/users.json` 重启重新走引导

**方式 B：裸 Node**

```bash
npm i -g pm2
pm2 start server/server.js --name suishouji
pm2 save
```

## 三、挂到 Sun-Panel 页面

先确认服务端能被浏览器访问到，例如 `http://你的服务器IP:8099/notepad.js`。

**方式 A：Sun-Panel 的「自定义代码 / 自定义脚本」**

```html
<script>window.SunNoteConfig = { apiBase: 'http://你的服务器:8099/api', title: '拾光随手记' };</script>
<script src="http://你的服务器:8099/notepad.js"></script>
```

不写 `SunNoteConfig` 也可以：脚本会按自己加载的地址自动推导接口地址。

**方式 B：Sun-Panel-Helper 里加一个自定义 JS 模块**

把上面两行贴进模块内容即可。注意**先停用原来的 `markdown-editor` 模块**，否则页面上会出现两个随手记按钮。

## 四、建议加上 HTTPS 反代

浏览器里混用 http/https 会被拦，正式用请给服务端套个域名：

```nginx
server {
    listen 443 ssl http2;
    server_name note.073877.xyz;

    location / {
        proxy_pass http://127.0.0.1:8099;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

然后注入改成：

```html
<script>window.SunNoteConfig = { apiBase: 'https://note.073877.xyz/api' };</script>
<script src="https://note.073877.xyz/notepad.js"></script>
```

如果和导航站同域反代（`location /suishouji/`），把 `apiBase` 设成 `/suishouji/api` 即可，不用配 CORS。

## 五、后台设置（登录后右上角齿轮）

三个分页，一页一件事，不用往下翻长列表：

| 分页 | 能干什么 |
| --- | --- |
| 称呼 | 设一个显示名（比如「拾光」），面板左上角就显示「拾光 · 已同步」；留空恢复默认 |
| 密码 | 填当前密码 + 两次新密码，保存即生效（已登录的设备不用重新登录） |
| 概览 | 当前数据目录（只读）、占用大小、图片张数、初始化时间、密码更新时间、账号数、笔记数、Node 版本、已运行时长，外加导出全部笔记 JSON |

数据目录固定，前端不能改，避免在容器里误填路径导致数据写进临时层。真要搬家：改 `DATA_DIR` 环境变量，把旧目录的 `notes.json`、`users.json`、`config.json`、`secret.key` 和 `uploads/` 复制过去，重启即可。

## 六、谁的数据存在哪

- **没登录**：右下角面板照样能用，笔记只存在这台电脑的浏览器（localStorage），面板左上角显示「本地保存 · 未登录」，齿轮隐藏。
- **登录后**：笔记全部走服务器，登录那一刻会把浏览器里的本地草稿自动上传。
- **退出登录**：不会清空内容，服务器笔记会转成本地草稿留在浏览器里，下次登录再传上去。
- 图片只有登录后能传（存服务器 `uploads/`）；没登录时会提示先登录。

## 七、账号与数据

**登录只有密码框，没有用户名。** 账号名只在服务端起作用——决定「这批笔记归谁」。

- 服务端只有一个账号时：输密码直接进（默认账号就是 `admin`）。
- 想指定用哪个账号：环境变量 `SINGLE_USER=admin`。
- 配了多个账号时：默认会拒绝，需要前端同时传用户名（在 `SunNoteConfig` 里加 `username: 'xxx'`）。

**关于 `secret.key`：不用手动准备。** 第一次启动时服务会自动生成 32 字节随机密钥写到 `<数据目录>/secret.key`，只在服务端用，前端拿不到；仓库里也没有它（`.gitignore` 已排除）。想换密钥就删掉该文件重启；想让多个实例共用登录态、或数据目录不可写时，设环境变量 `TOKEN_SECRET=一串够长的随机字符` 即可。

```bash
node server/adduser.js list                  # 看现有账号
node server/adduser.js fulei 新的密码         # 新增 / 重置密码（重启生效）
node server/adduser.js del fulei             # 删除账号（笔记保留，重新加回同用户名即可看到）
```

| 文件 | 内容 |
| --- | --- |
| `data/notes.json` | 全部笔记，直接备份这个文件就是全量备份 |
| `data/users.json` | 账号与 scrypt 密码哈希 |
| `data/config.json` | 初始化标记、密码更新时间 |
| `data/secret.key` | 登录 token 签名密钥，**首次启动自动生成**；删了等于所有人下线 |

## 八、接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/setup/status` | 是否已初始化、当前数据目录（页面据此弹引导） |
| POST | `/api/setup` | 首次初始化 `{password,confirm}` → `{token}`；已初始化返回 403 |
| POST | `/api/login` | `{password}`（单账号）或 `{username,password}` → `{token}`，token 放 `Authorization: Bearer` |
| GET | `/api/settings` | 后台设置数据（需登录） |
| POST | `/api/settings/password` | `{oldPassword,newPassword,confirm}` |
| POST | `/api/settings/profile` | `{displayName}` 设置显示称呼（≤24 字） |
| POST | `/api/uploads` | `{name,data:dataURL}` 上传图片（png/jpeg/gif/webp，≤5MB）→ `{path}` |
| GET | `/api/uploads/:file` | 读图片（公开、长缓存） |
| GET | `/api/notes` | 当前用户的笔记列表 |
| POST | `/api/notes` | 新建 `{title,content}` |
| PUT | `/api/notes/:id` | 更新 |
| DELETE | `/api/notes/:id` | 删除 |
| GET | `/api/health` | 健康检查 |

## 九、安全建议

1. 初始化时就把密码设成强密码，别用 `admin123` 这类；`ALLOW_ORIGINS` 填你的导航域名（别留 `*`）。
2. 用 HTTPS，不要把 8099 直接暴露给公网。
3. `data/` 目录定期备份（`notes.json` + `secret.key`）。
4. 忘记密码：`node server/adduser.js admin 新密码`，重启服务端生效。

## 十、和原版比

保持一致的：悬浮按钮位置/动效、登录鉴权、列表 + Markdown 编辑器 + 预览、代码块复制、导入导出、自动保存、按用户隔离。
多出来的：左侧搜索、离线/未登录时只存浏览器、登录后自动上传本地草稿、手机端可用、主题跟随系统、代码高亮配色、首次部署引导、后台设置（称呼 / 改密码 / 数据概览）、一排可视化功能按钮（插图上传、表情、提示警告框、注释、表格、待办、清除样式）。
没有的：原版的「插入代码」语言下拉弹窗（现在直接在工具栏插入代码围栏，语言手写）。


## 十一、版本管理

这个目录已经是 git 仓库（分支 `main`），`git log` 能看到初始提交。`.gitignore` 里排除了三类东西：

| 排除项 | 原因 |
| --- | --- |
| `server/data/`、`data/`、`*.key`、`uploads/` | 笔记、账号哈希、token 密钥、用户上传的图片，属于运行时数据 |
| `草稿/` | 联调用的临时文件，不进版本库 |

推到你自己的仓库（GitHub / Gitee 都行）：

```bash
git remote add origin git@github.com:fulei073877/suishouji.git
git push -u origin main
```

换机器或重新部署时，`git clone` 下来只有源码，运行时数据仍然只在你服务器的 `./data` 里，两边互不干扰——这也是把数据从仓库里排除的原因。
