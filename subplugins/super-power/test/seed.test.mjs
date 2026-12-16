// defaults/adg-super-power.txt 是唯一注入种子：整份原样发，所以首尾围栏与尾句必须钉住。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SEED = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'defaults',
  'adg-super-power.txt',
);

test('seed：整份围栏 + 定稿尾句，正文含预算 / 思维规范框架', () => {
  const raw = fs.readFileSync(SEED, 'utf8').replace(/\r\n/g, '\n');
  const lines = raw.replace(/\n$/, '').split('\n');
  assert.equal(lines[0], '<SUPER-POWER INSTRUCTION BEGIN>');
  assert.equal(lines[lines.length - 3], '<SUPER-POWER INSTRUCTION END>', '围栏后只留一句尾句');
  assert.equal(lines[lines.length - 2], '');
  assert.equal(lines[lines.length - 1], 'Follow the SUPER-POWER INSTRUCTION from now on until the system says otherwise.');
  assert.deepEqual(
    lines.filter((line) => /^## \S/.test(line)).map((line) => line.slice(3).trim()),
    ['预算', '思维规范框架'],
  );
  assert.ok(raw.includes('思考过程'), '整份思维规范框架随种子一起进');
  assert.ok(raw.includes('验证与质量控制'), '框架末节也在，不许只搬一半');
});
