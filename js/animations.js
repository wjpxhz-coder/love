// ==========================================================================
// 现代电影景深浮屏四季氛围 Canvas 引擎 (js/animations.js)
// - 可扩展季节注册表 (SEASON_ATLAS_BUILDERS)：默认内置 spring(水彩桃花雨) 与
//   winter(冰雪晶花飘雪)，后续新增 summer / autumn 仅需注册对应渲染器即可
// - 4×3 单张离屏 Texture Atlas 预烘焙（128×128/格，零实时阴影与滤镜）
// - 全屏单层浮屏 Canvas（浮于卡片之上、严格低于顶栏与弹窗，零毛玻璃冲突）
// - 薄纱半透明质感 + 矩阵直写 (setTransform) 取代每粒子 save/restore
// - 对象池零 GC 光学微涟漪与季节星屑 + 夜间 lighter 光学叠加 + 掉帧自保护
// - 支持三档氛围控制：dream(饱满景深氛围) / light(稀疏微风氛围) / calm(静谧省电)
// ==========================================================================

(function initModernSeasonalAmbientEngine() {
    const reducedMotionQuery = typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const ATLAS_CELL = 128;
    const ATLAS_COLS = 4;
    const ATLAS_ROWS = 3;
    const MAX_DELTA_SEC = 0.05;
    const MOBILE_BREAKPOINT = 768;

    // ── 工具函数：读取全局氛围档位与硬件能力 ──
    function getAmbientMode() {
        const attr = document.documentElement.getAttribute('data-ambient');
        if (attr === 'dream' || attr === 'light' || attr === 'calm') return attr;
        try {
            const saved = localStorage.getItem('ambient_preference');
            if (saved === 'dream' || saved === 'light' || saved === 'calm') return saved;
        } catch (_e) {}
        if (navigator.connection?.saveData) return 'light';
        return 'dream';
    }

    function isLowPowerDevice() {
        const cores = navigator.hardwareConcurrency || 4;
        const mem = navigator.deviceMemory || 4;
        return Boolean(navigator.connection?.saveData) || cores <= 2 || mem <= 2;
    }

    function getCanvasDpr(isMobile) {
        const raw = Math.max(window.devicePixelRatio || 1, 1);
        if (isMobile) return Math.min(raw, 1.1);
        return isLowPowerDevice() ? Math.min(raw, 1.0) : Math.min(raw, 1.25);
    }

    // ── 春季 (spring)：轻奢薄纱水彩桃花色盘（100% 保留原有视觉效果，零回归） ──
    function buildSpringPalette(theme, bothOnline) {
        const isDark = theme === 'dark';
        if (isDark) {
            return {
                isDark: true,
                petals: [
                    { c1: 'rgba(255, 244, 248, 0.94)', c2: 'rgba(248, 168, 196, 0.88)', c3: 'rgba(218, 92, 138, 0.84)', vein: 'rgba(255, 234, 242, 0.56)' },
                    { c1: 'rgba(255, 238, 246, 0.92)', c2: 'rgba(232, 146, 196, 0.86)', c3: 'rgba(182, 86, 166, 0.82)', vein: 'rgba(252, 224, 244, 0.52)' },
                    { c1: 'rgba(255, 249, 238, 0.92)', c2: bothOnline ? 'rgba(253, 214, 130, 0.88)' : 'rgba(252, 182, 206, 0.88)', c3: bothOnline ? 'rgba(224, 144, 52, 0.84)' : 'rgba(202, 88, 132, 0.82)', vein: 'rgba(255, 242, 222, 0.54)' }
                ],
                blossomCore: bothOnline ? '#fcd34d' : '#fda4af',
                blossomPollen: bothOnline ? '#fef3c7' : '#ffffff',
                bokeh: [
                    { inner: 'rgba(251, 132, 166, 0.28)', mid: 'rgba(244, 114, 182, 0.14)', outer: 'rgba(244, 114, 182, 0)' },
                    { inner: bothOnline ? 'rgba(251, 191, 36, 0.26)' : 'rgba(196, 142, 252, 0.26)', mid: bothOnline ? 'rgba(251, 191, 36, 0.12)' : 'rgba(192, 132, 252, 0.12)', outer: 'rgba(192, 132, 252, 0)' }
                ],
                dust: [
                    { core: '#ffffff', mid: 'rgba(253, 196, 218, 0.78)', outer: 'rgba(244, 114, 182, 0.18)' },
                    { core: '#fffdf4', mid: bothOnline ? 'rgba(253, 224, 128, 0.88)' : 'rgba(216, 180, 254, 0.76)', outer: bothOnline ? 'rgba(251, 191, 36, 0.20)' : 'rgba(168, 85, 247, 0.18)' },
                    { core: '#ffffff', mid: 'rgba(255, 228, 236, 0.80)', outer: 'rgba(251, 113, 133, 0.16)' }
                ],
                rippleStroke: bothOnline ? 'rgba(253, 214, 138, 0.54)' : 'rgba(253, 164, 175, 0.50)',
                rippleFill: bothOnline ? 'rgba(251, 191, 36, 0.14)' : 'rgba(244, 114, 182, 0.14)',
                goldRim: bothOnline ? 'rgba(253, 224, 128, 0.50)' : null
            };
        }
        return {
            isDark: false,
            petals: [
                { c1: 'rgba(255, 236, 243, 0.94)', c2: 'rgba(255, 146, 180, 0.90)', c3: 'rgba(238, 72, 118, 0.88)', vein: 'rgba(255, 255, 255, 0.82)', rim: 'rgba(238, 72, 118, 0.16)' },
                { c1: 'rgba(255, 230, 240, 0.92)', c2: 'rgba(252, 162, 194, 0.90)', c3: 'rgba(224, 82, 138, 0.86)', vein: 'rgba(255, 255, 255, 0.84)', rim: 'rgba(224, 82, 138, 0.15)' },
                { c1: 'rgba(255, 244, 238, 0.92)', c2: bothOnline ? 'rgba(252, 200, 108, 0.90)' : 'rgba(218, 168, 250, 0.88)', c3: bothOnline ? 'rgba(224, 136, 36, 0.86)' : 'rgba(176, 98, 224, 0.84)', vein: 'rgba(255, 255, 255, 0.80)', rim: bothOnline ? 'rgba(224, 136, 36, 0.16)' : 'rgba(176, 98, 224, 0.15)' }
            ],
            blossomCore: bothOnline ? '#f59e0b' : '#f43f5e',
            blossomPollen: bothOnline ? '#fef08a' : '#ffffff',
            bokeh: [
                { inner: 'rgba(244, 96, 144, 0.34)', mid: 'rgba(252, 148, 184, 0.16)', outer: 'rgba(252, 148, 184, 0)' },
                { inner: bothOnline ? 'rgba(245, 166, 48, 0.32)' : 'rgba(186, 128, 246, 0.30)', mid: bothOnline ? 'rgba(252, 204, 114, 0.14)' : 'rgba(208, 168, 250, 0.14)', outer: 'rgba(208, 168, 250, 0)' }
            ],
            dust: [
                { core: '#fff5f8', mid: 'rgba(244, 96, 144, 0.78)', outer: 'rgba(244, 63, 94, 0.18)' },
                { core: '#fffdf2', mid: bothOnline ? 'rgba(245, 158, 11, 0.84)' : 'rgba(182, 116, 246, 0.76)', outer: bothOnline ? 'rgba(245, 158, 11, 0.20)' : 'rgba(168, 85, 247, 0.16)' },
                { core: '#ffffff', mid: 'rgba(251, 132, 166, 0.78)', outer: 'rgba(244, 114, 182, 0.16)' }
            ],
            rippleStroke: bothOnline ? 'rgba(245, 158, 11, 0.52)' : 'rgba(244, 63, 94, 0.48)',
            rippleFill: bothOnline ? 'rgba(251, 191, 36, 0.15)' : 'rgba(251, 113, 133, 0.16)',
            goldRim: bothOnline ? 'rgba(245, 176, 62, 0.46)' : null
        };
    }

    // 绘制一片标准水彩桃花单瓣（带顶端温柔微缺口 + 脉纹）
    function drawWatercolorPetalShape(c, s, shade, goldRim) {
        c.beginPath();
        c.moveTo(0, 0);
        c.bezierCurveTo(-s * 0.88, -s * 0.48, -s * 0.76, -s * 1.44, -s * 0.14, -s * 1.72);
        c.quadraticCurveTo(0, -s * 1.50, s * 0.14, -s * 1.72);
        c.bezierCurveTo(s * 0.76, -s * 1.44, s * 0.88, -s * 0.48, 0, 0);
        c.closePath();

        const grad = c.createRadialGradient(0, -s * 0.35, 1, 0, -s * 0.95, s * 1.38);
        grad.addColorStop(0, shade.c1);
        grad.addColorStop(0.56, shade.c2);
        grad.addColorStop(1, shade.c3);
        c.fillStyle = grad;
        c.fill();

        // 柔和丝绸内高光
        c.beginPath();
        c.moveTo(-s * 0.08, -s * 0.22);
        c.bezierCurveTo(-s * 0.46, -s * 0.56, -s * 0.40, -s * 1.18, -s * 0.10, -s * 1.36);
        c.bezierCurveTo(-s * 0.22, -s * 1.02, -s * 0.22, -s * 0.58, -s * 0.08, -s * 0.22);
        c.fillStyle = 'rgba(255, 255, 255, 0.26)';
        c.fill();

        // 纤细中心脉纹
        c.beginPath();
        c.moveTo(0, -s * 0.14);
        c.quadraticCurveTo(s * 0.05, -s * 0.78, 0, -s * 1.34);
        c.strokeStyle = shade.vein;
        c.lineWidth = Math.max(0.9, s * 0.032);
        c.lineCap = 'round';
        c.stroke();

        if (goldRim) {
            c.strokeStyle = goldRim;
            c.lineWidth = 1.1;
            c.stroke();
        } else if (shade.rim) {
            c.strokeStyle = shade.rim;
            c.lineWidth = 1.0;
            c.stroke();
        }
    }

    function drawSpringAtlas(_ctx, drawSlot, palette) {
        // Row 0, Col 0..2：3 种水彩半透明单瓣桃花
        for (let i = 0; i < 3; i++) {
            const shade = palette.petals[i];
            drawSlot(i, 0, (c) => {
                c.translate(0, 30);
                drawWatercolorPetalShape(c, 36, shade, palette.goldRim);
            });
        }

        // Row 0, Col 3：盛开五瓣小桃花
        drawSlot(3, 0, (c) => {
            const shade = palette.petals[0];
            const bs = 27;
            for (let b = 0; b < 5; b++) {
                c.save();
                c.rotate((b * Math.PI * 2) / 5);
                c.beginPath();
                c.moveTo(0, 0);
                c.bezierCurveTo(-bs * 0.54, -bs * 0.36, -bs * 0.48, -bs * 1.00, -bs * 0.08, -bs * 1.18);
                c.quadraticCurveTo(0, -bs * 1.04, bs * 0.08, -bs * 1.18);
                c.bezierCurveTo(bs * 0.48, -bs * 1.00, bs * 0.54, -bs * 0.36, 0, 0);
                const g = c.createRadialGradient(0, -bs * 0.2, 1, 0, -bs * 0.68, bs * 1.05);
                g.addColorStop(0, shade.c1);
                g.addColorStop(0.58, shade.c2);
                g.addColorStop(1, shade.c3);
                c.fillStyle = g;
                c.fill();
                c.restore();
            }
            // 花蕊核心与花粉点
            c.beginPath();
            c.arc(0, 0, 5.2, 0, Math.PI * 2);
            c.fillStyle = palette.blossomCore;
            c.fill();
            for (let d = 0; d < 5; d++) {
                const a = (d * Math.PI * 2) / 5 + 0.3;
                c.beginPath();
                c.arc(Math.cos(a) * 9.6, Math.sin(a) * 9.6, 1.5, 0, Math.PI * 2);
                c.fillStyle = palette.blossomPollen;
                c.fill();
            }
        });

        // Row 1, Col 0..1：2 种双瓣并蒂落花
        for (let i = 0; i < 2; i++) {
            const s1 = palette.petals[i];
            const s2 = palette.petals[(i + 1) % 3];
            drawSlot(i, 1, (c) => {
                c.translate(0, 22);
                c.save();
                c.rotate(-0.38);
                drawWatercolorPetalShape(c, 27, s1, palette.goldRim);
                c.restore();
                c.save();
                c.rotate(0.32);
                c.translate(2, 2);
                drawWatercolorPetalShape(c, 24, s2, palette.goldRim);
                c.restore();
            });
        }

        // Row 1, Col 2：精致水彩爱心桃花瓣
        drawSlot(2, 1, (c) => {
            const shade = palette.petals[0];
            const hs = 28;
            c.beginPath();
            c.moveTo(0, hs * 0.78);
            c.bezierCurveTo(-hs * 1.28, -hs * 0.22, -hs * 0.84, -hs * 1.18, 0, -hs * 0.44);
            c.bezierCurveTo(hs * 0.84, -hs * 1.18, hs * 1.28, -hs * 0.22, 0, hs * 0.78);
            c.closePath();

            const hg = c.createRadialGradient(-hs * 0.2, -hs * 0.25, 2, 0, 0, hs * 1.22);
            hg.addColorStop(0, shade.c1);
            hg.addColorStop(0.55, shade.c2);
            hg.addColorStop(1, shade.c3);
            c.fillStyle = hg;
            c.fill();

            // 柔润高光点
            c.fillStyle = 'rgba(255, 255, 255, 0.35)';
            c.beginPath();
            c.ellipse(-hs * 0.36, -hs * 0.30, hs * 0.18, hs * 0.10, -0.5, 0, Math.PI * 2);
            c.fill();
        });

        // Row 1, Col 3：柔光星尘 (1)
        const drawDustSlot = (col, row, ds) => {
            drawSlot(col, row, (c) => {
                const rad = 40;
                const grad = c.createRadialGradient(0, 0, 0, 0, 0, rad);
                grad.addColorStop(0, ds.core);
                grad.addColorStop(0.18, ds.mid);
                grad.addColorStop(0.50, ds.outer);
                grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                c.fillStyle = grad;
                c.beginPath();
                c.arc(0, 0, rad, 0, Math.PI * 2);
                c.fill();

                c.strokeStyle = 'rgba(255, 255, 255, 0.45)';
                c.lineWidth = 1.2;
                c.beginPath();
                c.moveTo(-11, 0);
                c.lineTo(11, 0);
                c.moveTo(0, -11);
                c.lineTo(0, 11);
                c.stroke();
            });
        };
        drawDustSlot(3, 1, palette.dust[0]);

        // Row 2, Col 0..1：2 种镜头近景柔焦虚化大花瓣 (Bokeh Petal，多层羽化轮廓，零实时滤镜)
        for (let i = 0; i < 2; i++) {
            const bk = palette.bokeh[i];
            drawSlot(i, 2, (c) => {
                // 通过 4 层渐扩半透明花瓣轮廓叠加出自然摄影失焦感
                const layers = [
                    { scale: 1.18, alpha: 0.24 },
                    { scale: 1.04, alpha: 0.36 },
                    { scale: 0.90, alpha: 0.52 },
                    { scale: 0.74, alpha: 0.65 }
                ];
                c.translate(0, 26);
                for (let l = 0; l < layers.length; l++) {
                    const sc = layers[l].scale;
                    const s = 34 * sc;
                    c.save();
                    c.globalAlpha = layers[l].alpha;
                    c.beginPath();
                    c.moveTo(0, 0);
                    c.bezierCurveTo(-s * 0.92, -s * 0.48, -s * 0.80, -s * 1.44, 0, -s * 1.66);
                    c.bezierCurveTo(s * 0.80, -s * 1.44, s * 0.92, -s * 0.48, 0, 0);
                    c.closePath();

                    const bg = c.createRadialGradient(0, -s * 0.75, 2, 0, -s * 0.75, s * 1.15);
                    bg.addColorStop(0, bk.inner);
                    bg.addColorStop(0.55, bk.mid);
                    bg.addColorStop(1, bk.outer);
                    c.fillStyle = bg;
                    c.fill();
                    c.restore();
                }
            });
        }

        // Row 2, Col 2..3：微光星尘 (2, 3)
        drawDustSlot(2, 2, palette.dust[1]);
        drawDustSlot(3, 2, palette.dust[2]);
    }

    // ── 冬季 (winter)：晴雪冰晶（浅色高辨识通透冰川蓝晕） & 极夜月光落雪（深色纯白荧光霜晕） ──
    function buildWinterPalette(theme, bothOnline) {
        const isDark = theme === 'dark';
        if (isDark) {
            return {
                isDark: true,
                bothOnline: Boolean(bothOnline),
                ambientHalo: 'rgba(56, 189, 248, 0.26)',
                ambientHaloMid: 'rgba(56, 189, 248, 0.10)',
                glowStroke: 'rgba(125, 211, 252, 0.72)',
                glowStrokeSoft: 'rgba(125, 211, 252, 0.46)',
                bodyCore: 'rgba(255, 255, 255, 0.96)',
                bodyMid: 'rgba(224, 242, 254, 0.92)',
                bodyEdge: 'rgba(186, 230, 253, 0.84)',
                vein: 'rgba(255, 255, 255, 0.96)',
                hexFill: 'rgba(224, 242, 254, 0.82)',
                accentGlow: bothOnline ? 'rgba(253, 214, 130, 0.72)' : 'rgba(165, 180, 252, 0.68)',
                accentCore: bothOnline ? '#fef3c7' : '#ffffff',
                accentVein: bothOnline ? 'rgba(253, 224, 128, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                heartGrad: ['rgba(255, 255, 255, 0.96)', 'rgba(186, 230, 253, 0.88)', 'rgba(56, 189, 248, 0.78)'],
                heartOutline: bothOnline ? 'rgba(253, 224, 128, 0.78)' : 'rgba(125, 211, 252, 0.76)',
                heartFacet: 'rgba(255, 255, 255, 0.64)',
                dotCore: 'rgba(255, 255, 255, 0.96)',
                dotMid: 'rgba(186, 230, 253, 0.74)',
                dotHalo: 'rgba(56, 189, 248, 0.26)',
                dotSpark: 'rgba(255, 255, 255, 0.78)',
                bokeh: [
                    { inner: 'rgba(224, 242, 254, 0.30)', mid: 'rgba(125, 211, 252, 0.16)', outer: 'rgba(56, 189, 248, 0)', ring: 'rgba(186, 230, 253, 0.24)' },
                    { inner: bothOnline ? 'rgba(253, 224, 128, 0.26)' : 'rgba(165, 180, 252, 0.26)', mid: bothOnline ? 'rgba(251, 191, 36, 0.12)' : 'rgba(129, 140, 248, 0.12)', outer: 'rgba(129, 140, 248, 0)', ring: bothOnline ? 'rgba(254, 240, 138, 0.22)' : 'rgba(199, 210, 254, 0.20)' }
                ],
                dust: [
                    { core: '#ffffff', mid: 'rgba(186, 230, 253, 0.84)', outer: 'rgba(56, 189, 248, 0.24)', ray: 'rgba(255, 255, 255, 0.80)' },
                    { core: '#fffdf6', mid: bothOnline ? 'rgba(253, 224, 128, 0.90)' : 'rgba(199, 210, 254, 0.80)', outer: bothOnline ? 'rgba(251, 191, 36, 0.24)' : 'rgba(129, 140, 248, 0.22)', ray: bothOnline ? 'rgba(254, 243, 199, 0.86)' : 'rgba(224, 231, 255, 0.76)' },
                    { core: '#ffffff', mid: 'rgba(125, 211, 252, 0.82)', outer: 'rgba(14, 165, 233, 0.22)', ray: 'rgba(224, 242, 254, 0.78)' }
                ],
                rippleStroke: bothOnline ? 'rgba(253, 214, 138, 0.56)' : 'rgba(125, 211, 252, 0.54)',
                rippleFill: bothOnline ? 'rgba(251, 191, 36, 0.15)' : 'rgba(56, 189, 248, 0.15)'
            };
        }
        return {
            isDark: false,
            bothOnline: Boolean(bothOnline),
            ambientHalo: 'rgba(14, 148, 224, 0.22)',
            ambientHaloMid: 'rgba(56, 189, 248, 0.09)',
            glowStroke: 'rgba(14, 148, 224, 0.40)',
            glowStrokeSoft: 'rgba(14, 148, 224, 0.34)',
            bodyCore: 'rgba(255, 255, 255, 0.98)',
            bodyMid: 'rgba(224, 242, 254, 0.96)',
            bodyEdge: 'rgba(186, 230, 253, 0.92)',
            vein: 'rgba(2, 132, 199, 0.52)',
            hexFill: 'rgba(224, 242, 254, 0.94)',
            accentGlow: bothOnline ? 'rgba(245, 158, 11, 0.40)' : 'rgba(14, 148, 224, 0.38)',
            accentCore: bothOnline ? '#fef3c7' : '#ffffff',
            accentVein: bothOnline ? 'rgba(217, 119, 6, 0.54)' : 'rgba(2, 132, 199, 0.52)',
            heartGrad: ['rgba(255, 255, 255, 0.96)', 'rgba(208, 240, 255, 0.94)', 'rgba(125, 211, 252, 0.88)'],
            heartOutline: bothOnline ? 'rgba(245, 166, 48, 0.52)' : 'rgba(14, 148, 224, 0.42)',
            heartFacet: 'rgba(2, 132, 199, 0.44)',
            dotCore: 'rgba(255, 255, 255, 0.98)',
            dotMid: 'rgba(208, 238, 255, 0.92)',
            dotHalo: 'rgba(14, 148, 224, 0.36)',
            dotSpark: 'rgba(2, 132, 199, 0.36)',
            bokeh: [
                { inner: 'rgba(56, 189, 248, 0.28)', mid: 'rgba(125, 211, 252, 0.16)', outer: 'rgba(186, 230, 253, 0)', ring: 'rgba(14, 148, 224, 0.24)' },
                { inner: bothOnline ? 'rgba(245, 176, 62, 0.28)' : 'rgba(129, 140, 248, 0.26)', mid: bothOnline ? 'rgba(253, 214, 130, 0.14)' : 'rgba(165, 180, 252, 0.14)', outer: 'rgba(165, 180, 252, 0)', ring: bothOnline ? 'rgba(245, 158, 11, 0.22)' : 'rgba(99, 102, 241, 0.20)' }
            ],
            dust: [
                { core: '#ffffff', mid: 'rgba(14, 165, 233, 0.78)', outer: 'rgba(2, 132, 199, 0.20)', ray: 'rgba(2, 132, 199, 0.62)' },
                { core: '#fffdf4', mid: bothOnline ? 'rgba(245, 158, 11, 0.84)' : 'rgba(99, 102, 241, 0.76)', outer: bothOnline ? 'rgba(245, 158, 11, 0.22)' : 'rgba(99, 102, 241, 0.18)', ray: bothOnline ? 'rgba(217, 119, 6, 0.66)' : 'rgba(79, 70, 229, 0.58)' },
                { core: '#ffffff', mid: 'rgba(56, 189, 248, 0.78)', outer: 'rgba(14, 148, 224, 0.20)', ray: 'rgba(14, 148, 224, 0.60)' }
            ],
            rippleStroke: bothOnline ? 'rgba(245, 158, 11, 0.52)' : 'rgba(2, 132, 199, 0.48)',
            rippleFill: bothOnline ? 'rgba(251, 191, 36, 0.15)' : 'rgba(56, 189, 248, 0.16)'
        };
    }

    function drawWinterAmbientBloom(c, palette, radius = 52) {
        const bg = c.createRadialGradient(0, 0, 2, 0, 0, radius);
        bg.addColorStop(0, palette.ambientHalo);
        bg.addColorStop(0.55, palette.ambientHaloMid);
        bg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = bg;
        c.beginPath();
        c.arc(0, 0, radius, 0, Math.PI * 2);
        c.fill();
    }

    function createCrystalRadialGrad(c, palette, radius = 46) {
        const grad = c.createRadialGradient(0, 0, 1, 0, 0, radius);
        grad.addColorStop(0, palette.bodyCore);
        grad.addColorStop(0.58, palette.bodyMid);
        grad.addColorStop(1, palette.bodyEdge);
        return grad;
    }

    function traceHexagonPath(c, radius) {
        c.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3 - Math.PI / 2;
            const x = Math.cos(a) * radius;
            const y = Math.sin(a) * radius;
            if (i === 0) c.moveTo(x, y);
            else c.lineTo(x, y);
        }
        c.closePath();
    }

    function strokeCrystalThreePass(c, tracePath, palette, widths, useAccent = false) {
        c.lineCap = 'round';
        c.lineJoin = 'round';

        // Pass 1：底层折射蓝晕（浅色防隐身 / 深色霜蓝荧光外晕）
        tracePath(c);
        c.strokeStyle = useAccent ? palette.accentGlow : palette.glowStroke;
        c.lineWidth = widths.halo;
        c.stroke();

        // Pass 2：剔透冰白主体
        tracePath(c);
        c.strokeStyle = createCrystalRadialGrad(c, palette, 46);
        c.lineWidth = widths.body;
        c.stroke();

        // Pass 3：天蓝晶体主脉（浅色晶莹折光 / 深色纯白亮核）
        tracePath(c);
        c.strokeStyle = useAccent ? palette.accentVein : palette.vein;
        c.lineWidth = widths.vein;
        c.stroke();
    }

    function drawSoftSnowPellet(c, cx, cy, r, palette) {
        const grad = c.createRadialGradient(cx - r * 0.14, cy - r * 0.14, r * 0.08, cx, cy, r);
        if (palette.isDark) {
            grad.addColorStop(0, palette.dotCore);
            grad.addColorStop(0.36, palette.bodyMid);
            grad.addColorStop(0.62, palette.dotMid);
            grad.addColorStop(0.84, palette.dotHalo);
            grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        } else {
            // 浅色模式：雪白绵核过渡至冰川蓝柔和边缘晕，在浅蓝底与纯白卡片上都清晰温润
            grad.addColorStop(0, palette.dotCore);
            grad.addColorStop(0.38, palette.bodyMid);
            grad.addColorStop(0.64, palette.dotMid);
            grad.addColorStop(0.80, palette.dotHalo);
            grad.addColorStop(0.92, 'rgba(56, 189, 248, 0.12)');
            grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        }
        c.fillStyle = grad;
        c.beginPath();
        c.arc(cx, cy, r, 0, Math.PI * 2);
        c.fill();

        // 微弱内晶芒与高光点
        const sparkR = r * 0.34;
        c.strokeStyle = palette.dotSpark;
        c.lineWidth = Math.max(0.9, r * 0.055);
        c.lineCap = 'round';
        c.beginPath();
        for (let k = 0; k < 3; k++) {
            const a = (k * Math.PI) / 3;
            c.moveTo(cx - Math.cos(a) * sparkR, cy - Math.sin(a) * sparkR);
            c.lineTo(cx + Math.cos(a) * sparkR, cy + Math.sin(a) * sparkR);
        }
        c.stroke();

        c.fillStyle = 'rgba(255, 255, 255, 0.92)';
        c.beginPath();
        c.arc(cx - r * 0.18, cy - r * 0.18, Math.max(1.5, r * 0.14), 0, Math.PI * 2);
        c.fill();
    }

    function drawWinterAtlas(_ctx, drawSlot, palette) {
        // Row 0, Col 0：经典六瓣冰晶雪花（6 主枝 + 两级对称 V 形分枝 + 中心六边形冰核）
        drawSlot(0, 0, (c) => {
            drawWinterAmbientBloom(c, palette, 52);
            const traceClassicDendrite = (ctx2) => {
                ctx2.beginPath();
                for (let k = 0; k < 6; k++) {
                    const a = (k * Math.PI) / 3 - Math.PI / 2;
                    const ca = Math.cos(a);
                    const sa = Math.sin(a);
                    const px = -sa;
                    const py = ca;

                    // 主枝
                    ctx2.moveTo(ca * 7, sa * 7);
                    ctx2.lineTo(ca * 45, sa * 45);

                    // 第一级 V 形分枝
                    const b1x = ca * 18;
                    const b1y = sa * 18;
                    ctx2.moveTo(b1x, b1y);
                    ctx2.lineTo(b1x + ca * 8.2 + px * 10.6, b1y + sa * 8.2 + py * 10.6);
                    ctx2.moveTo(b1x, b1y);
                    ctx2.lineTo(b1x + ca * 8.2 - px * 10.6, b1y + sa * 8.2 - py * 10.6);

                    // 第二级 V 形分枝
                    const b2x = ca * 31;
                    const b2y = sa * 31;
                    ctx2.moveTo(b2x, b2y);
                    ctx2.lineTo(b2x + ca * 6.5 + px * 8.2, b2y + sa * 6.5 + py * 8.2);
                    ctx2.moveTo(b2x, b2y);
                    ctx2.lineTo(b2x + ca * 6.5 - px * 8.2, b2y + sa * 6.5 - py * 8.2);

                    // 末端细叉
                    const b3x = ca * 40;
                    const b3y = sa * 40;
                    ctx2.moveTo(b3x, b3y);
                    ctx2.lineTo(b3x + ca * 3.8 + px * 4.0, b3y + sa * 3.8 + py * 4.0);
                    ctx2.moveTo(b3x, b3y);
                    ctx2.lineTo(b3x + ca * 3.8 - px * 4.0, b3y + sa * 3.8 - py * 4.0);
                }
            };
            strokeCrystalThreePass(c, traceClassicDendrite, palette, { halo: 7.6, body: 4.0, vein: 1.55 });

            // 中心六边形冰核
            traceHexagonPath(c, 8.6);
            c.fillStyle = palette.hexFill;
            c.fill();
            c.strokeStyle = palette.glowStroke;
            c.lineWidth = 2.6;
            c.stroke();
            c.strokeStyle = palette.vein;
            c.lineWidth = 1.1;
            c.stroke();

            c.fillStyle = '#ffffff';
            c.beginPath();
            c.arc(0, 0, 2.6, 0, Math.PI * 2);
            c.fill();
        });

        // Row 0, Col 1：星芒蕾丝雪花（6 主枝 + 菱形冰晶尖端 + 六角内环连线）
        drawSlot(1, 0, (c) => {
            drawWinterAmbientBloom(c, palette, 52);
            const traceLaceSkeleton = (ctx2) => {
                ctx2.beginPath();
                for (let k = 0; k < 6; k++) {
                    const a = (k * Math.PI) / 3 - Math.PI / 2;
                    ctx2.moveTo(0, 0);
                    ctx2.lineTo(Math.cos(a) * 44, Math.sin(a) * 44);
                }
                // 双层六角蕾丝内环
                for (let ring = 0; ring < 2; ring++) {
                    const rr = ring === 0 ? 15 : 26;
                    for (let k = 0; k < 6; k++) {
                        const a0 = (k * Math.PI) / 3 - Math.PI / 2;
                        const a1 = ((k + 1) * Math.PI) / 3 - Math.PI / 2;
                        ctx2.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
                        ctx2.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr);
                    }
                }
            };
            strokeCrystalThreePass(c, traceLaceSkeleton, palette, { halo: 6.4, body: 3.3, vein: 1.35 });

            // 6 枚菱形冰晶尖端 + 6 枚交错内角小菱晶
            const bodyGrad = createCrystalRadialGrad(c, palette, 46);
            for (let k = 0; k < 6; k++) {
                c.save();
                c.rotate((k * Math.PI) / 3);

                // 外尖端大菱形冰晶
                c.beginPath();
                c.moveTo(0, -28);
                c.lineTo(-6.2, -37.2);
                c.lineTo(0, -46.5);
                c.lineTo(6.2, -37.2);
                c.closePath();
                c.strokeStyle = palette.glowStroke;
                c.lineWidth = 3.2;
                c.stroke();
                c.fillStyle = bodyGrad;
                c.fill();
                c.strokeStyle = palette.vein;
                c.lineWidth = 1.1;
                c.stroke();

                // 30° 交错小星晶
                c.rotate(Math.PI / 6);
                c.beginPath();
                c.moveTo(0, -14.5);
                c.lineTo(-3.4, -19.5);
                c.lineTo(0, -25.2);
                c.lineTo(3.4, -19.5);
                c.closePath();
                c.strokeStyle = palette.glowStrokeSoft;
                c.lineWidth = 2.4;
                c.stroke();
                c.fillStyle = palette.hexFill;
                c.fill();
                c.restore();
            }

            // 中心亮核
            traceHexagonPath(c, 6.2);
            c.fillStyle = palette.bodyCore;
            c.fill();
            c.strokeStyle = palette.vein;
            c.lineWidth = 1.1;
            c.stroke();
        });

        // Row 0, Col 2：纤巧霜晶雪花（细雅六角分枝 + 末端微珠冰点，同频在线渗入暖金星辉）
        drawSlot(2, 0, (c) => {
            drawWinterAmbientBloom(c, palette, 50);
            const useAccent = palette.bothOnline;
            const traceDelicateFrost = (ctx2) => {
                ctx2.beginPath();
                for (let k = 0; k < 6; k++) {
                    const a = (k * Math.PI) / 3 - Math.PI / 2;
                    const ca = Math.cos(a);
                    const sa = Math.sin(a);
                    const px = -sa;
                    const py = ca;

                    ctx2.moveTo(ca * 5, sa * 5);
                    ctx2.lineTo(ca * 42, sa * 42);

                    const mx = ca * 23;
                    const my = sa * 23;
                    ctx2.moveTo(mx, my);
                    ctx2.lineTo(mx + ca * 6.8 + px * 9.2, my + sa * 6.8 + py * 9.2);
                    ctx2.moveTo(mx, my);
                    ctx2.lineTo(mx + ca * 6.8 - px * 9.2, my + sa * 6.8 - py * 9.2);
                }
                // 纤细内六角环
                for (let k = 0; k < 6; k++) {
                    const a0 = (k * Math.PI) / 3 - Math.PI / 2;
                    const a1 = ((k + 1) * Math.PI) / 3 - Math.PI / 2;
                    ctx2.moveTo(Math.cos(a0) * 12, Math.sin(a0) * 12);
                    ctx2.lineTo(Math.cos(a1) * 12, Math.sin(a1) * 12);
                }
            };
            strokeCrystalThreePass(c, traceDelicateFrost, palette, { halo: 6.2, body: 3.1, vein: 1.3 }, useAccent);

            // 末端与侧枝微珠冰点
            for (let k = 0; k < 6; k++) {
                const a = (k * Math.PI) / 3 - Math.PI / 2;
                const ca = Math.cos(a);
                const sa = Math.sin(a);
                const px = -sa;
                const py = ca;

                const tipX = ca * 44;
                const tipY = sa * 44;
                c.beginPath();
                c.arc(tipX, tipY, 4.0, 0, Math.PI * 2);
                c.fillStyle = useAccent ? palette.accentGlow : palette.glowStroke;
                c.fill();
                c.beginPath();
                c.arc(tipX, tipY, 2.4, 0, Math.PI * 2);
                c.fillStyle = useAccent ? palette.accentCore : '#ffffff';
                c.fill();

                const mx = ca * 23;
                const my = sa * 23;
                for (let dir = -1; dir <= 1; dir += 2) {
                    const bx = mx + ca * 6.8 + px * 9.2 * dir;
                    const by = my + sa * 6.8 + py * 9.2 * dir;
                    c.beginPath();
                    c.arc(bx, by, 2.8, 0, Math.PI * 2);
                    c.fillStyle = palette.glowStrokeSoft;
                    c.fill();
                    c.beginPath();
                    c.arc(bx, by, 1.6, 0, Math.PI * 2);
                    c.fillStyle = '#ffffff';
                    c.fill();
                }
            }

            c.beginPath();
            c.arc(0, 0, 5.2, 0, Math.PI * 2);
            c.fillStyle = useAccent ? palette.accentGlow : palette.glowStroke;
            c.fill();
            c.beginPath();
            c.arc(0, 0, 3.2, 0, Math.PI * 2);
            c.fillStyle = useAccent ? palette.accentCore : '#ffffff';
            c.fill();
        });

        // Row 0, Col 3：饱满六瓣绒雪团 / 冰晶花簇（柔润多层雪絮，视觉层次丰富）
        drawSlot(3, 0, (c) => {
            drawWinterAmbientBloom(c, palette, 54);
            const petalGrad = createCrystalRadialGrad(c, palette, 42);
            for (let k = 0; k < 6; k++) {
                c.save();
                c.rotate((k * Math.PI) / 3);
                c.beginPath();
                c.moveTo(0, -3);
                c.bezierCurveTo(-13.5, -13, -13.5, -31, 0, -41.5);
                c.bezierCurveTo(13.5, -31, 13.5, -13, 0, -3);
                c.closePath();

                c.strokeStyle = palette.glowStrokeSoft;
                c.lineWidth = 4.2;
                c.stroke();
                c.fillStyle = petalGrad;
                c.fill();

                // 花瓣内部冰晶棱脉
                c.beginPath();
                c.moveTo(0, -6);
                c.lineTo(0, -35);
                c.moveTo(0, -18);
                c.lineTo(-5.2, -24.5);
                c.moveTo(0, -18);
                c.lineTo(5.2, -24.5);
                c.strokeStyle = palette.vein;
                c.lineWidth = 1.25;
                c.lineCap = 'round';
                c.stroke();
                c.restore();
            }

            // 中心雪蕊冰晶核
            traceHexagonPath(c, 8.2);
            c.fillStyle = palette.bothOnline ? palette.accentCore : palette.bodyCore;
            c.fill();
            c.strokeStyle = palette.bothOnline ? palette.accentVein : palette.vein;
            c.lineWidth = 1.3;
            c.stroke();
            for (let d = 0; d < 6; d++) {
                const a = (d * Math.PI) / 3 + Math.PI / 6;
                c.beginPath();
                c.arc(Math.cos(a) * 11.8, Math.sin(a) * 11.8, 1.7, 0, Math.PI * 2);
                c.fillStyle = palette.bothOnline ? palette.accentCore : '#ffffff';
                c.fill();
            }
        });

        // Row 1, Col 0..1：2 款柔和圆润细雪粒 / 绵雪点
        drawSlot(0, 1, (c) => {
            drawSoftSnowPellet(c, 0, 0, 36, palette);
        });
        drawSlot(1, 1, (c) => {
            drawSoftSnowPellet(c, -10, -6, 26, palette);
            drawSoftSnowPellet(c, 18, 11, 17, palette);
            drawSoftSnowPellet(c, 11, -20, 12, palette);
        });

        // Row 1, Col 2：浪漫冰雪爱心冰晶（冬日冰雕质感透明心形）
        drawSlot(2, 1, (c) => {
            drawWinterAmbientBloom(c, palette, 50);
            const hs = 30;
            const traceHeart = (ctx2) => {
                ctx2.beginPath();
                ctx2.moveTo(0, hs * 0.80);
                ctx2.bezierCurveTo(-hs * 1.28, -hs * 0.20, -hs * 0.84, -hs * 1.18, 0, -hs * 0.42);
                ctx2.bezierCurveTo(hs * 0.84, -hs * 1.18, hs * 1.28, -hs * 0.20, 0, hs * 0.80);
                ctx2.closePath();
            };

            // 外冰川蓝折射晕
            traceHeart(c);
            c.strokeStyle = palette.glowStroke;
            c.lineWidth = 5.2;
            c.lineJoin = 'round';
            c.stroke();

            // 剔透冰雕渐变填充
            const hg = c.createRadialGradient(-hs * 0.22, -hs * 0.28, 2, 0, 0, hs * 1.26);
            hg.addColorStop(0, palette.heartGrad[0]);
            hg.addColorStop(0.55, palette.heartGrad[1]);
            hg.addColorStop(1, palette.heartGrad[2]);
            c.fillStyle = hg;
            c.fill();

            // 精致内冰晶切面棱线
            c.strokeStyle = palette.heartFacet;
            c.lineWidth = 1.2;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(0, -hs * 0.40);
            c.lineTo(0, hs * 0.72);
            c.moveTo(-hs * 0.54, -hs * 0.26);
            c.lineTo(0, hs * 0.14);
            c.lineTo(hs * 0.54, -hs * 0.26);
            c.stroke();

            // 冰晶轮廓描边
            traceHeart(c);
            c.strokeStyle = palette.heartOutline;
            c.lineWidth = 1.6;
            c.stroke();

            // 柔润高光与小星芒
            c.fillStyle = 'rgba(255, 255, 255, 0.62)';
            c.beginPath();
            c.ellipse(-hs * 0.36, -hs * 0.32, hs * 0.19, hs * 0.10, -0.52, 0, Math.PI * 2);
            c.fill();
        });

        // 冰晶微光星尘 / 霜芒（十字 + 斜向微芒星光）
        const drawWinterDustSlot = (col, row, ds) => {
            drawSlot(col, row, (c) => {
                const rad = 42;
                const grad = c.createRadialGradient(0, 0, 0, 0, 0, rad);
                grad.addColorStop(0, ds.core);
                grad.addColorStop(0.18, ds.mid);
                grad.addColorStop(0.48, ds.outer);
                grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                c.fillStyle = grad;
                c.beginPath();
                c.arc(0, 0, rad, 0, Math.PI * 2);
                c.fill();

                // 主十字冰芒
                const drawFourStar = (len, waist, angleOffset) => {
                    c.save();
                    c.rotate(angleOffset);
                    c.beginPath();
                    c.moveTo(0, -len);
                    c.lineTo(waist, -waist);
                    c.lineTo(len, 0);
                    c.lineTo(waist, waist);
                    c.lineTo(0, len);
                    c.lineTo(-waist, waist);
                    c.lineTo(-len, 0);
                    c.lineTo(-waist, -waist);
                    c.closePath();
                    c.fillStyle = ds.ray;
                    c.fill();
                    c.restore();
                };
                drawFourStar(18, 1.9, 0);
                drawFourStar(10.5, 1.3, Math.PI / 4);

                // 中心纯白亮核
                c.fillStyle = '#ffffff';
                c.beginPath();
                c.arc(0, 0, 2.8, 0, Math.PI * 2);
                c.fill();
            });
        };

        // Row 1, Col 3 & Row 2, Col 2..3：3 款冰晶微光星尘 / 霜芒
        drawWinterDustSlot(3, 1, palette.dust[0]);
        drawWinterDustSlot(2, 2, palette.dust[1]);
        drawWinterDustSlot(3, 2, palette.dust[2]);

        // Row 2, Col 0：近景镜头柔焦虚化六角大雪花 (Bokeh Hex Snowflake)
        drawSlot(0, 2, (c) => {
            const bk = palette.bokeh[0];
            const layers = [
                { r: 46, alpha: 0.24 },
                { r: 39, alpha: 0.36 },
                { r: 32, alpha: 0.50 },
                { r: 24, alpha: 0.64 }
            ];
            for (let l = 0; l < layers.length; l++) {
                const rad = layers[l].r;
                const rMid = rad * 0.88;
                const startA = -Math.PI / 2 - Math.PI / 6;
                c.save();
                c.globalAlpha = layers[l].alpha;
                c.beginPath();
                c.moveTo(Math.cos(startA) * rMid, Math.sin(startA) * rMid);
                for (let k = 0; k < 6; k++) {
                    const aVert = (k * Math.PI) / 3 - Math.PI / 2;
                    const aNextMid = aVert + Math.PI / 6;
                    c.quadraticCurveTo(
                        Math.cos(aVert) * rad,
                        Math.sin(aVert) * rad,
                        Math.cos(aNextMid) * rMid,
                        Math.sin(aNextMid) * rMid
                    );
                }
                c.closePath();

                const bg = c.createRadialGradient(0, 0, 2, 0, 0, rad * 1.05);
                bg.addColorStop(0, bk.inner);
                bg.addColorStop(0.58, bk.mid);
                bg.addColorStop(1, bk.outer);
                c.fillStyle = bg;
                c.fill();
                c.restore();
            }
            // 柔焦镜头边缘光环
            c.save();
            c.globalAlpha = 0.55;
            traceHexagonPath(c, 35);
            c.strokeStyle = bk.ring;
            c.lineWidth = 2.6;
            c.stroke();
            c.restore();
        });

        // Row 2, Col 1：近景镜头柔焦虚化圆雪晕 (Bokeh Snow Orb)
        drawSlot(1, 2, (c) => {
            const bk = palette.bokeh[1];
            const layers = [
                { r: 47, alpha: 0.24 },
                { r: 40, alpha: 0.36 },
                { r: 32, alpha: 0.50 },
                { r: 23, alpha: 0.62 }
            ];
            for (let l = 0; l < layers.length; l++) {
                const rad = layers[l].r;
                c.save();
                c.globalAlpha = layers[l].alpha;
                const bg = c.createRadialGradient(0, 0, 2, 0, 0, rad);
                bg.addColorStop(0, bk.inner);
                bg.addColorStop(0.58, bk.mid);
                bg.addColorStop(1, bk.outer);
                c.fillStyle = bg;
                c.beginPath();
                c.arc(0, 0, rad, 0, Math.PI * 2);
                c.fill();
                c.restore();
            }
            // 柔和镜头光斑环
            c.save();
            c.globalAlpha = 0.52;
            c.beginPath();
            c.arc(0, 0, 34, 0, Math.PI * 2);
            c.strokeStyle = bk.ring;
            c.lineWidth = 2.4;
            c.stroke();
            c.restore();
        });
    }

    // ======================================================================
    // 可扩展四季浮屏渲染器注册表 (SEASON_ATLAS_BUILDERS)
    // 后续扩展 summer（夏日萤火/荷风）或 autumn（秋日银杏/红枫）时，仅需在此新增：
    //   summer: {
    //     buildPalette(theme, bothOnline) { ... },
    //     drawAtlas(ctx, drawSlot, palette) { ... },
    //     physics: { windScale, sparkGravity, gustVyBoost, ... },
    //     assignVisual(p, opts) { ... },
    //     pickGustKind() { ... },
    //     assignSparkSlot(sp, opts) { ... }
    //   }
    // 即可自动接入全站 Canvas 图集缓存、物理模拟与季节平滑切换。
    // ======================================================================
    const SEASON_ATLAS_BUILDERS = {
        spring: {
            buildPalette: buildSpringPalette,
            drawAtlas: drawSpringAtlas,
            physics: {
                windScale: 1.0,
                sparkGravity: 0.055,
                gustVyBoost: 1.48,
                gustVxBase: 0.45,
                gustVxSpan: 0.55,
                sparkAngleSpeedSpan: 0.08,
                sparkFlipSpeedBase: 0.05,
                sparkFlipSpeedSpan: 0.04,
                flattenFlip: true
            },
            assignVisual(p, { darkTone, isMobile, forceKind, preservePhase }) {
                const roll = Math.random();
                let kind = forceKind;
                if (!kind) {
                    if (roll < 0.52) kind = 'petal';
                    else if (roll < 0.66) kind = 'twin';
                    else if (roll < 0.76) kind = 'blossom';
                    else if (roll < 0.81) kind = 'heart';
                    else if (roll < 0.90) kind = 'bokeh';
                    else kind = 'dust';
                }
                p.kind = kind;

                if (kind === 'petal') {
                    p.slotCol = Math.floor(Math.random() * 3);
                    p.slotRow = 0;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.20 + Math.random() * 0.11) : (0.23 + Math.random() * 0.14);
                    p.vy = 0.85 + Math.random() * 1.15;
                    p.vx = (Math.random() - 0.5) * 0.45;
                    p.opacity = darkTone ? (0.54 + Math.random() * 0.28) : (0.64 + Math.random() * 0.24);
                } else if (kind === 'twin') {
                    p.slotCol = Math.random() < 0.5 ? 0 : 1;
                    p.slotRow = 1;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.23 + Math.random() * 0.10) : (0.26 + Math.random() * 0.13);
                    p.vy = 0.80 + Math.random() * 1.02;
                    p.vx = (Math.random() - 0.5) * 0.42;
                    p.opacity = darkTone ? (0.52 + Math.random() * 0.26) : (0.62 + Math.random() * 0.22);
                } else if (kind === 'blossom') {
                    p.slotCol = 3;
                    p.slotRow = 0;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.20 + Math.random() * 0.10) : (0.24 + Math.random() * 0.12);
                    p.vy = 0.74 + Math.random() * 0.94;
                    p.vx = (Math.random() - 0.5) * 0.38;
                    p.opacity = darkTone ? (0.54 + Math.random() * 0.26) : (0.62 + Math.random() * 0.24);
                } else if (kind === 'heart') {
                    p.slotCol = 2;
                    p.slotRow = 1;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.18 + Math.random() * 0.08) : (0.21 + Math.random() * 0.10);
                    p.vy = 0.78 + Math.random() * 0.96;
                    p.vx = (Math.random() - 0.5) * 0.4;
                    p.opacity = darkTone ? (0.52 + Math.random() * 0.24) : (0.60 + Math.random() * 0.22);
                } else if (kind === 'bokeh') {
                    // 近景镜头柔焦虚化大花瓣（薄纱低透明度，飘过卡片前方拉出电影景深）
                    p.slotCol = Math.random() < 0.62 ? 0 : 1;
                    p.slotRow = 2;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.42 + Math.random() * 0.22) : (0.54 + Math.random() * 0.30);
                    p.vy = 1.18 + Math.random() * 1.25;
                    p.vx = (Math.random() - 0.5) * 0.55;
                    p.opacity = darkTone ? (0.30 + Math.random() * 0.16) : (0.36 + Math.random() * 0.18);
                } else {
                    // 细腻微光星尘
                    const dPick = Math.random();
                    if (dPick < 0.34) { p.slotCol = 3; p.slotRow = 1; }
                    else if (dPick < 0.68) { p.slotCol = 2; p.slotRow = 2; }
                    else { p.slotCol = 3; p.slotRow = 2; }
                    p.isAdditive = true;
                    p.size = isMobile ? (0.15 + Math.random() * 0.10) : (0.18 + Math.random() * 0.12);
                    p.vy = -(0.16 + Math.random() * 0.28);
                    p.vx = (Math.random() - 0.5) * 0.26;
                    p.opacity = darkTone ? (0.46 + Math.random() * 0.38) : (0.42 + Math.random() * 0.32);
                }

                if (!preservePhase) {
                    p.angle = Math.random() * Math.PI * 2;
                    p.flip = Math.random() * Math.PI * 2;
                    p.sway = Math.random() * Math.PI * 2;
                }
                p.angleSpeed = (Math.random() - 0.5) * (kind === 'bokeh' ? 0.015 : 0.028);
                p.flipSpeed = 0.018 + Math.random() * 0.032;
                p.swaySpeed = 0.016 + Math.random() * 0.024;
                p.swayAmp = kind === 'dust' ? (0.24 + Math.random() * 0.26) : (0.55 + Math.random() * 0.78);
            },
            pickGustKind() {
                const r = Math.random();
                return r < 0.60 ? 'petal' : (r < 0.78 ? 'twin' : (r < 0.90 ? 'blossom' : 'heart'));
            },
            assignSparkSlot(sp, { isMobile, isMain }) {
                sp.noBreath = false;
                if (isMain) {
                    const pType = Math.random();
                    if (pType < 0.65) {
                        sp.slotCol = Math.floor(Math.random() * 3);
                        sp.slotRow = 0;
                    } else if (pType < 0.85) {
                        sp.slotCol = 3;
                        sp.slotRow = 0;
                    } else {
                        sp.slotCol = 2;
                        sp.slotRow = 1;
                    }
                    sp.size = isMobile ? (0.18 + Math.random() * 0.09) : (0.21 + Math.random() * 0.10);
                    sp.isAdditive = false;
                } else {
                    sp.slotCol = Math.random() < 0.5 ? 2 : 3;
                    sp.slotRow = 2;
                    sp.size = 0.14 + Math.random() * 0.10;
                    sp.isAdditive = true;
                }
            }
        },
        winter: {
            buildPalette: buildWinterPalette,
            drawAtlas: drawWinterAtlas,
            physics: {
                windScale: 0.68,
                sparkGravity: 0.036,
                gustVyBoost: 1.38,
                gustVxBase: 0.32,
                gustVxSpan: 0.42,
                sparkAngleSpeedSpan: 0.042,
                sparkFlipSpeedBase: 0.024,
                sparkFlipSpeedSpan: 0.024,
                flattenFlip: false
            },
            assignVisual(p, { darkTone, isMobile, forceKind, preservePhase }) {
                const roll = Math.random();
                let kind = forceKind;
                if (!kind) {
                    if (roll < 0.44) kind = 'flake';
                    else if (roll < 0.64) kind = 'snowdot';
                    else if (roll < 0.76) kind = 'rosette';
                    else if (roll < 0.81) kind = 'heart';
                    else if (roll < 0.90) kind = 'bokeh';
                    else kind = 'dust';
                }
                p.kind = kind;

                if (kind === 'flake') {
                    p.slotCol = Math.floor(Math.random() * 3);
                    p.slotRow = 0;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.21 + Math.random() * 0.12) : (0.24 + Math.random() * 0.15);
                    p.vy = 0.56 + Math.random() * 0.72;
                    p.vx = (Math.random() - 0.5) * 0.34;
                    p.opacity = darkTone ? (0.62 + Math.random() * 0.28) : (0.68 + Math.random() * 0.24);
                } else if (kind === 'snowdot') {
                    p.slotCol = Math.random() < 0.58 ? 0 : 1;
                    p.slotRow = 1;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.15 + Math.random() * 0.10) : (0.17 + Math.random() * 0.12);
                    p.vy = 0.46 + Math.random() * 0.62;
                    p.vx = (Math.random() - 0.5) * 0.30;
                    p.opacity = darkTone ? (0.58 + Math.random() * 0.30) : (0.66 + Math.random() * 0.24);
                } else if (kind === 'rosette') {
                    p.slotCol = 3;
                    p.slotRow = 0;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.22 + Math.random() * 0.10) : (0.25 + Math.random() * 0.13);
                    p.vy = 0.52 + Math.random() * 0.66;
                    p.vx = (Math.random() - 0.5) * 0.32;
                    p.opacity = darkTone ? (0.60 + Math.random() * 0.28) : (0.66 + Math.random() * 0.22);
                } else if (kind === 'heart') {
                    p.slotCol = 2;
                    p.slotRow = 1;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.19 + Math.random() * 0.08) : (0.22 + Math.random() * 0.10);
                    p.vy = 0.54 + Math.random() * 0.64;
                    p.vx = (Math.random() - 0.5) * 0.32;
                    p.opacity = darkTone ? (0.58 + Math.random() * 0.26) : (0.64 + Math.random() * 0.22);
                } else if (kind === 'bokeh') {
                    // 近景镜头柔焦虚化大雪花（轻盈通透，不遮挡文字）
                    p.slotCol = Math.random() < 0.58 ? 0 : 1;
                    p.slotRow = 2;
                    p.isAdditive = false;
                    p.size = isMobile ? (0.42 + Math.random() * 0.22) : (0.52 + Math.random() * 0.30);
                    p.vy = 0.86 + Math.random() * 0.92;
                    p.vx = (Math.random() - 0.5) * 0.42;
                    p.opacity = darkTone ? (0.30 + Math.random() * 0.16) : (0.36 + Math.random() * 0.18);
                } else {
                    // 冰晶微光星尘 / 霜芒
                    const dPick = Math.random();
                    if (dPick < 0.34) { p.slotCol = 3; p.slotRow = 1; }
                    else if (dPick < 0.68) { p.slotCol = 2; p.slotRow = 2; }
                    else { p.slotCol = 3; p.slotRow = 2; }
                    p.isAdditive = true;
                    p.size = isMobile ? (0.15 + Math.random() * 0.10) : (0.18 + Math.random() * 0.12);
                    p.vy = -(0.12 + Math.random() * 0.22);
                    p.vx = (Math.random() - 0.5) * 0.22;
                    p.opacity = darkTone ? (0.50 + Math.random() * 0.38) : (0.48 + Math.random() * 0.34);
                }

                if (!preservePhase) {
                    p.angle = Math.random() * Math.PI * 2;
                    p.flip = Math.random() * Math.PI * 2;
                    p.sway = Math.random() * Math.PI * 2;
                }
                p.angleSpeed = (Math.random() - 0.5) * (kind === 'bokeh' ? 0.008 : (kind === 'snowdot' ? 0.010 : 0.015));
                p.flipSpeed = 0.010 + Math.random() * 0.018;
                p.swaySpeed = 0.013 + Math.random() * 0.018;
                p.swayAmp = kind === 'dust' ? (0.22 + Math.random() * 0.24) : (0.44 + Math.random() * 0.64);
            },
            pickGustKind() {
                const r = Math.random();
                return r < 0.54 ? 'flake' : (r < 0.74 ? 'snowdot' : (r < 0.88 ? 'rosette' : 'heart'));
            },
            assignSparkSlot(sp, { isMobile, isMain }) {
                if (isMain) {
                    const pType = Math.random();
                    if (pType < 0.52) {
                        sp.slotCol = Math.floor(Math.random() * 3);
                        sp.slotRow = 0;
                        sp.noBreath = false;
                    } else if (pType < 0.72) {
                        sp.slotCol = 3;
                        sp.slotRow = 0;
                        sp.noBreath = false;
                    } else if (pType < 0.88) {
                        sp.slotCol = Math.random() < 0.6 ? 0 : 1;
                        sp.slotRow = 1;
                        sp.noBreath = true;
                    } else {
                        sp.slotCol = 2;
                        sp.slotRow = 1;
                        sp.noBreath = false;
                    }
                    sp.size = isMobile ? (0.18 + Math.random() * 0.09) : (0.21 + Math.random() * 0.11);
                    sp.isAdditive = false;
                } else {
                    const dPick = Math.random();
                    if (dPick < 0.34) { sp.slotCol = 3; sp.slotRow = 1; }
                    else if (dPick < 0.68) { sp.slotCol = 2; sp.slotRow = 2; }
                    else { sp.slotCol = 3; sp.slotRow = 2; }
                    sp.size = 0.14 + Math.random() * 0.10;
                    sp.isAdditive = true;
                    sp.noBreath = true;
                }
            }
        }
    };

    function normalizeSeason(season) {
        if (typeof season === 'string' && Object.prototype.hasOwnProperty.call(SEASON_ATLAS_BUILDERS, season)) {
            return season;
        }
        return 'spring';
    }

    function getCurrentSeason() {
        const attr = document.documentElement.getAttribute('data-season');
        return normalizeSeason(attr);
    }

    function getSeasonRenderer(season) {
        return SEASON_ATLAS_BUILDERS[normalizeSeason(season)] || SEASON_ATLAS_BUILDERS.spring;
    }

    // ── 单张离屏 Texture Atlas 预烘焙（按 season + theme + bothOnline 缓存，4×3 共 12 格） ──
    const atlasCache = new Map();

    function getSharedAtlas(theme, bothOnline, season = getCurrentSeason()) {
        const normalizedSeason = normalizeSeason(season);
        const key = `${normalizedSeason}_${theme === 'dark' ? 'dark' : 'light'}_${bothOnline ? '1' : '0'}`;
        if (atlasCache.has(key)) return atlasCache.get(key);

        const renderer = getSeasonRenderer(normalizedSeason);
        const palette = renderer.buildPalette(theme, bothOnline);
        const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(ATLAS_CELL * ATLAS_COLS * dpr);
        canvas.height = Math.round(ATLAS_CELL * ATLAS_ROWS * dpr);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return {
                canvas,
                palette,
                dpr,
                cellPx: Math.round(ATLAS_CELL * dpr),
                season: normalizedSeason,
                renderer
            };
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const drawSlot = (col, row, fn) => {
            ctx.save();
            ctx.translate(col * ATLAS_CELL + ATLAS_CELL * 0.5, row * ATLAS_CELL + ATLAS_CELL * 0.5);
            fn(ctx);
            ctx.restore();
        };

        renderer.drawAtlas(ctx, drawSlot, palette);

        const entry = {
            canvas,
            palette,
            dpr,
            cellPx: Math.round(ATLAS_CELL * dpr),
            season: normalizedSeason,
            renderer
        };
        atlasCache.set(key, entry);
        return entry;
    }

    // ── 通用电影景深浮屏桃花雨控制器工厂（首页 / 登录页 / 个人主页统一复用） ──
    function createAtmosphericCanvasController(canvas, options = {}) {
        const ctx = canvas?.getContext('2d', { alpha: true });
        if (!canvas || !ctx) return null;

        const config = {
            desktopCount: options.desktopCount || 32,
            mobileCount: options.mobileCount || 18,
            lightDesktopCount: options.lightDesktopCount || 10,
            lightMobileCount: options.lightMobileCount || 7,
            enablePointerWind: options.enablePointerWind !== false,
            scrollThrottle: options.scrollThrottle !== false,
            initialRouteActive: Boolean(options.initialRouteActive),
            alwaysDarkTone: Boolean(options.alwaysDarkTone),
            baseWind: typeof options.baseWind === 'number' ? options.baseWind : 0.92
        };

        let width = Math.max(window.innerWidth, 1);
        let height = Math.max(window.innerHeight, 1);
        let isMobile = width < MOBILE_BREAKPOINT;
        let dpr = getCanvasDpr(isMobile);

        let routeActive = config.initialRouteActive;
        const suspendReasons = new Set();
        let ambientMode = getAmbientMode();
        let qualityScale = isLowPowerDevice() ? 0.68 : 1.0;

        let appearance = {
            theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
            season: getCurrentSeason(),
            bothOnline: false
        };
        let atlasEntry = getSharedAtlas(
            config.alwaysDarkTone ? 'dark' : appearance.theme,
            appearance.bothOnline,
            appearance.season
        );

        let rafId = null;
        let lastTimestamp = 0;
        let simTime = 0;
        let resizeTimer = null;
        let isUserScrolling = false;
        let scrollDebounceTimer = null;

        // 帧耗时滑动监控（自动掉帧保护）
        let slowFrameSum = 0;
        let slowFrameCount = 0;
        let degradeStrikes = 0;
        let autoDegradedOff = false;

        // 鼠标拂风交互（节流 ~38Hz）
        const pointer = {
            x: -2000,
            y: -2000,
            vx: 0,
            vy: 0,
            lastX: 0,
            lastY: 0,
            lastTime: 0,
            active: false
        };

        // 常驻桃花雨粒子池 + 一键想你临时加速花雨粒子
        const particles = [];
        const gustPetals = [];
        const MAX_GUST_PETALS = 26;

        // 光学微涟漪对象池
        const MAX_RIPPLES = 8;
        const ripples = Array.from({ length: MAX_RIPPLES }, () => ({
            active: false,
            x: 0,
            y: 0,
            age: 0,
            duration: 0.72,
            maxRadius: 54
        }));

        // 点击散开水彩桃花瓣与微光星屑对象池
        const MAX_SPARKS = 64;
        const sparks = Array.from({ length: MAX_SPARKS }, () => ({
            active: false,
            x: 0,
            y: 0,
            vx: 0,
            vy: 0,
            size: 0.16,
            angle: 0,
            angleSpeed: 0,
            flip: 0,
            flipSpeed: 0,
            life: 0,
            decay: 0.015,
            slotCol: 0,
            slotRow: 0,
            isAdditive: false,
            noBreath: false
        }));

        // 按斜风投影权重均匀注入屏幕顶部与迎风左侧
        function placeWindwardSpawn(p, vy, initSpawn) {
            if (initSpawn) {
                p.x = Math.random() * width;
                p.y = Math.random() * height;
                return;
            }
            const wind = config.baseWind * (atlasEntry.renderer?.physics?.windScale ?? 1);
            const drift = Math.abs(wind) * (height / Math.max(0.7, vy));
            if (wind >= 0.15) {
                const leftWeight = height;
                const topWeight = width + drift;
                if (Math.random() * (leftWeight + topWeight) < leftWeight) {
                    p.x = -24 - Math.random() * 55;
                    p.y = Math.random() * (height + 40) - 20;
                } else {
                    p.x = Math.random() * (width + drift) - drift * 0.65;
                    p.y = -24 - Math.random() * 60;
                }
            } else {
                p.x = Math.random() * (width + 100) - 50;
                p.y = -24 - Math.random() * 60;
            }
        }

        function assignPetalVisual(p, forceKind = null, preservePhase = false) {
            const darkTone = appearance.theme === 'dark' || config.alwaysDarkTone;
            const renderer = atlasEntry.renderer || getSeasonRenderer(appearance.season);
            renderer.assignVisual(p, { darkTone, isMobile, forceKind, preservePhase });
        }

        function resetParticle(p, initSpawn) {
            assignPetalVisual(p);
            if (p.kind === 'dust') {
                p.x = Math.random() * width;
                p.y = initSpawn ? Math.random() * height : height + 24 + Math.random() * 40;
            } else {
                placeWindwardSpawn(p, p.vy, initSpawn);
            }
        }

        function getTargetCount() {
            const isLight = ambientMode === 'light';
            const base = isLight
                ? (isMobile ? config.lightMobileCount : config.lightDesktopCount)
                : (isMobile ? config.mobileCount : config.desktopCount);
            return Math.max(4, Math.round(base * qualityScale));
        }

        function syncPopulation(forceRebuild = false) {
            const target = getTargetCount();
            if (forceRebuild) particles.length = 0;
            while (particles.length < target) {
                const p = {};
                resetParticle(p, true);
                particles.push(p);
            }
            if (particles.length > target) {
                particles.length = target;
            }
        }

        function sizeCanvas() {
            const prevW = width;
            const prevH = height;
            const prevMobile = isMobile;
            width = Math.max(window.innerWidth, 1);
            height = Math.max(window.innerHeight, 1);
            isMobile = width < MOBILE_BREAKPOINT;
            dpr = getCanvasDpr(isMobile);

            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.imageSmoothingEnabled = true;
            if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'low';

            if (prevMobile !== isMobile) {
                syncPopulation(true);
            } else if (prevW > 0 && prevH > 0) {
                const rx = width / prevW;
                const ry = height / prevH;
                for (let i = 0; i < particles.length; i++) {
                    particles[i].x *= rx;
                    particles[i].y *= ry;
                }
            }
            syncPopulation();
        }

        function clearCanvas() {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }

        function shouldRun() {
            return routeActive
                && suspendReasons.size === 0
                && !document.hidden
                && !autoDegradedOff
                && ambientMode !== 'calm'
                && reducedMotionQuery?.matches !== true;
        }

        function stop(keepLastFrame = false) {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            lastTimestamp = 0;
            if (scrollDebounceTimer) {
                clearTimeout(scrollDebounceTimer);
                scrollDebounceTimer = null;
            }
            isUserScrolling = false;
            if (!keepLastFrame) {
                clearCanvas();
            }
        }

        function start() {
            if (rafId !== null || !shouldRun()) return;
            lastTimestamp = 0;
            slowFrameSum = 0;
            slowFrameCount = 0;
            rafId = requestAnimationFrame(loop);
        }

        function reconcile() {
            if (shouldRun()) {
                start();
            } else {
                // 切屏过渡挂起时保留最后一帧画面，由 CSS opacity 柔和淡出，消除第 0ms 花瓣全屏瞬灭闪烁
                const onlySuspendedWhileActive = routeActive
                    && ambientMode !== 'calm'
                    && reducedMotionQuery?.matches !== true
                    && suspendReasons.size > 0;
                stop(onlySuspendedWhileActive);
            }
        }

        // 点击空白处：光学微涟漪 + 8~12 片轻盈散开的水彩桃花瓣与微光星屑
        function spawnRippleAndPetals(x, y, burstCount = 10, optionsOverride = {}) {
            if (!shouldRun()) return;

            if (!optionsOverride.skipRipple) {
                const slot = ripples.find(r => !r.active) || ripples[0];
                slot.active = true;
                slot.x = x;
                slot.y = y;
                slot.age = 0;
                slot.duration = optionsOverride.rippleDuration || 0.72;
                slot.maxRadius = optionsOverride.rippleRadius || (isMobile ? 46 : 58);
            }

            const renderer = atlasEntry.renderer || getSeasonRenderer(appearance.season);
            const physics = renderer.physics;
            const count = Math.min(burstCount, isMobile ? 10 : 14);
            const petalRatio = typeof optionsOverride.petalRatio === 'number' ? optionsOverride.petalRatio : 0.70;
            let spawned = 0;

            for (let i = 0; i < MAX_SPARKS && spawned < count; i++) {
                const sp = sparks[i];
                if (sp.active) continue;

                const angle = (Math.PI * 2 * spawned) / count + (Math.random() - 0.5) * 0.55;
                const speed = (optionsOverride.speedMin || 1.8) + Math.random() * (optionsOverride.speedSpan || 3.8);
                sp.active = true;
                sp.x = x;
                sp.y = y;
                sp.vx = Math.cos(angle) * speed;
                sp.vy = Math.sin(angle) * speed - (optionsOverride.lift || 1.25);
                sp.life = 1.0;
                sp.decay = 0.012 + Math.random() * 0.011;
                sp.angle = Math.random() * Math.PI * 2;
                sp.angleSpeed = (Math.random() - 0.5) * physics.sparkAngleSpeedSpan;
                sp.flip = Math.random() * Math.PI * 2;
                sp.flipSpeed = physics.sparkFlipSpeedBase + Math.random() * physics.sparkFlipSpeedSpan;

                renderer.assignSparkSlot(sp, { isMobile, isMain: Math.random() < petalRatio });
                spawned++;
            }
        }

        // 一键想你呼应：3 处轻柔花瓣涟漪绽放 + 一波自然迎风加速花雨（飘出屏幕自动回收）
        function triggerFlutter() {
            if (!shouldRun()) return;
            const cx = width * 0.5;
            const cy = height * 0.42;

            spawnRippleAndPetals(cx, cy, isMobile ? 8 : 12, {
                rippleRadius: isMobile ? 76 : 108,
                rippleDuration: 1.0,
                speedMin: 2.2,
                speedSpan: 4.4,
                lift: 1.6,
                petalRatio: 0.72
            });
            spawnRippleAndPetals(width * 0.25, height * 0.52, isMobile ? 6 : 9, {
                skipRipple: true,
                speedMin: 2.0,
                speedSpan: 3.6,
                lift: 1.5,
                petalRatio: 0.75
            });
            spawnRippleAndPetals(width * 0.75, height * 0.52, isMobile ? 6 : 9, {
                skipRipple: true,
                speedMin: 2.0,
                speedSpan: 3.6,
                lift: 1.5,
                petalRatio: 0.75
            });

            // 注入一波浪漫迎风加速季节粒子（春季花雨 / 冬季漫天雪晶阵风，随飞出屏幕自动回收）
            const renderer = atlasEntry.renderer || getSeasonRenderer(appearance.season);
            const physics = renderer.physics;
            const extraCount = ambientMode === 'light'
                ? (isMobile ? 6 : 10)
                : (isMobile ? 11 : 18);

            for (let i = 0; i < extraCount && gustPetals.length < MAX_GUST_PETALS; i++) {
                const gp = {};
                assignPetalVisual(gp, renderer.pickGustKind(), false);
                gp.vy *= physics.gustVyBoost;
                gp.vx += physics.gustVxBase + Math.random() * physics.gustVxSpan;
                gp.opacity = Math.min(0.88, gp.opacity + 0.10);
                gp.x = Math.random() * (width + 180) - 120;
                gp.y = -24 - Math.random() * (height * 0.42);
                gustPetals.push(gp);
            }
        }

        function updateSinglePetal(p, step, globalWind, isGust) {
            p.sway += p.swaySpeed * step;
            p.flip += p.flipSpeed * step;
            p.angle += p.angleSpeed * step;

            const osc = Math.sin(p.sway) * p.swayAmp;
            let vx = p.vx + (p.kind === 'dust' ? osc * 0.75 : globalWind + osc);
            let vy = p.vy;

            // 桌面端鼠标轻拂微风
            if (config.enablePointerWind && pointer.active && p.kind !== 'bokeh') {
                const dx = p.x - pointer.x;
                const dy = p.y - pointer.y;
                const distSq = dx * dx + dy * dy;
                const maxR = 175;
                if (distSq < maxR * maxR && distSq > 4) {
                    const dist = Math.sqrt(distSq);
                    const f = (maxR - dist) / maxR;
                    vx += (dx / dist) * f * 3.4 + pointer.vx * 0.16;
                    vy += (dy / dist) * f * 3.4 + pointer.vy * 0.16;
                }
            }

            p.x += vx * step;
            p.y += vy * step;

            if (p.kind === 'dust') {
                return p.y < -36 || p.x < -70 || p.x > width + 70;
            }
            const outY = p.y > height + 72;
            const outX = p.x > width + 110 || p.x < -220;
            if (outY || outX) {
                if (!isGust) resetParticle(p, false);
                return true;
            }
            return false;
        }

        function update(dtSec) {
            simTime += dtSec;
            const step = dtSec * 60;
            const physics = (atlasEntry.renderer || getSeasonRenderer(appearance.season)).physics;
            const globalWind = (config.baseWind + Math.sin(simTime * 0.65) * 0.30 + Math.cos(simTime * 0.28) * 0.18) * physics.windScale;

            for (let i = 0; i < particles.length; i++) {
                const out = updateSinglePetal(particles[i], step, globalWind, false);
                if (out && particles[i].kind === 'dust') {
                    resetParticle(particles[i], false);
                }
            }

            for (let i = gustPetals.length - 1; i >= 0; i--) {
                if (updateSinglePetal(gustPetals[i], step, globalWind * 1.15, true)) {
                    gustPetals.splice(i, 1);
                }
            }

            for (let i = 0; i < MAX_RIPPLES; i++) {
                const r = ripples[i];
                if (!r.active) continue;
                r.age += dtSec;
                if (r.age >= r.duration) r.active = false;
            }

            const drag = Math.pow(0.955, step);
            const sparkGravity = physics.sparkGravity;
            for (let i = 0; i < MAX_SPARKS; i++) {
                const sp = sparks[i];
                if (!sp.active) continue;
                sp.x += sp.vx * step;
                sp.y += sp.vy * step;
                sp.vx *= drag;
                sp.vy *= drag;
                sp.vy += sparkGravity * step; // 轻盈重力沉降
                sp.angle += sp.angleSpeed * step;
                sp.flip += sp.flipSpeed * step;
                sp.life -= sp.decay * step;
                if (sp.life <= 0) sp.active = false;
            }

            if (pointer.active) {
                pointer.vx *= 0.91;
                pointer.vy *= 0.91;
                if (performance.now() - pointer.lastTime > 520) {
                    pointer.active = false;
                }
            }
        }

        function drawParticleSprite(p, atlasImg, cellPx, halfCell, flattenFlip) {
            const cos = Math.cos(p.angle);
            const sin = Math.sin(p.angle);
            let sx = p.size;
            let sy = p.size;
            let alpha = p.opacity;

            if (p.kind === 'dust') {
                const breath = 0.70 + Math.sin(p.sway * 1.8) * 0.30;
                sx *= breath;
                sy *= breath;
                alpha *= (0.62 + 0.38 * breath);
            } else if (flattenFlip) {
                if (p.kind === 'petal' || p.kind === 'twin' || p.kind === 'heart') {
                    const f = Math.sin(p.flip);
                    sx *= (f >= 0 ? Math.max(0.24, f) : Math.min(-0.24, f));
                } else if (p.kind === 'blossom') {
                    const f = 0.62 + Math.abs(Math.sin(p.flip * 0.8)) * 0.38;
                    sx *= f;
                }
            } else if (p.kind === 'flake' || p.kind === 'rosette' || p.kind === 'heart') {
                // 冬季六角雪晶：温和缓慢自转 + 极轻微透视呼吸，避免压成细线破坏雪花几何美感
                sx *= (0.82 + 0.18 * Math.abs(Math.sin(p.flip * 0.5)));
            }

            ctx.globalAlpha = alpha;
            ctx.setTransform(
                cos * sx * dpr,
                sin * sx * dpr,
                -sin * sy * dpr,
                cos * sy * dpr,
                p.x * dpr,
                p.y * dpr
            );
            ctx.drawImage(
                atlasImg,
                p.slotCol * cellPx,
                p.slotRow * cellPx,
                cellPx,
                cellPx,
                -halfCell,
                -halfCell,
                ATLAS_CELL,
                ATLAS_CELL
            );
        }

        function draw() {
            clearCanvas();

            const atlasImg = atlasEntry.canvas;
            const cellPx = atlasEntry.cellPx;
            const halfCell = ATLAS_CELL * 0.5;
            const useAdditive = atlasEntry.palette.isDark;
            const flattenFlip = (atlasEntry.renderer || getSeasonRenderer(appearance.season)).physics.flattenFlip;

            // Pass 1：主季节氛围粒子（春季水彩桃花雨 / 冬季晶莹飘雪，普通混合清晰通透不糊字）
            ctx.globalCompositeOperation = 'source-over';
            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];
                if (useAdditive && p.isAdditive) continue;
                drawParticleSprite(p, atlasImg, cellPx, halfCell, flattenFlip);
            }
            for (let i = 0; i < gustPetals.length; i++) {
                drawParticleSprite(gustPetals[i], atlasImg, cellPx, halfCell, flattenFlip);
            }

            // 点击散开的半透明花瓣 / 冰雪晶花
            for (let i = 0; i < MAX_SPARKS; i++) {
                const sp = sparks[i];
                if (!sp.active || (useAdditive && sp.isAdditive)) continue;
                const cos = Math.cos(sp.angle);
                const sin = Math.sin(sp.angle);
                let flipScale = 1;
                if (!sp.isAdditive) {
                    if (flattenFlip) {
                        const f = Math.sin(sp.flip);
                        flipScale = f >= 0 ? Math.max(0.28, f) : Math.min(-0.28, f);
                    } else if (!sp.noBreath) {
                        flipScale = 0.82 + 0.18 * Math.abs(Math.sin(sp.flip * 0.5));
                    }
                }
                const baseScale = sp.size * (0.48 + 0.52 * sp.life);
                const sx = sp.isAdditive ? baseScale : baseScale * flipScale;
                const sy = baseScale;
                ctx.globalAlpha = Math.max(0, Math.min(0.92, sp.life));
                ctx.setTransform(
                    cos * sx * dpr,
                    sin * sx * dpr,
                    -sin * sy * dpr,
                    cos * sy * dpr,
                    sp.x * dpr,
                    sp.y * dpr
                );
                ctx.drawImage(
                    atlasImg,
                    sp.slotCol * cellPx,
                    sp.slotRow * cellPx,
                    cellPx,
                    cellPx,
                    -halfCell,
                    -halfCell,
                    ATLAS_CELL,
                    ATLAS_CELL
                );
            }

            // Pass 2：深色模式光学叠加微光星尘 / 冰晶霜芒（lighter 真实星光感）
            if (useAdditive) {
                ctx.globalCompositeOperation = 'lighter';
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    if (!p.isAdditive) continue;
                    drawParticleSprite(p, atlasImg, cellPx, halfCell, flattenFlip);
                }
                for (let i = 0; i < MAX_SPARKS; i++) {
                    const sp = sparks[i];
                    if (!sp.active || !sp.isAdditive) continue;
                    const s = sp.size * (0.5 + 0.5 * sp.life);
                    ctx.globalAlpha = Math.max(0, Math.min(1, sp.life));
                    ctx.setTransform(s * dpr, 0, 0, s * dpr, sp.x * dpr, sp.y * dpr);
                    ctx.drawImage(
                        atlasImg,
                        sp.slotCol * cellPx,
                        sp.slotRow * cellPx,
                        cellPx,
                        cellPx,
                        -halfCell,
                        -halfCell,
                        ATLAS_CELL,
                        ATLAS_CELL
                    );
                }
            }

            // Pass 3：点击光学微涟漪环
            let hasRipples = false;
            for (let i = 0; i < MAX_RIPPLES; i++) {
                if (ripples[i].active) { hasRipples = true; break; }
            }
            if (hasRipples) {
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.globalCompositeOperation = useAdditive ? 'lighter' : 'source-over';
                for (let i = 0; i < MAX_RIPPLES; i++) {
                    const r = ripples[i];
                    if (!r.active) continue;
                    const progress = Math.min(1, r.age / r.duration);
                    const eased = 1 - Math.pow(1 - progress, 3);
                    const radius = 6 + eased * r.maxRadius;
                    const alpha = (1 - progress) * (1 - progress);

                    ctx.globalAlpha = alpha;
                    ctx.beginPath();
                    ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
                    ctx.strokeStyle = atlasEntry.palette.rippleStroke;
                    ctx.lineWidth = Math.max(0.6, 1.8 * (1 - progress));
                    ctx.stroke();

                    if (progress < 0.55) {
                        ctx.globalAlpha = alpha * 0.6;
                        ctx.beginPath();
                        ctx.arc(r.x, r.y, radius * 0.52, 0, Math.PI * 2);
                        ctx.fillStyle = atlasEntry.palette.rippleFill;
                        ctx.fill();
                    }
                }
            }

            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
        }

        function loop(timestamp) {
            rafId = null;
            if (!shouldRun()) {
                stop();
                return;
            }

            // 滑动时让位至 ~30fps，平时平稳锁定 <= 60fps
            const minFrameMs = (config.scrollThrottle && isUserScrolling) ? 32 : 14;
            if (lastTimestamp > 0 && timestamp - lastTimestamp < minFrameMs) {
                rafId = requestAnimationFrame(loop);
                return;
            }

            const rawDt = lastTimestamp > 0 ? (timestamp - lastTimestamp) / 1000 : 0.016;
            const dtSec = Math.min(rawDt, MAX_DELTA_SEC);
            lastTimestamp = timestamp;

            // 运行时自适应掉帧保护
            if (!isUserScrolling && rawDt > 0.005 && rawDt < 0.2) {
                slowFrameSum += rawDt;
                slowFrameCount += 1;
                if (slowFrameCount >= 28) {
                    const avgDt = slowFrameSum / slowFrameCount;
                    slowFrameSum = 0;
                    slowFrameCount = 0;
                    if (avgDt > 0.032) {
                        degradeStrikes += 1;
                        if (degradeStrikes === 1 && qualityScale > 0.55) {
                            qualityScale = 0.52;
                            syncPopulation();
                        } else if (degradeStrikes >= 3) {
                            autoDegradedOff = true;
                            stop();
                            return;
                        }
                    } else if (degradeStrikes > 0) {
                        degradeStrikes = 0;
                    }
                }
            }

            update(dtSec);
            draw();

            if (shouldRun()) {
                rafId = requestAnimationFrame(loop);
            }
        }

        let lastMoveMs = 0;
        const onMouseMove = (e) => {
            if (!config.enablePointerWind || !shouldRun() || isMobile) return;
            const now = performance.now();
            if (now - lastMoveMs < 26) return;
            lastMoveMs = now;
            const dt = Math.max(1, now - (pointer.lastTime || now - 16));
            pointer.vx = Math.max(-14, Math.min(14, ((e.clientX - pointer.lastX) / dt) * 9));
            pointer.vy = Math.max(-14, Math.min(14, ((e.clientY - pointer.lastY) / dt) * 9));
            pointer.x = e.clientX;
            pointer.y = e.clientY;
            pointer.lastX = e.clientX;
            pointer.lastY = e.clientY;
            pointer.lastTime = now;
            pointer.active = true;
        };

        const onScroll = () => {
            if (!config.scrollThrottle || !shouldRun()) return;
            isUserScrolling = true;
            clearTimeout(scrollDebounceTimer);
            scrollDebounceTimer = setTimeout(() => {
                isUserScrolling = false;
            }, 140);
        };

        const onResize = () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                sizeCanvas();
                if (shouldRun()) draw();
            }, 160);
        };

        const onVisibilityChange = () => reconcile();
        const onReducedMotionChange = () => reconcile();

        if (config.enablePointerWind) {
            window.addEventListener('mousemove', onMouseMove, { passive: true });
        }
        if (config.scrollThrottle) {
            window.addEventListener('scroll', onScroll, { passive: true });
        }
        window.addEventListener('resize', onResize, { passive: true });
        document.addEventListener('visibilitychange', onVisibilityChange);
        if (typeof reducedMotionQuery?.addEventListener === 'function') {
            reducedMotionQuery.addEventListener('change', onReducedMotionChange);
        } else if (typeof reducedMotionQuery?.addListener === 'function') {
            reducedMotionQuery.addListener(onReducedMotionChange);
        }

        sizeCanvas();
        reconcile();

        return Object.freeze({
            setRouteActive(active) {
                const next = Boolean(active);
                if (routeActive === next) return;
                routeActive = next;
                reconcile();
            },
            setSuspended(suspended, reason = 'default') {
                const key = String(reason || 'default');
                if (suspended) {
                    suspendReasons.add(key);
                } else {
                    suspendReasons.delete(key);
                }
                reconcile();
            },
            setAppearance(next = {}) {
                const nextTheme = next.theme !== undefined
                    ? (next.theme === 'dark' ? 'dark' : 'light')
                    : appearance.theme;
                const nextOnline = next.bothOnline !== undefined
                    ? Boolean(next.bothOnline)
                    : appearance.bothOnline;
                const nextSeason = next.season !== undefined
                    ? normalizeSeason(next.season)
                    : (document.documentElement.hasAttribute('data-season')
                        ? getCurrentSeason()
                        : appearance.season);

                const themeChanged = appearance.theme !== nextTheme;
                const onlineChanged = appearance.bothOnline !== nextOnline;
                const seasonChanged = appearance.season !== nextSeason;
                if (!themeChanged && !onlineChanged && !seasonChanged) return;

                appearance = { theme: nextTheme, season: nextSeason, bothOnline: nextOnline };
                atlasEntry = getSharedAtlas(
                    config.alwaysDarkTone ? 'dark' : appearance.theme,
                    appearance.bothOnline,
                    appearance.season
                );

                // 切换季节时平滑重分配粒子外观属性（保持原有坐标 x/y 不闪烁重排）
                if (seasonChanged) {
                    const renderer = atlasEntry.renderer || getSeasonRenderer(appearance.season);
                    const physics = renderer.physics;
                    for (let i = 0; i < particles.length; i++) {
                        assignPetalVisual(particles[i], null, true);
                    }
                    for (let i = 0; i < gustPetals.length; i++) {
                        const gp = gustPetals[i];
                        assignPetalVisual(gp, renderer.pickGustKind(), true);
                        gp.vy *= physics.gustVyBoost;
                        gp.vx += physics.gustVxBase + Math.random() * physics.gustVxSpan;
                        gp.opacity = Math.min(0.88, gp.opacity + 0.10);
                    }
                }

                if (options.syncResonanceAttr) {
                    if (nextOnline) {
                        document.documentElement.setAttribute('data-resonance', 'online');
                    } else {
                        document.documentElement.removeAttribute('data-resonance');
                    }
                }
                if (shouldRun()) draw();
            },
            setAmbientMode(mode) {
                const normalized = (mode === 'dream' || mode === 'light' || mode === 'calm') ? mode : 'dream';
                ambientMode = normalized;
                if (normalized !== 'calm') {
                    autoDegradedOff = false;
                    degradeStrikes = 0;
                    qualityScale = isLowPowerDevice() ? 0.68 : 1.0;
                    syncPopulation();
                } else {
                    gustPetals.length = 0;
                }
                reconcile();
            },
            createBurst(x, y, count = 10) {
                spawnRippleAndPetals(x, y, count);
            },
            triggerMissYouFlutter() {
                triggerFlutter();
            },
            getMetrics() {
                return {
                    running: rafId !== null,
                    ambientMode,
                    season: appearance.season,
                    particleCount: particles.length,
                    gustCount: gustPetals.length,
                    qualityScale,
                    autoDegradedOff,
                    suspendReasons: Array.from(suspendReasons)
                };
            },
            destroy() {
                stop();
                if (config.enablePointerWind) window.removeEventListener('mousemove', onMouseMove);
                if (config.scrollThrottle) window.removeEventListener('scroll', onScroll);
                window.removeEventListener('resize', onResize);
                document.removeEventListener('visibilitychange', onVisibilityChange);
                if (typeof reducedMotionQuery?.removeEventListener === 'function') {
                    reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
                } else if (typeof reducedMotionQuery?.removeListener === 'function') {
                    reducedMotionQuery.removeListener(onReducedMotionChange);
                }
            }
        });
    }

    window.createAtmosphericCanvasController = createAtmosphericCanvasController;

    // ── 1. 首页电影景深浮屏桃花雨 (#sakura-canvas) ──
    function isInitialHomeLocation() {
        const hash = window.location.hash;
        return !hash || hash === '#' || !hash.startsWith('#/') || hash === '#/' || hash.startsWith('#/?');
    }

    const homeCanvas = document.getElementById('sakura-canvas');
    const homeController = createAtmosphericCanvasController(homeCanvas, {
        desktopCount: 32,
        mobileCount: 18,
        lightDesktopCount: 10,
        lightMobileCount: 7,
        enablePointerWind: true,
        scrollThrottle: true,
        initialRouteActive: isInitialHomeLocation(),
        syncResonanceAttr: true,
        baseWind: 0.92
    });

    if (homeController) {
        window.homeSakuraEffect = homeController;
    }

    // ── 2. 个人主页浮屏景深桃花雨 (#profile-particles-canvas) ──
    let profileController = null;

    function ensureProfileController() {
        if (profileController) return profileController;
        const canvas = document.getElementById('profile-particles-canvas');
        if (!canvas) return null;
        profileController = createAtmosphericCanvasController(canvas, {
            desktopCount: 22,
            mobileCount: 13,
            lightDesktopCount: 8,
            lightMobileCount: 6,
            enablePointerWind: false,
            scrollThrottle: false,
            initialRouteActive: false,
            baseWind: 0.72
        });
        return profileController;
    }

    window.startProfileParticles = function startProfileParticles() {
        const ctrl = ensureProfileController();
        if (!ctrl) return;
        ctrl.setAmbientMode(getAmbientMode());
        ctrl.setAppearance({
            theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
            season: getCurrentSeason(),
            bothOnline: typeof bothOnline !== 'undefined' && Boolean(bothOnline)
        });
        ctrl.setRouteActive(true);
    };

    window.stopProfileParticles = function stopProfileParticles() {
        if (!profileController) return;
        profileController.setRouteActive(false);
    };

    // ── 3. 全站氛围档位、主题与季节广播同步接口 ──
    const extraControllers = new Set();
    window.registerAmbientController = function registerAmbientController(ctrl) {
        if (ctrl) extraControllers.add(ctrl);
        return () => extraControllers.delete(ctrl);
    };

    window.syncAllAmbientEffects = function syncAllAmbientEffects({ mode, theme, season, bothOnline: online } = {}) {
        const targets = [homeController, profileController, ...extraControllers].filter(Boolean);
        targets.forEach(ctrl => {
            if (mode !== undefined) ctrl.setAmbientMode(mode);
            if (theme !== undefined || season !== undefined || online !== undefined) {
                const nextAppearance = {
                    theme: theme !== undefined
                        ? theme
                        : (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'),
                    bothOnline: online !== undefined
                        ? Boolean(online)
                        : (typeof bothOnline !== 'undefined' && Boolean(bothOnline))
                };
                if (season !== undefined) {
                    nextAppearance.season = season;
                } else if (document.documentElement.hasAttribute('data-season')) {
                    nextAppearance.season = getCurrentSeason();
                }
                ctrl.setAppearance(nextAppearance);
            }
        });
    };

    // 切屏过渡期间统一冻结全站 Canvas 动画，避免与 GPU 合成争抢 60/120fps 帧预算
    window.suspendAllAmbientEffects = function suspendAllAmbientEffects(suspended, reason = 'route-transition') {
        const targets = [homeController, profileController, ...extraControllers].filter(Boolean);
        targets.forEach(ctrl => {
            if (typeof ctrl.setSuspended === 'function') {
                ctrl.setSuspended(Boolean(suspended), reason);
            }
        });
    };

    // 向后兼容：保留按需懒加载版 getEmojiSprite（零首屏预热开销）
    const lazyEmojiSpriteMap = {};
    window.getEmojiSprite = function getEmojiSprite(emoji, size = 28) {
        const key = `${emoji}_${size}`;
        if (lazyEmojiSpriteMap[key]) return lazyEmojiSpriteMap[key];
        const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        const canvas = document.createElement('canvas');
        const dim = Math.round((size + 8) * dpr);
        canvas.width = dim;
        canvas.height = dim;
        const c = canvas.getContext('2d');
        if (c) {
            c.setTransform(dpr, 0, 0, dpr, 0, 0);
            c.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji", sans-serif`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(emoji, (size + 8) / 2, (size + 8) / 2);
        }
        lazyEmojiSpriteMap[key] = { canvas, size: size + 8 };
        return lazyEmojiSpriteMap[key];
    };
})();
