// lib/text.mjs 的单元测试：两段正文的来源、frontmatter 剥离、缺文件时的空串语义。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { frameworkFile, readBudgetText, readFrameworkText, sectionTexts, stripFrontmatter } from '../lib/text.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-text-'));
}

test('stripFrontmatter：剥掉头段，没有头段就原样返回', () => {
  assert.equal(stripFrontmatter('---\nname: x\n---\n正文\n'), '正文\n');
  assert.equal(stripFrontmatter('# 没有头段\n正文'), '# 没有头段\n正文');
  assert.equal(stripFrontmatter('---\nname: x\n'), '---\nname: x\n', '只有开头没有结尾时不当成 frontmatter');
  assert.equal(stripFrontmatter('﻿---\nname: x\n---\n正文'), '正文', 'BOM 要能吃掉');
  assert.equal(stripFrontmatter(undefined), '');
});

test('readBudgetText：文件里写什么就发什么；缺文件 / 空文件 → 空串（这一段不发）', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'adg-super-power.md');
  assert.equal(readBudgetText(file), '');
  fs.writeFileSync(file, '   \n');
  assert.equal(readBudgetText(file), '');
  fs.writeFileSync(file, '## 预算\r\n\r\n随便花。\r\n');
  assert.equal(readBudgetText(file), '## 预算\n\n随便花。', 'CRLF 归一 + 去掉首尾空白');
});

test('readFrameworkText：读技能文件正文并剥掉 frontmatter；缺文件 → 空串', () => {
  const dir = tmpDir();
  const file = frameworkFile(dir);
  assert.equal(readFrameworkText(file), '');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '---\nname: thinking-framework\n---\n\n# 思维规范框架\n\n内容\n');
  assert.equal(readFrameworkText(file), '# 思维规范框架\n\n内容');
});

test('frameworkFile：默认落在 skills/thinking-framework/SKILL.md 上（不复制进本包）', () => {
  assert.equal(frameworkFile('/x/skills'), path.join('/x/skills', 'thinking-framework', 'SKILL.md'));
});

test('sectionTexts：两段一起取，缺什么就是空串，不补默认话术', () => {
  const dir = tmpDir();
  const text = path.join(dir, 'adg-super-power.md');
  const framework = path.join(dir, 'skills', 'thinking-framework', 'SKILL.md');
  assert.deepEqual(sectionTexts({ textFile: text, frameworkFile: framework }), { budget: '', framework: '' });
  fs.writeFileSync(text, '预算正文');
  fs.mkdirSync(path.dirname(framework), { recursive: true });
  fs.writeFileSync(framework, '框架正文');
  assert.deepEqual(sectionTexts({ textFile: text, frameworkFile: framework }), { budget: '预算正文', framework: '框架正文' });
});
