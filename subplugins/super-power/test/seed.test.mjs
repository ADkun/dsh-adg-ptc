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

test('seed：整份围栏 + 定稿尾句，围栏内有正文', () => {
  const raw = fs.readFileSync(SEED, 'utf8').replace(/\r\n/g, '\n');
  const lines = raw.replace(/\n$/, '').split('\n');
  assert.equal(lines[0], '<SUPER-POWER INSTRUCTION BEGIN>');
  assert.equal(lines[lines.length - 3], '<SUPER-POWER INSTRUCTION END>', '围栏后只留一句尾句');
  assert.equal(lines[lines.length - 2], '');
  assert.equal(lines[lines.length - 1], 'Follow the SUPER-POWER INSTRUCTION from now on until the system says otherwise.');
  const body = lines.slice(1, lines.length - 3).join('\n').trim();
  assert.ok(body.length > 0, '围栏内必须有正文，不许只留空壳');
});
