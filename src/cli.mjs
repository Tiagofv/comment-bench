import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { discover } from './discover.mjs';
import { plan, report, digest } from './design.mjs';
import { validate, score } from './evaluate.mjs';
import { attempt } from './agent.mjs';
import { snapshot } from './sandbox.mjs';

const [stage, directory, ...args] = process.argv.slice(2);
if (!directory) throw new Error('Usage: npm run bench -- <discover|validate|freeze|run|evaluate|report> WORKDIR [arguments]');
const out = resolve(directory);
const repo = resolve(process.env.DATE_FNS_REPO ?? 'work/date-fns.git');
const file = name => join(out, `${name}.json`);
const load = name => JSON.parse(readFileSync(file(name), 'utf8'));
function save(name, data) {
  const target = file(name);
  writeFileSync(`${target}.tmp`, JSON.stringify(data, null, 2) + '\n');
  renameSync(`${target}.tmp`, target);
}

if (stage === 'discover') {
  if (existsSync(file('candidates'))) throw new Error('Choose a fresh output directory');
  const { candidates, exclusions } = await discover({ repo, from: args[0], to: args[1], out });
  save('window', { from: args[0], to: args[1] });
  console.log({ candidates: candidates.length, excluded: exclusions.length });
} else if (stage === 'validate') {
  if (existsSync(file('plan'))) throw new Error('Plan already frozen');
  const config = JSON.parse(readFileSync(args[0], 'utf8'));
  const eligible = [], excluded = [];
  for (const task of load('candidates')) {
    console.log(`Validating #${task.id}`);
    try {
      const stats = await validate(repo, task, config);
      eligible.push({ ...task, stats });
    } catch (error) {
      console.error(`#${task.id}: ${error.message}`);
      excluded.push({ id: task.id, reason: error.message });
    }
  }
  save('validation', { config, eligible, excluded });
  console.log({ eligible: eligible.length, excluded: excluded.length });
} else if (stage === 'freeze') {
  if (existsSync(file('plan'))) throw new Error('Plan already frozen');
  const { config, eligible, excluded } = load('validation');
  if (excluded.length && !args.includes('--reviewed-exclusions')) throw new Error('Inspect validation failures before freezing; then pass --reviewed-exclusions');
  const design = plan(eligible, config);
  save('plan', design);
  console.log(`Publish plan digest before running: ${digest(design)}`);
} else {
  const design = load('plan');
  const { config, tasks, schedule } = design;
  const hash = digest(design);
  const folder = `runs/${hash}`;
  const key = i => `${folder}/${String(i).padStart(6, '0')}`;
  if (stage === 'report') {
    const rows = schedule.map((_,i) => load(`${key(i)}-score`));
    const results = report(design, rows);
    save('report', { hash, results });
    console.log(JSON.stringify(results, null, 2));
  } else {
    if (!['run','evaluate'].includes(stage)) throw new Error('Unknown stage');
    if (stage === 'run' && (!process.env.OPENAI_API_KEY || args[0] !== hash)) throw new Error('Paid run requires OPENAI_API_KEY and the exact published plan digest');
    mkdirSync(join(out, folder), { recursive: true });
    for (const [i, entry] of schedule.entries()) {
      const task = tasks.find(t => t.id === entry.id);
      const name = key(i);
      if (existsSync(file(stage === 'run' ? name : `${name}-score`))) continue;
      console.log(`${stage} ${i+1}/${schedule.length}`);
      const snap = await snapshot(repo, task, entry.variant);
      if (stage === 'run') {
        const log = join(out, `${name}.jsonl`);
        writeFileSync(log, '', { flag: 'wx' });
        const model = config.models.find(m => m.id === entry.model);
        const result = await attempt(snap, task.prompt, model, config, event => appendFileSync(log, JSON.stringify(event) + '\n'));
        save(name, result);
      } else {
        const result = load(name);
        const outcome = await score(snap, task, config, result);
        const { edits, ...metrics } = result;
        save(`${name}-score`, { ...entry, ...metrics, ...outcome, files: Object.keys(edits) });
      }
    }
  }
}
