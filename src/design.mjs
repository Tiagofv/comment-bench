import { createHash } from 'node:crypto';

export const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function shuffled(items, seed) {
  return items.map(item => [digest([seed, item]), item]).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(pair => pair[1]);
}

export function plan(tasks, config) {
  const { size, seed, models, variants, repetitions, zones, turns, maxOutput, maxTokens } = config;
  if (![size, repetitions, turns, maxOutput, maxTokens].every(n => Number.isSafeInteger(n) && n > 0) || !seed)
    throw new Error('Positive integer limits and a seed are required');
  if (size > tasks.length) throw new Error(`Requested ${size} tasks but only ${tasks.length} qualified`);
  if (!models.length || !zones.length || !variants.includes('original') || variants.length < 2 ||
      variants.some(v => !['original','no-inline','none','no-jsdoc'].includes(v))) throw new Error('Invalid experiment arms');
  for (const entries of [models.map(m => m.id), variants, tasks.map(t => t.id), zones]) {
    if (entries.length !== new Set(entries).size) throw new Error('Duplicate identifier');
  }
  for (const model of models) if (![model.input, model.cached, model.output].every(n => Number.isFinite(n) && n >= 0))
    throw new Error('Supply USD rates per million tokens');
  const sample = shuffled(tasks.map(t => t.id), seed).slice(0, size);
  const blocks = [];
  for (const id of sample) for (const { id: model } of models) for (let rep = 1; rep <= repetitions; rep++)
    blocks.push({ id, model, rep });
  const schedule = shuffled(blocks, seed).flatMap(block => shuffled(variants, [seed, block]).map(variant => ({ ...block, variant })));
  return { config, tasks: sample.map(id => tasks.find(t => t.id === id)), schedule };
}

function summary(rows) {
  const totals = rows.reduce((a,r) => [a[0] + Number(r.pass), a[1] + r.tokens, a[2] + r.cost], [0,0,0]);
  return { attempts: rows.length, resolved: totals[0], resolution: totals[0] / rows.length,
    meanTokens: totals[1] / rows.length, costPerResolution: totals[0] ? totals[2] / totals[0] : null };
}

export function report({ config, tasks, schedule }, rows) {
  if (rows.length !== schedule.length || rows.some((row, i) => typeof row.pass !== 'boolean' ||
      !Number.isFinite(row.tokens) || !Number.isFinite(row.cost) || Object.keys(schedule[i]).some(k => row[k] !== schedule[i][k])))
    throw new Error('Incomplete or mismatched results');
  const results = [];
  for (const model of config.models) {
    const groups = tasks.map(t => rows.filter(r => r.model === model.id && r.id === t.id));
    const metrics = sample => Object.fromEntries(config.variants.map(v => [v, summary(sample.filter(r => r.variant === v))]));
    const arms = metrics(groups.flat());
    // Resample entire tasks, not individual repetitions or arms.
    const draws = [];
    for (let n = 0; n < 2000; n++) {
      const draw = groups.flatMap((_, i) => groups[parseInt(digest([config.seed,n,i]).slice(0,12),16) % groups.length]);
      draws.push(metrics(draw));
    }
    const contrasts = [];
    for (const variant of config.variants.filter(v => v !== 'original')) {
      for (const metric of ['resolution','meanTokens','costPerResolution']) {
        const delta = m => m[variant][metric] === null || m.original[metric] === null ? null : m[variant][metric] - m.original[metric];
        const samples = draws.map(delta).filter(x => x !== null).sort((a,b) => a-b);
        contrasts.push({ variant, metric, minusOriginal: delta(arms),
          ci95: groups.length > 1 && samples.length === draws.length ? [samples[49], samples[1949]] : null });
      }
    }
    results.push({ model: model.id, arms, contrasts });
  }
  return results;
}
