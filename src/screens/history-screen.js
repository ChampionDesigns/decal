/**
 * <history-screen>, the shot history's shell.
 */

import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { seams } from 'src/components/seams.js';
import { typeRoles } from 'src/components/type-roles.js';
import { I18nController } from 'src/lib/i18n.js';
import { ALIGNMENT_SLOT } from 'src/lib/alignment-offset.js';
import {
    HISTORY_PAGES, HistoryViewer, SHOT_UNCHOSEN, shotPicker,
} from 'src/lib/history-viewer.js';
import { SHOTS_STATUS, createShotsStore } from 'src/stores/shots-store.js';
import { DEFAULT_TEMP_UNIT, normaliseUnit } from 'src/lib/temperature.js';
import { ROUTES, hashFor, routeIdFromHash } from 'src/lib/app-routes.js';
import { focusForEntry } from 'src/lib/input-modality.js';
import { shotStopText } from 'src/lib/stop-reason.js';

import 'src/screens/history-header.js';

import 'src/screens/history-flow-page.js';
import 'src/screens/history-power-page.js';
import 'src/screens/history-data-page.js';

import 'src/components/ui-button.js';
import 'src/components/ui-select.js';
import 'src/components/ui-tab-bar.js';
import 'src/components/ui-compare-bar.js';

export { HISTORY_PAGES };

export const DEFAULT_HISTORY_PAGE = 'flow';

/** The control the caret lands on when this screen is entered. See `#focusEntry`. */
export const HISTORY_ENTRY_FOCUS = 'back';

export function historyPageFromHash(hash) {
    if (routeIdFromHash(hash) !== ROUTES.history.id) return null;
    const segment = String(hash).trim().replace(/^#/, '').replace(/^\/+/, '').split(/[?]/)[0].split('/')[1];
    return HISTORY_PAGES.some(({ value }) => value === segment) ? segment : null;
}

export function historyPageHash(page) {
    return hashFor(ROUTES.history.id, page);
}

export class HistoryScreen extends UiElement {
    static properties = {
        /** The app shell's boot object, handed down by <app-root> at creation. */
        boot: { attribute: false },

        comparing: { type: Boolean, reflect: true },

        page: { type: String, reflect: true },

        shotOptions: { attribute: false },

        /** The shot in slot A (the reference) and in slot B (the one that moves). */
        shotA: { type: String, attribute: 'shot-a' },
        shotB: { type: String, attribute: 'shot-b' },

        offset: { type: Number },

        restoreFocusTo: { attribute: false },
        tempUnit: { type: String, attribute: 'temp-unit' },
    };

    static styles = [typeRoles, seams, css`
        :host(.seam-grid) {
            grid-template-rows: var(--ui-band-h) auto minmax(0, 1fr);
            block-size: 100%;
        }

        /* Row 1. min-inline-size: 0 so a long option label cannot widen the screen;
         * the band's own four items are history-header's and nothing here reaches
         * into them. */
        history-header {
            grid-row: 1;
            min-inline-size: 0;
        }

        .compare-open {
            display: flex;
            align-items: center;
        }

        .pick-field {
            display: flex;
            flex-direction: column;
            gap: var(--ui-space-1);
            flex: 1 1 0;
            min-inline-size: calc(3 * var(--ui-hit-min) + var(--ui-space-4));
            max-inline-size: max-content;
        }

        .slot-name {
            color: var(--ui-text-2);
            white-space: nowrap;
        }

        #compare-end {
            flex: 0 1 auto;
            min-inline-size: min-content;
        }

        @media (max-width: 1100px) {
            history-header {
                gap: var(--ui-space-2);
            }
        }

        ui-compare-bar {
            grid-row: 2;
            min-inline-size: 0;
        }

        #page {
            grid-row: 3;
            display: grid;
            grid-template-rows: minmax(0, 1fr);
            grid-template-columns: minmax(0, 1fr);
            padding-inline: var(--ui-space-6);
            min-inline-size: 0;
            min-block-size: 0;
            background-color: var(--ui-fascia);
        }

        #page > slot {
            display: contents;
        }

        #page > slot > [data-page] {
            grid-row: 1;
            grid-column: 1;
        }

        ::slotted([slot="page"]) {
            grid-row: 1;
            grid-column: 1;
        }

        ::slotted([hidden]) {
            display: none;
        }

        /* The back control keeps its own measure in a band that gives elsewhere. */
        #back {
            flex: 0 0 auto;
        }
    `];

    #i18n = new I18nController(this);

    #viewer = null;

    #store = null;
    /** The boot the viewer was built from, so it is built once and not per update. */
    #bootUsed = null;
    #capabilitiesUsed = null;
    #capabilitiesWatch = null;

    #unitBootUsed = null;
    /** Whether this mounting has chosen its opening shot. See `#seedNewest`. */
    #seeded = false;

    /** The `value -> Element` map last handed to #32, so it is rebuilt only when the pages
     *  themselves change — the ELEMENTS, not just their names. See `#wirePages`. */
    #panels = null;

    /** How many pages a CALLER has assigned to the mount slot. See `#renderPages`. */
    #assignedPages = 0;

    /** True once the caret has been placed for this mounting. */
    #focused = false;

    #pinned = { a: null, b: null };
    #pageBusy = false;
    #pageFailed = false;
    constructor() {
        super();
        this.boot = null;
        this.page = DEFAULT_HISTORY_PAGE;
        this.shotOptions = null;
        this.shotA = '';
        this.shotB = '';
        /** Whether the opening shot has been chosen for this mounting. See `#seedNewest`. */
        this.#seeded = false;
        this.comparing = false;
        this.offset = 0;
        this.restoreFocusTo = null;
        this.tempUnit = DEFAULT_TEMP_UNIT;
    }
    get #unit() {
        return normaliseUnit(this.tempUnit) ?? DEFAULT_TEMP_UNIT;
    }

    connectedCallback() {
        super.connectedCallback();
        this.classList.add('seam-grid', 'seam-strong');
        this.#pageFromAddress();
        globalThis.addEventListener?.('hashchange', this.#pageFromAddress);
    }

    disconnectedCallback() {
        globalThis.removeEventListener?.('hashchange', this.#pageFromAddress);
        /* The pairing S10 is the absence of. The store keeps its records — another
         * viewer may hold them — and only this screen's subscription goes. */
        this.#viewer?.stop();
        this.#capabilitiesWatch?.();
        this.#capabilitiesWatch = null;
        this.#capabilitiesUsed = null;
        super.disconnectedCallback();
    }

    #watchCapabilities() {
        const capabilities = this.isConnected ? this.boot?.capabilities ?? null : null;
        if (capabilities === this.#capabilitiesUsed) return;
        this.#capabilitiesWatch?.();
        this.#capabilitiesWatch = null;
        this.#capabilitiesUsed = capabilities;
        if (capabilities && typeof capabilities.subscribe === 'function') {
            this.#capabilitiesWatch = capabilities.subscribe(() => this.requestUpdate());
        }
    }

    #openViewer() {
        if (this.#bootUsed === this.boot) return;
        this.#bootUsed = this.boot;
        this.#viewer?.stop();
        this.#viewer = null;
        const transport = this.boot?.transport ?? null;
        if (!transport) return;
        const store = this.boot?.shotHistory
            ?? createShotsStore({ transport, logger: this.boot?.logger ?? null });
        this.#store = store;
        this.#viewer = new HistoryViewer({ store, host: this });
        this.#viewer.start();
    }

    #loadTempUnit() {
        if (this.#unitBootUsed === this.boot) return;
        this.#unitBootUsed = this.boot;
        const storage = this.boot?.storage ?? null;
        if (!storage || typeof storage.get !== 'function') return;
        const generation = this.boot;
        Promise.resolve(storage.get('tempUnit')).then((stored) => {
            if (this.boot !== generation) return;
            const unit = normaliseUnit(stored) ?? DEFAULT_TEMP_UNIT;
            if (unit !== this.tempUnit) this.tempUnit = unit;
        }).catch(() => {});
    }
    /** The port is opened BEFORE the first render, so the first update already has the
     *  store's replayed state rather than a frame of nothing followed by a frame of it. */
    willUpdate(changed) {
        super.willUpdate?.(changed);
        this.#openViewer();
        this.#watchCapabilities();
        this.#loadTempUnit();
        this.#syncFromViewer();
    }

    #syncFromViewer() {
        const viewer = this.#viewer;
        if (!viewer) return;
        this.offset = viewer.offset;
        this.#seedNewest();
    }

    #seedNewest() {
        if (this.shotA || this.#seeded) return;
        const options = this.#viewer?.shotOptions ?? [];
        if (!options.length) return;
        this.#seeded = true;
        this.shotA = options[0].value;
        this.#pinned = { ...this.#pinned, a: { ...options[0] } };
        this.#viewer.select(ALIGNMENT_SLOT.REFERENCE, options[0].value);
    }

    render() {
        const t = this.#i18n.t;
        const viewer = this.#viewer;
        const options = this.#options(viewer);
        const tabs = HISTORY_PAGES.map(({ value, label }) => ({ value, label: t(label) }));
        const hasComparison = viewer
            ? viewer.hasComparison
            : (Boolean(this.shotA) && Boolean(this.shotB));

        return html`
            <history-header id="band">
                <ui-button
                    id="back"
                    slot="back"
                    tall
                    label=${t('Back to the live shot')}
                    @click=${this.#onBack}
                >${t('Back')}</ui-button>

                ${this.#renderPicker('picker-a', ALIGNMENT_SLOT.REFERENCE, t('Shot A'), this.shotA, options)}

                ${this.#comparing
                    ? html`${this.#renderPicker('picker-b', ALIGNMENT_SLOT.MOVING, t('Shot B'),
                        this.shotB, options)}
                        <ui-button
                            id="compare-end"
                            slot="end"
                            @click=${this.#onCompareEnd}
                            >${t('End comparison')}</ui-button
                        >`
                    : html`<div slot="picker-b" class="compare-open">
                        <ui-button
                            id="compare-open"
                            @click=${this.#onCompareOpen}
                            >${t('Compare')}</ui-button
                        >
                    </div>`}

                <ui-tab-bar
                    id="tabs"
                    slot="tabs"
                    .tabs=${tabs}
                    .value=${this.page}
                    label=${t('History pages')}
                    @change=${this.#onPageChange}
                ></ui-tab-bar>
            </history-header>

            ${hasComparison ? html`<ui-compare-bar
                id="compare"
                .offset=${this.offset}
                ?has-comparison=${hasComparison}
                has-time-axis=${this.page === 'data' ? 'false' : 'true'}
                label=${t('Align B')}
                slider-label=${t('Slide shot B along the time axis')}
                reset-label=${t('Reset')}
                input-label=${t('Offset for shot B in seconds')}
                error-label=${t('Enter a number from −5 to +5 seconds.')}
                @offset-change=${this.#onOffsetChange}
            ></ui-compare-bar>` : nothing}

            <div id="page" part="page"><slot name="page" @slotchange=${this.#onPagesChanged}
                >${this.#renderPages(viewer)}</slot></div>
        `;
    }

    #renderPages(viewer) {
        if (!viewer) return nothing;
        if (this.#assignedPages > 0 || this.querySelector('[slot="page"]')) return nothing;
        return html`
            <history-flow-page
                data-page="flow"
                temp-unit=${this.#unit}
                .derivationA=${viewer.derivationA}
                .derivationB=${viewer.derivationB}
                .failure=${viewer.failure}
                .offset=${viewer.offset}
            ></history-flow-page>
            <history-power-page
                data-page="power"
                .derivationA=${viewer.derivationA}
                .derivationB=${viewer.derivationB}
                .failure=${viewer.failure}
                .offset=${viewer.offset}
            ></history-power-page>
            <history-data-page
                data-page="data"
                temp-unit=${this.#unit}
                .derivationA=${viewer.derivationA}
                .derivationB=${viewer.derivationB}
                .failure=${viewer.failure}
                .rows=${viewer.rows}
                .stopA=${this.#stopOf(viewer, viewer.shotA, viewer.derivationA)}
                .stopB=${this.#stopOf(viewer, viewer.shotB, viewer.derivationB)}
                .listWindow=${this.#window()}
                shot-a=${this.shotA}
                shot-b=${this.shotB}
                @shot-change=${this.#onRowPick}
                @page-change=${this.#onPageTurn}
            ></history-data-page>
        `;
    }

    #stopOf(viewer, id, derivation) {
        const machineClass = this.boot?.capabilities?.machineClass?.() ?? null;
        return shotStopText(viewer.shotOf(id), derivation, machineClass);
    }

    #renderPicker(region, slotId, name, value, options) {
        const t = this.#i18n.t;
        const picker = shotPicker({ slot: slotId, value: value ?? '', options, t });
        return html`
            <div class="pick-field" slot=${region}>
                <span
                    id="name-${slotId}"
                    class="slot-name ui-caption"
                    aria-hidden="true"
                >${name}</span>
                <ui-select
                    id="select-${slotId}"
                    fill
                    label=${t('Choose {name}', { name })}
                    .options=${picker.options}
                    .value=${picker.value}
                    @change=${(event) => this.#onShotChange(slotId, event)}
                ></ui-select>
            </div>
        `;
    }

    updated(changed) {
        super.updated?.(changed);
        this.#wirePages();
        this.#focusEntry();
    }

    /** A page arrived or left. A light-DOM child does not trigger a re-render, so the
     *  slot's own event is what keeps the tab bar's map honest. */
    #onPagesChanged = () => {
        this.#wirePages();
    };

    #wirePages() {
        const bar = this.renderRoot?.querySelector?.('#tabs');
        const slot = this.renderRoot?.querySelector?.('slot[name="page"]');
        if (!bar || !slot) return;
        const map = new Map();
        const assigned = slot.assignedElements ? slot.assignedElements() : [];
        if (assigned.length !== this.#assignedPages) {
            this.#assignedPages = assigned.length;
            this.requestUpdate();
        }
        const mounted = slot.assignedElements ? slot.assignedElements({ flatten: true }) : [];
        for (const el of mounted) {
            const name = el.getAttribute?.('data-page');
            if (name && !map.has(name)) map.set(name, el);
        }
        if (this.#samePanels(map)) return;
        this.#panels = map;
        bar.panels = map;
    }

    /** True when `map` names the same pages AND holds the same elements as the map #32
     *  was last handed. A `Map` with equal keys is NOT the same panel set. */
    #samePanels(map) {
        const prev = this.#panels;
        if (!prev || prev.size !== map.size) return false;
        for (const [name, el] of map) if (prev.get(name) !== el) return false;
        return true;
    }

    async #focusEntry() {
        if (this.#focused) return;
        const wanted = typeof this.restoreFocusTo === 'string' && this.restoreFocusTo
            ? this.restoreFocusTo
            : HISTORY_ENTRY_FOCUS;
        const target = this.renderRoot?.getElementById?.(wanted)
            ?? this.renderRoot?.getElementById?.(HISTORY_ENTRY_FOCUS);
        if (!target || typeof target.focus !== 'function') return;
        this.#focused = true;

        await target.updateComplete;
        focusForEntry(target);
    }

    #onBack = () => {
        this.dispatchEvent(new CustomEvent('navigate', {
            detail: { back: true },
            bubbles: true,
            composed: true,
        }));
    };

    /** #3's composed `change`, arriving through #32's shadow root. One owner of the
     *  selection: this screen writes `page` and the bar reads it back. */
    #onPageChange = (event) => {
        const value = event?.detail?.value;
        if (typeof value !== 'string') return;
        this.page = value;
        const hash = globalThis.location?.hash;
        if (routeIdFromHash(hash) !== ROUTES.history.id) return;
        if (historyPageFromHash(hash) === value) return;
        globalThis.history?.replaceState?.(globalThis.history.state, '', historyPageHash(value));
    };

    #pageFromAddress = () => {
        const hash = globalThis.location?.hash;
        if (routeIdFromHash(hash) !== ROUTES.history.id) return;
        const page = historyPageFromHash(hash) ?? DEFAULT_HISTORY_PAGE;
        if (page !== this.page) this.page = page;
    };

    /** Comparing was asked for. The B picker appears; nothing is loaded until it is used. */
    #onCompareOpen = () => { this.comparing = true; };

    get #comparing() { return this.comparing || Boolean(this.shotB); }

    #onCompareEnd = async () => {
        this.#onShotChange(ALIGNMENT_SLOT.MOVING, { detail: { value: '' } });
        this.comparing = false;
        await this.updateComplete;
        const open = this.renderRoot?.getElementById?.('compare-open');
        if (open) {
            await open.updateComplete;
            open.focus({ preventScroll: true });
        }
    };

    #onRowPick = (event) => {
        event.stopPropagation();
        const slot = event?.detail?.slot;
        if (slot !== ALIGNMENT_SLOT.REFERENCE && slot !== ALIGNMENT_SLOT.MOVING) return;
        this.#onShotChange(slot, event);
    };

    #onShotChange(slotId, event) {
        const value = event?.detail?.value ?? event?.target?.value ?? '';
        if (value === SHOT_UNCHOSEN) return;
        this.#pin(slotId, value);
        if (slotId === ALIGNMENT_SLOT.REFERENCE) this.shotA = value;
        else {
            this.shotB = value;
            if (!value) this.comparing = false;
        }
        if (slotId === ALIGNMENT_SLOT.MOVING && !value) this.#viewer?.endComparison();
        else this.#viewer?.select(slotId, value);
        this.dispatchEvent(new CustomEvent('shot-change', {
            detail: { slot: slotId, value },
            bubbles: true,
            composed: true,
        }));
    }

    #pin(slotId, value) {
        const slot = slotId === ALIGNMENT_SLOT.MOVING ? 'b' : 'a';
        if (!value) { this.#pinned = { ...this.#pinned, [slot]: null }; return; }
        const found = (this.#viewer?.shotOptions ?? []).find((option) => option.value === value)
            ?? this.#pinned[slot];
        this.#pinned = { ...this.#pinned, [slot]: found ? { ...found } : null };
    }
    #options(viewer) {
        const rows = Array.isArray(this.shotOptions)
            ? this.shotOptions
            : (viewer?.shotOptions ?? []);
        const listed = new Set(rows.map((option) => option.value));
        const extra = [this.#pinned.a, this.#pinned.b]
            .filter((option) => option && option.value && !listed.has(option.value));
        if (!extra.length) return rows;
        const seen = new Set();
        return [...rows, ...extra.filter((option) => {
            if (seen.has(option.value)) return false;
            seen.add(option.value);
            return true;
        })];
    }
    #window() {
        const state = this.#store?.get?.();
        if (!state) return null;
        return {
            offset: state.offset ?? 0,
            size: state.limit ?? 0,
            total: Number.isFinite(state.total) ? state.total : null,
            busy: this.#pageBusy,
            failed: this.#pageFailed,
        };
    }
    #onPageTurn = async (event) => {
        event.stopPropagation();
        const delta = Number(event?.detail?.delta);
        const store = this.#store;
        if (!store || (delta !== 1 && delta !== -1) || this.#pageBusy) return;
        const { offset = 0, limit = 0, total } = store.get();
        if (!(limit > 0)) return;
        const next = Math.max(0, offset + delta * limit);
        if (next === offset) return;
        if (delta === 1 && Number.isFinite(total) && next >= total) return;
        this.#pageBusy = true;
        this.#pageFailed = false;
        this.requestUpdate();
        try {
            const state = await store.readPage({ offset: next });
            this.#pageFailed = state?.status === SHOTS_STATUS.FAILED;
        } finally {
            this.#pageBusy = false;
            this.requestUpdate();
        }
    };
    #onOffsetChange = (event) => {
        const value = event?.detail?.offset;
        if (typeof value !== 'number') return;
        if (event?.detail?.reason === 'reset') {
            this.offset = this.#viewer ? this.#viewer.resetOffset() : 0;
            return;
        }
        this.offset = this.#viewer ? this.#viewer.setOffset(value) : value;
    };
}

customElements.define('history-screen', HistoryScreen);
