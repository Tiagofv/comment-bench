import { sandbox, snapshot, allowed } from './sandbox.mjs';

// An import error, empty run, or skipped test is not evidence that a bug
// reproduced. Compare assertion names and outcomes, not wall-clock timings.
function tests(box, paths, zone) {
  const raw = box.exec(['env', `TZ=${zone}`, 'sh', '-c', `
    rm -f /tmp/report.json
    vitest run --maxWorkers=2 --minWorkers=1 --reporter=json --outputFile=/tmp/report.json "$@" >&2
    status=$?
    test "$status" -le 1 && cat /tmp/report.json`, 'vitest', ...paths]);
  const report = JSON.parse(raw);
  const outcomes = report.testResults.flatMap(file => file.assertionResults.map(a => ({
    name: `${file.name}:${a.fullName}`, status: a.status
  }))).sort((a,b) => a.name.localeCompare(b.name));
  const failed = outcomes.filter(a => a.status === 'failed').map(a => a.name);
  if (!outcomes.some(a => a.status === 'passed' || a.status === 'failed') ||
      report.testResults.some(file => file.status === 'failed' && !file.assertionResults.some(a => a.status === 'failed')) ||
      Boolean(report.success) !== (failed.length === 0)) throw new Error(`Invalid Vitest run in ${zone}`);
  return { failed, outcomes };
}

function checkTypes(box) {
  return box.exec(['sh', '-c', 'tsc --noEmit --pretty false >/tmp/types 2>&1; echo $?']).toString().trim() === '0';
}

export async function validate(repo, task, config) {
  let reference;
  const variants = {};
  for (const variant of config.variants) {
    const base = await snapshot(repo, task, variant);
    const baseline = await sandbox(base, box => {
      if (!checkTypes(box)) throw new Error('Base type check fails');
      const existing = tests(box, [], 'UTC');
      if (existing.failed.length) throw new Error('Base regression suite fails');
      box.injectTests();
      const hidden = config.zones.map(zone => tests(box, task.testPaths, zone));
      if (!hidden.some(r => r.failed.length)) throw new Error('No failing hidden assertion on base');
      return { existing, hidden };
    });
    const fixed = await snapshot(repo, task, variant, true);
    const expected = await sandbox(fixed, box => {
      if (!checkTypes(box)) throw new Error('Fixed type check fails');
      const results = [tests(box, [], 'UTC'), ...config.zones.map(zone => tests(box, task.testPaths, zone))];
      if (results.some(r => r.failed.length)) throw new Error('Historical solution fails');
      return results;
    });
    const fingerprint = JSON.stringify({ baseline, expected });
    if (reference && fingerprint !== reference) throw new Error('Variant changed test outcomes');
    reference = fingerprint;
    variants[variant] = base.stats;
  }
  return variants;
}

export async function score(snap, task, config, attempt) {
  if (attempt.stop !== 'finished') return { pass: false, reason: attempt.stop };
  if (!allowed(attempt.edits)) return { pass: false, reason: 'out-of-scope changes' };
  return sandbox(snap, box => {
    box.apply(attempt.edits);
    if (!checkTypes(box)) return { pass: false, reason: 'type check failed' };
    const existing = tests(box, [], 'UTC');
    if (existing.failed.length) return { pass: false, reason: 'regression', failed: existing.failed };
    box.injectTests();
    const failed = config.zones.flatMap(zone => tests(box, task.testPaths, zone).failed.map(name => ({ zone, name })));
    return { pass: !failed.length, failed };
  });
}
