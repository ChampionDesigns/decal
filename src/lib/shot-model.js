import { FIRMWARE_DEFAULT_BLOCK } from './step-shaper-defaults.js';

export const MODEL_HZ = 120;

const DT = 1 / MODEL_HZ;
const TAU_PUMP = 0.15;
const TAU_CTL = 0.25;
const MAX_FLOW = 20;
const RECORD_EVERY = 12;
const SUB_STEP = DT / 4;
const LIMIT_LAG = 1 - Math.exp(-DT / 0.1);
const PUMP_LAG = 1 - Math.exp(-DT / TAU_PUMP);
const SHAPING_MODES = Object.freeze(['both', 'rise', 'fall']);
const SHAPER_ALPHA = DT / (0.4 + DT);
const SHAPER_SLEW = 3 / MODEL_HZ;
const SHAPER_FLOW_FLOOR = 0.3;
const SHAPER_MAX_P = 12;
const SHAPER_MAX_W = 10;
const SHAPER_MAX_KV = 25.5;
const SHAPER_MAX_RS = 20;
const SHAPER_SEED_MAX_W = 25.5;
const SHAPER_MIRROR_STEP = 0.05;
const LEVER_RAMP_SPEED = 2 / MODEL_HZ;
const CURVE_INPUT_TAU = 0.05;
const SHOWN_PRESSURE_COEFF = 0.01;

export const PLAIN_STEP_SETTINGS = Object.freeze({
    curve: null,
    fTau: 0,
    fMode: 'both',
    pTau: 0,
    pMode: 'both',
    pRamp: 0,
    fRamp: 0,
    pFilt: 0,
});

export const FLOW_ZERO_SNAP = 0.01;

export const PRESSURE_GOAL_FLOOR = 0.01;

const RAMP_FACTOR_DEFAULT = 1;

const V2_ONLY_KEYS = Object.freeze(['pressure_filter_tau', 'pressure_ramp_tau', 'flow_ramp_tau']);

export const WIRE_STEPS_PER_UNIT = Object.freeze({ tau: 50, ramp: 50, pressure: 10, flow: 10 });

function compliance(P) {
    const p = Math.max(P, 0);
    return 0.0996 + 6.953 / ((p + 1) * (p + 1));
}

function pressureCeiling(cmd, P) {
    if (!(P < 13.5)) return 0;
    const band = Math.max(1, cmd / 2.5);
    const on = 13.5 - band;
    return P <= on ? cmd : cmd * (1 - Math.min((P - on) / band, 1));
}

export function pumpCeiling(P) {
    return pressureCeiling(MAX_FLOW, P);
}

export function makePumpCurve(points) {
    if (!points || !points.length) return null;
    const xs = [0];
    const ys = [20];
    for (const [p, q] of points) {
        xs.push(p);
        ys.push(q);
    }
    const n = xs.length - 1;
    const h = [];
    const s = [];
    const d = [];
    for (let i = 0; i < n; i++) {
        h[i] = xs[i + 1] - xs[i];
        s[i] = (ys[i + 1] - ys[i]) / h[i];
    }
    d[0] = 0;
    d[n] = 0;
    for (let i = 1; i < n; i++) {
        if (s[i - 1] * s[i] <= 0) {
            d[i] = 0;
        } else {
            const w1 = 2 * h[i] + h[i - 1];
            const w2 = h[i] + 2 * h[i - 1];
            d[i] = (w1 + w2) / (w1 / s[i - 1] + w2 / s[i]);
        }
    }
    return (P) => {
        if (!(P > 0)) return MAX_FLOW;
        if (P >= xs[n]) return clamp(ys[n], 0, MAX_FLOW);
        let k = 0;
        while (xs[k + 1] <= P) k++;
        const u = (P - xs[k]) / h[k];
        const u2 = u * u;
        const u3 = u2 * u;
        return clamp((2 * u3 - 3 * u2 + 1) * ys[k] + (u3 - 2 * u2 + u) * h[k] * d[k]
            + (-2 * u3 + 3 * u2) * ys[k + 1] + (u3 - u2) * h[k] * d[k + 1], 0, MAX_FLOW);
    };
}

export function curveInput() {
    const s = -Math.expm1(-DT / CURVE_INPUT_TAU);
    let p = 0;
    let q2 = 0;
    return (P, Q) => {
        p += (P - p) * s;
        q2 += (Math.max(0, Q) ** 2 - q2) * s;
        return Math.max(0, p - SHOWN_PRESSURE_COEFF * q2);
    };
}

function directionOn(mode, a, b) {
    return mode === 'both' || (mode === 'rise' && b > a) || (mode === 'fall' && b < a);
}

export function switchTick(tau) {
    return Math.floor(tau * MODEL_HZ + 0.001);
}

function limitedCurve(tau, seed) {
    const last = switchTick(tau);
    const late = 1 - Math.exp(-DT / tau);
    let n = 0;
    let y = seed;
    return (x) => {
        if (n > 0) {
            const k = n <= last ? DT * (2 * tau + (2 * n - 1) * DT) / ((tau + n * DT) * (tau + n * DT)) : late;
            y += k * (x - y);
        }
        n++;
        return y;
    };
}

function plainEma(tau, seed) {
    const s = -Math.expm1(-1 / (MODEL_HZ * tau));
    let z = seed;
    return (x) => {
        z = z * (1 - s) + s * x;
        return z;
    };
}

export function rampStart(pump, seed) {
    return pump === 'flow' ? seed : Math.max(seed, 0.01);
}

export function shapedGoal({ pump, smooth, seed, target, tau, mode, tau2 = 0 }) {
    const flow = pump === 'flow';
    const from = smooth ? rampStart(pump, seed) : seed;
    const shaped = tau > 0 && directionOn(mode, from, target) && (smooth || Math.abs(seed - target) > 1e-6);
    const first = shaped ? limitedCurve(tau, seed) : null;
    const second = !flow && !smooth && tau2 > 0 && directionOn(mode, seed, target) ? plainEma(tau2, seed) : null;
    const flush = !flow && !smooth && target === 0;
    const snap = flow && shaped && target === 0;
    const floor = !flow && target > 0;
    return (x) => {
        let y = first ? first(x) : x;
        if (flush) return 0;
        if (second) y = second(y);
        if (floor) return Math.max(y, PRESSURE_GOAL_FLOOR);
        return snap && y < FLOW_ZERO_SNAP ? 0 : y;
    };
}

function puckShape(puck, g) {
    const R_fill = puck.R_fill * g;
    const R_end = puck.R_end * g;
    const a = puck.V_fill - puck.w;
    const b = puck.V_fill + puck.w;
    const lnFill = Math.log(R_fill);
    return {
        R_fill,
        R_end,
        a,
        b,
        span: b - a,
        lnFill,
        lnRise: Math.log(R_end) - lnFill,
        mLess1: puck.m - 1,
        ts: puck.ts,
        Vo: puck.Vo,
        V_hold: puck.V_hold,
    };
}

function effectiveResistance(pk, V, u) {
    if (V <= pk.a) return pk.R_fill * (1 + pk.mLess1 * u * 0);
    if (V >= pk.b) return pk.R_end * (1 + pk.mLess1 * u * 1);
    const x = (V - pk.a) / pk.span;
    const s = x * x * (3 - 2 * x);
    return Math.exp(pk.lnFill + s * pk.lnRise) * (1 + pk.mLess1 * u * s);
}

function flowThrough(Re, P) {
    return P <= 0 ? 0 : P / Re;
}

function settle(pk, u, q, qp, h) {
    const qin = q + Math.max(0, qp - q);
    const next = u + h * ((1 - u) / pk.ts - u * qin / pk.Vo);
    return next < 0 ? 0 : next > 1 ? 1 : next;
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(v, hi));
}

function isShaped(pump) {
    return pump === 'power' || pump === 'lever';
}

function shaperTick(sh, fr, pumpFlow, fVol, p0) {
    sh.fEma += SHAPER_ALPHA * (pumpFlow - sh.fEma);
    const raw = fr.pump === 'power'
        ? 10 * sh.w / Math.max(sh.fEma, SHAPER_FLOW_FLOOR)
        : p0 - clamp(fr.kV, 0, SHAPER_MAX_KV) * (Math.max(fVol, 0) / 10) - clamp(fr.Rs, 0, SHAPER_MAX_RS) * sh.fEma;
    sh.psp += clamp(raw - sh.psp, -SHAPER_SLEW, SHAPER_SLEW);
    sh.psp = clamp(sh.psp, 0, clamp(fr.maxP, 0, SHAPER_MAX_P));
    return sh.psp;
}

function stepLimits(step) {
    return step.L > 0 && step.R > 0 ? [step.L, step.R] : [12, 12];
}

function softKnee(d, L, R) {
    let o;
    if (R <= 0.01) o = Math.min(d, L);
    else if (d <= L) o = d;
    else if (d < L + 2 * R) o = d - (d - L) * (d - L) / (4 * R);
    else o = L + R;
    return Math.max(0, Math.min(o, MAX_FLOW, R > 0.01 ? L + R : L));
}

function cupWeight(pk, V) {
    return 0.996 * Math.max(0, V - pk.V_hold);
}

function r3(v) {
    return Math.round(v * 1000) / 1000;
}

export function runShotModel(steps, settings, puck, options) {
    const opt = options || {};
    const set = settings || {};
    const g = opt.grind || 1;
    const stopW = opt.stopW || 0;
    const tMax = opt.tMax || 120;
    const pk = puckShape(puck, g);
    let u = 0;
    const curve = makePumpCurve(set.curve);
    const fTau = set.fTau || 0;
    const pTau = set.pTau || 0;
    const fRamp = set.fRamp || 0;
    const pRamp = set.pRamp || 0;
    const pFilt = set.pFilt || 0;
    const fMode = set.fMode || 'both';
    const pMode = set.pMode || 'both';
    const nS = steps.length;
    let P = 0;
    let V = 0;
    let Qp = 0;
    let t = 0;
    let n = 0;
    let k = -1;
    let fr = null;
    let tF = 0;
    let fVol = 0;
    let Lr = [12, 12];
    const prevPump = steps[0].pump;
    let lastReq = 0;
    let start = 0;
    let goal = null;
    const lim = { seeded: false, f: 0, pf: null };
    const curveAt = curveInput();
    const sh = { fEma: 0, psp: 0, w: 0, seedW: 0, p0: 0, mirror: 0 };
    const out = { t: [], P: [], Q: [], W: [], tQ: [], tP: [], k: [] };
    const frames = [];
    let end = null;
    let tq = null;
    let tp = null;

    function record() {
        out.t.push(r3(t));
        out.P.push(r3(P));
        out.Q.push(r3(Qp));
        out.W.push(r3(cupWeight(pk, V)));
        out.k.push(k);
        out.tQ.push(tq === null ? null : r3(tq));
        out.tP.push(tp === null ? null : r3(tp));
    }

    function close(why) {
        const f = frames[frames.length - 1];
        f.t1 = t;
        f.exit = why;
    }

    function enter(next) {
        const first = k < 0;
        const prev = k >= 0 ? steps[k].pump : prevPump;
        k = next;
        fr = steps[k];
        tF = 0;
        fVol = 0;
        Lr = stepLimits(fr);
        const flow = fr.pump === 'flow';
        const seed = flow ? (lastReq > 0 && prev === 'flow' ? lastReq : Qp) : P;
        start = rampStart(fr.pump, seed);
        goal = shapedGoal({
            pump: fr.pump,
            smooth: fr.smooth,
            seed,
            target: fr.v,
            tau: fr.smooth ? (flow ? fRamp : pRamp) : (flow ? fTau : pTau),
            mode: flow ? fMode : pMode,
            tau2: pFilt,
        });
        if (fr.pump === 'pressure') lim.seeded = false;
        if (isShaped(fr.pump)) {
            lim.seeded = false;
            if (first || prev !== fr.pump) {
                sh.fEma = Qp;
                sh.psp = sh.mirror > 0 ? sh.mirror : P;
            }
            sh.seedW = clamp(0.1 * P * Qp, 0, SHAPER_SEED_MAX_W);
            sh.p0 = P;
        }
        frames.push({ k, name: fr.name, t0: t, t1: null, exit: '' });
    }

    enter(0);
    record();
    for (;;) {
        const Re = effectiveResistance(pk, V, u);
        const R = Re * Re / Math.max(P, 0.5);
        const frac = fr.sec > 0 ? Math.min(tF / fr.sec, 1) : 1;
        const b = fr.v;
        let x;
        let cmd;
        tq = null;
        tp = null;
        x = goal(fr.smooth ? start + (b - start) * frac : b);
        if (fr.pump === 'flow') {
            const req = Math.min(Math.max(x, 0), MAX_FLOW);
            tq = req;
            lastReq = req;
            if (req === 0) {
                cmd = 0;
            } else {
                const r = Math.max(Lr[1], 0.01);
                const sl = 0.75 * req / r;
                const g1 = Math.min(1.0, sl);
                const g2 = Math.min(2.5, sl);
                const zeroAt = Lr[0] + r;
                const fT = 0.97 / Math.sqrt(Math.max(0.08, R));
                if (!lim.seeded) {
                    lim.f = fT;
                    lim.seeded = true;
                } else {
                    lim.f += (fT - lim.f) * LIMIT_LAG;
                }
                const q8 = Math.min(req, 8);
                const a2 = q8 / r;
                const kk = lim.f;
                const sR = (-kk + Math.sqrt(kk * kk + 4 * a2 * q8 * (1 + Lr[0] / r))) / (2 * a2);
                let cap = Math.min(Math.max(sR * sR, Lr[0]), Lr[0] + r);
                cap = Math.min(cap, Lr[0] + 0.5 * r);
                const hold = lim.f * Math.sqrt(Math.max(cap, 0));
                const e = cap - P;
                const corr = g1 * e + (g2 - g1) * (e > 0 ? 1 : e < 0 ? -1 : 0) * Math.max(0, Math.abs(e) - 0.1);
                cmd = Math.max(0, Math.min(hold + corr, req));
                if (P >= zeroAt) cmd = 0;
            }
        } else {
            lastReq = 0;
            tp = x;
            if (fr.pump === 'power') {
                sh.w = clamp(fr.smooth ? sh.seedW + (b - sh.seedW) * frac : b, 0, SHAPER_MAX_W);
                tp = shaperTick(sh, fr, Qp, fVol, 0);
            } else if (fr.pump === 'lever') {
                sh.p0 = fr.smooth ? sh.p0 * (1 - LEVER_RAMP_SPEED) + LEVER_RAMP_SPEED * (start + (b - start) * frac) : b;
                tp = shaperTick(sh, fr, Qp, fVol, clamp(sh.p0, 0, SHAPER_MAX_P));
            }
            cmd = softKnee(flowThrough(Re, P) + compliance(P) * (tp - P) / TAU_CTL, Lr[0], Lr[1]);
            if (tp > 0.1) {
                const pm = lim.pf === null ? P : lim.pf;
                const rt = Math.min(pm / tp, 1);
                cmd = Math.min(cmd, Lr[0] + Lr[1] * (1 - rt * rt * rt * rt));
            }
        }
        const shown = curveAt(P, Qp);
        if (curve) {
            const cv = curve(shown);
            if (cv < cmd) cmd = cv;
        }
        lim.pf = lim.pf === null ? P : lim.pf + (P - lim.pf) * LIMIT_LAG;
        if (fr.pump === 'flow') sh.mirror = 0;
        else if (!isShaped(fr.pump) || Math.abs(tp - sh.mirror) > SHAPER_MIRROR_STEP) sh.mirror = tp;
        cmd = pressureCeiling(cmd, P);
        Qp += (cmd - Qp) * PUMP_LAG;
        for (let i = 0; i < 4; i++) {
            const qo = flowThrough(i === 0 ? Re : effectiveResistance(pk, V, u), P);
            u = settle(pk, u, qo, Qp, SUB_STEP);
            P += (Qp - qo) * SUB_STEP / compliance(P);
            if (P < 0) P = 0;
            V += qo * SUB_STEP;
        }
        fVol += Qp * DT;
        t += DT;
        tF += DT;
        n++;
        const w = cupWeight(pk, V);
        let why = null;
        if (n % RECORD_EVERY === 0) record();
        if (fr.exit) {
            const mv = fr.exit.type === 'pressure' ? P : fr.exit.type === 'power' ? 0.1 * P * Qp : Qp;
            if (fr.exit.cond === 'over' ? mv > fr.exit.v : mv < fr.exit.v) why = 'exit';
        }
        if (!why && fr.wt > 0 && w >= fr.wt) why = 'weight';
        if (!why && fr.vol > 0 && fVol >= fr.vol) why = 'volume';
        if (!why && tF >= fr.sec - 1e-9) why = 'time';
        if (stopW > 0 && w >= stopW) {
            close('stop');
            end = { t, why: 'stop' };
            break;
        }
        if (why) {
            close(why);
            if (k + 1 < nS) {
                enter(k + 1);
            } else {
                end = { t, why: 'end' };
                break;
            }
        }
        if (t >= tMax) {
            close('limit');
            end = { t, why: 'limit' };
            break;
        }
    }
    if (n % RECORD_EVERY !== 0) record();
    return { out, frames, end, W: cupWeight(pk, V), steps: n };
}

export function wireUnits(value, perUnit) {
    return Math.floor(value * perUnit + 0.5 + 1e-9);
}

function onWireStep(value, perUnit) {
    return wireUnits(value, perUnit) / perUnit;
}

function finiteOr(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function modeOr(value, fallback) {
    return SHAPING_MODES.includes(value) ? value : fallback;
}

export function settingsFromStepShaper(block) {
    const d = PLAIN_STEP_SETTINGS;
    if (!block || typeof block !== 'object' || Array.isArray(block)) return { ...FIRMWARE_DEFAULT_SETTINGS };
    const points = Array.isArray(block.pump_curve) ? block.pump_curve : [];
    const curve = points
        .filter((pt) => pt && Number.isFinite(pt.pressure) && Number.isFinite(pt.flow))
        .map((pt) => [onWireStep(pt.pressure, WIRE_STEPS_PER_UNIT.pressure), onWireStep(pt.flow, WIRE_STEPS_PER_UNIT.flow)]);
    const fTau = onWireStep(finiteOr(block.flow_tau, d.fTau), WIRE_STEPS_PER_UNIT.tau);
    const pTau = onWireStep(finiteOr(block.pressure_tau, d.pTau), WIRE_STEPS_PER_UNIT.tau);
    return {
        curve: curve.length ? curve : null,
        fTau,
        fMode: modeOr(block.flow_mode, d.fMode),
        pTau,
        pMode: modeOr(block.pressure_mode, d.pMode),
        ...rampTimes(block, fTau, pTau),
        pFilt: onWireStep(finiteOr(block.pressure_filter_tau, d.pFilt), WIRE_STEPS_PER_UNIT.tau),
    };
}

function rampTimes(block, fTau, pTau) {
    const d = PLAIN_STEP_SETTINGS;
    const v1 = block.version === 1 || (block.ramp_factor !== undefined && block.ramp_factor !== null);
    const v2 = block.version === 2 || V2_ONLY_KEYS.some((key) => block[key] !== undefined && block[key] !== null);
    if (v2 || !v1) {
        return {
            pRamp: onWireStep(finiteOr(block.pressure_ramp_tau, d.pRamp), WIRE_STEPS_PER_UNIT.tau),
            fRamp: onWireStep(finiteOr(block.flow_ramp_tau, d.fRamp), WIRE_STEPS_PER_UNIT.tau),
        };
    }
    const factor = onWireStep(finiteOr(block.ramp_factor, RAMP_FACTOR_DEFAULT), WIRE_STEPS_PER_UNIT.ramp);
    return { pRamp: rampFromFactor(factor, pTau), fRamp: rampFromFactor(factor, fTau) };
}

function rampFromFactor(factor, tau) {
    return factor * tau;
}

const firmwareSettings = settingsFromStepShaper(FIRMWARE_DEFAULT_BLOCK);

export const FIRMWARE_DEFAULT_SETTINGS = Object.freeze({
    ...firmwareSettings,
    curve: Object.freeze(firmwareSettings.curve.map((pair) => Object.freeze(pair))),
});

const MODELLED_PUMPS = Object.freeze(['flow', 'pressure', 'power', 'lever']);
const MODELLED_EXITS = Object.freeze(['pressure', 'flow', 'power']);
const TARGET_KEYS = Object.freeze({ flow: 'flow', pressure: 'pressure', power: 'power', lever: 'pressure' });
const MODELLED_TRANSITIONS = Object.freeze(['fast', 'smooth']);

function modelStep(step) {
    if (!step || typeof step !== 'object') return null;
    if (!MODELLED_PUMPS.includes(step.pump)) return null;
    if (!MODELLED_TRANSITIONS.includes(step.transition ?? 'fast')) return null;
    const target = step[TARGET_KEYS[step.pump]];
    if (!Number.isFinite(target)) return null;
    const exit = step.exit && typeof step.exit === 'object'
        && Number.isFinite(step.exit.value) && MODELLED_EXITS.includes(step.exit.type)
        ? { type: step.exit.type, cond: step.exit.condition === 'under' ? 'under' : 'over', v: step.exit.value }
        : null;
    const limiter = step.limiter && typeof step.limiter === 'object' ? step.limiter : null;
    const base = {
        name: typeof step.name === 'string' ? step.name : '',
        pump: step.pump,
        v: target,
        smooth: step.transition === 'smooth',
        sec: finiteOr(step.seconds, 0),
        exit,
        vol: finiteOr(step.volume, 0),
        wt: finiteOr(step.weight, 0),
        L: finiteOr(limiter?.value, 0),
        R: finiteOr(limiter?.range, 0),
    };
    if (step.pump === 'power') return powerStep(base, limiter);
    if (step.pump === 'lever') return leverStep(base, step);
    return base;
}

function powerStep(base, limiter) {
    const maxP = finiteOr(limiter?.value, 0);
    if (!(maxP > 0)) return null;
    if (base.v === 0 && !base.smooth) return { ...base, pump: 'pressure', L: 0, R: 0 };
    return { ...base, L: 0, R: 0, maxP };
}

function leverStep(base, step) {
    if (!Number.isFinite(step.leverSpring) || !Number.isFinite(step.leverGive)) return null;
    if (!(base.v > 0)) return { ...base, pump: 'pressure' };
    return { ...base, maxP: base.v, kV: step.leverSpring, Rs: step.leverGive };
}

export function stepsFromProfile(profile) {
    const steps = profile && Array.isArray(profile.steps) ? profile.steps : null;
    if (!steps || !steps.length) return null;
    const out = steps.map(modelStep);
    return out.every(Boolean) ? out : null;
}
