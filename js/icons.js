// ==========================================
// 软萌双色粉彩风 SVG 图标辅助模块
// ==========================================

(function () {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const SAFE_NAME_RE = /^[a-z0-9-]+$/i;

    function normalizeIconName(name) {
        const raw = String(name || '').trim().replace(/^#?icon-/, '');
        return SAFE_NAME_RE.test(raw) ? raw : 'sparkles';
    }

    function buildIconClassList(options = {}) {
        const classes = ['k-icon', 'svg-icon'];
        if (options.tone) {
            const safeTone = String(options.tone).trim();
            if (SAFE_NAME_RE.test(safeTone)) classes.push(`k-icon--${safeTone}`);
        }
        if (options.anim) {
            const safeAnim = String(options.anim).trim();
            if (SAFE_NAME_RE.test(safeAnim)) classes.push(`k-icon--anim-${safeAnim}`);
        }
        if (options.extraClass) {
            String(options.extraClass)
                .split(/\s+/)
                .filter(cls => cls && SAFE_NAME_RE.test(cls))
                .forEach(cls => classes.push(cls));
        }
        if (options.className) {
            String(options.className)
                .split(/\s+/)
                .filter(cls => cls && SAFE_NAME_RE.test(cls))
                .forEach(cls => classes.push(cls));
        }
        return classes;
    }

    function renderIconHtml(name, options = {}) {
        const safeName = normalizeIconName(name);
        const classes = buildIconClassList(options).join(' ');
        const sizePx = Number(options.size);
        const styleAttr = Number.isFinite(sizePx) && sizePx > 0
            ? ` style="--k-icon-size:${sizePx}px;"`
            : '';
        return `<svg class="${classes}"${styleAttr} aria-hidden="true"><use href="#icon-${safeName}"/></svg>`;
    }

    function createIconNode(name, options = {}) {
        const safeName = normalizeIconName(name);
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', buildIconClassList(options).join(' '));
        svg.setAttribute('aria-hidden', 'true');
        const sizePx = Number(options.size);
        if (Number.isFinite(sizePx) && sizePx > 0) {
            svg.style.setProperty('--k-icon-size', `${sizePx}px`);
        }
        const useEl = document.createElementNS(SVG_NS, 'use');
        useEl.setAttribute('href', `#icon-${safeName}`);
        svg.appendChild(useEl);
        return svg;
    }

    function setIconWithText(el, iconName, text, options = {}) {
        if (!el) return el;
        const iconNode = createIconNode(iconName, options);
        const label = String(text ?? '');
        const textNode = document.createTextNode(label);
        if (options.position === 'after') {
            el.replaceChildren(textNode, iconNode);
        } else {
            el.replaceChildren(iconNode, textNode);
        }
        return el;
    }

    window.renderIconHtml = renderIconHtml;
    window.createIconNode = createIconNode;
    window.setIconWithText = setIconWithText;
})();
