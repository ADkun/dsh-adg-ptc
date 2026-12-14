// 源码契约：这些是 grep 就能判的红线，防止以后有人图省事写成随时间烂掉的样子。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8');

test('只认公开 DOM 契约：不用类名选择器（构建期哈希，每版都变）', () => {
  assert.doesNotMatch(src, /class\*=/);
  assert.doesNotMatch(src, /getElementsByClassName/);
  assert.doesNotMatch(src, /querySelector\(\s*['"`]\./);
});

test('不写死本机路径、不 !important、不 require 任何模块', () => {
  assert.doesNotMatch(src, /[A-Za-z]:\\\\/);
  assert.doesNotMatch(src, /!important/);
  assert.doesNotMatch(src, /require\(/);
});

test('不注册任何工具、不自带 import：它只是界面增强', () => {
  assert.doesNotMatch(src, /export const inject = \[[^\]]*tools/);
  assert.doesNotMatch(src, /^import /m);
});

test('服务名写对：等的是 modelDirectories（与官方模型位同源）', () => {
  assert.match(src, /'modelDirectories'/);
});

test('模块 id 与包名一致：adg-effort-scrub', () => {
  assert.match(src, /id:\s*'adg-effort-scrub'/);
});
