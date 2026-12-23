/* ============================================================
 * index.js —— 加载器（只有这个文件会被 Sun-Panel 自动加载）
 * 放在 conf/custom/index.js，其它 01~05 和它在同一个目录
 * 不想要哪个效果，把 files 里对应的文件名删掉或注释掉即可
 * 注意：这是纯 JavaScript，不要写 <script> 标签
 * ============================================================ */
(function () {
  'use strict';

  var files = [
    '01-gradient.js',   // 渐变背景动画
    '02-card-deco.js',  // 卡片装饰线条 + 磨砂玻璃
    '03-hover.js',      // 卡片悬停放大 / 摆动
    '04-logo.js',       // 自定义 Logo
    '05-notepad.js'     // 拾光随手记注入
  ];

  // 从自身的 src 推出同目录路径，这样挂到哪个路径下都能找到兄弟文件
  function baseDir() {
    var s = document.currentScript;
    if (s && s.src) return s.src.replace(/[^/]*$/, '');
    var all = document.getElementsByTagName('script');
    for (var i = all.length - 1; i >= 0; i--) {
      if (all[i].src && /index\.js(\?|$)/.test(all[i].src)) {
        return all[i].src.replace(/[^/]*$/, '');
      }
    }
    return '/custom/';
  }

  var base = baseDir();

  files.forEach(function (name) {
    if (document.querySelector('script[data-spb="' + name + '"]')) return;
    var s = document.createElement('script');
    s.src = base + name;
    s.async = false;
    s.setAttribute('data-spb', name);
    s.onerror = function () { console.warn('[sun-panel-custom] 加载失败：' + s.src); };
    (document.head || document.documentElement).appendChild(s);
  });
})();
