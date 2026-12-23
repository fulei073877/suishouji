# 拾光随手记 · Sun-Panel 挂件

[![docker](https://github.com/fulei073877/suishouji/actions/workflows/docker.yml/badge.svg)](https://github.com/fulei073877/suishouji/actions/workflows/docker.yml)

把**笔记存在自己的服务器上**，前端是一段注入脚本，可以直接挂到 Sun-Panel 首页（或任何页面）。

- 悬浮按钮 → 玻璃面板，左边笔记列表（可一键收起，状态会记住）、右边编辑区
- **一排功能按钮**：标题、粗体、斜体、删除线、列表、编号、待办、引用、插图、链接、表格、代码、表情、提示/警告框、注释、分割线、清除样式 —— 点按钮就帮你写 Markdown，不用记语法
- 图片能直接**粘贴、拖进来或点「插图」上传**，存到你自己服务器的 `uploads/` 目录；也能在「插图」里直接粘一个图片网址
- 「链接」会弹一个小表单填**显示文字 + 地址**，不用自己拼 `[]()`
- 预览（markdown-it + highlight.js，代码块带语言标签和复制按钮，待办清单显示勾选框）
- **登录后存服务器；不登录只存这台电脑的浏览器**，登录时自动把本地草稿传上去
- 新建 / 搜索 / 编辑 / 删除 / 自动保存（1.2s 防抖）/ 手动保存（Ctrl+S）
- 导入 `.md` `.txt` `.json`（**可一次选多个文件 / 直接拖进来**，已登录时每条立即入库，刷新不丢），导出当前笔记或全部笔记
- 深色 / 浅色自适配（跟随系统），手机端全屏布局
- 多用户：每人只能看到自己的笔记
- **首次部署引导**：打开页面只设访问密码，点完成即自动登录
- **后台设置**（右上角齿轮）：分三页 —— 称呼、密码、概览（数据目录在这里只读显示）

## 目录

```
suishouji/
├── client/
│   ├── notepad.js         # 核心脚本：悬浮按钮 + 面板 + 编辑器 + 设置（单文件，无构建）
│   ├── index.html         # 独立整页版（打开根路径看到的就是它）
│   ├── share.html         # 单篇分享页（/s/<分享码>，左侧目录 + 右侧文章，只读）
│   ├── 404.html           # 未知路径的 404 提示页
│   ├── icon.svg           # 站点图标（/icon.svg、/favicon.ico 都由服务端给）
│   └── demo.html          # 联调页：模拟 Sun-Panel 背景，验证「悬浮按钮」形态
├── server/
│   ├── server.js          # 零依赖 Node 服务：初始化 + 鉴权 + 笔记 + 后台设置
│   ├── adduser.js         # 账号命令行工具（忘记密码时用）
│   ├── package.json
│   └── Dockerfile
├── scripts/
│   ├── backup.sh          # 一键备份 data/：自检 + sha256 + 只留最近 7 份
│   └── restore.sh         # 校验后解到临时目录，用来做恢复演练（见「七点半」）
├── .github/workflows/docker.yml   # 推 main / 打 tag 自动构建镜像到 GHCR
├── docker-compose.yml             # 源码构建（本机 / NAS）
├── docker-compose.image.yml       # 直接拉现成镜像，不用源码
└── docker-compose.sun-panel.yml   # 和 Sun-Panel 合并部署用
```

**一份脚本，两种用法**：`notepad.js` 是同一份代码，只是入口不同——

| 打开方式 | 形态 | 场景 |
| --- | --- | --- |
| `http://服务器:8099/` | 整页就是程序（无悬浮按钮、无关闭，占用全屏） | 独立部署，把它当独立笔记应用用 |
| `http://服务器:8099/demo` | 右下角悬浮按钮 + 浮层玻璃面板 | 模拟导航站，联调注入效果 |
| 注入到 Sun-Panel | 右下角悬浮按钮 + 浮层玻璃面板 | 挂在导航站首页 |

自己另写页面嵌的时候，`window.SunNoteConfig` 里加 `standalone: true` 就是整页形态，不加（默认）就是悬浮按钮形态。


数据目录由部署时定死（Docker 里是 `/data`，裸 Node 默认 `server/data`），页面上没有切换入口——想搬家就改 `DATA_DIR` 再把旧目录的文件复制过去。

**当前版本只认这几个文件**：`users/<账号>.json`（笔记正文）、`users.json`（账号）、`config.json`（初始化档案）、`secret.key`（登录密钥）、`uploads/`（图片）、`logs/`（运行日志）。更早的两代结构 `notes.json`、`notes.json.bak`、`folders.json`、`notes/`、`notes-trash/` 已经不再读写了；启动时如果还看到它们，会自动挪进 `<数据目录>/legacy/<日期>/`，**不是删除**，想找回直接挪回数据目录即可。不想要这个自动整理就设 `KEEP_LEGACY_FILES=1`。

## 一、先在本机跑起来

```bash
cd server
node server.js
```

打开 <http://127.0.0.1:8099> **看到的就是程序本身**（整页铺满、没有悬浮按钮，像独立笔记应用）。第一次打开会直接弹引导：只设访问密码（长度随意，只要别忘），点「完成初始化」就自动登录了。
想看成「挂在导航站上」的样子，打开 <http://127.0.0.1:8099/demo>；两份用的是同一套接口和同一份数据。
数据默认落在 `server/data/`，重启不丢。

> 别直接双击 `client/index.html` 用 `file://` 打开：页面能显示，但它的数据和登录状态跟 `http://127.0.0.1:8099` 不是同一份（浏览器按来源隔离存储），看到的是空笔记列表、未登录状态。要正常用就访问上面的 http 地址。

## 二、飞牛 NAS（fnOS）用 Docker 部署

下面这套是按飞牛 NAS 的图形界面写的，全程不用敲命令。其它 Linux 主机看本节末尾的「通用 Docker」两行。

> **国内拉不动 ghcr.io 怎么办？** 用南京大学的 GHCR 镜像站，实测匿名可拉、速度正常：
>
> ```
> docker pull ghcr.nju.edu.cn/fulei073877/suishouji:latest
> docker tag  ghcr.nju.edu.cn/fulei073877/suishouji:latest ghcr.io/fulei073877/suishouji:latest
> ```
>
> `docker-compose.image.yml` 默认就写的是这个镜像站，能直连 ghcr.io 时用 `SUISHOUJI_IMAGE=ghcr.io/fulei073877/suishouji:latest` 覆盖即可。Docker Hub 在国内基本打不开，所以**不推荐**把镜像发到 Docker Hub；需要「别人能直接搜到」的国内仓库，就配阿里云 ACR（下一节），工作流会自动一起推。

> **不想在 NAS 上构建？** 仓库每次推代码都会自动构建镜像，直接拉现成的：`ghcr.io/fulei073877/suishouji:latest`（amd64 / arm64 都有）。用仓库里的 `docker-compose.image.yml` 更省事 —— 建个空文件夹，把这个 yml 的内容粘进「新增项目」即可，源码、构建都不需要，数据仍然落在 `./data`。首次使用要先把 GHCR 包设为公开：GitHub 仓库 → 右侧 **Packages** → 点这个包 → **Package settings** → **Change visibility** → Public。

**准备**：飞牛应用中心里装好 **Docker** 应用，并且能进它的管理界面。

**第 1 步：建项目目录，把源码放进去**

打开飞牛「文件管理」→ 进 `docker` 文件夹 → 新建文件夹 `suishouji`。

这个文件夹的完整路径一般是 `/vol1/1000/docker/suishouji`（`1000` 是你的用户 ID；右键文件夹 → 详细信息 → 复制原始路径，能拿到准确值）。

然后把这个仓库的源码放进该文件夹，深度保证「`suishouji` 目录下直接就是 `docker-compose.yml`、`server/`、`client/`」，不要多套一层 `suishouji-main/`。

- 下载 ZIP 解压后整包上传，也可以；
- 会用 SSH 的话更省事：

```bash
cd /vol1/1000/docker
git clone https://github.com/fulei073877/suishouji.git
```

**第 2 步：在 Docker 里新增 Compose 项目**

1. 打开 **Docker** 应用 → 左侧 **Compose** → 右上角 **新增项目**。
2. **项目名称**填 `suishouji`。
3. **路径**选第 1 步那个目录 `/vol1/1000/docker/suishouji`。
4. 因为目录里已经有 `docker-compose.yml`，会弹「所选择的路径已包含 docker-compose 配置文件」，点 **确定** 用现有配置就行。
5. 勾上 **创建项目后立即启动**，点 **完成**。

如果路径里没有 compose 文件（或你想手改），来源选 **创建 docker-compose.yml**，把下面整段贴进去，**只改卷那一行的路径**：

```yaml
services:
  suishouji:
    build:
      context: .
      dockerfile: server/Dockerfile
    image: suishouji:1.2.2
    container_name: suishouji
    restart: unless-stopped
    ports:
      - "8099:8099"
    environment:
      TZ: "Asia/Shanghai"
      DEFAULT_USER: "admin"
      SINGLE_USER: "admin"
      ALLOW_ORIGINS: "*"
      TOKEN_TTL: "604800"
      DATA_DIR: "/data"
    volumes:
      - /vol1/1000/docker/suishouji/data:/data
```

两个要点：

- `build: context: .` 的含义是「用当前项目目录里的源码构建镜像」，所以**源码必须和 compose 在同一个目录**；只传一个 yml 上来会报找不到 `server/Dockerfile`。
- 卷建议写绝对路径（上面这种），也可以用相对路径 `./data:/data`，效果一样，都落在项目目录下。

**第 3 步：等它构建完**

第一次会拉 `node:20-alpine` 再构建，1～3 分钟。项目列表里状态变成 **运行中** 就好了；点「日志」能看到 `suishouji listening on :8099`。

国内拉镜像慢，去 Docker 应用的「镜像仓库 / 设置」里配个加速地址再来。

**第 4 步：设访问密码**

浏览器打开 `http://NAS的IP:8099`（比如 `http://192.168.1.10:8099`）。第一次会自动弹引导，**只填一个访问密码**，长度随意，别忘就行；点「完成初始化」即自动登录。之后改密码在面板右上角齿轮 →「密码」页。

**第 5 步：数据在哪、怎么备份**

| NAS 上的目录 | 容器内 | 内容 |
| --- | --- | --- |
| `/vol1/1000/docker/suishouji/data` | `/data` | `notes.json`（全部笔记）、`users.json`、`config.json`、`secret.key`、`uploads/`（上传的图片） |

- 备份：飞牛「备份」里把这个 `data` 文件夹加进计划任务，或者直接打包下载。
- 恢复/搬家：把 `data` 拷到新机器同一位置，容器起来就能登，笔记和图片都在，连登录状态都不丢。

**升级 / 改代码**

新源码覆盖到 `/vol1/1000/docker/suishouji`（SSH 的话 `cd` 进去 `git pull`）→ 回到 Docker → Compose → 该项目右侧 **重新构建**（有的版本叫「构建」）→ 完成后自动重启，`data` 不动。

**常见问题**

| 现象 | 处理 |
| --- | --- |
| 构建失败，提示 `Dockerfile` 找不到 | 源码层级不对，确认 `suishouji/` 下就是 `server/Dockerfile`，不是 `suishouji/suishouji-main/server/...` |
| 项目起不来，日志说端口被占用 | 8099 被别的容器占了，把 ports 改成 `"18099:8099"`，之后用 `http://NAS的IP:18099` 访问 |
| 页面一直转圈 / 打不开 | 先看容器是不是「运行中」，再在 NAS 终端里 `curl http://127.0.0.1:8099/api/health`，返回 `{"ok":true...}` 说明服务没问题，是端口或防火墙的事 |
| 忘记密码 | Docker → 容器 → `suishouji` → 终端，执行 `node adduser.js admin 新密码`，然后重启容器 |
| 打开页面没弹引导、直接进面板 | 之前初始化过（`data/config.json` 里有 `initialized` 标记）；想重来就清空 `data` 再启动 |
| 打工时提示跨域 / 403 | compose 里的 `ALLOW_ORIGINS` 没包含页面所在域名，改成 `https://dh.073877.xyz` 这类具体来源，重启容器 |
| 上传图片 413 | 前面加了反代的话，给它加 `client_max_body_size 8m;` |

**想用域名 + HTTPS**：用 NPM、1Panel 或 nginx 反代到 `127.0.0.1:8099` 即可；随手记单独用子域名时，`ALLOW_ORIGINS` 要写导航站的来源（跨域那部分在第三节「情况二」）。

**通用 Docker（非飞牛）**

```bash
git clone https://github.com/fulei073877/suishouji.git && cd suishouji
docker compose up -d --build
```

之后同样访问 `http://服务器IP:8099` 设密码；`docker compose logs -f suishouji` 看日志，`docker compose ps` 看状态。

**方式 B：裸 Node（不用 Docker）**

```bash
npm i -g pm2
pm2 start server/server.js --name suishouji
pm2 save
```

数据默认落在 `server/data/`，同样可备份、可迁移。

## 三、接到 Sun-Panel 上（设置教程）

**这一步不影响独立版。** 挂在导航站上用的是「注入脚本」入口，和 `http://服务器IP:8099/` 那个整页版共用同一份服务、同一份数据：导航站上写一条，回到家直接开 8099 也能看到同一条笔记。

前提：`http://服务器IP:8099/notepad.js` 在浏览器里能打开（说明服务端对外可达，且没被反代拦）。

**注入里的地址到底填哪个**

注入的脚本是**访客的浏览器**执行的，所以填进去的地址必须是「访客自己打得开」的地址：

| 填什么 | 谁能用 | 说明 |
| --- | --- | --- |
| `/suishouji/api`（相对路径） | 内网、外网都行 | 前提是导航站同域真的把 `/suishouji/` 反代到了 8099。Sun-Panel 自己不代理别的端口，没有那层 nginx 就会 404 |
| `https://note.073877.xyz/api` | 内网、外网都行 | 随手记单独域名 + 证书，最通用；跨域要配 `ALLOW_ORIGINS` |
| `http://192.168.1.10:8099/api` | 只有内网 | 外网访客浏览器里的 `192.168.x.x` 是他自己家的网段，连不到你 |
| `http://127.0.0.1:8099/api` | 基本都不行 | `127.0.0.1` 永远是访客本人的电脑；只有 nginx 配置里的 `proxy_pass http://127.0.0.1:8099/` 才该这么写 |

四个容易踩的点：

- **相对路径先验再用**：浏览器打开 `https://导航域名/suishouji/notepad.js`，能出 JS 文本才代表那层反代存在，这时 `/suishouji/api` 才能用；404 就换成绝对地址。本仓库里的 compose（`docker-compose.yml` 只有随手记，`docker-compose.nas.yml` 是随手记 + Sun-Panel）**都不含反代**，所以默认用不了相对路径。
- **nginx 的结尾斜杠**：`proxy_pass http://127.0.0.1:8099/;`（带斜杠）把 `/suishouji/api/notes` 映射成 `/api/notes`，正确；漏掉斜杠会原样转发 `/suishouji/api/notes`，服务端没这个路由，接口全 404——现象是页面能开、登录不上、列表空的。
- **两行顺序别调**：配置那行必须在 `notepad.js` 前面，否则脚本读不到 `apiBase`，会退回默认地址。
- **https 页面不能加载 http 脚本**：会被浏览器按混合内容直接拦（Console 里 `Mixed Content ... has been blocked`）。导航站是 https，随手记也必须是 https。

**情况一：和导航站同域反代（推荐，不用管跨域）**

nginx 里给导航站加一条子路径：

```nginx
location /suishouji/ {
    proxy_pass http://127.0.0.1:8099/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    client_max_body_size 8m;
}
```

注入时 `apiBase` 用相对路径即可：

```html
<script>window.SunNoteConfig = { apiBase: '/suishouji/api', title: '拾光随手记', blog: 'https://blog.073877.xyz/' };</script>
<script src="/suishouji/notepad.js"></script>
```

**情况二：随手记单独一个域名 / 单独端口**

比如随手记在 `https://note.073877.xyz`，导航站在 `https://dh.073877.xyz`，这是两个源，要两件事：

1. 随手记这边允许导航站来调接口：`ALLOW_ORIGINS=https://dh.073877.xyz`（写在 compose 的 environment 里，改完重启容器）。
2. 注入里写绝对地址：

```html
<script>window.SunNoteConfig = { apiBase: 'https://note.073877.xyz/api', title: '拾光随手记' };</script>
<script src="https://note.073877.xyz/notepad.js"></script>
```

**先记住一件事：`conf/custom/index.js` 是一个 .js 文件，不是 HTML**

上面「情况一/情况二」里给的是 `<script>` 两行，那是给**能直接写 HTML 的地方**（页脚、自定义代码栏）用的。一旦写进 `conf/custom/index.js` 这个文件，`<` 会被当成运算符，整个文件立刻抛 `Uncaught SyntaxError: Unexpected token '<'`，后面的代码全部不执行——现象就是「注入贴进去了，但页面什么都没变」。

写进 .js 文件时改成等价的纯 JS：

仓库根目录有现成的 `sun-panel-inject.js`，整份贴进 `index.js` 末尾即可（只有开头两个地址要换成你自己的）：

```js
/*
Title: 拾光随手记注入
Author: 拾光
UpdateTime: 2026-12-23 12:02
URL: https://blog.073877.xyz
*/
(function installSunNote() {
  // 任何异常都吞掉，避免影响后续模块
  try {
    // 幂等：如果之前已安装，先卸载
    if (window.__SJ_NOTE__ && typeof window.__SJ_NOTE__.destroy === 'function') {
      try { window.__SJ_NOTE__.destroy(); } catch (e) {}
    }

    // 两个地址换成你自己的服务地址（形如 https://你的域名:端口）
    // 地址里的 // 用 \x2f 拆开写，避免校验器把 URL 当成注释
    var API_BASE = 'https:' + '\x2f\x2f' + 'note.example.com/api';
    var SCRIPT_SRC = 'https:' + '\x2f\x2f' + 'note.example.com/notepad.js';
    var SCRIPT_ID = 'sj-note-script';

    // 等页面 + 导航站主应用跑起来再挂，防止和主线程初始化竞争
    function whenReady(fn) {
      var fired = false;
      function go() { if (!fired) { fired = true; setTimeout(fn, 0); } }
      if (document.readyState === 'complete') return go();
      window.addEventListener('load', go, { once: true });
      // 兜底：最多 3 秒后也执行
      setTimeout(go, 3000);
    }

    whenReady(function () {
      try {
        // 全局配置：title 用 \u 转义，避免中文触发校验问题
        window.SunNoteConfig = {
          apiBase: API_BASE,
          title: '\u62fe\u5149\u968f\u624b\u8bb0'
        };

        function loadNotepad() {
          if (document.getElementById(SCRIPT_ID)) return;
          var s = document.createElement('script');
          s.id = SCRIPT_ID;
          s.src = SCRIPT_SRC;
          s.onerror = function () {
            console.warn('[note] notepad.js load failed: ' + SCRIPT_SRC);
          };
          (document.head || document.documentElement).appendChild(s);
        }

        loadNotepad();

        function destroy() {
          try {
            var el = document.getElementById(SCRIPT_ID);
            if (el && el.parentNode) el.parentNode.removeChild(el);
            try { delete window.SunNoteConfig; } catch (_) { window.SunNoteConfig = undefined; }
          } catch (_) {}
        }

        window.__SJ_NOTE__ = { destroy: destroy };
      } catch (err2) {
        console.error('[note] init error:', err2);
      }
    });
  } catch (err) {
    console.error('[note] fatal error:', err);
  }
})();
```

这段比原来那两行多做了三件事，都是踩过坑之后加的：

- **幂等**：先检查 `window.__SJ_NOTE__`，装过就先 `destroy()`，反复刷新不会叠出两个悬浮按钮；
- **等页面就绪**：`load` 之后再挂（3 秒兜底），不和导航站自己的初始化抢线程；
- **失败不打扰**：外层 `try/catch` 全吞，`notepad.js` 拉不到只打一条 `console.warn`，导航站照常能用。

> 注意：整段以 `})();` 收尾就行，别在文件末尾补 `/*`、`*/` 这类注释符号——`.js` 文件里留一个没闭合的注释，后面所有代码都会被吃掉。

**注入方式 A：直接改文件（推荐，最不容易出错）**

文件位置：容器内 `/app/conf/custom/index.js`，宿主机就是 `./Sun-Panel/conf/custom/index.js`。飞牛上按第二节的目录约定，完整路径是：

```
/vol1/1000/Docker/Sun-Panel/Sun-Panel/conf/custom/index.js
```

1. 飞牛桌面 → **文件管理** → 逐层进到上面这个目录。
2. 把写好的 `index.js` 上传，遇到「同名文件处理」选 **上传并覆盖**。
3. 浏览器回导航页按 **Ctrl+F5** 强刷。
4. 右下角出现笔记本图标即成功；第一次点开要点「完成初始化」设一个访问密码。

文件方式没有任何格式校验环节，也是唯一不会因为「粘贴位置不对」失败的路。改之前建议把原文件重命名成 `index.js.bak` 留个底。

**注入方式 B：页脚 / 自定义代码栏（写 `<script>` 两行）**

在 `<head>` 或页脚自定义里贴前面「情况一/情况二」那两行 `<script>`。部分版本出于安全会过滤页脚里的 script 标签，保存后刷新没效果就回到方式 A。

**和 Sun-Panel-Helper 的关系（重要）**

已经用 Helper 装过鱼群动画、目录导航、页脚天气、页脚活天数的，这些都躺在同一个 `index.js` 里，用 `/* Sun-Panel-Helper JS Start: 模块名 */ … /* Sun-Panel-Helper JS End: 模块名 */` 成对包裹。由此有三条硬规则：

- **随手记可以并进去**，但只加在文件末尾、自己占一对 Start/End，不要嵌进别人的块内部。
- **别在 Helper 里点保存**：它读回整份文件重新生成，标记不配对就报「代码不完整」，能保存时也会用它自己的内容覆盖你手改的部分。
- **Helper 的「自由组件 → 添加自定义组件」不能贴代码**：那个弹窗只有「组件名称」和「组件URL」两个字段，本来就是填一个地址的；把 JS 粘进去会被按 URL/片段规则校验，报「格式不匹配」或「代码不完整」。这条路上不出结果不是你的代码有问题。

确认页面一切正常后，`Sun-Panel-Helper` 容器可以直接从 compose 里删掉——那四个模块跑在访客浏览器里，只依赖 Sun-Panel 自己的 class，不依赖 Helper 服务。

**自检清单**

- F12 Console 敲 `document.getElementById('sj-note-script')`：有元素 = 注入脚本已插入；`null` = 注入没执行
- 再敲 `document.getElementById('sj-note-fab')`：有元素 = `notepad.js` 已加载成功；`null` 但上一行有值 = `notepad.js` 地址取不到或被拦
- 首页右下角出现图标（手机 46px，桌面 54px），点开能弹面板；未登录时显示「本地保存 · 未登录」，齿轮隐藏
- 点「完成初始化」设密码后，显示「已登录 · 已同步」，齿轮出现，写一条笔记刷新页面还在
- Console 不应再有 `Unexpected token '<'`；有就说明 `.js` 文件里混进了 HTML 标签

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

数据目录固定，前端不能改，避免在容器里误填路径导致数据写进临时层。真要搬家：改 `DATA_DIR` 环境变量，把旧目录的 `users/`、`users.json`、`config.json`、`secret.key` 和 `uploads/` 复制过去，重启即可。

## 五点半、把某一篇分享出去

面板里点开要分享的那篇，标题栏右边有个「分享」图标（三个点连线的那个）：

1. 点一下 → 生成一条只读链接，形如 `http://你的域名:8099/s/s3f2a9c1...`，点「复制链接」拿走。
2. 对方打开只看得到：**顶部标题 + 左侧目录 + 右侧文章**，没有编辑器、没有列表、没有登录框，也改不了内容。
3. 链接带随机码，取消分享后马上 404；想重新分享会生成同一条（同一篇的分享码不变）。
4. 一个链接只对应一篇笔记，不会把其它笔记、账号信息带出去。

分享页适配手机：窄屏下目录收进右上角「目录」按钮里，顶部保留返回博客的入口（`https://blog.073877.xyz/`），页脚同样链过去。

分享出去的那篇，左侧列表里会带一个「已分享」小角标，编辑区右上角的分享按钮也会亮起来——一眼就能看出哪些文章正在对外可读。

**链接里的域名是自动识别的**：你从哪个地址打开随手记（`https://你的域名`、`http://192.168.1.10:8099`、内网 IP 都行），生成的分享链接就用哪个地址，不会写死。前面挂了 Nginx / Cloudflare 这类反代也没问题，会认 `X-Forwarded-Proto` / `X-Forwarded-Host`。

想固定成一个正式域名（比如面板是内网打开、分享要给外网看），加一个环境变量即可：

```yaml
environment:
  - PUBLIC_BASE=https://note.073877.xyz
```

也可以在数据目录的 `config.json` 里写 `{"publicBase":"https://note.073877.xyz"}`，环境变量优先。

## 六、谁的数据存在哪

- **没登录**：面板照样能用，笔记只存在这台电脑的浏览器（localStorage），面板左上角显示「本地保存 · 未登录」，设置入口隐藏。
- **登录后**：列表和编辑全部走服务器。没登录时写在本机的稿**不会上传，也不会混进登录后的列表**，它只留在本机，等你退出后再看。
- **退出登录**：登录状态的列表直接清空（服务器上的笔记一点没动，重新登录就有），界面回到没登录时写在本机的那批，停在欢迎页。
- 两套数据分开存：本机草稿在 `sj_note_draft`，登录后服务器列表的本机副本在 `sj_note_cache`（只用于断网兜底和「服务器空了要不要恢复」），互不覆盖、互不搬运。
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
| `data/notes/<id>.json` | **一条笔记一个 JSON**，真正的数据源；坏一条不影响其它，单独拷走也能留档 |
| `data/users/<账号>.json` | **按账号存的笔记 + 文件夹**（当前版本的主数据，`notes/` 与之同步） |
| `data/notes.json` | 全部笔记的单文件快照（兼容老版本，每次保存同步更新） |
| `data/notes.json.bak` | 上一版快照，`notes.json` 读坏时启动会自动回滚 |
| `data/notes-trash/` | 删掉的笔记文件挪到这里（不硬删），想找回就挪回 `data/notes/` 再重启 |
| `data/users.json` | 账号与 scrypt 密码哈希 |
| `data/uploads/` | 上传的图片（头像、笔记插图），文件名 `u_<时间戳><随机>.png` |
| `data/logs/` | 运行日志 `app-YYYYMMDD.log`，只记启动、异常和 5xx，默认保留 14 天（`LOG_KEEP_DAYS` 可改） |
| `data/config.json` | 初始化标记、密码更新时间 |
| `data/secret.key` | 登录 token 签名密钥，**首次启动自动生成**；删了等于所有人下线 |

## 七点半、备份与恢复（强烈建议）

所有笔记、账号、图片都在这一个 `data/` 目录里，**没有第二份**。目录没了就是全丢。每天自动备一份、每季度真恢复一次，是这套程序唯一必须做的运维动作。

仓库里已带两个脚本，服务器上不需要装任何东西：

| 脚本 | 干什么 |
| --- | --- |
| `scripts/backup.sh` | 打包 `data/`（跳过 `logs/`）→ 立刻自检包可读 → 写一份 `.sha256` → 只留最近 7 份 |
| `scripts/restore.sh` | 校验 sha256 / gzip → 解到临时目录 → 打印体检结果（笔记数、图片数、密钥、账号） |

### 1. 先手动跑一次，确认能出包

```bash
bash scripts/backup.sh
# 默认输出 ./backups/suishouji-data-20261223-033000.tar.gz + 同名 .sha256
```

想备到另一块盘或网盘同步目录：

```bash
DATA_DIR=/vol1/1000/docker/suishouji/data \
DEST=/vol2/backup/suishouji \
KEEP=14 \
bash scripts/backup.sh
```

> ⚠️ `DEST` 一定要指到**另一块盘或网盘同步目录**。备份包和原数据放同一块盘，盘坏了两个一起没。

### 2. 挂成每天自动跑

飞牛 NAS：控制面板 → 计划任务 → 新增 → 自定义脚本，用户选 `root`，周期「每天」，命令填：

```bash
cd /vol1/1000/docker/suishouji && DATA_DIR=./data DEST=/vol2/backup/suishouji bash scripts/backup.sh >> /vol2/backup/suishouji/cron.log 2>&1
```

用 SSH + `crontab -e` 也行：

```cron
30 3 * * * cd /vol1/1000/docker/suishouji && DATA_DIR=./data DEST=/vol2/backup/suishouji bash scripts/backup.sh >> /vol2/backup/suishouji/cron.log 2>&1
```

跑完看一眼 `$DEST/backup.log`，每天多一行就说明在正常工作。

### 3. 每季度真恢复一次（这步不能省）

没演练过的备份不算备份——真出事那天才发现包是空的、或少了 `secret.key`，就来不及了。恢复脚本默认只解到 `./data-restore`，不碰生产数据：

```bash
bash scripts/restore.sh backups/suishouji-data-20261223-033000.tar.gz
```

对上三件事就算通过：**笔记文件数**和你印象里差不多、**图片数**不为 0、`secret.key` 与 `users.json` 都在。验完把 `data-restore/` 删掉即可。

### 4. 真出事时的恢复五步

```bash
cd /vol1/1000/docker/suishouji
docker compose stop suishouji
mv data data.old-$(date +%Y%m%d-%H%M%S)      # 原目录留底，先别删
bash scripts/restore.sh /vol2/backup/suishouji/xxx.tar.gz ./data
docker compose start suishouji
```

打开页面登录，翻几篇老笔记、看一张图片，确认能读，再决定删不删 `data.old-*`。

- **`secret.key` 必须一起恢复**，否则所有设备都要重新登录。
- 恢复后目录属主保持和原来一致（NAS 上一般是 `1000:1000`），否则容器写不进去。
- 只想找回某一篇笔记，不用整体恢复：包里解出那一个 JSON，放回 `data/notes/` 再重启即可。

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
| POST | `/api/notes/:id/share` | 生成只读分享链接 → `{shareId,url}`（重复调用返回同一个） |
| DELETE | `/api/notes/:id/share` | 取消分享，旧链接立即失效 |
| GET | `/api/share/:shareId` | **无需登录**，只返回 `{title,content,updatedAt}` |
| GET | `/s/:shareId` | 分享页（`client/share.html`） |
| GET | `/icon.svg`、`/favicon.ico` | 站点图标 |
| GET | 其它未知路径 | 返回 404 提示页（`client/404.html`，状态 404）；未知 `/api/*` 仍返回 JSON 404 |
| GET | `/api/health` | 健康检查 |

## 九、安全建议

1. 初始化时就把密码设成强密码，别用 `admin123` 这类；`ALLOW_ORIGINS` 填你的导航域名（别留 `*`）。
2. 用 HTTPS，不要把 8099 直接暴露给公网。
3. `data/` 目录定期备份（`notes/` 或 `notes.json` + `secret.key`）。
4. 忘记密码：`node server/adduser.js admin 新密码`，重启服务端生效。
5. 分享出去的链接是「知道链接就能看」，别把敏感笔记点分享；不用了就在面板里点「取消分享」，旧链接马上失效。

## 十、和原版比

保持一致的：悬浮按钮位置/动效、登录鉴权、列表 + Markdown 编辑器 + 预览、代码块复制、导入导出、自动保存、按用户隔离。
多出来的：单篇只读分享链接（左侧目录 + 右侧文章，撤销即失效）、左侧搜索、离线/未登录时只存浏览器、登录后自动上传本地草稿、手机端可用、主题跟随系统、代码高亮配色、首次部署引导、后台设置（称呼 / 改密码 / 数据概览）、一排可视化功能按钮（插图上传、表情、提示警告框、注释、表格、待办、清除样式）。
没有的：原版的「插入代码」语言下拉弹窗（现在直接在工具栏插入代码围栏，语言手写）。


## 十一、版本管理

这个目录已经是 git 仓库（分支 `main`），`git log` 能看到初始提交。`.gitignore` 里排除了三类东西：

| 排除项 | 原因 |
| --- | --- |
| `server/data/`、`data/`、`*.key`、`uploads/` | 笔记、账号哈希、token 密钥、用户上传的图片，属于运行时数据 |
| `草稿/` | 联调用的临时文件，不进版本库 |
| `Sun-Panel/` | 合并部署时导航站的配置、数据库、日志 |

推到你自己的仓库（GitHub / Gitee 都行）：

```bash
git remote add origin git@github.com:fulei073877/suishouji.git
git push -u origin main
```

换机器或重新部署时，`git clone` 下来只有源码，运行时数据仍然只在你服务器的 `./data` 里，两边互不干扰——这也是把数据从仓库里排除的原因。

**自动构建镜像（GitHub Actions）**

仓库带了 `.github/workflows/docker.yml`，推到 GitHub 后自动生效：

| 触发 | 产物 |
| --- | --- |
| push 到 `main` | `ghcr.io/fulei073877/suishouji:latest` + `:sha-xxxxxxx` |
| 打 tag（如 `git tag v1.2.0 && git push --tags`） | `ghcr.io/fulei073877/suishouji:v1.2.0`（同时仍更新 `latest`） |

- 只构建并推送镜像，不跑测试；跑完在 Actions 页面能看到镜像地址，日志里也会贴出来。
- 平台是 `linux/amd64` + `linux/arm64`，飞牛（x86）和 ARM 小主机都能用。
- 第一次推完，包默认是私有的。想公开给别人 `docker pull`：仓库右侧 **Packages** → 包 → **Package settings** → **Change visibility** → Public；不公开就只能在 NAS 上 `docker login ghcr.io` 后用。
- 想手动重跑：Actions → docker → **Run workflow**。

**同时推一份到 Docker Hub（国内拉取更稳）**

GHCR 的 blob 走 `pkg-containers.githubusercontent.com`，国内经常被重置，所以工作流支持顺手也推 Docker Hub。不做也行，配了才会推，没配只推 GHCR、构建不会因此失败。

怎么开：

1. Docker Hub 注册账号 → 头像 → **Account settings → Personal access tokens → Generate new token**，权限选 **Read & Write**，把生成的一串复制好（只显示一次）。
2. GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，加两条：
   - `DOCKERHUB_USERNAME`：你的 Docker Hub 用户名
   - `DOCKERHUB_TOKEN`：上一步的 token（不要用登录密码）
3. Actions → docker → **Run workflow** 手动跑一次；之后每次 push 都会同时推两边。

**国内更推荐：阿里云容器镜像服务 ACR（个人版免费，国内直连）**

1. 阿里云 → 容器镜像服务 → 个人实例 → 创建命名空间（例如 `fulei073877`）→ 创建仓库 `suishouji`，类型选**公开**。
2. 仓库 → Settings → Secrets and variables → Actions 再加三条：
   - `ACR_REGISTRY`：`registry.cn-hangzhou.aliyuncs.com`（按你的区域换）
   - `ACR_NAMESPACE`：命名空间名
   - `ACR_USERNAME` / `ACR_PASSWORD`：ACR 的访问凭证用户名与密码（在 ACR「访问凭证」里设置）
3. 重跑一次 `docker` 工作流，镜像会同时出现在：
   `registry.cn-hangzhou.aliyuncs.com/<命名空间>/suishouji:latest`，别人在国内 `docker pull` 直连即可。

产物对应关系：

| 触发 | GHCR | Docker Hub |
| --- | --- | --- |
| push `main` | `ghcr.io/fulei073877/suishouji:latest`、`:sha-xxxxxxx` | `docker.io/用户名/suishouji:latest`、`:sha-xxxxxxx` |
| 打 tag `v1.2.0` | `...:v1.2.0` | `...:v1.2.0` |

NAS 上拉取时，如果在 Docker 里配了国内加速器，直接写：

```yaml
image: 你的用户名/suishouji:latest
```


## 十二、和 Sun-Panel 合并部署（一份 compose 管两个容器）

仓库里带了 `docker-compose.sun-panel.yml`：一块把**随手记 + Sun-Panel** 写在一起，一条命令起全套。不需要 Helper，注入用 Sun-Panel 自带的「自定义 JS」就行。

> 飞牛上就把下面的 `/opt/suishouji` 换成 `/vol1/1000/docker/suishouji`，其余不变；这个 yml 也可以直接丢进「Docker → Compose → 新增项目」里用。

**已经有 Sun-Panel 在跑？**那就别另起一份，直接加一段服务进你现有的 compose：仓库里的 `docker-compose.nas.yml` 就是把你的 Sun-Panel（含 Helper，不需要可整段删）原样保留、末尾补上 `suishouji` 的版本。因为两边都用 host 网络，随手记不写 `ports`，端口由 `PORT=8099` 决定，起来后 `http://NAS的IP:8099` 就是随手记，3002 还是导航站。把该文件内容替换进你现有项目 → 确定，只会多起一个容器，`Sun-Panel/` 里的数据不动。

**目录长这样**

```
/opt/suishouji/
├── client/  server/  README.md ...
├── data/                 # 随手记的笔记、账号、图片（自动生成）
├── Sun-Panel/
│   ├── conf/             # 导航站的配置、数据库、custom/index.js
│   └── runtime/          # 导航站日志
└── docker-compose.sun-panel.yml
```

**启动**

```bash
cd /opt/suishouji
docker compose -f docker-compose.sun-panel.yml up -d --build
```

起来以后：

| 地址 | 是什么 |
| --- | --- |
| `http://服务器IP:3002` | Sun-Panel 导航站 |
| `http://服务器IP:8099` | 随手记程序本体（整页版，顺便设访问密码）；`/demo` 是带悬浮按钮的联调页 |

**两个容器都用 host 网络，所以注意**

- 端口就是宿主机端口，compose 里不要写 `ports`（写了也不生效）；`PORT` 环境变量才是真正的监听端口。
- Sun-Panel 改端口要同时改三处：`PORT`、反代、访问地址。
- 好处是不用记容器 IP，nginx 反代统一 `proxy_pass http://127.0.0.1:端口` 就行。
- `host` 网络只有 **Linux** 上成立；Windows / macOS 的 Docker Desktop 不支持，那种情况下把两个服务的 `network_mode: host` 换成 `ports: ["3002:3002"]` / `["8099:8099"]`。

**已经单独跑着 Sun-Panel 的，怎么并进来**

```bash
# 1) 先停旧的（目录别删，数据都在里面）
docker compose -f 你原来的compose.yml down
# 2) 把原来的 conf / runtime 目录搬成 ./Sun-Panel/conf、./Sun-Panel/runtime
mkdir -p /opt/suishouji/Sun-Panel
mv /原来路径/conf /opt/suishouji/Sun-Panel/conf
mv /原来路径/runtime /opt/suishouji/Sun-Panel/runtime
# 3) 用合并文件起
cd /opt/suishouji && docker compose -f docker-compose.sun-panel.yml up -d --build
```

登录状态、分组、壁纸都跟着 `conf` 走，不用重新配。

**几个可以按需砍掉的东西**

- 不需要 Docker 管理卡片：注释掉 `/var/run/docker.sock` 那行。挂上它相当于把宿主机 Docker 的控制权交给容器，只在自己可信的机器上开。
- 想让导航站直接反向代理随手记：给 Sun-Panel 前面的 nginx 加第三节那段 `location /suishouji/`，注入就用 `/suishouji/api`，跨域都不用配。

**更新**

```bash
cd /opt/suishouji && git pull
docker compose -f docker-compose.sun-panel.yml up -d --build
```

只重建有改动的镜像，`data/`、`Sun-Panel/conf` 都在宿主机上，不会被动。

## 十二点半、内存占用（为什么 100 多 MB，还能不能更小）

结论：**镜像里已经调到最优配置**。同样数据下比 Node 默认值省约 **20%~25%**（实测 8MB 笔记库：21.6MB → 16.9MB 常驻；NAS 上通常就是从 100 多兆掉到 60~70MB）。再往下就得牺牲启动速度或换运行时。

先说那 100 多 MB 是怎么来的，两个大头容易被忽略：

| 来源 | 大致量级 | 说明 |
| --- | --- | --- |
| V8 新生代（两半各 16MB） | 32 MB | Node 默认值，小服务根本用不上 —— **已压到 1MB×2** |
| 老生代堆 + JIT 代码 + 内置模块 | 25~40 MB | 运行时底子，压不掉 |
| libuv 线程池 / 线程栈 | 10~20 MB | 默认 4 个线程，**已降到 2** |
| **健康检查临时进程** | 30~40 MB（尖峰） | 老版用 `node -e` 每 30 秒探活，`docker stats` 正好采样到就显示 100 多兆 —— **已换成 busybox `wget`**，尖峰消失 |
| `docker stats` 里的 page cache | 10~30 MB | 读静态文件留下的缓存，可回收，不是真占用 |

当前默认（`server/Dockerfile` 与 compose 都已写好，不需要你改）：

```yaml
NODE_OPTIONS: "--max-semi-space-size=1 --max-old-space-size=128"
UV_THREADPOOL_SIZE: "2"
```

为什么是这组数（都实测过，不是拍脑袋）：

- `--max-semi-space-size=1`：唯一一条能真正砍掉常驻内存的开关，安全，不影响响应速度。
- `--max-old-space-size=128`：只封顶不预占，正常不会碰到；130~150MB 堆足够放几千篇纯文本笔记。笔记里 base64 图片特别多的可以抬到 256。
- `UV_THREADPOOL_SIZE=2`：这服务同时不会有 4 个并发磁盘请求，少两个线程就少两片栈。
- 没上 `--jitless`：实测只再省 1~2MB（NAS 上约 10MB），却会让所有 JSON 解析走解释器，稳妥起见不开——**你的原则是不影响正常使用，这条不划算**。

怎么看真实占用：

```bash
curl -s http://127.0.0.1:8099/api/health     # mem.rssMB / mem.heapMB / notes 条数
docker stats --no-stream suishouji           # 面板口径，含可回收缓存与采样抖动
```

`mem.rssMB` 才是进程真正常驻的内存；健康检查换成 wget 之后，面板数字应该会和它对得比较齐。想让堆还回去就 `docker restart suishouji`，几秒钟的事。

## 十三、排错速查

### 出错了先看哪里：两处日志

| 看什么 | 位置 | 里面有什么 |
| --- | --- | --- |
| 程序错误日志（带堆栈，保留 14 天） | `./data/logs/app-YYYYMMDD.log` | 启动信息、未捕获异常、所有 5xx |
| 容器标准输出（容器重建就没了） | `docker logs --tail 100 suishouji` | 启动时的载入信息、崩溃堆栈 |

只记启动、异常和 5xx，正常请求不记，所以文件很小，可以直接 `tail -f` 盯着。保留天数改环境变量 `LOG_KEEP_DAYS`。前端白屏、按钮没反应这类问题不在服务端日志里，按 F12 看 Console。

### 更新完了还是老版本？

先看版本号，别靠感觉：

```bash
curl -s http://127.0.0.1:8099/api/health
# {"ok":true,"name":"suishouji","version":"1.2.2",...}
```

- 版本没变 → 文件根本没进容器。最常见的原因是 `docker compose up -d --build`：它按宿主上的源码目录重新构建，而宿主目录往往是**旧代码**，一重建就把容器里的新版盖回去。要更新就两条路，别混用：
  - **换文件**：`docker exec ... wget -O /app/server/server.js ...` 然后 `docker restart`（改的是容器，不重建镜像）；
  - **重建镜像**：先把新源码放进宿主的 `suishouji/` 目录，再 `--build`。
- 版本变了但笔记列表还是空的 → 看日志 `docker logs --tail 40 suishouji`，正常会有这两行：
  - `[随手记] 数据目录 /data · 载入 N 条笔记 · 账号 xxx`
  - `[随手记] 已把 N 条失去归属的笔记归到账号 xxx`
  如果出现 `库里有 N 条笔记，但没有一条属于当前账号`，说明是多账号部署、笔记 owner 对不上，日志里会打印归属分布。


**注入完右下角没有图标**

按这个顺序看，基本三条内就能定位：

1. 直接开 `http://服务器IP:8099/`，能看到整页笔记界面 = 服务正常；打不开就先 `docker logs suishouji` 看容器。
2. 开 `http://服务器IP:8099/notepad.js`，能下载到一大段 JS = 脚本可被外部取到；404 = 服务没起来或被反代拦。
3. 导航站按 F12 看 Console 第一条红字：
   - `404` → 地址不对，或没有做 `/suishouji/` 反代
   - `Mixed Content ... blocked` → https 页面加载了 http 脚本
   - `blocked by CORS policy` → `ALLOW_ORIGINS` 没包含导航站来源
4. Console 里敲 `document.querySelector('#sj-note-fab')`：返回 `null` = 脚本压根没执行；返回元素 = 已经注入，只是被页面样式盖住了。
5. 确认文件真的换掉了：`ls -l /vol1/1000/Docker/Sun-Panel/Sun-Panel/conf/custom/index.js` 看大小和修改时间，`head -3` 应该看到注释或 JS 代码，**不能是 `<script>`**。

**更新 / 重启后笔记列表是空的，但 `data/notes.json` 里明明有内容**

十有八九是「归属」对不上：笔记里的 `owner` 和当前登录的账号名不一致（比如早期用 `admin` 建的，后来换成 `fulei`），旧版本会按 `owner` 过滤，于是文件里数据都在、列表里一条不显示，而新建的笔记（`owner` 是当前账号）又能正常出现——看起来就像"更新把数据弄丢了"。

现在的版本会自动认领：启动时如果服务端只有一个账号，所有没归属、或归属到已不存在账号的笔记都会划到这个账号名下，日志里能看到 `已把 N 条失去归属的笔记归到账号 xxx`。仍然看不到时按这个顺序查：

1. `ls -l /vol1/1000/docker/suishouji/data/notes/` —— 一条笔记应该对应一个 `<id>.json`。
2. `cat .../data/users.json` 看账号名，和笔记文件里的 `"owner"` 是否一致。
3. `docker logs suishouji | tail -20` 看有没有认领或回滚的提示。
4. 实在被清空过，把 `data/notes-trash/` 里的文件挪回 `data/notes/`，重启即恢复。

**报「代码不完整，请检查开始/结束标识或括号、标签是否闭合」或「格式不匹配」**

这是编辑器在校验它自己那套格式，不是你的代码语法错了。按可能性排：

| 你当时在哪贴 | 它期望的内容 | 怎么办 |
| --- | --- | --- |
| Helper「自由组件 → 添加自定义组件」的「组件URL」框 | 一个可访问的地址 | 别在这儿贴代码，改走注入方式 A 直接改文件 |
| Helper 的模块编辑器 | 一对 `/* … Start: 名称 */ … /* … End: 名称 */` 包裹的完整单元 | 首尾名称必须一模一样；只能放完整自包含的代码，不能放别人函数体里的半截 |
| 已经贴坏的 `index.js` | 整份文件标记成对 | 先清空或删掉这个文件再写，否则每次保存都在校验一份已经坏掉的文件，单段再正确也过不了 |

判断技巧：新建一个空文件，只贴 `/* Sun-Panel-Helper JS Start: t */var a=1;/* Sun-Panel-Helper JS End: t */`。这行还报错，就是框或文件状态坏了，直接换文件路线。

**Console 报 `Uncaught SyntaxError: Unexpected token '<'`**

`.js` 文件里混进了 HTML。最常见是把 `<script>window.SunNoteConfig = {...}</script>` 原样粘进了 `conf/custom/index.js`——这个文件是按脚本加载的，`<` 一出现整份文件就不再执行，后面所有模块（包括本来正常的）一起失效。删掉标签，用第三节「纯 JS」那段替代。

**Helper 保存后注入又没了**

Helper 会把整份 `index.js` 按自己的模块列表重新生成，你手写进去的段落不在它的清单里，保存一次就被覆盖（文件体积会明显变小，比如从 54.9 KB 掉回 35.9 KB）。确认美化效果稳定后就把 `Sun-Panel-Helper` 容器停掉，或者在它的编辑页里不要点保存。

**拉镜像报 `read tcp ...:443: connection reset by peer`**

这是国内到 `pkg-containers.githubusercontent.com`（GHCR 的 blob 存储）的连接被重置，多半发生在走 IPv6 的时候，跟镜像本身无关。

先只拉自己需要的架构，下载量减半，很多时候重试就过：

```bash
docker pull --platform=linux/amd64 ghcr.io/fulei073877/suishouji:latest
```

还不行就让系统优先用 IPv4（不禁用 IPv6，副作用最小）：

```bash
sudo sh -c 'echo "precedence ::ffff:0:0/96  100" >> /etc/gai.conf'
sudo systemctl restart docker
```

判断依据：

```bash
curl -4 -I https://pkg-containers.githubusercontent.com   # 能返回 HTTP/2 200 / 403 就是通的
curl -6 -I https://pkg-containers.githubusercontent.com   # 大概率超时或 reset
```

有代理的话给 dockerd 配上（pull 是 dockerd 发起的，终端里 `export` 不生效）：`/etc/docker/daemon.json` 里加

```json
{
  "proxies": {
    "http-proxy": "http://192.168.1.2:7890",
    "https-proxy": "http://192.168.1.2:7890",
    "no-proxy": "localhost,127.0.0.1"
  }
}
```

改完重启 docker。再不行就换镜像站或离线搬运：

```bash
docker pull ghcr.nju.edu.cn/fulei073877/suishouji:latest
docker tag  ghcr.nju.edu.cn/fulei073877/suishouji:latest ghcr.io/fulei073877/suishouji:latest
```

```bash
# 有代理的电脑上导出，NAS 上导入
docker save ghcr.io/fulei073877/suishouji:latest -o suishouji.tar
docker load -i suishouji.tar
```

**其它现象**

| 现象 | 处理 |
| --- | --- |
| 忘记密码 | `docker exec -it suishouji node adduser.js admin 新密码`，再重启容器 |
| 端口被占用 | host 网络改 `PORT`，桥接网络改 `ports` 左边那半 |
| 上传图片 413 | 反代加 `client_max_body_size 8m;` |
| 内网能开、外网打不开 | 域名没解析到这台机器，或路由器不支持回流（hairpin NAT），或 8099 没做端口映射 |
| 面板能开但一直转圈 | `DATA_DIR` 对应的卷没挂上、不可写；看日志里 `EACCES` / `ENOENT` |
