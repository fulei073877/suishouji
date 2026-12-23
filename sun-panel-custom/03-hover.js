/* ============================================================
 * 03-hover.js —— 卡片悬停动画
 * 鼠标移上去：放大 + 轻微倾斜；wobble 打开时持续左右摆动
 * 依赖 <style> 里的类名，卡片类由本文件自己补，不依赖 02
 * ============================================================ */
(function () {
  'use strict';
  if (document.getElementById('spb-hover')) return;

  var CFG = {
    scale: 1.03,     // 放大倍数
    angle: 0.6,      // 倾斜角度（度）
    duration: 0.28,  // 过渡时长（秒）
    wobble: true     // 悬停时持续摆动
  };
  if (window.SPBHover) Object.keys(window.SPBHover).forEach(function (k) { CFG[k] = window.SPBHover[k]; });

  var css =
    '.spb-card{transition:transform ' + CFG.duration + 's cubic-bezier(.2,.8,.2,1),box-shadow ' + CFG.duration + 's ease;}' +
    '.spb-card:hover{transform:scale(' + CFG.scale + ') rotate(-' + CFG.angle + 'deg);' +
      'box-shadow:0 12px 30px rgba(24,33,66,.18);}';

  if (CFG.wobble) {
    css += '@keyframes spbWobble{0%,100%{transform:scale(' + CFG.scale + ') rotate(-' + CFG.angle + 'deg)}' +
      '50%{transform:scale(' + CFG.scale + ') rotate(' + CFG.angle + 'deg)}}' +
      '.spb-card:hover{animation:spbWobble .6s ease-in-out infinite;}';
  }
  css += '@media (prefers-reduced-motion:reduce){.spb-card:hover{animation:none!important;}}';

  var st = document.createElement('style');
  st.id = 'spb-hover';
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  var SELECTORS = ['a.item', '.item', '.item-card', '.app-item', '[class*="item-card"]', '[class*="ItemCard"]', '[class*="card"]', '.card'];

  function apply() {
    for (var i = 0; i < SELECTORS.length; i++) {
      var list = document.querySelectorAll(SELECTORS[i]);
      if (list.length >= 2) {
        Array.prototype.forEach.call(list, function (el) {
          if (!el.classList.contains('spb-card')) el.classList.add('spb-card');
        });
        return;
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  try { new MutationObserver(function () { setTimeout(apply, 250); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
