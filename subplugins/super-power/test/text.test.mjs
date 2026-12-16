// lib/text.mjs：整份正文单一来源，mtime + size 缓存。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readInstructionText } from '../lib/text.mjs';

function tmpFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-text-'));
  const file = path.join(dir, 'adg-super-power.md');
  if (content !== undefined) fs.writeFileSync(file, content);
  return file;
}

test('readInstructionText：缺文件 / 目录 / 空文件 → 空串，不发也不报错', () => {
  assert.equal(readInstructionText(tmpFile()), '');
  assert.equal(readInstructionText(os.tmpdir()), '');
  assert.equal(readInstructionText(tmpFile('   \n  ')), '');
});

test('readInstructionText：整份原样（只归一 CRLF 与首尾空白）', () => {
  const raw = '<SUPER-POWER INSTRUCTION BEGIN>\r\n## 预算\r\n正文\r\n<SUPER-POWER INSTRUCTION END>\r\n';
  assert.equal(
    readInstructionText(tmpFile(raw)),
    '<SUPER-POWER INSTRUCTION BEGIN>\n## 预算\n正文\n<SUPER-POWER INSTRUCTION END>',
  );
});

test('readInstructionText：mtime + size 不变就复用缓存，变了才重读', () => {
  const file = tmpFile('第一版');
  const cache = {};
  assert.equal(readInstructionText(file, cache), '第一版');
  assert.equal(readInstructionText(file, cache), '第一版');
  assert.equal(cache.file, file);

  fs.writeFileSync(file, '第二版');
  const later = new Date(fs.statSync(file).mtimeMs + 1000);
  fs.utimesSync(file, later, later);
  assert.equal(readInstructionText(file, cache), '第二版', '同大小但 mtime 变了，仍要重读');
  assert.equal(readInstructionText(file, cache), '第二版');

  fs.rmSync(file);
  assert.equal(readInstructionText(file, cache), '', '文件消失也要让缓存失效');
});
