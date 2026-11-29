import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIT_PATH, fitWorkerCount, runFitStart, startFit, workersAvailable } from '../src/lib/puck-fit-runner.js';
import { FIT_STARTS } from '../src/lib/puck-multistart.js';
import { FIT_SHOT_IDS, REFERENCE_FIT, firstDifference, fitInput, fitRecord, readGolden } from './fixtures/fit-golden.js';

const GOLDEN = readGolden();
const SHORT_ID = FIT_SHOT_IDS[1];

function fakeWorkers({ failAt = -1, failWith = 'error', throwOnPost = 0 } = {}) {
    const made = [];
    const make = () => {
        const target = new EventTarget();
        const w = {
            posted: 0,
            terminated: false,
            addEventListener: (type, fn) => target.addEventListener(type, fn),
            terminate() { this.terminated = true; },
            postMessage(data) {
                if (throwOnPost && w.posted + 1 === throwOnPost) throw new Error('cannot post');
                const copy = structuredClone(data);
                w.posted++;
                setTimeout(() => {
                    if (w.terminated) return;
                    if (made.indexOf(w) === failAt) {
                        target.dispatchEvent(new Event(failWith));
                        return;
                    }
                    runFitStart(copy, (m) => {
                        if (w.terminated) return;
                        const event = new Event('message');
                        event.data = structuredClone(m);
                        target.dispatchEvent(event);
                    });
                }, 0);
            },
        };
        made.push(w);
        return w;
    };
    return { make, made };
}

test('node has no web Worker, so the fit runs on the main thread there', () => {
    assert.equal(workersAvailable(), false);
    const job = startFit(fitInput(SHORT_ID), { starts: FIT_STARTS.slice(0, 1) });
    assert.equal(job.path, FIT_PATH.MAIN);
    job.cancel();
});

test('the worker count is the start count, capped by the cores', () => {
    assert.equal(fitWorkerCount(4, 8), 4);
    assert.equal(fitWorkerCount(4, 3), 3);
    assert.equal(fitWorkerCount(4, 1), 1);
    assert.equal(fitWorkerCount(4, undefined), 2);
    assert.equal(fitWorkerCount(1, 8), 1);
});

test('the main-thread path gives the golden result exactly', async () => {
    const job = startFit(fitInput(SHORT_ID), { useWorkers: false });
    const r = await job.done;
    assert.equal(job.path, FIT_PATH.MAIN);
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[SHORT_ID]), null);
});

test('the worker path gives the golden result of the reference fit exactly', async () => {
    const workers = fakeWorkers();
    const seen = [];
    const job = startFit(fitInput(REFERENCE_FIT), {
        useWorkers: true, makeWorker: workers.make, workerCount: 4, onProgress: (p) => seen.push(p),
    });
    const r = await job.done;
    assert.equal(job.path, FIT_PATH.WORKER);
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[REFERENCE_FIT]), null);
    assert.equal(workers.made.length, 4);
    assert.ok(workers.made.every((w) => w.terminated && w.posted === 1));
    assert.ok(seen.length > 0);
    for (let i = 1; i < seen.length; i++) {
        assert.ok(seen[i].finished >= seen[i - 1].finished);
        assert.ok(seen[i].evals >= seen[i - 1].evals);
    }
    assert.ok(seen.every((p) => p.starts === 4 && p.finished < 4 && p.path === FIT_PATH.WORKER && !p.done));
});

test('two workers take the four starts in turn and give the golden result exactly', async () => {
    const workers = fakeWorkers();
    const r = await startFit(fitInput(SHORT_ID), { useWorkers: true, makeWorker: workers.make, workerCount: 2 }).done;
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[SHORT_ID]), null);
    assert.equal(workers.made.length, 2);
    assert.deepEqual(workers.made.map((w) => w.posted), [2, 2]);
    assert.ok(workers.made.every((w) => w.terminated));
});

test('a worker error moves the fit to the main thread with the same result', async () => {
    const workers = fakeWorkers({ failAt: 1 });
    const job = startFit(fitInput(SHORT_ID), { useWorkers: true, makeWorker: workers.make, workerCount: 4 });
    const r = await job.done;
    assert.equal(job.path, FIT_PATH.MAIN);
    assert.ok(workers.made.every((w) => w.terminated));
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[SHORT_ID]), null);
});

test('a message a worker cannot read moves the fit to the main thread with the same result', async () => {
    const workers = fakeWorkers({ failAt: 0, failWith: 'messageerror' });
    const job = startFit(fitInput(SHORT_ID), { useWorkers: true, makeWorker: workers.make, workerCount: 4 });
    const r = await job.done;
    assert.equal(job.path, FIT_PATH.MAIN);
    assert.ok(workers.made.every((w) => w.terminated));
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[SHORT_ID]), null);
});

test('a worker that cannot take its next start moves the fit to the main thread with the same result', async () => {
    const workers = fakeWorkers({ throwOnPost: 2 });
    const job = startFit(fitInput(SHORT_ID), { useWorkers: true, makeWorker: workers.make, workerCount: 2 });
    const r = await job.done;
    assert.equal(job.path, FIT_PATH.MAIN);
    assert.ok(workers.made.every((w) => w.terminated));
    assert.equal(firstDifference(fitRecord(r), GOLDEN.fits[SHORT_ID]), null);
});

test('a worker that cannot start moves the fit to the main thread', async () => {
    const job = startFit(fitInput(SHORT_ID), {
        useWorkers: true, starts: FIT_STARTS.slice(0, 1), makeWorker: () => { throw new Error('no worker'); },
    });
    assert.equal(job.path, FIT_PATH.MAIN);
    const r = await job.done;
    assert.equal(r.fits.length, 1);
    assert.equal(firstDifference(fitRecord(r).fits[0], GOLDEN.fits[SHORT_ID].fits[0]), null);
});

test('a cancel ends the fit with no result, stops the workers and sends no more progress', async () => {
    const workers = fakeWorkers();
    const seen = [];
    let clock = 0;
    let job = null;
    const onProgress = (p) => {
        seen.push(p);
        job.cancel();
    };
    job = startFit(fitInput(SHORT_ID), {
        useWorkers: true, makeWorker: workers.make, workerCount: 4, onProgress, now: () => (clock += 1000),
    });
    assert.equal(await job.done, null);
    const count = seen.length;
    assert.equal(count, 1);
    assert.ok(workers.made.every((w) => w.terminated));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(seen.length, count);
    assert.equal(job.progress().done, true);
});

test('a cancel of the main-thread path ends it with no result', async () => {
    const job = startFit(fitInput(SHORT_ID), { useWorkers: false });
    await new Promise((r) => setTimeout(r, 30));
    job.cancel();
    assert.equal(await job.done, null);
    const before = job.progress().evals;
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(job.progress().evals, before);
});

test('an error in the main-thread fit rejects the result', async () => {
    const input = fitInput(SHORT_ID);
    const job = startFit({ ...input, steps: null }, { useWorkers: false });
    await assert.rejects(job.done);
    assert.equal(job.progress().done, true);
});

test('the work share counts each start up to the iteration cap', async () => {
    const workers = fakeWorkers();
    const seen = [];
    let clock = 0;
    const r = await startFit(fitInput(SHORT_ID), {
        useWorkers: true, makeWorker: workers.make, workerCount: 4, onProgress: (p) => seen.push(p), now: () => (clock += 1000),
    }).done;
    assert.ok(seen.length > 4);
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i].work >= seen[i - 1].work);
    assert.ok(seen.every((p) => p.work > 0 && p.work < 1));
    const last = seen[seen.length - 1];
    assert.equal(last.finished, 3);
    assert.equal(last.work, (3 * 1500 + r.fits[3].iterations) / 6000);
});
