/* ============================================================
 * 04-logo.js —— 自定义 Logo
 * 把页面顶部 logo 图片换成你自己的图（地址或 base64 都行）
 * enabled 默认关，填好 src 再改成 true
 * ============================================================ */
(function () {
  'use strict';
  if (document.getElementById('spb-logo')) return;

  var CFG = {
    enabled: false,
    src: '',        // 例：'https://cdn.073877.xyz/logo.png' 或 'data:image/png;base64,...'
    height: 40      // 显示高度（px）
  };
  if (window.SPBLogo) Object.keys(window.SPBLogo).forEach(function (k) { CFG[k] = window.SPBLogo[k]; });

  if (!CFG.enabled || !CFG.src) return;

  var st = document.createElement('style');
  st.id = 'spb-logo';
  st.textContent = '.spb-logo{height:' + CFG.height + 'px!important;width:auto!important;object-fit:contain;}';
  (document.head || document.documentElement).appendChild(st);

  function apply() {
    var img = document.querySelector('[class*="logo"] img, header img, .logo img');
    if (!img) return;
    if (img.getAttribute('src') !== CFG.src) img.setAttribute('src', CFG.src);
    img.classList.add('spb-logo');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  try { new MutationObserver(function () { setTimeout(apply, 400); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
