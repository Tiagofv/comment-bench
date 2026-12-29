import test from 'node:test';
import assert from 'node:assert/strict';
import { transform, isProduction } from '../src/variants.mjs';

test('original is byte-for-byte unchanged', () => {
  const source = '/* hello */\r\nconst x = `/* not a comment */`;\r\n';
  assert.equal(transform(source, 'original'), source);
});

test('no-inline retains JSDoc but removes ordinary comments', () => {
  const source = '/** API docs */\nconst x = 1 /* implementation */;\n';
  assert.equal(transform(source, 'no-inline'), '/** API docs */\nconst x = 1 ;\n');
});

test('none and no-jsdoc preserve directives and licenses', () => {
  const source = '/* Copyright 2024 */\n// @ts-ignore\n/** docs */\n// ordinary\nconst x = 1;\n';
  assert.equal(transform(source, 'none'), '/* Copyright 2024 */\n// @ts-ignore\n\n\nconst x = 1;\n');
  assert.equal(transform(source, 'no-jsdoc'), '/* Copyright 2024 */\n// @ts-ignore\n\n// ordinary\nconst x = 1;\n');
});

test('comment removal keeps lexical tokens separated and leaves literals intact', () => {
  const source = String.raw`const a/*x*/b = "/*x*/"; const r = /\/\*x\//;`;
  assert.equal(transform(source, 'none'), String.raw`const a b = "/*x*/"; const r = /\/\*x\//;`);
});

test('isProduction accepts only production TypeScript under src', () => {
  assert.equal(isProduction('src/index.ts'), true);
  assert.equal(isProduction('src/lib/math.ts'), true);
  for (const file of ['src/index.test.ts', 'src/index.spec.ts', 'src/helpers.ts', 'src/test/fixture.ts', 'test/index.ts', 'src/index.js']) {
    assert.equal(isProduction(file), false, file);
  }
});
