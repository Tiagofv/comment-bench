import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { discover } from '../src/discover.mjs';

const exec = promisify(execFile);
const git = (cwd, ...args) => exec('git', args, { cwd });

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'date-fns-discover-'));
  await mkdir(path.join(root, 'src/foo'), { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { vitest: '^3.0.0' } }));
  await writeFile(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  await writeFile(path.join(root, 'src/index.ts'), 'export const answer = 1;\n');
  await writeFile(path.join(root, 'src/foo/test.ts'), 'import { answer } from "../index";\nexpect(answer).toBe(1);\n');
  await git(root, 'init');
  await git(root, 'config', 'user.email', 'test@example.com');
  await git(root, 'config', 'user.name', 'Test');
  async function revision(message, ...parents) {
    await git(root, 'update-index', '--add', '--', 'package.json', 'pnpm-lock.yaml', 'src/index.ts', 'src/foo/test.ts');
    const tree = (await git(root, 'write-tree')).stdout.trim();
    return (await git(root, 'commit-tree', tree, '-m', message, ...parents.flatMap(p => ['-p', p]))).stdout.trim();
  }
  const base = await revision('base');
  await writeFile(path.join(root, 'src/index.ts'), 'export const answer = 2;\n');
  await writeFile(path.join(root, 'src/foo/test.ts'), 'import { answer } from "../index";\nexpect(answer).toBe(2);\n');
  const feature = await revision('fix behavior', base);
  const merge = await revision('Merge pull request #7', base, feature);
  await git(root, 'remote', 'add', 'origin', 'https://github.com/date-fns/date-fns.git');
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  const gh = path.join(bin, 'gh');
  await writeFile(gh, `#!/bin/sh
if [ "$1" = pr ]; then
  printf '%s' '[{"number":7,"mergeCommit":{"oid":"${merge}"},"mergedAt":"2026-01-02T12:00:00Z","title":"fix","body":"Fixes #42"}]'
elif [ "$1" = api ]; then
  printf '%s' '{"data":{"repository":{"issue":{"number":42,"title":"Wrong answer","body":"The answer is incorrect.","lastEditedAt":null}}}}'
fi
`);
  await chmod(gh, 0o755);
  return { root, base, merge, bin };
}

test('discovers an eligible merged PR and writes stable artifacts', async () => {
  const f = await fixture();
  const out = path.join(f.root, 'out');
  const oldPath = process.env.PATH;
  process.env.PATH = `${f.bin}:${oldPath}`;
  try {
    const result = await discover({ repo: f.root, from: '2026-01-01', to: '2026-01-03', out });
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].id, '7');
    assert.equal(result.candidates[0].base, f.base);
    assert.equal(result.candidates[0].fixed, f.merge);
    assert.equal(result.candidates[0].issue, 42);
    assert.deepEqual(result.candidates[0].testPaths, ['src/foo/test.ts']);
    assert.match(result.candidates[0].tests, /answer\).toBe\(2\)/);
    assert.deepEqual(JSON.parse(await readFile(path.join(out, 'candidates.json'))), result.candidates);
  } finally {
    process.env.PATH = oldPath;
    await rm(f.root, { recursive: true, force: true });
  }
});

test('rejects a PR outside the requested merge-date interval', async () => {
  const f = await fixture();
  const out = path.join(f.root, 'out');
  const oldPath = process.env.PATH;
  process.env.PATH = `${f.bin}:${oldPath}`;
  try {
    const result = await discover({ repo: f.root, from: '2026-02-01', to: '2026-02-03', out });
    assert.equal(result.candidates.length, 0);
    assert.equal(result.exclusions[0].id, '7');
    assert.match(result.exclusions[0].reasons[0], /outside/);
  } finally {
    process.env.PATH = oldPath;
    await rm(f.root, { recursive: true, force: true });
  }
});
