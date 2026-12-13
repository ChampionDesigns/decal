export function auditTextFit(options = {}) {
    const scopeTags = options.scopeTags ?? null;
    const scopeHost = options.scopeHost ?? null;
    const vw = innerWidth;
    const vh = innerHeight;
    const SLACK = 1;
    const CONTROLS = 'button, input, select, textarea, a[href], [role="button"], [role="switch"], [role="slider"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"]';

    const composedParent = (node) => {
        if (node.assignedSlot) return node.assignedSlot;
        const parent = node.parentNode;
        if (!parent) return null;
        if (parent.nodeType === 11) return parent.host ?? null;
        return parent;
    };
    const contains = (outer, inner) => {
        for (let n = inner; n; n = composedParent(n)) if (n === outer) return true;
        return false;
    };
    const pathOf = (el) => {
        const parts = [];
        for (let n = el; n && n.nodeType === 1; n = composedParent(n)) {
            if (n.shadowRoot || n === el || n.id) {
                let part = n.localName;
                if (n.id) part += '#' + n.id;
                else if (n.dataset?.row) part += `[data-row="${n.dataset.row}"]`;
                else if (n.getAttribute?.('slot')) part += `[slot="${n.getAttribute('slot')}"]`;
                else if (n.classList?.length) part += '.' + [...n.classList].slice(0, 2).join('.');
                parts.push(part);
            }
            if (n.localName === 'app-root') break;
        }
        return parts.reverse().join(' > ');
    };

    const elements = [];
    const walk = (root) => {
        for (const el of root.querySelectorAll('*')) {
            elements.push(el);
            if (el.shadowRoot) walk(el.shadowRoot);
        }
    };
    let scopeRoots = [document];
    if (scopeHost) scopeRoots = [scopeHost];
    else if (scopeTags) {
        scopeRoots = [];
        const all = [];
        const collect = (root) => {
            for (const el of root.querySelectorAll('*')) {
                all.push(el);
                if (el.shadowRoot) collect(el.shadowRoot);
            }
        };
        collect(document);
        for (const el of all) if (scopeTags.includes(el.localName)) scopeRoots.push(el);
    }
    for (const root of scopeRoots) {
        if (root !== document) elements.push(root);
        walk(root.shadowRoot ?? root);
        if (root.shadowRoot) walk(root);
    }

    const visible = (el) => el.checkVisibility
        ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        : el.getClientRects().length > 0;

    const union = (rects) => {
        let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
        for (const x of rects) {
            if (x.width < 0.5 || x.height < 0.5) continue;
            l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom);
        }
        return l === Infinity ? null : { left: l, top: t, right: r, bottom: b };
    };

    const breaksWords = !/^(zh|ja|ko)\b/i.test(document.documentElement.lang || '');
    const brokenWord = (nodes, excused) => {
        for (const node of nodes) {
            for (const match of node.data.matchAll(/\p{L}[\p{L}\p{M}]*\p{L}/gu)) {
                const range = document.createRange();
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                const tops = new Set();
                let width = 0;
                for (const r of range.getClientRects()) {
                    if (r.width < 0.5 || r.height < 0.5) continue;
                    tops.add(Math.round(r.top));
                    width += r.width;
                }
                if (tops.size > 1 && !excused(match[0])) return { word: match[0], width };
            }
        }
        return null;
    };

    const hyphenated = new Map();
    const langOf = (node) => {
        for (let n = node; n; n = composedParent(n)) if (n.nodeType === 1 && n.lang) return n.lang;
        return document.documentElement.lang;
    };
    const dictionaryBreaks = (word, style, lang) => {
        const key = word + '|' + style.font + '|' + lang;
        if (hyphenated.has(key)) return hyphenated.get(key);
        const probe = document.createElement('span');
        probe.lang = lang;
        probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;display:block;inline-size:1px;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:auto';
        probe.style.font = style.font;
        probe.textContent = word;
        document.body.append(probe);
        const range = document.createRange();
        range.selectNodeContents(probe);
        const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        probe.remove();
        const breaks = tops.size > 1;
        hyphenated.set(key, breaks);
        return breaks;
    };

    const boxOf = (node) => {
        let a = node;
        while (a && a.nodeType === 1 && getComputedStyle(a).display === 'contents') a = composedParent(a);
        return a && a.nodeType === 1 ? a : null;
    };

    const findings = [];
    const items = [];
    const seen = new Set();
    for (const el of elements) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (['style', 'script', 'template', 'title', 'option', 'optgroup', 'svg', 'text', 'tspan'].includes(el.localName)) continue;
        if (el.localName === 'slot' && el.assignedNodes().length) continue;
        if (el.closest?.('svg')) continue;
        const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim());
        if (!texts.length) continue;
        const boxEl = boxOf(el);
        if (!boxEl || !visible(boxEl)) continue;
        const lineRects = [];
        for (const node of texts) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const r of range.getClientRects()) if (r.width >= 0.5 && r.height >= 0.5) lineRects.push(r);
        }
        const text = union(lineRects);
        if (!text) continue;
        const label = texts.map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim();
        const ownStyle = getComputedStyle(el);
        const ownScale = boxEl.offsetWidth ? boxEl.getBoundingClientRect().width / boxEl.offsetWidth : 1;
        const lineHeight = parseFloat(ownStyle.lineHeight);
        const contentHeight = lineRects.reduce((sum, r) => sum + r.height, 0) / lineRects.length / ownScale;
        const leading = Number.isFinite(lineHeight) ? Math.max(0, contentHeight - lineHeight) : 0;

        let hidden = false;
        let visibleBox = { ...text };
        let scrolledInline = null;
        let inVerticalScroller = false;
        const cuts = [];
        let escape = null;
        const slotOf = texts[0].assignedSlot;
        let fromSlot = Boolean(slotOf);
        const nextOut = (a) => {
            if (fromSlot) { fromSlot = false; return slotOf; }
            return composedParent(a);
        };
        for (let a = el; a && a.nodeType === 1; a = nextOut(a)) {
            const style = getComputedStyle(a);
            if (style.display === 'contents') continue;
            if (a !== el && escape) {
                const fixedBlock = style.transform !== 'none' || style.perspective !== 'none'
                    || style.filter !== 'none' || style.backdropFilter !== 'none'
                    || /transform|filter|perspective/.test(style.willChange)
                    || /layout|paint|strict|content/.test(style.contain);
                const block = escape === 'fixed' ? fixedBlock : fixedBlock || style.position !== 'static';
                if (block) escape = null;
            }
            const ox = style.overflowX;
            const oy = style.overflowY;
            const clips = !escape || a === el;
            if (clips && (ox !== 'visible' || oy !== 'visible')) {
                const box = a.getBoundingClientRect();
                if (box.width <= 2 || box.height <= 2) { hidden = true; break; }
                const scale = a.offsetWidth ? box.width / a.offsetWidth : 1;
                const scrollX = ox === 'auto' || ox === 'scroll';
                const scrollY = oy === 'auto' || oy === 'scroll';
                const inner = {
                    left: box.left + a.clientLeft * scale,
                    top: box.top + a.clientTop * scale,
                    right: box.left + (a.clientLeft + a.clientWidth) * scale,
                    bottom: box.top + (a.clientTop + a.clientHeight) * scale,
                };
                if (ox !== 'visible') {
                    const over = Math.max(inner.left - text.left, text.right - inner.right);
                    if (over > SLACK) {
                        if (scrollX && a.scrollWidth > a.clientWidth + 1) scrolledInline = scrolledInline ?? { by: a, over };
                        else cuts.push({ axis: 'x', by: a, over, ellipsis: style.textOverflow === 'ellipsis' || getComputedStyle(el).textOverflow === 'ellipsis' });
                    }
                    visibleBox.left = Math.max(visibleBox.left, inner.left);
                    visibleBox.right = Math.min(visibleBox.right, inner.right);
                }
                if (oy !== 'visible') {
                    if (scrollY) inVerticalScroller = true;
                    const over = Math.max(inner.top - text.top, text.bottom - inner.bottom);
                    if (over > SLACK + leading * ownScale && !scrollY) {
                        const clamp = getComputedStyle(el).webkitLineClamp;
                        cuts.push({ axis: 'y', by: a, over, ellipsis: Boolean(clamp && clamp !== 'none') });
                    }
                    visibleBox.top = Math.max(visibleBox.top, inner.top);
                    visibleBox.bottom = Math.min(visibleBox.bottom, inner.bottom);
                }
                if (visibleBox.right - visibleBox.left < 1 || visibleBox.bottom - visibleBox.top < 1) {
                    if (!cuts.length) { hidden = true; break; }
                }
            }
            if (a.matches(':modal, :popover-open')) break;
            if (style.position === 'fixed') escape = 'fixed';
            else if (style.position === 'absolute' && escape !== 'fixed') escape = 'absolute';
        }
        if (hidden) continue;
        if ((visibleBox.right - visibleBox.left < 1 || visibleBox.bottom - visibleBox.top < 1) && inVerticalScroller && !cuts.length) continue;

        const where = pathOf(el);
        const mine = new Map();
        const record = (kind, over, extra = {}) => {
            const rounded = Math.round(over * 10) / 10;
            const known = mine.get(kind);
            if (known) {
                if (rounded > known.over) Object.assign(known, { over: rounded, ...extra });
                return;
            }
            const finding = { kind, where, text: label.slice(0, 120), over: rounded, ...extra };
            mine.set(kind, finding);
            findings.push(finding);
        };
        const own = getComputedStyle(el);
        const ownClips = own.overflowX !== 'visible' || own.overflowY !== 'visible';
        if (ownClips) {
            const ox = el.scrollWidth - el.clientWidth;
            const oy = el.scrollHeight - el.clientHeight;
            const scrollsY = own.overflowY === 'auto' || own.overflowY === 'scroll';
            const ellipsis = own.textOverflow === 'ellipsis';
            if (ox > SLACK) record(ellipsis ? 'ellipsis' : 'overflow-x', ox, { by: where });
            else if (oy > SLACK + leading && !scrollsY) record(own.webkitLineClamp && own.webkitLineClamp !== 'none' ? 'ellipsis' : 'overflow-y', oy, { by: where });
        }
        for (const cut of cuts) {
            if (cut.by === el && ownClips) continue;
            record(cut.ellipsis ? 'ellipsis' : `clipped-${cut.axis}`, cut.over, { by: pathOf(cut.by) });
        }
        if (scrolledInline) record('scrolls-sideways', scrolledInline.over, { by: pathOf(scrolledInline.by) });
        const textStyle = texts[0].assignedSlot ? getComputedStyle(texts[0].assignedSlot) : ownStyle;
        if (breaksWords && lineRects.length > 1) {
            const broken = brokenWord(texts, (word) => textStyle.hyphens === 'auto' && dictionaryBreaks(word, textStyle, langOf(texts[0])));
            if (broken) record('word-broken', broken.width, { word: broken.word });
        }

        if (text.left < -SLACK || text.right > vw + SLACK) {
            record('past-viewport-x', Math.max(-text.left, text.right - vw));
        } else if (!inVerticalScroller && (text.top < -SLACK || text.bottom > vh + SLACK)) {
            record('past-viewport-y', Math.max(-text.top, text.bottom - vh));
        }
        items.push({ el, where, label, rects: lineRects.map((r) => ({
            left: Math.max(r.left, visibleBox.left), right: Math.min(r.right, visibleBox.right),
            top: Math.max(r.top + r.height * 0.2, visibleBox.top),
            bottom: Math.min(r.bottom - r.height * 0.2, visibleBox.bottom),
        })).filter((r) => r.right - r.left > 0.5 && r.bottom - r.top > 0.5) });
    }

    const overlap = (a, b) => {
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 2 && h > 2 ? Math.min(w, h) : 0;
    };
    const pairs = new Set();
    for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
            const a = items[i]; const b = items[j];
            if (contains(a.el, b.el) || contains(b.el, a.el)) continue;
            let worst = 0;
            for (const ra of a.rects) for (const rb of b.rects) worst = Math.max(worst, overlap(ra, rb));
            if (worst > 0) {
                const key = a.where + '|' + b.where;
                if (pairs.has(key)) continue;
                pairs.add(key);
                findings.push({ kind: 'text-on-text', where: a.where, text: a.label.slice(0, 120), other: b.where, otherText: b.label.slice(0, 120), over: Math.round(worst * 10) / 10 });
            }
        }
    }
    const clippedBox = (el) => {
        const r = el.getBoundingClientRect();
        const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        for (let a = composedParent(el); a && a.nodeType === 1; a = composedParent(a)) {
            const style = getComputedStyle(a);
            if (style.display === 'contents' || (style.overflowX === 'visible' && style.overflowY === 'visible')) continue;
            const c = a.getBoundingClientRect();
            if (style.overflowX !== 'visible') { box.left = Math.max(box.left, c.left); box.right = Math.min(box.right, c.right); }
            if (style.overflowY !== 'visible') { box.top = Math.max(box.top, c.top); box.bottom = Math.min(box.bottom, c.bottom); }
            if (a.matches(':modal, :popover-open')) break;
        }
        return box;
    };
    const controls = [];
    for (const el of elements) {
        if (!el.matches?.(CONTROLS) || el.matches('input[type="range"]') || !visible(el)) continue;
        const r = clippedBox(el);
        if (!r || r.right - r.left < 4 || r.bottom - r.top < 4) continue;
        if (r.right - r.left >= vw - 2 && r.bottom - r.top >= vh - 2) continue;
        controls.push({ el, r });
    }
    for (const item of items) {
        for (const control of controls) {
            if (contains(control.el, item.el) || contains(item.el, control.el)) continue;
            let worst = 0;
            for (const ra of item.rects) worst = Math.max(worst, overlap(ra, control.r));
            if (worst < 4) continue;
            findings.push({ kind: 'text-on-control', where: item.where, text: item.label.slice(0, 120), other: pathOf(control.el), over: Math.round(worst * 10) / 10 });
        }
    }

    const de = document.documentElement;
    if (de.scrollWidth > de.clientWidth + SLACK) {
        findings.push({ kind: 'page-scrolls-sideways', where: 'document', text: '', over: de.scrollWidth - de.clientWidth });
    }
    return { count: items.length, findings };
}
