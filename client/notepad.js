/*!
 * 随手记 · Sun-Panel 页面注入脚本（单文件，无构建）
 * ---------------------------------------------------------------
 * 用法（Sun-Panel 的「自定义脚本 / 自定义代码」里放这两行）：
 *
 *   <script>window.SunNoteConfig = { title: '随手记' };</script>
 *   <script src="http://你的服务器:8099/notepad.js"></script>
 *
 * 不写 SunNoteConfig 也行：脚本会自动按自己的加载地址推导接口地址。
 * 可选配置：
 *   apiBase   接口前缀，默认 <脚本所在主机>/api
 *   title     面板标题，默认「拾光随手记」
 *   blog      标题栏右侧的博客链接，默认 https://blog.073877.xyz/ （传空串则隐藏）
 *   bottom    悬浮按钮距底部像素，默认 150
 *   right     悬浮按钮距右侧像素，默认 0
 *   theme     'auto' | 'light' | 'dark'，默认 auto
 *   autosave  自动保存延迟毫秒，默认 1200
 *   username  多账号时指定登录哪个账号（单账号不用填）
 */
(function () {
  'use strict';
  if (window.__SJ_NOTE_LOADED__) return;
  window.__SJ_NOTE_LOADED__ = true;

  /* ================= 配置 ================= */
  var scriptEl = document.currentScript;
  var scriptOrigin = (function () {
    try { return new URL(scriptEl.src).origin; } catch (e) { return location.origin; }
  })();

  var CFG = Object.assign({
    apiBase: scriptOrigin + '/api',
    title: '拾光随手记',
    blog: 'https://blog.073877.xyz/',
    bottom: 150,
    right: 0,
    theme: 'auto',
    autosave: 1200,
    editor: 'visual',         // visual（可视化）| md（Markdown 源码）
    standalone: false         // true：整页就是程序（不显示悬浮按钮，面板铺满）
  }, window.SunNoteConfig || {});

  // 有些内置浏览器/隐私模式禁用存储，直接访问 localStorage 会抛错：
  // 包一层兜底，最差退化成内存存储，也不会让整个脚本启动失败
  var LSX = (function () {
    try {
      var raw = window.localStorage;
      raw.setItem('__sj_probe', '1');
      raw.removeItem('__sj_probe');
      return raw;
    } catch (e) {
      var mem = {};
      return {
        getItem: function (k) { return mem[k] == null ? null : mem[k]; },
        setItem: function (k, v) { mem[k] = String(v); },
        removeItem: function (k) { delete mem[k]; }
      };
    }
  })();

  // draft = 没登录时自己写在本机的笔记（只属于这台浏览器，登录后不上传、也不混进服务器列表）
  // cache = 登录后服务器列表在本机的副本（断网兜底用，退出登录时不显示、也不回写 draft）
  var LS = { token: 'sj_note_token', user: 'sj_note_user', draft: 'sj_note_draft', cache: 'sj_note_cache',
    order: 'sj_note_order', fold: 'sj_note_folders', folders: 'sj_note_folder_list', theme: 'sj_note_theme' };
  var dragState = { id: null, fid: null, folderTarget: null, noteTarget: null, justDragged: false };
  var state = {
    notes: [],
    folders: [],
    foldersReady: false,     // 服务器上的文件夹是否已经拿到过
    folderReq: null,
    notesReq: null,          // 在途的「拉笔记列表」请求，防止首屏并发拉两次
    foldInit: false,         // 首屏/登录后是否已按「全部收起」初始化过折叠状态
    currentId: null,
    landing: false,          // 刚登录/刚进页面：先不开任何笔记，等用户自己点
    token: LSX.getItem(LS.token) || '',
    user: LSX.getItem(LS.user) || '',
    dirty: false,
    saving: false,
    mode: 'edit',        // edit | preview
    view: 'list',        // 手机端：list 列表页 | detail 详情页
    displayName: '',
    avatar: '',          // 上传的头像地址（/api/uploads/xxx），空则用名字首字
    pendingAvatar: undefined,   // 弹窗里刚选好、还没点保存的头像：undefined 未改 / dataURL 待上传 / '' 待清除
    pendingBg: undefined,       // 弹窗里刚选好、还没点保存的背景图：undefined 未改 / 地址或 dataURL 待设置 / '' 待清除
    query: '',
    online: true,
    opening: false,
    needSetup: false,
    setup: null,
    settings: null
  };
  // 先把上次的文件夹列表铺出来，弱网/首屏也不会空白；随后再从服务器刷新
  state.folders = state.token ? readFolderCache() : [];
  var saveTimer = null;

  // 老版本「本机笔记」和「服务器列表副本」共用 sj_note_draft，
  // 只要登录过一次，没登录时写的东西就被服务器那份盖掉了（退出后看到的也是服务器那份）。
  // 这里做一次性搬家：旧键里的服务器条目挪进缓存键，本地稿留在原键，原件另存一份备份键。
  migrateStore();

  /* ================= 小工具 ================= */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(ts), now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var yest = new Date(now.getTime() - 864e5).toDateString() === d.toDateString();
    if (sameDay) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (yest) return '昨天 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  var ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    caret: '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
    camera: '<path d="M4 8.2h2.9l1.5-2.2h7.2l1.5 2.2H20v10.4H4z"/><circle cx="12" cy="13.2" r="3.1"/>',
    text: '<path d="M5.5 6h13M12 6v12.6"/>',
    check: '<path d="M5 12.5 10 17.5 19 7"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    right: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.2-3.2"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
    upload: '<path d="M12 16V4"/><path d="M7.5 8.5 12 4l4.5 4.5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    download: '<path d="M12 4v12"/><path d="M7.5 11.5 12 16l4.5-4.5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6.5 7l1 12.2a1.8 1.8 0 0 0 1.8 1.8h5.4a1.8 1.8 0 0 0 1.8-1.8L18 7"/>',
    save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8.5 4v5h7V4"/><path d="M8.5 20v-6h7v6"/>',
    list: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z"/><path d="M7 12h6.8a3.5 3.5 0 0 1 0 7H7z"/>',
    italic: '<path d="M10 5h8M6 19h8M14.5 5 9.5 19"/>',
    code: '<path d="M9 8 5 12l4 4M15 8l4 4-4 4"/>',
    codeblock: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 10.5 7 12l2 1.5M15 10.5 17 12l-2 1.5"/>',
    h: '<path d="M6 5v14M18 5v14M6 12h12"/>',
    ol: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 5.2c.7-.5 1.2-.2 1.2.6v2.4M4.3 11h2.4l-2.4 2.4h2.4"/>',
    quote: '<path d="M8 6c-2 1.2-3 3-3 5.4 0 1.6.9 2.6 2.2 2.6 1.1 0 1.9-.8 1.9-1.9 0-1-.7-1.8-1.7-1.8"/><path d="M17 6c-2 1.2-3 3-3 5.4 0 1.6.9 2.6 2.2 2.6 1.1 0 1.9-.8 1.9-1.9 0-1-.7-1.8-1.7-1.8"/>',
    link: '<path d="M10.5 13.5a3.6 3.6 0 0 0 5.1 0l2.4-2.4a3.6 3.6 0 0 0-5.1-5.1l-1.2 1.2"/><path d="M13.5 10.5a3.6 3.6 0 0 0-5.1 0l-2.4 2.4a3.6 3.6 0 0 0 5.1 5.1l1.2-1.2"/>',
    eye: '<path d="M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12Z"/><circle cx="12" cy="12" r="3"/>',
    pencil: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M13.5 6.5 17.5 10.5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M6 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1"/>',
    gear: '<circle cx="12" cy="12" r="3.1"/><path d="M19.2 14.6a1.6 1.6 0 0 0 .32 1.77l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.05-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.47V21a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1.05-1.47 1.6 1.6 0 0 0-1.77.32l-.05.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.47-.97H3a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.47-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.05a1.9 1.9 0 1 1 2.7-2.7l.05.06a1.6 1.6 0 0 0 1.77.32H9a1.6 1.6 0 0 0 .97-1.47V3a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 .97 1.47 1.6 1.6 0 0 0 1.77-.32l.05-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.05a1.6 1.6 0 0 0-.32 1.77V9a1.6 1.6 0 0 0 1.47.97H21a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5.83Z"/>',
    strike: '<path d="M5 12h14"/><path d="M8.4 8.2A3.2 3.2 0 0 1 11.6 5h1.2a3 3 0 0 1 2.9 2.2"/><path d="M15.6 15.8A3.2 3.2 0 0 1 12.4 19h-1.2a3 3 0 0 1-2.9-2.2"/>',
    image: '<rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6"/><circle cx="9" cy="10" r="1.5"/><path d="M4.4 17.6 9.8 12l3.4 3.3 2.4-2.2 4 4"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path d="M3.5 9.4h17M3.5 14.5h17M9.6 4.5v15"/>',
    todo: '<rect x="3.6" y="4.6" width="16.8" height="14.8" rx="2.4"/><path d="M7.4 12.2l1.9 1.9 3.4-3.7"/><path d="M14.6 12.4h3.2"/>',
    emoji: '<circle cx="12" cy="12" r="8.6"/><path d="M8.6 14.2a4.2 4.2 0 0 0 6.8 0"/><circle cx="9.2" cy="9.8" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="9.8" r="1.1" fill="currentColor" stroke="none"/>',
    warn: '<path d="M12 3.8 20.4 18.2H3.6Z"/><path d="M12 9.6v3.4"/><circle cx="12" cy="15.9" r=".9" fill="currentColor" stroke="none"/>',
    comment: '<path d="M20.4 12.4a7.6 7.6 0 0 1-8.2 7.6 8.6 8.6 0 0 1-2.6-.5L4.4 21l1.5-4.6A7.6 7.6 0 0 1 4.2 12a7.6 7.6 0 0 1 8.2-7.6 7.6 7.6 0 0 1 8 8Z"/><path d="M8.6 11.8h6.8M8.6 14.6h4.4"/>',
    divider: '<path d="M4 12h16"/><path d="M7 7.4h10M7 16.6h10" opacity=".45"/>',
    eraser: '<path d="M8.6 20H20"/><path d="M15.3 4.7l4 4a1.5 1.5 0 0 1 0 2.2l-7.9 8H7.1L3.8 15.6a1.5 1.5 0 0 1 0-2.2l9.3-8.7a1.5 1.5 0 0 1 2.2 0Z"/><path d="M9.1 9.3l6.4 6.4"/>',
    globe: '<circle cx="12" cy="12" r="8.4"/><path d="M3.6 12h16.8"/><path d="M12 3.6c2.2 2.3 3.3 5.1 3.3 8.4s-1.1 6.1-3.3 8.4c-2.2-2.3-3.3-5.1-3.3-8.4S9.8 5.9 12 3.6Z"/>',
    share: '<circle cx="18" cy="5.4" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="18.6" r="2.6"/><path d="M8.3 10.7l7.4-4M8.3 13.3l7.4 4"/>',
    panel: '<rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6"/><path d="M9.4 4.6v14.8"/>',
    folder: '<path d="M3.6 7.4A2.2 2.2 0 0 1 5.8 5.2h3l1.7 2.2h7.7a2.2 2.2 0 0 1 2.2 2.2v7.2a2.2 2.2 0 0 1-2.2 2.2H5.8a2.2 2.2 0 0 1-2.2-2.2z"/>',
    lock: '<rect x="4.6" y="10.2" width="14.8" height="9.6" rx="2.4"/><path d="M8.4 10.2V7.9a3.6 3.6 0 0 1 7.2 0v2.3"/>',
    logout: '<path d="M14.6 4.6H6.8A1.8 1.8 0 0 0 5 6.4v11.2a1.8 1.8 0 0 0 1.8 1.8h7.8"/><path d="M18.6 12H9.8"/><path d="M15.6 8.6 19 12l-3.4 3.4"/>'
  };
  function icon(name, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 18) + '" height="' + (size || 18) +
      '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      (ICONS[name] || '') + '</svg>';
  }

  /* 品牌 logo：用户提供的蓝底环形 F 标，全彩 PNG 内联，不依赖外链/字体 */
  /* 悬浮按钮图标：原程序那枚 notebook-edit 字形，封面上镂空一个品牌 F */
var LOGO_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAodUlEQVR4nOW9eZBe13HY++tz7vJts69YBgCxECSgjYtIipK4aoml2Foo0pbj90p6fo5ddiVxWYrFLA4jO67IkpxEL5b96kWOK1HFsglJsaTYCilSFCRSlEiTIikSIgmAIIgBBrNitm+7957T+eN+32AfYMABqBd31ZCo+e5355zuPr13H2E5UJU7d2F23SUO4F1/qL3e8G7x/jZVvVqR9QIDqgqILPuu/+1AVURQmBR0VESeVGO+bTz33f8xmQG48161u+7EI6Jne8tZkXbPPWo++UnxAO/4g8Y2CcNfV7jDWDMiAt6BelDvV39v/z8CMQYxYCyognf+kMBXNE3/+IFPFPbCybg87ftn+uXN9zwU7P7krdk7PqFdMuz/JfAbNjJF1wTnnEdREST//t81zj8VVAFVRRHEWmtsDC7xdeDzetT8mwf+QObaOD3126ch7+Z7NNj9Sclu+5ReZyP/Z7ZgdqQ1BfUZikX+riP8HKCqCA4xQVgSXMPvcYn56LfvlsfauD3x8ZOQ2X7g1k+lHwwKwZ8LxC5xGYL96eH0s4rTFvyULBNVFGcjGyg0s0b2iw/dHX71VCIsrfbOe9XuuktcjnyzSx3GO3UiYl+bDYBpra6l7FCVc6NfwLSeyuWCovraEUVVnbFixeKzhr/zobvDr7ZxDS0C3Hmn2l27xN3+Wb3KWP+Yeqz3qoKYS7lYQRERRASnQjMF5zzqE1CIpY6VDD0rlyuZRiQaIyKYICKwQhTkRFHVJWF9KUFRb4yIGJx35roHPy4/auNcUJU778Is7KCcVfzjJjSXZ4m7hJyvGBFUDM5DM/X4LKVsFtnUXWW4E9Z2ZRQiYdtwSGcpIHNKWxRZY7BGcF5xznF0NuPIrKeZCgemDWPzhtGFTlIpYGxEHEJgAPX43Hy+NLtUdUFkrU/9i8GieXPHHqq77sUHd+7C7Nol7tZPu39VKJvLk0WXiUhwsRckKMYYMjVUE8W4RTrDBlcP17h+c8DWYcO2td0U4pAgigCLek/mPGG43PIU8IAhazaYnK2xd2yRF4/O8+NR2D8TM1MrY8IihchgxKP+4p8KEbEucVlUsZc31P+r/7nLfvzOXWoFVG7/t43LJIqeV1Wbr+TiKVxBEWNInNBopnSZWbb3L/JzV0dsXVNgsCemVCoBhiTNEa6qGCO5gSFCENjWu8i5WJdeDkCWeYIgPxm2rUhwJM0moxM1/nbfIrtfFJ6fKlPXbgqFgNB4/EUnhCqCiojTJLniwX9WOBCAKIH7x0HRhGnVZXDxuN8IOCy1WpP1xWmu35Fx83Zhx8Z+ypUOvFcQwbVcFo8SBgZjcocvCEzuAZKLD/WK+FzRChAEAWIDosACglNwPlfGYAiiEptHSmwe6ef9N9Z5/pU5/vrJUXYfKDPveigWAiwefy5Nf8EggqoLSiZMffSPQX5Tbv732h2kfo8JZI336lFWXfHmXG+pNj0lneFnti9y11vKrF/TDRLiPCRJBgJRaLEG8BlJkrJQT5mrprw0VmfvWMorxwxGWkyvkHltWXxCX1nZ1OcZ7InZsqZIZzGkoxIThAVaj5OmDmsNqmANCBnP7J3kG082+e5LFarSR7lg8M5dnNMgeGPE+EzHstDskNs+o78QRHwpazovsvpWjzWQOEOzNs/bRib55ds62L6pj8wZkswRGEGMITCgLuHI5AIvHK7z/OGUveOe8cWYY/WQqi/hiMBGp+zn+L/UZ+CbhJJRCer0FxtcPuTYsS5g65qYLWs7KZXLKLmYct5jjMGIEojjhYPH+H8fWOT7R9ZQKpcI5eKcBlX1QWxNlvBhue3T6Z8GheCjWcP51bV8FGssC3XPYDTBR25o8q6r+yiVKzRTl8tna1DvSJMGLx6a529+1OBvXwkZr3eQSRGxAYHNiWNMfpJyz/8sIHl0RMlFT+YgyzLENSgHDbb2Vrllu/LWHR0M95axYYFqIwVV4igksMLs3Bzf/NtZ/vLJmMlsiEoMzntW01pSVRcUrMka2Z/J7Z/JnjChvdqnzrNKdr+gqFgWq3VuGhnnV28vsXldD4k3ZJnDWkshMszNzvP9n8xy/49TfjLdyazroRCHhPY4spVcya5UHAi5PsnNCYNTSFIlS2qMlGfZOVTjjhs6uGJDFxIUTlD2higw7Nk/xufua/DssfWUiyHqV1MkqTehNT51T8ptn8mmjDF96nRViGxEcVh8Y5YPv3Gaj7xzDVFcIsk8RoQ0ywhIefjZKe59zPHcVC8u6KQQCYEo3vuLZInk/gZiSFyuczrkGDeMzPPht5a54rJ+mpkB9YgYwkCoLi7w2a9Ncv9Lg5TKHYiuEhEUxAre+2l5x2dVVVcnpGwEEm9w9Wl+9fpjfPi29UhYwDuPtQbRjD37J/jKD+s8eKCHNOilFIGov6Qeam4UCF4Niw3HQDDO+19f533X99Lf10MzcTjvCQOLz+rcu3uMLzzeT1DsxuBWLbQhYpDbP5P51bD7jUA9NQwFh/mtd8G12/txEhAYCANLmjT46vcO86UnihxNBukoBYheTJPvfECxRki9oVqr8cbeo/za7TFXbR+imeX6KQgDQpPx5d2H+X++101Y6sas1klAVW7/jHvVKDCiJM7Sbw7zex8wXLllTW7yZQ5UmZmZ5Y/vm+WBl4eIix1E1uP8pQsDnAtyr9xSSyDOJvjo9Qv8/M1r8RIhAkFgERy7HnqF//hwz6oS4VUrXSGX+TQm+M3bU67cMkzqFFWIAsuLL0/w239R5cFDG6lUOgiMazlaPx3Ih1zBO+8phh4tDvL5R4f49H8/Sq1WxRjbMgIsd968nl97yzRpbRaPXZUdvCqvV1C8WLLaLP/ophrX71xLo+kIAosROHh4it/7umc02UilqDjvOBvij0dCc4Scj5w1cjwop9r2eI/DSjnUK1jJ6OqqcO9zEZq9xD//cBEkxHuP9wEfvnWEwIzyx98XpNgFevY9nQ+8CgIoGEtaneM3bpzhQ7dsxKvFaC5XXzxwlH/51YyxbD2V2J+V69uxocwbkjQXWwFNrCxveytK6sNW5CQnXhwdd2OMHI96nvS9s/gRIoLHkHhDspCwrWuSG67oQLF453FOQTyJt9x16wipO8Qffd/S0VHBv4q8+AUTwBrDfC3lZzZPcsfb1+LVtmSp8PxLR7nnrzLG0vWUIr8U2zlpwy0CZh6SekqnnWVHX8qmAcOG7oSBzgB/gt9lzAk+rwjeO/aOC8fqAUaUeuLZcwSy1joSJ0zXK6iJl8horSU4xdVsa6I0g9jP0h3WefsVdT78tk7WDveTOo8RiCMhScGpp5lZPvDWIZ47Ms5DowU6i7al01YOF0QAI9DIhA3Fo/xft3WjprAUsRybmOFf//eUw+kI5TMiPz8hTWfxtQW6g3mu3tTkQ9cV2LahmzgutFDSjnKeIlYUvPfYwHI7J4gg55iZa5A6zc3hzLP7uSmeG80wkn9nshoyVQtzRxEAwQo4hf6OlJ+/Dq5YV2Kwfy1hVCDNPMbA+HSV7zw1zntvWEOpWMR7T6lU5p+8p5sDXxzjSDZCbPWCLLoLIIDisQTpNL/1M8L6Nf0sVJuUSzHNRo0/+uYsBxsb6Soq2SnIb3vI83XHcHSYj96Scf0VnQz1DoIJgTyEkBvFZxY/2irJcF5QJHeuAExAX2980rP/YLgHaKVfvVJvZtTqaZ4x0NwxMyI4VTpLIXGhhJI7aWnqQMAay5HJBT7zQJH909Pc/YF+MDHOK0MDvXzivQ0+/uUpnO3H4M+ZMj0VVkwAawzz1Sa/sHOWa65YTyNxhKHFaMZXHpngwZeH6eqwZKfIRSOQqkWas7xr4wy/9LYS2zatBWRJzAh58G5ZaMV7zgQnH5hWnYjkhBUDxWJEsXj2V7cTZNI6MYqQaZOHX2hS7t7I/Xur7PzBBB+8aQON1JGJ8Pot/Xxg5yH+27MVKqUYXeExWJEZakSppcK2znH+wc292CDO4/QGfrhnnC88WqFSKbWsneMgAqk3hM1xPn7LDPf8wlo2bxiikTic8/mml/m7uZfcsnSWeU5afyv/EUzrve13q+aBtcx50syRpBnOa56IUT0u+Vqxp2Ic8PTeKb7xXIVCZAiLHXzhkZifvDTeSvQoxkb8wk29bOmYoJFKyzJbAU7P/9FcfJhklruucfT3dZN5T6EQcmxunj95MCMN+zGcbJYJilNDlIzzO+9p8p4bN5ERY0SIQ5uHKE5AUJZ5GklG6nJEea9kXnFO8XoCsi4ARECQVqbM5GZv67PMeZI0I80yvCrFOODoxDR/9KAjDQcweALxzMsQn/9WlTRpEFhLtZHQ19vFXddC1lyAFQaUz5sARoRqw/OWkWPc+qZ+Mpf/Dp9x35OzvDg/QDEEf6r9bixZfZbfuGmRt1+1Hufz+HubS6HFmXnwkiAwFKKA0BoCazBGCI0D10A0wZq8akJbnLpaoQzv8wyb80IxCnjl8Di/c+8cLy6uoxDmIROvUIoNT06s4d7dYxgccRjgvPDua/t52/opqg2HWe44nwLnrQM8hoKf4a4bipQrHWQuT2a8eGCKv3iiRKFYQk9xtIyBxXrKOzdOcNub1tBMwFpPvZFQLuYKUyHnSGByeo6DEw28gvOKoBw91uSFMYdTQyDKTTsKXLu9hyCMyQWFXRJRplU/lOeKaYmTfJ3tsHZb+S6VqGhOeWMMIgYrKY8+c5g/+Y6yv7aJSiwnmZjqHYVSmV1Plbh26wTbLxvOEzs25v3XWJ74H/N4eoDzc9DOiwBGoNp03LJhjjdtW5sjRwTRjPuebjCVrqMryrmnDYKSeUuvGeOut5QJ4iLGKIG1lIoRIkKSZoimTM7VefCZBb72tGW83pl7w5r/3Uw7yCi0uF755ovzXLPmCJsHDJiA0Hrec003g70V0haiRIQoTyrg3HHR41sUNyKoEVLniawBlKzZoJkk/OXDM/y3Jzrw8QDl2J9m3ytCaJQZ1899Tx9i5xaHttLoV2/vZ+sjkzw330MpPL/TeV4EUDGYbJZ37gwwNiZzSmCFfQenuf+FIqViiD+F+8UY6tUGd72xxpWbN5F5IVyqZsi14+z8Il/41hRPjBY52hgkjItEJZY0rQKBHC+qygu2evnBeDePHvUs1hq8d9sYHaWAILA0m7nJGQbw5PNH2XOowVu2l0idMjWXcNlQkUo5XkroqyqTjZSnX1rkwedhfF4YrQ8RlstEOLw/Mwd77ykWIh7aV+LvvTTFzq1r8AqFQon3vkF47qFFiCqneeEXRAARpZnClu45rtrak3OmEVQzvvZ4jelkPZ3lM3G/oSeY5d1X9aASIK3q7La4qFerfOqvZvne4Y10lkMqZUXVoadsWjU/zEsUwVEpCrWG8qGdE9x9x1psVMqT+kAUWY6MH+P3v5FxsDrEl380R6bCQlJisJQQBOkJZq+QZJ6peg+Z7SIIhLgAqMMvGwbJT8FU0st394yyc6tHNa/CuHZrieEfzDLlKoRy7hzHeRDAkDYbXH9lSldXibRVczMxOc8jByIKhTNwvwjNpuOGdXU2rV2HCgTW5haN84hmfOvJKR49PEB/V4jL2tx2bpkpQCMz9Adj/PLtnYRxGa9KEOTvxyX8xfeOMdrYyEB3wFxaRAxEZZh0oM1T95d/FqtH8a0g4LnX4dUTF2K+ty/gzpl5erq7WKwlDPV3cNPWRb70bEpcCs4ZojiHFaR4Fcp2gbdsL6PaEiHqeXjPAhONbkJ7BiqL4J1j67BFbEDb2FNVAmuYX6zxtaeEqFBeefmHsWSNRe54U4Ohvi68b3u0+ccL1SbPjcfEUUDmHIE4LA71jlAckT35JxSHet+KO53/OlSFOICDiz089sIc1uR6R0zITVfGVMwCmbYci+W2s9yHItDMYENnjc1ryiRZ7mq7rMkj+0CD0hmrFOSkf7UrmpWsFafZf7TBgbkuouAMZutyixWlmSqXd0/x3uv6yPS4zZ2HMJRXJpscmi8TBe1qamkRWJbC3Cf9vKqovkdticdfylCfYq0BMVy+voMtvVWSlHOapOcggMGlTa7ZkNLZUcQ5j3eOg0cX2T9TIgplRU6RtYY0afD1v62RmAqGFYZxxeKSOrdentLd2ZEXVrU2aI0QWMuhySZ1F6/IFr9QUK9EUcCzR4uMTy9gjZCkjlKpwJVDjixLOVep1bKfqgoRdV43EoMEhGFAITI8+kKVyUaZ0CyvZLR1BNtPeK8EUcRgR+7ArSQVLSipg8F4lusu78BrXvvpvZJmHqdKrVbloec9BIXzskBeLSgQWpioFvjJwZwAuQ8ibF9rCbRxzhN2VgLklgx0hVUuGy7Ckhz3vDBuUFtYEi5ng3aion1IVD0ilsuGQnApsoLjL0ZoJo5rR+ps29BL5vPQRDum471narbOvqmAMDAXHK5YGQgGJZEi+45msFRtIWwZLlAJaq2I8NnXcvYTIJA5Zbgjpb+72PIslbmFGgemhNCaVn396aCq2DDg2dGMpFEnaym5KMxl9o1XdjFcmqfhOO/glSA4l7BxIMTYaAnBhTikVIiIAksY5FV0lxJUFRPEvDBuaNRrGBG8wnBvgZHOOmmmy4rDs58AMWRZxtYBR6kU47zHGuHodIOpWkRgz14l6FUphIanx7v4/nPTRIHBe78U++nrqfDz1zTwjTkcFiPLn4V2hmtdcYa3bi+01pd/ciLMLKQsNAOsnM5zRnI9YVZZOagqUWDYPxUweaxOYPO9lIsRg5U0j/Yus7tl+EUwvsHWoQDIOdcYZd/RJnNpqcVpZ3uxYPBkQS9/8UNHltRRDM7nBbHeG+66eR0f2DGNq83QbNZJvDmrSmiLn9cPN9i4phN/ShFf28p68qUmc66DwCiCLNk+xhjqmWGumlCtZ8siZKWgCIGFY0mJibk0/52CCUJG+sJz6rqzEiAPamX0duS19kJeffziWAamwLnsW69QjGHPzAB/+Z3DRDYFMdQbecg305Bf+Xtr+C//t/Dbt0wzGE6QOTllre3EIag6OoqCsXmCJQzsUvNF/l/HSxMZXgp4BIfBY0jVslitcUXHKL9y7Rg/u+UgZDVWkwgCZBowNZ974/lJN2xZE4Emy/6ts3jCeV1P0aT0VMLjv/VKM12BdeE9YaHCnz7ex0LjIHe8tY+Bvi4yZ3DOE0UxI8NFNvZZfvTSYf7mYO+SAjVicBhohSIkq/HGDQGIRZ2CPWFTLXHUU/J0MEXs8gipVyGWJj93bZ07buyjq6uDo+PT/PCLVWa1TCCrU4cqKJkU2T8xC+TR19b2z8WnZyaAAKmHgbjGUHcnANYKtWrKgZkIGwQtM2/5xWtLFGmhhy8+U2T3vgne/6Y53vGmbjpKMYhQXUj5wrcm2D26llJs8/caS72RUJQqxgjNJly/7hg37hwkyRzhKXnL/IQYPvLOdfzsm6vUGkmu+CTPam0YHsERkKSelycd80kBG6/M811+n63wS3oyxnvLUAqaeO1oP3Xad5eNBanmIdv2JtPMU03yJMn5Gnl5ntZRLsUcyTbwuYcXue/ZcXpLuVJebAY8c2yEOI4JjaOZWdLaMd634xjvu64CYhGBdf3DlEtFfCsqeiqICJ2VIp2V05O+aZanPaNQ2HOoQdX10ikXVsWwHAgedY4kU6LAsmGwSE+hwaSH8AyGAZxPOPqEb7Vzrhe0NK9E1hNXKuyrV3CLObcYYygX8jDCYtNwWWmUj96S8tbXr6FQLHIq55hzLGCp87SVoddWEiYOhCf2jHHvU2XKxWh1h4yoYq3llWOWRpIiprB0Kl51NHQ1IY+/eOKgVdCW+42AodbMuKwwyj3vK7Jt0zrqzTxhn3P78bLF5d/fVtqypBcUiEPL/oNH+Xf3OapmgOIqtx4pOQHGFiIazYxKRc7ppLbhkhKgDSdWNxgjLNYdt40c4mM/20Ol0kW94Vojdo63pp4b+bmoUXJjQYwQBRYjyvP7x/jUX6e83BihHHsu1oQdQbHWEK7AG3xNCNCGPNpqWBcf5h/eXqGnp4daI8MaIY7aSzu/gJ/IcU9b1ZE2Ew6OL/DwnkW+9GSJBdlAOdaLgnxpidiO2FOIVobS15QAYJB0jo/c6tmwboDUKaWCYXZugVfGmkDO+f09ZboqpWVOgXJ0ao6JmTrGCEePpTy+P+Hx0RITjWGiQomCXDzOR4Qsy7hiKCWKI3wrn51XfizPPMsSoF3k1IY8HLQ6ppugZAqddoHrt3cCwsL8HI88d4yvPy28MlfACiw0Mj5ywwS//DMb8SonxVXyxjrPnpdmuOerdRazIsZA3XXhTJEoCimVFPVuRXmHCwM9zTyemU9opAazTKnQWQkgAs1USLOcgl4htIZylOEbithz+hjnWG7elDfnurj/R5PcsrPJH/71Io+MDhEVOwhjcAZ8VmWgYypf0+mrJLTCgYkmY8kQXR0FnIeC5ARWf/6pzlcDuR8i5E2msmSJvTyZMt3soFLhrAn+MxJAEQIDc2mFifkmm8hj+cVCyMbuhGePOYjMq6MArahp3MF/fizj60/NcjjdREdngGiehk9Sw2WVSa7f3pHv6NQ9SN4HPFPVvOxctdXw17ZBLkFWhnZ1UsJQJxyfVtQOVl5gPgDAqVBr5MjInGKCgM5yiHq/olj+cmDxEPdwVC+jGNkTxIWQZLC+2zPYWznNj8xHDQj1RsJ3XhBMUEDPwzu/GKAKAU0GO9tkz//v3Jm93xNhmYQMqImYnPeAb23O8rqRiEDrqxJDgba/5AnFnTy/RwTNmmwZFDAWf4ZeQgEmZ5vM1sPWCViVJa0I8tpX6IyaDPe0Q+W5f/OTI1mrQeQCEjJ5/1fMgYkMcAQ2P1qbh0L64gXy8vnV2/GJBF2K/5em+NnruvAanLWHf3SqzrFmnM+aeA24X0RIMmVDd5Mt6zqPZ/98xsyiQ8QstYOcCc5KgHatzf4pw/x8nTAweK/0dsYMd+Ui6WJNFRJjSJopN2xKGB7owvmTy6TatTbepTy2P8Pb0qoyw4rWKkKWpmwfyvPdSZaHWManq7w4GROFdtmegbPrAFWCQBhfjJhbTPKuEq9UykWuGM7HvlysCZaKYLXOG0bayaCTZWnbPJ6dr/L4wYAgjF+zAbIeIdIqV661gMX7fCTDviM1JhoVQrv8yVwmISMEArNJiSPH0qVXiAm5YtgTUeMijBbKZaqHzmCRbWvzyKY9IRShqmSt3qd9h6scaxYJX71BdsFrTR30F+vs2FBq+Ul5WfaLYxmJFs6Z8z5HXZCSUOSxvXVc1sSr4rzy5ss7Gems0kjP7emtFMQIjWbGWzbW2bimKy87P8XBaQkgnh7N/Qhrzm1tXAwQyf2kjT1N+rqKZJknjkLQjL0TBrHxOcMoy7OweoIw5olDAYu1JnFoqTdTerpK3LCpSZom5yw8Whnk3TRlneaOGyqYIIJT8r8ieQFWs1Fj/9GUILCXqATlDCAGyarcuAUKxbxwzRg4PLHAnvGY+DwK15bFnleIAjg0V2bvoQWgVYdpI27ZUaBsFlfVxTdGqDcybtpc5YpNva2Y+ulrUu/Y/cwMjx3uphidvTzmYkJuqcFQYZa3XtlB0sr1C57vP7/IZP3c8h/OWZybN53V6OChPQ1Ql49wUbh8pJPLuhZoZudf27M8aN6Fo7O896qYtJU3PhMEgefRfY6qdp2zo/5igRhDs9Hklm0pawa7l5TQ5NQc33haCOISqm7Zd8B59Iip98RxlI8Sm5onCPKpV3GhwLt3gmtWWY1BW8bkXvc1a+e58rIzc3+7a+bhpyd55OVOOormjF34FxsEJfXCYDTNz11bQUyACMSB8OT+BfbPdlEIzy9weW4CIERWGa32svvHs4h6ktSRZsK7r+llW/cMjVRelTJud1L2yji/fEuRYqG41Ml4yoNAxu7nasy57hb3X3owxtBoJNyytcbGdd04n08JyLKEh37iIDi/7hg4zy5JVY8tVPja04bpY/Ot2vuMjo4yd1ytuOYir2ben7GW+YU6H3hDjSs2D+VTS06IO6sqSerw3vPiy9M8frhMudhqyLjEICiJF3rtJO96Y4nM5+uwRnhm/xyPjXZRjM15pzzPkwBCIYAD8/089MwsYWAIg4A0g9vf1MMN6yapNvwFlYRbA9V6xk3rj/CBGwfxajBwkpOXpyQNabPOf/1ulfFkkMBcrNlyy4MYS7Ne4/+8PmXnlmGS1OVOqkv4yuNNGrKyk3newlvVERYrfPVJmJo+hm0VRpXLFX7pbQUKfiZv5luBKLIGaqlhTXSE33pvB709ncc71jlee9pMHWEg7Hl5jkcPdVMuvDbcn09lUbZ3TfCeN/fiNC/RiQLDU3tn+MErHZQKZkWTU1ZAACEOlIPVQb7+w2lwKcYIHuGq7YN86A1zTM0skPrW5NtlfFOR/MguJoY+jvA77wsZGuynkWRLZSequjRWwHtlfHKaz30rIw16yBtOLy33C/mQkjCb5ldvDejo6ETI227VNfnyYwkN041ZoVW2IvNFvSculrj3qQo/3j+11JDgvOGutw/ysZunGLRHmKvno4qXhq22fozkCixxlvlayrbSQX7vg5Y3bB2imbil+QuQEyCPNxl81uDz3zzG3oU1LetiJateHTDWsFhr8IGds1y3Y5B20XNghf/5+DgPH+zORx6v0C5YGQEQQuOZZ5Avfq+OSxstYiudHWV+6Z2b+IO7Qm5Ze5C0Nsti3ecDlMSiYqmlhlqtytpojPdvH+Pf/R+dvH7bIM0sH9KdK9pWoMEriMFqk//4jTHuf3k9HcXwNRE91sB8Ha4dOMIv3tyHmIi2Uzo+OcN/+q7BFDrhPOz+U+GCpiaKEZq1BX7t+knuumUEsSHWyFIDd71WY/9Ylb96vMbjr8TMNUPiwLOxq8k7dzhufl0Hg/2dQJB3ORpZmmTSdt0zB8VY+MbDr/DZ7/QQlbpgVafXnh9YA9XEsD46xO9/qMCmdX0kmSMKAtK0zu/95VG+c3gj5YJcUNXFhZWleE9Q6OTPflhlQ/9h3nbVprz/ywqZ82AiXrelxM5NTQ4cmWNyrklXOWDz2j6iuECaaW7tyPFRZCIQWNOq4xSKUco3HjnCv/9OJ0HhtUb+KL/7wZAtGwZynaSC+oR7d4/z4MFhOiv2gufGXRAB8lC1oxmt4T986yAbh6YYWTuAa9nDmVEaSQYEbB4ZZPNIztVJlpe3t9Qsqu0pifmYmrb979M6n7/vCF9+th8pdGNk9abVni9YA7XEsC48xO9+MOTyTbnJ6bxSLhju+8EoX3ism47y6UNKVgIXHEPwKhQC5ahbz6e/Psv4xDSqkKSOKAyIo4A4NC3RktfKWzneKuSyfGhStZHgnGJEMb7JwdFx7vnSEb749DpsoTtvsr6kyG9ZaE3D2vAQn7orXkJ+5jzFOOC5fUf5k++GmEIPwqs7ma96cm5e25nxlsED/Pb7+ujr6yWwZ19QazrMyeAa/GDPDPf9uMlzYxGjjSE6igH+Eoud9kUTi/WMLeVR7v77MTu2DJNm+YiFUsHy/IFx/sWXUyb9CIXg1Rf5rsLoYsUaw0It5bqBA/yLOwYY6O9dKqptg/Oe8Zkq6hzeZ62SDXhlKuPBZ2s8crCLRe2lGBtCq5fc2rEGMjU0aovctnGcX393F0ODfTST3DIrFwOe3XuEe/7KM+FHKIarU+q4SsO7W0SoZ1zX/zK/9fc7GR4cWKoSllYB1ee+/BPufz7GxJ0UrCPzMJtWcKZCqWCxciku0jkZRBTEUm04Sn6SX7mxzh1vW0MQFVpjbUDE8ezecX73G8q4W08pPPMs1JWD6iqOr8+bLRbrGW/ue4lPvK+HtWsGlxQzQL3R5MGnpvnTR0JGawNUShCbPNh3qYd558WzhkYGrrnAbZdN86HrInZsHsCYkDwVJ/gs4eFnxvjcgwHTuo7iqiE///urfIFDawp5I2V75RV+/faIa3auJ+8Q0lbO1DB69Bh//r15HtxbZt73EMchkQUu8jj79mRfj6GRgEtrrC3N8vNXN/m5GwaJi+WlOE5ujTW497tH+JNHupBiH5FZpfUpxy9wuBhXmBgjVJvCgBnlH74t4fZr12CDQn57hs0bs63JePrFKb75oxpPHi4wWuvBhKX8pjtZrWsHdalZDwyZh3rTE+oCO/tneftWx82v62LdcB+L9RRVTzHOm9BfOTzB//fAArsP5SP3DatZYX38CpNAVZ8Sw1WaD6RdFfBeqUTKnK7n3z4ww4HJw/zizf309HSROkiyPIH6hsuHeeN2z9T0At98YoLvv2TZN1NmLithgog4sgRnuLynPYDvRDipRqk13NUr1DNwWQauQX9hkRs3Nnn7NuWtO3qodOQzkNLMEwaGOAxp1Gs88NRR/sujAQfrGymXQvDLT9BaKaiiYlBVfeqiXmO1pOCqDa7sHuP9Vylvf10f3d1dNFOHqhIGAc47AvEkScLew1X2jTse35/y47GI+bRIohHGHh9LHATmpNxD7si1LvxBUJegPqNkEzZ2V7liyPOmTRGXrwlZ11/EBhGpF1z7ahWBQDwT0/P8p/uneeDAAMQ9FAJd9RuUAE66xuriX+SWK+dGKvhkntf3TXPXdcKbr+ijUulAFar1BGsNcRS0EKu4tMn4TI3nR2scGG+ydyK//hCUsfmYahpgTd6MHRhlTaVOaHOBtXkAekrKjg1ltq8vUyrF0BphXK2nresQDaE1iHgOjk7xN0/M8e29RY40hygWwlUWOSfAqRe5Adz+GfcfwrL5JxfzKsNcFhvqiWLSWbb3HOOD11pueWM/hWIBsEv1pnnyXTBLeQWPS9OWiarMLjSXQhrOK1Fo6e2Ml6YymsACuReeZK2YvR5XrtLKLU9OL/DNJ+b4Hz8OGK31ExUKRFZbcZ2LZZFpFpZtkFb95x78p/Y3hUt8macRUMmtEEnn2Nl/jLdvdbzxshKXralQKpdpNzmkWR4dXWo7bcn9IDBLhNLWhRHtqes50t3xUkrJ21TzvadMHavy9P55frAv4cdHSxxc7CEuFImsohftCq02nH6ZpyzdpP1p99lCxXwsWXQZF/062+N3CDcSxac1uoJF1nfWuXErXLs5Zt1AiVIhJC60m7VPl4yqtGqHcvPSLFVR+NbzSpY0eGV8kZ8cqvH4SxnPjceM1yqkUiaOQqLgUiB+acFZVLFBY9H/4UO/bT9+571qX/MLnduiKfOQZKBZnZIsMtLVYE2X5/JBTyGybOiTvNrAQxQcH23jW5Oz2pBmntEZpdpU5uvKixOWfVMRs0kJZ0pEkV26qe+SIR4424XOAj8dV5rnl/gAYnAqpFmrC9I1QZWSqWJbYWmb98K1dnbCJsmjrjVfxmNBTG7Ohvl3LvWFccfXtdyV5i1YEkWfSj8YFMwudRjv9BJebX7yknNrSE6y6fX4x2eG1m6snPDQqjh0Fw6q6owVKxafNfydD90dfrWN6xOWnMPN92iw+5OS5UQI/lwgdonLEOzFVMznB7qkh5dbyKXsjlweVFGcjWyg0Mwa2S8+dHf41TaO20+dttL2A7d9Sq+zkf8zWzA70prmTU+KvWhtMf+7QG62OcQEYUlwDb/HJeaj375bHjsV+XAG02L3JyW7+Z6Hgm/fLY/puLnRNf1njdV6WLKBCawo6lXV5cWPr1Vh/k8TqNLCiaLeBFbCkg2M1bpr+s/quLkxR/5DpyEfljmr99yj5pOfzGvs3vEHjW0Shr+ucIexZkQkv9pdPa9Zb9ZPC4gxiAHTmiLpnT8k8BVN0z9+4BOFvXAyLk/7/rJvV5U7d2HaCuNdf6i93vBu8f42Vb1akfUCA7mX+XdNNKnmA5mYFHRURJ5UY75tPPfd/zGZgZZhcyd+udLx/wUGwh8+eHsLawAAAABJRU5ErkJggg==';
  var NOTE_F_MASK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAAB/CAIAAAComF1QAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAA57SURBVHhe7Z19SJXnG8elKAyHURhJURiGsXAkG4tEcSRBAzHCMIpiM4qfsU0mRWOjZoRyaDQGYehcFG251g9nr2dm5Qtr02bOl0rT0nKnF/MlNTPfUtvv67kun99R85znOee5n3Oec87nDzlHfe77vr7f677u+z4+x+Pz2mH+9WxYBXvxGuAorMLUDA4OXr9+PTEx8ebNm/ytMXC58w3o6Oior6/HEAsLC69evZqXl3f27Nmc8eTm5uKbFy9ezM/PLygoKC4u/uOPPyorK3Hh48ePX758yW05A1ZhEpLuYOXKlXPmzKHHQHIClztqAA3CDqA7xnf48OFPPvlk/fr1kZGR7733XlhY2PLly0NCQpaYCQoKogfBwcFLly5dtmxZaGgofuf9998PDw+Pjo7GhVu2bNm1a1dWVtbvv//+4MGD3t5e7kBDWIsxJOlJd+Dj4zNt2jR6DCQbcK12BgwPDz979gwaSbqvWrVqxowZGJzjoB14gzYzMjKMRmNVVVVtbe2dO3fu3r3b2NhoMpnQdV9f39AYI2Z4ZA7DWpgZGBjABCXpeXDjkZwgDxwygPu3iqR7TU1Nenp6QkICdJ8+fToPRwCIcOHChZhPq1evXrdu3ccff/zVV199//3358+fR4lDobt27RrK1/3799va2uCKKk6QIKQ+ZioPZWrIBgzMTgO4W6uQ9JLub7/9NnfuPJCYBoPh559//vXXX8+dO3flypWSkpLq6mosJCiJnZ2dPT09/f39qCFKZwkuQbCXL1+Woz4BD1B45RqAPuirHCA9FkaS3hV0n8zs2bOxtGA5iYiIWLt27UcffbR///4TJ05gtT969Cgcwmp/48YNmiUQdyon8CPMoRcvXpSWlu7bt2/RokXcgQxoEsgygHuTAaRHBqHgHDhwwDWlnwyE8PX1hRaQDwvJ1q1bjxw5AhssnWhoaIAZlmBpwR4Muh86dCg+Ph57B25OCejahgGsqzygPkmPmT7atG4JCAiAE9hlYXLExMRgIcF2K24SsbGx0H3u3Ll2L2lqGoDJiI3ghx9+OGvWLG7eiy1sGMDSyqCpqQkz0b5p6Omw2ONhXeUB9bH+cHNelMIqKtnkWFJXV5eUlMRtebEDFlI52JlB/Q0bNnBDXuyD5VQI1MeGx6u+CrCiCoH627ZtU+uVHI+GFVUC0v/rr7/2bjcdZzSDWVTZQP28vDxFZ24vU+Hn56fYgKqqqrCwMG7Ai2MEBgYqMwDH3eTkZF9fX27AiwOghu/Zs0eBAVC/vLx83rx53IAXx0D6o5zINQCl32QyLV68mK/24jBRUVGvXr2SawDS/+rVq0L/kuVRIP0zMzMhrCwDvOmvOkj/vr4+aCvLAG/6q4uU/kCWAS9evDAYDHy1F8fA3j8tLY3SH9g2gF728ff35wa8OAaKT2NjI4srxwCk/6FDh/hqL44RGhpaXFzMypqxbcCjR4+86a8KQUFBZ86cmfB3FxsG4LdH797y4jBQ/9SpU93d3azsGDYM0KD+LFiwYO3atXFxcVu2bElISNi+fft/zOzYsWPbGFu3bt20adP69eujo6P1+EoUxvxG9YENA8TVn7feeguCJiUl5eTk1NTU1Jmpr6+/e/cuPQB4cOfOHfpaW1t769atzz77jK/XDwizvLycBZ2ENQPE1R+YCukfPnyIGUYgO8Dz58+7xui04JmZgoICfa1GlGS3b98eGhpiTSdhzQBcVlZWxo2px9KlS41GI7R+acbSAMDyjzcANDQ06Cv9IX1VVRUCsaI+sGbAwMDA5cuXuT2VgPoXLlyA7r29vZYGgAkGANbejI7SPz4+HnUV1du69IQ1A3BaO3v2LLeqEjgEkvpTGfDGKvTkyRPXv/UoJCSEpL9375500LWJNQOgEZrj5lXi4sWL/f39lgYASwMAy2+GDPj7778/+OADbkJVIiMjMSlRrPm5ciTdUXBI+pGREfk3WdmYAbm5udyPSqD6wwC0bOkBGQDIAMtJAMSl/3fffVddXQ13i4qKUBizs7MzMjL27t27bt26xYsXT/Xi46xZs7BvxpCOHTuWl5dnqbsEKygDG2tAfn4+d6sSv/32GwxQNAkqKysFpf/p06fb2tpoklFfHR0d//zzD3q8dOnSkSNHoPLnn3+emJi400xycrLBYMCOvqKi4unTp6/MoNAPm2HtlaQ/sGYAWi8tLeXBqgQSjQygScDyW50EmDTz58/n61Xlzz//tFSfQNc0BhoPftpuBvtgPKXBIzWnUh+wfPKwZgDaUv0ckJqaSjEAy0lA0QIKHpAcqD9ffPEFX6wqOHjfv39/gvpgggE9PT00QgwVSYNhQ/3BwcGpDFCU/sCaAcBkMqn7VgvUVkyCxsbG5uZmSwMABUzBA5oE169fX7VqFV+sKlR/SHSJCeoDGptM9QELJxsbBiBBkCk8ZJUIDQ1NSEhISUkpKSmBDRQh4IjHeyAo/QHqD6s+hk31wWT1AWuvPP2BDQPQE2TiIasK9hibN28mGyhODtrCABzio6Ki+AJViYuLQ/1h4c1wl/LUB6y9Y+kPbBgAVK9ClpANU3mAczg26fyrqoK9TUtLC2tvkfu3bt3CPgfbSir9pD4ZAPUnpz8Lb8aO9Ae2DRBRhSwhDyYYACCHuPoDlbGPJPWxw/nrr7/wHUzH6OhojAePCdrgi1Mf2DYAXSJDtZ8E4uoPwF4eKzB0P3PmDGwm3aUY8ZiQbLCuPmCxlGPbAKDZJEA+YoNUV1eHo5C4+gNwgiXdFy5cyN96E5IN8IAMIPUBC2+GZbILWQbAf6H3BaFlGADdcbjHKT84ODggIAAnfnE9KgLDyMjIQElk7VUqPoQsAwDOgbGxsYIKESIk3fm565GUlIRJoLr6QK4BoieBiyNNAhbejOPqA7kGAJoEHusBJgHWbdbeDOviGAoMQJcNDQ0xMTGe6QFVIZIesCgOo8AAgI7Ly8tXrFjBg/IkLKuQKsWHUGYAceXKFc/0QKpCLIQa2GMAgAceuB5kZ2fjsMISqISdBoDq6mqP8uCdd95pamri4NXDfgOwMYUHu3fvDgkJ8QQbqP5w8OphvwEAHvT19Uk28EjdFBH1BzhkAAEbent7sUUzGo2j/wbQHRFUf4AKBkiQDUVFRUgWN3NCUPoDNQ0gsEsjJ86fP8/D1zlz584VlP5AfQOI5ubmJUuWcAQ658KFC1jqODC1EWLA8PDw7du3efg6B+lvMpk4MAEIMQDLsnvUH39/fyxpCIcDE4AQA9yj/uBwc/z48YGBAY5KDOob4B71B+qnp6d3dXWp+LrbG1HfgFfCbiXSDD8/v3379mmgPlDfgKGhocrKSnF3UQgFw0bxhPrt7e0cj2CErAGtra2ffvopx6QrIiIiTp8+DfXVfc3ZCkIM0GkVWrNmjfQ3L45EPEIM0F0VgvTnzp0j9TkGrRBiANBFFYLuBw8eJOnFnXWtI8oAl50EOFvFxMRIureZP8eHB+0MRBkAaBLAAys24EezZ8/mJwIINLN8+fLY2NiUlJScnJyysrIHDx44XXcJgQagnpIHkg2AdKHHkB4/Gv0gG2FERUXl5+dfu3atqqrq6dOnmJc8OJdBoAEAHuAoL9kAJN1BWlqaQeR/Qps5cybaxxhwntLgSGUfYg0gyAbJCejeb36zFUoBlkFWSwCLFi3Ky8vjQbgqWhggQU5QHUBKnjp1iqUSQ3h4eEVFBXXtsmhqgCUmk2n79u0slRgSEhK6urq4P1fFaQaITn9fX98ff/yRO3NhnGMANiTJyckslRh0UX+AcwwoLi4WfR+RLuoPcIIB7e3tO3fuZJ3EoJf6A5xggAbpHx0dXVNTw/25NloboEH6g9TUVEH3UamO1gaUlJS8++67rJMYAgMDCwsLuT+XR1MDuru7N23axDoJQ0f1B2hqQFFRkQafuKqj+gO0M6CpqWnjxo0skjAiIiIqKyu5Sz2gnQGiX3gg9JX+QCMDCgoKNPjwvZkzZ5aWlnKXOkG4Aa9fvy4rKxP3f08sQf2pra3ljnWCWANGRkZaWlpWr149TZM/DmdnZ/f393PfOkGgAVC/tbV1//792ryFT4/pDyYa8Pz5cwjHTxwDu36oz/KIR4/pD9gA6A4qKioOHDiAr/TUESewFVH9/05bISgoqL6+nvvWFT6S7oB2imvWrKGn5IQdNpD6gYGBpI4GZGZmYqjcva7wkXSfDDkBGxS9RaSrqwvqa/mJz/pNf8AxWAE2yPQAJbi5uRnqC73VZzL6TX/AMVgnLCysuLh4qlvJzDfdvO7t7cUhaOPGjRp/1nx4eLjQN9GJhsOwyfz587Oysu7du2d5cxlJ//jx40uXLqFYBQQE8G9rSH5+vh43PxIchhzgAY5U33777YkTJ3755Zf/mjl58mR8fPyyZcsc+RAKu0H646DHoegTjkSPoNbpPf0BB6NHDh482NPTw3HoFg5Gd+CQ0draihWI49AtHI++mDFjxg8//DAg+C3U2sAh6Qiojx0XNv5ukP6Ao9IROGNj4+8e6gOOSi9AfaPR6DbqAw5MFyxYsCA3N5cH7i5wbK6Pv79/SkoKj9qN4PBcHFJfv6+4WYEjdHESExM7Ozt5yO7F6IGeo3RVoP6TJ094vG6Hj/UPUXEu2PIbDAY3Vh/4pKenC32vut2Q+o8ePeKRuik+g4ODqampruYBdpyZmZlurz7wwaGmo6Pjyy+/dJ3FAOrTp97yGN2aUQPIA3EfW6eIzZs337hxw0PUB2wAePjwodM9+Oabb1paWjAYHp0H8H8DADzIyspyyr/8xHpbWFjoHi/xK2KcAaC7u9toNIp+G5fE9OnTY2NjIT0Sf3h4mAflSUw0AGBfVFpaunfvXqE2kPQ//fTTzZs3XfDf+GjGGwwgJBsiIyPnzZvHsjkM6Z6WluaVnpjSAAI21NfXHz58GDYEBwfb54Sfn19QUFB4eDjs9Oo+jn///R+cJL+tGsFKvAAAAABJRU5ErkJggg==';
  var NOTE_ICON = '<svg class="sj-fab-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<defs><mask id="sjFabCut" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">' +
    '<rect width="24" height="24" fill="#fff"/>' +
    '<image href="' + NOTE_F_MASK + '" x="8.2" y="11.3" width="5.6" height="5.56" preserveAspectRatio="xMidYMid meet"/>' +
    '</mask></defs>' +
    '<path mask="url(#sjFabCut)" d="M21.04 13.13C21.18 13.13 21.31 13.19 21.42 13.3L22.7 14.58C22.92 14.79 22.92 15.14 22.7 15.35L21.7 16.35L19.65 14.3L20.65 13.3C20.76 13.19 20.9 13.13 21.04 13.13M19.07 14.88L21.12 16.93L15.06 23H13V20.94L19.07 14.88M3 7V5H5V4C5 2.89 5.9 2 7 2H13V9L15.5 7.5L18 9V2H19C20.05 2 21 2.95 21 4V10L11 20V22H7C5.95 22 5 21.05 5 20V19H3V17H5V13H3V11H5V7H3M5 7H7V5H5V7M5 11V13H7V11H5M5 17V19H7V17H5Z"/></svg>';
  /* ================= 样式 ================= */
  var CSS = [
    ':root{--sj-radius:18px;--sj-accent:#7c9cff;--sj-accent-2:#9d7cff;}',
    // 玻璃磨砂底：半透明 + 背景模糊。深色主题压暗一点、模糊浅一点
    '.sj-dark,.sj-light{--sj-bg:rgba(22,25,40,.60);--sj-bg-solid:#171a27;--sj-surface:rgba(255,255,255,.055);',
    '--sj-glass:blur(26px) saturate(160%);--sj-surface-2:rgba(255,255,255,.09);--sj-border:rgba(255,255,255,.11);--sj-border-2:rgba(255,255,255,.2);',
    '--sj-text:#eef1fa;--sj-text-2:rgba(238,241,250,.62);--sj-text-3:rgba(238,241,250,.38);--sj-shadow:0 24px 70px rgba(3,6,20,.5);',
    '--sj-blog-bg:rgba(124,156,255,.18);--sj-blog-fg:#b9c8ff;--sj-veil:rgba(12,15,28,.74);}',
    // 浅色主题：白玻璃，模糊更重，透着外面的亮色
    '.sj-light{--sj-bg:rgba(255,255,255,.72);--sj-bg-solid:#fff;--sj-glass:blur(30px) saturate(190%);--sj-surface:rgba(16,22,45,.045);',
    '--sj-surface-2:rgba(16,22,45,.075);--sj-border:rgba(16,22,45,.1);--sj-border-2:rgba(16,22,45,.18);',
    '--sj-text:#182033;--sj-text-2:rgba(24,32,51,.62);--sj-text-3:rgba(24,32,51,.38);--sj-shadow:0 24px 70px rgba(20,26,60,.18);',
    '--sj-blog-bg:rgba(70,105,255,.12);--sj-blog-fg:#3b56c9;--sj-veil:rgba(255,255,255,.66);}',

    '#sj-note-fab{position:fixed;right:' + CFG.right + 'px;bottom:' + CFG.bottom + 'px;width:70px;height:70px;display:flex;',
    'align-items:center;justify-content:center;cursor:pointer;z-index:9998;border:0;background:none;outline:none;',
    'filter:drop-shadow(0 0 10px rgba(255,255,255,.3));transition:transform .25s ease;}',
    '#sj-note-fab:hover{transform:scale(1.08);}',
    '#sj-note-fab .sj-fab-icon{width:54px;height:54px;color:#fff;filter:drop-shadow(0 2px 4px rgba(0,0,0,.2));',
    'animation:sjFloat 3s ease-in-out infinite;transform-origin:center;}',
    '#sj-note-fab:hover .sj-fab-icon{animation-play-state:paused;}',
    '@keyframes sjFloat{0%{transform:translateY(0) rotate(0)}25%{transform:translateY(-5px) rotate(-5deg)}',
    '50%{transform:translateY(0) rotate(0)}75%{transform:translateY(-3px) rotate(3deg)}100%{transform:translateY(0) rotate(0)}}',

    '#sj-note-mask{position:fixed;inset:0;z-index:9998;display:none;background:rgba(6,9,22,.42);',
    'backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);}',
    '#sj-note-mask.sj-open{display:block;}',
    '#sj-note-panel{position:fixed;z-index:9999;left:50%;top:50%;transform:translate(-50%,-50%) scale(.97);',
    'width:min(1220px,95vw);height:min(820px,90vh);display:none;flex-direction:column;overflow:hidden;',
    'background:var(--sj-bg);color:var(--sj-text);border:1px solid var(--sj-border);border-radius:var(--sj-radius);',
    'box-shadow:var(--sj-shadow);backdrop-filter:var(--sj-glass);-webkit-backdrop-filter:var(--sj-glass);',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    'font-size:14px;line-height:1.6;opacity:0;transition:opacity .18s ease,transform .18s ease;}',
    '#sj-note-panel.sj-open{display:flex;}',
    '#sj-note-panel.sj-in{opacity:1;transform:translate(-50%,-50%) scale(1);}',
    // 自定义背景：图片铺在面板上，再盖一层主题色的半透明纱，文字照样看得清
    '#sj-note-panel.sj-has-bg{background-image:linear-gradient(var(--sj-veil),var(--sj-veil)),var(--sj-bg-img);',
    'background-size:cover;background-position:center;background-repeat:no-repeat;}',

    /* 独立版：整页就是程序 */
    '#sj-note-root.sj-standalone #sj-note-fab,',
    '#sj-note-root.sj-standalone #sj-note-mask{display:none !important;}',
    // 独立版整页：给面板底下铺一层主题底色 + 两团色光，玻璃才有东西可磨
    '#sj-note-root.sj-standalone{min-height:100vh;background:linear-gradient(160deg,#f3f6ff,#fbfcff 42%,#edf2ff);}',
    '.sj-dark#sj-note-root.sj-standalone{min-height:100vh;background:linear-gradient(160deg,#0b1020,#141a2c 46%,#0a0e1a);}',
    '#sj-note-root.sj-standalone::before{content:"";position:fixed;inset:-18%;z-index:0;pointer-events:none;',
    'background:radial-gradient(58% 48% at 12% 6%,rgba(124,156,255,.55),transparent 70%),',
    'radial-gradient(52% 44% at 88% 84%,rgba(157,124,255,.48),transparent 72%),',
    'radial-gradient(42% 38% at 72% 8%,rgba(96,214,255,.30),transparent 70%);filter:blur(46px);}',
    // 浅色底下光斑压一档，免得白玻璃透出来发脏
    '.sj-light#sj-note-root.sj-standalone::before{opacity:.72;}',
    '#sj-note-root.sj-standalone #sj-note-panel{width:100vw;height:100vh;height:100dvh;max-height:none;left:0;top:0;',
    'transform:none;border:0;border-radius:0;box-shadow:none;}',
    '#sj-note-root.sj-standalone #sj-note-panel.sj-in{transform:none;}',
    '#sj-note-root.sj-standalone #sj-note-panel .sj-head{border-radius:0;}',
    '#sj-note-root.sj-standalone #sj-close-btn{display:none;}',

    '.sj-head{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--sj-border);flex:0 0 auto;}',
    '.sj-logo{width:38px;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;',
    'background:transparent;flex:0 0 auto;overflow:hidden;}',
    '.sj-title{font-size:15px;font-weight:600;letter-spacing:.3px;}',
    '.sj-sub{font-size:11.5px;color:var(--sj-text-3);margin-top:1px;}',
    '.sj-head .sj-spacer{flex:1 1 auto;}',
    // 登录后用户按钮只留人像图标（图标即下拉入口）
    // 登录后头像下拉：称呼/外观/密码/概览 + 退出登录，玻璃磨砂跟面板同一套变量
    '.sj-user-pop{position:fixed;z-index:10060;min-width:150px;padding:6px;border-radius:14px;display:none;',
    'background:var(--sj-bg);color:var(--sj-text);border:1px solid var(--sj-border);box-shadow:var(--sj-shadow);',
    'backdrop-filter:var(--sj-glass);-webkit-backdrop-filter:var(--sj-glass);',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
    '.sj-user-pop.sj-open{display:block;}',
    '.sj-user-pop::before{content:"";position:absolute;top:-5px;left:calc(var(--sj-arrow-x,150px) - 4.5px);width:9px;height:9px;transform:rotate(45deg);',
    'background:var(--sj-bg);border-left:1px solid var(--sj-border);border-top:1px solid var(--sj-border);border-radius:2px 0 0 0;pointer-events:none;}',
    '.sj-user-item{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;height:34px;padding:0 10px;',
    'border:0;border-radius:9px;background:none;color:var(--sj-text);font-size:13px;font-family:inherit;cursor:pointer;text-align:left;',
    'transition:background-color .13s,color .13s;}',
    '.sj-user-item:hover,.sj-user-item:focus-visible{background:var(--sj-surface-2);outline:0;}',
    '.sj-user-lead{display:flex;align-items:center;gap:9px;min-width:0;}',
    '.sj-user-lead svg{width:14px;height:14px;flex:0 0 auto;color:var(--sj-text-2);}',
    '.sj-user-item > svg{width:12px;height:12px;flex:0 0 auto;color:var(--sj-text-3);transform:rotate(180deg);}',
    '.sj-user-sep{height:1px;background:var(--sj-border);margin:5px 6px;}',
    '.sj-user-item.sj-user-out{color:#e5484d;font-weight:600;}',
    '.sj-user-item.sj-user-out .sj-user-lead svg{color:currentColor;}',
    '.sj-user-item.sj-user-out:hover,.sj-user-item.sj-user-out:focus-visible{background:rgba(229,72,77,.12);color:#e5484d;}',
    '.sj-dark .sj-user-item.sj-user-out{color:#ff7379;}',
    '.sj-dark .sj-user-item.sj-user-out:hover,.sj-dark .sj-user-item.sj-user-out:focus-visible{background:rgba(255,115,121,.16);color:#ff7379;}',
    '.sj-blog{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:9px;',
    'text-decoration:none;font-size:12.5px;font-weight:600;letter-spacing:.2px;background:var(--sj-blog-bg);',
    'color:var(--sj-blog-fg);border:1px solid transparent;transition:transform .15s,filter .15s;white-space:nowrap;}',
    '.sj-blog:hover{transform:translateY(-1px);filter:brightness(1.12);color:var(--sj-blog-fg);}',
    '.sj-blog svg{width:15px;height:15px;flex:0 0 auto;}',
    '.sj-blog .sj-blog-cn{display:none;}',
    '.sj-blog .sj-blog-en{display:inline;}',
    '.sj-subline{display:flex;align-items:center;gap:8px;margin-top:2px;}',
    '.sj-blog.sj-blog-sm{display:inline-flex;height:20px;padding:0 8px;gap:4px;border-radius:6px;font-size:11px;font-weight:500;}',
    '.sj-blog.sj-blog-sm svg{width:12px;height:12px;}',
    '.sj-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 11px;border-radius:9px;border:1px solid var(--sj-border);',
    'background:var(--sj-surface);color:var(--sj-text-2);font-size:12.5px;cursor:pointer;transition:background-color .15s,border-color .15s,color .15s;white-space:nowrap;}',
    '.sj-btn:hover{background:var(--sj-surface-2);color:var(--sj-text);border-color:var(--sj-border-2);}',
    '.sj-btn.sj-primary{background:linear-gradient(135deg,var(--sj-accent),var(--sj-accent-2));color:#fff;border-color:transparent;}',
    '.sj-btn.sj-primary:hover{filter:brightness(1.08);}',
    '.sj-btn.sj-icon-only{width:32px;padding:0;justify-content:center;}',
    '.sj-btn[disabled]{opacity:.45;cursor:not-allowed;}',
    /* 登录后小人换成绿色线条：一眼看出现在是在线状态 */
    '#sj-login-btn.sj-authed{color:#1fa76a;}',
    '#sj-login-btn.sj-authed:hover{color:#17915b;}',
    '.sj-dark #sj-login-btn.sj-authed{color:#4ed394;}',
    '.sj-dark #sj-login-btn.sj-authed:hover{color:#69e0a8;}',

    '.sj-body{display:flex;min-height:0;flex:1 1 auto;}',
    '.sj-side{width:252px;flex:0 0 252px;border-right:1px solid var(--sj-border);display:flex;flex-direction:column;min-height:0;position:relative;}',
    '.sj-side-close{display:none;}',
    '.sj-side-scrim{display:none;}',
    '#sj-note-panel.sj-noside .sj-side{display:none;}',
    '.sj-side-head{padding:12px;display:flex;flex-direction:column;gap:8px;flex:0 0 auto;}',
    '.sj-side-top{display:flex;align-items:center;gap:8px;}',
    '.sj-side-top .sj-search{flex:1 1 auto;min-width:0;}',
    '.sj-side-top .sj-side-fold{flex:0 0 auto;}',
    /* 侧栏收起后：左边缘透明的小箭头，浮在页面上（无底色、无边框） */
    '.sj-side-unfold{display:none !important;}',
    '#sj-note-panel.sj-noside .sj-side-unfold{display:inline-flex !important;',
    'position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:70;margin:0;',
    'width:22px;height:56px;padding:0;',
    'border:0;border-radius:0;background:transparent;box-shadow:none;color:#4f6fe0;opacity:.30;',
    'transition:width .16s ease,color .16s ease,background .16s ease,box-shadow .16s ease,opacity .16s ease;}',
    '#sj-note-panel.sj-noside .sj-side-unfold:hover{width:28px;color:#2f49c8;background:transparent;opacity:1;',
    'box-shadow:none;}',
    '.sj-dark #sj-note-panel.sj-noside .sj-side-unfold{background:transparent;color:#9db4ff;box-shadow:none;}',
    '.sj-dark #sj-note-panel.sj-noside .sj-side-unfold:hover{background:transparent;color:#d3ddff;box-shadow:none;}',
    /* 顶栏新建：一个加号，点开选新建笔记 / 新建文件夹 */
    '.sj-newmenu-wrap{position:relative;display:flex;}',
    '.sj-newmenu-btn{background:linear-gradient(135deg,var(--sj-accent),var(--sj-accent-2)) !important;',
    'border-color:transparent !important;color:#fff !important;box-shadow:0 2px 8px rgba(79,111,224,.30);}',
    '.sj-newmenu-btn:hover{filter:brightness(1.07);}',
    '.sj-newmenu-btn.sj-on{filter:brightness(.94);}',
    '.sj-newmenu{position:absolute;top:calc(100% + 8px);right:0;min-width:160px;padding:5px;border-radius:11px;',
    'background:var(--sj-bg-solid);border:1px solid var(--sj-border);box-shadow:0 14px 34px rgba(16,22,45,.20);',
    'display:flex;flex-direction:column;gap:2px;z-index:10002;}',
    '.sj-newmenu[hidden]{display:none;}',
    '.sj-newmenu-item{display:flex;align-items:center;gap:8px;width:100%;padding:9px 10px;border:0;border-radius:8px;',
    'background:none;color:var(--sj-text);font-size:12.5px;font-family:inherit;cursor:pointer;text-align:left;white-space:nowrap;}',
    '.sj-newmenu-item:hover{background:var(--sj-surface-2);}',
    '.sj-newmenu-item svg{flex:0 0 auto;opacity:.85;}',
    '.sj-search{display:flex;align-items:center;gap:7px;height:32px;padding:0 9px;border-radius:9px;background:var(--sj-surface);',
    'border:1px solid var(--sj-border);color:var(--sj-text-3);}',
    '.sj-search input{flex:1;border:0;outline:0;background:none;color:var(--sj-text);font-size:12.5px;font-family:inherit;}',
    '.sj-search input::placeholder{color:var(--sj-text-3);}',
    // 滚动容器统一加固：iOS 惯性、明确允许纵向手势、滚到头不带动整页
    '.sj-list{flex:1 1 auto;overflow-y:auto;padding:4px 8px 12px;',
    '-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;}',
    '.sj-item{padding:6px 9px;border-radius:9px;cursor:pointer;border:1px solid transparent;',
    'transition:background-color .13s,border-color .13s;margin-bottom:2px;}',
    '.sj-item:hover{background:var(--sj-surface);}',
    '.sj-item.sj-active{background:var(--sj-surface-2);border-color:var(--sj-border-2);}',
    '.sj-item[draggable="true"]{cursor:grab;}',
    '.sj-item.sj-dragging{opacity:.45;cursor:grabbing;background:var(--sj-surface-2);}',
    '.sj-folder.sj-dragging{opacity:.45;}',
    '.sj-folder.sj-drop-before{box-shadow:inset 0 2px 0 var(--sj-accent,#7c9cff);}',
    '.sj-folder.sj-drop-after{box-shadow:inset 0 -2px 0 var(--sj-accent,#7c9cff);}',
    '.sj-folder-head[draggable="true"]{cursor:grab;}',
    '.sj-item,.sj-folder-head{-webkit-touch-callout:none;}',
    '.sj-folder-new{flex:0 0 auto;margin-top:0;height:34px;padding:0 12px;font-size:12.5px;justify-content:center;white-space:nowrap;color:var(--sj-text-2);background:none;border:1px dashed var(--sj-border-2);}',
    '.sj-folder-new:hover{color:var(--sj-text);border-color:var(--sj-accent);}',
    '.sj-folder{margin:2px 0;}',
    '.sj-folder-head{display:flex;align-items:center;gap:5px;height:30px;padding:0 6px;border-radius:8px;cursor:pointer;color:var(--sj-text-2);font-size:12.5px;user-select:none;}',
    '.sj-folder-head:hover{background:var(--sj-surface);color:var(--sj-text);}',
    '.sj-folder-head.sj-drop-into{background:rgba(124,156,255,.22);color:var(--sj-text);box-shadow:inset 0 0 0 1px var(--sj-accent);}',
    '.sj-folder-arrow{width:10px;font-size:10px;opacity:.8;flex:0 0 auto;}',
    '.sj-folder-icon{display:inline-flex;flex:0 0 auto;opacity:.9;}',
    '.sj-folder-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}',
    '.sj-folder-count{flex:0 0 auto;font-size:11px;color:var(--sj-text-3);}',
    '.sj-folder-more{flex:0 0 auto;width:20px;height:20px;line-height:1;border:0;background:none;color:var(--sj-text-3);cursor:pointer;border-radius:5px;font-size:14px;opacity:0;transition:opacity .15s;}',
    '.sj-folder-head:hover .sj-folder-more{opacity:1;}',
    '.sj-folder-more:hover{background:var(--sj-surface-2);color:var(--sj-text);}',
    // 触屏没有 hover：⋯ 常显，不然手机上没法进「新建子文件夹 / 新建笔记」菜单
    '@media (hover: none){.sj-folder-more{opacity:.55;}}',
    '@media (hover: none){.sj-folder-more:active{background:var(--sj-surface-2);color:var(--sj-text);}}',
    '.sj-folder-body{padding-left:10px;}',
    '.sj-folder-body .sj-item{margin-left:2px;}',
    '.sj-folder-empty{font-size:11.5px;color:var(--sj-text-3);padding:6px 8px 8px;}',
    '.sj-loose{margin-top:6px;}',
    '.sj-loose-head{display:flex;align-items:center;gap:5px;height:26px;padding:0 6px;font-size:12px;color:var(--sj-text-3);}',
    '.sj-loose.sj-drop-into .sj-loose-head{color:var(--sj-text);}',
    '.sj-folder-tag{flex:0 0 auto;max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;padding:1px 5px;border-radius:5px;background:var(--sj-surface-2);color:var(--sj-text-3);}',
    '#sj-pop .sj-folder-menu{padding:4px;display:flex;flex-direction:column;gap:2px;}',
    '#sj-pop .sj-folder-menu button{display:flex;align-items:center;gap:6px;padding:7px 10px;border:0;border-radius:7px;background:none;color:var(--sj-text);font-size:12.5px;cursor:pointer;text-align:left;}',
    '#sj-pop .sj-folder-menu button:hover{background:var(--sj-surface-2);}',
    '.sj-item.sj-drop-before{box-shadow:inset 0 2px 0 var(--sj-accent,#4c8bf5);}',
    '.sj-item.sj-drop-after{box-shadow:inset 0 -2px 0 var(--sj-accent,#4c8bf5);}',
    '.sj-item-head{display:flex;align-items:center;gap:6px;}',
    '.sj-item-title{flex:1 1 auto;min-width:0;font-size:13px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.sj-share-tag{flex:0 0 auto;font-size:10px;line-height:1;padding:2px 4px;border-radius:5px;',
    '  color:var(--sj-accent,#7c9cff);background:color-mix(in srgb, currentColor 16%, transparent);',
    '  border:1px solid color-mix(in srgb, currentColor 32%, transparent);white-space:nowrap;}',
    '.sj-btn.sj-shared{color:var(--sj-accent,#7c9cff);background:color-mix(in srgb, currentColor 14%, transparent);',
    '  border-color:color-mix(in srgb, currentColor 30%, transparent);}',
    '.sj-item-meta{display:flex;justify-content:space-between;gap:8px;font-size:10.5px;color:var(--sj-text-3);margin-top:1px;line-height:1.35;}',
    '.sj-meta-right{display:inline-flex;align-items:center;gap:5px;flex:0 0 auto;}',
    '.sj-item-ex{font-size:11.5px;color:var(--sj-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;}',
    // 条目不再显示正文摘要，但保留该类以防外部注入的旧样式引用（不再渲染）
    '.sj-list-tip{position:fixed;z-index:10005;max-width:300px;padding:7px 10px;border-radius:9px;background:var(--sj-bg-solid);',
    'color:var(--sj-text);border:1px solid var(--sj-border);box-shadow:var(--sj-shadow);font-size:12.5px;line-height:1.55;',
    'pointer-events:none;opacity:0;transition:opacity .12s;word-break:break-word;}',
    '.sj-list-tip.sj-on{opacity:1;}',
    '.sj-empty{padding:26px 14px;text-align:center;color:var(--sj-text-3);font-size:12px;line-height:1.9;}',

    '.sj-main{flex:1 1 auto;display:flex;flex-direction:column;min-width:0;min-height:0;}',
    '.sj-back{display:inline-flex;}',
    '.sj-title-row{display:flex;align-items:center;gap:8px;padding:12px 16px 8px;flex:0 0 auto;}',
    '#sj-note-title{flex:1;border:0;outline:0;background:none;color:var(--sj-text);font-size:17px;font-weight:600;font-family:inherit;}',
    '#sj-note-title::placeholder{color:var(--sj-text-3);font-weight:500;}',
    '.sj-toolbar{display:flex;align-items:center;gap:2px;padding:0 12px 8px;flex-wrap:wrap;flex:0 0 auto;}',
    '.sj-tool{width:28px;height:28px;display:flex;align-items:center;justify-content:center;border-radius:8px;border:0;',
    'background:none;color:var(--sj-text-2);cursor:pointer;transition:background-color .13s,color .13s;}',
    '.sj-tool:hover{background:var(--sj-surface-2);color:var(--sj-text);}',
    '.sj-toolbar .sj-div{width:1px;height:16px;background:var(--sj-border);margin:0 4px;}',
    '.sj-seg{margin-left:auto;display:flex;background:var(--sj-surface);border:1px solid var(--sj-border);border-radius:9px;padding:2px;flex:0 0 auto;}',
    '.sj-seg button{height:26px;padding:0 10px;border:0;background:none;color:var(--sj-text-2);font-size:12px;border-radius:7px;cursor:pointer;',
    'display:flex;align-items:center;gap:5px;font-family:inherit;}',
    '.sj-seg button.sj-on{background:var(--sj-surface-2);color:var(--sj-text);}',
    '.sj-seg button.sj-exit{background:rgba(255,176,32,.15);color:#f0b447;}',
    '.sj-light .sj-seg button.sj-exit{color:#8a5c07;}',

    '.sj-edit-wrap{flex:1 1 auto;min-height:0;display:flex;padding:0 16px 10px;gap:0;}',
    // 纸：只包正文（底色层 + 文字框）。不编辑时它不产生盒子，让位给预览
    '.sj-paper{display:contents;}',
    /* 编辑态：写字的地方变成一张更白的纸，带淡边框和轻投影，跟预览区分 */
    // 编辑态：文字框跟着内容长高，由外层这块自己滚。
    // 手机上直接滑 textarea 内部经常被系统手势吃掉，看着就是「编辑区滑不动」
    // 滚动条要落在纸右边那条留白里，所以滚的是外层，纸是里面单独一层
    '.sj-body.sj-editing .sj-edit-wrap{display:block;overflow-y:auto;overflow-x:hidden;touch-action:pan-y;',
    '-webkit-overflow-scrolling:touch;overscroll-behavior:contain;position:relative;',
    'padding:0 14px 10px 0;margin:0 12px 2px 0;scrollbar-width:thin;scrollbar-color:rgba(120,132,158,.38) transparent;}',
    /* 侧栏收起时左侧补回留白，别贴窗口边 */
    '#sj-note-panel.sj-noside .sj-body.sj-editing .sj-edit-wrap{padding-left:14px;margin-left:12px;}',
    '.sj-body.sj-editing .sj-edit-wrap::-webkit-scrollbar{width:10px;}',
    '.sj-body.sj-editing .sj-edit-wrap::-webkit-scrollbar-track{background:transparent;}',
    '.sj-body.sj-editing .sj-edit-wrap::-webkit-scrollbar-thumb{background:rgba(120,132,158,.38);border-radius:5px;}',
    '.sj-body.sj-editing .sj-edit-wrap::-webkit-scrollbar-thumb:hover{background:rgba(120,132,158,.6);}',
    // 代码块底色层：垫在文字框下面，排版和文字框一模一样，只在代码块那几行铺色
    '.sj-hl{position:absolute;z-index:0;pointer-events:none;overflow:hidden;color:transparent;',
    'font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:13.5px;line-height:1.75;',
    'padding:6px 0;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;display:none;}',
    // 行块默认直角，只有整块的第一行/最后一行收圆角：左右两侧是一条直线，不会一行一行断开
    '.sj-hl>div{min-height:1.75em;border-radius:0;}',
    '.sj-hl>div.sj-hl-top{border-top-left-radius:5px;border-top-right-radius:5px;}',
    '.sj-hl>div.sj-hl-bot{border-bottom-left-radius:5px;border-bottom-right-radius:5px;}',
    // 平时不铺底色；点到哪一块，那一块整块加深（不再加左侧竖条）
    '.sj-hl>div.sj-hl-ons{background:rgba(108,140,255,.20);}',
    '.sj-dark .sj-hl>div.sj-hl-ons{background:rgba(124,156,255,.26);}',
    // 预览态这张纸不产生盒子，底色层如果还亮着会按面板坐标漂出一块色斑：非编辑态一律收掉
    '.sj-body:not(.sj-editing) .sj-hl{display:none !important;}',
    '.sj-body.sj-editing #sj-note-input{display:block;width:100%;height:auto;min-height:1.75em;overflow:hidden;',
    'touch-action:pan-y;-webkit-user-select:text;position:relative;z-index:1;}',
    // 分块视图下原文字框只当数据源，别再占地方
    '#sj-note-input[hidden]{display:none !important;}',
    '.sj-body.sj-editing .sj-paper{display:block;position:relative;box-sizing:border-box;min-height:calc(100% - 10px);',
    'background:#fff;border:1px solid rgba(124,156,255,.42);border-left-width:0;',
    'border-radius:0 12px 12px 0;padding:8px 14px 6px;box-shadow:0 2px 12px rgba(16,22,45,.07);}',
    /* 侧栏收起后纸两侧都有留白，四角恢复圆角、左边补回边框 */
    '#sj-note-panel.sj-noside .sj-body.sj-editing .sj-paper{border-left-width:1px;border-radius:12px;}',
    '.sj-body.sj-editing #sj-note-title{background:#fff;border:1px solid rgba(124,156,255,.42);border-radius:9px;',
    'padding:4px 10px;box-shadow:0 1px 4px rgba(16,22,45,.05);}',
    '.sj-body.sj-editing .sj-foot{opacity:.72;}',
    '.sj-dark.sj-body.sj-editing .sj-paper{background:rgba(255,255,255,.05);border-color:rgba(124,156,255,.34);',
    'box-shadow:0 2px 10px rgba(0,0,0,.28);}',
    '.sj-dark.sj-body.sj-editing #sj-note-title{background:rgba(255,255,255,.06);border-color:rgba(124,156,255,.34);}',
    /* 没打开笔记时的引导卡 */
    '.sj-blank{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;padding:30px 10px;}',
    '.sj-blank[hidden]{display:none;}',
    /* 登录后的欢迎页：问候 + 快捷键 + 最近编辑 */
    '.sj-wel{align-items:stretch;justify-content:flex-start;gap:0;text-align:left;padding:26px 22px 18px;max-width:1000px;',
    'margin:0 auto;width:100%;box-sizing:border-box;}',
    '.sj-wel-head{display:flex;align-items:center;gap:12px;}',
    /* 欢迎页头像位：未登录用品牌标；登录后用名字首字（原样式） */
    '.sj-wel-ava{width:44px;height:44px;flex:0 0 auto;border-radius:14px;',
    'background:url("' + LOGO_IMG + '") center/contain no-repeat;',
    'box-shadow:0 4px 12px rgba(67,139,253,.28);}',
    '.sj-wel-ava.sj-wel-ava-txt{display:flex;align-items:center;justify-content:center;',
    'background:linear-gradient(135deg,rgba(124,156,255,.9),rgba(124,156,255,.55));',
    'color:#fff;font-size:18px;font-weight:600;box-shadow:none;}',
    '.sj-wel-hi{font-size:15.5px;font-weight:600;color:var(--sj-text);line-height:1.4;}',
    '.sj-wel-sub{margin-top:3px;font-size:12px;color:var(--sj-text-3);}',
    '.sj-wel-acts{display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;}',
    '.sj-wel-btn{display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 13px;border-radius:9px;cursor:pointer;',
    'border:1px solid var(--sj-border);background:var(--sj-surface-2);color:var(--sj-text);font-size:12.5px;font-family:inherit;}',
    '.sj-wel-btn:hover{border-color:rgba(124,156,255,.55);}',
    '.sj-wel-btn.sj-wel-primary{background:rgba(124,156,255,.16);border-color:rgba(124,156,255,.44);color:var(--sj-text);font-weight:600;}',
    '.sj-wel-primary:hover{background:rgba(124,156,255,.26);}',
    '.sj-wel-recent{margin-top:22px;min-height:0;}',
    '.sj-wel-recent[hidden]{display:none;}',
    '.sj-wel-title{font-size:11.5px;color:var(--sj-text-3);letter-spacing:.4px;margin-bottom:7px;}',
    '.sj-wel-list{display:flex;flex-direction:column;gap:2px;max-height:270px;overflow-y:auto;',
    '-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;}',
    '.sj-wel-row{display:flex;align-items:center;gap:9px;padding:8px 9px;border-radius:8px;cursor:pointer;border:0;',
    'background:none;color:var(--sj-text);font-family:inherit;text-align:left;width:100%;}',
    '.sj-wel-row:hover{background:var(--sj-surface-2);}',
    '.sj-wel-row b{font-size:13px;font-weight:500;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.sj-wel-row em{font-style:normal;font-size:11px;color:var(--sj-text-3);flex:0 0 auto;}',
    '.sj-wel-row i{font-style:normal;font-size:10.5px;color:var(--sj-text-3);flex:0 0 auto;',
    'border:1px solid var(--sj-border);border-radius:5px;padding:1px 5px;}',
    '.sj-wel-local{margin-top:14px;padding:9px 11px;border-radius:9px;font-size:11.5px;line-height:1.65;',
    'background:rgba(230,160,40,.10);border:1px solid rgba(230,160,40,.34);color:var(--sj-text-2);}',
    '.sj-wel-local[hidden]{display:none;}',
    '.sj-wel-local b{font-weight:600;color:#a9761a;margin-right:6px;}',
    '.sj-wel .sj-blank-new{margin-top:0;}',
    // 欢迎页上摆着「还没打开笔记」的标题框和一排禁用按钮太乱：整行收起，手机只留返回
    '.sj-body.sj-no-note .sj-title-row{display:none;}',
    '.sj-body.sj-mv.sj-no-note .sj-title-row{display:flex;}',
    '.sj-body.sj-mv.sj-no-note .sj-title-row #sj-note-title,',
    '.sj-body.sj-mv.sj-no-note .sj-title-row .sj-seg,',
    '.sj-body.sj-mv.sj-no-note .sj-title-row #sj-save-btn,',
    '.sj-body.sj-mv.sj-no-note .sj-title-row #sj-share-btn,',
    '.sj-body.sj-mv.sj-no-note .sj-title-row #sj-del-btn{display:none;}',
    '.sj-blank-new{margin-top:4px;display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 14px;',
    'border:1px solid rgba(124,156,255,.45);border-radius:9px;background:rgba(124,156,255,.14);color:var(--sj-text);',
    'font-size:12.5px;font-family:inherit;cursor:pointer;}',
    '.sj-blank-new:hover{background:rgba(124,156,255,.24);}',
    /* 工具栏里的文字型工具（符号） */
    '.sj-tool.sj-tool-txt{font-size:15px;font-weight:600;line-height:1;}',
    '.sj-tool.sj-tool-u{font-size:13px;font-weight:600;font-family:inherit;text-decoration:underline;text-underline-offset:2px;}',
    '.sj-tool .sj-aa{font-size:13px;font-weight:700;line-height:1;font-family:inherit;padding-bottom:2px;border-bottom:3px solid #e5484d;}',
    '.sj-tool .sj-aa.sj-aa-bg{border-bottom:0;background:#ffe58f;color:#5c4400;border-radius:3px;padding:1px 3px;}',
    '.sj-tool.sj-tool-hd{width:auto;padding:0 6px;gap:1px;font-size:12.5px;font-family:inherit;}',
    '.sj-tool.sj-tool-hd b{font-weight:700;}',
    '.sj-tool.sj-tool-hd i{font-style:normal;font-size:9px;color:var(--sj-text-3);margin-top:2px;}',
    '#sj-pop .sj-hd-list{display:flex;flex-direction:column;gap:2px;min-width:150px;}',
    '#sj-pop .sj-hd-list button{text-align:left;padding:7px 10px;border:0;background:none;border-radius:7px;cursor:pointer;',
    'color:var(--sj-text);font-family:inherit;}',
    '#sj-pop .sj-hd-list button:hover{background:var(--sj-surface-2);}',
    '#sj-pop .sj-hd-list button[data-h="1"]{font-size:17px;font-weight:700;}',
    '#sj-pop .sj-hd-list button[data-h="2"]{font-size:15px;font-weight:600;}',
    '#sj-pop .sj-hd-list button[data-h="3"]{font-size:13.5px;font-weight:600;}',
    '#sj-pop .sj-hd-list button[data-h="0"]{font-size:12.5px;color:var(--sj-text-2);}',
    '#sj-pop .sj-pk{display:flex;flex-direction:column;gap:7px;margin:6px 2px 2px;padding-top:7px;border-top:1px solid var(--sj-border);}',
    '#sj-pop .sj-pk-sv{position:relative;height:88px;border-radius:8px;cursor:crosshair;touch-action:none;}',
    '#sj-pop .sj-pk-sv .sj-pk-c{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;',
    'border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);pointer-events:none;}',
    '#sj-pop .sj-pk-hue{position:relative;height:12px;border-radius:999px;cursor:pointer;touch-action:none;',
    'background:linear-gradient(to right,#f00 0%,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,#f00 100%);}',
    '#sj-pop .sj-pk-hue .sj-pk-h{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;',
    'border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.3);pointer-events:none;}',
    '#sj-pop .sj-pk-row{display:flex;align-items:center;gap:7px;}',
    '#sj-pop .sj-pk-chip{width:26px;height:26px;flex:0 0 auto;border-radius:7px;border:1px solid var(--sj-border);}',
    '#sj-pop .sj-pk-hex{flex:1;min-width:0;padding:5px 8px;border:1px solid var(--sj-border);border-radius:7px;',
    'background:var(--sj-surface-2);color:var(--sj-text);font-size:12.5px;font-family:ui-monospace,SFMono-Regular,monospace;outline:0;}',
    '#sj-pop .sj-pk-hex:focus{border-color:var(--sj-accent);}',
    '#sj-pop .sj-pk-ok{flex:0 0 auto;padding:6px 10px;border:0;border-radius:7px;background:var(--sj-accent);color:#fff;',
    'font-size:12.5px;font-family:inherit;cursor:pointer;}',
    '#sj-pop .sj-pk-ok:hover{filter:brightness(1.06);}',
    '#sj-pop .sj-pk-top{justify-content:center;padding:0 0 1px;}',
    '#sj-pop .sj-pk-sample{padding:4px 12px;border-radius:6px;font-size:13px;font-weight:600;',
    'background:var(--sj-surface-2);text-align:center;}',
    '#sj-pop .sj-symbol-grid{display:grid;grid-template-columns:repeat(8,1fr);gap:2px;max-height:232px;overflow-y:auto;}',
    '#sj-pop .sj-symbol-grid button{font-size:16px;line-height:1;padding:6px 0;border:0;background:none;border-radius:6px;',
    'cursor:pointer;color:var(--sj-text);}',
    '#sj-pop .sj-symbol-grid button:hover{background:var(--sj-surface-2);}',
    '.sj-btn:disabled,.sj-seg button:disabled{opacity:.4;cursor:default;}',
    '#sj-pop{position:fixed;z-index:10003;display:none;padding:8px;box-sizing:border-box;border-radius:12px;background:var(--sj-bg-solid);',
    'border:1px solid var(--sj-border);box-shadow:var(--sj-shadow);max-width:calc(100vw - 16px);}',
    /* 小屏上弹层自己可以上下滚，别把「插入网页」那种长表单顶出屏幕 */
    '#sj-pop.sj-open{display:block;max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px);',
    'overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;}',
    '#sj-pop .sj-ecat-head{display:flex;align-items:center;justify-content:space-between;gap:8px;',
    'padding:0 2px 6px;margin-bottom:4px;border-bottom:1px solid var(--sj-border);position:relative;}',
    '#sj-pop .sj-ecat-btn{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border:1px solid var(--sj-border);',
    'border-radius:8px;background:var(--sj-surface-2);color:var(--sj-text);font-size:12.5px;font-family:inherit;cursor:pointer;}',
    '#sj-pop .sj-ecat-btn:hover{border-color:rgba(124,156,255,.5);}',
    '#sj-pop .sj-ecat-btn i{font-style:normal;font-size:10px;color:var(--sj-text-2);}',
    '#sj-pop .sj-ecat-count{font-size:11.5px;color:var(--sj-text-2);}',
    '#sj-pop .sj-ecat-list{display:flex;flex-direction:column;gap:2px;width:100%;max-height:196px;overflow-y:auto;padding:2px;}',
    '#sj-pop .sj-ecat-list[hidden]{display:none;}',
    '#sj-pop .sj-emoji-grid[hidden]{display:none;}',
    '#sj-pop .sj-ecat-opt{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;height:30px;padding:0 9px;',
    'border:0;border-radius:7px;background:none;color:var(--sj-text);font-size:12.5px;font-family:inherit;text-align:left;cursor:pointer;}',
    '#sj-pop .sj-ecat-opt:hover{background:var(--sj-surface-2);}',
    '#sj-pop .sj-ecat-opt.sj-on{background:rgba(124,156,255,.16);font-weight:600;}',
    '#sj-pop .sj-ecat-opt em{font-style:normal;font-size:11px;color:var(--sj-text-2);}',
    '#sj-pop .sj-emoji-grid{display:grid;grid-template-columns:repeat(8,1fr);gap:2px;grid-auto-rows:28px;',
    'max-height:194px;overflow-y:auto;overscroll-behavior:contain;cursor:grab;}',
    '#sj-pop .sj-emoji-grid.sj-dragging{cursor:grabbing;user-select:none;}',
    '#sj-pop .sj-emoji-grid::-webkit-scrollbar{width:8px;}',
    '#sj-pop .sj-emoji-grid::-webkit-scrollbar-track{background:transparent;}',
    '#sj-pop .sj-emoji-grid::-webkit-scrollbar-thumb{background:rgba(120,132,158,.35);border-radius:4px;}',
    '#sj-pop .sj-emoji-grid::-webkit-scrollbar-thumb:hover{background:rgba(120,132,158,.55);}',
    '#sj-pop .sj-emoji-grid button{display:flex;align-items:center;justify-content:center;height:100%;padding:0;',
    'font-size:17px;line-height:1;border:0;background:none;border-radius:6px;cursor:pointer;}',
    '#sj-pop .sj-emoji-grid button:hover{background:var(--sj-surface-2);}',
    '#sj-pop .sj-callout-list{display:flex;flex-direction:column;gap:4px;min-width:150px;}',
    '#sj-pop .sj-callout-list button{display:flex;align-items:center;gap:8px;padding:7px 10px;border:0;background:none;',
    'border-radius:8px;cursor:pointer;color:var(--sj-text);font-size:13px;font-family:inherit;text-align:left;}',
    '#sj-pop .sj-callout-list button:hover{background:var(--sj-surface-2);}',
    '#sj-pop .sj-pop-form{display:flex;flex-direction:column;gap:8px;}',
    '#sj-pop .sj-pop-form label{font-size:11.5px;color:var(--sj-text-3);margin-bottom:-3px;}',
    '#sj-pop .sj-pop-form input{width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid var(--sj-border);',
    'border-radius:8px;background:var(--sj-surface-2);color:var(--sj-text);font-size:13px;font-family:inherit;outline:0;}',
    '#sj-pop .sj-pop-form input:focus{border-color:var(--sj-accent);}',
    '#sj-pop .sj-pop-btn{width:100%;padding:9px 10px;border:1px solid rgba(124,156,255,.42);border-radius:8px;',
    'background:rgba(124,156,255,.16);color:var(--sj-text);font-size:12.5px;font-weight:600;font-family:inherit;cursor:pointer;}',
    '#sj-pop .sj-pop-btn:hover{background:rgba(124,156,255,.26);border-color:rgba(124,156,255,.62);}',
    '#sj-pop .sj-pop-form textarea{width:100%;box-sizing:border-box;min-height:168px;max-height:46vh;padding:8px 9px;',
    'border:1px solid var(--sj-border);border-radius:8px;background:var(--sj-surface-2);color:var(--sj-text);',
    'font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:12.5px;line-height:1.6;',
    'outline:0;resize:vertical;}',
    '#sj-pop .sj-pop-form textarea:focus{border-color:var(--sj-accent);}',
    '#sj-pop .sj-pop-tip{font-size:11px;color:var(--sj-text-3);line-height:1.5;}',
    /* 代码块弹窗：语言下拉 + 自动识别提示 */
    '#sj-pop .sj-pop-lang{display:flex;align-items:center;gap:8px;}',
    '#sj-pop .sj-pop-lang select{flex:1 1 auto;height:32px;box-sizing:border-box;padding:0 8px;border-radius:8px;',
    'border:1px solid var(--sj-border);background:var(--sj-surface);color:var(--sj-text);font-size:12.5px;cursor:pointer;}',
    '#sj-pop .sj-pop-lang select:focus{border-color:var(--sj-accent);outline:0;}',
    '#sj-pop .sj-pop-actions{display:flex;gap:8px;margin-top:2px;}',
    '#sj-pop .sj-pop-ok{flex:1;padding:8px 10px;border:0;border-radius:8px;background:var(--sj-accent);color:#fff;',
    'font-size:12.5px;font-family:inherit;cursor:pointer;}',
    '#sj-pop .sj-pop-ok:hover{filter:brightness(1.06);}',
    '#sj-note-input{flex:1;width:100%;resize:none;border:0;outline:0;background:none;color:var(--sj-text);field-sizing:content;',
    'font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:13.5px;line-height:1.75;padding:6px 0;}',
    '#sj-note-input::placeholder{color:var(--sj-text-3);font-family:inherit;}',
    // 阅读列：正文最宽 1000px 居中，宽屏下不再一行铺到屏幕两边
    '#sj-note-preview{flex:1;overflow-y:auto;padding:6px 18px 30px;',
    'padding-inline:max(18px,calc((100% - 1000px) / 2));font-size:14px;line-height:1.8;',
    '-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;}',
    '#sj-note-preview .sj-task{list-style:none;margin-left:-1.15em;}',
    '#sj-note-preview .sj-task input{margin-right:7px;vertical-align:middle;accent-color:var(--sj-accent);}',
    '#sj-note-preview[hidden],#sj-note-input[hidden]{display:none;}',
    '#sj-note-preview .sj-gap{height:1em;margin:0;}',
    '#sj-note-preview .sj-web{margin:10px 0;}',
    '#sj-note-preview .sj-web iframe{display:block;width:100%;height:180px;border:1px solid var(--sj-border);',
    'border-radius:10px;background:#fff;box-shadow:0 1px 3px rgba(16,22,45,.06);}',
    '#sj-note-preview u{text-decoration:underline;text-underline-offset:2.5px;text-decoration-thickness:1.5px;}',
    '#sj-note-preview .sj-bg{padding:0 2px;border-radius:3px;-webkit-box-decoration-break:clone;box-decoration-break:clone;}',

    '.sj-foot{display:flex;align-items:center;gap:12px;padding:9px 16px;border-top:1px solid var(--sj-border);',
    'font-size:11.5px;color:var(--sj-text-3);flex:0 0 auto;}',
    '.sj-foot .sj-spacer{flex:1;}',
    '.sj-dot{width:6px;height:6px;border-radius:50%;background:#5ad08a;display:inline-block;margin-right:5px;}',
    '.sj-dot.sj-warn{background:#ffb020;}',

    '.sj-modal{position:fixed;inset:0;z-index:10001;display:none;align-items:center;justify-content:center;background:rgba(5,8,20,.5);}',
    /* 应用内小弹窗：输入 / 确认，替代浏览器 prompt、confirm */
    '.sj-dlg{position:fixed;inset:0;z-index:10060;display:flex;align-items:center;justify-content:center;background:rgba(5,8,20,.5);padding:18px;}',
    '.sj-dlg-box{width:min(320px,90vw);background:var(--sj-bg-solid,#fff);color:var(--sj-text,#182033);border:1px solid var(--sj-border,rgba(16,22,45,.1));',
    'border-radius:14px;padding:16px 16px 12px;box-shadow:var(--sj-shadow,0 24px 70px rgba(20,26,60,.22));font-family:inherit;}',
    '.sj-dlg-box h4{margin:0 0 8px;font-size:14.5px;line-height:1.4;word-break:break-word;}',
    '.sj-dlg-box p{margin:0 0 12px;font-size:12.5px;color:var(--sj-text-2,rgba(24,32,51,.62));line-height:1.65;white-space:pre-wrap;word-break:break-word;}',
    '.sj-dlg-box input{width:100%;box-sizing:border-box;height:38px;border:1px solid var(--sj-border,rgba(16,22,45,.1));border-radius:10px;',
    'background:var(--sj-surface,rgba(16,22,45,.045));color:var(--sj-text,#182033);padding:0 11px;font-size:14px;font-family:inherit;outline:none;margin:2px 0 0;}',
    '.sj-dlg-box input:focus{border-color:var(--sj-accent);}',
    '.sj-dlg-acts{display:flex;justify-content:flex-end;gap:8px;margin-top:14px;}',
    '.sj-folder[data-depth="1"]{margin-left:11px;}',
    '.sj-folder[data-depth="2"]{margin-left:22px;}',
    '.sj-folder[data-depth="3"]{margin-left:33px;}',
    '.sj-folder[data-depth="4"]{margin-left:40px;}',
    '.sj-fp-box{width:min(92vw,320px) !important;max-width:320px;}',
    '.sj-fp-sel{position:relative;display:block;}',
    '.sj-fp-combo{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;height:38px;padding:0 11px;',
    'border:1px solid var(--sj-border);border-radius:10px;background:var(--sj-surface-2);color:var(--sj-text);',
    'font-size:13px;font-family:inherit;cursor:pointer;text-align:left;}',
    '.sj-fp-combo:hover,.sj-fp-combo.sj-open{border-color:var(--sj-accent);}',
    '.sj-fp-combo .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.sj-fp-combo .ar{flex:0 0 auto;font-style:normal;font-size:10px;color:var(--sj-text-3);transition:transform .16s;}',
    '.sj-fp-combo.sj-open .ar{transform:rotate(180deg);}',
    '.sj-fp-panel{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:6;display:none;padding:6px;',
    'background:var(--sj-bg-solid,#fff);border:1px solid var(--sj-border,rgba(16,22,45,.1));border-radius:11px;',
    'box-shadow:0 18px 42px rgba(20,26,60,.24);}',
    '.sj-fp-panel.sj-open{display:block;}',
    '.sj-fp-panel.sj-up{top:auto;bottom:calc(100% + 6px);}',
    '.sj-fp-search2{width:100%;box-sizing:border-box;height:32px;padding:0 10px;margin:0 0 5px;border:1px solid var(--sj-border);',
    'border-radius:9px;background:var(--sj-surface-2);color:var(--sj-text);font-size:13px;font-family:inherit;outline:0;}',
    '.sj-fp-search2:focus{border-color:var(--sj-accent);}',
    '.sj-fp-list2{display:flex;flex-direction:column;gap:2px;max-height:min(38vh,204px);overflow-y:auto;overscroll-behavior:contain;margin:0;}',
    /* flex 列里不给 0 0 auto，行会被压扁（高度溢出时子项可收缩） */
    '.sj-fp-list2 .sj-fp-opt{display:flex;align-items:center;gap:7px;width:100%;box-sizing:border-box;flex:0 0 34px;height:34px;padding:0 9px;',
    'border:1px solid transparent;border-radius:8px;background:none;color:var(--sj-text);font-size:13px;font-family:inherit;',
    'cursor:pointer;text-align:left;line-height:1.3;}',
    '.sj-fp-list2 .sj-fp-opt:hover{background:var(--sj-surface-2);}',
    '.sj-fp-list2 .sj-fp-opt.sj-on{border-color:var(--sj-accent);background:rgba(124,156,255,.16);}',
    '.sj-fp-list2 .sj-fp-opt i{flex:0 0 auto;display:inline-flex;color:var(--sj-text-3);}',
    '.sj-fp-list2 .sj-fp-opt .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.sj-fp-list2 .sj-fp-opt .ct{flex:0 0 auto;font-size:10.5px;color:var(--sj-text-3);}',
    '.sj-fp-none{padding:14px 2px;text-align:center;font-size:12px;color:var(--sj-text-3);}',
    '.sj-dlg-box select{width:100%;box-sizing:border-box;height:38px;border:1px solid var(--sj-border,rgba(16,22,45,.1));border-radius:10px;',
    'padding:0 8px;background:var(--sj-surface-2);color:var(--sj-text);font-size:13px;font-family:inherit;outline:0;}',
    '.sj-foot-folder{display:inline-flex;align-items:center;gap:5px;max-width:150px;padding:2px 9px;border:0;border-radius:999px;',
    'background:var(--sj-surface-2);color:var(--sj-text-2);font-size:11.5px;font-family:inherit;cursor:pointer;white-space:nowrap;overflow:hidden;}',
    '.sj-foot-folder:hover{color:var(--sj-text);}',
    '.sj-foot-folder i{flex:0 0 auto;display:inline-flex;}',
    '.sj-foot-folder span{overflow:hidden;text-overflow:ellipsis;}',
    '.sj-dlg-acts .sj-btn{min-width:66px;justify-content:center;}',
    '.sj-modal.sj-open{display:flex;}',
    '.sj-modal-box{width:min(340px,90vw);background:var(--sj-bg-solid);color:var(--sj-text);border:1px solid var(--sj-border);',
    'border-radius:14px;padding:18px;box-shadow:var(--sj-shadow);font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
    '.sj-modal-box h4{margin:0 0 4px;font-size:15px;}',
    '.sj-modal-box p{margin:0 0 14px;font-size:12.5px;color:var(--sj-text-2);line-height:1.7;}',
    '.sj-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px;}',
    '.sj-field label{font-size:12px;color:var(--sj-text-2);}',
    '.sj-field input{height:36px;border:1px solid var(--sj-border);border-radius:9px;background:var(--sj-surface);',
    'color:var(--sj-text);padding:0 10px;font-size:13px;font-family:inherit;outline:none;}',
    '.sj-field input:focus{border-color:var(--sj-accent);}',
    '.sj-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;}',

    /* 品牌 logo：蓝底环形 F 标图片 */
    '.sj-logo-f{display:block;width:100%;height:100%;background:url("' + LOGO_IMG + '") center/contain no-repeat;}',
    '.sj-logo-lg{width:46px;height:46px;border-radius:14px;box-shadow:0 8px 20px rgba(67,139,253,.32);}',
    '.sj-logo-lg .sj-logo-f{width:27px;height:27px;}',

    /* 后台设置 / 首次引导 */
    '.sj-modal-box.sj-wide{width:min(540px,92vw);max-height:88vh;display:flex;flex-direction:column;}',
    '.sj-modal-box.sj-setbox{width:min(420px,92vw);max-height:84vh;display:flex;flex-direction:column;box-sizing:border-box;',
    'padding:13px 22px 20px;border-radius:18px;border:0;box-shadow:0 24px 60px rgba(12,20,45,.22);}',
    '.sj-setbox .sj-modal-actions{position:absolute;top:8px;right:8px;margin:0;}',
    '.sj-setbox{position:relative;}',
    '.sj-setbox .sj-modal-actions .sj-btn{width:30px;height:30px;padding:0;justify-content:center;border:0;background:none;',
    'color:var(--sj-text-3);font-size:0;}',
    '.sj-setbox .sj-modal-actions .sj-btn::before{content:"✕";font-size:14px;line-height:1;}',
    '.sj-setbox .sj-modal-actions .sj-btn:hover{background:var(--sj-surface-2);color:var(--sj-text);}',
    // 顶部分类只在打开时显示当前这一个（切换本来就走头像下拉），样式按参考图：蓝字 + 下划线
    '.sj-set-tabs{display:flex;gap:20px;padding:0;margin:0 0 12px;border-bottom:1px solid var(--sj-border);',
    'background:none;border-radius:0;flex:0 0 auto;}',
    '.sj-set-tabs button{flex:0 0 auto;height:30px;padding:0 1px;border:0;border-radius:0;background:none;',
    'color:var(--sj-text-3);font-size:14px;font-weight:600;font-family:inherit;position:relative;',
    'white-space:nowrap;cursor:default;}',
    '.sj-set-tabs button:not(.sj-on){display:none;}',
    '.sj-set-tabs button.sj-on{color:#2f6bff;background:none;}',
    '.sj-set-tabs button.sj-on::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:#2f6bff;}',
    '.sj-dark .sj-set-tabs button.sj-on{color:#7aa2ff;}',
    '.sj-dark .sj-set-tabs button.sj-on::after{background:#7aa2ff;}',
    '.sj-tabpage{display:none;}',
    '.sj-tabpage.sj-on{display:block;}',
    // 「称呼」页按参考图：左头像 + 右输入框/次级按钮/全宽蓝色主按钮
    '.sj-pf{display:flex;gap:18px;align-items:flex-start;}',
    '.sj-pf-ava{flex:0 0 auto;}',
    '.sj-pf .sj-ava-pv{width:92px;height:92px;border-radius:50%;border-style:solid;border-color:transparent;',
    'background-color:var(--sj-surface);background-size:cover;background-position:center;background-repeat:no-repeat;font-size:30px;font-weight:500;}',
    '.sj-light .sj-pf .sj-ava-pv{background-color:#f0f1f4;color:#5a6272;}',
    '.sj-pf-col{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:10px;}',
    '.sj-pf-input{position:relative;}',
    '.sj-pf-input input{width:100%;box-sizing:border-box;height:38px;border:1px solid var(--sj-border-2);border-radius:9px;background:transparent;',
    'color:var(--sj-text);padding:0 34px 0 12px;font-size:13px;font-family:inherit;outline:none;}',
    '.sj-pf-input input:focus{border-color:#2b6cf6;}',
    '.sj-pf-clear{position:absolute;right:9px;top:50%;transform:translateY(-50%);width:20px;height:20px;padding:0;',
    'border:0;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--sj-surface-2);',
    'color:var(--sj-text-3);cursor:pointer;font-size:0;}',
    '.sj-pf-clear svg{width:10px;height:10px;}',
    '.sj-pf-input input:placeholder-shown ~ .sj-pf-clear{display:none;}',
    '.sj-pf-acts{display:flex;gap:8px;}',
    '.sj-pf-acts .sj-btn{flex:1 1 0;min-width:0;justify-content:center;height:36px;font-size:12.5px;gap:6px;background:transparent;border-color:var(--sj-border-2);}',
    '.sj-pf-acts .sj-btn svg{width:14px;height:14px;flex:0 0 auto;}',
    '.sj-pf-save{height:42px;justify-content:center;font-size:14px;font-weight:600;border-radius:9px;}',
    '.sj-bg-save{width:100%;margin-top:14px;}',
    '.sj-setbox .sj-btn.sj-primary{background:#2b6cf6;color:#fff;border-color:transparent;}',
    '.sj-setbox .sj-btn.sj-primary:hover{background:#1f5de0;filter:none;}',
    '.sj-dark .sj-setbox .sj-btn.sj-primary{background:#2f6bff;}',
    '.sj-dark .sj-setbox .sj-btn.sj-primary:hover{background:#2559d6;}',
    '#sj-set-pass-save{width:100%;height:42px;justify-content:center;font-size:14px;font-weight:600;border-radius:9px;}',
    '.sj-setbox .sj-modal-body{max-height:min(400px,62vh);flex:0 1 auto;overflow-y:auto;overflow-x:hidden;margin:0 -2px;padding:0 2px;}',
    '.sj-setbox .sj-field{margin-bottom:6px;gap:4px;}',
    '.sj-setbox .sj-field input{height:38px;background:transparent;border-radius:9px;border-color:var(--sj-border-2);}',
    '.sj-inline{display:flex;gap:8px;align-items:center;}',
    '.sj-inline input{flex:1 1 auto;min-width:0;}',
    '.sj-inline .sj-btn{flex:0 0 auto;height:32px;}',
    '.sj-setbox .sj-set-hint{margin-top:4px;line-height:1.5;}',
    '.sj-modal-box.sj-wide .sj-modal-body{overflow-y:auto;margin:0 -4px;padding:2px 4px;}',
    '.sj-setup-hero{display:flex;align-items:flex-start;gap:14px;margin-bottom:16px;}',
    '.sj-setup-hero h4{margin:0 0 3px;font-size:16px;}',
    '.sj-setup-hero p{margin:0;font-size:12.5px;color:var(--sj-text-2);line-height:1.7;}',
    '.sj-path{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:var(--sj-surface);border:1px solid var(--sj-border);',
    'border-radius:9px;padding:8px 10px;word-break:break-all;color:var(--sj-text);}',
    '.sj-set-meta{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 12px;}',
    '.sj-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;background:var(--sj-surface);',
    'border:1px solid var(--sj-border);font-size:11.5px;color:var(--sj-text-2);}',
    '.sj-set-hint{margin-top:8px;font-size:11.5px;color:var(--sj-text-3);line-height:1.75;}',
    '.sj-kv{display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;font-size:12.5px;margin-bottom:12px;}',
    '.sj-kv div{display:flex;justify-content:space-between;gap:8px;padding-bottom:6px;border-bottom:1px dashed var(--sj-border);}',
    '.sj-kv span:first-child{color:var(--sj-text-3);}',
    '.sj-warnbar{display:flex;gap:8px;margin-bottom:12px;padding:9px 11px;border-radius:10px;background:rgba(255,176,32,.13);',
    'border:1px solid rgba(255,176,32,.34);color:#e9b25c;font-size:12px;line-height:1.65;}',
    '.sj-light .sj-warnbar{color:#9a6812;}',
    '.sj-setbox .sj-warnbar{margin-bottom:8px;padding:6px 9px;font-size:11.5px;line-height:1.5;gap:6px;}',
    '.sj-set-io{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;}',
    '.sj-set-io .sj-btn{flex:1 1 150px;justify-content:center;height:34px;}',
    '@media (max-width:760px){.sj-kv{grid-template-columns:1fr;}.sj-modal-box.sj-wide{width:94vw;}}',

    '.sj-toast{position:fixed;z-index:10002;left:50%;bottom:40px;transform:translateX(-50%) translateY(10px);',
    'background:rgba(20,24,40,.94);color:#fff;font-size:12.5px;padding:9px 16px;border-radius:10px;',
    'border:1px solid rgba(255,255,255,.12);opacity:0;transition:.2s;pointer-events:none;font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}',
    '.sj-toast.sj-on{opacity:1;transform:translateX(-50%) translateY(0);}',

    /* 预览排版 */
    '#sj-note-preview h1,#sj-note-preview h2,#sj-note-preview h3,#sj-note-preview h4{margin:1.1em 0 .5em;line-height:1.4;font-weight:650;}',
    '#sj-note-preview h1{font-size:22px;}#sj-note-preview h2{font-size:18px;}#sj-note-preview h3{font-size:16px;}',
    '#sj-note-preview p{margin:.6em 0;}#sj-note-preview ul,#sj-note-preview ol{margin:.5em 0;padding-left:1.4em;}',
    '#sj-note-preview li{margin:.22em 0;}',
    /* 引用块：淡底色 + 左侧彩色竖线，竖线用伪元素画并上下跟内边距对齐，贴在文字两侧 */
    /* 竖线直接用左边框画：整条从顶到底，靠 10px 圆角把两头收成弯钩，跟参考图一致 */
    '#sj-note-preview blockquote{position:relative;margin:.8em 0;padding:8px 14px 8px 18px;border-left:4px solid var(--sj-accent);border-radius:10px;',
    'color:var(--sj-text-2);background:rgba(124,156,255,.09);}',
    /* 按内容上色：提示蓝 / 功能紫 / 警告琥珀 / 完成绿 / 错误红 / 引用青，底色跟着竖线走 */
    '#sj-note-preview blockquote.sj-q-tip{--sj-q:#4c8dff;}',
    '#sj-note-preview blockquote.sj-q-func{--sj-q:#a855f7;}',
    '#sj-note-preview blockquote.sj-q-warn{--sj-q:#f5a524;}',
    '#sj-note-preview blockquote.sj-q-ok{--sj-q:#22c55e;}',
    '#sj-note-preview blockquote.sj-q-err{--sj-q:#ef4444;}',
    '#sj-note-preview blockquote.sj-q-cite{--sj-q:#14b8a6;}',
    /* 底色直接写 rgba（不用 color-mix，老 WebView 也认） */
    '#sj-note-preview blockquote.sj-q-tip{background:rgba(76,141,255,.09);}',
    '#sj-note-preview blockquote.sj-q-func{background:rgba(168,85,247,.09);}',
    '#sj-note-preview blockquote.sj-q-warn{background:rgba(245,165,36,.12);}',
    '#sj-note-preview blockquote.sj-q-ok{background:rgba(34,197,94,.09);}',
    '#sj-note-preview blockquote.sj-q-err{background:rgba(239,68,68,.09);}',
    '#sj-note-preview blockquote.sj-q-cite{background:rgba(20,184,166,.09);}',
    /* 没图标/关键词的普通引用：统一淡灰，不参与彩色轮换 */
    '#sj-note-preview blockquote.sj-q-plain{--sj-q:#8b93a5;}',
    '#sj-note-preview blockquote.sj-q-plain{background:rgba(139,147,165,.13);}',
    '#sj-note-preview blockquote[class*="sj-q-"]{border-left-color:var(--sj-q);}',
    /* 引用块的竖线只贴住文字：首尾子元素的外边距归零，块内段落间距也收紧 */
    '#sj-note-preview blockquote>:first-child{margin-top:0;}#sj-note-preview blockquote>:last-child{margin-bottom:0;}',
    '#sj-note-preview blockquote>p{margin:.35em 0;}',
    '#sj-note-preview code{background:var(--sj-surface-2);padding:2px 6px;border-radius:6px;font-size:13px;',
    'font-family:ui-monospace,Consolas,monospace;color:var(--sj-text);cursor:copy;transition:background-color .13s;}',
    '#sj-note-preview code:hover{background:var(--sj-border);}',
    '#sj-note-preview pre code:hover{background:none;box-shadow:none;}',
    '#sj-note-preview pre{position:relative;background:var(--sj-surface);border:0;border-radius:12px;',
    'padding:14px 14px 14px 16px;overflow-x:auto;margin:.9em 0;}',
    '#sj-note-preview pre code{background:none;padding:0;font-size:13px;line-height:1.85;color:var(--sj-text);cursor:auto;',
    'font-family:ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre;box-shadow:none;}',
    '#sj-note-preview table{border-collapse:collapse;margin:.8em 0;font-size:13px;}',
    '#sj-note-preview th,#sj-note-preview td{border:1px solid var(--sj-border);padding:6px 10px;}',
    '#sj-note-preview a{color:var(--sj-accent);}',
    '#sj-note-preview img{max-width:100%;border-radius:10px;}',
    '#sj-note-preview hr{border:0;border-top:1px solid var(--sj-border);margin:1.2em 0;}',
    /* 代码块：左侧行号 + 竖线，长代码在底部接一条满宽折叠条 */
    '.sj-code{counter-reset:sjln;display:block;}',
    '.sj-line{display:block;counter-increment:sjln;position:relative;padding-left:2.7em;}',
    '.sj-line::before{content:counter(sjln);position:absolute;left:0;width:1.75em;text-align:right;padding-right:6px;',
    'border-right:1px solid var(--sj-border);color:var(--sj-text-3);opacity:.75;-webkit-user-select:none;user-select:none;}',
    '#sj-note-preview pre.sj-has-fold{border-radius:12px 12px 0 0;margin-bottom:0;}',
    '#sj-note-preview pre.sj-fold{overflow:hidden;}',
    '#sj-note-preview pre.sj-fold .sj-line:nth-child(n+13){display:none;}',
    '#sj-note-preview pre.sj-fold::after{content:"";position:absolute;left:0;right:0;bottom:0;height:26px;',
    'background:linear-gradient(to bottom,rgba(0,0,0,0),var(--sj-surface));pointer-events:none;}',
    '.sj-fold-more{margin:0 0 1.05em;}',
    '.sj-fold-btn{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;height:40px;',
    'border:0;border-radius:0 0 12px 12px;background:var(--sj-surface);color:var(--sj-text-2);',
    'font-size:12.5px;cursor:pointer;font-family:inherit;transition:background-color .15s,color .15s;}',
    '.sj-fold-btn:hover{color:var(--sj-text);background:var(--sj-surface-2);}',
    '.sj-fold-btn svg{transition:transform .18s;}',
    '.sj-fold-btn.sj-open svg{transform:rotate(180deg);}',
    '.sj-pre-bar{position:absolute;top:8px;right:8px;display:flex;gap:6px;opacity:.75;}',
    '.sj-pre-bar button{height:24px;padding:0 8px;border-radius:6px;border:1px solid var(--sj-border);background:var(--sj-surface-2);',
    'color:var(--sj-text-2);font-size:11px;cursor:pointer;display:flex;align-items:center;gap:4px;font-family:inherit;}',
    '.sj-pre-bar button:hover{background:var(--sj-surface);color:var(--sj-text);}',
    '.sj-lang{position:absolute;top:8px;left:12px;font-size:10.5px;letter-spacing:.6px;text-transform:uppercase;color:var(--sj-text-3);}',
    '.hljs-comment,.hljs-quote{color:#7d8598;font-style:italic;}',
    '.hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-doctag{color:#c792ea;}',
    '.hljs-string,.hljs-attr,.hljs-regexp{color:#9fdf7a;}',
    '.hljs-number,.hljs-built_in,.hljs-symbol{color:#ffd479;}',
    '.hljs-title,.hljs-name,.hljs-section{color:#82aaff;}',
    '.hljs-variable,.hljs-template-variable,.hljs-params{color:#ffcb8b;}',
    '.sj-light .hljs-comment,.sj-light .hljs-quote{color:#7a8296;}',
    '.sj-light .hljs-keyword,.sj-light .hljs-selector-tag,.sj-light .hljs-literal,.sj-light .hljs-doctag{color:#8250df;}',
    '.sj-light .hljs-string,.sj-light .hljs-attr,.sj-light .hljs-regexp{color:#0a7d3f;}',
    '.sj-light .hljs-number,.sj-light .hljs-built_in,.sj-light .hljs-symbol{color:#9a6700;}',
    '.sj-light .hljs-title,.sj-light .hljs-name,.sj-light .hljs-section{color:#0550ae;}',
    '.sj-light .hljs-variable,.sj-light .hljs-template-variable,.sj-light .hljs-params{color:#b35900;}',

    /* 移动端：列表页 → 详情页（整页切换，不再用窄抽屉） */
    '@media (max-width:760px){',
    /* 手机整屏磨砂面积大、GPU 吃不消，模糊降一档、底色压得更实，滑动才跟手 */
    '.sj-dark,.sj-light{--sj-glass:blur(12px) saturate(140%);}',
    '.sj-dark{--sj-bg:rgba(22,25,40,.82);}',
    '.sj-light{--sj-bg:rgba(255,255,255,.86);}',
    '#sj-note-root.sj-standalone::before{filter:blur(26px);}',
    '#sj-note-fab{width:60px;height:60px;}#sj-note-fab .sj-fab-icon{width:46px;height:46px;}',
    '#sj-note-panel{width:100vw;height:100vh;height:100dvh;max-height:100vh;max-height:100dvh;border-radius:0;left:0;top:0;transform:none;}',
    '#sj-note-panel.sj-in{transform:none;}',
    '.sj-body{position:relative;overflow:hidden;}',

    /* 列表页：侧栏铺满整页 */
    '.sj-body.sj-mv .sj-side{position:absolute;inset:0;width:100%;flex:0 0 100%;transform:none;',
    'background:var(--sj-bg-solid);border:0;border-radius:0;box-shadow:none;z-index:2;}',
    '.sj-body.sj-mv .sj-side-scrim{display:none;}',
    '.sj-body.sj-mv.sj-mv-list .sj-main{display:none;}',
    /* 详情页：列表收起，品牌头让位给顶栏 */
    '.sj-body.sj-mv.sj-mv-detail .sj-side{display:none;}',
    '#sj-note-panel.sj-mv-detail .sj-head{display:none;}',
    '.sj-side-close{display:none !important;}',
    '.sj-side-head{padding:12px 12px 10px;gap:8px;}',
    /* 手机上收起按钮移进侧栏头部，跟搜索框一排 */
    '.sj-side-top .sj-side-fold{height:36px;width:36px;}',
    '.sj-side-top .sj-search{height:36px;}',
    '.sj-folder-new{height:38px;padding:0 11px;font-size:12.5px;}',
    '.sj-folder-new svg{width:13px;height:13px;}',
    '.sj-search{height:36px;}',
    '.sj-list{padding:2px 10px calc(24px + env(safe-area-inset-bottom));}',
    '.sj-item{padding:8px 10px;border-radius:10px;margin-bottom:3px;}',
    '.sj-item-title{font-size:14px;}',
    '.sj-item-ex{font-size:12px;}',
    '.sj-empty{font-size:12.5px;}',

    /* 详情页顶栏：返回 + 标题 + 编辑/分享/删除 */
    '.sj-body.sj-mv .sj-title-row{position:sticky;top:0;z-index:3;background:var(--sj-bg-solid);',
    'border-bottom:1px solid var(--sj-border);padding:calc(8px + env(safe-area-inset-top)) 10px 8px;gap:6px;}',
    '.sj-body.sj-mv .sj-back{display:inline-flex;}',
    '.sj-body.sj-mv #sj-note-title{font-size:16px;}',
    '.sj-body.sj-mv .sj-seg{margin-left:0;border:0;background:none;padding:0;}',
    '.sj-body.sj-mv .sj-seg button{height:30px;padding:0 8px;font-size:12.5px;}',
    '.sj-body.sj-mv #sj-save-btn{display:none;}',
    '.sj-body.sj-mv .sj-toolbar{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;padding:2px 8px 6px;gap:0;',
    'scrollbar-width:none;-webkit-overflow-scrolling:touch;}',
    '.sj-body.sj-mv .sj-toolbar::-webkit-scrollbar{display:none;}',
    '.sj-body.sj-mv .sj-tool{width:34px;height:34px;flex:0 0 auto;}',
    '.sj-body.sj-mv .sj-toolbar .sj-div{flex:0 0 1px;}',
    '.sj-body.sj-mv .sj-edit-wrap{padding:0 12px 6px;margin:0 3px 2px;}',
    '.sj-body.sj-mv #sj-note-input{font-size:14px;padding:8px 0 40px;}',
    '.sj-body.sj-mv #sj-note-preview{font-size:15px;padding:4px 13px 40px;}',
    '.sj-body.sj-mv .sj-foot{padding:7px 12px calc(7px + env(safe-area-inset-bottom));}',
    '.sj-blog-sm{height:20px;padding:0 8px;font-size:11px;flex:0 0 auto;max-width:none;}',
    '.sj-blog-sm .sj-blog-en{display:none;}',
    '.sj-blog-sm .sj-blog-cn{display:inline;}',
    '.sj-head{gap:5px;padding:calc(8px + env(safe-area-inset-top)) 10px 8px;overflow:hidden;}',
    '.sj-head>div:nth-child(2){flex:1 1 0;min-width:0;overflow:hidden;}',
    '.sj-head .sj-spacer{display:none;}',
    '.sj-logo{width:32px;height:32px;border-radius:10px;}',
    '.sj-logo-f{width:20px;height:20px;}',
    '.sj-title{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    /* 手机上顶栏只留名字 + 图标按钮：问候语和博客小标在小屏会把按钮挤出去 */
    '.sj-subline{display:none;}',
    '.sj-head .sj-btn.sj-icon-only{width:30px;height:30px;flex:0 0 auto;}',
    '#sj-login-btn{padding:0;width:30px;justify-content:center;height:30px;flex:0 0 auto;}',
    '#sj-login-btn svg{width:13px;height:13px;}',
    '}',
    /* 正文永不横向溢出：长代码、长链接、宽表格都自动折行 */
    '#sj-note-preview{overflow-x:hidden;overflow-wrap:anywhere;word-break:break-word;max-width:100%;}',
    '#sj-note-preview pre{overflow-x:hidden;overflow-y:hidden;white-space:pre-wrap;word-break:break-word;}',
    '#sj-note-preview pre code{white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;}',
    '#sj-note-preview table{table-layout:auto;width:100%;}',
    '#sj-note-preview th,#sj-note-preview td{word-break:break-word;overflow-wrap:anywhere;white-space:normal;}',
    '#sj-note-preview a,#sj-note-preview h1,#sj-note-preview h2,#sj-note-preview h3,#sj-note-preview h4{word-break:break-word;overflow-wrap:anywhere;}',
    '#sj-note-preview img,#sj-note-preview video,#sj-note-preview iframe{max-width:100%;height:auto;}',
    /* 玻璃磨砂兜底：不支持背景模糊的浏览器退回实色底，别让文字发虚 */
    '@supports not ((-webkit-backdrop-filter:blur(1px)) or (backdrop-filter:blur(1px))){',
    '.sj-light,.sj-dark{--sj-bg:var(--sj-bg-solid);}}',
    /* 后台「外观」：主题三选一 */
    '.sj-theme-seg{margin-left:0;margin-bottom:16px;}',
    /* 后台「称呼」：头像上传 */
    '.sj-ava-pv{width:54px;height:54px;flex:0 0 auto;border-radius:16px;background:rgba(0,0,0,.04) center/cover no-repeat;',
    'border:1px dashed var(--sj-border-2);display:flex;align-items:center;justify-content:center;',
    'font-size:18px;font-weight:600;color:var(--sj-text-3);overflow:hidden;}',
    '.sj-ava-pv.sj-ava-pv-img{border-style:solid;border-color:var(--sj-border);background-color:transparent;}',
    /* 欢迎页：上传的头像铺满圆角方块 */
    '.sj-wel-ava.sj-wel-ava-img{background-size:cover;background-position:center;background-repeat:no-repeat;',
    'border:1px solid var(--sj-border);box-shadow:0 4px 12px rgba(20,26,60,.16);}',
    '.sj-list::-webkit-scrollbar,#sj-note-preview::-webkit-scrollbar,#sj-note-input::-webkit-scrollbar{width:8px;height:8px;}',
    '.sj-list::-webkit-scrollbar-thumb,#sj-note-preview::-webkit-scrollbar-thumb,#sj-note-input::-webkit-scrollbar-thumb{',
    'background:var(--sj-border-2);border-radius:8px;}'
  ].join('\n');

  /* ================= DOM ================= */
  function buildDOM() {
    var themeClass = resolveTheme() === 'light' ? 'sj-light' : 'sj-dark';

    var root = document.createElement('div');
    root.id = 'sj-note-root';
    root.className = themeClass + (CFG.standalone ? ' sj-standalone' : '');
    root.innerHTML = [
      (CFG.standalone ? '' : '<button id="sj-note-fab" type="button" aria-label="' + esc(CFG.title) + '">' + NOTE_ICON + '</button>'),
      '<div id="sj-note-mask"></div>',
      '<section id="sj-note-panel" role="dialog" aria-label="' + esc(CFG.title) + '">',
      '  <header class="sj-head">',
      '    <div class="sj-logo"><i class="sj-logo-f"></i></div>',
      '    <div><div class="sj-title">' + esc(CFG.title) + '</div>',
      '      <div class="sj-subline"><span class="sj-sub" id="sj-user-label">未登录</span>',
      CFG.blog ? '        <a class="sj-blog sj-blog-sm" href="' + esc(CFG.blog) + '" target="_blank" rel="noopener noreferrer" title="博客">' + icon('globe', 12) + '<span class="sj-blog-en">Blog</span><span class="sj-blog-cn">博客</span></a>' : '',
      '      </div></div>',
      '    <div class="sj-spacer"></div>',
      '    <button class="sj-btn sj-icon-only sj-side-unfold" id="sj-side-unfold" title="展开笔记列表">' + icon('right', 14) + '</button>',
      '    <div class="sj-newmenu-wrap" id="sj-newmenu-wrap">',
      '      <button class="sj-btn sj-icon-only sj-newmenu-btn" id="sj-newmenu-btn" title="新建笔记 / 文件夹">' + icon('plus', 18) + '</button>',
      '      <div class="sj-newmenu" id="sj-newmenu" hidden>',
      '        <button type="button" class="sj-newmenu-item" id="sj-new-btn">' + icon('plus', 15) + '<span>新建笔记</span></button>',
      '        <button type="button" class="sj-newmenu-item" id="sj-folder-new">' + icon('folder', 15) + '<span>新建文件夹</span></button>',
      '      </div>',
      '    </div>',
      '    <button class="sj-btn sj-icon-only" id="sj-import-btn" title="导入 Markdown">' + icon('upload') + '</button>',
      '    <button class="sj-btn sj-icon-only" id="sj-export-btn" title="导出当前笔记（.md）">' + icon('download') + '</button>',
      '    <button class="sj-btn sj-icon-only" id="sj-login-btn" title="登录">' + icon('user', 16) + '</button>',
      '    <button class="sj-btn sj-icon-only" id="sj-close-btn" title="关闭（Esc）">' + icon('close') + '</button>',
      '  </header>',
      '  <div class="sj-body" id="sj-body">',
      '    <aside class="sj-side" id="sj-side">',
      '      <button class="sj-btn sj-icon-only sj-side-close" id="sj-side-close" title="关闭笔记列表（Esc）">' + icon('close') + '</button>',
      '      <div class="sj-side-head">',
      '        <div class="sj-side-top">',
      '          <button class="sj-btn sj-icon-only sj-side-fold" id="sj-toggle-side" title="收起笔记列表">' + icon('panel') + '</button>',
      '          <label class="sj-search">' + icon('search', 15) + '<input id="sj-search" type="search" placeholder="搜索笔记"></label>',
      '        </div>',
      '      </div>',
      '      <div class="sj-list" id="sj-list"></div>',
      '    </aside>',
      '    <div class="sj-side-scrim" id="sj-side-scrim"></div>',
      '    <div class="sj-main">',
      '      <div class="sj-title-row">',
      '        <button class="sj-btn sj-icon-only sj-back" id="sj-back-btn" title="返回笔记列表">' + icon('back', 18) + '</button>',
      '        <input id="sj-note-title" placeholder="标题" maxlength="200">',
      '        <div class="sj-seg">',
      '          <button id="sj-mode-btn" data-mode="edit" class="sj-on">' + icon('pencil', 14) + '编辑</button>',
      '        </div>',
      '        <button class="sj-btn sj-icon-only" id="sj-save-btn" title="保存（Ctrl+S）">' + icon('save') + '</button>',
      '        <button class="sj-btn sj-icon-only" id="sj-share-btn" title="分享这篇（生成只读链接）">' + icon('share') + '</button>',
      '        <button class="sj-btn sj-icon-only" id="sj-del-btn" title="删除当前笔记">' + icon('trash') + '</button>',
      '      </div>',
      '      <div class="sj-toolbar" id="sj-toolbar">',
      '        <button class="sj-tool sj-tool-hd" id="sj-hd-btn" title="标题级别（正文 / 一 / 二 / 三级）"><b>H</b><i>▾</i></button>',
      '        <button class="sj-tool" data-act="bold" title="粗体">' + icon('bold', 17) + '</button>',
      '        <button class="sj-tool" data-act="italic" title="斜体">' + icon('italic', 17) + '</button>',
      '        <button class="sj-tool" data-act="strike" title="删除线">' + icon('strike', 17) + '</button>',
      '        <button class="sj-tool sj-tool-u" data-act="underline" title="下划线">U</button>',
      '        <button class="sj-tool" data-act="fg" title="文字颜色"><span class="sj-aa">A</span></button>',
      '        <button class="sj-tool" data-act="bg" title="文字底纹"><span class="sj-aa sj-aa-bg">A</span></button>',
      '        <span class="sj-div"></span>',
      '        <button class="sj-tool" data-act="ul" title="列表">' + icon('list', 17) + '</button>',
      '        <button class="sj-tool" data-act="ol" title="编号列表">' + icon('ol', 17) + '</button>',
      '        <button class="sj-tool" data-act="todo" title="待办清单">' + icon('todo', 17) + '</button>',
      '        <button class="sj-tool" data-act="quote" title="引用">' + icon('quote', 17) + '</button>',
      '        <span class="sj-div"></span>',
      '        <button class="sj-tool" data-act="image" title="插入图片">' + icon('image', 17) + '</button>',
      '        <button class="sj-tool" data-act="link" title="链接">' + icon('link', 17) + '</button>',
      '        <button class="sj-tool" data-act="table" title="表格">' + icon('table', 17) + '</button>',
      '        <button class="sj-tool" data-act="code" title="行内代码">' + icon('code', 17) + '</button>',
      '        <button class="sj-tool" data-act="codeblock" title="代码块">' + icon('codeblock', 17) + '</button>',
      '        <button class="sj-tool sj-tool-txt" data-act="web" title="插入网页代码（预览里直接渲染成网页）">网</button>',
      '        <span class="sj-div"></span>',
      '        <button class="sj-tool" data-act="emoji" title="表情">' + icon('emoji', 17) + '</button>',
      '        <button class="sj-tool sj-tool-txt" data-act="symbol" title="符号：箭头、序号、特殊字符">※</button>',
      '        <button class="sj-tool" data-act="callout" title="提示 / 警告框">' + icon('warn', 17) + '</button>',
      '        <button class="sj-tool" data-act="note" title="注释">' + icon('comment', 17) + '</button>',
      '        <button class="sj-tool" data-act="divider" title="分割线">' + icon('divider', 17) + '</button>',
      '        <button class="sj-tool" data-act="clear" title="清除样式（先选中文字）">' + icon('eraser', 17) + '</button>',
      '      </div>',
      '      <div class="sj-edit-wrap">',
      '        <div class="sj-blank sj-wel" id="sj-blank" hidden>',
      '          <div class="sj-wel-head">',
      '            <div class="sj-wel-ava" id="sj-wel-ava" role="img" aria-label="' + esc(CFG.title) + '"></div>',
      '            <div class="sj-wel-hi-wrap">',
      '              <div class="sj-wel-hi" id="sj-wel-hi">欢迎回来</div>',
      '              <div class="sj-wel-sub" id="sj-wel-sub">拾光随手记 · 挑一篇继续，或者新建一篇</div>',
      '            </div>',
      '          </div>',
      '          <div class="sj-wel-acts">',
      '            <button type="button" class="sj-wel-btn sj-wel-primary" id="sj-blank-new">' + icon('plus', 15) + '新建笔记</button>',
      '            <button type="button" class="sj-wel-btn" id="sj-wel-folder">' + icon('folder', 15) + '新建文件夹</button>',
      '          </div>',
      '          <div class="sj-wel-local" id="sj-wel-local" hidden>',
      '            <b>本地保存</b>笔记只存在这台设备的浏览器里，清理浏览器数据或更换电脑都会丢失；登录后看的是服务器上那批，这里的不上传。',
      '          </div>',
      '          <div class="sj-wel-recent" id="sj-wel-recent" hidden>',
      '            <div class="sj-wel-title">最近编辑</div>',
      '            <div class="sj-wel-list" id="sj-wel-list"></div>',
      '          </div>',
      '        </div>',
      '        <div class="sj-paper">',
      '          <div class="sj-hl" id="sj-hl" aria-hidden="true"></div>',
      '          <textarea id="sj-note-input" placeholder="在这里写就行，工具栏上的按钮会帮你排版" spellcheck="false"></textarea>',
      '        </div>',
      '        <div id="sj-note-preview" hidden></div>',
      '      </div>',
      '      <footer class="sj-foot">',
      '        <span><span class="sj-dot" id="sj-state-dot"></span><span id="sj-state-text">就绪</span></span>',
      '        <span class="sj-spacer"></span>',
      '        <button class="sj-foot-folder" id="sj-note-folder" type="button" title="这篇归在哪个文件夹"><i>' + icon('folder', 12) + '</i><span>未分类</span></button>',
      '        <span id="sj-count">0 字</span>',
      '      </footer>',
      '    </div>',
      '  </div>',
      '</section>',

      '<div class="sj-list-tip" id="sj-list-tip"></div>',

      '<div class="sj-modal" id="sj-login-modal"><div class="sj-modal-box">',
      '  <h4>登录</h4><p>笔记保存在服务器上，输入访问密码即可开始同步。</p>',
      '  <div class="sj-field"><label>密码</label><input id="sj-login-pass" type="password" autocomplete="current-password" placeholder="访问密码"></div>',
      '  <div class="sj-modal-actions"><button class="sj-btn" data-close>取消</button>',
      '  <button class="sj-btn sj-primary" id="sj-login-submit">进入</button></div>',
      '</div></div>',

      '<div class="sj-modal" id="sj-del-modal"><div class="sj-modal-box">',
      '  <h4>删除这条笔记？</h4><p id="sj-del-name">删除后无法恢复。</p>',
      '  <div class="sj-modal-actions"><button class="sj-btn" data-close>取消</button>',
      '  <button class="sj-btn sj-primary" id="sj-del-confirm">删除</button></div>',
      '</div></div>',

      '<div class="sj-modal" id="sj-share-modal"><div class="sj-modal-box">',
      '  <h4>分享这篇笔记</h4>',
      '  <p>生成一个只读链接：别人打开只能看到标题和正文（左边目录、右边文章），看不到编辑器，也改不了。</p>',
      '  <div class="sj-field"><label>分享链接</label><input id="sj-share-url" type="text" readonly placeholder="点下面生成"></div>',
      '  <div class="sj-set-hint" id="sj-share-hint">链接里带随机码，取消分享后立即失效。</div>',
      '  <div class="sj-modal-actions">',
      '    <button class="sj-btn" id="sj-share-stop">取消分享</button>',
      '    <button class="sj-btn" data-close>关闭</button>',
      '    <button class="sj-btn sj-primary" id="sj-share-copy">复制链接</button>',
      '  </div>',
      '</div></div>',

      '<div class="sj-user-pop" id="sj-user-pop">',
      '  <button class="sj-user-item" data-set-tab="profile"><span class="sj-user-lead">' + icon('user', 14) + '<span>头像</span></span>' + icon('back', 12) + '</button>',
      '  <button class="sj-user-item" data-set-tab="look"><span class="sj-user-lead">' + icon('image', 14) + '<span>外观</span></span>' + icon('back', 12) + '</button>',
      '  <button class="sj-user-item" data-set-tab="pass"><span class="sj-user-lead">' + icon('lock', 14) + '<span>密码</span></span>' + icon('back', 12) + '</button>',
      '  <button class="sj-user-item" data-set-tab="about"><span class="sj-user-lead">' + icon('list', 14) + '<span>概览</span></span>' + icon('back', 12) + '</button>',
      '  <div class="sj-user-sep"></div>',
      '  <button class="sj-user-item sj-user-out" id="sj-user-logout"><span class="sj-user-lead">' + icon('logout', 14) + '<span>退出登录</span></span></button>',
      '</div>',

      '<div class="sj-modal" id="sj-set-modal"><div class="sj-modal-box sj-setbox">',
      '  <p id="sj-set-summary" hidden></p>',
      '  <div class="sj-set-tabs" id="sj-set-tabs">',
      '    <button data-tab="profile" class="sj-on">头像</button>',
      '    <button data-tab="look">外观</button>',
      '    <button data-tab="pass">密码</button>',

      '    <button data-tab="about">概览</button>',
      '  </div>',
      '  <div class="sj-modal-body">',
      '    <section class="sj-tabpage sj-on" data-tab="profile">',
      '      <div class="sj-pf">',
      '        <div class="sj-pf-ava"><div class="sj-ava-pv" id="sj-set-ava-pv" title="头像预览"></div></div>',
      '        <div class="sj-pf-col">',
      '          <div class="sj-pf-input">',
      '            <input id="sj-set-name" type="text" maxlength="24" placeholder="显示称呼" autocomplete="off">',
      '            <button class="sj-pf-clear" id="sj-set-name-clear" type="button" title="清空">' + icon('close', 10) + '</button>',
      '          </div>',
      '          <div class="sj-pf-acts">',
      '            <button class="sj-btn" id="sj-set-ava-pick">' + icon('camera', 14) + '上传头像</button>',
      '            <button class="sj-btn" id="sj-set-ava-clear">' + icon('text', 14) + '用文字头像</button>',
      '          </div>',
      '          <button class="sj-btn sj-primary sj-pf-save" id="sj-set-name-save">保存</button>',
      '        </div>',
      '      </div>',
      '      <input type="file" id="sj-set-ava-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>',
      '    </section>',
      '    <section class="sj-tabpage" data-tab="look">',
      '      <div class="sj-seg sj-theme-seg" id="sj-theme-seg">',
      '        <button data-theme="auto">跟随系统</button>',
      '        <button data-theme="light">浅色</button>',
      '        <button data-theme="dark">深色</button>',
      '      </div>',
      '      <div class="sj-field sj-bg-field"><label>自定义背景图</label>',
      '        <div class="sj-inline"><input id="sj-set-bg-url" type="text" placeholder="https://… 图片地址 / 随机图 API" autocomplete="off" spellcheck="false"><button class="sj-btn" id="sj-set-bg-apply">应用</button></div>',
      '      </div>',
      '      <div class="sj-set-hint">填图片地址就能换面板背景，也支持随机图 API（每次打开重新取图）；面板会盖一层主题色纱，文字照样看得清。</div>',
      '      <div class="sj-set-io">',
      '        <button class="sj-btn" id="sj-set-bg-upload">上传本地图片</button>',
      '        <button class="sj-btn" id="sj-set-bg-clear">清除背景</button>',
      '      </div>',
      '      <button class="sj-btn sj-primary sj-pf-save sj-bg-save" id="sj-set-bg-save">保存</button>',
      '    </section>',
      '    <section class="sj-tabpage" data-tab="pass">',
      '      <div class="sj-field"><label>当前密码</label><input id="sj-set-old" type="password" autocomplete="current-password"></div>',
      '      <div class="sj-field"><label>新密码</label><input id="sj-set-new" type="password" autocomplete="new-password"></div>',
      '      <div class="sj-field"><label>再输一次新密码</label><input id="sj-set-new2" type="password" autocomplete="new-password"></div>',
      '      <button class="sj-btn sj-primary" id="sj-set-pass-save">保存新密码</button>',
      '    </section>',
      '    <section class="sj-tabpage" data-tab="about">',
      '      <div id="sj-set-warn"></div>',
      '      <div class="sj-set-hint" style="margin:0 0 4px;">数据存在服务器的这个目录（固定，不用管）</div>',
      '      <div class="sj-path" id="sj-set-dir">—</div>',
      '      <div class="sj-set-meta" id="sj-set-storage"></div>',
      '      <div class="sj-kv" id="sj-set-kv"></div>',
      '      <div class="sj-set-hint" style="margin:0 0 4px;">备份与恢复：导出的 JSON 含全部笔记，换服务器或换设备后用它导回来（只接受 .json）</div>',
      '      <div class="sj-set-io">',
      '        <button class="sj-btn" id="sj-set-export">导出全部笔记（JSON）</button>',
      '        <button class="sj-btn" id="sj-set-import">导入笔记（JSON）</button>',
      '      </div>',
      '    </section>',
      '  </div>',
      '  <div class="sj-modal-actions"><button class="sj-btn" data-close>关闭</button></div>',
      '</div></div>',

      '<div class="sj-modal" id="sj-setup-modal"><div class="sj-modal-box sj-wide">',
      '  <div class="sj-setup-hero"><span class="sj-logo sj-logo-lg"><i class="sj-logo-f"></i></span>',
      '    <div><h4>第一次用，先设一下</h4><p>设个访问密码就行，笔记会自动存在服务器上。之后随时能在右上角齿轮里改。</p></div></div>',
      '  <div class="sj-field"><label>访问密码（长度随意）</label><input id="sj-setup-pass" type="password" autocomplete="new-password" placeholder="以后登录只用这一串"></div>',
      '  <div class="sj-field"><label>再输一次</label><input id="sj-setup-pass2" type="password" autocomplete="new-password"></div>',
      '  <div class="sj-set-hint" id="sj-setup-hint"></div>',
      '  <div class="sj-modal-actions"><button class="sj-btn sj-primary" id="sj-setup-submit">完成初始化</button></div>',
      '</div></div>',

      '<div id="sj-pop"></div>',
      '<div class="sj-toast" id="sj-toast"></div>'
    ].join('\n');

    document.body.appendChild(root);
    return root;
  }

  function injectStyle() {
    if ($('#sj-note-style')) return;
    var s = document.createElement('style');
    s.id = 'sj-note-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  /* ================= 接口 ================= */
  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    return fetch(CFG.apiBase.replace(/\/$/, '') + path, {
      method: opts.method || 'GET',
      cache: 'no-store',      // 手机 WebView 会缓存 GET，新建的文件夹就看不到
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401) {
          setLoggedOut(true);
          throw new Error(data.error || '登录已过期，请重新登录');
        }
        if (!r.ok) {
          var err = new Error(data.error || ('请求失败 ' + r.status));
          err.data = data;
          err.status = r.status;
          throw err;
        }
        state.online = true;
        return data;
      });
    }).catch(function (err) {
      if (err && /Failed to fetch|NetworkError|load failed/i.test(err.message || '')) {
        state.online = false;
        updateStatus('离线：内容暂存本地');
        throw new Error('连不上服务器');
      }
      throw err;
    });
  }

  /* ================= 状态与渲染 ================= */
  var els = {};
  function cacheEls() {
    ['sj-note-fab', 'sj-note-mask', 'sj-note-panel', 'sj-list', 'sj-search', 'sj-note-title', 'sj-note-input',
      'sj-note-preview', 'sj-count', 'sj-state-text', 'sj-state-dot', 'sj-user-label', 'sj-toast',
      'sj-list-tip', 'sj-blank',
      'sj-login-modal', 'sj-del-modal', 'sj-side', 'sj-toggle-side', 'sj-side-close', 'sj-side-scrim', 'sj-body', 'sj-login-btn', 'sj-toolbar', 'sj-copy-seed',
      'sj-set-modal', 'sj-set-summary', 'sj-set-warn', 'sj-set-old', 'sj-set-new', 'sj-set-new2',
      'sj-set-pass-save', 'sj-set-dir', 'sj-set-storage', 'sj-set-kv', 'sj-set-export', 'sj-set-import',
      'sj-set-name', 'sj-set-name-save',
      'sj-set-ava-pv', 'sj-set-ava-pick', 'sj-set-ava-clear', 'sj-set-ava-file', 'sj-theme-seg',
      'sj-set-bg-url', 'sj-set-bg-apply', 'sj-set-bg-upload', 'sj-set-bg-clear', 'sj-set-bg-save',
      'sj-share-btn', 'sj-share-modal', 'sj-share-url', 'sj-share-hint', 'sj-share-copy', 'sj-share-stop',
      'sj-setup-modal', 'sj-setup-pass', 'sj-setup-pass2', 'sj-setup-hint', 'sj-setup-submit',
      'sj-pop'
    ].forEach(function (id) { els[id] = $('#' + id); });
  }

  // 侧栏标题被截断时，浮层显示完整标题
  function showListTip(item, text) {
    var tip = els['sj-list-tip'];
    if (!tip || !text) return;
    tip.textContent = text;
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.classList.add('sj-on');
    var r = item.getBoundingClientRect();
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = r.right + 10;
    if (left + tw > window.innerWidth - 8) left = Math.max(8, Math.min(r.left + 8, window.innerWidth - tw - 8));
    var top = r.top + 4;
    if (top + th > window.innerHeight - 8) top = Math.max(8, window.innerHeight - th - 8);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function hideListTip() {
    var tip = els['sj-list-tip'];
    if (tip) tip.classList.remove('sj-on');
  }

  function toast(msg) {
    els['sj-toast'].textContent = msg;
    els['sj-toast'].classList.add('sj-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { els['sj-toast'].classList.remove('sj-on'); }, 1900);
  }

  /* ---------------- 应用内输入框 / 确认框（替代浏览器的 prompt、confirm） ---------------- */
  function sjDialog(opts) {
    return new Promise(function (resolve) {
      var o = opts || {};
      var mask = document.createElement('div');
      mask.className = 'sj-dlg';
      var box = document.createElement('div');
      box.className = 'sj-dlg-box';

      if (o.title) {
        var h = document.createElement('h4');
        h.textContent = o.title;
        box.appendChild(h);
      }
      if (o.message) {
        var p = document.createElement('p');
        p.textContent = o.message;
        box.appendChild(p);
      }

      var input = null;
      if (o.input) {
        input = document.createElement('input');
        input.type = 'text';
        input.value = o.value || '';
        input.placeholder = o.placeholder || '';
        input.maxLength = o.maxLength || 40;
        input.setAttribute('autocomplete', 'off');
        box.appendChild(input);
      }

      var acts = document.createElement('div');
      acts.className = 'sj-dlg-acts';
      var cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'sj-btn';
      cancel.textContent = o.cancelText || '取消';
      var ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'sj-btn sj-primary';
      ok.textContent = o.okText || '确定';
      acts.appendChild(cancel);
      acts.appendChild(ok);
      box.appendChild(acts);
      mask.appendChild(box);
      // 挂在随手记根节点里：主题变量（.sj-light/.sj-dark）才生效
      var host = document.getElementById('sj-note-root') || document.body;
      host.appendChild(mask);

      var closed = false;
      function close(val) {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(val);
      }
      function submit() {
        if (!input) return close(true);
        var v = String(input.value || '').trim();
        if (o.required && !v) {
          input.style.borderColor = '#e5484d';
          try { input.focus(); } catch (e) {}
          return;
        }
        close(v);
      }
      function onKey(e) {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(input ? null : false); }
      }
      ok.addEventListener('click', function (e) { e.preventDefault(); submit(); });
      cancel.addEventListener('click', function (e) { e.preventDefault(); close(input ? null : false); });
      mask.addEventListener('click', function (e) { if (e.target === mask) close(input ? null : false); });
      document.addEventListener('keydown', onKey, true);

      setTimeout(function () {
        try {
          if (input) { input.focus(); input.select(); } else { ok.focus(); }
        } catch (e) {}
      }, 60);
    });
  }

  // 输入框：Promise<string|null>，取消返回 null
  function sjAsk(opts) {
    var o = opts || {};
    o.input = true;
    return sjDialog(o);
  }
  // 确认框：Promise<boolean>
  function sjConfirm(opts) {
    var o = opts || {};
    o.input = false;
    return sjDialog(o).then(function (v) { return v === true; });
  }

  /** 选文件夹弹窗：一个下拉框 + 展开的选项，'' = 未分类，null = 取消 */
  function sjPickFolder(opts) {
    var o = opts || {};
    return new Promise(function (resolve) {
      var items = [{ id: '', name: '未分类', depth: 0, path: '未分类', count: state.notes.filter(function (n) { return !n.folderId || !folderName(n.folderId); }).length }];
      flatFolders().forEach(function (it) {
        items.push({
          id: it.folder.id,
          name: it.folder.name,
          depth: it.depth + 1,
          path: folderPath(it.folder.id),
          count: state.notes.filter(function (n) { return n.folderId === it.folder.id; }).length
        });
      });
      var cur = o.current || '';
      function labelOf(fid) { return fid ? (folderPath(fid) || '未分类') : '未分类'; }

      var mask = document.createElement('div');
      mask.className = 'sj-dlg';
      var box = document.createElement('div');
      box.className = 'sj-dlg-box sj-fp-box';

      var h = document.createElement('h4');
      h.textContent = o.title || '选一个文件夹';
      box.appendChild(h);

      // 下拉框本体
      var sel = document.createElement('div');
      sel.className = 'sj-fp-sel';
      var combo = document.createElement('button');
      combo.type = 'button';
      combo.className = 'sj-fp-combo';
      combo.innerHTML = '<span class="nm"></span><i class="ar">▾</i>';
      sel.appendChild(combo);

      var panel = document.createElement('div');
      panel.className = 'sj-fp-panel';
      var many = items.length > 9;
      var search = null;
      if (many) {
        search = document.createElement('input');
        search.type = 'text';
        search.className = 'sj-fp-search2';
        search.placeholder = '搜索文件夹';
        search.setAttribute('autocomplete', 'off');
        panel.appendChild(search);
      }
      var list = document.createElement('div');
      list.className = 'sj-fp-list2';
      function rowHtml(it) {
        var pad = it.depth ? new Array(Math.min(it.depth, 4) + 1).join('　') + '└ ' : '';
        return '<button type="button" class="sj-fp-opt" data-fid="' + esc(it.id) + '" data-name="' + esc(it.path) + '">' +
          icon(it.id ? 'folder' : 'list', 13) +
          '<span class="nm">' + esc(pad + it.name) + '</span>' +
          (it.count ? '<span class="ct">' + it.count + '</span>' : '') +
          '</button>';
      }
      list.innerHTML = items.map(rowHtml).join('') + '<div class="sj-fp-none" hidden>没有匹配的文件夹</div>';
      panel.appendChild(list);
      sel.appendChild(panel);
      box.appendChild(sel);

      var acts = document.createElement('div');
      acts.className = 'sj-dlg-acts';
      var cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'sj-btn';
      cancel.textContent = '取消';
      var ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'sj-btn sj-primary';
      ok.textContent = '确定';
      acts.appendChild(cancel);
      acts.appendChild(ok);
      box.appendChild(acts);
      mask.appendChild(box);

      var host = document.getElementById('sj-note-root') || document.body;
      host.appendChild(mask);

      function paint() {
        combo.querySelector('.nm').textContent = labelOf(cur);
        list.querySelectorAll('.sj-fp-opt').forEach(function (b) {
          b.classList.toggle('sj-on', (b.getAttribute('data-fid') || '') === cur);
        });
      }
      var opened = false;
      function setOpen(on) {
        opened = !!on;
        panel.classList.toggle('sj-open', opened);
        combo.classList.toggle('sj-open', opened);
        if (opened) {
          // 弹窗贴着屏幕下沿时朝上弹，别把选项顶出屏幕
          panel.classList.remove('sj-up');
          var rc = combo.getBoundingClientRect();
          var below = window.innerHeight - rc.bottom - 16;
          var need = Math.min(window.innerHeight * 0.4, 232) + 14;
          if (below < need && rc.top > below) panel.classList.add('sj-up');
          var on2 = list.querySelector('.sj-fp-opt.sj-on');
          if (on2 && on2.scrollIntoView) { try { on2.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
          if (many && search && !isMobile()) { try { search.focus(); } catch (e) {} }
        }
      }
      paint();
      setOpen(false);            // 先只露一个下拉框，点它才展开选项

      var closed = false;
      function close(val) {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(val);
      }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          if (opened) setOpen(false); else close(null);   // 先收下拉，再关弹窗
          return;
        }
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(cur); }
      }
      combo.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!opened); });
      list.addEventListener('click', function (e) {
        var b = e.target.closest('.sj-fp-opt');
        if (!b) return;
        cur = b.getAttribute('data-fid') || '';
        paint();
        setOpen(false);            // 选完收起，像原生下拉那样
      });
      if (search) {
        search.addEventListener('input', function () {
          var q = String(search.value || '').trim().toLowerCase();
          var shown = 0;
          list.querySelectorAll('.sj-fp-opt').forEach(function (b) {
            var hit = !q || String(b.getAttribute('data-name') || '').toLowerCase().indexOf(q) >= 0;
            b.style.display = hit ? '' : 'none';
            if (hit) shown++;
          });
          var none = list.querySelector('.sj-fp-none');
          if (none) none.hidden = shown > 0;
        });
      }
      cancel.addEventListener('click', function () { close(null); });
      ok.addEventListener('click', function () { close(cur); });
      // 点下拉以外的地方先收起，再点一次才关弹窗
      box.addEventListener('click', function (e) {
        if (opened && e.target !== mask && !sel.contains(e.target) && !acts.contains(e.target)) setOpen(false);
      });
      mask.addEventListener('click', function (e) {
        if (e.target !== mask) return;
        if (opened) setOpen(false); else close(null);
      });
      document.addEventListener('keydown', onKey, true);
      setTimeout(function () { try { ok.focus(); } catch (e) {} }, 60);
    });
  }

  // 复制到剪贴板：优先 async API，被浏览器限制时退回 execCommand
  function copyText(text, okMsg) {
    function done() { toast(okMsg || '已复制'); }
    function fallback() {
      try {
        var ta2 = document.createElement('textarea');
        ta2.value = text;
        ta2.setAttribute('readonly', 'readonly');
        ta2.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta2);
        ta2.select();
        ta2.setSelectionRange(0, ta2.value.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta2);
        if (ok) done(); else toast('复制失败，请手动选择文字');
      } catch (e) {
        toast('复制失败，请手动选择文字');
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  function updateStatus(text, warn) {
    if (text) els['sj-state-text'].textContent = text;
    els['sj-state-dot'].classList.toggle('sj-warn', !!warn);
  }

  function currentNote() {
    if (!state.currentId) return null;
    return state.notes.filter(function (n) { return n.id === state.currentId; })[0] || null;
  }

  function readOrder() {
    try { var a = JSON.parse(LSX.getItem(LS.order) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeOrder(ids) {
    try { LSX.setItem(LS.order, JSON.stringify(ids || [])); } catch (e) {}
  }

  /* ---------------- 文件夹 ---------------- */
  function readFold() {
    try { var a = JSON.parse(LSX.getItem(LS.fold) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeFold(ids) {
    try { LSX.setItem(LS.fold, JSON.stringify(ids || [])); } catch (e) {}
  }
  function isCollapsed(fid) { return readFold().indexOf(fid) >= 0; }
  function toggleFold(fid) {
    var a = readFold();
    var i = a.indexOf(fid);
    if (i >= 0) a.splice(i, 1); else a.push(fid);
    writeFold(a);
    renderList();
  }
  function folderName(fid) {
    var f = state.folders.filter(function (x) { return x.id === fid; })[0];
    return f ? f.name : '';
  }
  function folderById(fid) {
    return state.folders.filter(function (x) { return x.id === fid; })[0] || null;
  }
  /** 目录层级：根文件夹 = 0 */
  function folderDepth(fid) {
    var d = 0, f = folderById(fid), guard = 0;
    while (f && f.parentId && guard++ < 20) { d++; f = folderById(f.parentId); }
    return d;
  }
  /** 文件夹的完整路径：工作 / 2026 归档 */
  function folderPath(fid) {
    var names = [], f = folderById(fid), guard = 0;
    while (f && guard++ < 20) { names.unshift(f.name); f = f.parentId ? folderById(f.parentId) : null; }
    return names.join(' / ');
  }
  /** 按树序铺平（父在前、子紧随），供选择器使用 */
  function flatFolders() {
    var out = [];
    (function walk(pid, depth) {
      if (depth > 6) return;
      state.folders.forEach(function (f) {
        if ((f.parentId || '') !== pid) return;
        out.push({ folder: f, depth: depth });
        walk(f.id, depth + 1);
      });
    })('', 0);
    return out;
  }
  /** 上次拿到的文件夹列表（缓存一份，弱网或刚打开时先显示，不至于空白） */
  function readFolderCache() {
    try {
      var a = JSON.parse(LSX.getItem(LS.folders) || '[]');
      return Array.isArray(a) ? sortFolders(a.filter(function (f) { return f && f.id; })) : [];
    } catch (e) { return []; }
  }
  function writeFolderCache(list) {
    try { LSX.setItem(LS.folders, JSON.stringify(list || [])); } catch (e) {}
  }
  /** 统一排序：order 小的在前，同龄按创建时间 —— 服务端已排好，前端再排一次保证缓存/接口一致 */
  function sortFolders(list) {
    return (list || []).slice().sort(function (a, b) {
      var ao = a.order == null ? 0 : a.order, bo = b.order == null ? 0 : b.order;
      if (ao !== bo) return ao - bo;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
  }
  function loadFolders() {
    if (!state.token) { state.folders = []; return Promise.resolve([]); }
    if (state.folderReq) return state.folderReq;
    state.folderReq = api('/folders').then(function (d) {
      state.folders = sortFolders(d.folders || []);
      state.foldersReady = true;
      // 打开/登录进来默认全部收起：把这一层的所有文件夹都记成折叠
      if (!state.foldInit) {
        state.foldInit = true;
        writeFold(state.folders.map(function (f) { return f.id; }));
      }
      writeFolderCache(state.folders);
      return state.folders;
    }).catch(function () { return state.folders; }).then(function (list) {
      state.folderReq = null;
      return list;
    });
    return state.folderReq;
  }
  /** 文件夹拖动后按新顺序写回服务端（同一父级内 order 越小越靠前） */
  function persistFolderOrder() {
    if (!state.token) return;
    var groups = {};
    state.folders.forEach(function (f) {
      var p = f.parentId || '';
      (groups[p] = groups[p] || []).push(f);
    });
    var seq = [];
    Object.keys(groups).forEach(function (p) {
      groups[p].forEach(function (f, i) { f.order = i + 1; seq.push({ id: f.id, order: f.order }); });
    });
    writeFolderCache(state.folders);   // 顺带把本地缓存里的 order 对齐，下次首屏不至于还按旧序
    seq.reduce(function (pr, x) {
      return pr.then(function () {
        return api('/folders/' + x.id, { method: 'PUT', body: { order: x.order } })
          .catch(function () {});
      });
    }, Promise.resolve());
  }

  /** 把某层及其所有上级都展开，免得刚拖进去的东西藏在折叠里 */
  function expandFolderChain(fid) {
    var guard = 0;
    while (fid && guard++ < 30) {
      if (isCollapsed(fid)) writeFold(readFold().filter(function (x) { return x !== fid; }));
      var f = folderById(fid);
      fid = f ? (f.parentId || '') : '';
    }
  }

  /** 把文件夹挂到别的文件夹下（parentId 为空 = 提到顶层），跨层级拖动松手时调用 */
  function moveFolderTo(fid, parentId) {
    var f = folderById(fid);
    if (!f) return;
    parentId = parentId || '';
    if ((f.parentId || '') === parentId) return;
    api('/folders/' + fid, { method: 'PUT', body: { parentId: parentId } }).then(function (d) {
      var saved = (d && d.folder) || {};
      f.parentId = saved.parentId || '';
      expandFolderChain(parentId);
      writeFolderCache(state.folders);
      return loadFolders();
    }).then(function () {
      renderList();
      toast(parentId ? '已移到「' + folderName(parentId) + '」里' : '已移到顶层');
    }).catch(function (e) { toast(e.message || '移动失败'); });
  }

  function createFolder(parentId) {
    if (parentId && typeof parentId !== 'string') parentId = '';   // 兜底：事件对象之类的一律当顶层
    if (!state.token) return toast('登录后才能建文件夹');
    var parent = parentId ? folderById(parentId) : null;
    if (parent && folderDepth(parent.id) >= 3) return toast('最多 4 层目录，别套太深了');
    sjAsk({
      title: parent ? '在「' + parent.name + '」下新建子文件夹' : '新建文件夹',
      placeholder: '比如 工作 / 随笔 / 收藏',
      okText: '创建',
      required: true,
      maxLength: 24
    }).then(function (name) {
      if (name == null) return;
      if (!name) return toast('文件夹名字不能为空');
      api('/folders', { method: 'POST', body: { name: name, parentId: parentId || '' } }).then(function (d) {
        state.folders.push(d.folder);
        writeFolderCache(state.folders);
        if (parentId && isCollapsed(parentId)) toggleFold(parentId);
        renderList();
        toast('已新建' + (parentId ? '子文件夹' : '文件夹') + '「' + d.folder.name + '」');
      }).catch(function (e) { toast(e.message || '新建失败'); });
    });
  }
  function renameFolder(fid) {
    var old = folderName(fid);
    sjAsk({
      title: '重命名文件夹',
      value: old || '',
      okText: '保存',
      required: true,
      maxLength: 24
    }).then(function (name) {
      if (name == null || name === old) return;
      if (!name) return toast('文件夹名字不能为空');
      api('/folders/' + fid, { method: 'PUT', body: { name: name } }).then(function (d) {
        state.folders = state.folders.map(function (f) { return f.id === fid ? d.folder : f; });
        writeFolderCache(state.folders);
        renderList();
        toast('已改名');
      }).catch(function (e) { toast(e.message || '改名失败'); });
    });
  }
  function removeFolder(fid) {
    var cnt = state.notes.filter(function (n) { return n.folderId === fid; }).length;
    var kids = state.folders.filter(function (f) { return (f.parentId || '') === fid; }).length;
    sjConfirm({
      title: '删除文件夹「' + folderName(fid) + '」？',
      message: '里面的 ' + cnt + ' 条笔记会退回「未分类」，笔记本身不会删。' +
        (kids ? ' 下面的 ' + kids + ' 个子文件夹会移到上一级，不会一起删掉。' : ''),
      okText: '删除',
      cancelText: '取消'
    }).then(function (ok) {
      if (!ok) return;
      api('/folders/' + fid, { method: 'DELETE' }).then(function () {
        state.notes.forEach(function (n) { if (n.folderId === fid) delete n.folderId; });
        return loadFolders();          // 子文件夹被服务端提上来，以服务端为准重画
      }).then(function () {
        renderList();
        toast('文件夹已删除，笔记已退回未分类');
      }).catch(function (e) { toast(e.message || '删除失败'); });
    });
  }
  // 文件夹右侧「⋯」/ 右键的小菜单（新建笔记 / 新建子文件夹 / 重命名 / 删除）
  function showFolderMenu(fid, anchor, point) {
    var old = document.getElementById('sj-folder-menu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var light = false;
    try { light = !!document.querySelector('#sj-note-root.sj-light'); } catch (e) {}
    var bg = light ? '#fff' : '#1b1f2e';
    var fg = light ? '#182033' : '#eef1fa';
    var bd = light ? 'rgba(16,22,45,.12)' : 'rgba(255,255,255,.14)';
    var hv = light ? 'rgba(16,22,45,.06)' : 'rgba(255,255,255,.08)';

    var box = document.createElement('div');
    box.id = 'sj-folder-menu';
    box.style.cssText = 'position:fixed;z-index:2147483000;min-width:136px;padding:4px;border-radius:10px;'
      + 'background:' + bg + ';border:1px solid ' + bd + ';box-shadow:0 14px 36px rgba(0,0,0,.28);display:flex;flex-direction:column;gap:2px;';

    [['new-note', '新建笔记'], ['new-sub', '新建子文件夹'], ['rename', '重命名'], ['delete', '删除文件夹']].forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = it[1];
      b.style.cssText = 'all:unset;display:block;padding:7px 10px;border-radius:7px;font-size:12.5px;cursor:pointer;color:' + fg + ';'
        + (it[0] === 'delete' ? 'color:#f0687a;' : '');
      b.addEventListener('mouseenter', function () { b.style.background = hv; });
      b.addEventListener('mouseleave', function () { b.style.background = 'transparent'; });
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        close();
        if (it[0] === 'new-note') newNote(fid);
        else if (it[0] === 'new-sub') createFolder(fid);
        else if (it[0] === 'rename') renameFolder(fid);
        else removeFolder(fid);
      });
      box.appendChild(b);
    });

    document.body.appendChild(box);
    var r = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y } : anchor.getBoundingClientRect();
    var w = box.offsetWidth || 136, h = box.offsetHeight || 110;
    var left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    var top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    box.style.left = left + 'px';
    box.style.top = top + 'px';

    function close() {
      if (box.parentNode) box.parentNode.removeChild(box);
      document.removeEventListener('click', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
    }
    function onDoc(ev) { if (!box.contains(ev.target)) close(); }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    setTimeout(function () {
      document.addEventListener('click', onDoc, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
  }

  function moveNoteToFolder(id, fid) {
    var n = state.notes.filter(function (x) { return x.id === id; })[0];
    if (!n) return;
    if ((n.folderId || '') === (fid || '')) return;
    // 落进去的文件夹要是折叠着的，顺手展开，免得笔记看起来凭空消失
    if (fid && isCollapsed(fid)) {
      var fold = readFold().filter(function (x) { return x !== fid; });
      writeFold(fold);
    }
    if (!state.token || String(n.id).indexOf('local_') === 0) {
      if (fid) n.folderId = fid; else delete n.folderId;
      renderList();
      return;
    }
    var body = { folderId: fid || '' };
    api('/notes/' + n.id, { method: 'PUT', body: body }).then(function (d) {
      var saved = d.note || {};
      n.folderId = saved.folderId || fid || '';
      if (!n.folderId) delete n.folderId;
      renderList();
      toast(fid ? '已移到「' + folderName(fid) + '」' : '已移到未分类');
    }).catch(function (e) { toast(e.message || '移动失败'); });
  }

  function sortGroup(list, order) {
    return list.slice().sort(function (a, b) {
      var ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      if (ia < 0 && ib < 0) return (b.updatedAt || 0) - (a.updatedAt || 0);
      if (ia < 0) return -1;
      if (ib < 0) return 1;
      return ia - ib;
    });
  }

  function itemHtml(n) {
    return '<div class="sj-item' + (n.id === state.currentId ? ' sj-active' : '') + '" data-id="' + n.id + '" data-fid="' + esc(n.folderId || '') + '" draggable="' + (NATIVE_DRAG ? 'true' : 'false') + '">' +
      '<div class="sj-item-head"><div class="sj-item-title">' + esc(n.title || '未命名笔记') + '</div>' +
      (n.folderId ? '<span class="sj-folder-tag" title="所属文件夹">' + esc(folderName(n.folderId)) + '</span>' : '') + '</div>' +
      '<div class="sj-item-meta"><span>' + esc(fmtTime(n.updatedAt)) + '</span>' +
        '<span class="sj-meta-right">' + (n.shareId ? '<span class="sj-share-tag">已分享</span>' : '') +
        (n.content || '').length + ' 字</span></div>' +
      '</div>';
  }

  function renderList() {
    hideListTip();     // 列表重画时先收掉「完整标题」浮层，否则拖完会留一个白框
    // 没登录就没有文件夹（文件夹存在服务器上），按钮一起藏起来
    var folderNewBtn = $('#sj-folder-new');
    if (folderNewBtn) folderNewBtn.style.display = state.token ? '' : 'none';
    var welFolderBtn = $('#sj-wel-folder');
    if (welFolderBtn) welFolderBtn.style.display = state.token ? '' : 'none';
    paintFolderPill();
    // 一篇都没打开时：欢迎页必须真的露出来（未登录首次进来也是这条路径）
    if (!state.currentId && els['sj-blank']) paintEditor();     // 欢迎页统计也跟着列表更新
    var q = state.query.trim().toLowerCase();
    var notes = state.notes.filter(function (n) {
      if (!q) return true;
      return (n.title || '').toLowerCase().indexOf(q) >= 0 || (n.content || '').toLowerCase().indexOf(q) >= 0;
    });
    var order = readOrder();

    // 搜索时铺平成一张列表，不做分组，找起来最快
    if (q) {
      if (!notes.length) {
        els['sj-list'].innerHTML = '<div class="sj-empty">没有匹配的笔记</div>';
        return;
      }
      els['sj-list'].innerHTML = sortGroup(notes, order).map(itemHtml).join('');
      return;
    }

    var loose = sortGroup(notes.filter(function (n) { return !n.folderId || !folderName(n.folderId); }), order);
    if (!state.folders.length && !loose.length) {
      els['sj-list'].innerHTML = '<div class="sj-empty">' +
        (state.token ? '还没有笔记，点上面「新建笔记」' : '还没有本机笔记<br>这里写的只留在本机，登录后看的是服务器上那批')
        + '</div>';
      return;
    }

    // 文件夹是树：根文件夹 + 子文件夹，子级缩进显示在父级正文里
    function renderFolder(f, depth) {
      var inside = sortGroup(notes.filter(function (n) { return n.folderId === f.id; }), order);
      var kids = state.folders.filter(function (x) { return (x.parentId || '') === f.id; });
      var collapsed = isCollapsed(f.id);
      var body = '';
      if (!collapsed) {
        body = inside.map(itemHtml).join('') + kids.map(function (k) { return renderFolder(k, depth + 1); }).join('');
        if (!body) body = '<div class="sj-folder-empty">空文件夹，把笔记拖进来</div>';
      }
      return '<div class="sj-folder' + (collapsed ? ' sj-collapsed' : '') + '" data-fid="' + f.id + '" data-depth="' + depth + '">' +
        '<div class="sj-folder-head" data-fid="' + f.id + '" draggable="' + (NATIVE_DRAG ? 'true' : 'false') + '" title="' + esc(f.name) + '（拖动排序，拖笔记到这里可移入，右键更多）">' +
          '<span class="sj-folder-arrow">' + (collapsed ? '▸' : '▾') + '</span>' +
          '<span class="sj-folder-icon">' + icon('folder', 14) + '</span>' +
          '<span class="sj-folder-name">' + esc(f.name) + '</span>' +
          '<span class="sj-folder-count">' + inside.length + '</span>' +
          '<button class="sj-folder-more" data-fid="' + f.id + '" title="更多：新建笔记 / 新建子文件夹 / 重命名 / 删除">⋯</button>' +
        '</div>' +
        '<div class="sj-folder-body">' + body + '</div>' +
        '</div>';
    }
    var html = state.folders
      .filter(function (f) { return !f.parentId || !folderById(f.parentId); })
      .map(function (f) { return renderFolder(f, 0); }).join('');


    // 未分类笔记放在文件夹后面，整块作为一个投放区（拖到这里 = 移出文件夹）
    html += '<div class="sj-loose" data-fid="">' +
      (state.folders.length ? '<div class="sj-loose-head">未分类<span class="sj-folder-count">' + loose.length + '</span></div>' : '') +
      '<div class="sj-loose-body">' + loose.map(itemHtml).join('') + '</div></div>';

    if (!state.notes.length) {
      html = '<div class="sj-empty">' + (state.token ? '还没有笔记，点上面「新建笔记」' : '这里写的只留在本机，不会上传服务器') + '</div>' + html;
    }
    els['sj-list'].innerHTML = html;
  }

  /** 文件夹拖完：按 DOM 顺序重排 state.folders 并写回服务端 */
  function finishFolderSort() {
    var byFid = {};
    state.folders.forEach(function (f) { byFid[f.id] = f; });
    // 目录是树：每个父级各自按 DOM 里的先后顺序编号；
    // 折叠起来的子文件夹没进 DOM，保持原来的相对位置（别被挤到末尾）
    var dom = {}, old = {};
    [].forEach.call(els['sj-list'].querySelectorAll('.sj-folder'), function (el) {
      var f = byFid[el.getAttribute('data-fid')];
      if (!f) return;
      var p = f.parentId || '';
      (dom[p] = dom[p] || []).push(f);
    });
    if (!Object.keys(dom).length) return;
    state.folders.forEach(function (f) {
      var p = f.parentId || '';
      (old[p] = old[p] || []).push(f);
    });
    var groups = {};
    Object.keys(old).forEach(function (p) {
      var arr = dom[p];
      if (!arr) { groups[p] = old[p].slice(); return; }
      var merged = arr.slice();
      old[p].forEach(function (f) { if (merged.indexOf(f) < 0) merged.push(f); });
      groups[p] = merged;
    });
    Object.keys(dom).forEach(function (p) { if (!groups[p]) groups[p] = dom[p].slice(); });

    var next = [], seen = {};
    (function walk(pid, depth) {
      if (depth > 8) return;
      (groups[pid] || []).forEach(function (f) {
        if (seen[f.id]) return;
        seen[f.id] = 1;
        next.push(f);
        walk(f.id, depth + 1);
      });
    })('', 0);
    state.folders.forEach(function (f) { if (!seen[f.id]) { seen[f.id] = 1; next.push(f); } });
    state.folders = next;
    writeFolderCache(state.folders);
    renderList();
    persistFolderOrder();
  }

  /** 笔记拖完：按 DOM 顺序写本地顺序 */
  function finishNoteSort() {
    var ids = [].map.call(els['sj-list'].querySelectorAll('.sj-item'), function (el) {
      return el.getAttribute('data-id');
    });
    var rest = readOrder().filter(function (id) { return ids.indexOf(id) < 0; });
    writeOrder(ids.filter(Boolean).concat(rest));
    renderList();
  }

  /** 页脚那颗「所属文件夹」小胶囊：跟着当前笔记走 */
  function paintFolderPill() {
    var btn = $('#sj-note-folder');
    if (!btn) return;
    var n = currentNote();
    if (!n) { btn.style.display = 'none'; return; }
    var fname = n.folderId ? (folderName(n.folderId) || '未分类') : '未分类';
    btn.style.display = '';
    var label = btn.querySelector('span');
    if (label) label.textContent = fname;
    btn.title = '所属文件夹：' + fname + '（点击更换）';
  }

  function paintEditor() {
    var n = currentNote();
    var text = n ? (n.content || '') : '';
    els['sj-note-title'].value = n ? n.title : '';
    els['sj-note-input'].value = text;
    growTa();
    els['sj-count'].textContent = text.length + ' 字';
    paintFolderPill();
    // 有内容的笔记（= 已经保存过的文档）默认看预览；空白新笔记直接进编辑
    // 一篇没打开时也按预览算：否则欢迎页会套上「编辑态白纸」，底色和预览页对不上
    setMode(!n ? 'preview' : (text.trim() ? 'preview' : 'edit'));
    paintShareState(n);
    // 一篇都没打开：标题、正文、工具栏都收起，只留一张引导卡
    var has = !!n;
    els['sj-note-title'].disabled = !has;
    els['sj-note-title'].placeholder = has ? '标题' : '还没打开笔记';
    ['sj-save-btn', 'sj-share-btn', 'sj-del-btn'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.disabled = !has;
    });
    var modeBtn = document.getElementById('sj-mode-btn');
    if (modeBtn) modeBtn.disabled = !has;
    if (!has) {
      els['sj-note-input'].hidden = true;
      els['sj-note-preview'].hidden = true;
      els['sj-toolbar'].style.display = 'none';
    }
    if (els['sj-blank']) {
      els['sj-blank'].hidden = has;
      if (!has) renderWelcome();
    }
    // 没打开笔记就别显示「编辑中」，不然像已经在一篇空白笔记里
    if (els['sj-body']) els['sj-body'].classList.toggle('sj-no-note', !has);
  }

  // 欢迎页：问候 + 数据概况 + 最近编辑（登录后默认停在这里）
  function renderWelcome() {
    var hi = document.getElementById('sj-wel-hi');
    var sub = document.getElementById('sj-wel-sub');
    var ava = document.getElementById('sj-wel-ava');
    var wrap = document.getElementById('sj-wel-recent');
    var list = document.getElementById('sj-wel-list');
    if (!hi || !sub) return;
    var loc = document.getElementById('sj-wel-local');
    if (loc) loc.hidden = !!state.token;            // 登录了就不提“只在浏览器里”
    var name = state.displayName || '';
    var g = typeof greeting === 'function' ? greeting() : '你好';
    hi.textContent = name ? g + '，' + name : g;
    if (ava) {   // 上传了头像优先用图片；否则有名字显示首字；都没登录就用品牌标
      var av = assetUrl(state.avatar);
      ava.classList.toggle('sj-wel-ava-img', !!av);
      ava.classList.toggle('sj-wel-ava-txt', !av && !!name);
      ava.style.backgroundImage = av ? 'url("' + av + '")' : '';
      ava.textContent = (!av && name) ? name.slice(0, 1) : '';
      if (av) {   // 图加载失败就退回首字，不留空白圆块
        var avProbe = new Image();
        avProbe.onerror = function () {
          ava.classList.remove('sj-wel-ava-img');
          ava.classList.add('sj-wel-ava-txt');
          ava.style.backgroundImage = '';
          ava.textContent = name ? name.slice(0, 1) : '';
        };
        avProbe.src = av;
      }
    }
    var noteCount = state.notes.length;
    var folders = (state.folders || []).length;
    var mob = isMobile();
    sub.textContent = noteCount
      ? '共 ' + noteCount + ' 篇笔记' + (folders ? ' · ' + folders + ' 个文件夹' : '') + (mob ? '' : ' · 挑一篇继续，或新建一篇')
      : '还没有笔记，点下面新建第一篇';
    if (!wrap || !list) return;
    var recent = state.notes.slice()
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
      .slice(0, 6);
    if (!recent.length) { wrap.hidden = true; list.innerHTML = ''; return; }
    wrap.hidden = false;
    list.innerHTML = recent.map(function (n) {
      var fid = n.folderId || '';
      return '<button type="button" class="sj-wel-row" data-wel-id="' + esc(n.id) + '">' +
        '<b>' + esc(n.title || '未命名笔记') + '</b>' +
        (fid ? '<i>' + esc(folderName(fid) || '文件夹') + '</i>' : '') +
        '<em>' + esc(fmtTime(n.updatedAt)) + '</em>' +
        '</button>';
    }).join('');
  }

  // 这篇有没有分享出去：按钮高亮 + 提示文字
  function paintShareState(n) {
    var btn = els['sj-share-btn'];
    if (!btn) return;
    var on = !!(n && n.shareId);
    btn.classList.toggle('sj-shared', on);
    btn.title = on ? '这篇已经分享出去了（点开可复制或取消）' : '分享这篇（生成只读链接）';
  }

  function setMode(mode) {
    if (mode !== 'preview') mode = 'edit';
    state.mode = mode;
    var editing = mode === 'edit';
    els['sj-note-input'].hidden = !editing;
    els['sj-note-preview'].hidden = editing;
    // 编辑态给整页挂个标记：写字的区域抬成一张白纸，和预览一眼分得开
    if (els['sj-body']) els['sj-body'].classList.toggle('sj-editing', editing);
    if (editing) {
      // 进编辑态从头开始看，别接着上次别人的半截位置
      var ti = els['sj-note-input'];
      if (ti) ti.scrollTop = 0;
      requestAnimationFrame(function () { growTaNow(); paintHl(); });
      // 再兜两次：刚切进编辑态那一瞬间布局可能还没算好，晚一步补画
      setTimeout(paintHl, 80);
      setTimeout(function () { growTaNow(); paintHl(); }, 240);
    } else {
      // 回预览：把编辑态的代码块底色层收干净。纸在预览态是 display:contents，
      // 层上的 div 会按面板坐标整体漂到别处，看着就像凭空多出一块色斑
      var hlPrev = document.getElementById('sj-hl');
      if (hlPrev) { hlPrev.innerHTML = ''; hlPrev.style.display = 'none'; }
      hlSig = '';
    }
    els['sj-toolbar'].style.display = editing ? '' : 'none';
    // 编辑与预览合并成一个按钮：预览态显示「编辑」，编辑态显示「完成」（电脑、手机一致）
    var btn = document.getElementById('sj-mode-btn');
    if (btn) {
      btn.innerHTML = icon(editing ? 'check' : 'pencil', 14) + (editing ? '完成' : '编辑');
      btn.setAttribute('data-mode', editing ? 'preview' : 'edit');
      btn.classList.toggle('sj-on', !editing);
      btn.classList.toggle('sj-exit', editing);
      btn.title = editing ? '完成并保存' : '进入编辑';
      if (isMobile()) btn.title = editing ? '完成并保存' : '进入编辑';
    }
    try { LSX.setItem(MD_LS, mode); } catch (e) {}
    if (!editing) renderPreview();
  }

  function enterEdit() {
    setMode('edit');
    var el = els['sj-note-input'];
    if (!el) return;
    try {
      el.focus();
      el.selectionStart = el.selectionEnd = el.value.length;
    } catch (e) {}
  }

  // 完成：先存，再切回预览
  function exitEdit() {
    var btn = document.getElementById('sj-mode-btn');
    if (btn) btn.classList.add('sj-busy');
    var p = save({ manual: true, toPreview: true });
    setMode('preview');
    if (btn) btn.classList.remove('sj-busy');
    return p;
  }

  /* ================= 编辑器功能区（全部按钮化，小白不用记语法） ================= */
  var MD_LS = 'sj_note_mode';
  var SIDE_LS = 'sj_side_hidden';
  // 全部 emoji，按 Unicode 分类（共 1763 个；肤色变体与 ZWJ 组合已剔除）
  // 有鼠标（能 hover）才挂原生 draggable；纯触屏交给长按那套逻辑，免得系统拖动抢手势
  var NATIVE_DRAG = !(window.matchMedia && window.matchMedia('(hover: none)').matches);

  var EMOJI_CATS = [
    ['办公', ['📌','📍','📎','🖇️','📏','📐','✂️','🖊️','🖋️','✏️','🖌️','🖍️','📝','✒️','📄','📃','📑','📋','📊','📈','📉','🗒️','🗓️','📅','📆','🗂️','🗃️','🗄️','🗑️','📇','📁','📂','📦','📫','📮','🗳️','✉️','📧','📨','📩','📤','📥','💾','💿','📀','🖥️','💻','⌨️','🖱️','🖨️','📱','☎️','📞','📠','🧮','🔖','🏷️','🔑','🗝️','🔒','🔓','🔔','🔕','📢','📣','🔊','🔍','🔎','💡','🔦','⏰','⏱️','⏲️','⌛','⏳','⌚','🧭','🎯','🚀','🛠️','🔧','🔨','⚙️','🧰','🧲','💼','🧾','💹','💰','🏆','⭐','✅','❌','⚠️','❗','❓','ℹ️','🔗','🆗','🆕','🆒','🔝','▶️','⏸️','⏹️','⏺️','🔄','🔁','📶','🔋','🔌','🧷','🧵']],  // 113
    ['表情', ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','🫠','😉','😊','😇','🥰','😍','🤩','😘','😗','☺️','😚','😙','🥲','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🫢','🫣','🤫','🤔','🫡','🤐','🤨','😐','😑','😶','🫥','😏','😒','🙄','😬','🤥','🫨','😌','😔','😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','🤯','🤠','🥳','🥸','😎','🤓','🧐','😕','🫤','😟','🙁','☹️','😮','😯','😲','😳','🥺','🥹','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩','😫','🥱','😤','😡','😠','🤬','😈','👿','💀','☠️','💩','🤡','👹','👺','👻','👽','👾','🤖','😺','😸','😹','😻','😼','😽','🙀','😿','😾','🙈','🙉','🙊','💌','💘','💝','💖','💗','💓','💞','💕','💟','❣️','💔','❤️','🩷','🧡','💛','💚','💙','🩵','💜','🤎','🖤','🩶','🤍','💋','💯','💢','💥','💫','💦','💨','🕳️','💬','🗨️','🗯️','💭','💤']],  // 160
    ['人物手势', ['👋','🤚','🖐️','✋','🖖','🫱','🫲','🫳','🫴','🫷','🫸','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👈','👉','👆','🖕','👇','☝️','🫵','👍','👎','✊','👊','🤛','🤜','👏','🙌','🫶','👐','🤲','🤝','🙏','✍️','💅','🤳','💪','🦾','🦿','🦵','🦶','👂','🦻','👃','🧠','🫀','🫁','🦷','🦴','👀','👁️','👅','👄','🫦','👶','🧒','👦','👧','🧑','👱','👨','🧔','👩','🧓','👴','👵','🙍','🙎','🙅','🙆','💁','🙋','🧏','🙇','🤦','🤷','👮','🕵️','💂','🥷','👷','🫅','🤴','👸','👳','👲','🧕','🤵','👰','🤰','🫃','🫄','🤱','👼','🎅','🤶','🦸','🦹','🧙','🧚','🧛','🧜','🧝','🧞','🧟','🧌','💆','💇','🚶','🧍','🧎','🏃','💃','🕺','🕴️','👯','🧖','🧗','🤺','🏇','⛷️','🏂','🏌️','🏄','🚣','🏊','⛹️','🏋️','🚴','🚵','🤸','🤼','🤽','🤾','🤹','🧘','🛀','🛌','👭','👫','👬','💏','💑','🗣️','👤','👥','🫂','👪','👣']],  // 156
    ['动物自然', ['🐵','🐒','🦍','🦧','🐶','🐕','🦮','🐩','🐺','🦊','🦝','🐱','🐈','🦁','🐯','🐅','🐆','🐴','🫎','🫏','🐎','🦄','🦓','🦌','🦬','🐮','🐂','🐃','🐄','🐷','🐖','🐗','🐽','🐏','🐑','🐐','🐪','🐫','🦙','🦒','🐘','🦣','🦏','🦛','🐭','🐁','🐀','🐹','🐰','🐇','🐿️','🦫','🦔','🦇','🐻','🐨','🐼','🦥','🦦','🦨','🦘','🦡','🐾','🦃','🐔','🐓','🐣','🐤','🐥','🐦','🐧','🕊️','🦅','🦆','🦢','🦉','🦤','🪶','🦩','🦚','🦜','🪽','🪿','🐸','🐊','🐢','🦎','🐍','🐲','🐉','🦕','🦖','🐳','🐋','🐬','🦭','🐟','🐠','🐡','🦈','🐙','🐚','🪸','🪼','🐌','🦋','🐛','🐜','🐝','🪲','🐞','🦗','🪳','🕷️','🕸️','🦂','🦟','🪰','🪱','🦠','💐','🌸','💮','🪷','🏵️','🌹','🥀','🌺','🌻','🌼','🌷','🪻','🌱','🪴','🌲','🌳','🌴','🌵','🌾','🌿','☘️','🍀','🍁','🍂','🍃','🪹','🪺','🍄']],  // 148
    ['食物饮品', ['🍇','🍈','🍉','🍊','🍋','🍌','🍍','🥭','🍎','🍏','🍐','🍑','🍒','🍓','🫐','🥝','🍅','🫒','🥥','🥑','🍆','🥔','🥕','🌽','🌶️','🫑','🥒','🥬','🥦','🧄','🧅','🥜','🫘','🌰','🫚','🫛','🍞','🥐','🥖','🫓','🥨','🥯','🥞','🧇','🧀','🍖','🍗','🥩','🥓','🍔','🍟','🍕','🌭','🥪','🌮','🌯','🫔','🥙','🧆','🥚','🍳','🥘','🍲','🫕','🥣','🥗','🍿','🧈','🧂','🥫','🍱','🍘','🍙','🍚','🍛','🍜','🍝','🍠','🍢','🍣','🍤','🍥','🥮','🍡','🥟','🥠','🥡','🦀','🦞','🦐','🦑','🦪','🍦','🍧','🍨','🍩','🍪','🎂','🍰','🧁','🥧','🍫','🍬','🍭','🍮','🍯','🍼','🥛','☕','🫖','🍵','🍶','🍾','🍷','🍸','🍹','🍺','🍻','🥂','🥃','🫗','🥤','🧋','🧃','🧉','🧊','🥢','🍽️','🍴','🥄','🔪','🫙','🏺']],  // 133
    ['旅行地点', ['🌍','🌎','🌏','🌐','🗺️','🗾','🧭','🏔️','⛰️','🌋','🗻','🏕️','🏖️','🏜️','🏝️','🏞️','🏟️','🏛️','🏗️','🧱','🪨','🪵','🛖','🏘️','🏚️','🏠','🏡','🏢','🏣','🏤','🏥','🏦','🏨','🏩','🏪','🏫','🏬','🏭','🏯','🏰','💒','🗼','🗽','⛪','🕌','🛕','🕍','⛩️','🕋','⛲','⛺','🌁','🌃','🏙️','🌄','🌅','🌆','🌇','🌉','♨️','🎠','🛝','🎡','🎢','💈','🎪','🚂','🚃','🚄','🚅','🚆','🚇','🚈','🚉','🚊','🚝','🚞','🚋','🚌','🚍','🚎','🚐','🚑','🚒','🚓','🚔','🚕','🚖','🚗','🚘','🚙','🛻','🚚','🚛','🚜','🏎️','🏍️','🛵','🦽','🦼','🛺','🚲','🛴','🛹','🛼','🚏','🛣️','🛤️','🛢️','⛽','🛞','🚨','🚥','🚦','🛑','🚧','⚓','🛟','⛵','🛶','🚤','🛳️','⛴️','🛥️','🚢','✈️','🛩️','🛫','🛬','🪂','💺','🚁','🚟','🚠','🚡','🛰️','🚀','🛸','🛎️','🧳','⌛','⏳','⌚','⏰','⏱️','⏲️','🕰️','🕛','🕧','🕐','🕜','🕑','🕝','🕒','🕞','🕓','🕟','🕔','🕠','🕕','🕡','🕖','🕢','🕗','🕣','🕘','🕤','🕙','🕥','🕚','🕦','🌑','🌒','🌓','🌔','🌕','🌖','🌗','🌘','🌙','🌚','🌛','🌜','🌡️','☀️','🌝','🌞','🪐','⭐','🌟','🌠','🌌','☁️','⛅','⛈️','🌤️','🌥️','🌦️','🌧️','🌨️','🌩️','🌪️','🌫️','🌬️','🌀','🌈','🌂','☂️','☔','⛱️','⚡','❄️','☃️','⛄','☄️','🔥','💧','🌊']],  // 218
    ['活动', ['🎃','🎄','🎆','🎇','🧨','✨','🎈','🎉','🎊','🎋','🎍','🎎','🎏','🎐','🎑','🧧','🎀','🎁','🎗️','🎟️','🎫','🎖️','🏆','🏅','🥇','🥈','🥉','⚽','⚾','🥎','🏀','🏐','🏈','🏉','🎾','🥏','🎳','🏏','🏑','🏒','🥍','🏓','🏸','🥊','🥋','🥅','⛳','⛸️','🎣','🤿','🎽','🎿','🛷','🥌','🎯','🪀','🪁','🔫','🎱','🔮','🪄','🎮','🕹️','🎰','🎲','🧩','🧸','🪅','🪩','🪆','♠️','♥️','♦️','♣️','♟️','🃏','🀄','🎴','🎭','🖼️','🎨','🧵','🪡','🧶','🪢']],  // 85
    ['物品', ['👓','🕶️','🥽','🥼','🦺','👔','👕','👖','🧣','🧤','🧥','🧦','👗','👘','🥻','🩱','🩲','🩳','👙','👚','🪭','👛','👜','👝','🛍️','🎒','🩴','👞','👟','🥾','🥿','👠','👡','🩰','👢','🪮','👑','👒','🎩','🎓','🧢','🪖','⛑️','📿','💄','💍','💎','🔇','🔈','🔉','🔊','📢','📣','📯','🔔','🔕','🎼','🎵','🎶','🎙️','🎚️','🎛️','🎤','🎧','📻','🎷','🪗','🎸','🎹','🎺','🎻','🪕','🥁','🪘','🪇','🪈','📱','📲','☎️','📞','📟','📠','🔋','🪫','🔌','💻','🖥️','🖨️','⌨️','🖱️','🖲️','💽','💾','💿','📀','🧮','🎥','🎞️','📽️','🎬','📺','📷','📸','📹','📼','🔍','🔎','🕯️','💡','🔦','🏮','🪔','📔','📕','📖','📗','📘','📙','📚','📓','📒','📃','📜','📄','📰','🗞️','📑','🔖','🏷️','💰','🪙','💴','💵','💶','💷','💸','💳','🧾','💹','✉️','📧','📨','📩','📤','📥','📦','📫','📪','📬','📭','📮','🗳️','✏️','✒️','🖋️','🖊️','🖌️','🖍️','📝','💼','📁','📂','🗂️','📅','📆','🗒️','🗓️','📇','📈','📉','📊','📋','📌','📍','📎','🖇️','📏','📐','✂️','🗃️','🗄️','🗑️','🔒','🔓','🔏','🔐','🔑','🗝️','🔨','🪓','⛏️','⚒️','🛠️','🗡️','⚔️','💣','🪃','🏹','🛡️','🪚','🔧','🪛','🔩','⚙️','🗜️','⚖️','🦯','🔗','⛓️','🪝','🧰','🧲','🪜','⚗️','🧪','🧫','🧬','🔬','🔭','📡','💉','🩸','💊','🩹','🩼','🩺','🩻','🚪','🛗','🪞','🪟','🛏️','🛋️','🪑','🚽','🪠','🚿','🛁','🪤','🪒','🧴','🧷','🧹','🧺','🧻','🪣','🧼','🫧','🪥','🧽','🧯','🛒','🚬','⚰️','🪦','⚱️','🧿','🪬','🗿','🪧','🪪']],  // 261
    ['符号', ['🏧','🚮','🚰','♿','🚹','🚺','🚻','🚼','🚾','🛂','🛃','🛄','🛅','⚠️','🚸','⛔','🚫','🚳','🚭','🚯','🚱','🚷','📵','🔞','☢️','☣️','⬆️','↗️','➡️','↘️','⬇️','↙️','⬅️','↖️','↕️','↔️','↩️','↪️','⤴️','⤵️','🔃','🔄','🔙','🔚','🔛','🔜','🔝','🛐','⚛️','🕉️','✡️','☸️','☯️','✝️','☦️','☪️','☮️','🕎','🔯','🪯','♈','♉','♊','♋','♌','♍','♎','♏','♐','♑','♒','♓','⛎','🔀','🔁','🔂','▶️','⏩','⏭️','⏯️','◀️','⏪','⏮️','🔼','⏫','🔽','⏬','⏸️','⏹️','⏺️','⏏️','🎦','🔅','🔆','📶','🛜','📳','📴','♀️','♂️','⚧️','✖️','➕','➖','➗','🟰','♾️','‼️','⁉️','❓','❔','❕','❗','〰️','💱','💲','⚕️','♻️','⚜️','🔱','📛','🔰','⭕','✅','☑️','✔️','❌','❎','➰','➿','〽️','✳️','✴️','❇️','©️','®️','™️','#️⃣','*️⃣','0️⃣','1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣','🔟','🔠','🔡','🔢','🔣','🔤','🅰️','🆎','🅱️','🆑','🆒','🆓','ℹ️','🆔','Ⓜ️','🆕','🆖','🅾️','🆗','🅿️','🆘','🆙','🆚','🈁','🈂️','🈷️','🈶','🈯','🉐','🈹','🈚','🈲','🉑','🈸','🈴','🈳','㊗️','㊙️','🈺','🈵','🔴','🟠','🟡','🟢','🔵','🟣','🟤','⚫','⚪','🟥','🟧','🟨','🟩','🟦','🟪','🟫','⬛','⬜','◼️','◻️','◾','◽','▪️','▫️','🔶','🔷','🔸','🔹','🔺','🔻','💠','🔘','🔳','🔲']],  // 223
    ['旗帜', ['🏁','🚩','🎌','🏴','🏳️','🇦🇨','🇦🇩','🇦🇪','🇦🇫','🇦🇬','🇦🇮','🇦🇱','🇦🇲','🇦🇴','🇦🇶','🇦🇷','🇦🇸','🇦🇹','🇦🇺','🇦🇼','🇦🇽','🇦🇿','🇧🇦','🇧🇧','🇧🇩','🇧🇪','🇧🇫','🇧🇬','🇧🇭','🇧🇮','🇧🇯','🇧🇱','🇧🇲','🇧🇳','🇧🇴','🇧🇶','🇧🇷','🇧🇸','🇧🇹','🇧🇻','🇧🇼','🇧🇾','🇧🇿','🇨🇦','🇨🇨','🇨🇩','🇨🇫','🇨🇬','🇨🇭','🇨🇮','🇨🇰','🇨🇱','🇨🇲','🇨🇳','🇨🇴','🇨🇵','🇨🇷','🇨🇺','🇨🇻','🇨🇼','🇨🇽','🇨🇾','🇨🇿','🇩🇪','🇩🇬','🇩🇯','🇩🇰','🇩🇲','🇩🇴','🇩🇿','🇪🇦','🇪🇨','🇪🇪','🇪🇬','🇪🇭','🇪🇷','🇪🇸','🇪🇹','🇪🇺','🇫🇮','🇫🇯','🇫🇰','🇫🇲','🇫🇴','🇫🇷','🇬🇦','🇬🇧','🇬🇩','🇬🇪','🇬🇫','🇬🇬','🇬🇭','🇬🇮','🇬🇱','🇬🇲','🇬🇳','🇬🇵','🇬🇶','🇬🇷','🇬🇸','🇬🇹','🇬🇺','🇬🇼','🇬🇾','🇭🇰','🇭🇲','🇭🇳','🇭🇷','🇭🇹','🇭🇺','🇮🇨','🇮🇩','🇮🇪','🇮🇱','🇮🇲','🇮🇳','🇮🇴','🇮🇶','🇮🇷','🇮🇸','🇮🇹','🇯🇪','🇯🇲','🇯🇴','🇯🇵','🇰🇪','🇰🇬','🇰🇭','🇰🇮','🇰🇲','🇰🇳','🇰🇵','🇰🇷','🇰🇼','🇰🇾','🇰🇿','🇱🇦','🇱🇧','🇱🇨','🇱🇮','🇱🇰','🇱🇷','🇱🇸','🇱🇹','🇱🇺','🇱🇻','🇱🇾','🇲🇦','🇲🇨','🇲🇩','🇲🇪','🇲🇫','🇲🇬','🇲🇭','🇲🇰','🇲🇱','🇲🇲','🇲🇳','🇲🇴','🇲🇵','🇲🇶','🇲🇷','🇲🇸','🇲🇹','🇲🇺','🇲🇻','🇲🇼','🇲🇽','🇲🇾','🇲🇿','🇳🇦','🇳🇨','🇳🇪','🇳🇫','🇳🇬','🇳🇮','🇳🇱','🇳🇴','🇳🇵','🇳🇷','🇳🇺','🇳🇿','🇴🇲','🇵🇦','🇵🇪','🇵🇫','🇵🇬','🇵🇭','🇵🇰','🇵🇱','🇵🇲','🇵🇳','🇵🇷','🇵🇸','🇵🇹','🇵🇼','🇵🇾','🇶🇦','🇷🇪','🇷🇴','🇷🇸','🇷🇺','🇷🇼','🇸🇦','🇸🇧','🇸🇨','🇸🇩','🇸🇪','🇸🇬','🇸🇭','🇸🇮','🇸🇯','🇸🇰','🇸🇱','🇸🇲','🇸🇳','🇸🇴','🇸🇷','🇸🇸','🇸🇹','🇸🇻','🇸🇽','🇸🇾','🇸🇿','🇹🇦','🇹🇨','🇹🇩','🇹🇫','🇹🇬','🇹🇭','🇹🇯','🇹🇰','🇹🇱','🇹🇲','🇹🇳','🇹🇴','🇹🇷','🇹🇹','🇹🇻','🇹🇼','🇹🇿','🇺🇦','🇺🇬','🇺🇲','🇺🇳','🇺🇸','🇺🇾','🇺🇿','🇻🇦','🇻🇨','🇻🇪','🇻🇬','🇻🇮','🇻🇳','🇻🇺','🇼🇫','🇼🇸','🇽🇰','🇾🇪','🇾🇹','🇿🇦','🇿🇲','🇿🇼','🏴󠁧󠁢󠁥󠁮󠁧󠁿','🏴󠁧󠁢󠁳󠁣󠁴󠁿','🏴󠁧󠁢󠁷󠁬󠁳󠁿']],  // 266
  ];
  // 网页代码块：```web 包里写 HTML，预览直接渲染成网页（沙箱 iframe，不污染笔记界面）
  function webFrameHtml(code) {
    var doc = '<!doctype html><meta charset="utf-8">' +
      '<style>html,body{margin:0;padding:0}body{padding:10px 12px;font:14px/1.65 -apple-system,BlinkMacSystemFont,' +
      '"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1f2436;background:#fff}' +
      'img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #dfe3ee;padding:4px 8px}</style>' +
      String(code || '') +
      '<script>function sjH(){var h=Math.ceil(document.body.getBoundingClientRect().height)+2;' +
      'parent.postMessage({sjWebH:h},"*")}window.addEventListener("load",sjH);' +
      'try{new ResizeObserver(sjH).observe(document.body)}catch(e){setInterval(sjH,600)}<\/script>';
    return '<div class="sj-web"><iframe sandbox="allow-scripts allow-popups allow-forms allow-modals" ' +
      'srcdoc="' + escAttr(doc) + '"></iframe></div>';
  }

  function escAttr(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // 点「网」按钮先弹一个小表单，粘 HTML 再插入
  function openWebPop(anchor) {
    var el = ta();
    var sel = el && el.selectionStart !== el.selectionEnd ? el.value.slice(el.selectionStart, el.selectionEnd) : '';
    openPop(
      '<div class="sj-pop-form">' +
      '<label>HTML 代码（预览里直接渲染成网页）</label>' +
      '<textarea id="sj-web-code" spellcheck="false" placeholder="' +
      esc('<div style="padding:14px 16px;background:#f2f6ff;border-radius:10px">\n  <b>网页效果</b>\n  <p style="margin:6px 0 0;color:#5a6480">这里写 HTML</p>\n</div>') +
      '">' + esc(sel) + '</textarea>' +
      '<div class="sj-pop-actions"><button type="button" class="sj-pop-ok" data-web-ok>插入网页</button></div>' +
      '<div class="sj-pop-tip">样式、表格、图片、&lt;script&gt; 都能用；高度自动贴合内容</div>' +
      '</div>', anchor, 320);
    setTimeout(function () {
      var f = $('#sj-web-code');
      if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
    }, 30);
  }

  function doInsertWeb() {
    var f = $('#sj-web-code');
    var code = f ? f.value.trim() : '';
    closePop();
    if (!code) { insertWebDemo(); return; }
    var el = ta(), s0 = el.selectionStart;
    var pre = el.value.slice(0, s0);
    var lead = (!pre || /\n\n$/.test(pre)) ? '' : (/\n$/.test(pre) ? '\n' : '\n\n');
    insertAtCursor(lead + '```web\n' + code + '\n```\n');
  }

  function insertWebDemo() {
    var el = ta(), s0 = el.selectionStart, e0 = el.selectionEnd;
    var sel = el.value.slice(s0, e0).trim();
    var body = sel || [
      '<div style="padding:14px 16px;background:#f2f6ff;border-radius:10px">',
      '  <b style="font-size:15px">网页效果</b>',
      '  <p style="margin:6px 0 0;color:#5a6480">这里写 HTML，预览里会直接渲染成网页</p>',
      '</div>'
    ].join('\n');
    var pre = el.value.slice(0, s0);
    var lead = (!pre || /\n\n$/.test(pre)) ? '' : (/\n$/.test(pre) ? '\n' : '\n\n');
    insertAtCursor(lead + '```web\n' + body + '\n```\n');
  }

  /* ---------- 代码块：弹窗里粘代码，自动猜语言 ---------- */
  var CODE_LANGS = [
    ['', '纯文本'], ['css', 'CSS'], ['html', 'HTML'], ['js', 'JavaScript'],
    ['json', 'JSON'], ['xml', 'XML'], ['sql', 'SQL'], ['bash', 'Shell'],
    ['py', 'Python'], ['java', 'Java'], ['c', 'C / C++'], ['php', 'PHP'],
    ['yaml', 'YAML'], ['ini', '配置（ini）'], ['bat', '批处理'], ['ps1', 'PowerShell']
  ];

  // 粘进来的东西像什么代码：认得出就自动把语言选好，认不出就留在「纯文本」
  function guessLang(src) {
    var s = String(src || '');
    if (!s.trim()) return '';
    var first = s.trim().charAt(0);
    if (first === '{' || first === '[') {
      try { JSON.parse(s); return 'json'; } catch (e) {}
    }
    if (/<style[\s>]/i.test(s) || /<!doctype|<(html|body|div|span|p|ul|li|table|section|a|img|h[1-6])\b/i.test(s)) return 'html';
    if (/[.#@a-z][\w\-.#:\s,>+~()\[\]="']*\s*\{[^{}]*:[^{}]*\}/i.test(s) && !/<[a-z]/i.test(s)) return 'css';
    if (/^\s*(select|insert\s+into|update|delete\s+from|create\s+table)\b/im.test(s)) return 'sql';
    if (/\b(function|const|let|var|=>|document\.|console\.|window\.)\b/.test(s)) return 'js';
    if (/^\s*(def\s+\w+|class\s+\w+|import\s+\w+|from\s+\w+\s+import)/m.test(s)) return 'py';
    if (/^(#!|\$\s|sudo\s|npm\s|docker\s|git\s|cd\s|ls\s)/m.test(s)) return 'bash';
    if (/^(<\?xml|<\w+[^>]*\/>)/i.test(s.trim())) return 'xml';
    return '';
  }

  function openCodePop(anchor) {
    var el = ta();
    var sel = el && el.selectionStart !== el.selectionEnd ? el.value.slice(el.selectionStart, el.selectionEnd) : '';
    var opts = CODE_LANGS.map(function (p) {
      return '<option value="' + p[0] + '">' + esc(p[1]) + '</option>';
    }).join('');
    openPop(
      '<div class="sj-pop-form">' +
      '<label>代码块（先选语言，再把代码粘进来）</label>' +
      '<div class="sj-pop-lang"><select id="sj-code-lang">' + opts + '</select></div>' +
      '<textarea id="sj-code-src" spellcheck="false" placeholder="' +
      esc('在这里粘代码（Ctrl+V）\n例如：\n.card { padding: 12px; border-radius: 10px; }') +
      '">' + esc(sel) + '</textarea>' +
      '<div class="sj-pop-actions"><button type="button" class="sj-pop-ok" data-code-ok>插入代码块</button></div>' +
      '</div>', anchor, 340);
    setTimeout(function () {
      var f = $('#sj-code-src');
      if (!f) return;
      var sel2 = $('#sj-code-lang');
      var auto = true;                      // 用户自己动过下拉就不再自动改
      if (sel2) sel2.addEventListener('change', function () { auto = false; });
      var guess = function () {
        if (!auto || !sel2) return;
        var g = guessLang(f.value);
        if (g) sel2.value = g;
      };
      f.addEventListener('input', guess);
      guess();
      f.focus();
      f.setSelectionRange(f.value.length, f.value.length);
    }, 30);
  }

  function doInsertCode() {
    var langEl = $('#sj-code-lang');
    var f = $('#sj-code-src');
    var lang = langEl ? langEl.value : '';
    var code = f ? f.value.replace(/\s+$/, '') : '';
    closePop();
    if (!code) return;
    // 代码里本来就有 ``` 时，用更长的围栏包起来，别把块截断
    var fence = /```/.test(code) ? '````' : '```';
    var el = ta(), s0 = el.selectionStart;
    var pre = el.value.slice(0, s0);
    var lead = (!pre || /\n\n$/.test(pre)) ? '' : (/\n$/.test(pre) ? '\n' : '\n\n');
    var blockStartLine = (pre.split('\n').length - 1) + (lead ? lead.split('\n').length - 1 : 0);
    insertAtCursor(lead + fence + lang + '\n' + code + '\n' + fence + '\n');
    // 插完把刚进来的那一块露出来，别让人还得自己往下找
    requestAnimationFrame(function () {
      var t2 = ta(), w = t2 && t2.parentElement;
      if (!t2 || !w) return;
      var lh = parseFloat(getComputedStyle(t2).lineHeight) || 24;
      w.scrollTop = Math.max(0, blockStartLine * lh - 8);
    });
  }

  function ta() { return els['sj-note-input']; }

  // 编辑框跟着内容长高（配 CSS 里的 min-height:100%，短内容仍铺满整块）
  // 量高度前会先把高度塌到 0，外层滚动位置会被一起带跑，所以量完要还回去：
  // 本来停在底部就继续贴底（正在末尾打字），否则维持原滚动位置（在中间改字）。
  // 浏览器自己会按内容撑高文字框时（field-sizing:content），就不用每敲一个字量一次高度
  var FIELD_SIZING = !!(window.CSS && CSS.supports && CSS.supports('field-sizing', 'content'));
  var growTaRaf = 0;

  function growTaNow() {
    var t = els['sj-note-input'];
    if (!t || t.hidden) return;
    // 滚动的是外面那张纸的容器；文字框现在包在纸里，得往上找一层
    var w = (t.closest ? t.closest('.sj-edit-wrap') : t.parentElement);
    var keep = w ? w.scrollTop : 0;
    var atEnd = w ? (w.scrollHeight - w.clientHeight - w.scrollTop) < 48 : false;
    t.style.height = '0px';
    var h = Math.max(t.scrollHeight, 40);
    t.style.height = h + 'px';
    // 文字框自己永远不内部滚动，滚的是外层这张纸。
    // 量高度时塌到 0 会让浏览器把内部滚动位置挪走，还回来就可能停在半截，
    // 表现就是「滚到最上面了，开头几行还是看不见」。
    if (t.scrollTop) t.scrollTop = 0;
    syncHlBox();
    if (!w) return;
    if (atEnd) w.scrollTop = w.scrollHeight;
    else if (Math.abs(w.scrollTop - keep) > 2) w.scrollTop = keep;
  }

  // 一帧最多处理一次：连续输入时把多次调用合并掉，少做无谓的整页重排。
  // 浏览器自己撑高（field-sizing）时只在「撑得不够、内容溢出了」才补量一次。
  function growTa() {
    if (growTaRaf) return;
    growTaRaf = requestAnimationFrame(function () {
      growTaRaf = 0;
      var t = els['sj-note-input'];
      if (!t || t.hidden) return;
      if (!FIELD_SIZING || t.scrollHeight > t.clientHeight + 2) growTaNow();
    });
  }

  /* ---------- 编辑态：代码块整块底色 ---------- */
  // 文字框没法只给「其中一段字」上底色，所以在它下面垫一层排版完全相同的内容，
  // 只把代码块那几行铺上色；文字框自己的字照常显示，透明的一层只当底色用。
  function fenceRanges(v) {
    var lines = String(v || '').split('\n');
    var ranges = [], open = -1;
    for (var i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) {
        if (open < 0) open = i;
        else { ranges.push([open, i]); open = -1; }
      }
    }
    return { lines: lines, ranges: ranges };
  }

  var hlSig = '';
  function paintHl() {
    var t = els['sj-note-input'], hl = document.getElementById('sj-hl');
    if (!hl) return;
    if (!t || t.hidden) { hl.innerHTML = ''; hl.style.display = 'none'; hlSig = ''; return; }
    var r = fenceRanges(t.value);
    if (!r.ranges.length) { hl.innerHTML = ''; hl.style.display = 'none'; hlSig = ''; return; }
    // 行结构和代码块范围没变就不重画（打字时省掉重建上千行）
    var sig = r.lines.length + '|' + JSON.stringify(r.ranges);
    if (sig !== hlSig) {
      var owner = new Array(r.lines.length);
      r.ranges.forEach(function (rg, bi) { for (var k = rg[0]; k <= rg[1]; k++) owner[k] = bi; });
      var html = '';
      for (var i = 0; i < r.lines.length; i++) {
        var cls = owner[i] == null ? 'sj-hl-l' : ('sj-hl-l sj-hl-code sj-hl-b' + owner[i]);
        if (owner[i] != null) {
          var rg = r.ranges[owner[i]];
          if (i === rg[0]) cls += ' sj-hl-top';
          if (i === rg[1]) cls += ' sj-hl-bot';
        }
        html += '<div class="' + cls + '">' + (esc(r.lines[i]) || '&#8203;') + '</div>';
      }
      hl.innerHTML = html;
      hlSig = sig;
    }
    hl.style.display = 'block';
    syncHlBox();
  }

  // 底色层跟着文字框的位置和高度走
  function syncHlBox() {
    var t = els['sj-note-input'], hl = document.getElementById('sj-hl');
    if (!hl || !t || hl.style.display === 'none') return;
    hl.style.top = t.offsetTop + 'px';
    hl.style.left = t.offsetLeft + 'px';
    hl.style.width = t.offsetWidth + 'px';
    hl.style.height = Math.max(t.scrollHeight, t.offsetHeight) + 'px';
  }

  // 光标落到哪个代码块里，那一整块就亮起来
  function markHlCaret() {
    var t = els['sj-note-input'], hl = document.getElementById('sj-hl');
    if (!hl || !t || t.hidden || hl.style.display === 'none') return;
    var line = t.value.slice(0, t.selectionStart || 0).split('\n').length - 1;
    var r = fenceRanges(t.value), owner = -1;
    r.ranges.forEach(function (rg, bi) { if (line >= rg[0] && line <= rg[1]) owner = bi; });
    var kids = hl.children;
    for (var i = 0; i < kids.length; i++) {
      kids[i].classList.toggle('sj-hl-ons', owner >= 0 && kids[i].classList.contains('sj-hl-b' + owner));
    }
  }

  function onInputChange() {
    els['sj-count'].textContent = ta().value.length + ' 字';
    growTa();
    paintHl();
    scheduleSave();
  }

  // 在光标处插入；替换掉选中的内容
  function insertAtCursor(text) {
    var el = ta(), s = el.selectionStart, e = el.selectionEnd, v = el.value;
    el.value = v.slice(0, s) + text + v.slice(e);
    el.selectionStart = el.selectionEnd = s + text.length;
    el.focus();
    onInputChange();
  }

  // 把选中文字包起来（没选就插占位符并选中它）
  function wrapSelection(before, after, placeholder) {
    var el = ta(), s = el.selectionStart, e = el.selectionEnd;
    var sel = el.value.slice(s, e);
    var body = sel || placeholder || '';
    var close = after == null ? before : after;
    el.value = el.value.slice(0, s) + before + body + close + el.value.slice(e);
    // 无论有没有选中，都把中间那段选中：有选中就保持选中，没选中就是占位文字，
    // 直接打字即可替换，不用先删一遍
    el.selectionStart = s + before.length;
    el.selectionEnd = s + before.length + body.length;
    el.focus();
    onInputChange();
  }

  // 给这一行加前缀（标题、列表、待办、引用…）
  function prefixLine(prefix) {
    var el = ta(), s = el.selectionStart, v = el.value;
    var lineStart = v.lastIndexOf('\n', s - 1) + 1;
    var lineEnd = v.indexOf('\n', s);
    if (lineEnd < 0) lineEnd = v.length;
    var line = v.slice(lineStart, lineEnd);
    var stripped = line.replace(/^(\s*)(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s?|-\s\[[ x]\]\s+)/, '$1');
    var next = prefix + stripped;
    el.value = v.slice(0, lineStart) + next + v.slice(lineEnd);
    el.selectionStart = el.selectionEnd = lineStart + next.length;
    el.focus();
    onInputChange();
  }

  function fileUrl(p) {
    if (/^https?:/i.test(p)) return p;
    var base = String(CFG.apiBase || '').replace(/\/api\/?$/, '');
    if (/^https?:/i.test(base)) return base + p;
    return location.origin + base.replace(/\/$/, '') + p;
  }

  function uploadImages(files) {
    Array.prototype.forEach.call(files || [], function (file) {
      if (!/^image\//.test(file.type)) return toast('只能传图片');
      if (file.size > 5 * 1024 * 1024) return toast('图片超过 5MB，压小一点再传');
      if (!state.token) return toast('登录后才能把图片存到服务器');
      var reader = new FileReader();
      reader.onload = function () {
        toast('正在上传图片…');
        api('/uploads', { method: 'POST', body: { name: file.name, data: reader.result } })
          .then(function (d) {
            var alt = String(file.name || '图片').replace(/[[\]]/g, '');
            insertAtCursor('\n![图片：' + alt + '](' + fileUrl(d.path) + ')\n');
            toast('图片已插入');
          })
          .catch(function (e) { toast(e.message || '上传失败'); });
      };
      reader.readAsDataURL(file);
    });
  }

  function closePop() {
    if (els['sj-pop']) els['sj-pop'].classList.remove('sj-open');
  }

  function placePop(anchor) {
    var pop = els['sj-pop'];
    var r = anchor.getBoundingClientRect();
    // 用真实占位宽度（含内边距和边框）来夹位置，否则手机上右边会顶出屏幕
    var pw = pop.offsetWidth || 300;
    var left = Math.max(8, Math.min(r.left, window.innerWidth - pw - 8));
    pop.style.left = left + 'px';
    pop.style.top = '0px';
    // 窗口再矮也不能让弹层上下冒出去：先按可用高度封顶（封顶后弹层内部自己滚）
    pop.style.maxHeight = Math.max(160, window.innerHeight - 16) + 'px';
    var ph = pop.offsetHeight;                 // 先量高度，再决定放下方还是翻到上方
    var below = r.bottom + 6;
    var above = r.top - ph - 6;
    var top = (below + ph > window.innerHeight - 8 && above > 8) ? above : below;
    pop.style.top = Math.max(8, Math.min(top, window.innerHeight - ph - 8)) + 'px';
  }

  function openPop(html, anchor, width) {
    var pop = els['sj-pop'];
    pop.innerHTML = html;
    pop.style.width = (width || 300) + 'px';
    pop.classList.add('sj-open');
    pop._anchor = anchor;
    placePop(anchor);
  }

  // 符号面板：箭头、序号、标点、特殊字符，按常用程度排
  var SYMBOLS = ('→ ← ↑ ↓ ↔ ⇒ ⇐ ⇔ ↗ ↘ ★ ☆ ✦ ✧ ✓ ✔ ✗ ✘ ☐ ☑ ☒ ※ ' +
    '① ② ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ · • ‥ … — – § ¶ ' +
    '° ℃ ℉ ± × ÷ ≈ ≠ ≡ ≢ ≤ ≥ ∞ √ π ‰ ' +
    '∀ ∃ ∅ ∈ ∉ ∑ ∏ ∫ ∂ ∧ ∨ ∩ ∪ ∠ ⊥ ∥ ∴ ∵ ' +
    '「 」 『 』 【 】 〔 〕 《 》 〈 〉 ' +
    '● ○ ◆ ◇ ■ □ ▲ △ ▼ ▽ ◎ ￥ ＄ ｜').split(' ');

  // 标题级别下拉：正文 / 一级 / 二级 / 三级
  function openHeadingPop(anchor) {
    openPop('<div class="sj-hd-list">' +
      '<button type="button" data-h="0">正文（去掉标题）</button>' +
      '<button type="button" data-h="1">一级标题</button>' +
      '<button type="button" data-h="2">二级标题</button>' +
      '<button type="button" data-h="3">三级标题</button>' +
      '</div>', anchor, 170);
  }

  // 去掉这一行已有的 # 开头
  function stripHeading() {
    var el = ta(), s = el.selectionStart, v = el.value;
    var lineStart = v.lastIndexOf('\n', s - 1) + 1;
    var lineEnd = v.indexOf('\n', s);
    if (lineEnd < 0) lineEnd = v.length;
    var line = v.slice(lineStart, lineEnd).replace(/^\s*#{1,6}\s+/, '');
    el.value = v.slice(0, lineStart) + line + v.slice(lineEnd);
    el.selectionStart = el.selectionEnd = lineStart + line.length;
    el.focus();
    onInputChange();
  }

  /* ---- 颜色换算（内置取色器用） ---- */
  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function rgbToHex(r, g, b) {
    function p2(v) { v = Math.round(Math.max(0, Math.min(255, v))).toString(16); return v.length < 2 ? '0' + v : v; }
    return '#' + p2(r) + p2(g) + p2(b);
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return { h: h, s: mx ? d / mx : 0, v: mx };
  }
  function hsvToRgb(h, s, v) {
    var c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
  }

  // 把取到的颜色套到选中的字上
  function applyPickedColor(kind, color) {
    color = String(color || '').trim();
    if (!COLOR_OK.test(color) || /[;'"]/.test(color)) return toast('这个颜色值不能用');
    if (kind === 'bg') wrapSelection('{bg:' + color + '}', '{/bg}', '文字');
    else wrapSelection('{fg:' + color + '}', '{/fg}', '文字');
  }

  function openColorPop(anchor, kind) {
    var isBg = kind === 'bg';
    // 只保留取色器本体：饱和度方块 + 色相条 + 色值 + 预览 + 确定
    var html = '<div class="sj-pk" data-kind="' + kind + '">' +
      '<div class="sj-pk-row sj-pk-top"><span class="sj-pk-sample">' + (isBg ? '底纹效果预览' : '文字颜色预览') + '</span></div>' +
      '<div class="sj-pk-sv"><i class="sj-pk-c"></i></div>' +
      '<div class="sj-pk-hue"><i class="sj-pk-h"></i></div>' +
      '<div class="sj-pk-row">' +
      '<span class="sj-pk-chip"></span>' +
      '<input class="sj-pk-hex" type="text" maxlength="7" spellcheck="false" value="' + (isBg ? '#fff3bf' : '#e5484d') + '">' +
      '<button type="button" class="sj-pk-ok">用这个颜色</button>' +
      '</div>' +
      '</div>';
    openPop(html, anchor, 300);
    wirePicker(kind);
  }

  // 把弹层里的取色器接起来
  function wirePicker(kind) {
    var pop = els['sj-pop'];
    var sv = pop.querySelector('.sj-pk-sv');
    var cur = pop.querySelector('.sj-pk-c');
    var hue = pop.querySelector('.sj-pk-hue');
    var hcur = pop.querySelector('.sj-pk-h');
    var hex = pop.querySelector('.sj-pk-hex');
    var chip = pop.querySelector('.sj-pk-chip');
    var sample = pop.querySelector('.sj-pk-sample');
    var okBtn = pop.querySelector('.sj-pk-ok');
    if (!sv || !hue) return;
    var isBg = kind === 'bg';
    var st = { h: 0, s: 0.85, v: 0.9 };
    var init = hexToRgb(hex.value);
    if (init) {
      var hsv0 = rgbToHsv(init.r, init.g, init.b);
      if (hsv0.h > 350) hsv0.h = 0;        // 红色在色相条两端，默认贴着左边更直观
      st = hsv0;
    }

    function paint(keepHex) {
      var rgb = hsvToRgb(st.h, st.s, st.v);
      var hx = rgbToHex(rgb.r, rgb.g, rgb.b);
      cur.style.left = (st.s * 100) + '%';
      cur.style.top = ((1 - st.v) * 100) + '%';
      hcur.style.left = (st.h / 360 * 100) + '%';
      chip.style.background = hx;
      chip.setAttribute('data-hex', hx);
      sample.style.color = isBg ? '' : hx;
      sample.style.background = isBg ? hx : '';
      if (!keepHex) hex.value = hx;
    }
    function dragSv(e) {
      var r = sv.getBoundingClientRect();
      st.s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      st.v = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
      paint();
    }
    function dragHue(e) {
      var r = hue.getBoundingClientRect();
      st.h = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 359.9;
      paint();
    }
    function bindDrag(el, fn) {
      el.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
        fn(e);
        function mv(ev) { fn(ev); }
        function up() { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); }
        el.addEventListener('pointermove', mv);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
    }
    // 饱和度/明度方块底色随色相变化
    var base = 'linear-gradient(to top,#000,rgba(0,0,0,0)),linear-gradient(to right,#fff,rgba(255,255,255,0)),hsl(' + Math.round(st.h) + ',100%,50%)';
    sv.style.background = base;
    var origPaint = paint;
    paint = function (keepHex) {
      sv.style.background = 'linear-gradient(to top,#000,rgba(0,0,0,0)),linear-gradient(to right,#fff,rgba(255,255,255,0)),hsl(' + Math.round(st.h) + ',100%,50%)';
      origPaint(keepHex);
    };
    bindDrag(sv, dragSv);
    bindDrag(hue, dragHue);
    hex.addEventListener('input', function () {
      var rgb = hexToRgb(hex.value);
      if (!rgb) return;
      var hsv2 = rgbToHsv(rgb.r, rgb.g, rgb.b);
      // 灰阶时色相保留原值，免得拖动横条时突然跳回红色
      st.s = hsv2.s; st.v = hsv2.v;
      if (hsv2.s > 0.001) st.h = hsv2.h;
      paint(true);
    });
    if (okBtn) okBtn.addEventListener('click', function () {
      var hx = chip.getAttribute('data-hex') || hex.value;
      closePop();
      applyPickedColor(kind, hx);
    });
    paint();
  }

  function openSymbolPop(anchor) {
    openPop('<div class="sj-symbol-grid" data-sgrid>' + SYMBOLS.map(function (c) {
      return '<button type="button" data-symbol="' + c + '">' + c + '</button>';
    }).join('') + '</div>', anchor, 320);
    fitSymbolGrid();
    placePop(anchor);
  }

  // 符号多了以后同样只露完整行，底部不出现半行（和表情网格一个道理）
  function fitSymbolGrid() {
    var pop = els['sj-pop'];
    if (!pop) return;
    var grid = pop.querySelector('[data-sgrid]');
    if (!grid || !grid.children.length) return;
    var rowH = grid.children[0].getBoundingClientRect().height;
    if (!rowH) return;
    var chrome = 8 * 2 + 4 + 10;
    var avail = window.innerHeight - 40 - chrome;
    var rows = Math.max(4, Math.min(9, Math.floor((avail + 2) / (rowH + 2))));
    grid.style.maxHeight = (rows * (rowH + 2) - 2) + 'px';
  }

  // 把一串 emoji 拆成单个（按码点拆，ZWJ 连接符丢掉，免得出现零宽怪字符）
  function emojiCells(arr) {
    return (arr || []).map(function (c) {
      return '<button type="button" data-emoji="' + c + '">' + c + '</button>';
    }).join('');
  }

  // 让网格只露出完整行：按按钮真实高度和屏幕剩余空间算行数，底部不再剩半行
  function fitEmojiGrid() {
    var pop = els['sj-pop'];
    var grid = pop.querySelector('[data-egrid]');
    if (!grid || !grid.children.length) return;
    var btn = grid.children[0];
    var rowH = btn.getBoundingClientRect().height;
    if (!rowH) return;
    var head = pop.querySelector('.sj-ecat-head');
    var headH = head ? head.getBoundingClientRect().height : 0;
    var chrome = 8 * 2 + 4 + 10;              // 弹层上下内边距 + 间距 + 余量
    var avail = window.innerHeight - 40 - headH - chrome;
    var rows = Math.max(4, Math.min(6, Math.floor((avail + 2) / (rowH + 2))));
    grid.style.maxHeight = (rows * (rowH + 2) - 2) + 'px';
  }

  // 电脑端：表情网格支持按住拖动滚动（很多人不会用滚轮在弹层里滑）
  // 触屏兜底：手指在面板任意位置上下拖，只要落点所在的滚动区没被浏览器滚起来，
  // 就由脚本自己滚（Windows 触屏里 textarea、部分 WebView 会把这一下手势当成挪光标）。
  // 只接管竖直手势；横向、长按之后才移动（在选字）、浏览器自己已经滚了的，都不管。
  function wireTouchScroll() {
    var panel = els['sj-note-panel'] || document.getElementById('sj-note-panel');
    if (!panel || panel._tsWired) return;
    panel._tsWired = true;
    var sc = null, sy = 0, sx = 0, startTop = 0, startAt = 0, lastY = 0, lastT = 0;
    var active = false, manual = false, moves = 0, vel = 0, raf = 0;

    function scrollableOf(node) {
      while (node && node !== panel) {
        if (node.nodeType === 1) {
          var st = window.getComputedStyle(node);
          if (/(auto|scroll)/.test(st.overflowY) && node.scrollHeight > node.clientHeight + 2) return node;
        }
        node = node.parentElement;
      }
      return null;
    }
    function stopGlide() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

    // 默认把滚动交给浏览器原生（合成线程跑，最顺最有惯性）。
    // 只有连着几下手指确实在动、区域却一点没滚，才认定这一下被文字框/WebView 吃掉了，改由脚本接管。
    panel.addEventListener('touchstart', function (e) {
      stopGlide();
      if (e.touches.length !== 1) { active = false; return; }
      var t = e.target;
      if (t.closest && t.closest('[data-egrid],.sj-pk-sv,.sj-pk-hue')) { active = false; return; }
      if (panel.querySelector('.sj-dragging')) { active = false; return; }
      sc = scrollableOf(t);
      if (!sc) { active = false; return; }
      active = true; manual = false; moves = 0; vel = 0;
      sy = lastY = e.touches[0].clientY; sx = e.touches[0].clientX;
      startTop = sc.scrollTop; startAt = lastT = Date.now();
    }, { passive: true, capture: true });

    panel.addEventListener('touchmove', function (e) {
      if (!active || e.touches.length !== 1) return;
      var y = e.touches[0].clientY, x = e.touches[0].clientX;
      if (Math.abs(sc.scrollTop - startTop) > 0.5) { active = false; return; }   // 原生已滚，撒手
      if (!manual) {
        if (Math.abs(x - sx) > Math.abs(y - sy)) { active = false; return; }     // 横向
        if (Date.now() - startAt > 350) { active = false; return; }              // 长按后是选字
        if (Math.abs(y - sy) < 16) return;
        if (++moves < 3) return;                                                 // 再等两下看原生
        manual = true;
        lastY = sy; lastT = Date.now();
      }
      e.preventDefault();
      var now = Date.now(), dt = now - lastT;
      if (dt > 0 && dt < 200) vel = (y - lastY) / dt;
      sc.scrollTop += (lastY - y);          // 相对位移：跟任何已有滚动都能叠加
      lastY = y; lastT = now;
    }, { passive: false, capture: true });

    function end() {
      if (manual && sc && Math.abs(vel) > 0.12) {
        var v = -vel * 16, fr = 0;
        (function step() {
          fr++; v *= 0.93;
          if (Math.abs(v) < 0.4 || fr > 90) { raf = 0; return; }
          sc.scrollTop += v;
          raf = requestAnimationFrame(step);
        })();
      }
      active = false; manual = false; moves = 0;
    }
    panel.addEventListener('touchend', end);
    panel.addEventListener('touchcancel', end);
  }

  function wireEmojiDrag() {
    var pop = els['sj-pop'];
    if (!pop || pop._dragWired) return;
    pop._dragWired = true;
    var grid = null, startY = 0, startTop = 0, moved = false, active = false;
    pop.addEventListener('pointerdown', function (e) {
      grid = e.target.closest('[data-egrid]');
      if (!grid || e.button !== 0) return;
      active = true; moved = false; startY = e.clientY; startTop = grid.scrollTop;
      grid.classList.add('sj-dragging');
    });
    pop.addEventListener('pointermove', function (e) {
      if (!active || !grid) return;
      var dy = e.clientY - startY;
      if (Math.abs(dy) > 3) moved = true;
      if (moved) grid.scrollTop = startTop - dy;
    });
    function stop() {
      if (grid) grid.classList.remove('sj-dragging');
      active = false;
    }
    pop.addEventListener('pointerup', stop);
    pop.addEventListener('pointercancel', stop);
    pop.addEventListener('pointerleave', stop);
    // 拖动结束后那一次 click 不再当“选中表情”
    pop.addEventListener('click', function (e) {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  function ecatListHtml(cur) {
    return EMOJI_CATS.map(function (c, i) {
      return '<button type="button" class="sj-ecat-opt' + (i === cur ? ' sj-on' : '') + '" data-ecat="' + i + '">' +
        '<span>' + c[0] + '</span><em>' + c[1].length + '</em></button>';
    }).join('');
  }

  function openEmojiPop(anchor) {
    openPop(
      '<div class="sj-ecat-head">' +
        '<button type="button" class="sj-ecat-btn" data-ecat-toggle><span data-ecat-name>' + EMOJI_CATS[0][0] + '</span><i>▾</i></button>' +
        '<span class="sj-ecat-count" data-ecat-count>' + EMOJI_CATS[0][1].length + ' 个</span>' +
      '</div>' +
      '<div class="sj-emoji-grid" data-egrid>' + emojiCells(EMOJI_CATS[0][1]) + '</div>' +
      '<div class="sj-ecat-list" data-ecat-list hidden>' + ecatListHtml(0) + '</div>', anchor, 288);
    fitEmojiGrid();
    placePop(anchor);
  }

  var CALLOUTS = {
    tip: { emoji: '💡', label: '提示' },
    note: { emoji: '📌', label: '注意' },
    warn: { emoji: '⚠️', label: '警告' },
    done: { emoji: '✅', label: '已完成' },
    memo: { emoji: '📝', label: '备注' }
  };

  function openCalloutPop(anchor) {
    openPop('<div class="sj-callout-list">' + Object.keys(CALLOUTS).map(function (k) {
      return '<button type="button" data-callout="' + k + '">' + CALLOUTS[k].emoji + ' ' + CALLOUTS[k].label + '</button>';
    }).join('') + '</div>', anchor, 168);
  }

  // 提示框 / 警告框：插一段引用块
  function insertCallout(kind) {
    var c = CALLOUTS[kind] || CALLOUTS.tip;
    insertAtCursor('\n> ' + c.emoji + ' **' + c.label + '**\n> \n');
    toast('已插入「' + c.label + '」框，直接写内容就行');
  }

  // 链接：弹个小表单填文字和地址，不用记 Markdown 写法
  function openLinkPop(anchor) {
    var ta = els['sj-note-input'];
    var sel = ta && ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    openPop(
      '<div class="sj-pop-form">' +
      '<label>显示的文字</label>' +
      '<input type="text" id="sj-link-text" placeholder="比如：我的博客" value="' + esc(sel) + '">' +
      '<label>链接地址</label>' +
      '<input type="text" id="sj-link-url" placeholder="https://...">' +
      '<div class="sj-pop-actions"><button type="button" class="sj-pop-ok" data-link-ok>插入链接</button></div>' +
      '</div>', anchor, 288);
    setTimeout(function () { var f = $('#sj-link-url'); if (f) f.focus(); }, 30);
  }

  function doInsertLink() {
    var textEl = $('#sj-link-text'), urlEl = $('#sj-link-url');
    var text = textEl ? textEl.value.trim() : '';
    var url = urlEl ? urlEl.value.trim() : '';
    closePop();
    if (!url) { toast('链接地址还没填'); return; }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && url.indexOf('//') !== 0) url = 'https://' + url.replace(/^\/+/, '');
    insertAtCursor('[' + (text || url) + '](' + url + ')');
  }

  // 插图：要么从电脑传，要么填一个图片网址
  function openImagePop(anchor) {
    openPop(
      '<div class="sj-pop-form">' +
      '<button type="button" class="sj-pop-btn" data-img-upload>从电脑选图片（存到你自己的服务器）</button>' +
      '<label>图片网址</label>' +
      '<input type="text" id="sj-img-url" placeholder="https://.../cat.png">' +
      '<div class="sj-pop-actions"><button type="button" class="sj-pop-ok" data-img-url-ok>插入这张图</button></div>' +
      '</div>', anchor, 300);
  }

  function doInsertImageUrl() {
    var el = $('#sj-img-url');
    var url = el ? el.value.trim() : '';
    closePop();
    if (!url) { toast('图片网址还没填'); return; }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) url = 'https://' + url.replace(/^\/+/, '');
    insertAtCursor('\n![](' + url + ')\n');
  }

  // 注释：插一段斜体小字说明
  function insertNote() {
    insertAtCursor('\n> 💬 注释：');
  }

  function insertDivider() {
    insertAtCursor('\n---\n');
  }

  function insertTable() {
    insertAtCursor('\n| 一 | 二 | 三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n');
  }

  // 清除样式：把选中的 Markdown 记号去掉
  function clearFormat() {
    var el = ta(), s = el.selectionStart, e = el.selectionEnd;
    var sel = el.value.slice(s, e);
    if (!sel) return toast('先选中要清除样式的文字');
    var clean = sel
      .replace(/\*\*|__|~~|`/g, '')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s{0,3}[-*+]\s+/gm, '')
      .replace(/\*\*/g, '')
      .replace(/\{fg:[^{}]{2,40}\}|\{\/fg\}/g, '')     // 字色
      .replace(/\{bg:[^{}]{2,40}\}|\{\/bg\}/g, '')     // 底纹
      .replace(/\+\+/g, '');                              // 下划线
    if (clean === sel) return toast('这段文字本来就没有样式');
    el.value = el.value.slice(0, s) + clean + el.value.slice(e);
    el.selectionStart = s;
    el.selectionEnd = s + clean.length;
    el.focus();
    onInputChange();
    toast('已清除样式');
  }

  /* ================= Markdown ================= */
  var mdReady = null;
  var HLJS_URLS = [
    'https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/highlight.min.js',
    'https://unpkg.com/@highlightjs/cdn-assets@11.9.0/highlight.min.js'
  ];
  function loadScript(url) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = url;
      s.onload = function () { resolve(true); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
  }
  function loadHighlight(i) {
    i = i || 0;
    if (window.hljs || i >= HLJS_URLS.length) return Promise.resolve(!!window.hljs);
    return loadScript(HLJS_URLS[i]).then(function (ok) {
      return ok && window.hljs ? true : loadHighlight(i + 1);
    });
  }
  function loadMarkdown() {
    if (mdReady) return mdReady;
    mdReady = (window.markdownit ? Promise.resolve(true)
      : loadScript('https://cdn.jsdelivr.net/npm/markdown-it@13.0.1/dist/markdown-it.min.js'))
      .then(function (ok) {
        if (!ok || !window.markdownit) return false;
        return loadHighlight().then(function () { return true; });
      });
    return mdReady;
  }

  // 把代码按物理行拆成 .sj-line（保留跨界的高亮标签），行号交给 CSS 计数器
  // 取代码原文：加了行号以后 textContent 没有换行，按 .sj-line 拼回来
  function codeText(codeEl) {
    if (!codeEl) return '';
    var lns = codeEl.querySelectorAll ? codeEl.querySelectorAll('.sj-line') : [];
    if (lns.length) {
      return Array.prototype.map.call(lns, function (l) { return l.textContent; }).join('\n');
    }
    return codeEl.textContent || '';
  }

  function numberCodeLines(codeEl) {
    if (!codeEl || !codeEl.childNodes.length || codeEl.querySelector('.sj-line')) return;
    var lines = [], stack = [];
    function cur() { return stack.length ? stack[stack.length - 1] : lines[lines.length - 1]; }
    function newLine() {
      var d = document.createElement('span');
      d.className = 'sj-line';
      lines.push(d);
      // 跨行的高亮标签要重新打开，保证每行颜色不断
      var parent = d;
      for (var i = 0; i < stack.length; i++) {
        var clone = stack[i].cloneNode(false);
        parent.appendChild(clone);
        stack[i] = clone;
        parent = clone;
      }
    }
    function visit(node) {
      if (node.nodeType === 3) {
        var parts = String(node.nodeValue).split('\n');
        for (var i = 0; i < parts.length; i++) {
          if (i > 0) newLine();
          if (parts[i]) cur().appendChild(document.createTextNode(parts[i]));
        }
        return;
      }
      if (node.nodeType !== 1) return;
      var clone = node.cloneNode(false);
      cur().appendChild(clone);
      stack.push(clone);
      Array.prototype.forEach.call(node.childNodes, visit);
      stack.pop();
    }
    var kids = Array.prototype.slice.call(codeEl.childNodes);
    var first = document.createElement('span');
    first.className = 'sj-line';
    lines.push(first);
    Array.prototype.forEach.call(kids, visit);
    if (lines.length > 1 && !lines[lines.length - 1].textContent.trim()) lines.pop();
    codeEl.classList.add('sj-code');
    while (codeEl.firstChild) codeEl.removeChild(codeEl.firstChild);
    var frag = document.createDocumentFragment();
    lines.forEach(function (l) { frag.appendChild(l); });
    codeEl.appendChild(frag);
  }

  /** 引用块竖线上色：看开头是什么图标/关键词；认不出来的按顺序轮换，别一片同色 */
  var QUOTE_KINDS = ['sj-q-tip', 'sj-q-func', 'sj-q-warn', 'sj-q-ok', 'sj-q-err', 'sj-q-cite'];
  function paintQuotes(box) {
    if (!box) return;
    [].forEach.call(box.querySelectorAll('blockquote'), function (bq, i) {
      var first = bq.firstElementChild;
      var head = String((first ? first.textContent : bq.textContent) || '').slice(0, 24);
      var cls = '';
      if (/[⚠❗]|警告|注意|小心|慎用/.test(head)) cls = 'sj-q-warn';
      else if (/💡|提示|小贴士|技巧/.test(head)) cls = 'sj-q-tip';
      else if (/💬|功能|用法|说明/.test(head)) cls = 'sj-q-func';
      else if (/[✅✔]|完成|成功|已解决/.test(head)) cls = 'sj-q-ok';
      else if (/[❌✖]|错误|失败|坑|问题/.test(head)) cls = 'sj-q-err';
      else if (/📌|来源|参考|出处/.test(head)) cls = 'sj-q-cite';
      if (!cls) cls = 'sj-q-plain';        // 没图标的就是普通引用：淡灰
      if (!bq.className) bq.className = cls; else bq.classList.add(cls);
    });
  }

  // 富文本内联标记（Markdown 本身没有下划线/字色/底纹，这里用轻量标记补上）：
  //   ++下划线++     {fg:#e5484d}字色{/fg}     {bg:#fff3bf}底纹{/bg}
  // 只处理代码块之外的片段，颜色值做白名单校验，杜绝样式注入
  var COLOR_OK = /^[#a-zA-Z0-9(),.%\s-]{2,40}$/;
  function decorateInline(html) {
    if (!html) return html;
    var parts = String(html).split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/i);
    for (var i = 0; i < parts.length; i++) {
      if (i % 2) continue;                       // 奇数位是代码块，原样保留
      parts[i] = parts[i]
        .replace(/\{fg:([^{}]{2,40})\}([\s\S]*?)\{\/fg\}/g, function (m, c, body) {
          c = String(c).trim();
          if (!COLOR_OK.test(c) || /[;'"]/.test(c)) return m;
          return '<span class="sj-fg" style="color:' + c + '">' + body + '</span>';
        })
        .replace(/\{bg:([^{}]{2,40})\}([\s\S]*?)\{\/bg\}/g, function (m, c, body) {
          c = String(c).trim();
          if (!COLOR_OK.test(c) || /[;'"]/.test(c)) return m;
          return '<span class="sj-bg" style="background:' + c + '">' + body + '</span>';
        })
        .replace(/\+\+([^<>{}]{1,300}?)\+\+/g, '<u>$1</u>');
    }
    return parts.join('');
  }

  // Markdown 会把连续 3 个以上换行压成一个段落间隔；这里先把多出来的空行换成占位段落，
  // 渲染后再还原成空白块，这样连按几次回车，预览里就真的多留几行空白（代码块里不动）。
  var SJ_GAP = '@@SJGAP@@';

  function protectBlankRuns(src) {
    var parts = String(src || '').replace(/\r\n?/g, '\n').split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/);
    for (var i = 0; i < parts.length; i++) {
      if (i % 2) continue;                       // 代码块跳过
      parts[i] = parts[i].replace(/\n{3,}/g, function (m) {
        var extra = Math.min(6, m.length - 2);   // 最多再留 6 行空
        var out = '\n\n';
        for (var k = 0; k < extra; k++) out += SJ_GAP + '\n\n';
        return out;
      });
    }
    return parts.join('');
  }

  function restoreBlankRuns(html) {
    return String(html || '').replace(/<p>\s*@@SJGAP@@\s*<\/p>/g, '<div class="sj-gap"></div>');
  }

  // 网页块里的 iframe 按内容高度自适应
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || !d.sjWebH) return;
    var frames = document.querySelectorAll('#sj-note-preview .sj-web iframe');
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === e.source) {
        var h = Math.max(80, Math.min(1200, Math.round(d.sjWebH) + 2));
        frames[i].style.height = h + 'px';
        break;
      }
    }
  });

  function renderPreview() {
    var n = currentNote();
    var text = els['sj-note-input'] ? els['sj-note-input'].value : (n ? n.content : '');
    var box = els['sj-note-preview'];
    box.innerHTML = '<div class="sj-empty">渲染中…</div>';
    loadMarkdown().then(function (ok) {
      if (!ok || !window.markdownit) {
        box.innerHTML = '<pre style="white-space:pre-wrap">' + esc(text) + '</pre>';
        return;
      }
      var md = window.markdownit({
        html: false, linkify: true, breaks: true,
        highlight: function (code, lang) {
          var out;
          if (window.hljs && lang && window.hljs.getLanguage(lang)) {
            try { out = window.hljs.highlight(code, { language: lang }).value; } catch (e) { out = esc(code); }
          } else if (window.hljs) {
            try { out = window.hljs.highlightAuto(code).value; } catch (e) { out = esc(code); }
          } else {
            out = esc(code);
          }
          return out;
        }
      });
      // ```web 代码块渲染成沙箱网页
      var defaultFence = md.renderer.rules.fence;
      md.renderer.rules.fence = function (tokens, idx, options, env, self) {
        var info = String((tokens[idx] && tokens[idx].info) || '').trim().toLowerCase();
        var lang = info.split(/\s+/)[0];
        // 只有 ```web 才会渲染成网页；```html 当普通代码看，避免贴一段源码就被渲染成界面
        if (lang === 'web') {
          return webFrameHtml(tokens[idx].content);
        }
        return defaultFence ? defaultFence(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options);
      };
      var htmlOut = text.trim() ? restoreBlankRuns(md.render(protectBlankRuns(text))) : '';
      if (htmlOut) {
        // Markdown 本身不认待办清单，这里补成勾选框
        htmlOut = htmlOut
          .replace(/<li>\[ \]\s?/g, '<li class="sj-task"><input type="checkbox" disabled> ')
          .replace(/<li>\[[xX]\]\s?/g, '<li class="sj-task"><input type="checkbox" checked disabled> ');
      }
      htmlOut = decorateInline(htmlOut);
      box.innerHTML = htmlOut || '<div class="sj-empty">这条笔记还是空的</div>';
      // 正文开头如果又写了一遍和标题一样的一级标题，去掉，别重复两遍
      var firstH1 = box.querySelector('h1');
      var curTitle = (els['sj-note-title'] && els['sj-note-title'].value || '').trim();
      if (firstH1 && curTitle && firstH1.textContent.trim() === curTitle) firstH1.remove();
      Array.prototype.forEach.call(box.querySelectorAll('pre'), function (pre) {
        var codeEl = pre.querySelector('code') || pre;
        var lang = '';
        var cls = codeEl.className || '';
        var m = cls.match(/language-([\w+-]+)/);
        if (m) lang = m[1];
        var bar = document.createElement('div');
        bar.className = 'sj-pre-bar';
        bar.innerHTML = '<button type="button" data-copy>' + icon('copy', 13) + '复制</button>';
        pre.appendChild(bar);
        if (lang) {
          var tag = document.createElement('span');
          tag.className = 'sj-lang';
          tag.textContent = lang;
          pre.appendChild(tag);
        }
        pre.style.paddingTop = '34px';

        // 长代码自动折叠的判断要先做：拆完行号之后换行变成块，textContent 里就没 \n 了
        var raw = String(codeEl.textContent || '').replace(/\n+$/, '');
        var lines = raw.length ? raw.split('\n') : [''];

        // 左侧行号：把代码按行拆成块，顺便保住语法高亮的标签
        numberCodeLines(codeEl);
        if (lines.length > 14) {
          pre.classList.add('sj-fold', 'sj-has-fold');
          var more = document.createElement('div');
          more.className = 'sj-fold-more';
          var foldBtn = document.createElement('button');
          foldBtn.type = 'button';
          foldBtn.className = 'sj-fold-btn';
          foldBtn.innerHTML = '<span>展开全部 · 共 ' + lines.length + ' 行</span>'
            + '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" '
            + 'stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
          more.appendChild(foldBtn);
          if (pre.parentNode) pre.parentNode.insertBefore(more, pre.nextSibling);
          var open = false;
          foldBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            open = !open;
            pre.classList.toggle('sj-fold', !open);
            foldBtn.classList.toggle('sj-open', open);
            foldBtn.querySelector('span').textContent = open ? '收起代码' : '展开全部 · 共 ' + lines.length + ' 行';
          });
        }
      });
      paintQuotes(box);
      // 行内代码：点一下就复制
      Array.prototype.forEach.call(box.querySelectorAll('code'), function (c) {
        if (c.closest && c.closest('pre')) return;
        var raw = c.textContent;
        if (!raw) return;
        c.title = '点击复制';
        c.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          copyText(raw, '已复制行内代码');
        });
      });
    });
  }

  /* ================= 数据操作 ================= */
  function setAuthedUI(on) {
    els['sj-login-btn'].classList.toggle('sj-authed', !!on);
    // 文件夹存在服务器上：没登录就别摆「新建文件夹」，点了也建不了
    var welFolder = document.getElementById('sj-wel-folder');
    if (welFolder) welFolder.style.display = on ? '' : 'none';
  }

  function setLoggedOut(expired) {
    state.token = '';
    state.user = '';
    LSX.removeItem(LS.token);
    LSX.removeItem(LS.user);
    setAuthedUI(false);
    els['sj-user-label'].textContent = expired ? '登录已过期 · 本地保存' : '本地保存 · 未登录';
    if (expired) toast('登录已过期，请重新登录');
  }

  function loadNotes() {
    if (!state.token) { state.notes = readLocalNotes(); renderList(); return Promise.resolve(); }
    // 首屏会被「静默预热」和「打开面板」同时触发，去重一下：
    // 否则两次请求都会走到「服务器是空的，要恢复吗」，确认框会叠出两个
    if (state.notesReq) return state.notesReq;
    // 文件夹要先等回来再渲染，否则列表会在文件夹还没到手时先画一遍，
    // 画完没人再重绘，看起来就是「打开不显示文件夹，点一下别的笔记才出来」
    var req = loadFolders().then(function () { return api('/notes'); }).then(function (data) {
      var serverNotes = data.notes || [];
      // 服务器空了：只拿「上次同步的副本」问要不要恢复（更新/重启后像「笔记消失」时用）。
      // 本机草稿不参与，登录状态永远不碰它、也不上传它。
      var cached = readCache().filter(function (n) { return n && (n.content || n.title); });
      var ask = Promise.resolve(false);
      if (!serverNotes.length && cached.length) {
        ask = sjConfirm({
          title: '服务器上现在没有笔记',
          message: '本机还留着上次同步的 ' + cached.length + ' 条，要恢复到服务器吗？（本机草稿不受影响）',
          okText: '恢复到服务器',
          cancelText: '不用'
        });
      }
      return ask.then(function (ok) {
        if (ok) {
          return restoreLocalToServer(cached).then(function (n) {
            toast('已恢复 ' + n + ' 条笔记');
            state.notesReq = null;        // 让下面这次重新去拉，别复用自己的在途请求
            return loadNotes();
          });
        }
        state.notes = serverNotes;
        writeCache(state.notes);          // 只写缓存，绝不动本机草稿
        renderList();
        var alive = state.notes.some(function (n) { return n.id === state.currentId; });
        if (!alive) {
          // 刚进来那一下不替用户打开笔记，列表出来就停在这儿
          if (state.landing) { state.currentId = null; paintEditor(); }
          else if (state.notes.length) selectNote(state.notes[0].id, { keepView: true });
          else { state.currentId = null; paintEditor(); }
        }
      });
    }).catch(function (err) {
      // 连不上服务器：只能给上次同步的副本，绝不把本机草稿当成登录态数据露出来
      state.notes = readCache();
      if (state.currentId && !state.notes.some(function (n) { return n.id === state.currentId; })) {
        state.currentId = null;
        paintEditor();
      }
      renderList();
      if (err.message !== '连不上服务器') toast(err.message);
      else toast(state.notes.length ? '连不上服务器，先看上次同步的副本' : '连不上服务器，登录状态先空着');
    });
    state.notesReq = req;
    var clear = function () { if (state.notesReq === req) state.notesReq = null; };
    req.then(clear, clear);          // 无论成败，结束后放开锁
    return req;
  }

  // 把本机缓存的笔记逐条写回服务器
  function restoreLocalToServer(list) {
    var queue = list.filter(function (n) { return n && (n.content || n.title); });
    var done = 0;
    return queue.reduce(function (p, n) {
      return p.then(function () {
        return api('/notes', { method: 'POST', body: { title: n.title || '未命名笔记', content: n.content || '' } })
          .then(function () { done++; })
          .catch(function () {});
      });
    }, Promise.resolve()).then(function () { return done; });
  }

  function readLocalNotes() {
    try { return JSON.parse(LSX.getItem(LS.draft) || '[]'); } catch (e) { return []; }
  }
  function writeLocalNotes(list) {
    try { LSX.setItem(LS.draft, JSON.stringify(list)); } catch (e) {}
  }
  function readCache() {
    try {
      var raw = LSX.getItem(LS.cache);
      if (raw == null) return [];
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function writeCache(list) {
    try { LSX.setItem(LS.cache, JSON.stringify(list || [])); } catch (e) {}
  }
  function migrateStore() {
    try {
      var BAK = 'sj_note_draft_bak_20261223';
      var old = readLocalNotes();
      if (!old.length) return;
      var foreign = old.filter(function (n) { return String((n && n.id) || '').indexOf('local_') !== 0; });
      if (!foreign.length) return;                 // 全是本机稿，说明没被污染，不动
      if (LSX.getItem(BAK) == null) LSX.setItem(BAK, JSON.stringify(old));   // 原件留底，随时能翻
      if (!readCache().length) writeCache(old);    // 服务器那份副本转正成缓存
      writeLocalNotes(old.filter(function (n) { return String((n && n.id) || '').indexOf('local_') === 0; }));
    } catch (e) {}
  }

  function isMobile() { return window.innerWidth <= 760; }

  // 手机端是「列表页 → 详情页」两个整页：list = 只看笔记列表，detail = 只看这一篇
  function setView(v) {
    state.view = v === 'detail' ? 'detail' : 'list';
    var b = els['sj-body'];
    if (!b) return;
    var mob = isMobile();
    b.classList.toggle('sj-mv', mob);
    b.classList.toggle('sj-mv-list', mob && state.view === 'list');
    b.classList.toggle('sj-mv-detail', mob && state.view === 'detail');
    if (mob && state.view === 'list') {
      b.classList.remove('sj-side-open');
      // 手机端回到列表：文件夹没到手就再拉一次，拿到后重绘（避免「列表里没有文件夹」）
      if (state.token && !state.foldersReady) loadFolders().then(renderList);
    }
    // 桌面「收起列表」的偏好在手机上不生效，否则列表页会没有列表
    var backBtn = document.getElementById('sj-back-btn');
    if (backBtn) backBtn.title = mob ? '返回笔记列表' : '回到欢迎页';
    var panel = els['sj-note-panel'];
    if (panel) {
      panel.classList.toggle('sj-mv', mob);
      panel.classList.toggle('sj-mv-list', mob && state.view === 'list');
      panel.classList.toggle('sj-mv-detail', mob && state.view === 'detail');
      if (mob) panel.classList.remove('sj-noside');
      else if (LSX.getItem(SIDE_LS) === '1') panel.classList.add('sj-noside');
      else panel.classList.remove('sj-noside');
    }
  }

  function selectNote(id, opts) {
    opts = opts || {};
    state.landing = false;     // 用户自己点了笔记，后面就按正常逻辑走
    state.currentId = id;
    state.dirty = false;
    paintEditor();
    renderList();
    var n = currentNote();
    if (n) updateStatus(state.token ? '已同步 · ' + fmtTime(n.updatedAt) : '本地草稿');
    if (isMobile()) {
      setSide(false);
      if (!opts.keepView) setView('detail');
    }
  }

  // 关掉当前这篇，回到欢迎页；有没保存的改动先存一下，别因为关了而丢内容
  function goWelcome() {
    if (!currentNote()) return;
    clearTimeout(saveTimer);
    var p = state.dirty ? save() : Promise.resolve();
    p.then(function () {
      state.currentId = null;
      state.landing = true;
      state.dirty = false;
      paintEditor();
      renderList();
      if (isMobile()) setView('list');
    });
  }

  function newNote(fid) {
    var target = fid || '';
    var empty = state.notes.filter(function (n) {
      return !n.content && !n.title && String(n.id).indexOf('local_') === 0;
    })[0];
    if (empty) {
      if (target) empty.folderId = target; else delete empty.folderId;
      selectNote(empty.id);
      els['sj-note-title'].focus();
      return;
    }
    var note = { id: 'local_' + Date.now(), title: '', content: '', createdAt: Date.now(), updatedAt: Date.now(), local: true };
    if (target) note.folderId = target;
    state.notes.unshift(note);
    selectNote(note.id);
    els['sj-note-title'].focus();
    updateStatus('新笔记（未保存）');
  }

  function save(opts) {
    opts = opts || {};
    var n = currentNote();
    if (!n) return Promise.resolve();
    var title = els['sj-note-title'].value.trim() || '未命名笔记';
    var content = els['sj-note-input'].value;
    n.title = title;
    n.content = content;
    n.updatedAt = Date.now();

    if (!state.token) {
      writeLocalNotes(state.notes);
      state.dirty = false;
      updateStatus('已保存在本机浏览器');
      renderList();
      if (opts.manual) toast('已存到本机浏览器（只在本机，不会上传服务器）');
      if (opts.toPreview || opts.manual) setMode('preview');
      return Promise.resolve();
    }

    state.saving = true;
    updateStatus('保存中…');
    var isLocal = String(n.id).indexOf('local_') === 0;
    var body = { title: title, content: content };
    if (n.folderId) body.folderId = n.folderId;
    var req = isLocal
      ? api('/notes', { method: 'POST', body: body })
      : api('/notes/' + n.id, { method: 'PUT', body: body });

    return req.then(function (data) {
      var saved = data.note;
      var idx = state.notes.findIndex(function (x) { return x.id === n.id; });
      if (idx >= 0) state.notes[idx] = saved;
      state.currentId = saved.id;
      state.dirty = false;
      state.saving = false;
      writeCache(state.notes);          // 登录态只更新缓存，本机草稿保持原样
      updateStatus('已保存 · ' + fmtTime(saved.updatedAt));
      renderList();
      if (opts.manual) toast('已保存');
      if (opts.toPreview || opts.manual) setMode('preview');
    }).catch(function (err) {
      state.saving = false;
      writeCache(state.notes);
      updateStatus('保存失败，已本地暂存', true);
      if (opts.manual) toast(err.message || '保存失败');
    });
  }

  function scheduleSave() {
    state.dirty = true;
    updateStatus('未保存…', true);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { save(); }, CFG.autosave);
  }

  function removeCurrent() {
    var n = currentNote();
    if (!n) return;
    $('#' + 'sj-del-name').textContent = '「' + (n.title || '未命名笔记') + '」' +
      (state.token && String(n.id).indexOf('local_') !== 0 ? '会从服务器上删除，无法恢复。' : '会从这台电脑的浏览器里删除，无法恢复。');
    els['sj-del-modal'].classList.add('sj-open');
    removeCurrent._target = n.id;
  }

  function doRemove() {
    var id = removeCurrent._target;
    els['sj-del-modal'].classList.remove('sj-open');
    if (!id) return;
    var finish = function () {
      state.notes = state.notes.filter(function (x) { return x.id !== id; });
      if (state.token) writeCache(state.notes); else writeLocalNotes(state.notes);
      state.currentId = state.notes[0] ? state.notes[0].id : null;
      paintEditor();
      renderList();
      if (isMobile()) setView('list');
      toast('已删除');
    };
    if (!state.token || String(id).indexOf('local_') === 0) return finish();
    api('/notes/' + id, { method: 'DELETE' }).then(finish).catch(function (e) { toast(e.message); });
  }

  /* ================= 导入导出 ================= */
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/markdown;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function exportNote() {
    var n = currentNote();
    if (!n) return toast('先在左边选一条笔记，再点导出');
    // 导出的就是当前这篇：优先用界面上正在显示的内容（含还没保存的改动）
    var tEl = $('#sj-note-title');
    var cEl = $('#sj-note-input');
    var title = (tEl && tEl.value ? tEl.value : n.title) || '未命名笔记';
    var body = cEl && cEl.value ? cEl.value : (n.content || '');
    var name = title.replace(/[\\/:*?"<>|]/g, '_');
    download(name + '.md', body);
    toast('已导出「' + name + '」');
  }

  function normTitle(t) { return String(t == null ? '' : t).trim().toLowerCase(); }

  /* 统一入口：把 [{title, content, createdAt}] 这批笔记加进来，重名的先问一句 */
  function commitImported(list, pickFirst) {
    if (!list.length) return toast('没有可导入的内容');
    var exist = {};
    state.notes.forEach(function (n) { exist[normTitle(n.title)] = true; });
    var dups = [], seen = {};          // 本批内部同名的也算，别悄悄生成两条
    list.forEach(function (x) {
      var k = normTitle(x.title);
      if ((exist[k] || seen[k]) && dups.indexOf(x.title) < 0) dups.push(x.title);
      seen[k] = true;
    });
    var show = '';
    if (dups.length) {
      show = dups.slice(0, 5).join('、') + (dups.length > 5 ? ' 等 ' + dups.length + ' 条' : '');
      sjConfirm({
        title: '有重名笔记',
        message: '已经存在：' + show + '\n\n「照样导入」同名会并存两条；「跳过重名」只导不同名的。',
        okText: '照样导入',
        cancelText: '跳过重名'
      }).then(function (ok) { doCommit(!ok); });
      return;
    }
    doCommit(false);

    function doCommit(skipDup) {
    var added = 0, skipped = 0;
    var fresh = [];
    var batched = {};
    // 备份 JSON 里带着 folderId：只有当前这套数据里确实存在同一个文件夹时才沿用，否则归到未分类
    var fidSet = {};
    (state.folders || []).forEach(function (f) { if (f && f.id) fidSet[f.id] = true; });
    list.forEach(function (x) {
      var key = normTitle(x.title);
      if (skipDup && (exist[key] || batched[key])) { skipped++; return; }
      batched[key] = true;
      var one = { id: 'local_' + Math.random().toString(36).slice(2), title: x.title, content: x.content, folderId: (x.folderId && fidSet[x.folderId]) ? x.folderId : '', createdAt: x.createdAt || Date.now(), updatedAt: Date.now(), local: true };
      fresh.push(one);
      added++;
    });
    // 保持文件里的先后顺序：整批放到最前面，而不是逐条 unshift 变成倒序
    if (fresh.length) state.notes = fresh.concat(state.notes);
    renderList();
    if (added && pickFirst) selectNote(state.notes[0].id);
    var msg = '导入 ' + added + ' 条' + (skipped ? '，跳过 ' + skipped + ' 条重名' : '');

    // 已登录：导入的每条都立刻存到服务器。
    // 以前只留在浏览器里，刷新一次就只剩手动点开保存过的那一条。
    if (added && state.token && fresh.length) {
      toast(msg + '，正在保存到服务器…');
      // 服务器列表按 updatedAt 倒序排；这里倒着顺序逐条上传（每条隔 12ms），
      // 刷新后顺序才和文件里的先后一致，不会变成倒序或乱序。
      var okCount = 0;
      var queue = fresh.slice().reverse();
      var step = function (i) {
        if (i >= queue.length) {
          renderList();
          if (pickFirst && fresh.length) selectNote(fresh[0].id);
          toast('已保存 ' + okCount + ' / ' + added + ' 条到服务器' + (okCount < added ? '（' + (added - okCount) + ' 条留在本地，检查登录状态或网络）' : ''));
          return;
        }
        var n = queue[i];
        api('/notes', { method: 'POST', body: { title: n.title || '未命名笔记', content: n.content || '', folderId: n.folderId || '' } })
          .then(function (d) {
            var saved = (d && d.note) || d || {};
            if (saved.id) n.id = saved.id;
            n.local = false;
            if (saved.createdAt) n.createdAt = saved.createdAt;
            okCount++;
          })
          .catch(function () { /* 单条失败不影响其它 */ })
          .then(function () {
            setTimeout(function () { step(i + 1); }, 12);
          });
      };
      step(0);
      return;
    }
    toast(msg + (state.token ? '' : '，只留在这台电脑的浏览器里'));
    }
  }

  /* ---- 单篇分享 ---- */
  function shareUrlOf(shareId) {
    var base = String(CFG.apiBase || '').replace(/\/api\/?$/, '');
    return base + '/s/' + shareId;
  }

  function openShare() {
    var n = currentNote();
    if (!n) return toast('先选一条笔记');
    if (!state.token) return toast('登录后才能生成分享链接');
    if (n.local || String(n.id).indexOf('local_') === 0) return toast('这条还没存到服务器，先点保存');
    api('/notes/' + encodeURIComponent(n.id) + '/share', { method: 'POST' }).then(function (d) {
      var url = d.url && /^https?:\/\//.test(d.url) ? d.url : shareUrlOf(d.shareId);
      $('#sj-share-url').value = url;
      $('#sj-share-hint').textContent = '只读链接，拿到就能看；点「取消分享」后立即失效。';
      els['sj-share-modal'].classList.add('sj-open');
      n.shareId = d.shareId;
      paintShareState(n);
      renderList();
    }).catch(function (e) { toast(e.message || '生成分享链接失败'); });
  }

  function copyShare() {
    var input = $('#sj-share-url');
    var url = input && input.value;
    if (!url) return toast('先点开分享，生成链接');
    function done() { toast('链接已复制'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(function () { fallback(); });
    } else fallback();
    function fallback() {
      input.removeAttribute('readonly');
      input.select();
      input.setSelectionRange(0, url.length);
      try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，手动选一下吧'); }
      input.setAttribute('readonly', 'readonly');
    }
  }

  function stopShare() {
    var n = currentNote();
    if (!n) return;
    api('/notes/' + encodeURIComponent(n.id) + '/share', { method: 'DELETE' }).then(function () {
      n.shareId = '';
      $('#sj-share-url').value = '';
      els['sj-share-modal'].classList.remove('sj-open');
      paintShareState(n);
      renderList();
      toast('已取消分享，旧链接失效');
    }).catch(function (e) { toast(e.message || '操作失败'); });
  }

  // 读一个文件 → 解析成 [{title, content, createdAt}]，交给上层合并提交（不再各自提交，避免互相覆盖）
  function parseFile(file, done) {
    var reader = new FileReader();
    reader.onerror = function () { toast('读不了 ' + file.name); done([]); };
    reader.onload = function () {
      var text = String(reader.result || '');
      var isJson = /\.json$/i.test(file.name);
      if (isJson) {
        var arr;
        try {
          arr = JSON.parse(text);
          // 兼容：数组 / {notes:[...]} / {data:[...]}，以及 content|text|body 三种正文键
          if (arr && !Array.isArray(arr)) arr = arr.notes || arr.data || arr.list || arr;
          if (!Array.isArray(arr)) throw new Error('格式不对');
        } catch (e) {
          toast('JSON 解析失败：' + file.name);
          return done([]);
        }
        var list = [];
        arr.forEach(function (n) {
          if (!n || typeof n !== 'object') return;
          var body = n.content != null ? n.content : (n.text != null ? n.text : (n.body != null ? n.body : ''));
          list.push({ title: n.title || n.name || '导入的笔记', content: String(body), folderId: n.folderId || n.folder || '', createdAt: n.created || n.createdAt });
        });
        return done(list);
      }
      // Markdown：默认整篇当成一条笔记。
      // 只有当文件明显是分段备份（多个一级标题 / --- 分隔）时，才问一句要不要拆
      var title = file.name.replace(/\.(md|markdown|txt)$/i, '');
      var segs = [];
      if (/\n\s*-{3,}\s*\n/.test(text)) {
        segs = text.split(/\n\s*-{3,}\s*\n/);
      } else if ((text.match(/^\s*#\s+/gm) || []).length > 1) {
        segs = text.split(/^\s*#\s+/m);
      }
      segs = segs.map(function (s) { return String(s).trim(); }).filter(Boolean);
      if (segs.length > 1) {
        sjConfirm({
          title: '要拆成多条吗？',
          message: '「' + file.name + '」里看得出 ' + segs.length + ' 段内容。',
          okText: '拆成 ' + segs.length + ' 条',
          cancelText: '整篇一条'
        }).then(function (split) {
          if (!split) return done([{ title: title, content: text }]);
          var k = 0;
          var batch = segs.map(function (seg) {
            var nl = seg.indexOf('\n');
            var head = (nl >= 0 ? seg.slice(0, nl) : seg).trim();
            var body = nl >= 0 ? seg.slice(nl + 1) : '';
            var m = head.match(/^#{1,6}\s+(.+)$/);
            if (!m) body = seg;                       // 开头没有标题行，整段当正文
            var h = m ? m[1].trim() : (title + '-' + (++k));
            return { title: h, content: body.replace(/^\s*\n/, '') };
          });
          done(batch);                                // 顺序交给 commitImported 统一处理
        });
        return;
      }
      done([{ title: title, content: text }]);
    };
    reader.readAsText(file, 'utf-8');
  }

  // 一次选/拖多个文件：逐个解析完再一起提交，不丢任何一篇
  function importFiles(files) {
    var arr = Array.prototype.slice.call(files || []).filter(function (f) {
      return /\.(md|markdown|txt|json)$/i.test(f.name);
    });
    if (!arr.length) return toast('只支持 .md / .markdown / .txt / .json');
    var all = [], i = 0;
    (function next() {
      if (i >= arr.length) {
        if (!all.length) return toast('没有可导入的内容');
        return commitImported(all, true);
      }
      var f = arr[i++];
      parseFile(f, function (list) {
        if (list && list.length) all = all.concat(list);
        next();
      });
    })();
  }

  /* ================= 登录 ================= */
  function openLogin() {
    els['sj-login-modal'].classList.add('sj-open');
    var pass = $('#sj-login-pass');
    pass.value = '';
    setTimeout(function () { pass.focus(); }, 60);
  }

  function submitLogin() {
    var password = $('#sj-login-pass').value;
    if (!password) return toast('请输入密码');
    var btn = $('#sj-login-submit');
    btn.disabled = true;
    btn.textContent = '验证中…';
    api('/login', { method: 'POST', body: { password: password } })
      .then(function (data) {
        state.token = data.token;
        state.user = data.username;
        LSX.setItem(LS.token, data.token);
        LSX.setItem(LS.user, data.username);
        setAuthedUI(true);
        setUserLabel();
        els['sj-login-modal'].classList.remove('sj-open');
        toast('登录成功');
        loadProfile();
        loadFolders();
        return afterLogin();
      })
      .catch(function (e) { toast(e.message || '密码不对'); })
      .then(function () { btn.disabled = false; btn.textContent = '进入'; });
  }

  // 登录后：只拉服务器列表。本机草稿不上传、也不掺进登录后的列表里 ——
  // 两套笔记各自独立：登录看服务器，退出看本机，谁也别动谁。
  function afterLogin() {
    state.foldInit = false;      // 登录进来重新按「全部收起」初始化一次
    state.landing = true;        // 登录进来先不打开任何笔记
    var locals = readLocalNotes().filter(function (n) { return n && (n.content || n.title); }).length;
    updateStatus('正在同步…');
    return loadNotes().then(function () {
      if (locals) toast('未登录时写的 ' + locals + ' 条留在本机，退出登录就能看到');
    }).catch(function () {});
  }

  /* ================= 首次初始化 / 后台设置 ================= */
  function fmtBytes(b) {
    if (!b) return '0 B';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function fmtDate(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fetchSetupStatus() {
    return api('/setup/status').then(function (data) {
      state.setup = data;
      state.needSetup = !data.initialized;
      state.multiUser = !!data.multiUser;
      state.publicUserNames = data.userNames || [];
      return data;
    }).catch(function () { return null; });
  }

  function openSetup() {
    els['sj-setup-modal'].classList.add('sj-open');
    els['sj-setup-pass'].value = '';
    els['sj-setup-pass2'].value = '';
    els['sj-setup-hint'].textContent = '笔记只存在你自己的服务器上，存哪由部署时定好，这里不用填。';
    setTimeout(function () { els['sj-setup-pass'].focus(); }, 60);
  }

  function submitSetup() {
    var p1 = els['sj-setup-pass'].value;
    var p2 = els['sj-setup-pass2'].value;
    if (!p1) return toast('请输入密码');
    if (p1 !== p2) return toast('两次输入的密码不一致');
    var btn = els['sj-setup-submit'];
    btn.disabled = true;
    btn.textContent = '初始化中…';
    api('/setup', { method: 'POST', body: { password: p1, confirm: p2 } })
      .then(function (data) {
        state.token = data.token;
        state.user = data.username;
        state.needSetup = false;
        LSX.setItem(LS.token, data.token);
        LSX.setItem(LS.user, data.username);
        setUserLabel();
        els['sj-login-btn'].classList.add('sj-authed');
        els['sj-setup-modal'].classList.remove('sj-open');
        toast('初始化完成，开始写吧');
        loadProfile();
        loadFolders();
        return afterLogin();
      })
      .catch(function (e) { toast(e.message || '初始化失败'); })
      .then(function () { btn.disabled = false; btn.textContent = '完成初始化'; });
  }

  function setSetTab(name) {
    state.setTab = name || 'profile';
    Array.prototype.forEach.call(document.querySelectorAll('#sj-set-tabs button'), function (b) {
      b.classList.toggle('sj-on', b.getAttribute('data-tab') === state.setTab);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#sj-set-modal .sj-tabpage'), function (p) {
      p.classList.toggle('sj-on', p.getAttribute('data-tab') === state.setTab);
    });
  }

  function openSettings(tab) {
    if (!state.token || state.needSetup) {
      toast(state.needSetup ? '先完成初始化' : '先登录再打开设置');
      return state.needSetup ? openSetup() : openLogin();
    }
    els['sj-set-modal'].classList.add('sj-open');
    els['sj-set-old'].value = '';
    els['sj-set-new'].value = '';
    els['sj-set-new2'].value = '';
    els['sj-set-summary'].textContent = '读取中…';
    els['sj-set-dir'].textContent = '—';
    els['sj-set-storage'].innerHTML = '';
    els['sj-set-kv'].innerHTML = '';
    els['sj-set-warn'].innerHTML = '';
    setSetTab(typeof tab === 'string' && tab ? tab : 'profile');
    paintThemeSeg();
    paintAvatarPreview();
    refreshSettings();
  }

  /* ===== 登录后头像下拉：称呼 / 外观 / 密码 / 概览 + 退出登录 ===== */
  function userPopEl() { return document.getElementById('sj-user-pop'); }

  function closeUserPop() {
    var p = userPopEl();
    if (p) p.classList.remove('sj-open');
  }

  function placeUserPop() {
    var p = userPopEl(), btn = els['sj-login-btn'];
    if (!p || !btn) return;
    p.style.visibility = 'hidden';
    p.classList.add('sj-open');
    var r = btn.getBoundingClientRect();
    var w = p.offsetWidth || 170;
    var h = p.offsetHeight || 190;
    var left = Math.round(r.right - w);
    var maxLeft = window.innerWidth - w - 10;
    if (left > maxLeft) left = maxLeft;
    if (left < 10) left = 10;
    var top = Math.round(r.bottom + 8);
    if (top + h > window.innerHeight - 10) top = Math.max(10, Math.round(r.top - h - 8));
    p.style.left = left + 'px';
    p.style.top = top + 'px';
    // 小三角对准头像按钮中心
    var ax = Math.round(r.left + r.width / 2 - left);
    ax = Math.max(14, Math.min(w - 14, ax));
    p.style.setProperty('--sj-arrow-x', ax + 'px');
    p.style.visibility = '';
  }

  function toggleUserPop() {
    var p = userPopEl();
    if (!p) return;
    if (p.classList.contains('sj-open')) { p.classList.remove('sj-open'); return; }
    placeUserPop();
  }

  function doLogout() {
    closeUserPop();
    // 入口页托管模式（手机 App / 入口页）：退出就是回登录页，不在笔记界面停留
    var backToEntry = typeof CFG.onLogout === 'function';
    setLoggedOut(false);
    // 退出登录 = 回到「没登录时自己写在本机的那些」，服务器那批留在服务器上，
    // 不再像以前那样搬成本地笔记（那样会把本机自己的稿子盖掉，看起来像丢数据）
    state.notes = readLocalNotes();
    state.folders = [];
    state.foldersReady = false;
    state.foldInit = false;
    state.query = '';
    state.dirty = false;
    state.landing = true;                 // 退出后停在欢迎页，不替用户打开某一篇
    state.currentId = null;
    if (backToEntry) {
      state.notes = [];
      state.currentId = null;
      renderList();
      paintEditor();
      try { CFG.onLogout(); } catch (e) {}
      return;
    }
    paintEditor();
    renderList();
    updateStatus('本地保存模式');
    toast(state.notes.length
      ? '已退出登录，现在只看得到本机写的 ' + state.notes.length + ' 条'
      : '已退出登录，服务器上的笔记还在服务器里，重新登录就能看到');
  }

  /* ================= 主题（跟随系统 / 浅色 / 深色） ================= */
  function themeMode() {
    var m = '';
    try { m = LSX.getItem(LS.theme) || ''; } catch (e) { m = ''; }
    if (m !== 'light' && m !== 'dark' && m !== 'auto') m = CFG.theme || 'auto';
    if (m !== 'light' && m !== 'dark') m = 'auto';
    return m;
  }

  function systemTheme() {
    try {
      return (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    } catch (e) { return 'dark'; }
  }

  function resolveTheme() {
    var m = themeMode();
    return m === 'auto' ? systemTheme() : m;
  }

  function paintThemeSeg() {
    var seg = els['sj-theme-seg'];
    if (!seg) return;
    var m = themeMode();
    Array.prototype.forEach.call(seg.querySelectorAll('button[data-theme]'), function (b) {
      b.classList.toggle('sj-on', b.getAttribute('data-theme') === m);
    });
  }

  function applyTheme(mode) {
    if (mode !== 'light' && mode !== 'dark' && mode !== 'auto') mode = 'auto';
    try { LSX.setItem(LS.theme, mode); } catch (e) {}
    var root = document.getElementById('sj-note-root');
    if (root) {
      var t = resolveTheme();
      root.classList.remove('sj-light', 'sj-dark');
      root.classList.add(t === 'light' ? 'sj-light' : 'sj-dark');
    }
    paintThemeSeg();
  }

  // 选「跟随系统」时，系统切深浅色要实时跟着变
  function watchSystemTheme() {
    if (!window.matchMedia) return;
    try {
      var mq = matchMedia('(prefers-color-scheme: light)');
      var fn = function () { if (themeMode() === 'auto') applyTheme('auto'); };
      if (mq.addEventListener) mq.addEventListener('change', fn);
      else if (mq.addListener) mq.addListener(fn);
    } catch (e) {}
  }

  // 按时辰给一句问候，跨了时间段再打开面板会自己更新
  function greeting(d) {
    var h = (d || new Date()).getHours();
    if (h < 5) return '夜深了';
    if (h < 9) return '早上好';
    if (h < 11) return '上午好';
    if (h < 13) return '中午好';
    if (h < 18) return '下午好';
    if (h < 23) return '晚上好';
    return '夜深了';
  }

  function setUserLabel(name) {
    if (typeof name === 'string') state.displayName = name;
    var n = state.displayName || '';
    var hi = greeting();
    els['sj-user-label'].textContent = n ? hi + '，' + n : hi;
    els['sj-user-label'].title = n ? hi + '，' + n : hi;
  }

  function loadProfile() {
    if (!state.token) return Promise.resolve();
    return api('/settings').then(function (s) {
      state.settings = s;
      if (s.currentUser && !state.user) state.user = s.currentUser;   // 只有 token 时把账号名补回来
      setUserLabel(s.displayName || '');
      state.avatar = s.avatar || '';
      // 背景以账号上那张为准；账号上还没有、本机有一张服务器图，就顺手补传上去
      if (typeof s.bg === 'string') {
        if (s.bg) adoptServerBg(s.bg);
        else if (bgUrl && bgUrl.indexOf('data:') !== 0) postBg(bgUrl);
      }
      if (!state.currentId) renderWelcome();     // 欢迎页的称呼和头像跟着资料走
    }).catch(function () {});
  }

  function refreshSettings() {
    return api('/settings').then(function (s) {
      state.settings = s;
      els['sj-set-summary'].textContent = '账号 ' + s.currentUser + ' · 服务端 v' + s.version;
      els['sj-set-warn'].innerHTML = s.legacy
        ? '<div class="sj-warnbar"><span>⚠</span><span>检测到是旧版本安装，密码可能还是默认的，建议现在就改掉。</span></div>' : '';
      els['sj-set-dir'].textContent = s.dataDir;
      els['sj-set-name'].value = s.displayName || '';
      state.avatar = s.avatar || '';
      state.pendingAvatar = undefined;   // 重新读服务端资料时丢掉未保存的预览
      state.pendingBg = undefined;
      if (typeof s.bg === 'string') adoptServerBg(s.bg);
      paintBg();
      paintAvatarPreview();
      paintThemeSeg();
      els['sj-set-storage'].innerHTML = '<span class="sj-chip">笔记 ' + s.notes.total + ' 条</span>' +
        '<span class="sj-chip">占用 ' + fmtBytes(s.storage.bytes) + '</span>' +
        '<span class="sj-chip">' + s.storage.files.length + ' 个文件</span>' +
        (s.uploads ? '<span class="sj-chip">图片 ' + s.uploads.count + ' 张 · ' + fmtBytes(s.uploads.bytes) + '</span>' : '');
      els['sj-set-kv'].innerHTML = [
        ['初始化', fmtDate(s.setupAt)],
        ['密码更新', fmtDate(s.passwordUpdatedAt)],
        ['账号数', s.users.length],
        ['我的笔记', s.notes.mine + ' 条'],
        ['Node', s.node],
        ['已运行', s.uptime > 3600 ? Math.round(s.uptime / 3600) + ' 小时' : Math.max(1, Math.round(s.uptime / 60)) + ' 分钟']
      ].map(function (kv) {
        return '<div><span>' + esc(kv[0]) + '</span><span>' + esc(kv[1]) + '</span></div>';
      }).join('');
    }).catch(function (e) {
      els['sj-set-summary'].textContent = '读取失败：' + e.message;
    });
  }

  function saveDisplayName() {
    var name = els['sj-set-name'].value.trim();
    if (name.length > 24) return toast('称呼别超过 24 个字');
    var btn = els['sj-set-name-save'];
    var pending = state.pendingAvatar;        // undefined = 头像没动过
    btn.disabled = true;
    btn.textContent = '保存中…';
    var body = { displayName: name };
    if (pending !== undefined) body.avatar = pending;
    api('/settings/profile', { method: 'POST', body: body })
      .then(function (data) {
        state.displayName = data.displayName || '';
        setUserLabel(state.displayName);
        if (pending !== undefined) {
          state.avatar = data.avatar || '';
          state.pendingAvatar = undefined;
          paintAvatarPreview();
        }
        if (!state.currentId) renderWelcome();   // 欢迎页的称呼和首字头像跟着变
        if (pending !== undefined) toast(data.avatar ? '称呼和头像都已保存' : '称呼已保存，已改用文字头像');
        else toast(data.displayName ? '称呼已保存：' + data.displayName : '称呼已清空');
        return refreshSettings();
      })
      .catch(function (e) { toast(e.message || '保存失败'); })
      .then(function () { btn.disabled = false; btn.textContent = '保存'; });
  }

  /* ================= 头像 ================= */
  // 接口返回的是 /api/uploads/xxx 这种相对地址。整页访问随手记时它跟页面同域，
  // 但注入到导航页（别的域名）后，浏览器会去导航站找图，必然 404 —— 所以统一补成接口主机
  function assetUrl(u) {
    u = String(u || '');
    if (!u) return '';
    if (/^(?:[a-z]+:)?\/\//i.test(u) || u.slice(0, 5) === 'data:' || u.slice(0, 5) === 'blob:') return u;
    var base = String(CFG.apiBase || '').replace(/\/api\/?$/, '');
    // 相对 base（同源托管时是 /api）拼不出绝对地址，交给同源兜底
    if (base && !/^(?:[a-z]+:)?\/\//i.test(base)) base = '';
    var out = u.charAt(0) === '/' ? base + u : u;
    if (out.slice(0, 5) !== 'data:' && out.slice(0, 5) !== 'blob:' && !/^(?:[a-z]+:)?\/\//i.test(out)) {
      var origin = String((typeof location !== 'undefined' && location.origin) || '');
      if (/^https?:/i.test(origin)) out = origin + (out.charAt(0) === '/' ? '' : '/') + out;
    }
    return out;
  }

  function paintAvatarPreview() {
    var pv = els['sj-set-ava-pv'];
    if (!pv) return;
    // 有未保存的选择就先显示它（选了图还没点保存时，预览立刻变，但不发请求）
    var src = state.pendingAvatar !== undefined ? state.pendingAvatar : state.avatar;
    var url = assetUrl(src);
    if (!url) {
      // 没上传图就走文字头像：显示称呼的第一个字（跟欢迎页同一套规则）
      pv.style.backgroundImage = 'none';
      pv.classList.remove('sj-ava-pv-img');
      pv.textContent = avatarLetter();
      return;
    }
    pv.style.backgroundImage = 'url("' + url + '")';
    pv.classList.add('sj-ava-pv-img');
    pv.textContent = '';
    // 图取不到（换了地址、反代没转发、文件被清）就退回文字头像，别留个空白方块
    var probe = new Image();
    probe.onerror = function () {
      if (els['sj-set-ava-pv'] !== pv) return;
      pv.style.backgroundImage = 'none';
      pv.classList.remove('sj-ava-pv-img');
      pv.textContent = avatarLetter();
    };
    probe.src = url;
  }

  // 文字头像取称呼的第一个字（emoji 也算一个）
  function avatarLetter() {
    var n = els['sj-set-name'] ? String(els['sj-set-name'].value || '').trim() : '';
    if (!n) n = String(state.displayName || '').trim();
    if (!n) return '';
    var arr = Array.prototype.slice.call(n);
    return arr[0];
  }

  // 居中裁成 256×256 再压缩：几 MB 的原图也不至于把接口撑爆
  // 透明度判断很关键：贴纸类透明底图如果压成 JPEG，透明区域会变成黑色一块
  function squareAvatarDataUrl(img) {
    var S = 256;
    var cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    var g = cv.getContext('2d');
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    var side = Math.min(iw, ih);
    g.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, S, S);
    var keepAlpha = false;
    try {
      var px = g.getImageData(0, 0, S, S).data;
      for (var i = 3; i < px.length; i += 4) {
        if (px[i] < 250) { keepAlpha = true; break; }
      }
    } catch (e) { keepAlpha = false; }   // 跨域图片读不了像素，退回 JPEG
    // PNG 保留透明通道；不透明的照片走 JPEG 更小
    return keepAlpha ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.9);
  }

  function pickAvatar() {
    if (els['sj-set-ava-file']) els['sj-set-ava-file'].click();
  }

  function onAvatarFile(e) {
    var f = e.target.files && e.target.files[0];
    try { e.target.value = ''; } catch (err) { void err; }
    if (!f) return;
    if (!/^image\//.test(f.type || '')) return toast('挑一张图片');
    if (f.size > 8 * 1024 * 1024) return toast('图片太大，选 8MB 以内的');
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        state.pendingAvatar = squareAvatarDataUrl(img);   // 只在这儿预览，等服务端保存时才上传
        paintAvatarPreview();
        toast('头像已选好，点「保存」生效');
      };
      img.onerror = function () { toast('这张图读不了，换一张试试'); };
      img.src = String(fr.result);
    };
    fr.onerror = function () { toast('读取图片失败'); };
    fr.readAsDataURL(f);
  }

  function clearAvatar() {
    if (!state.avatar && state.pendingAvatar === undefined) return toast('现在就是文字头像');
    state.pendingAvatar = '';    // 标记成「待清除」，保存时一起提交
    paintAvatarPreview();
    toast('已切到文字头像，点「保存」生效');
  }

  /* ================= 外观：自定义背景图 ================= */
  var BG_LS = 'sj_note_bg';
  var bgUrl = (function () {
    try { return String(LSX.getItem(BG_LS) || ''); } catch (e) { return ''; }
  })();

  // 「用哪张背景」存在账号上：换电脑、手机登录后还是同一张
  function adoptServerBg(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === String(bgUrl || '')) return;
    bgUrl = s;
    try { if (bgUrl) LSX.setItem(BG_LS, bgUrl); else LSX.removeItem(BG_LS); } catch (e) { void e; }
    if (state.pendingBg === undefined) paintBg();
  }

  // 把当前的背景地址交给服务器；没登录、或者是没法上传的数据图就跳过
  function postBg(url) {
    var u = String(url == null ? '' : url).trim();
    if (!state.token || !u || u.indexOf('data:') === 0) return Promise.resolve(false);
    return api('/settings/background', { method: 'POST', body: { url: u } })
      .then(function () { return true; })
      .catch(function () { return false; });
  }

  // 最长边缩到 1920 再压成 JPEG：几 MB 的原图也不会把接口或浏览器存储撑爆
  function compressBg(img) {
    var max = 1920;
    var w = img.naturalWidth || img.width || 0;
    var h = img.naturalHeight || img.height || 0;
    if (!w || !h) return '';
    var k = Math.min(1, max / Math.max(w, h));
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w * k));
    cv.height = Math.max(1, Math.round(h * k));
    var g = cv.getContext('2d');
    g.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82);
  }

  // 面板上的 .sj-has-bg 规则会拿 --sj-bg-img 铺图，再盖一层主题色纱
  // 弹窗里改的还没保存时先按预览画，关了弹窗没保存就回到已存的那张
  function bgShown() { return state.pendingBg !== undefined ? state.pendingBg : bgUrl; }

  function paintBg() {
    var panel = els['sj-note-panel'];
    if (!panel) return;
    var cur = bgShown();
    if (cur) {
      panel.style.setProperty('--sj-bg-img', 'url("' + cur + '")');
      panel.classList.add('sj-has-bg');
    } else {
      panel.style.removeProperty('--sj-bg-img');
      panel.classList.remove('sj-has-bg');
    }
    var inp = els['sj-set-bg-url'];
    if (inp && document.activeElement !== inp) inp.value = state.pendingBg !== undefined ? state.pendingBg : bgUrl;
  }

  // 只改预览，点「保存」才落盘
  function setBg(url, hint) {
    var v = String(url == null ? '' : url).trim();
    // 只认 http(s)、协议相对地址和本地生成的数据图，别让 javascript: 之类的混进来
    if (v && !/^(https?:)?\/\//i.test(v) && v.slice(0, 5) !== 'data:') {
      return toast('地址要以 http:// 或 https:// 开头');
    }
    state.pendingBg = v;
    paintBg();
    toast((hint || '背景已换成这张') + '，点「保存」生效');
  }

  function saveBg() {
    var v = state.pendingBg === undefined ? bgUrl : state.pendingBg;
    bgUrl = v;
    try { if (bgUrl) LSX.setItem(BG_LS, bgUrl); else LSX.removeItem(BG_LS); } catch (err) { void err; }
    state.pendingBg = undefined;
    paintBg();
    if (!state.token) { toast(bgUrl ? '背景已保存（只在这台设备）' : '背景已清除'); return; }
    if (bgUrl && bgUrl.indexOf('data:') === 0) { toast('背景已存本机，图片没传上服务器'); return; }
    toast('正在保存到服务器…');
    postBg(bgUrl).then(function (ok) {
      toast(ok ? (bgUrl ? '背景已保存到服务器' : '背景已清除') : '服务器没存上，只存在这台设备');
    });
  }

  // 关掉设置弹窗时丢掉没保存的背景预览
  function discardPendingBg() {
    if (state.pendingBg === undefined) return;
    state.pendingBg = undefined;
    paintBg();
  }

  function onBgFile(e) {
    try {
      var f = e.target.files && e.target.files[0];
      try { e.target.value = ''; } catch (err) { void err; }
      if (!f) return;
      if (!/^image\//.test(f.type || '')) return toast('挑一张图片');
      if (f.size > 12 * 1024 * 1024) return toast('图片太大，选 12MB 以内的');
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var data = compressBg(img);
            if (!data) return toast('这张图读不了，换一张试试');
            if (state.token) {
              toast('正在上传背景…');
              api('/uploads', { method: 'POST', body: { name: 'bg-' + Date.now() + '.jpg', data: data } })
                .then(function (d) {
                  var p = (d && (d.path || (d.file ? '/api/uploads/' + d.file : ''))) || '';
                  setBg(p ? assetUrl(p) : data, '背景已换成这张图');
                })
                .catch(function () { setBg(data, '上传失败，已改用本地背景'); });
            } else {
              setBg(data, '背景已换（只存在这台设备的浏览器里）');
            }
          } catch (err2) { toast('背景处理失败：' + (err2 && err2.message)); }
        };
        img.onerror = function () { toast('这张图读不了，换一张试试'); };
        img.src = String(fr.result);
      };
      fr.onerror = function () { toast('读取图片失败'); };
      fr.readAsDataURL(f);
    } catch (err3) { toast('背景处理失败，换一张图片试试'); }
  }


  function applyBgFromInput() {
    var v = els['sj-set-bg-url'] ? String(els['sj-set-bg-url'].value || '').trim() : '';
    if (!v) return setBg('', '已恢复默认背景');
    setBg(v, '背景已替换');
  }

  function savePassword() {
    var o = els['sj-set-old'].value;
    var n1 = els['sj-set-new'].value;
    var n2 = els['sj-set-new2'].value;
    if (!o) return toast('先输当前密码');
    if (!n1) return toast('请输入新密码');
    if (n1 !== n2) return toast('两次新密码不一致');
    var btn = els['sj-set-pass-save'];
    btn.disabled = true;
    btn.textContent = '保存中…';
    api('/settings/password', { method: 'POST', body: { oldPassword: o, newPassword: n1, confirm: n2 } })
      .then(function () {
        els['sj-set-old'].value = '';
        els['sj-set-new'].value = '';
        els['sj-set-new2'].value = '';
        toast('密码已更新，下次用新密码登录');
        return refreshSettings();
      })
      .catch(function (e) { toast(e.message || '保存失败'); })
      .then(function () { btn.disabled = false; btn.textContent = '保存新密码'; });
  }

  function exportAllJSON() {
    if (!state.notes.length) return toast('没有可导出的笔记');
    download('拾光随手记-' + new Date().toISOString().slice(0, 10) + '.json',
      JSON.stringify(state.notes, null, 2), 'application/json;charset=utf-8');
    toast('已导出 ' + state.notes.length + ' 条 JSON');
  }

  /* ================= 工具栏 ================= */
  var ACTIONS = {
    bold: function () { wrapSelection('**', '**', '粗体'); },
    italic: function () { wrapSelection('*', '*', '斜体'); },
    strike: function () { wrapSelection('~~', '~~', '删除线'); },
    code: function () { wrapSelection('`', '`', '代码'); },
    codeblock: function () { openCodePop($('#sj-toolbar [data-act="codeblock"]')); },
    web: function () { openWebPop($('#sj-toolbar [data-act="web"]')); },
    h1: function () { prefixLine('# '); },
    h2: function () { prefixLine('## '); },
    h3: function () { prefixLine('### '); },
    underline: function () { wrapSelection('++', '++', '下划线'); },
    fg: function () { openColorPop($('#sj-toolbar [data-act="fg"]'), 'fg'); },
    bg: function () { openColorPop($('#sj-toolbar [data-act="bg"]'), 'bg'); },
    ul: function () { prefixLine('- '); },
    ol: function () { prefixLine('1. '); },
    todo: function () { prefixLine('- [ ] '); },
    quote: function () { prefixLine('> '); },
    link: function () { openLinkPop($('#sj-toolbar [data-act="link"]')); },
    image: function () { openImagePop($('#sj-toolbar [data-act="image"]')); },
    table: function () { insertTable(); },
    emoji: function () { openEmojiPop($('#sj-toolbar [data-act="emoji"]')); },
    symbol: function () { openSymbolPop($('#sj-toolbar [data-act="symbol"]')); },
    callout: function () { openCalloutPop($('#sj-toolbar [data-act="callout"]')); },
    note: function () { insertNote(); },
    divider: function () { insertDivider(); },
    clear: function () { clearFormat(); }
  };

  // 选图片：登录后传到服务器，再把地址写进笔记
  function pickImage() {
    if (!state.token) return toast('登录后才能把图片存到服务器');
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      if (input.files && input.files[0]) uploadImages(input.files);
      input.value = '';
    });
    input.click();
  }

  /* ================= 开关面板 ================= */
  function openPanel() {
    if (state.needSetup) return openSetup();
    els['sj-note-mask'].classList.add('sj-open');
    els['sj-note-panel'].classList.add('sj-open');
    requestAnimationFrame(function () { els['sj-note-panel'].classList.add('sj-in'); });
    if (state.token) setUserLabel();   // 每次打开按现在的时辰刷新问候语
    if (isMobile()) setView(state.view || 'list');
    if (!state.notes.length) loadNotes().then(function () {
      if (!state.currentId && !state.landing) {
        if (state.notes.length) selectNote(state.notes[0].id, { keepView: true });
        else if (!isMobile()) newNote();
      }
    });
    else if (!currentNote() && !state.landing) {
      if (state.notes.length) selectNote(state.notes[0].id, { keepView: true });
      else if (!isMobile()) newNote();
    }
    if (!isMobile()) {
      setTimeout(function () { (els['sj-note-title'].value ? els['sj-note-input'] : els['sj-note-title']).focus(); }, 120);
    }
  }

  function closePanel() {
    if (CFG.standalone) return;   // 独立版没有“关闭”这一说
    if (state.dirty) save();
    els['sj-note-panel'].classList.remove('sj-in');
    els['sj-note-mask'].classList.remove('sj-open');
    setTimeout(function () { els['sj-note-panel'].classList.remove('sj-open'); }, 180);
  }

  /* ================= 事件绑定 ================= */
  // 手机端侧栏：开合时同步遮罩，点遮罩 / 关闭按钮 / 选笔记都能收起来
  function setSide(on) {
    var side = els['sj-side'], body = els['sj-body'];
    if (!side) return;
    side.classList.toggle('sj-show', !!on);
    if (body) body.classList.toggle('sj-side-open', !!on);
    var btn = els['sj-toggle-side'];
    if (btn) btn.title = on ? '收起笔记列表' : '展开笔记列表';
  }

  function bind() {
    if (els['sj-note-fab']) els['sj-note-fab'].addEventListener('click', openPanel);
    els['sj-note-mask'].addEventListener('click', closePanel);
    $('#sj-close-btn').addEventListener('click', closePanel);
    // 新建入口（侧栏按钮 / 空白引导卡里的按钮，共用一套流程）
    function startNewNote() {
      // 点「新建笔记」先弹窗选放哪个文件夹（没登录 / 还没建过文件夹就直接建，不挡路）
      if (!state.token || !state.folders.length) return newNote('');
      var cur = state.lastNewFid && folderById(state.lastNewFid) ? state.lastNewFid : '';
      sjPickFolder({ title: '这篇笔记放进哪个文件夹', current: cur }).then(function (fid) {
        if (fid === null) return;          // 取消就当没点
        state.lastNewFid = fid;
        newNote(fid);
      });
    }
    $('#sj-new-btn').addEventListener('click', startNewNote);
    // 顶栏只留一个加号：点开再选「新建笔记 / 新建文件夹」
    var newMenu = document.getElementById('sj-newmenu');
    var newMenuBtn = document.getElementById('sj-newmenu-btn');
    var menuOpenedAt = 0;
    var closeNewMenu = function () {
      if (newMenu) newMenu.hidden = true;
      if (newMenuBtn) newMenuBtn.classList.remove('sj-on');
    };
    if (newMenuBtn && newMenu) {
      // 只负责打开：连点两下也还是打开，不会一闪就没了
      newMenuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        newMenu.hidden = false;
        newMenuBtn.classList.add('sj-on');
        menuOpenedAt = Date.now();
      });
      // 捕获阶段先拦一道：刚点开菜单那一下的余震不算数，
      // 免得手指还没离开就把「新建笔记」直接点了
      newMenu.addEventListener('click', function (e) {
        var item = e.target.closest('.sj-newmenu-item');
        if (!item) return;
        if (Date.now() - menuOpenedAt < 320) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        closeNewMenu();
      }, true);
      document.addEventListener('click', function (e) {
        if (newMenu.hidden) return;
        if (e.target.closest && e.target.closest('#sj-newmenu-wrap')) return;
        closeNewMenu();
      });
    }
    // 侧栏收起来以后，顶栏这边留一个「展开列表」，别把人关在外面
    var unfoldBtn = document.getElementById('sj-side-unfold');
    if (unfoldBtn) unfoldBtn.addEventListener('click', function () {
      els['sj-note-panel'].classList.remove('sj-noside');
      try { LSX.setItem(SIDE_LS, '0'); } catch (e) {}
      if (els['sj-toggle-side']) els['sj-toggle-side'].title = '收起笔记列表';
      // 宽度变了：纸要重新铺满、代码块底色层要重新贴一次
      if (typeof growTa === 'function') setTimeout(growTa, 60);
      if (typeof paintHl === 'function') setTimeout(paintHl, 90);
    });
    if ($('#sj-blank-new')) $('#sj-blank-new').addEventListener('click', startNewNote);
    if ($('#sj-wel-folder')) $('#sj-wel-folder').addEventListener('click', function () { createFolder(''); });
    if ($('#sj-wel-recent')) $('#sj-wel-recent').addEventListener('click', function (e) {
      var row = e.target.closest('[data-wel-id]');
      if (!row) return;
      var id = row.getAttribute('data-wel-id');
      if (id) selectNote(id);
    });

    els['sj-search'].addEventListener('input', function (e) {
      state.query = e.target.value;
      renderList();
    });

    els['sj-list'].addEventListener('click', function (e) {
      var item = e.target.closest('.sj-item');
      if (!item) return;
      if (dragState.justDragged) { dragState.justDragged = false; return; }
      hideListTip();
      if (state.dirty) save();
      selectNote(item.getAttribute('data-id'));
    });

    /* ---- 文件夹：新建 / 折叠 / 菜单 / 重命名 ---- */
    $('#sj-folder-new').addEventListener('click', function () { createFolder(); });   // 别把点击事件当 parentId

    els['sj-list'].addEventListener('click', function (e) {
      var more = e.target.closest && e.target.closest('.sj-folder-more');
      if (more) {
        e.stopPropagation();
        showFolderMenu(more.getAttribute('data-fid'), more);
        return;
      }
      var head = e.target.closest && e.target.closest('.sj-folder-head');
      if (head) {
        if (dragState.justDragged) { dragState.justDragged = false; return; }
        toggleFold(head.getAttribute('data-fid'));
      }
    });

    els['sj-list'].addEventListener('dblclick', function (e) {
      var nm = e.target.closest && e.target.closest('.sj-folder-name');
      var head = e.target.closest && e.target.closest('.sj-folder-head');
      if (nm && head) renameFolder(head.getAttribute('data-fid'));
    });

    /* ---- 侧栏拖动调整顺序 ---- */
    els['sj-list'].addEventListener('dragstart', function (e) {
      // 拖文件夹 = 调整文件夹之间的顺序（不再往下走笔记的拖动逻辑）
      var fh = e.target.closest && e.target.closest('.sj-folder-head');
      if (fh && !(e.target.closest && e.target.closest('.sj-item'))) {
        dragState.fid = fh.getAttribute('data-fid');
        dragState.id = null;
        var wrap = fh.closest('.sj-folder');
        if (wrap) wrap.classList.add('sj-dragging');
        try {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', 'folder:' + dragState.fid);
        } catch (err) {}
        return;
      }
      var item = e.target.closest('.sj-item');
      if (!item) return;
      dragState.id = item.getAttribute('data-id');
      dragState.noteTarget = null;
      dragState.justDragged = false;
      hideListTip();
      item.classList.add('sj-dragging');
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragState.id || '');
      } catch (err) {}
    });

    /** 光标正压在被拖元素自己身上时，按纵向位置找同级的兄弟，免得小距离拖动没反应 */
    function siblingFolderAtY(parent, y, skip) {
      if (!parent) return null;
      var kids = [].slice.call(parent.children).filter(function (c) {
        return c.classList && c.classList.contains('sj-folder') && c !== skip;
      });
      for (var i = 0; i < kids.length; i++) {
        var r = kids[i].getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) return kids[i];
      }
      return null;
    }

    function clearDropHint() {
      els['sj-list'].querySelectorAll('.sj-drop-into').forEach(function (el) { el.classList.remove('sj-drop-into'); });
    }

    els['sj-list'].addEventListener('dragover', function (e) {
      if (dragState.fid) {
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (err) {}
        var dragF = els['sj-list'].querySelector('.sj-folder.sj-dragging');
        var overF = e.target.closest ? e.target.closest('.sj-folder') : null;
        clearDropHint();
        dragState.folderTarget = null;
        if (!dragF) return;
        if (overF === dragF) overF = siblingFolderAtY(dragF.parentNode, e.clientY, dragF);
        if (!overF) {
          // 拖到「未分类」区 = 松手后提到顶层
          var loose0 = e.target.closest('.sj-loose');
          if (loose0 && dragF.parentNode !== els['sj-list']) {
            dragState.folderTarget = '';
            loose0.classList.add('sj-drop-into');
          }
          return;
        }
        if (overF === dragF || dragF.contains(overF)) return; // 不能拖到自己的子孙里
        if (overF.parentNode === dragF.parentNode) {
          // 同一层级：按落点在目标上半/下半区换位置（任意层级的兄弟都适用）
          var rf = overF.getBoundingClientRect();
          var afterF = (e.clientY - rf.top) > rf.height / 2;
          dragF.parentNode.insertBefore(dragF, afterF ? overF.nextSibling : overF);
          return;
        }
        // 跨层级：落在对方标题栏（或展开的正文）上 = 松手后挂到它下面
        var headEl = overF.querySelector('.sj-folder-head');
        if (headEl) {
          dragState.folderTarget = overF.getAttribute('data-fid') || '';
          headEl.classList.add('sj-drop-into');
        }
        return;
      }
      if (!dragState.id) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) {}
      var dragging = els['sj-list'].querySelector('.sj-dragging');
      if (!dragging) return;

      // 悬在文件夹头上 = 要移进这个文件夹（只高亮，不重排 DOM）
      var head = e.target.closest ? e.target.closest('.sj-folder-head') : null;
      clearDropHint();
      if (head) { head.classList.add('sj-drop-into'); return; }
      var loose = e.target.closest ? e.target.closest('.sj-loose') : null;
      if (loose) loose.classList.add('sj-drop-into');

      var over = e.target.closest ? e.target.closest('.sj-item') : null;
      if (!over || over === dragging) return;
      if (over.parentNode !== dragging.parentNode) {
        // 悬在别的文件夹的条目上 = 松手后移进那个文件夹
        var destF = over.parentNode.closest ? over.parentNode.closest('.sj-folder') : null;
        var destLoose = over.parentNode.closest ? over.parentNode.closest('.sj-loose') : null;
        var destFid = destF ? (destF.getAttribute('data-fid') || '') : '';
        var destHead = destF ? destF.querySelector('.sj-folder-head') : destLoose;
        if (destHead) destHead.classList.add('sj-drop-into');
        dragState.noteTarget = destFid;
        return;
      }
      var r = over.getBoundingClientRect();
      var after = (e.clientY - r.top) > r.height / 2;
      over.parentNode.insertBefore(dragging, after ? over.nextSibling : over);
    });

    els['sj-list'].addEventListener('drop', function (e) {
      if (!dragState.id) return;
      e.preventDefault();
      var head = e.target.closest ? e.target.closest('.sj-folder-head') : null;
      var loose = e.target.closest ? e.target.closest('.sj-loose') : null;
      var id = dragState.id;
      if (!head && !loose) return;
      dragState.id = null;
      dragState.justDragged = true;
      setTimeout(function () { dragState.justDragged = false; }, 220);
      clearDropHint();
      moveNoteToFolder(id, head ? head.getAttribute('data-fid') : '');
    });

    els['sj-list'].addEventListener('dragend', function () {
      if (dragState.fid) {
        var fid0 = dragState.fid;
        var target0 = dragState.folderTarget;
        dragState.folderTarget = null;
        var draggingF = els['sj-list'].querySelector('.sj-folder.sj-dragging');
        if (draggingF) draggingF.classList.remove('sj-dragging');
        els['sj-list'].querySelectorAll('.sj-drop-before,.sj-drop-after').forEach(function (el) {
          el.classList.remove('sj-drop-before', 'sj-drop-after');
        });
        dragState.fid = null;
        if (target0 != null) { moveFolderTo(fid0, target0); }   // 跨层级：换父级
        else { finishFolderSort(); }                             // 同一层级：只改顺序
        dragState.justDragged = true;
        setTimeout(function () { dragState.justDragged = false; }, 220);
        return;
      }
      var dragging = els['sj-list'].querySelector('.sj-dragging');
      if (dragging) dragging.classList.remove('sj-dragging');
      els['sj-list'].querySelectorAll('.sj-drop-into').forEach(function (el) { el.classList.remove('sj-drop-into'); });
      if (!dragState.id) return;
      var idN = dragState.id, tgtN = dragState.noteTarget;
      dragState.id = null;
      dragState.noteTarget = null;
      dragState.justDragged = true;
      setTimeout(function () { dragState.justDragged = false; }, 220);
      var noteN = state.notes.filter(function (x) { return x.id === idN; })[0];
      if (tgtN != null && noteN && (noteN.folderId || '') !== tgtN) {
        moveNoteToFolder(idN, tgtN);          // 跨文件夹：换归属
      } else {
        finishNoteSort();                      // 同一块里：只存顺序
      }
    });

    /* ---- 触屏：长按 0.4 秒进入拖动，手指移动排序，松手落库 ---- */
    var ts = { timer: null, el: null, kind: '', x: 0, y: 0, active: false, dropFid: null };

    function tsDropClear() {
      ts.dropFid = null;
      els['sj-list'].querySelectorAll('.sj-drop-into').forEach(function (n) { n.classList.remove('sj-drop-into'); });
    }

    function tsReset() {
      if (ts.timer) { clearTimeout(ts.timer); ts.timer = null; }
      if (ts.el) ts.el.classList.remove('sj-dragging');
      ts.active = false;
      ts.el = null;
      ts.kind = '';
      tsDropClear();
    }

    function tsMove(x, y) {
      var el = ts.el;
      if (!el) return;
      var under = document.elementFromPoint(x, y);
      if (!under || !under.closest) return;
      if (ts.kind === 'folder') {
        tsDropClear();
        var overF = under.closest('.sj-folder');
        if (overF === el) overF = siblingFolderAtY(el.parentNode, y, el);
        if (!overF) {
          var loose1 = under.closest('.sj-loose');
          if (loose1 && el.parentNode !== els['sj-list']) {
            ts.dropFid = '';
            loose1.classList.add('sj-drop-into');
          }
          return;
        }
        if (overF === el || el.contains(overF)) return;
        if (overF.parentNode === el.parentNode) {
          // 同级（任意层级）：按手指上下半区换位置
          var rf = overF.getBoundingClientRect();
          overF.parentNode.insertBefore(el, (y - rf.top) > rf.height / 2 ? overF.nextSibling : overF);
          return;
        }
        // 跨层级：手指压在标题栏或展开的正文上 = 挂到它下面
        var hd = overF.querySelector('.sj-folder-head');
        if (hd) {
          ts.dropFid = overF.getAttribute('data-fid') || '';
          hd.classList.add('sj-drop-into');
        } else if (under.closest('.sj-loose')) {
          ts.dropFid = '';
        }
      } else {
        // 落点先看在哪块容器里：文件夹正文 / 文件夹头（折叠时）/ 未分类区
        var box = under.closest('.sj-folder-body');
        var fid = null;
        if (box) {
          var fw = box.closest('.sj-folder');
          fid = fw ? (fw.getAttribute('data-fid') || '') : '';
        } else {
          var fh = under.closest('.sj-folder-head');
          var lf = under.closest('.sj-loose');
          if (fh) {
            fid = fh.getAttribute('data-fid') || '';
          } else if (lf) {
            box = lf.querySelector('.sj-loose-body') || lf;
            fid = '';
          }
        }
        if (fid === null) return;    // 落在空白处，不处理

        tsDropClear();
        ts.dropFid = fid;
        if (box) {
          // 有容器：直接挪进去，按手指在目标条目上下半区决定插前还是插后
          var overI = under.closest('.sj-item');
          if (overI && overI !== el) {
            var ri = overI.getBoundingClientRect();
            box.insertBefore(el, (y - ri.top) > ri.height / 2 ? overI.nextSibling : overI);
          } else if (el.parentNode !== box) {
            box.appendChild(el);
          }
        } else {
          // 折叠的文件夹只露出标题栏：高亮提示，松手再整篇移进去
          var fw2 = under.closest('.sj-folder');
          var h2 = fw2 ? fw2.querySelector('.sj-folder-head') : null;
          if (h2) h2.classList.add('sj-drop-into');
        }
      }
    }

    els['sj-list'].addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      var t = e.touches[0];
      var tgt = e.target;
      if (!tgt || !tgt.closest) return;
      if (tgt.closest('button')) return;
      var head = tgt.closest('.sj-folder-head');
      var item = tgt.closest('.sj-item');
      var el, kind;
      if (head) { el = head.closest('.sj-folder'); kind = 'folder'; }
      else if (item) { el = item; kind = 'note'; }
      else if (tgt.closest('.sj-folder')) { el = tgt.closest('.sj-folder'); kind = 'folder'; }
      else return;
      tsReset();
      ts.x = t.clientX;
      ts.y = t.clientY;
      ts.timer = setTimeout(function () {
        ts.timer = null;
        ts.el = el;
        ts.kind = kind;
        ts.active = true;
        el.classList.add('sj-dragging');
        if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} }
      }, 400);
    }, { passive: true });

    els['sj-list'].addEventListener('touchmove', function (e) {
      if (!ts.active) {
        if (!ts.timer) return;
        var t0 = e.touches[0];
        if (Math.abs(t0.clientX - ts.x) > 8 || Math.abs(t0.clientY - ts.y) > 8) {
          tsReset();          // 手指在滚动列表，不当成长按
        }
        return;
      }
      e.preventDefault();      // 拖动时别让列表跟着滚
      tsMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: false });

    els['sj-list'].addEventListener('touchend', function () {
      if (ts.timer) { clearTimeout(ts.timer); ts.timer = null; }
      if (!ts.active) return;
      var kind = ts.kind;
      var el = ts.el;
      var dropFid = ts.dropFid;
      if (el) el.classList.remove('sj-dragging');
      ts.active = false;
      ts.el = null;
      ts.kind = '';
      tsDropClear();
      dragState.justDragged = true;
      setTimeout(function () { dragState.justDragged = false; }, 320);
      if (kind === 'folder') {
        if (dropFid != null) moveFolderTo(el.getAttribute('data-fid'), dropFid);
        else finishFolderSort();
        return;
      }
      var id = el ? el.getAttribute('data-id') : '';
      var n = id ? state.notes.filter(function (x) { return x.id === id; })[0] : null;
      var target = dropFid;
      if (target == null && el) {
        var w = el.closest('.sj-folder');
        target = w ? (w.getAttribute('data-fid') || '') : '';
      }
      if (n && target != null && target !== (n.folderId || '')) {
        moveNoteToFolder(id, target);          // 换文件夹 / 移出到未分类
      } else {
        finishNoteSort();                      // 只是同一块里换位置
      }
    });

    els['sj-list'].addEventListener('touchcancel', tsReset);
    els['sj-list'].addEventListener('contextmenu', function (e) {
      if (ts.active) { e.preventDefault(); return; }        // 长按拖动中，别弹菜单
      var head = e.target.closest && e.target.closest('.sj-folder-head');
      if (!head) return;
      e.preventDefault();
      showFolderMenu(head.getAttribute('data-fid'), head, { x: e.clientX, y: e.clientY });
    });

    // 侧栏：鼠标指向被省略的标题时，浮层显示完整标题（触屏设备不弹，免得点完留个白框）
    var hoverable = !(window.matchMedia && matchMedia('(hover: none)').matches);
    els['sj-list'].addEventListener('mouseover', function (e) {
      if (!hoverable || isMobile()) return hideListTip();
      var item = e.target.closest('.sj-item');
      if (!item) return hideListTip();
      var tEl = item.querySelector('.sj-item-title');
      if (!tEl) return hideListTip();
      // 标题没被截断就不用浮层，不然没事就冒一个白框
      if (tEl.scrollWidth <= tEl.clientWidth + 1) return hideListTip();
      showListTip(item, tEl.textContent);
    });
    els['sj-list'].addEventListener('mouseleave', hideListTip);
    els['sj-list'].addEventListener('scroll', hideListTip);

    els['sj-note-title'].addEventListener('input', scheduleSave);
    els['sj-note-input'].addEventListener('input', function (e) {
      els['sj-count'].textContent = e.target.value.length + ' 字';
      growTa();
      paintHl();
      scheduleSave();
    });
    // 点到哪段代码块里，那一整块就加底色亮起来（提示「这是块内容」）
    els['sj-note-input'].addEventListener('click', function () { paintHl(); markHlCaret(); });
    els['sj-note-input'].addEventListener('keyup', markHlCaret);
    els['sj-note-input'].addEventListener('select', markHlCaret);
    // 窗口拉宽、侧栏收起展开后，文字框宽度会变，底色层要跟着重新对齐
    window.addEventListener('resize', function () {
      if (state.mode === 'edit') paintHl();
    });
    // 文字框内部一旦被浏览器滚出偏移（量高度、聚焦光标都可能），顶端那几行就再也滚不回来了。
    // 这里兜一道：只要它想内部滚，立刻压回 0，滚动一律交给外层那张纸。
    els['sj-note-input'].addEventListener('scroll', function () {
      if (this.scrollTop !== 0) this.scrollTop = 0;
    });
    els['sj-note-input'].addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var ta = e.target, s = ta.selectionStart;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(ta.selectionEnd);
        ta.selectionStart = ta.selectionEnd = s + 2;
        scheduleSave();
      }
    });

    $('#sj-save-btn').addEventListener('click', function () { save({ manual: true }); });
    $('#sj-del-btn').addEventListener('click', removeCurrent);
    var folderPill = $('#sj-note-folder');
    if (folderPill) folderPill.addEventListener('click', function (e) {
      e.stopPropagation();
      var n = currentNote();
      if (!n) return;
      if (!state.folders.length) return toast('还没有文件夹，先点「新建文件夹」');
      sjPickFolder({ anchor: folderPill, title: '移到哪个文件夹', current: n.folderId || '' }).then(function (fid) {
        if (fid === null) return;
        moveNoteToFolder(n.id, fid);
      });
    });
    if ($('#sj-share-btn')) $('#sj-share-btn').addEventListener('click', openShare);
    if ($('#sj-share-copy')) $('#sj-share-copy').addEventListener('click', copyShare);
    if ($('#sj-share-stop')) $('#sj-share-stop').addEventListener('click', stopShare);
    $('#sj-del-confirm').addEventListener('click', doRemove);
    $('#sj-export-btn').addEventListener('click', function () {
      // 只导出「当前选中的这一篇」，不再悄悄把全部笔记打包成一个 md
      exportNote();
    });

    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.md,.markdown,.txt,.json';
    fileInput.multiple = true;                 // 一次可以选多个文档，全部导入
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);
    // 恢复备份专用的选择器：只收 .json，和上面那个「导入 Markdown」互不影响
    var jsonInput = document.createElement('input');
    jsonInput.type = 'file';
    jsonInput.accept = '.json,application/json';
    jsonInput.multiple = true;                 // 一次可以选多个备份文件
    jsonInput.style.display = 'none';
    document.body.appendChild(jsonInput);
    jsonInput.addEventListener('change', function (e) {
      var picked = Array.prototype.slice.call(e.target.files || []).filter(function (f) {
        return /\.json$/i.test(f.name);
      });
      if (!picked.length) toast('只支持 .json 备份文件');
      else importFiles(picked);
      e.target.value = '';
    });

    // 背景图上传：单独一个选择器，跟上面两个互不干扰
    var bgInput = document.createElement('input');
    bgInput.type = 'file';
    bgInput.accept = 'image/*';
    bgInput.style.display = 'none';
    document.body.appendChild(bgInput);
    bgInput.addEventListener('change', onBgFile);

    $('#sj-import-btn').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files && e.target.files.length) importFiles(e.target.files);
      e.target.value = '';
    });

    els['sj-login-btn'].addEventListener('click', function (e) {
      if (!state.user) {
        if (state.needSetup) openSetup();
        else openLogin();
        return;
      }
      e.stopPropagation();
      toggleUserPop();
    });

    var upop = userPopEl();
    if (upop) {
      upop.addEventListener('click', function (e) {
        if (e.target.closest('#sj-user-logout')) { doLogout(); return; }
        var it = e.target.closest('button[data-set-tab]');
        if (it) {
          closeUserPop();
          openSettings(it.getAttribute('data-set-tab'));
        }
      });
    }
    document.addEventListener('click', function (e) {
      var p = userPopEl();
      if (p && p.classList.contains('sj-open') && !e.target.closest('#sj-user-pop')) closeUserPop();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeUserPop();
    });
    document.addEventListener('scroll', closeUserPop, true);
    window.addEventListener('resize', closeUserPop);
    $('#sj-login-submit').addEventListener('click', submitLogin);
    $('#sj-login-pass').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitLogin(); });

    els['sj-set-pass-save'].addEventListener('click', savePassword);
    $('#sj-set-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (b) setSetTab(b.getAttribute('data-tab'));
    });
    els['sj-set-name-save'].addEventListener('click', saveDisplayName);
    els['sj-set-name'].addEventListener('keydown', function (e) { if (e.key === 'Enter') saveDisplayName(); });
    els['sj-set-name'].addEventListener('input', function () {
      // 文字头像跟着称呼首字走，打字时实时更新
      var src = state.pendingAvatar !== undefined ? state.pendingAvatar : state.avatar;
      if (!assetUrl(src)) paintAvatarPreview();
    });
    if ($('#sj-set-name-clear')) $('#sj-set-name-clear').addEventListener('click', function () {
      els['sj-set-name'].value = '';
      els['sj-set-name'].focus();
    });
    if (els['sj-set-ava-pick']) els['sj-set-ava-pick'].addEventListener('click', pickAvatar);
    if (els['sj-set-ava-clear']) els['sj-set-ava-clear'].addEventListener('click', clearAvatar);
    if (els['sj-set-ava-file']) els['sj-set-ava-file'].addEventListener('change', onAvatarFile);
    if (els['sj-theme-seg']) els['sj-theme-seg'].addEventListener('click', function (e) {
      var b = e.target.closest('button[data-theme]');
      if (b) applyTheme(b.getAttribute('data-theme'));
    });
    if (els['sj-set-bg-apply']) els['sj-set-bg-apply'].addEventListener('click', applyBgFromInput);
    if (els['sj-set-bg-url']) els['sj-set-bg-url'].addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyBgFromInput(); }
    });
    if (els['sj-set-bg-upload']) els['sj-set-bg-upload'].addEventListener('click', function () { bgInput.click(); });
    if (els['sj-set-bg-clear']) els['sj-set-bg-clear'].addEventListener('click', function () { setBg('', '已恢复默认背景'); });
    if (els['sj-set-bg-save']) els['sj-set-bg-save'].addEventListener('click', saveBg);
    // 弹窗一关，没点保存的背景预览就作废
    if (els['sj-set-modal'] && window.MutationObserver) {
      new MutationObserver(function () {
        if (!els['sj-set-modal'].classList.contains('sj-open')) discardPendingBg();
      }).observe(els['sj-set-modal'], { attributes: true, attributeFilter: ['class'] });
    }
    paintBg();          // 上次用过的背景，打开就还在
    els['sj-set-export'].addEventListener('click', exportAllJSON);
    if (els['sj-set-import']) els['sj-set-import'].addEventListener('click', function () {
      // 从「概览」直接恢复备份：先收起设置，选完文件就能在列表里看到导入的笔记
      els['sj-set-modal'].classList.remove('sj-open');
      jsonInput.click();
    });
    els['sj-setup-submit'].addEventListener('click', submitSetup);
    ['sj-setup-pass', 'sj-setup-pass2'].forEach(function (id) {
      els[id].addEventListener('keydown', function (e) { if (e.key === 'Enter') submitSetup(); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('#sj-note-root [data-close]'), function (b) {
      b.addEventListener('click', function () { b.closest('.sj-modal').classList.remove('sj-open'); });
    });

    $('#sj-toolbar').addEventListener('click', function (e) {
      var t = e.target.closest('.sj-tool');
      if (t) return ACTIONS[t.getAttribute('data-act')] && ACTIONS[t.getAttribute('data-act')]();
    });

    // 编辑 / 预览 合并成一个按钮（预览态「编辑」，编辑态「完成并保存」）
    document.addEventListener('click', function (e) {
      if (!e.target.closest || !e.target.closest('#sj-mode-btn')) return;
      if (state.mode === 'edit') exitEdit();
      else enterEdit();
    });

    // 表情 / 提示框 弹层
    var hdBtn = $('#sj-hd-btn');
    if (hdBtn) hdBtn.addEventListener('click', function (e) { e.stopPropagation(); openHeadingPop(hdBtn); });

    wireTouchScroll();
    wireEmojiDrag();
    els['sj-pop'].addEventListener('click', function (e) {
      var em = e.target.closest('[data-emoji]');
      if (em) {
        closePop();
        insertAtCursor(em.getAttribute('data-emoji'));
        return;
      }
      var hd = e.target.closest('[data-h]');
      if (hd) {
        closePop();
        var lv = hd.getAttribute('data-h');
        if (lv === '0') stripHeading();
        else prefixLine(new Array(Number(lv) + 1).join('#') + ' ');
        return;
      }
      var toggle = e.target.closest('[data-ecat-toggle]');
      if (toggle) {
        var pop = els['sj-pop'];
        var list = pop.querySelector('[data-ecat-list]');
        var grid = pop.querySelector('[data-egrid]');
        if (list && grid) {
          var open = list.hidden;
          list.hidden = !open;
          grid.hidden = open;
          if (open) {
            // 列表在弹层里顶替网格，高度按屏幕剩余空间夹一下
            var head = pop.querySelector('.sj-ecat-head');
            var headH = head ? head.getBoundingClientRect().height : 40;
            var opt = list.children[0];
            var optH = (opt ? opt.getBoundingClientRect().height : 30) + 2;
            var n = Math.max(4, Math.min(EMOJI_CATS.length, Math.floor((window.innerHeight - headH - 96) / optH)));
            list.style.maxHeight = (n * optH - 2) + 'px';
            list.scrollTop = 0;
          }
          if (pop._anchor) placePop(pop._anchor);
        }
        return;
      }
      var cat = e.target.closest('[data-ecat]');
      if (cat) {
        var idx = Number(cat.getAttribute('data-ecat')) || 0;
        var vals = EMOJI_CATS[idx];
        if (!vals) return;
        var nameEl = els['sj-pop'].querySelector('[data-ecat-name]');
        var cntEl = els['sj-pop'].querySelector('[data-ecat-count]');
        if (nameEl) nameEl.textContent = vals[0];
        if (cntEl) cntEl.textContent = vals[1].length + ' 个';
        Array.prototype.forEach.call(els['sj-pop'].querySelectorAll('.sj-ecat-opt'), function (b) {
          b.classList.toggle('sj-on', b === cat);
        });
        var lst = els['sj-pop'].querySelector('[data-ecat-list]');
        if (lst) lst.hidden = true;
        var grid = els['sj-pop'].querySelector('[data-egrid]');
        if (grid) {
          grid.hidden = false;
          grid.innerHTML = emojiCells(vals[1]);
          grid.scrollTop = 0;
          fitEmojiGrid();
          if (els['sj-pop']._anchor) placePop(els['sj-pop']._anchor);
        }
        return;
      }
      var sy = e.target.closest('[data-symbol]');
      if (sy) {
        closePop();
        insertAtCursor(sy.getAttribute('data-symbol'));
        return;
      }
      var cl = e.target.closest('[data-callout]');
      if (cl) {
        closePop();
        insertCallout(cl.getAttribute('data-callout'));
        return;
      }
      if (e.target.closest('[data-web-ok]')) { doInsertWeb(); return; }
      if (e.target.closest('[data-code-ok]')) { doInsertCode(); return; }
      if (e.target.closest('[data-link-ok]')) { doInsertLink(); return; }
      if (e.target.closest('[data-img-upload]')) { closePop(); pickImage(); return; }
      if (e.target.closest('[data-img-url-ok]')) { doInsertImageUrl(); return; }
    });
    document.addEventListener('click', function (e) {
      // 点纸下半截的空白也能接着写：把光标放到文末
      var paperEl = e.target && e.target.closest ? e.target.closest('.sj-paper') : null;
      if (paperEl) {
        var inp = els['sj-note-input'];
        if (inp && !inp.hidden && e.target !== inp && !inp.contains(e.target)) {
          inp.focus();
          var end = inp.value.length;
          try { inp.setSelectionRange(end, end); } catch (err) {}
          growTa();
        }
      }
      if (!els['sj-pop'] || !els['sj-pop'].classList.contains('sj-open')) return;
      if (els['sj-pop'].contains(e.target)) return;
      if (e.target.closest && e.target.closest('#sj-toolbar')) return;
      closePop();
    });

    // 直接往编辑框里粘贴/拖入图片
    els['sj-note-input'].addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.files) || [];
      var imgs = Array.prototype.filter.call(items, function (f) { return /^image\//.test(f.type); });
      if (!imgs.length) return;
      e.preventDefault();
      uploadImages(imgs);
    });
    els['sj-note-input'].addEventListener('dragover', function (e) { e.preventDefault(); });
    els['sj-note-input'].addEventListener('drop', function (e) {
      var files = (e.dataTransfer && e.dataTransfer.files) || [];
      if (!files.length) return;
      var imgs = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type); });
      var docs = Array.prototype.filter.call(files, function (f) { return /\.(md|markdown|txt|json)$/i.test(f.name); });
      if (!imgs.length && !docs.length) return;
      e.preventDefault();
      if (imgs.length) uploadImages(imgs);
      if (docs.length) importFiles(docs);
    });

    $('#sj-back-btn').addEventListener('click', function () {
      if (isMobile()) {                 // 手机：详情页 → 笔记列表
        if (state.dirty) save();
        setView('list');
        return;
      }
      goWelcome();                      // 桌面：关掉这篇，回欢迎页（没保存的先存上）
    });

    window.addEventListener('resize', function () { setView(state.view); growTa(); });
    window.addEventListener('orientationchange', function () { setView(state.view); });

    els['sj-toggle-side'].addEventListener('click', function () {
      if (window.innerWidth <= 760) {
        setSide(!els['sj-side'].classList.contains('sj-show'));
        return;
      }
      var hidden = els['sj-note-panel'].classList.toggle('sj-noside');
      this.title = hidden ? '展开笔记列表' : '收起笔记列表';
      try { LSX.setItem(SIDE_LS, hidden ? '1' : '0'); } catch (e) {}
      if (typeof growTa === 'function') setTimeout(growTa, 60);
      if (typeof paintHl === 'function') setTimeout(paintHl, 90);
    });

    if (els['sj-side-close']) els['sj-side-close'].addEventListener('click', function () { setSide(false); });
    if (els['sj-side-scrim']) els['sj-side-scrim'].addEventListener('click', function () { setSide(false); });

    els['sj-note-preview'].addEventListener('click', function (e) {
      var btn = e.target.closest('[data-copy]');
      if (!btn) return;
      var pre = btn.closest('pre');
      var codeEl = pre.querySelector('code') || pre;
      copyText(codeText(codeEl).replace(/\s+$/, ''), '已复制代码块');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target && e.target.id === 'sj-web-code') {
        e.preventDefault(); doInsertWeb(); return;
      }
      if (e.key === 'Escape' && els['sj-pop'] && els['sj-pop'].classList.contains('sj-open')) {
        closePop();
        e.stopPropagation();
        return;
      }
      if (e.key === 'Escape' && els['sj-side'] && els['sj-side'].classList.contains('sj-show')) {
        setSide(false);
        e.stopPropagation();
        return;
      }
      var open = els['sj-note-panel'].classList.contains('sj-open');
      if (!open) {
        if (e.key === '/' && !/input|textarea/i.test((document.activeElement || {}).tagName || '')) {
          // 留给站点自己的搜索快捷键，不抢
        }
        return;
      }
      if (e.key === 'Escape') {
        if ($('.sj-modal.sj-open')) { $('.sj-modal.sj-open').classList.remove('sj-open'); return; }
        if (CFG.standalone) {
          // 整页版：焦点不在输入框时，Esc 关掉当前这篇回欢迎页（面板本身不关）
          var ae = document.activeElement;
          var typing = ae && (/^(INPUT|TEXTAREA)$/.test(ae.tagName) || ae.isContentEditable);
          if (!typing && currentNote()) goWelcome();
          return;
        }
        closePanel();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save({ manual: true });
      }
    });

    window.addEventListener('beforeunload', function () {
      if (state.dirty) save();
    });
  }

  /* ================= 启动 ================= */
  function init() {
    try {
      // 折叠状态只在当前这一屏有效：刷新页面 / 重新登录进来一律全部收起
      state.foldInit = false;
      try {
        // 先从缓存里拿到的那批文件夹也一起收起，免得首屏先铺开再收起来闪一下
        if (state.token && state.folders.length) {
          writeFold(state.folders.map(function (f) { return f.id; }));
        } else {
          LSX.removeItem(LS.fold);
        }
      } catch (e) {}
      state.mode = 'edit';   // 具体看哪条由 paintEditor 决定：有内容即预览，空白即编辑
      injectStyle();
      buildDOM();
      cacheEls();
      bind();
      paintThemeSeg();
      watchSystemTheme();
      // 记住上次是收起还是展开列表
      try {
        if (LSX.getItem(SIDE_LS) === '1') {
          els['sj-note-panel'].classList.add('sj-noside');
          els['sj-toggle-side'].title = '展开笔记列表';
        }
      } catch (e) {}
      // 只要 token 还在就算已登录：以前这里还要求 state.user 也在，
      // 结果换端/清过一半缓存时名字和设置都拉不回来，欢迎页的称呼就空了
      if (state.token) {
        setAuthedUI(true);
        setUserLabel();
        loadProfile();
      } else {
        els['sj-user-label'].textContent = '本地保存 · 未登录';
      }
      // 登录后先落在欢迎页：手机也进详情区（左上角返回就是笔记列表），
      // 不然手机一进来只有列表，那个欢迎界面永远看不到
      setView('detail');
      updateStatus('就绪');
      // 给外层入口页（手机 app 的 /m）一个「已经装好了」的信号
      try { window.SJ_READY = true; } catch (e) {}
      // 问一下服务端初始化了没：第一次部署会直接弹引导
      fetchSetupStatus().then(function (st) {
        if (st && !st.initialized) {
          state.token = '';
          state.user = '';
          LSX.removeItem(LS.token);
          LSX.removeItem(LS.user);
          els['sj-login-btn'].classList.remove('sj-authed');
          els['sj-user-label'].textContent = '还没初始化';
          updateStatus('待初始化', true);
          setTimeout(openSetup, 500);
        }
      });
      // 进页面默认不打开任何笔记：只把列表拉回来，等用户自己点一篇
      state.landing = true;
      // 静默预热：拉一次列表，保证打开面板即有内容（没登录就走本地）
      loadNotes();
      // 独立版：页面一打开就把面板铺出来，不用点图标
      if (CFG.standalone) setTimeout(openPanel, 60);
    } catch (e) {
      console.error('[随手记] 初始化失败', e);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();