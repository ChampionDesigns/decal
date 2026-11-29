import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { GOLDEN_URL, encodeExact, goldenOf } from '../test/fixtures/fit-golden.js';

const golden = encodeExact(goldenOf());
writeFileSync(GOLDEN_URL, `${JSON.stringify(golden)}\n`);
console.log(`wrote ${fileURLToPath(GOLDEN_URL)}`);
