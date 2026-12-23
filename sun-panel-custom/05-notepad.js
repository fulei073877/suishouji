/* Sun-Panel-Helper JS Start: suishouji-notepad */
/* ============================================================
 * 拾光随手记 · 注入模块（完整自包含，可单独保存 / 整段粘贴）
 * 作用：在导航页右下角挂出随手记按钮，逻辑与原来的两行 <script> 完全等价
 * 依赖：suishouji 服务已启动，且 notepad.js 地址在访客浏览器可访问
 * ============================================================ */
const SunPanelNote = {
    config: {
        // 地址按私有化部署实际地址填写，// 用 \x2f 拆开避免被当注释
        apiBase: 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/api',
        scriptSrc: 'https:' + '\x2f\x2f' + 'bj.073877.xyz:88/notepad.js',
        title: '拾光随手记',
        scriptId: 'sj-note-script',
        log: true
    },

    log(...args) {
        if (this.config.log) console.log('[随手记]', ...args);
    },

    init() {
        const cfg = this.config;

        if (!document.body) return;

        // 防止重复注入（Helper 多次保存 / 页面切换回来时）
        if (document.getElementById(cfg.scriptId)) {
            this.log('已存在，跳过');
            return;
        }

        // 与页面其它脚本共享配置：已有 SunNoteConfig 时只补缺项，不覆盖
        window.SunNoteConfig = Object.assign(
            { apiBase: cfg.apiBase, title: cfg.title },
            window.SunNoteConfig || {}
        );

        const script = document.createElement('script');
        script.id = cfg.scriptId;
        script.src = cfg.scriptSrc;
        script.async = true;
        script.onload = () => this.log('加载成功');
        script.onerror = () => this.log(
            '加载失败：' + cfg.scriptSrc +
            '（检查服务是否启动、8099 端口是否放通、是否被混合内容拦截）'
        );

        (document.head || document.documentElement).appendChild(script);
    }
};

(function () {
    try {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () {
                SunPanelNote.init();
            });
        } else {
            SunPanelNote.init();
        }
    } catch (e) {
        console.error('[随手记] 初始化异常：', e);
    }
})();
/* Sun-Panel-Helper JS End: suishouji-notepad */
