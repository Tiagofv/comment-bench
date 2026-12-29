import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, report } from '../src/design.mjs';
import { usageFor } from '../src/agent.mjs';
import { allowed } from '../src/sandbox.mjs';
import config from '../pilot.json' with { type: 'json' };

const tasks = [{ id: '1' }, { id: '2' }, { id: '3' }];
test('sampling ignores discovery order and preserves complete paired blocks', () => {
  const design = plan(tasks, config);
  assert.deepEqual(design, plan(tasks.toReversed(), config));
  assert.throws(() => plan(tasks.slice(0,1), config), /only 1 qualified/);
  const n = config.variants.length;
  for (let i = 0; i < design.schedule.length; i += n) {
    const block = design.schedule.slice(i, i+n);
    assert.equal(new Set(block.map(r => `${r.id}:${r.rep}:${r.model}`)).size, 1);
    assert.deepEqual(new Set(block.map(r => r.variant)), new Set(config.variants));
  }
});

test('failures count towards cost, zero resolutions are undefined, missing pairs rejected', () => {
  const design = plan(tasks, config);
  const rows = design.schedule.map(entry => ({ ...entry, pass: entry.variant === 'original' && entry.rep === 1, cost: 2, tokens: 120 }));
  const [result] = report(design, rows);
  assert.equal(result.arms.original.costPerResolution, 6);
  assert.equal(result.arms.none.costPerResolution, null);
  const delta = result.contrasts.find(c => c.metric === 'resolution' && c.variant === 'none');
  assert.deepEqual(delta.ci95, [-1/3, -1/3]);
  assert.throws(() => report(design, rows.slice(1)), /Incomplete/);
});

test('cached and reasoning tokens are subsets, not additional charges', () => {
  const bill = usageFor({ prompt_tokens: 100, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 40 },
    completion_tokens_details: { reasoning_tokens: 10 } }, { input: 2, cached: 1, output: 4 });
  assert.equal(bill.tokens, 130);
  assert.equal(bill.cost, 280 / 1e6);
});

test('only source edits may cross into evaluation', () => {
  assert.ok(allowed({ 'src/foo/index.ts': 'export const foo = 1' }));
  for (const file of ['src/foo/test.ts', 'src/../secret.ts', 'package.json', 'src/_lib/test/index.ts'])
    assert.equal(allowed({ [file]: null }), false);
});
