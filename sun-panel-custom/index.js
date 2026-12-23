
/* Sun-Panel-Helper JS Start: fish-animation */
;/* Safety */
(function() {
    try {
        // ====================== 鱼群动画系统 开始 ======================
window.SunPanelFish = (function() {
    // 配置参数
    const config = {
        fishCount: 3,
        heightRate: 0.5,
        fishColor: 'hsl(0, 0%, 95%)',
        opacity: 0.37,
        speedRate: 0.9,
        zIndex: 9999
    };

    // 定义构造函数
    function SURFACE_POINT(renderer, x) {
        this.renderer = renderer;
        this.x = x;
        this.init();
    }

    // 设置完整的原型
    SURFACE_POINT.prototype = {
        SPRING_CONSTANT: 0.03,
        SPRING_FRICTION: 0.9,
        WAVE_SPREAD: 0.3,
        ACCELARATION_RATE: 0.01,

        init: function() {
            this.initHeight = this.renderer.height * this.renderer.INIT_HEIGHT_RATE;
            this.height = this.initHeight;
            this.fy = 0;
            this.force = {previous: 0, next: 0};
        },

        setPreviousPoint: function(previous) {
            this.previous = previous;
        },

        setNextPoint: function(next) {
            this.next = next;
        },

        interfere: function(y, velocity) {
            this.fy = this.renderer.height * this.ACCELARATION_RATE * ((this.renderer.height - this.height - y) >= 0 ? -1 : 1) * Math.abs(velocity) * config.speedRate;
        },

        updateSelf: function() {
            this.fy += this.SPRING_CONSTANT * (this.initHeight - this.height) * config.speedRate;
            this.fy *= this.SPRING_FRICTION;
            this.height += this.fy;
        },

        updateNeighbors: function() {
            if(this.previous) {
                this.force.previous = this.WAVE_SPREAD * (this.height - this.previous.height) * config.speedRate;
            }
            if(this.next) {
                this.force.next = this.WAVE_SPREAD * (this.height - this.next.height) * config.speedRate;
            }
        },

        render: function(context) {
            if(this.previous) {
                this.previous.height += this.force.previous;
                this.previous.fy += this.force.previous;
            }
            if(this.next) {
                this.next.height += this.force.next;
                this.next.fy += this.force.next;
            }
            context.lineTo(this.x, this.renderer.height - this.height);
        }
    };

    function FISH(renderer) {
        this.renderer = renderer;
        this.init();
    }

    // 设置完整的原型
    FISH.prototype = {
        GRAVITY: 0.4,

        init: function() {
            this.direction = Math.random() < 0.5;
            this.x = this.direction ? (this.renderer.width + this.renderer.THRESHOLD) : -this.renderer.THRESHOLD;
            this.previousY = this.y;
            this.vx = this.getRandomValue(4, 10) * (this.direction ? -1 : 1) * config.speedRate;

            if(this.renderer.reverse) {
                this.y = this.getRandomValue(this.renderer.height * 1 / 10, this.renderer.height * 4 / 10);
                this.vy = this.getRandomValue(2, 5) * config.speedRate;
                this.ay = this.getRandomValue(0.05, 0.2) * config.speedRate;
            } else {
                this.y = this.getRandomValue(this.renderer.height * 6 / 10, this.renderer.height * 9 / 10);
                this.vy = this.getRandomValue(-5, -2) * config.speedRate;
                this.ay = this.getRandomValue(-0.2, -0.05) * config.speedRate;
            }
            this.isOut = false;
            this.theta = 0;
            this.phi = 0;
        },

        getRandomValue: function(min, max) {
            return min + (max - min) * Math.random();
        },

        reverseVertical: function() {
            this.isOut = !this.isOut;
            this.ay *= -1;
        },

        controlStatus: function(context) {
            this.previousY = this.y;
            this.x += this.vx;
            this.y += this.vy;
            this.vy += this.ay;

            if(this.renderer.reverse) {
                if(this.y > this.renderer.height * this.renderer.INIT_HEIGHT_RATE) {
                    this.vy -= this.GRAVITY * config.speedRate;
                    this.isOut = true;
                } else {
                    if(this.isOut) {
                        this.ay = this.getRandomValue(0.05, 0.2) * config.speedRate;
                    }
                    this.isOut = false;
                }
            } else {
                if(this.y < this.renderer.height * this.renderer.INIT_HEIGHT_RATE) {
                    this.vy += this.GRAVITY * config.speedRate;
                    this.isOut = true;
                } else {
                    if(this.isOut) {
                        this.ay = this.getRandomValue(-0.2, -0.05) * config.speedRate;
                    }
                    this.isOut = false;
                }
            }
            if(!this.isOut) {
                this.theta += (Math.PI / 20) * config.speedRate;
                this.theta %= Math.PI * 2;
                this.phi += (Math.PI / 30) * config.speedRate;
                this.phi %= Math.PI * 2;
            }
            this.renderer.generateEpicenter(this.x + (this.direction ? -1 : 1) * this.renderer.THRESHOLD, this.y, this.y - this.previousY);

            if(this.vx > 0 && this.x > this.renderer.width + this.renderer.THRESHOLD || this.vx < 0 && this.x < -this.renderer.THRESHOLD) {
                this.init();
            }
        },

        render: function(context) {
            context.save();
            context.translate(this.x, this.y);
            context.rotate(Math.PI + Math.atan2(this.vy, this.vx));
            context.scale(1, this.direction ? 1 : -1);
            context.beginPath();
            context.moveTo(-30, 0);
            context.bezierCurveTo(-20, 15, 15, 10, 40, 0);
            context.bezierCurveTo(15, -10, -20, -15, -30, 0);
            context.fill();

            context.save();
            context.translate(40, 0);
            context.scale(0.9 + 0.2 * Math.sin(this.theta), 1);
            context.beginPath();
            context.moveTo(0, 0);
            context.quadraticCurveTo(5, 10, 20, 8);
            context.quadraticCurveTo(12, 5, 10, 0);
            context.quadraticCurveTo(12, -5, 20, -8);
            context.quadraticCurveTo(5, -10, 0, 0);
            context.fill();
            context.restore();

            context.save();
            context.translate(-3, 0);
            context.rotate((Math.PI / 3 + Math.PI / 10 * Math.sin(this.phi)) * (this.renderer.reverse ? -1 : 1));
            context.beginPath();

            if(this.renderer.reverse) {
                context.moveTo(5, 0);
                context.bezierCurveTo(10, 10, 10, 30, 0, 40);
                context.bezierCurveTo(-12, 25, -8, 10, 0, 0);
            } else {
                context.moveTo(-5, 0);
                context.bezierCurveTo(-10, -10, -10, -30, 0, -40);
                context.bezierCurveTo(12, -25, 8, -10, 0, 0);
            }
            context.closePath();
            context.fill();
            context.restore();
            context.restore();
            this.controlStatus(context);
        }
    };

    // 渲染器对象
    var RENDERER = {
        POINT_INTERVAL: 5,
        FISH_COUNT: config.fishCount,
        MAX_INTERVAL_COUNT: 50,
        INIT_HEIGHT_RATE: config.heightRate,
        THRESHOLD: 50,
        
        init: function() {
            this.setParameters();
            this.reconstructMethods();
            this.setup();
            this.bindEvent();
            this.render();
        },
        
        setParameters: function() {
            this.$window = window;
            this.$document = document.body;
            this.$container = document.getElementById('jsi-flying-fish-container');
            this.$canvas = document.createElement('canvas');
            this.$container.appendChild(this.$canvas);
            this.context = this.$canvas.getContext('2d');
            this.points = [];
            this.fishes = [];
            this.watchIds = [];
        },

        reconstructMethods: function() {
            this.watchWindowSize = this.watchWindowSize.bind(this);
            this.jdugeToStopResize = this.jdugeToStopResize.bind(this);
            this.startEpicenter = this.startEpicenter.bind(this);
            this.moveEpicenter = this.moveEpicenter.bind(this);
            this.render = this.render.bind(this);
        },

        setup: function() {
            this.points.length = 0;
            this.fishes.length = 0;
            this.watchIds.length = 0;
            this.intervalCount = this.MAX_INTERVAL_COUNT;
            this.width = this.$container.offsetWidth;
            this.height = this.$container.offsetHeight;
            this.fishCount = Math.ceil(this.FISH_COUNT * (this.width / 1000));
            this.$canvas.width = this.width;
            this.$canvas.height = this.height;
            
            while(this.fishes.length < this.fishCount) {
                this.fishes.push(new FISH(this));
            }
            this.createSurfacePoints();
        },

        createSurfacePoints: function() {
            var count = Math.round(this.width / this.POINT_INTERVAL);
            this.pointInterval = this.width / (count - 1);
            this.points.push(new SURFACE_POINT(this, 0));
            
            for(var i = 1; i < count; i++) {
                var point = new SURFACE_POINT(this, i * this.pointInterval),
                    previous = this.points[i - 1];
                
                point.setPreviousPoint(previous);
                previous.setNextPoint(point);
                this.points.push(point);
            }
        },

        watchWindowSize: function() {
            this.clearTimer();
            this.tmpWidth = window.innerWidth;
            this.tmpHeight = window.innerHeight;
            this.watchIds.push(setTimeout(this.jdugeToStopResize, 200));
        },

        clearTimer: function() {
            while(this.watchIds.length > 0) {
                clearTimeout(this.watchIds.pop());
            }
        },

        jdugeToStopResize: function() {
            var width = window.innerWidth,
                height = window.innerHeight,
                stopped = (width == this.tmpWidth && height == this.tmpHeight);
            
            this.tmpWidth = width;
            this.tmpHeight = height;
            
            if(stopped) {
                this.setup();
            }
        },

        bindEvent: function() {
            let resizeTimeout;
            window.addEventListener('resize', () => {
                if (resizeTimeout) {
                    clearTimeout(resizeTimeout);
                }
                resizeTimeout = setTimeout(() => {
                    this.width = this.$container.offsetWidth;
                    this.height = this.$container.offsetHeight;
                    this.$canvas.width = this.width;
                    this.$canvas.height = this.height;
                    this.setup();
                }, 100);
            });

            this.$container.onmouseenter = this.startEpicenter;
            this.$container.addEventListener('mousemove', this.moveEpicenter);
        },

        getAxis: function(event) {
            var offset = this.getOffset(this.$container);
            return {
                x: event.clientX - offset.left + this.$document.scrollLeft,
                y: event.clientY - offset.top + this.$document.scrollTop
            };
        },

        getOffset: function(Node, offset) {
            if (!offset) {
                offset = {};
                offset.top = 0;
                offset.left = 0;
            }
            if (Node == document.body) {
                return offset;
            }
            offset.top += Node.offsetTop;
            offset.left += Node.offsetLeft;
            return this.getOffset(Node.parentNode, offset);
        },

        startEpicenter: function(event) {
            this.axis = this.getAxis(event);
        },

        moveEpicenter: function(event) {
            var axis = this.getAxis(event);
            
            if(!this.axis) {
                this.axis = axis;
            }
            this.generateEpicenter(axis.x, axis.y, axis.y - this.axis.y);
            this.axis = axis;
        },

        generateEpicenter: function(x, y, velocity) {
            if(y < this.height / 2 - this.THRESHOLD || y > this.height / 2 + this.THRESHOLD) {
                return;
            }
            var index = Math.round(x / this.pointInterval);
            
            if(index < 0 || index >= this.points.length) {
                return;
            }
            this.points[index].interfere(y, velocity);
        },

        controlStatus: function() {
            for(var i = 0, count = this.points.length; i < count; i++) {
                this.points[i].updateSelf();
            }
            for(var i = 0, count = this.points.length; i < count; i++) {
                this.points[i].updateNeighbors();
            }
            if(this.fishes.length < this.fishCount) {
                if(--this.intervalCount == 0) {
                    this.intervalCount = this.MAX_INTERVAL_COUNT;
                    this.fishes.push(new FISH(this));
                }
            }
        },

        render: function() {
            requestAnimationFrame(this.render);
            this.controlStatus();
            this.context.clearRect(0, 0, this.width, this.height);
            this.context.fillStyle = config.fishColor;

            for(var i = 0, count = this.fishes.length; i < count; i++) {
                this.fishes[i].render(this.context);
            }
            this.context.save();
            this.context.globalCompositeOperation = 'xor';
            this.context.beginPath();
            this.context.moveTo(0, this.height);

            for(var i = 0, count = this.points.length; i < count; i++) {
                this.points[i].render(this.context);
            }
            this.context.lineTo(this.width, this.height);
            this.context.closePath();
            this.context.fill();
            this.context.restore();
        }
    };

    // 初始化函数
    function initFishBackground() {
        const addFishBackground = (wallpaperDiv) => {
            if (!wallpaperDiv || wallpaperDiv.querySelector('.fishcontainer')) {
                return;
            }

            var newDiv = document.createElement("div");
            Object.assign(newDiv, {
                id: "jsi-flying-fish-container",
                className: "fishcontainer"
            });
            
            Object.assign(newDiv.style, {
                width: "100vw",
                height: "200px",
                position: "fixed",
                zIndex: config.zIndex.toString(),
                opacity: config.opacity.toString(),
                bottom: "0",
                left: "0",
                right: "0",
                overflow: "hidden",
                pointerEvents: "all",     // 改为 all 确保捕获所有鼠标事件
                touchAction: "none"       // 防止触摸事件被浏览器处理
            });
            
            // 确保父元素不会阻止鼠标事件
            if (wallpaperDiv) {
                wallpaperDiv.style.pointerEvents = "all";
                // 遍历所有父元素，确保它们不会阻止事件
                let parent = wallpaperDiv.parentElement;
                while (parent && parent !== document.body) {
                    parent.style.pointerEvents = "all";
                    parent = parent.parentElement;
                }
            }
            
            // 添加事件监听器到 document，以确保即使有覆盖元素也能捕获事件
            const handleMouseMove = (e) => {
                const container = document.querySelector('.fishcontainer');
                if (!container) return;
                
                const rect = container.getBoundingClientRect();
                if (e.clientY >= rect.top && e.clientY <= rect.bottom &&
                    e.clientX >= rect.left && e.clientX <= rect.right) {
                    // 在容器范围内时触发事件
                    if (RENDERER.moveEpicenter) {
                        RENDERER.moveEpicenter(e);
                    }
                }
            };

            // 移除之前的事件监听器
            document.removeEventListener('mousemove', handleMouseMove);

            // 添加新的事件监听器
            document.addEventListener('mousemove', handleMouseMove, { passive: true });
            
            wallpaperDiv.appendChild(newDiv);
            RENDERER.init();
            
            // 标记鱼群背景初始化完成
            if (window.initStatus) {
                window.initStatus.fishBackgroundReady = true;
                if (typeof window.checkInit === 'function') {
                    window.checkInit();
                }
            }
        };

        // 监视DOM变化
        const fishObserver = new MutationObserver(() => {
            const wallpaperDiv = document.querySelector('.cover.wallpaper');
            addFishBackground(wallpaperDiv);
        });

        fishObserver.observe(document.body, { childList: true, subtree: true });
        
        // 初始检查
        const wallpaperDiv = document.querySelector('.cover.wallpaper');
        addFishBackground(wallpaperDiv);
    }

    // 返回公共接口
    return {
        init: initFishBackground,
        RENDERER: RENDERER,
        SURFACE_POINT: SURFACE_POINT,
        FISH: FISH,
        updateConfig: function(newConfig) {
            Object.assign(config, newConfig);
            // 更新渲染器参数
            RENDERER.FISH_COUNT = config.fishCount;
            RENDERER.INIT_HEIGHT_RATE = config.heightRate;
            // 如果已经初始化了，更新容器样式
            const container = document.querySelector('.fishcontainer');
            if (container) {
                container.style.opacity = config.opacity.toString();
                container.style.zIndex = config.zIndex.toString();
            }
            // 重新初始化鱼群以应用新的速度
            if (RENDERER.setup) {
                RENDERER.setup();
            }
        }
    };
})();

// 启动初始化
window.SunPanelFish.init();
 
    } catch(e) {
        console.error('[Sun-Panel-Helper] Error in fish-animation:', e);
    }
})();
// ====================== 鱼群动画系统 结束 ======================
/* Sun-Panel-Helper JS End: fish-animation */

/* Sun-Panel-Helper JS Start: toc-nav */
;/* Safety */
(function() {
    try {
        // 目录导航组件
(function() {
  // 创建命名空间
  const SunPanelTOC = {
    // =========== Config Start ===========
    // ------------------------------------
    // 配置项
    config: {
      scrollOffset: 80,
      displayStyle: 'auto',
      mobileWidth: 800,
      domId: 'sun-panel-toc-dom',
      svgTocMobileBtn: '<svg xmlns="http://www.w3.org/2000/svg"  viewBox="0 0 24 24"><path fill="currentColor" d="M17.5 4.5c-1.95 0-4.05.4-5.5 1.5c-1.45-1.1-3.55-1.5-5.5-1.5c-1.45 0-2.99.22-4.28.79C1.49 5.62 1 6.33 1 7.14v11.28c0 1.3 1.22 2.26 2.48 1.94c.98-.25 2.02-.36 3.02-.36c1.56 0 3.22.26 4.56.92c.6.3 1.28.3 1.87 0c1.34-.67 3-.92 4.56-.92c1 0 2.04.11 3.02.36c1.26.33 2.48-.63 2.48-1.94V7.14c0-.81-.49-1.52-1.22-1.85c-1.28-.57-2.82-.79-4.27-.79M21 17.23c0 .63-.58 1.09-1.2.98c-.75-.14-1.53-.2-2.3-.2c-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5c.92 0 1.83.09 2.7.28c.46.1.8.51.8.98z"/><path fill="currentColor" d="M13.98 11.01c-.32 0-.61-.2-.71-.52c-.13-.39.09-.82.48-.94c1.54-.5 3.53-.66 5.36-.45c.41.05.71.42.66.83s-.42.71-.83.66c-1.62-.19-3.39-.04-4.73.39c-.08.01-.16.03-.23.03m0 2.66c-.32 0-.61-.2-.71-.52c-.13-.39.09-.82.48-.94c1.53-.5 3.53-.66 5.36-.45c.41.05.71.42.66.83s-.42.71-.83.66c-1.62-.19-3.39-.04-4.73.39a1 1 0 0 1-.23.03m0 2.66c-.32 0-.61-.2-.71-.52c-.13-.39.09-.82.48-.94c1.53-.5 3.53-.66 5.36-.45c.41.05.71.42.66.83s-.42.7-.83.66c-1.62-.19-3.39-.04-4.73.39a1 1 0 0 1-.23.03"/></svg>'
    },

    // 主题配置
    theme: {
      background: "rgba(42, 42, 42, 0.42)",
      text: "#ffffff",
      hover: "rgba(255, 255, 255, 0.2)",
      active: "rgba(255, 255, 255, 0.3)"
    },

    // 滚动容器的类名
    scrollContainerElementClassName: '.scroll-container',

    // 工具函数
    utils: {
      isMobile() {
        if (SunPanelTOC.config.displayStyle === 'mobile') return true
        if (SunPanelTOC.config.displayStyle === 'pc') return false
        return window.innerWidth < SunPanelTOC.config.mobileWidth
      },

      debounce(func, wait) {
        let timeout
        return function (...args) {
          clearTimeout(timeout)
          timeout = setTimeout(() => func.apply(this, args), wait)
        }
      }
    },

    // DOM 操作相关
    dom: {
      createDom() {
        // 检测是否已经存在TOC DOM，存在则删除
        const element = document.getElementById(SunPanelTOC.config.domId)
        if (element) element.remove()

        const tocDom = document.createElement('div')
        tocDom.id = SunPanelTOC.config.domId
        document.body.appendChild(tocDom)

        // ========= Add style start =========
        const style = document.createElement('style')
        const tocDomStyleId = `#${SunPanelTOC.config.domId}`
        style.textContent = `
        ${tocDomStyleId} #toc-mobile-btn {
            top: 20px !important;
            left: 20px !important;
            position: fixed;
            width: 46px;
            height: 46px;
            background-color: ${SunPanelTOC.theme.background};
            color: ${SunPanelTOC.theme.text};
            border-radius: 0.5rem;
            display: flex;
            justify-content: center;
            align-items: center;
            cursor: pointer;
        }

        ${tocDomStyleId} .hidden {
            display: none !important;
        }

        ${tocDomStyleId} #toc-sidebar {
            width: 40px;
            padding: 10px;
            position: fixed;
            top: 0;
            left: 0;
            height: 100%;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            justify-content: center;
            transition: width 0.3s ease, background-color 0.3s ease;
            border-top-right-radius: 20px;
            border-bottom-right-radius: 20px;
            background-color: none;
        }

        ${tocDomStyleId} .toc-mobile-btn-svg-container{
          width:21px;
          height:21px;
        }

        ${tocDomStyleId} .toc-sidebar-expansion {
            width: 200px !important;
            display: flex;
            background-color: ${SunPanelTOC.theme.background};
            box-shadow: 1px 0 5px ${SunPanelTOC.theme.hover};
        }

        ${tocDomStyleId} #toc-sidebar .toc-sidebar-box {
            width: 500px;
        }

        ${tocDomStyleId} .title-bar-box {
            display: flex;
            align-items: center;
            position: relative;
            cursor: pointer;
        }

        ${tocDomStyleId} .title-bar-slip {
            width: 20px;
            height: 6px;
            background-color: ${SunPanelTOC.theme.text};
            border-radius: 5px;
            margin: 15px 0;
            transition: height 0.3s ease, width 0.3s ease;
            box-shadow: 1px 0 5px ${SunPanelTOC.theme.hover};
        }

        ${tocDomStyleId} .title-bar-title {
            opacity: 0;
            white-space: nowrap;
            transition: opacity 0.3s ease, transform 0.3s ease, margin-left 0.3s ease;
            font-size: 15px;
            color: ${SunPanelTOC.theme.text};
        }

        ${tocDomStyleId} .toc-sidebar-expansion .title-bar-title {
            opacity: 1;
            margin-left: 10px;
        }

        ${tocDomStyleId} .toc-sidebar-expansion .title-bar-slip {
            box-shadow: none;
        }

        ${tocDomStyleId} .toc-sidebar-expansion .title-bar-box:hover .title-bar-slip {
            width: 40px;
        }

        ${tocDomStyleId} .toc-sidebar-expansion .title-bar-box:hover .title-bar-title {
            font-size: 20px;
        }

          `
        // 添加样式到文档头部
        tocDom.appendChild(style)

        // ========= Add style end =========

        // 添加移动端菜单按钮
        const tocMobileBtn = document.createElement('div')
        tocMobileBtn.id = 'toc-mobile-btn'
        tocMobileBtn.classList.add('backdrop-blur-[2px]')
        tocDom.appendChild(tocMobileBtn)

        const tocMobileBtnSvgcContainer = document.createElement('div')
        tocMobileBtnSvgcContainer.innerHTML = SunPanelTOC.config.svgTocMobileBtn
        tocMobileBtnSvgcContainer.classList.add('toc-mobile-btn-svg-container')
        tocMobileBtn.appendChild(tocMobileBtnSvgcContainer)

        // 创建侧边栏容器
        const sidebar = document.createElement('div')
        sidebar.id = 'toc-sidebar'

        const sidebarBox = document.createElement('div')
        sidebarBox.className = 'toc-sidebar-box'

        // 查询出所有类名包含 item-group-index- 的元素
        const items = document.querySelectorAll('[class*="item-group-index-"]')

        // 遍历并打印每个元素的完整类名
        items.forEach((item) => {
          item.classList.forEach((className) => {
            if (className.startsWith('item-group-index-')) {
              const titleBarBox = document.createElement('div')
              titleBarBox.className = 'title-bar-box'
              // titleBarBox.href = `#${item.id}`
              titleBarBox.dataset.groupClassName = className

              // 目录条
              const titleBarSlip = document.createElement('div')
              titleBarSlip.className = 'title-bar-slip'

              // 创建一个链接
              const titleBarTitle = document.createElement('div')
              titleBarTitle.className = 'title-bar-title'

              // 获取子元素中 class="group-title" 的内容
              const titleElement = item.querySelector('.group-title')
              const titleText = titleElement ? titleElement.textContent : item.id
              titleBarTitle.textContent = titleText

              titleBarBox.appendChild(titleBarSlip)
              titleBarBox.appendChild(titleBarTitle)

              sidebarBox.appendChild(titleBarBox)
            }
          })
        })

        sidebar.appendChild(sidebarBox)

        // 将侧边栏添加到页面中
        tocDom.appendChild(sidebar)

        function mobileHideSidebar() {
          sidebar.classList.remove('toc-sidebar-expansion')
          sidebar.classList.add('hidden')
        }

        function hideSidebar() {
          sidebar.classList.remove('toc-sidebar-expansion')
        }

        function showSidebar() {
          sidebar.classList.add('toc-sidebar-expansion')
          sidebar.classList.remove('hidden')
        }

        // ----------------
        // 监听宽度变化开始
        // ----------------
        function handleResize() {
          if (SunPanelTOC.utils.isMobile()) {
            tocMobileBtn.classList.remove('hidden')
            sidebar.classList.add('hidden')
          }
          else {
            tocMobileBtn.classList.add('hidden')
            sidebar.classList.remove('hidden')
          }
        }

        // 使用防抖函数包装你的处理函数
        const debouncedHandleResize = SunPanelTOC.utils.debounce(handleResize, 200)

        // 添加事件监听器
        window.addEventListener('resize', debouncedHandleResize)

        // 首次触发
        handleResize()

        // ----------------
        // 监听宽度变化结束
        // ----------------

        // 监听移动端按钮点击
        tocMobileBtn.addEventListener('click', () => {
          if (sidebar.classList.contains('toc-sidebar-expansion')) {
            // 隐藏
            mobileHideSidebar()
          }
          else {
            // 显示
            showSidebar()
          }
        })

        // 监听TOC栏失去hover
        sidebar.addEventListener('mouseleave', () => {
          if (SunPanelTOC.utils.isMobile()) {
            // 隐藏
            mobileHideSidebar()
          }
          else {
            hideSidebar()
          }
        })

        // 监听TOC栏获得hover
        sidebar.addEventListener('mouseenter', () => {
          showSidebar()
        })

        // 监听TOC点击事件
        document.querySelectorAll('.title-bar-box').forEach((box) => {
          box.addEventListener('click', function (event) {
          // 检查触发事件的元素是否有 'data-groupClassName' 属性
            if (this.dataset.groupClassName) {
            // 获取 'data-groupClass' 属性的值
              const groupClassName = this.dataset.groupClassName
              // 使用属性值作为选择器查询对应的元素
              const targetElement = document.querySelector(`.${groupClassName}`)
              if (targetElement) {
              // 获取目标元素的 'top' 坐标
                const targetTop = targetElement.offsetTop
                const scrollContainerElement = document.querySelector(SunPanelTOC.scrollContainerElementClassName)
                if (scrollContainerElement) {
                  scrollContainerElement.scrollTo({
                    top: targetTop - SunPanelTOC.config.scrollOffset,
                    behavior: 'smooth', // 平滑滚动
                  })
                }
              }
            }
          })
        })
      },

      handleResize() {
        if (SunPanelTOC.utils.isMobile()) {
          // ... 移动端处理
        } else {
          // ... PC端处理
        }
      }
    },

    // 初始化
    init() {
      const items = document.querySelectorAll('[class*="item-group-index-"]')
      if (items.length > 0) {
        SunPanelTOC.dom.createDom()
        return
      }

      const interval = setInterval(() => {
        const items = document.querySelectorAll('[class*="item-group-index-"]')
        if (items.length > 0) {
          SunPanelTOC.dom.createDom()
          clearInterval(interval)
        }
      }, 1000)
    }
  }

  // 启动
  SunPanelTOC.init()
})()
    } catch(e) {
        console.error('[Sun-Panel-Helper] Error in toc-nav:', e);
    }
})();
/* Sun-Panel-Helper JS End: toc-nav */

/* Sun-Panel-Helper JS Start: fixed-widgets */
// ====================== 初始化控制 开始 ======================
// 创建一个全局初始化状态对象
window.initStatus = {
    footerReady: false
};

// 初始化检查函数
function checkInit() {
    if (window.initStatus.footerReady) {
        // 组件准备好后，执行组件移动
        const itemCardBox = document.getElementById("item-card-box");
        const weatherComponent1 = document.querySelector('.row');
        
        if (itemCardBox && weatherComponent1) {
            itemCardBox.insertAdjacentElement('beforebegin', weatherComponent1);
        }
    }
}
// ====================== 初始化控制 结束 ======================

// ====================== Widget配置说明 开始 ======================
/**
 * Widget 配置指南:
 * 
 * 1. 基础配置:
 *    {
 *        type: 'weather',           // 组件类型（用于标识）
 *        url: '/widget/url.html',   // 组件URL
 *        height: '200',             // 组件高度
 *        mobileShow: true,         // 是否在移动端显示
 *        width: '500px'            // 可选，指定组件宽度
 *    }
 * 
 * 2. 响应式行为:
 *    - PC端: 弹性布局，每个组件宽度自适应
 *    - 移动端: 只显示标记为 mobileShow: true 的组件
 * 
 * 3. 移动端显示控制:
 *    - mobileShow: true  -> 在移动端显示此组件
 *    - mobileShow: false -> 在移动端隐藏此组件（默认）
 * 
 * 4. 布局控制:
 *    - 使用 {type: 'break'} 强制换行
 *    - 可以通过设置 width 控制组件宽度
 */

// Widget配置数组
const WIDGETS = [
    {
      type: 'widget',
      url: 'https://www.widgets.link/#/view/weather-01?tc=%23B91C1C&ff=1&fs=15&cm=0&lt=1&ci=101030500&cn=%E8%A5%BF%E9%9D%92&st=1&swd=1&sws=1&sh=1&suv=1',
      height: '200',
      width: '400px',
      mobileShow: true
    }
]

// Widget 生成函数
function generateWidgets(widgets) {
    return widgets.map(widget => {
        // 处理换行组件
        if (widget.type === 'break') {
            return '<div class="widget-break"></div>';
        }
        
        // 处理普通组件
        return `
            <iframe 
                src="${widget.url}" 
                class="widget${widget.mobileShow ? ' show-on-mobile' : ''}" 
                style="width: ${widget.width}; ${widget.style || ''}"
                height="${widget.height}" 
                loading="lazy"
                title="${widget.type}"
                scrolling="no"
                frameborder="0"
            ></iframe>
        `;
    }).join('');
}
// ====================== Widget配置说明 结束 ======================

// ====================== 页脚处理系统 开始 ======================
const footerObserver = new MutationObserver((mutations) => {
    mutations.forEach(() => {
        const footerElements = document.querySelectorAll('.custom-footer');
        footerElements.forEach(footer => {
            if (footer && !footer.hasChildNodes()) {
                footer.innerHTML = `
                    <!-- Widget组件 -->
                    <div class="row">
                        ${generateWidgets(WIDGETS)}
                    </div>

                    <!-- 页脚 -->

                `;
                
                window.initStatus.footerReady = true;
                checkInit();
            }
        });
    });
});

footerObserver.observe(document.documentElement, {
    childList: true,
    subtree: true
});
// ====================== 页脚处理系统 结束 ======================
/* Sun-Panel-Helper JS End: fixed-widgets */

/* Sun-Panel-Helper JS Start: lifeline-footer */
;/* Safety */
(function() {
    try {
        (function() {
    // 创建页脚样式
    function createFooterStyles() {
        const style = document.createElement('style');
        style.textContent = `
            /* 字体定义 */
            @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&display=swap');
            
            /* 基本样式 */
            .custom-footer {
                color: #FFFFFF;
                padding: 8px 0;
                text-align: center;
                font-family: 'Noto Sans SC', 'Microsoft YaHei', 'Segoe UI', sans-serif !important;
                font-size: 15px;
                line-height: 1.4;
                width: 100%;
                box-sizing: border-box;
            }

            .custom-footer * {
                font-family: 'Noto Sans SC', 'Microsoft YaHei', 'Segoe UI', sans-serif !important;
                box-sizing: border-box;
            }

            .footer-body {
                max-width: 1000px;
                margin: 0 auto;
                padding: 0 12px;
                width: 100%;
            }
            
            /* 图标样式 */
            .footer-body .fas, .footer-body .fab {
                margin-right: 4px;
                font-size: 16px;
                vertical-align: -1px;
                transition: transform 0.3s ease;
                font-family: 'Font Awesome 6 Free', 'Font Awesome 6 Brands' !important;
            }
            
            /* 自定义图标样式 */
            .footer-body .custom-icon {
                width: 18px;
                height: 18px;
                margin-right: 4px;
                vertical-align: -3px;
                border-radius: 2px;
                transition: transform 0.3s ease;
            }

            /* 链接样式 */
            .footer-body a {
                color: #FFFFFF;
                text-decoration: none;
                transition: all 0.3s ease;
                margin: 0 8px;
                white-space: nowrap;
                display: inline-flex;
                align-items: center;
            }

            .footer-body a:hover {
                color: rgba(17, 254, 0, 1);
                transform: translateY(-2px);
            }
            
            /* 社交链接额外样式 */
            .link-group a {
                color: rgba(17, 254, 0, 1);
            }
            
            .link-group a:hover {
                filter: brightness(1.2);
            }
            
            .footer-body a:hover .fas,
            .footer-body a:hover .fab,
            .footer-body a:hover .custom-icon {
                transform: scale(1.1);
            }
            
            /* 页脚主体布局 */
            .footer-content {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 6px;
                width: 100%;
            }
            
            /* 运行时间样式 */
            .top-row, .middle-row, .bottom-row {
                display: flex;
                justify-content: center;
                align-items: center;
                flex-wrap: wrap;
                width: 100%;
                gap: 15px;
                margin: 3px 0;
            }
            
            .runtime-block {
                display: flex;
                align-items: center;
            }
            
            .uptime-container {
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 10px;
            }
            
            .uptime-title {
                display: inline-flex;
                align-items: center;
                font-weight: 500;
            }
            
            .uptime-title .fas {
                color: rgba(17, 254, 0, 1);
                animation: heartbeat 1.3s infinite;
            }
            
            @keyframes heartbeat {
                0% { transform: scale(1); }
                15% { transform: scale(1.15); }
                30% { transform: scale(1); }
                45% { transform: scale(1.15); }
                60% { transform: scale(1); }
                100% { transform: scale(1); }
            }
            
            .time-blocks {
                display: flex;
                align-items: center;
                gap: 6px;
            }
            
            .time-block {
                display: flex;
                align-items: center;
                background: rgba(0, 0, 0, 0.1);
                padding: 2px 8px;
                border-radius: 4px;
                transition: background 0.3s ease, transform 0.3s ease;
            }
            
            .time-block:hover {
                background: rgba(0, 0, 0, 0.15);
                transform: translateY(-1px);
            }
            
            .time-value {
                color: rgba(17, 254, 0, 1);
                font-weight: bold;
                font-size: 1.1em;
                margin-right: 2px;
            }
            
            .time-label {
                font-size: 0.8em;
                opacity: 0.85;
            }
            
            .time-number {
                color: rgba(17, 254, 0, 1);
                font-weight: bold;
                margin: 0 2px;
                font-size: 1.05em;
            }
            
            /* 链接块样式 */
            .links-row {
                display: flex;
                justify-content: center;
                align-items: center;
                flex-wrap: wrap;
                gap: 10px;
            }
            
            .link-group {
                display: flex;
                align-items: center;
                gap: 10px;
                padding: 0 3px;
                flex-wrap: wrap;
                justify-content: center;
            }
            
            /* 社会主义核心价值观样式 */
            .footer-values {
                font-size: 0.95em;
                opacity: 0.9;
                padding: 2px 0;
                transition: opacity 0.3s ease;
                text-align: center;
                width: 100%;
            }
            
            .footer-values:hover {
                opacity: 1;
            }
            
            .footer-body .fas.fa-heart {
                margin: 0 2px;
                color: #ff7eb8;
                animation: pulse 1.5s infinite;
            }
            
            @keyframes pulse {
                0% { transform: scale(1); }
                50% { transform: scale(1.1); }
                100% { transform: scale(1); }
            }
            
            /* Helper 广告样式 */
            .helper-ad {
                margin-top: 3px;
                padding: 2px 0;
                width: 100%;
                display: flex;
                justify-content: center;
            }
            
            .helper-content {
                display: inline-flex;
                align-items: center;
                background: rgba(0, 0, 0, 0.1);
                padding: 4px 12px;
                border-radius: 20px;
                transition: background 0.3s ease, transform 0.3s ease;
                flex-wrap: wrap;
                justify-content: center;
                max-width: 100%;
            }
            
            .helper-content:hover {
                background: rgba(0, 0, 0, 0.15);
                transform: translateY(-2px);
            }
            
            .helper-name {
                color: rgba(17, 254, 0, 1);
                font-weight: bold;
                font-size: 1.1em;
                letter-spacing: 0.3px;
                position: relative;
                display: inline-block;
                padding: 0 2px;
                transition: color 0.3s ease;
            }
            
            .helper-ad a:hover .helper-name {
                color: rgba(17, 254, 0, 1);
                filter: brightness(1.15);
            }
            
            .helper-tagline {
                font-style: italic;
                margin-left: 5px;
                opacity: 0.95;
            }
            
            /* 响应式修复 */
            @media (max-width: 600px) {
                .uptime-container {
                    flex-direction: column;
                    align-items: center;
                    gap: 4px;
                }
                
                .uptime-title {
                    margin-right: 0;
                }
                
                .helper-content {
                    padding: 4px 10px;
                    flex-wrap: wrap;
                    justify-content: center;
                    text-align: center;
                    width: 90%;
                }
                
                .helper-content > span {
                    margin: 2px;
                }
                
                .helper-tagline {
                    width: 100%;
                    margin-left: 0;
                    text-align: center;
                }
                
                .bottom-row {
                    flex-direction: column;
                    gap: 8px;
                }
                
                .time-blocks {
                    flex-wrap: wrap;
                    justify-content: center;
                }
                
                .time-block {
                    margin: 3px;
                }
                
                .custom-footer {
                    font-size: 14px;
                }
                
                .helper-name {
                    display: block;
                    margin: 2px auto;
                }
            }
            
            @media (max-width: 380px) {
                .link-group {
                    flex-direction: column;
                    gap: 5px;
                }
                
                .link-group a {
                    margin: 2px 0;
                }
                
                .footer-values {
                    font-size: 0.85em;
                    padding: 5px;
                    line-height: 1.5;
                }
            }
        `;
        document.head.appendChild(style);
    }

    // 创建Font Awesome链接（如果页面中还没有）
    function addFontAwesome() {
        // 检查是否已经加载了Font Awesome
        if (!document.querySelector('link[href*="font-awesome"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css';
            document.head.appendChild(link);
        }
    }

    // 添加Web字体
    function addWebFonts() {
        if (!document.querySelector('link[href*="fonts.googleapis.com"]')) {
            const fontLink = document.createElement('link');
            fontLink.rel = 'preconnect';
            fontLink.href = 'https://fonts.googleapis.com';
            document.head.appendChild(fontLink);
            
            const fontLink2 = document.createElement('link');
            fontLink2.rel = 'preconnect';
            fontLink2.href = 'https://fonts.gstatic.com';
            fontLink2.crossOrigin = '';
            document.head.appendChild(fontLink2);
        }
    }

    // 创建页脚HTML
    function createFooterHTML() {
        const footerHTML = `
            <div class="footer-body">
                <div class="footer-content">
                    
                    <!-- 顶部行：运行时间 -->
                    <div class="top-row">
                        <div class="uptime-container">
                            <div class="uptime-title">
                                <span class="fas fa-heart-pulse"></span>
                                <span>本站已苟活</span>
                            </div>
                            <div id="day_show_container" class="time-blocks">载入中...</div>
                        </div>
                    </div>
                    <!-- 下方行：时辰和载入时间 -->
                    <div class="bottom-row">
                        <div class="runtime-block">
                            <span class="fas fa-clock"></span>
                            <span>当前时辰：</span>
                            <a href="https://www.beijing-time.org/shichen" target="_blank" rel="noopener noreferrer">
                                <span id="time_show" class="time-number">载入中...</span>
                            </a>
                        </div>
                        
                        <div class="runtime-block">
                            <span class="fas fa-bolt"></span>
                            <span>载入耗时：</span>
                            <span id="load_show" class="time-number">载入中...</span>
                        </div>
                    </div>
                </div>
            </div>
        `;
        return footerHTML;
    }

    // 计算站点已运行的天数
    function calculateUptimeSinceLaunch() {
        // 使用固定的时区处理，彻底修复时区问题
        const launchDateStr = '2026-03-13T00:00:00+08:00'; // 直接使用UTC+8北京时间格式
        const launchDate = new Date(launchDateStr);
        
        // 将当前时间转换为北京时间的毫秒数
        const now = new Date();
        const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
        const beijingTime = new Date(utc + (3600000 * 8)); // 显式转换为北京时间
        
        const timeDifference = beijingTime - launchDate;
        
        const days = Math.floor(timeDifference / (1000 * 60 * 60 * 24));
        const hours = Math.floor((timeDifference % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((timeDifference % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((timeDifference % (1000 * 60)) / 1000);
        
        return { days, hours, minutes, seconds };
    }

    // 更新运行天数 - 时分秒放在同一行
    function updateUptimeSinceLaunch() {
        const uptimeContainer = document.getElementById('day_show_container');
        if (!uptimeContainer) return;
        
        const { days, hours, minutes, seconds } = calculateUptimeSinceLaunch();
        
        // 创建时分秒方块，数字和单位放在同一行
        const html = `
            <div class="time-block">
                <span class="time-value">${days}</span>
                <span class="time-label">天</span>
            </div>
            <div class="time-block">
                <span class="time-value">${hours.toString().padStart(2, '0')}</span>
                <span class="time-label">时</span>
            </div>
            <div class="time-block">
                <span class="time-value">${minutes.toString().padStart(2, '0')}</span>
                <span class="time-label">分</span>
            </div>
            <div class="time-block">
                <span class="time-value">${seconds.toString().padStart(2, '0')}</span>
                <span class="time-label">秒</span>
            </div>
        `;
        
        uptimeContainer.innerHTML = html;
    }

    // 更新当前时辰
    function updateTime() {
        const timeShow = document.getElementById('time_show');
        if (!timeShow) return;
        
        // 计算北京时间的小时
        const now = new Date();
        const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
        const beijingTime = new Date(utc + (3600000 * 8));
        const hour = beijingTime.getHours(); // 北京时间的小时
        
        let text;

        // 修复时辰显示bug，确保所有时间点都有对应的时辰
        if (hour == 23 || hour == 0) {
            text = "子时";
        } else if (hour >= 1 && hour < 3) {
            text = "丑时";
        } else if (hour >= 3 && hour < 5) {
            text = "寅时";
        } else if (hour >= 5 && hour < 7) {
            text = "卯时";
        } else if (hour >= 7 && hour < 9) {
            text = "辰时";
        } else if (hour >= 9 && hour < 11) {
            text = "巳时";
        } else if (hour >= 11 && hour < 13) {
            text = "午时";
        } else if (hour >= 13 && hour < 15) {
            text = "未时";
        } else if (hour >= 15 && hour < 17) {
            text = "申时";
        } else if (hour >= 17 && hour < 19) {
            text = "酉时";
        } else if (hour >= 19 && hour < 21) {
            text = "戌时";
        } else if (hour >= 21 && hour < 23) {
            text = "亥时";
        }

        timeShow.textContent = text;
    }

    // 更新页面载入耗时
    function updateLoadTime() {
        const loadShow = document.getElementById('load_show');
        if (loadShow) {
            const loadTime = performance.now().toFixed(2); // 页面载入耗时（毫秒）
            loadShow.textContent = `${loadTime} ms`;
        }
    }

    // 初始化定时器，定期更新动态内容
    function initUpdaters() {
        // 初始化更新
        updateUptimeSinceLaunch();
        updateTime();
        updateLoadTime();

        // 设置定时器，定期更新
        setInterval(() => {
            updateUptimeSinceLaunch();
            updateTime();
        }, 1000);
    }

    // 向页脚注入内容
    function injectFooterContent(footer) {
        if (footer && (!footer.hasChildNodes() || footer.dataset.footerInjected !== 'true')) {
            footer.innerHTML = createFooterHTML();
            footer.dataset.footerInjected = 'true'; // 标记已注入
            initUpdaters(); // 初始化定时更新
        }
    }

    // 查找并处理页脚
    function processFooters() {
        const footerElements = document.querySelectorAll('.custom-footer');
        footerElements.forEach(footer => {
            injectFooterContent(footer);
        });
    }

    // 使用MutationObserver监听DOM变化
    function setupMutationObserver() {
        const footerObserver = new MutationObserver((mutations) => {
            mutations.forEach(() => {
                processFooters();
            });
        });

        // 开始观察整个文档的变化
        footerObserver.observe(document.body, { 
            childList: true,
            subtree: true 
        });
    }

    // 初始化页脚
    function initFooter() {
        // 添加Font Awesome
        addFontAwesome();
        
        // 添加Web字体
        addWebFonts();
        
        // 添加样式
        createFooterStyles();
        
        // 处理现有页脚
        processFooters();
        
        // 设置MutationObserver以处理动态添加的页脚
        setupMutationObserver();
    }

    // 当DOM加载完成后初始化页脚
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initFooter);
    } else {
        initFooter();
    }
})();
    } catch(e) {
        console.error('[Sun-Panel-Helper] Error in lifeline-footer:', e);
    }
})();
/* Sun-Panel-Helper JS End: lifeline-footer */

/* ============================================================
 * 拾光随手记注入（新增）
 * 注意：index.js 是按脚本加载的，不能写 <script> 标签，
 *      这里用 createElement 动态插入 notepad.js，效果等价
 * ============================================================ */
(function () {
    'use strict';
    var API_BASE = 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/api';
    var SCRIPT_SRC = 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/notepad.js';

    window.SunNoteConfig = {
        apiBase: API_BASE,
        title: '拾光随手记'
    };

    function loadNotepad() {
        if (document.getElementById('sj-note-script')) return;
        var s = document.createElement('script');
        s.id = 'sj-note-script';
        s.src = SCRIPT_SRC;
        s.onerror = function () {
            console.warn('[随手记] notepad.js 加载失败，检查 ' + SCRIPT_SRC + ' 是否可访问');
        };
        (document.head || document.documentElement).appendChild(s);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', loadNotepad);
    } else {
        loadNotepad();
    }
})();