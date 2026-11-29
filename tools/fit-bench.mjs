import { createMultiStartFit } from '../src/lib/puck-multistart.js';
import { shotPlan } from '../src/lib/chart-shot-load.js';
import { convertedShot } from '../test/fixtures/chart-shots.js';

const SHOT_ID = 'd5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3';
const runs = Number(process.argv[2]) || 5;

const plan = shotPlan(convertedShot(SHOT_ID));
const input = { shot: plan.shot, steps: plan.steps, settings: plan.settings, targetWeight: plan.targetWeight };
const times = [];
let evals = 0;
for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const job = createMultiStartFit(input);
    let p = job.progress();
    while (!p.done) p = job.run(2);
    times.push(performance.now() - t0);
    evals = job.result().evals;
}
const sorted = times.slice().sort((a, b) => a - b);
console.log(`shot ${SHOT_ID}, ${evals} model runs per fit`);
console.log(`runs ms: ${times.map((t) => t.toFixed(0)).join(' ')}`);
console.log(`median ms: ${sorted[Math.floor(sorted.length / 2)].toFixed(0)}`);
