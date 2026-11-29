import { createPuckFit, FIT_STOP } from './puck-fit.js';
import { createMultiStartFit, multiStartResult, FIT_STARTS } from './puck-multistart.js';

export const FIT_SLICE_MS = 12;
export const FIT_PROGRESS_MS = 200;
export const FIT_START_CHUNK = 10;
export const FIT_PATH = Object.freeze({ WORKER: 'worker', MAIN: 'main' });

const WORKER_URL = new URL('./puck-fit-worker.js', import.meta.url);

export function runFitStart({ index, input, startPuck }, post) {
    const fit = createPuckFit({ ...input, startPuck });
    let p = fit.progress();
    while (!p.done) {
        p = fit.run(FIT_START_CHUNK);
        post({ type: 'progress', index, iterations: p.iterations, evals: p.evals });
    }
    post({ type: 'done', index, result: fit.result() });
}

export function workersAvailable() {
    return typeof globalThis.Worker === 'function';
}

function moduleWorker() {
    return new Worker(WORKER_URL, { type: 'module' });
}

export function fitWorkerCount(starts, cores = globalThis.navigator?.hardwareConcurrency) {
    const n = Number.isFinite(cores) && cores > 0 ? Math.floor(cores) : 2;
    return Math.max(1, Math.min(starts, n));
}

export function startFit(input, {
    starts = FIT_STARTS,
    onProgress = () => {},
    useWorkers = workersAvailable(),
    makeWorker = moduleWorker,
    workerCount = fitWorkerCount(starts.length),
    now = () => performance.now(),
} = {}) {
    const job = { shot: input.shot, steps: input.steps, settings: input.settings, targetWeight: input.targetWeight };
    let path = useWorkers ? FIT_PATH.WORKER : FIT_PATH.MAIN;
    let ended = false;
    let finished = 0;
    let doneIterations = 0;
    let doneEvals = 0;
    let live = new Map();
    let timer = 0;
    let workers = [];
    let sliced = null;
    let lastNote = -Infinity;
    let final = null;
    let resolve;
    let reject;
    const done = new Promise((ok, fail) => {
        resolve = ok;
        reject = fail;
    });

    function work(count, current) {
        const cap = FIT_STOP.maxIterations;
        return Math.min(1, (count * cap + current) / (starts.length * cap));
    }

    function measure() {
        if (sliced) {
            const p = sliced.progress();
            return {
                path, starts: starts.length, finished: p.start, iterations: p.iterations, evals: p.evals,
                work: work(p.start, Math.min(p.current, FIT_STOP.maxIterations)), done: ended,
            };
        }
        let iterations = doneIterations;
        let evals = doneEvals;
        let current = 0;
        for (const v of live.values()) {
            iterations += v.iterations;
            evals += v.evals;
            current += Math.min(v.iterations, FIT_STOP.maxIterations);
        }
        return { path, starts: starts.length, finished, iterations, evals, work: work(finished, current), done: ended };
    }

    function progress() {
        return final ?? measure();
    }

    function note(force) {
        if (ended) return;
        const t = now();
        if (!force && t - lastNote < FIT_PROGRESS_MS) return;
        lastNote = t;
        onProgress(progress());
    }

    function end(result, error) {
        if (ended) return;
        ended = true;
        try {
            final = measure();
        } catch {
            final = { path, starts: starts.length, finished, iterations: doneIterations, evals: doneEvals, work: work(finished, 0), done: true };
        }
        if (timer) clearTimeout(timer);
        timer = 0;
        for (const w of workers) w.terminate();
        workers = [];
        if (error) reject(error);
        else resolve(result);
    }

    function runSliced() {
        path = FIT_PATH.MAIN;
        sliced = createMultiStartFit({ ...job, starts });
        const tick = () => {
            timer = 0;
            if (ended) return;
            const until = now() + FIT_SLICE_MS;
            let p = sliced.progress();
            const before = p.start;
            try {
                while (!p.done && now() < until) p = sliced.run(2);
            } catch (error) {
                end(null, error);
                return;
            }
            if (p.done) {
                end(sliced.result());
                return;
            }
            note(p.start !== before);
            timer = setTimeout(tick, 0);
        };
        timer = setTimeout(tick, 0);
    }

    function fallBack() {
        for (const w of workers) w.terminate();
        workers = [];
        live = new Map();
        finished = 0;
        doneIterations = 0;
        doneEvals = 0;
        runSliced();
    }

    function runWorkers() {
        const results = new Array(starts.length);
        let next = 0;
        const give = (w) => {
            if (next >= starts.length) {
                w.terminate();
                workers = workers.filter((x) => x !== w);
                return;
            }
            const index = next++;
            live.set(index, { iterations: 0, evals: 0 });
            w.postMessage({ index, input: job, startPuck: { ...starts[index] } });
        };
        const onMessage = (w) => (event) => {
            if (ended || sliced) return;
            const m = event.data;
            if (m?.type === 'progress') {
                live.set(m.index, { iterations: m.iterations, evals: m.evals });
                note(false);
            } else if (m?.type === 'done') {
                live.delete(m.index);
                results[m.index] = m.result;
                finished++;
                doneIterations += m.result.iterations;
                doneEvals += m.result.evals;
                if (finished === starts.length) {
                    end(multiStartResult(results));
                    return;
                }
                note(true);
                try {
                    give(w);
                } catch {
                    fallBack();
                }
            }
        };
        const onError = () => {
            if (!ended && !sliced) fallBack();
        };
        try {
            for (let i = 0; i < Math.min(workerCount, starts.length); i++) {
                const w = makeWorker();
                workers.push(w);
                w.addEventListener('message', onMessage(w));
                w.addEventListener('error', onError);
                w.addEventListener('messageerror', onError);
            }
            for (const w of workers.slice()) give(w);
        } catch {
            fallBack();
        }
    }

    if (path === FIT_PATH.WORKER) runWorkers();
    else runSliced();

    return {
        done,
        progress,
        get path() { return path; },
        cancel() {
            end(null);
        },
    };
}
