/* ============================================================
 * 02-card-deco.js —— 卡片装饰线条 + 磨砂玻璃
 * 卡片标题前加实心圆点、标题后加描边圆环，卡片本身做磨砂
 * ============================================================ */
(function () {
  'use strict';
  if (document.getElementById('spb-deco')) return;

  var CFG = {
    dot: '#7c9cff',                    // 标题前圆点颜色
    ring: 'rgba(124,156,255,.55)',     // 标题后圆环颜色
    glass: true,                       // 卡片磨砂玻璃
    radius: 16,
    dotSize: 7,
    ringSize: 15
  };
  if (window.SPBCardDeco) Object.keys(window.SPBCardDeco).forEach(function (k) { CFG[k] = window.SPBCardDeco[k]; });

  var css =
    '.spb-card{position:relative;border-radius:' + CFG.radius + 'px!important;}' +
    '.spb-title{position:relative;display:inline-flex;align-items:center;padding-left:' + (CFG.dotSize + 8) + 'px;}' +
    '.spb-title::before{content:"";position:absolute;left:0;top:50%;transform:translateY(-50%);' +
      'width:' + CFG.dotSize + 'px;height:' + CFG.dotSize + 'px;border-radius:50%;background:' + CFG.dot + ';}' +
    '.spb-title::after{content:"";position:absolute;right:-' + (CFG.ringSize + 6) + 'px;top:50%;' +
      'transform:translateY(-50%);width:' + CFG.ringSize + 'px;height:' + CFG.ringSize + 'px;' +
      'border-radius:50%;border:1.5px solid ' + CFG.ring + ';}';

  if (CFG.glass) {
    css += '.spb-card{backdrop-filter:blur(14px) saturate(1.25);-webkit-backdrop-filter:blur(14px) saturate(1.25);' +
      'background:rgba(255,255,255,.58)!important;border:1px solid rgba(255,255,255,.45)!important;' +
      'box-shadow:0 6px 22px rgba(24,33,66,.10);}' +
      '@media (prefers-color-scheme:dark){.spb-card{background:rgba(24,26,36,.52)!important;' +
      'border-color:rgba(255,255,255,.12)!important;box-shadow:0 6px 22px rgba(0,0,0,.35);}}';
  }

  var st = document.createElement('style');
  st.id = 'spb-deco';
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  var SELECTORS = ['a.item', '.item', '.item-card', '.app-item', '[class*="item-card"]', '[class*="ItemCard"]', '[class*="card"]', '.card'];

  function findCards() {
    for (var i = 0; i < SELECTORS.length; i++) {
      var list = document.querySelectorAll(SELECTORS[i]);
      if (list.length >= 2) return Array.prototype.slice.call(list);
    }
    return [];
  }

  function apply() {
    findCards().forEach(function (card) {
      if (!card.classList.contains('spb-card')) card.classList.add('spb-card');
      if (!card.querySelector('.spb-title')) {
        var t = card.querySelector('[class*="title"], .title, h1, h2, h3, h4');
        if (t) t.classList.add('spb-title');
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  try { new MutationObserver(function () { setTimeout(apply, 250); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
