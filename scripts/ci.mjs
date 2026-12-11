// CI pipeline: lint, ASCII check, unit tests, e2e tests. Stops at the first failure.
// Usage: node scripts/ci.mjs   (or npm run ci)

import { spawnSync } from 'node:child_process';

const steps = /** @type {const} */ ([
    ['lint', 'npm run lint'],
    ['ascii', 'npm run check:ascii'],
    ['unit', 'npm run test'],
    ['e2e', 'npm run test:e2e'],
]);

for (const [name, cmd] of steps) {
    console.log(`\n=== ci: ${name}: ${cmd}`);
    const t0 = Date.now();
    const r = spawnSync(cmd, { stdio: 'inherit', shell: true });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.status !== 0) {
        console.error(`=== ci: ${name} FAILED (exit ${r.status ?? 'signal'}, ${secs} s)`);
        process.exit(1);
    }
    console.log(`=== ci: ${name} ok (${secs} s)`);
}
console.log('\n=== ci: all steps passed');
