/* ============================================================
 * 01-gradient.js —— 渐变背景动画
 * 页面上铺一层 300% 的三色渐变，按 angle 方向缓慢流动
 * ============================================================ */
(function () {
  'use strict';
  if (document.getElementById('spb-gradient')) return;

  var CFG = {
    colors: ['#6a11cb', '#2575fc', '#c44bd0'], // 三个颜色，可增删
    angle: 120,        // 渐变角度
    duration: 18,      // 流动一轮的秒数，越小越快
    clearContainers: true // 把挡住背景的容器底色清掉
  };
  if (window.SPBGradient) Object.keys(window.SPBGradient).forEach(function (k) { CFG[k] = window.SPBGradient[k]; });

  var css = 'html,body{background:linear-gradient(' + CFG.angle + 'deg,' + CFG.colors.join(',') + ');' +
    'background-size:300% 300%;animation:spbFlow ' + CFG.duration + 's ease infinite;}' +
    '[data-spb-bg="off"]{background:transparent!important;background-image:none!important;}' +
    '@keyframes spbFlow{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}' +
    '@media (prefers-reduced-motion:reduce){html,body{animation:none!important;}}';

  var st = document.createElement('style');
  st.id = 'spb-gradient';
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  if (!CFG.clearContainers) return;
  function clear() {
    ['#app', '.app', '[class*="page"]', '[class*="wrapper"]', '.main'].forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) {
        var s = getComputedStyle(el);
        if ((s.backgroundImage && s.backgroundImage !== 'none') ||
            (s.backgroundColor && s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent')) {
          el.setAttribute('data-spb-bg', 'off');
        }
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', clear);
  else clear();
  try { new MutationObserver(function () { setTimeout(clear, 200); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
