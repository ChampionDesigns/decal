/**
 * The full-screen chart, live, opened by tapping the Live plot.
 */

import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { typeRoles } from 'src/components/type-roles.js';
import { I18nController } from 'src/lib/i18n.js';
import { FLOW_PLOTS, abChannelSpecs, legendItems } from 'src/lib/history-series.js';

import { CHANNEL_TREATMENTS } from 'src/components/ui-chart-card.js';
import { evenTickStep, tickSplits } from 'src/lib/chart-axis.js';
import { complianceBadge, shotIdentity, summaryTerms } from 'src/lib/expanded-summary.js';
import { backIcon } from 'src/lib/icons.js';
import { deepActiveElement, flatTabbables, otherOverlayOwns, overlayKeyStep } from 'src/lib/focus-trap.js';
import { OPEN_DIALOGS } from 'src/components/ui-dialog.js';
import { DEFAULT_TEMP_UNIT, normaliseUnit, unitSymbol } from 'src/lib/temperature.js';

import 'src/components/ui-chart-card.js';
import 'src/components/ui-chart-legend.js';
import 'src/components/ui-icon-button.js';
import 'src/components/ui-tab-bar.js';
import 'src/components/ui-empty-state.js';
import 'src/screens/history-power-page.js';

const LABEL_SPACING = 1.5;

function tickLabelHeight(u, axisIndex, max) {
    const ctx = u.ctx;
    const font = u.axes[axisIndex]?.font?.[0];
    if (!ctx || !font) return 0;
    ctx.save();
    ctx.font = font;
    const m = ctx.measureText(String(Math.round(max)));
    ctx.restore();
    return m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
}

/** Whole even numbers only, spaced so that no two labels meet. */
export const EVEN_TICKS = Object.freeze({
    splits: (u, axisIndex, min, max) => {
        if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
        const gap = tickLabelHeight(u, axisIndex, max) * LABEL_SPACING;
        return tickSplits(min, max, evenTickStep(max - min, u.bbox.height, gap));
    },
});

const labelsFor = (unit) => Object.freeze({
    pressure: 'Pressure (bar)',
    targetPressure: 'Target Pressure (bar)',
    flow: 'Flow (mL/s)',
    targetFlow: 'Target Flow (mL/s)',
    weightFlow: 'GFlow (g/s)',
    power: 'Hydraulic power (W)',
    groupTemp: `Group ${unitSymbol(unit)}`,
    targetTemp: `Group Target ${unitSymbol(unit)}`,
    mixTemp: `Mix ${unitSymbol(unit)}`,
    targetMixTemp: `Mix Target ${unitSymbol(unit)}`,
});

export const EXPANDED_PAGE = Object.freeze({ FLOW: 'flow', POWER: 'power' });

const PAGE_TABS = Object.freeze([
    Object.freeze({ value: EXPANDED_PAGE.FLOW, label: 'Pressure / Flow' }),
    Object.freeze({ value: EXPANDED_PAGE.POWER, label: 'Resistance / Impedance' }),
]);

const SPECS_BY_UNIT = new Map();

/** The channel specs and legend items for one temperature unit, built once. */
function plotSpecs(unit) {
    let specs = SPECS_BY_UNIT.get(unit);
    if (specs) return specs;
    const labels = labelsFor(unit);
    specs = Object.freeze(Object.fromEntries(FLOW_PLOTS.map((plot) => [plot.id, Object.freeze({
        channels: Object.freeze(abChannelSpecs(plot.channels, { treatments: CHANNEL_TREATMENTS })),
        legend: Object.freeze(legendItems(plot.channels, labels, CHANNEL_TREATMENTS)),
    })])));
    SPECS_BY_UNIT.set(unit, specs);
    return specs;
}

export class LiveExpandedChart extends UiElement {
    static properties = {
        /** Open. The Live screen's own state; there is no route behind it. */
        open: { type: Boolean, reflect: true },

        derivation: { attribute: false },

        /** The profile's name, for the identity line. Absent is a legal state. */
        profileName: { type: String, attribute: 'profile-name' },

        /**
         * The puck estimator's `{ compliance, flags }`, or null. `expanded-summary.js`
         * owns the rule; this element only draws the answer.
         */
        compliance: { attribute: false },

        /** The temperature unit the traces and the axis are drawn in. */
        tempUnit: { type: String, attribute: 'temp-unit' },

        /** Which page is on screen. Reflected, so a test and a stylesheet can both read it. */
        page: { type: String, reflect: true },
    };

    static styles = [typeRoles, css`
        :host {
            display: none;
        }

        :host([open]) {
            display: grid;
            position: absolute;
            inset: 0;
            z-index: var(--ui-z-overlay);
            grid-template-rows: auto minmax(0, 1fr);
            background-color: var(--ui-fascia);
            min-block-size: 0;
        }

        #head {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
            align-items: center;
            gap: var(--ui-space-2) var(--ui-space-4);
            padding: var(--ui-space-4) var(--ui-space-5);
            border-block-end: var(--ui-border-w) solid var(--ui-line);
        }

        /* CELL 1: the way out and the name, on one line. */
        #lead {
            display: flex;
            align-items: center;
            gap: var(--ui-space-4);
            min-inline-size: 0;
        }

        /* THE BACK BUTTON KEEPS ITS OWN WIDTH. A flex item stretches to its line by
         * default, and the line is as tall as the two-line name beside it. */
        #back {
            flex: 0 0 auto;
        }

        #identity {
            min-inline-size: 0;
            color: var(--ui-text-2);
            font-size: 20px;
            line-height: 1.25;
            display: -webkit-box;
            -webkit-box-orient: vertical;
            -webkit-line-clamp: 2;
            overflow: hidden;
        }

        #badges {
            grid-column: 1 / -1;
            display: flex;
            justify-content: flex-end;
            align-items: baseline;
            gap: var(--ui-space-5);
            min-inline-size: 0;
        }

        #summary [data-term="compliance"] dd {
            color: var(--ui-muted);
        }

        #summary [data-term="compliance"].observed dd {
            color: var(--ui-text);
        }

        #page {
            display: grid;
            grid-template-rows: minmax(0, 1fr);
            grid-template-columns: minmax(0, 1fr);
            padding: var(--ui-space-4) var(--ui-space-5) var(--ui-space-5);
            min-block-size: 0;
            min-inline-size: 0;
        }

        #plots {
            display: grid;
            grid-template-rows: var(--_ui-plot-ratio, 1.403fr) 1fr;
            gap: var(--ui-space-4);
            min-block-size: 0;
            min-inline-size: 0;
        }

        #plots > * {
            min-block-size: 0;
            min-inline-size: 0;
        }

        #summary {
            display: flex;
            flex-wrap: wrap;
            justify-content: flex-end;
            align-items: baseline;
            gap: var(--ui-space-2) var(--ui-space-5);
            margin: 0;
            min-inline-size: 0;
        }

        #summary > div {
            display: flex;
            flex-direction: column;
            gap: var(--ui-space-1);
            white-space: nowrap;
        }

        #summary dt,
        #summary dd {
            margin: 0;
        }

        #summary dd {
            font-size: 20px;
            font-weight: var(--ui-weight-medium);
        }

        history-power-page {
            min-block-size: 0;
            min-inline-size: 0;
        }
    `];

    #i18n = new I18nController(this);

    constructor() {
        super();
        this.open = false;
        this.derivation = null;
        this.profileName = '';
        this.compliance = null;
        this.page = EXPANDED_PAGE.FLOW;
        this.tempUnit = DEFAULT_TEMP_UNIT;
    }

    get #unit() {
        return normaliseUnit(this.tempUnit) ?? DEFAULT_TEMP_UNIT;
    }

    #returnFocusTo = null;
    #inerted = [];
    #keysFrom = null;

    connectedCallback() {
        super.connectedCallback();
        if (this.open && this.hasUpdated) this.#listen();
    }

    disconnectedCallback() {
        this.#unlisten();
        this.#releaseInert();
        this.#returnFocusTo = null;
        super.disconnectedCallback();
    }

    updated(changed) {
        super.updated?.(changed);
        if (!changed.has('open')) return;
        if (this.open) {
            this.#listen();
            this.#takeFocus();
        } else {
            this.#unlisten();
            this.#giveFocusBack();
        }
    }

    #listen() {
        const doc = this.ownerDocument;
        if (!doc || this.#keysFrom === doc) return;
        this.#unlisten();
        doc.addEventListener('keydown', this.#onKeydown);
        this.#keysFrom = doc;
    }

    #unlisten() {
        this.#keysFrom?.removeEventListener('keydown', this.#onKeydown);
        this.#keysFrom = null;
    }

    async #takeFocus() {
        this.#returnFocusTo = deepActiveElement(this.ownerDocument);
        this.setAttribute('role', 'dialog');
        this.setAttribute('aria-modal', 'true');
        this.#applyInert();
        await this.updateComplete;
        if (!this.open) return;
        const target = flatTabbables(this)[0];
        target?.focus?.();
    }

    #giveFocusBack() {
        this.removeAttribute('role');
        this.removeAttribute('aria-modal');
        this.#releaseInert();
        const target = this.#returnFocusTo;
        this.#returnFocusTo = null;
        if (!target || !target.isConnected || typeof target.focus !== 'function') return;
        target.focus();
    }

    #onKeydown = (event) => {
        if (!this.open) return;
        if (otherOverlayOwns(event, this) || this.#coveredByDialog()) return;
        const step = overlayKeyStep(event, flatTabbables(this), deepActiveElement(this.ownerDocument));
        if (!step) return;
        event.preventDefault();
        if (step.close) {
            event.stopPropagation();
            this.#close();
            return;
        }
        step.focus.focus?.();
    };

    #coveredByDialog() {
        return OPEN_DIALOGS.some((dialog) => {
            if (dialog.open !== true) return false;
            for (let at = dialog; at; at = at.parentNode ?? at.host ?? null) {
                if (at === this) return false;
            }
            return true;
        });
    }

    #applyInert() {
        const marked = [];
        for (const sibling of this.parentNode?.children ?? []) {
            if (sibling === this || sibling.inert === true) continue;
            sibling.inert = true;
            marked.push(sibling);
        }
        this.#inerted = marked;
    }

    #releaseInert() {
        for (const element of this.#inerted) element.inert = false;
        this.#inerted = [];
    }

    render() {
        if (!this.open) return nothing;
        const t = this.#i18n.t;

        return html`
            <div id="head">
                <div id="lead">
                    <ui-icon-button
                        id="back"
                        size="lg"
                        label=${t('Back to the Live screen')}
                        @click=${this.#close}
                    >${backIcon()}</ui-icon-button>

                    <p id="identity" class="ui-body" aria-live="polite"
                        >${shotIdentity(this.derivation, { profileName: this.profileName })}</p>
                </div>

                <ui-tab-bar
                    id="tabs"
                    label=${t('Expanded chart pages')}
                    .tabs=${PAGE_TABS.map(({ value, label }) => ({ value, label: t(label) }))}
                    .value=${this.page}
                    @change=${this.#onPage}
                ></ui-tab-bar>

                ${this.#badges()}
            </div>

            <div id="page">${this.#page()}</div>
        `;
    }

    #page() {
        const t = this.#i18n.t;
        const derivation = this.derivation ?? null;

        if (!derivation || derivation.ok !== true) {
            return html`<ui-empty-state
                id="empty"
                heading=${t('No shot to draw')}
                body=${t('Start a shot and it appears here as it pours.')}
            ></ui-empty-state>`;
        }

        if (this.page === EXPANDED_PAGE.POWER) {
            return html`<history-power-page
                id="power-page"
                .derivationA=${derivation}
                .derivationB=${null}
                .failure=${null}
                offset="0"
            ></history-power-page>`;
        }

        const unit = this.#unit;
        const specs = plotSpecs(unit);
        return html`
                <div id="plots" style="--_ui-plot-ratio: ${FLOW_PLOTS[0].expandedRatio}fr">
                    ${FLOW_PLOTS.map((plot) => html`
                        <ui-chart-card
                            id="plot-${plot.id}"
                            data-plot=${plot.id}
                            activate
                            label=${t(plot.label)}
                            activate-label=${t('Close the expanded chart')}
                            y-floor=${plot.yFloor ?? nothing}
                            y-policy=${plot.yPolicy ?? nothing}
                            .yAxis=${EVEN_TICKS}
                            temp-unit=${unit}
                            .channelKeys=${specs[plot.id].channels}
                            .derivation=${derivation}
                            @plot-activate=${this.#close}
                        >
                            <ui-chart-legend
                                slot="legend"
                                chart="plot-${plot.id}"
                                label=${t('Chart key')}
                                .items=${specs[plot.id].legend}
                            ></ui-chart-legend>
                        </ui-chart-card>`)}
                </div>
        `;
    }

    #badges() {
        const summary = this.#summary();
        if (summary === nothing) return nothing;
        return html`
            <div id="badges">${summary}</div>
        `;
    }

    #summary() {
        const t = this.#i18n.t;
        const derivation = this.derivation ?? null;
        const badge = complianceBadge(this.compliance ?? {});
        const measured = derivation && derivation.ok === true
            ? summaryTerms(derivation, badge) : [];

        const terms = badge.observed
            ? measured
            : [...measured, { key: 'compliance', label: 'Compliance', value: badge.text }];
        if (!terms.length) return nothing;

        return html`<dl id="summary" aria-label=${t('Shot summary')}>
            ${terms.map((term) => html`
                <div data-term=${term.key} class=${term.key === 'compliance' && badge.observed ? 'observed' : ''}>
                    <dt class="ui-microcap">${t(term.label)}</dt>
                    <dd class="ui-numeric">${term.value}</dd>
                </div>`)}
        </dl>`;
    }

    #onPage = (event) => {
        const value = event?.detail?.value ?? event?.target?.value;
        if (value === EXPANDED_PAGE.FLOW || value === EXPANDED_PAGE.POWER) this.page = value;
    };

    #close = () => {
        if (!this.open) return;
        this.open = false;
        this.page = EXPANDED_PAGE.FLOW;
        this.dispatchEvent(new CustomEvent('expanded-close', { bubbles: true, composed: true }));
    };
}

customElements.define('live-expanded-chart', LiveExpandedChart);
