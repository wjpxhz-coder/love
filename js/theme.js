
// ==========================================
// 7. 视觉升级模块（昼夜明暗 + 四季可扩展皮肤体系）
// ==========================================

// --- 可扩展季节皮肤注册表（后续接入夏/秋时，仅需将对应项 enabled 设为 true，
//     并在 css/variables.css 补充 [data-season="..."] 令牌及 js/animations.js 注册绘制器） ---
const SEASON_PREFERENCE_KEY = 'season_preference';

const SEASON_REGISTRY = Object.freeze({
    spring: Object.freeze({
        id: 'spring',
        enabled: true,
        name: '春季樱粉',
        shortName: '春季',
        icon: '🌸',
        ornament: '❀',
        themeColor: Object.freeze({ light: '#fff7f9', dark: '#150d1e' }),
        ambientLabels: Object.freeze({
            dream: '🌸 梦幻流光',
            light: '🌬️ 轻盈呼吸',
            calm: '🍃 静谧省电'
        }),
        ambientTip: '梦幻流光呈现饱满景深桃花雨与呼吸极光；轻盈模式保留极光与稀疏微风落花；静谧模式纯静态最省电。',
        themeToast: Object.freeze({
            light: '已切换至晨曦浅色主题 ☀️',
            dark: '已切换至星夜深色主题 🌙'
        })
    }),
    winter: Object.freeze({
        id: 'winter',
        enabled: true,
        name: '冬季冰雪',
        shortName: '冬季',
        icon: '❄️',
        ornament: '❄',
        themeColor: Object.freeze({ light: '#f0f9ff', dark: '#081322' }),
        ambientLabels: Object.freeze({
            dream: '❄️ 梦幻雪景',
            light: '🌬️ 微风疏雪',
            calm: '🧊 静谧省电'
        }),
        ambientTip: '梦幻雪景呈现饱满景深飘雪与冰蓝极光；微风疏雪保留极光与轻盈疏雪；静谧模式纯静态最省电。',
        themeToast: Object.freeze({
            light: '已切换至晴雪浅色主题 ❄️',
            dark: '已切换至极夜深色主题 🌌'
        })
    }),
    summer: Object.freeze({
        id: 'summer',
        enabled: false,
        name: '盛夏晴空',
        shortName: '夏季',
        icon: '🌿',
        ornament: '✦',
        themeColor: Object.freeze({ light: '#f0fdf9', dark: '#071a18' })
    }),
    autumn: Object.freeze({
        id: 'autumn',
        enabled: false,
        name: '金秋枫叶',
        shortName: '秋季',
        icon: '🍁',
        ornament: '❧',
        themeColor: Object.freeze({ light: '#fff8f0', dark: '#1c120b' })
    })
});

function getEnabledSeasonIds() {
    return Object.keys(SEASON_REGISTRY).filter(id => SEASON_REGISTRY[id]?.enabled);
}

function getSeasonConfig(seasonId) {
    const cfg = SEASON_REGISTRY[seasonId];
    return cfg && cfg.enabled ? cfg : SEASON_REGISTRY.spring;
}

function resolveAutoSeason(date = new Date()) {
    const month = date.getMonth() + 1;
    if ((month === 12 || month === 1 || month === 2) && SEASON_REGISTRY.winter?.enabled) {
        return 'winter';
    }
    if (month >= 6 && month <= 8 && SEASON_REGISTRY.summer?.enabled) {
        return 'summer';
    }
    if (month >= 9 && month <= 11 && SEASON_REGISTRY.autumn?.enabled) {
        return 'autumn';
    }
    return 'spring';
}

function normalizeSeasonPreference(raw) {
    if (raw === 'auto') return 'auto';
    if (raw && SEASON_REGISTRY[raw]?.enabled) return raw;
    return 'auto';
}

function getStoredSeasonPreference() {
    try {
        return normalizeSeasonPreference(localStorage.getItem(SEASON_PREFERENCE_KEY));
    } catch (_e) {
        return 'auto';
    }
}

function resolveEffectiveSeason(pref = getStoredSeasonPreference(), date = new Date()) {
    const normalizedPref = normalizeSeasonPreference(pref);
    if (normalizedPref === 'auto') {
        return resolveAutoSeason(date);
    }
    return normalizedPref;
}

function getCurrentSeason() {
    const attr = document.documentElement.getAttribute('data-season');
    if (attr && SEASON_REGISTRY[attr]?.enabled) return attr;
    return resolveEffectiveSeason();
}

function getCurrentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function getThemeMetaColor(theme = getCurrentTheme(), season = getCurrentSeason()) {
    const cfg = getSeasonConfig(season);
    const tone = theme === 'dark' ? 'dark' : 'light';
    return cfg.themeColor?.[tone] || (tone === 'dark' ? '#150d1e' : '#fff7f9');
}

function dispatchAppearanceChange(detail) {
    try {
        window.dispatchEvent(new CustomEvent('appearancechange', { detail }));
    } catch (_e) {}
}

function syncAmbientEffectsAppearance(theme, season) {
    const isBothOnline = typeof bothOnline !== 'undefined' && Boolean(bothOnline);
    const payload = { theme, season, bothOnline: isBothOnline };
    if (typeof window.syncAllAmbientEffects === 'function') {
        window.syncAllAmbientEffects(payload);
    } else {
        window.homeSakuraEffect?.setAppearance?.(payload);
    }
}

function syncSeasonVisualCopy(season = getCurrentSeason(), pref = getStoredSeasonPreference()) {
    const cfg = getSeasonConfig(season);

    // 同步首页分隔符季节小装饰（❀ / ❄）
    const ornamentEl = document.getElementById('header-divider-ornament')
        || document.querySelector('.header-divider i');
    if (ornamentEl && cfg.ornament) {
        ornamentEl.textContent = cfg.ornament;
    }

    // 同步无头像时的季节默认占位图标（保留已有 SVG 徽章，仅补全纯文本占位）
    const seasonalIcons = new Set(Object.values(SEASON_REGISTRY).map(item => item.icon).filter(Boolean));
    document.querySelectorAll('.avatar-placeholder, .profile-avatar-placeholder').forEach(el => {
        if (el.querySelector('svg')) return;
        const text = (el.textContent || '').trim();
        if (seasonalIcons.has(text)) {
            if (typeof window.createIconNode === 'function') {
                el.replaceChildren(window.createIconNode('season-emblem', { size: el.classList.contains('profile-avatar-placeholder') ? 34 : 18 }));
            } else if (cfg.icon) {
                el.textContent = cfg.icon;
            }
        }
    });

    // 同步设置页「浮屏氛围动效」三档文案与图标
    const labels = cfg.ambientLabels || SEASON_REGISTRY.spring.ambientLabels;
    const stripLeadingEmoji = (raw) => String(raw || '').replace(/^[\s\S]*?\s+(?=[\u4e00-\u9fa5])/, '').trim() || String(raw || '');
    const dreamBtn = document.getElementById('ambient-btn-dream');
    const lightBtn = document.getElementById('ambient-btn-light');
    const calmBtn = document.getElementById('ambient-btn-calm');
    if (dreamBtn && labels.dream) {
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(dreamBtn, 'ambient-dream', stripLeadingEmoji(labels.dream), { size: 15 });
        } else {
            dreamBtn.textContent = labels.dream;
        }
    }
    if (lightBtn && labels.light) {
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(lightBtn, 'ambient-breeze', stripLeadingEmoji(labels.light), { size: 15 });
        } else {
            lightBtn.textContent = labels.light;
        }
    }
    if (calmBtn && labels.calm) {
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(calmBtn, 'ambient-calm', stripLeadingEmoji(labels.calm), { size: 15 });
        } else {
            calmBtn.textContent = labels.calm;
        }
    }

    const ambientTip = document.getElementById('ambient-mode-tip');
    if (ambientTip && cfg.ambientTip) {
        ambientTip.textContent = cfg.ambientTip;
    }

    // 同步设置页「季节皮肤」说明提示
    const seasonTip = document.getElementById('season-mode-tip');
    if (seasonTip) {
        const normalizedPref = normalizeSeasonPreference(pref);
        const nowMonth = new Date().getMonth() + 1;
        if (normalizedPref === 'auto') {
            seasonTip.textContent = `当前为 ${nowMonth} 月，已自动启用「${cfg.name}」皮肤（12–2 月为冬季冰雪，其余月份默认春季樱粉）。`;
        } else {
            seasonTip.textContent = `当前已手动固定为「${cfg.name}」皮肤，切换回「随季节自动」即可按月份自动流转。`;
        }
    }
}

// --- 初始化：明暗主题 + 季节皮肤 + 氛围档位 + 专属光标 ---
function initTheme() {
    let savedTheme = null;
    try {
        savedTheme = localStorage.getItem('theme_preference');
    } catch (_e) {}
    const theme = savedTheme === 'dark' ? 'dark' : 'light';
    const seasonPref = getStoredSeasonPreference();
    const season = resolveEffectiveSeason(seasonPref);

    applyAppearance({ theme, season, seasonPref });
    initAmbientMode();
    initCursorStyle();
}

function applyAppearance({ theme = getCurrentTheme(), season = getCurrentSeason(), seasonPref = getStoredSeasonPreference() } = {}) {
    const resolvedTheme = theme === 'dark' ? 'dark' : 'light';
    const normalizedPref = normalizeSeasonPreference(seasonPref);
    const resolvedSeason = (season && SEASON_REGISTRY[season]?.enabled)
        ? season
        : resolveEffectiveSeason(normalizedPref);

    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.setAttribute('data-season', resolvedSeason);
    document.documentElement.setAttribute('data-season-pref', normalizedPref);

    updateThemeIcon(resolvedTheme);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = getThemeMetaColor(resolvedTheme, resolvedSeason);

    syncSeasonVisualCopy(resolvedSeason, normalizedPref);
    syncAmbientEffectsAppearance(resolvedTheme, resolvedSeason);
    dispatchAppearanceChange({
        theme: resolvedTheme,
        season: resolvedSeason,
        seasonPref: normalizedPref
    });
}

function applyTheme(theme) {
    applyAppearance({
        theme,
        season: getCurrentSeason(),
        seasonPref: getStoredSeasonPreference()
    });
}

let activeThemeTransitionToken = 0;

function runSmoothAppearanceChange(applyFn, afterApply) {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (!prefersReduced && typeof document.startViewTransition === 'function' && !document.hidden) {
        const token = ++activeThemeTransitionToken;
        document.documentElement.classList.add('is-theme-transitioning');
        try {
            const vt = document.startViewTransition(() => {
                if (typeof applyFn === 'function') applyFn();
                if (typeof afterApply === 'function') afterApply();
            });
            vt.finished
                .catch(() => {})
                .finally(() => {
                    if (token === activeThemeTransitionToken) {
                        document.documentElement.classList.remove('is-theme-transitioning');
                    }
                });
            return;
        } catch (_err) {
            if (token === activeThemeTransitionToken) {
                document.documentElement.classList.remove('is-theme-transitioning');
            }
        }
    }
    if (typeof applyFn === 'function') applyFn();
    if (typeof afterApply === 'function') afterApply();
}

function runSmoothThemeChange(nextTheme, afterApply) {
    runSmoothAppearanceChange(() => applyTheme(nextTheme), afterApply);
}

function toggleTheme() {
    const current = getCurrentTheme();
    const next = current === 'dark' ? 'light' : 'dark';
    try {
        localStorage.setItem('theme_preference', next);
    } catch (_e) {}
    runSmoothThemeChange(next, () => {
        updateSettingsThemeButtons(next);
    });
}

function updateThemeIcon(theme) {
    const btn = document.getElementById('theme-toggle');
    if (btn) {
        const isDark = theme === 'dark';
        const iconName = isDark ? 'sun' : 'moon';
        const iconOpts = isDark
            ? { tone: 'gold', anim: 'star', extraClass: 'theme-switch-anim' }
            : { anim: 'moon', extraClass: 'theme-switch-anim icon-moon' };
        if (typeof window.renderIconHtml === 'function') {
            btn.innerHTML = window.renderIconHtml(iconName, iconOpts);
        } else {
            btn.innerHTML = `<svg class="k-icon svg-icon theme-switch-anim" aria-hidden="true"><use href="#icon-${iconName}"/></svg>`;
        }
        btn.setAttribute('aria-pressed', String(isDark));
        btn.setAttribute('aria-label', isDark ? '切换到浅色主题' : '切换到深色主题');
    }
}

function updateSettingsThemeButtons(theme) {
    const lightButton = document.getElementById('theme-btn-light');
    const darkButton = document.getElementById('theme-btn-dark');
    if (!lightButton || !darkButton) return;

    const isDark = theme === 'dark';
    lightButton.classList.toggle('active', !isDark);
    darkButton.classList.toggle('active', isDark);
    lightButton.setAttribute('aria-pressed', String(!isDark));
    darkButton.setAttribute('aria-pressed', String(isDark));
}

function setThemeDirect(theme) {
    if (!['light', 'dark'].includes(theme)) return;
    const current = getCurrentTheme();
    try {
        localStorage.setItem('theme_preference', theme);
    } catch (_e) {}
    runSmoothThemeChange(theme, () => {
        updateSettingsThemeButtons(theme);
    });
    if (current !== theme && typeof showToast === 'function') {
        const cfg = getSeasonConfig(getCurrentSeason());
        const toastMsg = cfg.themeToast?.[theme]
            || (theme === 'dark' ? '已切换至星夜深色主题 🌙' : '已切换至晨曦浅色主题 ☀️');
        showToast(toastMsg);
    }
}

function updateSettingsSeasonButtons(pref = getStoredSeasonPreference()) {
    const normalized = normalizeSeasonPreference(pref);
    const buttonMap = {
        auto: document.getElementById('season-btn-auto'),
        spring: document.getElementById('season-btn-spring'),
        winter: document.getElementById('season-btn-winter'),
        summer: document.getElementById('season-btn-summer'),
        autumn: document.getElementById('season-btn-autumn')
    };

    Object.entries(buttonMap).forEach(([key, btn]) => {
        if (!btn) return;
        const isActive = key === normalized;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
    syncSeasonVisualCopy(resolveEffectiveSeason(normalized), normalized);
}

function setSeasonDirect(pref) {
    const normalizedPref = normalizeSeasonPreference(pref);
    const prevPref = normalizeSeasonPreference(
        document.documentElement.getAttribute('data-season-pref') || getStoredSeasonPreference()
    );
    const prevSeason = getCurrentSeason();
    const nextSeason = resolveEffectiveSeason(normalizedPref);

    try {
        localStorage.setItem(SEASON_PREFERENCE_KEY, normalizedPref);
    } catch (_e) {}

    const applyNext = () => {
        applyAppearance({
            theme: getCurrentTheme(),
            season: nextSeason,
            seasonPref: normalizedPref
        });
        updateSettingsSeasonButtons(normalizedPref);
    };

    if (prevSeason !== nextSeason) {
        runSmoothAppearanceChange(applyNext);
    } else {
        applyNext();
    }

    if (prevPref !== normalizedPref && typeof showToast === 'function') {
        const cfg = getSeasonConfig(nextSeason);
        if (normalizedPref === 'auto') {
            showToast(`已开启随季节自动切换（当前：${cfg.name} ${cfg.icon}）`);
        } else {
            showToast(`已切换至${cfg.name}皮肤 ${cfg.icon}`);
        }
    }
}

// --- 专属萌系鼠标样式（樱花奶蛇团 / 草莓奶芙猫爪 / 甜心樱花仙女棒 / 系统默认） ---
const CURSOR_STYLE_MODES = ['snake', 'paw', 'wand', 'system'];

function normalizeCursorStyle(raw) {
    if (raw === 'paw' || raw === 'wand' || raw === 'system') return raw;
    return 'snake';
}

function getStoredCursorStyle() {
    try {
        return normalizeCursorStyle(localStorage.getItem('cursor_preference'));
    } catch (_e) {
        return 'snake';
    }
}

function initCursorStyle() {
    applyCursorStyle(getStoredCursorStyle());
}

function applyCursorStyle(mode) {
    const normalized = normalizeCursorStyle(mode);
    if (normalized === 'snake') {
        document.documentElement.removeAttribute('data-cursor');
    } else {
        document.documentElement.setAttribute('data-cursor', normalized);
    }
    updateSettingsCursorButtons(normalized);
}

function updateSettingsCursorButtons(mode) {
    const normalized = normalizeCursorStyle(mode);
    const buttonMap = {
        snake: document.getElementById('cursor-btn-snake'),
        paw: document.getElementById('cursor-btn-paw'),
        wand: document.getElementById('cursor-btn-wand'),
        system: document.getElementById('cursor-btn-system')
    };

    Object.entries(buttonMap).forEach(([key, btn]) => {
        if (!btn) return;
        const isActive = key === normalized;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
}

function setCursorDirect(mode) {
    if (mode === 'cute') mode = 'snake';
    if (!CURSOR_STYLE_MODES.includes(mode)) return;
    try {
        localStorage.setItem('cursor_preference', mode);
    } catch (_e) {}
    applyCursorStyle(mode);
}

// --- 浮屏氛围动效档位（dream / light / calm） ---
const AMBIENT_MODES = ['dream', 'light', 'calm'];

function getAmbientModeLabel(mode, season = getCurrentSeason()) {
    const cfg = getSeasonConfig(season);
    const labels = cfg.ambientLabels || SEASON_REGISTRY.spring.ambientLabels;
    return labels[mode] || mode;
}

function normalizeAmbientMode(raw) {
    if (raw === 'dream' || raw === 'light' || raw === 'calm') return raw;
    return navigator.connection?.saveData ? 'light' : 'dream';
}

function getStoredAmbientMode() {
    try {
        return normalizeAmbientMode(localStorage.getItem('ambient_preference'));
    } catch (_e) {
        return 'dream';
    }
}

function initAmbientMode() {
    applyAmbientMode(getStoredAmbientMode());
}

function applyAmbientMode(mode) {
    const normalized = normalizeAmbientMode(mode);
    document.documentElement.setAttribute('data-ambient', normalized);
    if (typeof window.syncAllAmbientEffects === 'function') {
        window.syncAllAmbientEffects({ mode: normalized, season: getCurrentSeason() });
    } else {
        window.homeSakuraEffect?.setAmbientMode?.(normalized);
    }
    updateSettingsAmbientButtons(normalized);
}

function updateSettingsAmbientButtons(mode) {
    const normalized = normalizeAmbientMode(mode);
    const buttonMap = {
        dream: document.getElementById('ambient-btn-dream'),
        light: document.getElementById('ambient-btn-light'),
        calm: document.getElementById('ambient-btn-calm')
    };

    Object.entries(buttonMap).forEach(([key, btn]) => {
        if (!btn) return;
        const isActive = key === normalized;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
}

function setAmbientDirect(mode) {
    if (!AMBIENT_MODES.includes(mode)) return;
    try {
        localStorage.setItem('ambient_preference', mode);
    } catch (_e) {}
    applyAmbientMode(mode);
    if (typeof showToast === 'function') {
        showToast(`氛围动效已切换为：${getAmbientModeLabel(mode)}`);
    }
}

window.SEASON_REGISTRY = SEASON_REGISTRY;
window.getEnabledSeasonIds = getEnabledSeasonIds;
window.resolveAutoSeason = resolveAutoSeason;
window.getCurrentSeason = getCurrentSeason;
window.getStoredSeasonPreference = getStoredSeasonPreference;
window.setSeasonDirect = setSeasonDirect;
window.updateSettingsSeasonButtons = updateSettingsSeasonButtons;
