import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { snapshot, sandbox } from '../src/sandbox.mjs';
import { score } from '../src/evaluate.mjs';
import { transform } from '../src/variants.mjs';

// A known historical fix, deliberately outside the sampled study. No model calls.
const repo = resolve(process.env.DATE_FNS_REPO ?? 'work/date-fns.git');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trimEnd();
const fixed = git('rev-parse', '012116405^{commit}');
const base = git('rev-parse', `${fixed}^`);
const testPaths = ['src/constructFrom/test.ts'];
const path = 'src/constructFrom/index.ts';
const task = { base, fixed, testPaths, tests: git('diff', base, fixed, '--', ...testPaths) + '\n' };
const config = { zones: ['UTC', 'America/New_York'] };
for (const variant of ['original', 'none']) {
  const snap = await snapshot(repo, task, variant);
  const edits = await sandbox(snap, box => {
    const collect = box.capture();
    assert.match(box.shell('test ! -e .git && test ! -f /repo/.env && test -f package.json'), /^exit 0/);
    box.apply({ [path]: transform(git('show', `${fixed}:${path}`) + '\n', variant) });
    return collect();
  });
  assert.deepEqual(Object.keys(edits), [path]);
  const unfixed = await score(snap, task, config, { stop: 'finished', edits: {} });
  assert.equal(unfixed.pass, false);
  assert.ok(unfixed.failed?.some(r => r.name?.includes('constructFrom')), JSON.stringify(unfixed));
  const solved = await score(snap, task, config, { stop: 'finished', edits });
  assert.equal(solved.pass, true, JSON.stringify(solved));
  console.log(`${variant}: historical regression reproduced; fix accepted`);
}
