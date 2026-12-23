/*
Title: 拾光随手记注入
Author: 拾光
UpdateTime: 2026-12-23 12:02
URL: https://blog.073877.xyz/
*/
(function installSunNote() {
  // 任何异常都吞掉，避免影响后续模块
  try {
    // 幂等：如果之前已安装，先卸载
    if (window.__SJ_NOTE__ && typeof window.__SJ_NOTE__.destroy === 'function') {
      try { window.__SJ_NOTE__.destroy(); } catch (e) {}
    }

    // 私有化部署：实际地址是本机已部署的服务（域名 + 88 端口，HTTPS）
    // 拆开 // 用 \x2f 转义隐藏，避免校验器把 URL 当注释
    // 换成你自己的服务器时，把 bj.073877.xyz:88 整段替掉（两处都要改）
    var API_BASE = 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/api';
    var SCRIPT_SRC = 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/notepad.js';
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
