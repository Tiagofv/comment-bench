import * as ts from 'typescript';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const VARIANTS = new Set(['original', 'no-inline', 'none', 'no-jsdoc']);
const LICENSE_RE = /(?:^|\n|\r)(?:\/\*[\s\S]*?\b(?:copyright|license|licensed)\b[\s\S]*?\*\/|\/\/[^\n\r]*\b(?:copyright|license|licensed)\b)/i;
const DIRECTIVE_RE = /^(?:\s*(?:[@#]\s*(?:ts-|eslint|prettier|jest|vitest|istanbul|v8-|__PURE__)|(?:eslint|tslint|prettier)-|(?:istanbul|c8)\s+ignore|(?:sourceMappingURL|sourceURL)\s*=|webpack[A-Z]|@__PURE__))\b/i;

// Let the parser resolve regexes and template tails. A standalone scanner
// cannot distinguish these from division and ordinary braces. Scan only
// trivia gaps between parsed tokens, including leading/trailing file trivia.
function parse(text, collectComments) {
  const source = ts.createSourceFile('input.ts', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
  const tokens = [], comments = [];
  let cursor = 0;
  function visit(node) {
    if (ts.isJSDoc(node)) return;
    if (!ts.isToken(node)) {
      for (const child of node.getChildren(source)) visit(child);
      return;
    }
    const start = node.getStart(source);
    if (collectComments && start > cursor) {
      scanner.setText(text, cursor, start - cursor);
      let kind;
      while ((kind = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
        if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
          comments.push({ start: scanner.getTokenPos(), end: scanner.getTextPos(), kind, text: scanner.getTokenText() });
        }
      }
    }
    tokens.push(`${node.kind}:${text.slice(start, node.end)}`);
    cursor = node.end;
  }
  visit(source);
  return { tokens, comments };
}

function isJsDoc(comment) {
  return comment.kind === ts.SyntaxKind.MultiLineCommentTrivia && comment.text.startsWith('/**') && !comment.text.startsWith('/***');
}

function preserveComment(comment) {
  const body = comment.text.slice(2, comment.text.endsWith('*/') ? -2 : undefined);
  return LICENSE_RE.test(comment.text) || comment.text.startsWith('///') || DIRECTIVE_RE.test(body);
}

function shouldRemove(comment, variant) {
  if (variant === 'original') return false;
  if (preserveComment(comment)) return false;
  if (variant === 'no-inline') return !isJsDoc(comment);
  if (variant === 'none') return true;
  if (variant === 'no-jsdoc') return isJsDoc(comment);
  throw new RangeError(`Unknown variant: ${variant}`);
}

export function transform(text, variant = 'original') {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  if (!VARIANTS.has(variant)) throw new RangeError(`Unknown variant: ${variant}`);
  if (variant === 'original') return text;
  const { tokens, comments } = parse(text, true);
  let cursor = 0, result = '';
  for (const comment of comments) {
    if (!shouldRemove(comment, variant)) continue;
    const { start, end } = comment;
    const breaks = comment.text.replace(/[^\r\n\u2028\u2029]/g, '');
    const separate = start && end < text.length && !/\s/.test(text[start - 1] + text[end]);
    result += text.slice(cursor, start) + (breaks || (separate ? ' ' : ''));
    cursor = end;
  }
  if (!cursor) return text;
  result += text.slice(cursor);
  const after = parse(result, false).tokens;
  if (tokens.length !== after.length || tokens.some((token,i) => token !== after[i]))
    throw new Error('Comment removal changed executable tokens');
  return result;
}

function normalizeRepoPath(file) {
  return file.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+/g, '/');
}

export function isProduction(file) {
  if (typeof file !== 'string') return false;
  const p = normalizeRepoPath(file);
  if (!p.startsWith('src/') || !p.endsWith('.ts')) return false;
  const parts = p.split('/');
  const base = parts.at(-1);
  if (parts.includes('test') || parts.includes('tests') || parts.includes('__tests__') || parts.includes('helpers') || parts.includes('helper')) return false;
  if (/\.(?:test|spec)\.ts$/i.test(base) || /(?:^|[-_.])(?:test|spec|fixture|fixtures|helper|helpers)\.ts$/i.test(base)) return false;
  return true;
}

async function productionFiles(root) {
  const out = [];
  async function visit(dir, relative = '') {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full, rel);
      else if (isProduction(rel)) out.push(full);
    }
  }
  await visit(path.join(root, 'src'), 'src');
  return out;
}

export async function transformTree(root, variant = 'original') {
  if (!VARIANTS.has(variant)) throw new RangeError(`Unknown variant: ${variant}`);
  const files = await productionFiles(root);
  let changed = 0;
  let bytes = 0;
  for (const file of files) {
    const input = await fs.readFile(file, 'utf8');
    const output = transform(input, variant);
    if (output !== input) {
      await fs.writeFile(file, output, 'utf8');
      changed++;
      bytes += Buffer.byteLength(output) - Buffer.byteLength(input);
    }
  }
  return { files: files.length, changed, bytes };
}
