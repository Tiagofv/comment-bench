import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isProduction } from './variants.mjs';

const execFile = promisify(execFileCallback);
const DEFAULT_REPO = 'date-fns/date-fns';
const DEPENDENCY_FILES = new Set([
  'package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb', 'bun.lock',
]);

function date(value, name) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError(`${name} must be YYYY-MM-DD`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) throw new TypeError(`${name} must be a valid date`);
  return value;
}

async function run(repo, command, args) {
  try {
    const result = await execFile(command, args, { cwd: repo, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' });
    return result.stdout;
  } catch (error) {
    const detail = String(error.stderr || error.message || '').trim();
    throw new Error(`${command} ${args.join(' ')} failed${detail ? `: ${detail}` : ''}`, { cause: error });
  }
}

function remoteSlug(remote) {
  const value = remote.trim().replace(/\.git$/, '');
  const match = value.match(/(?:github\.com[/:])([^/]+\/[^/]+)$/i);
  return match ? match[1] : DEFAULT_REPO;
}

function issueNumbers(body) {
  const found = [];
  const seen = new Set();
  // Only closing keywords are treated as links; arbitrary #123 mentions are often unrelated.
  const pattern = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/|#)(\d+)\b/gi;
  for (const match of String(body || '').matchAll(pattern)) {
    const number = Number(match[1]);
    if (!seen.has(number)) { seen.add(number); found.push(number); }
  }
  return found;
}

function isTestPath(file) {
  return /^src\/(?:.*\/)?(?:[^/]+\.)?test\.ts$/.test(file);
}


function behaviorDiff(patch) {
  const lines = patch.split('\n').filter((line) => /^[+-]/.test(line) && !/^(\+{3}|-{3})/.test(line));
  return lines.some((line) => {
    const text = line.slice(1).trim();
    if (!text || text.startsWith('//') || text.startsWith('/*') || text.startsWith('*') || text.startsWith('*/')) return false;
    if (/^(?:type|interface)\s+[A-Za-z_$]/.test(text)) return false;
    if (/^import\s+type\b/.test(text) || /^export\s+type\b/.test(text)) return false;
    return true;
  });
}

async function fileAtBase(repo, base, file) {
  try { return await run(repo, 'git', ['show', `${base}:${file}`]); } catch { return ''; }
}

async function discover({ repo, from, to, out }) {
  if (!path.isAbsolute(repo) || !path.isAbsolute(out)) throw new TypeError('repo and out must be absolute paths');
  from = date(from, 'from');
  to = date(to, 'to');
  if (from > to) throw new RangeError('from must not be after to');
  await mkdir(out, { recursive: true });

  const remote = await run(repo, 'git', ['config', '--get', 'remote.origin.url']).catch(() => '');
  const slug = remoteSlug(remote);
  const listing = await run(repo, 'gh', ['pr', 'list', '--repo', slug, '--state', 'merged', '--search', `merged:${from}..${to}`, '--limit', '1000', '--json', 'number,mergeCommit,mergedAt,title,body']);
  let prs;
  try { prs = JSON.parse(listing); } catch (error) { throw new Error('gh returned invalid PR JSON', { cause: error }); }
  if (!Array.isArray(prs)) throw new Error('gh PR listing was not an array');
  if (prs.length >= 1000) throw new Error('gh PR listing reached the 1000-result limit; narrow the date range');

  const candidates = [];
  const exclusions = [];
  for (const pr of prs.sort((a, b) => Number(a.number) - Number(b.number))) {
    const id = String(pr.number);
    const reasons = [];
    const mergedAtRaw = String(pr.mergedAt || '');
    const mergedAt = mergedAtRaw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(mergedAt) || mergedAt < from || mergedAt > to) {
      reasons.push('merge date outside requested inclusive range');
    }
    const fixed = pr.mergeCommit?.oid || pr.mergeCommit?.sha;
    if (!fixed) reasons.push('missing merge commit');
    let base = '';
    let changed = [];
    let productionPatch = '';
    if (fixed) {
      try {
        const parents = (await run(repo, 'git', ['rev-list', '--parents', '-n', '1', fixed])).trim().split(/\s+/);
        if (parents.length < 2) reasons.push('merge commit has no first parent');
        else base = parents[1];
      } catch { reasons.push('merge commit is unavailable in local clone'); }
      if (base) {
        try { changed = (await run(repo, 'git', ['diff', '--name-only', '-z', base, fixed])).split('\0').filter(Boolean); }
        catch { reasons.push('unable to inspect merge diff'); }
        // Production patch is read below after the changed-path gate.
      }
    }
    const source = changed.filter(isProduction);
    const tests = changed.filter(isTestPath);
    if (base && source.length) {
      productionPatch = await run(repo, 'git', ['diff', '--no-ext-diff', '--unified=3', base, fixed, '--', ...source]).catch(() => '');
      if (!productionPatch) reasons.push('unable to read production patch');
    }
    if (changed.some((file) => /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(file) && !isProduction(file) && !isTestPath(file))) reasons.push('non-test non-production code files changed');
    if (!source.length) reasons.push('no production src .ts change');
    if (!tests.length) reasons.push('no src test.ts change');
    if (source.length && productionPatch && !behaviorDiff(productionPatch)) reasons.push('production changes are nonbehavioral');
    const dependencyChanges = changed.filter((file) => DEPENDENCY_FILES.has(file) || file.startsWith('.github/'));
    if (dependencyChanges.length) reasons.push('dependency or workflow files changed');
    if (base) {
      const tree = await run(repo, 'git', ['ls-tree', '-r', '--name-only', base]).catch(() => '');
      const files = new Set(tree.split('\n').filter(Boolean));
      if (!files.has('pnpm-lock.yaml') && !files.has('package-lock.json')) reasons.push('pnpm or npm lockfile absent at base');
      const packageJson = files.has('package.json') ? await fileAtBase(repo, base, 'package.json') : '';
      const vitestConfig = [...files].some((file) => /(^|\/)(?:vitest\.config\.|vite\.config\.).*/.test(file));
      if (!/vitest/i.test(packageJson) && !vitestConfig) reasons.push('Vitest absent at base');
    }
    const linked = issueNumbers(pr.body);
    if (linked.length !== 1) reasons.push(linked.length ? 'expected exactly one linked original issue' : 'no linked original issue');
    if (/```(?:diff|patch)|diff --git|^\+\+\+ |^--- |^@@\s/m.test(String(pr.body || ''))) reasons.push('PR body contains a solution patch or diff');
    if (reasons.length) {
      exclusions.push({ id, reasons });
      continue;
    }
    let issue;
    try {
      const [owner, name] = slug.split('/');
      const query = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){number title body lastEditedAt}}}';
      const raw = await run(repo, 'gh', ['api', 'graphql', '-f', `query=${query}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `number=${linked[0]}`]);
      issue = JSON.parse(raw).data?.repository?.issue;
      if (!issue) throw new Error('issue missing');
    } catch { exclusions.push({ id, reasons: ['linked issue could not be retrieved'] }); continue; }
    if (issue.lastEditedAt && mergedAtRaw && new Date(issue.lastEditedAt) > new Date(mergedAtRaw)) {
      exclusions.push({ id, reasons: ['linked issue was edited after the fix'] });
      continue;
    }
    if (/```(?:diff|patch)|diff --git|^\+\+\+ |^@@\s/m.test(issue.body || '')) {
      exclusions.push({ id, reasons: ['issue contains a solution patch or diff'] });
      continue;
    }
    const testPatch = await run(repo, 'git', ['diff', '--no-ext-diff', '--unified=3', base, fixed, '--', ...tests]);
    candidates.push({ id, base, fixed, prompt: `${issue.title || ''}\n\n${issue.body || ''}`.trim(), issue: Number(issue.number || linked[0]), tests: testPatch, testPaths: tests });
  }
  candidates.sort((a, b) => Number(a.id) - Number(b.id));
  exclusions.sort((a, b) => Number(a.id) - Number(b.id));
  await writeFile(path.join(out, 'candidates.json'), `${JSON.stringify(candidates, null, 2)}\n`);
  await writeFile(path.join(out, 'exclusions.json'), `${JSON.stringify(exclusions, null, 2)}\n`);
  return { candidates, exclusions };
}

export { discover };
