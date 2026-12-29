import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { transformTree, isProduction } from './variants.mjs';

const node = 'node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34';
const limit = 128 * 1024 * 1024;
function command(program, args, input, cwd) {
  const r = spawnSync(program, args, { cwd, input, maxBuffer: limit, timeout: 600_000 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${program} ${args[0]} failed: ${r.stderr.toString().slice(-1500)}`);
  return r.stdout;
}

// Only dependency manifests enter the image. The agent never receives an
// image layer containing an original or fixed source tree.
function dependencies(root, base) {
  const image = `comment-bench:${base}`;
  const npm = existsSync(join(root, 'package-lock.json'));
  const lock = npm ? 'package-lock.json' : 'pnpm-lock.yaml';
  const install = npm ? 'npm ci --ignore-scripts --no-fund --no-audit' :
    'npm install -g pnpm@10.12.1 && pnpm install --ignore-scripts --frozen-lockfile';
  const dockerfile = `FROM ${node}
WORKDIR /deps
COPY package.json ${lock} ./
RUN ${install} && test ! -e node_modules/date-fns
WORKDIR /repo
USER node
`;
  const dir = mkdtempSync(join(tmpdir(), 'cb-build-'));
  try {
    command('cp', [join(root, 'package.json'), join(root, lock), dir]);
    command('docker', ['build', '-q', '-t', image, '-f', '-', dir], dockerfile);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return image;
}

export async function snapshot(repo, task, variant, fixed = false) {
  const root = mkdtempSync(join(tmpdir(), 'cb-src-'));
  try {
    const sha = fixed ? task.fixed : task.base;
    if (![sha, task.base].every(x => /^[a-f0-9]{40}$/.test(x))) throw new Error('Expected full commit IDs');
    const git = (...args) => command('git', ['-C', repo, ...args]);
    if (/^(120000|160000) /m.test(git('ls-tree', '-r', sha).toString())) throw new Error('Symlink or submodule in snapshot');
    command('tar', ['-xf', '-', '-C', root], git('archive', '--format=tar', sha));
    const image = dependencies(root, task.base);
    const stats = await transformTree(root, variant);
    const pack = (...files) => command('tar', ['-C', root, '-cf', '-', ...files]);
    const source = pack('.');
    if (!fixed) command('git', ['apply', '--whitespace=nowarn', '-'], task.tests, root);
    const hidden = pack(...task.testPaths);
    return { image, source, hidden, stats };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// Compute an inventory inside the container. Never unpack agent-controlled
// tar files on the host. Only regular, in-scope TypeScript changes can cross.
const inventory = `
const fs = require('fs'), crypto = require('crypto');
const before = JSON.parse(fs.readFileSync(0, 'utf8'));
const files = Object.create(null);
function visit(dir) {
  for (const entry of fs.readdirSync(dir || '.', {withFileTypes:true})) {
    const path = dir ? dir + '/' + entry.name : entry.name;
    if (path === 'node_modules') continue;
    if (entry.isDirectory()) { visit(path); continue; }
    if (!entry.isFile()) throw Error('Non-regular file: ' + path);
    const data = fs.readFileSync(path);
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    if (!before) files[path] = hash;
    else if (before[path] !== hash) files[path] = data.toString('utf8');
    if (before) delete before[path];
  }
}
visit('');
for (const path of Object.keys(before || {})) files[path] = null;
process.stdout.write(JSON.stringify(files));`;

export function allowed(edits) {
  return Object.keys(edits).every(file => isProduction(file) &&
    !file.includes('\\') && file.split('/').every(part => part && !part.startsWith('.')));
}

export async function sandbox(snap, callback) {
  const docker = (args, input) => command('docker', args, input);
  const id = docker(['run', '-d', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--pids-limit=256', '--cpus=2', '--memory=4g',
    '--tmpfs', '/repo:rw,exec,uid=1000,gid=1000,size=512m', '--tmpfs', '/tmp:rw,exec,size=512m',
    '-e', 'TZ=UTC', '-e', 'HOME=/tmp', '-e', 'PATH=/deps/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
    snap.image, 'sleep', '3600']).toString().trim();
  const exec = (args, input) => docker(['exec', '-i', id, ...args], input);
  const extract = archive => exec(['tar', '-xf', '-'], archive);
  const scan = previous => JSON.parse(exec(['node', '-e', inventory], JSON.stringify(previous)));
  try {
    extract(snap.source);
    exec(['ln', '-s', '/deps/node_modules', 'node_modules']);
    return await callback({
      exec,
      injectTests: () => extract(snap.hidden),
      capture() {
        const before = scan(null);
        return () => scan(before);
      },
      apply(edits) {
        if (!allowed(edits)) throw new Error('Out-of-scope edits');
        exec(['node', '-e', `const fs = require('fs');
          for (const [file,data] of Object.entries(JSON.parse(fs.readFileSync(0,'utf8')))) {
            if (data === null) fs.unlinkSync(file);
            else { fs.mkdirSync(require('path').dirname(file), {recursive:true}); fs.writeFileSync(file,data); }
          }`], JSON.stringify(edits));
      },
      shell(script) {
        const r = spawnSync('docker', ['exec', id, 'timeout', '-k', '2', '90', 'sh', '-c', script],
          { encoding: 'utf8', timeout: 100_000, maxBuffer: 4 * 1024 * 1024 });
        if (r.error && r.error.code !== 'ENOBUFS') throw r.error;
        return `exit ${r.status ?? 'output limit'}\n${r.stdout}\n${r.stderr}`.slice(0, 16000);
      }
    });
  } finally { docker(['rm', '-f', id]); }
}
