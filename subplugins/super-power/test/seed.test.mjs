// defaults/adg-super-power.txt 是首装种子：它只承载 order 99 那一段的正文。
// 一级标题就是这段正文的分节清单 —— 它一增，就说明有**别处**的正文被复制进来了。
// 最典型的是思维框架：order 101 已经从 skills/thinking-framework/SKILL.md 现读，种里再放一遍，
// 新装的机器上同一段话就会发两遍（而且两处的末句已经各自漂移过，见 AGENTS.md 红线 R2）。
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

test('seed：一级标题正好是 order 99 那几节，没有把别处的正文复制进来', () => {
  const raw = fs.readFileSync(SEED, 'utf8').replace(/\r\n/g, '\n');
  const h1 = raw
    .split('\n')
    .filter((line) => /^# \S/.test(line))
    .map((line) => line.slice(2).trim());
  assert.deepEqual(h1, ['预算', '执行框架'], '种子只放 order 99 那段正文；多出来的标题=别处正文被复制进来');
  assert.ok(raw.trim().length > 0, '种子不能是空的（空的等于那一段不发）');
  assert.ok(raw.includes('wz/无子/wuzi'), '用户暗号唯一的家在这里：要搬走就得先给它另一处家与机检');
});
