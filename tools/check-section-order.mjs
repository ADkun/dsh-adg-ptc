#!/usr/bin/env node
// 段次序契约机检：系统提示词里「谁插在哪」这件事，此前只写在五处注释里，没有主人。
//
// 为什么需要它：skill-inject 的 100、super-power 的 99/101 是一条**夹心**关系（注释承诺「99 与 101 把 100
// 夹在中间」），tool-parallel 的 810 承诺「落在平台工具段 800 之后、文件引用段 900 之前」，harness-identity
// 的三段 shadow 用的是平台自己的 -1000/1e4/1e5 并在 settings 里镜像了一份。这五处各自改动都不会报错，
// 只会让正文的阅读顺序悄悄变掉 —— 而顺序错了不产生任何日志，只有人读提示词时才发现。
//
// 它钉四件事：
//   1. 可见区间的号仍是契约里的那四个，且 99 < 100 < 101（夹心没散）、两两不重复；
//   2. shadow 段仍是平台的那三个号，且落在这个区间之外（不抢正文位置）；settings 的镜像与 harness 逐项相等；
//   3. 仓库里每一处 section 注册都在下面的 WRITERS 表里登记过 —— 新增写者必须先在这里写清它插在哪；
//   4. delegate 的 persona 次序走 getSectionOrder() 派生，不许写死数字（写死就等于把平台次序复制一份）。
//
// 载体是**文本扫描**，不是 import：tools/ 全树零第三方依赖、干净克隆可离线跑（红线 5 同源）；
// 而 index.mjs 会 import @deepseek-ai/*，那是装进 profile 之后才存在的东西。
// 退出码：0 通过 / 1 有 ERROR / 2 读不到受检文件。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const errors = [];
const warns = [];
const read = (rel) => {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) {
    console.error(`读不到受检文件：${rel}`);
    process.exit(2);
  }
  return fs.readFileSync(abs, 'utf8');
};

/* ── 1. 可见区间：写进 prompt 正文的四段，号是契约不是参数 ─────────────────────────── */
// order 99 / 100 / 101 是一条夹心：super-power 的两段把 skill-inject 的技能正文夹在中间，
// 读起来是「预算提示 → 技能正文 → 方法论」；810 是并行指引，落在平台工具段 800 之后。
const BAND = [
  { file: 'subplugins/super-power/index.mjs', name: 'adg:super-power:budget', order: 99, recipe: /export const ORDER_BUDGET = (-?\d+);/ },
  { file: 'subplugins/skill-inject/lib/section.mjs', name: 'adg:skill-inject', order: 100, recipe: /export const SECTION_ORDER = (-?\d+);/ },
  { file: 'subplugins/super-power/index.mjs', name: 'adg:super-power:framework', order: 101, recipe: /export const ORDER_FRAMEWORK = (-?\d+);/ },
  { file: 'subplugins/tool-parallel/index.mjs', name: 'adg:tool-parallel', order: 810, recipe: /name: 'adg:tool-parallel',[\s\S]{0,400}?order: (-?\d+),/ },
];

const bandValues = [];
for (const site of BAND) {
  const text = read(site.file);
  const m = text.match(site.recipe);
  if (m === null) {
    errors.push(`${site.file} 里找不到 ${site.name} 的 order 声明（判据形状变了？契约表要跟着改）`);
    continue;
  }
  const value = Number(m[1]);
  bandValues.push({ name: site.name, order: value });
  if (value !== site.order) {
    errors.push(`${site.name} 的 order 是 ${value}，契约表记的是 ${site.order} —— 改成新号要在 BAND 表里写明理由`);
  }
}

// 夹心与去重：直接对**读到的值**算，而不是对表里的期望值算 —— 表改了也要重新过这一关。
const byName = new Map(bandValues.map((x) => [x.name, x.order]));
const budget = byName.get('adg:super-power:budget');
const inject = byName.get('adg:skill-inject');
const framework = byName.get('adg:super-power:framework');
if (budget !== undefined && inject !== undefined && framework !== undefined && !(budget < inject && inject < framework)) {
  errors.push(`夹心散了：super-power:budget=${budget} / skill-inject=${inject} / super-power:framework=${framework}，要求 budget < inject < framework`);
}
const seenOrder = new Map();
for (const x of bandValues) {
  if (seenOrder.has(x.order)) errors.push(`可见区间里 ${seenOrder.get(x.order)} 与 ${x.name} 同占 order ${x.order}`);
  else seenOrder.set(x.order, x.name);
  if (x.order < 0) errors.push(`${x.name} 的 order ${x.order} 落在 0 之前 —— 可见正文不该跑到平台自己的段前面`);
}

/* ── 2. shadow 区间：harness-identity 遮蔽别人的段，号必须等于平台自己的号 ────────────── */
// 号不是我们挑的：-1000 / 1e4 / 10100 是平台的 SECTION_ORDERS 值。它落在可见区间之外，才不会抢正文位置；
// 它必须等于平台的号，否则同名替换不生效（遮蔽靠的是 name 一致，order 只要求有限数）。
const SHADOW = [
  { name: 'harness:identity', order: -1000 },
  { name: 'harness:source', order: 10000 },
  { name: 'app:web-surface', order: 10100 },
];
const shadowRows = (text, tag) => {
  const rows = [...text.matchAll(/name: '([^']+)', order: (-?\d+), complete: (true|false)/g)].map((m) => ({
    name: m[1],
    order: Number(m[2]),
    complete: m[3] === 'true',
  }));
  if (rows.length === 0) errors.push(`${tag} 里解析不到任何 { name, order, complete } 行（判据形状变了？）`);
  return rows;
};
const harnessRows = shadowRows(read('subplugins/harness-identity/lib/section.mjs'), 'harness-identity/lib/section.mjs');
const settingsRows = shadowRows(read('subplugins/settings/lib/sections.mjs'), 'settings/lib/sections.mjs');

for (const [index, want] of SHADOW.entries()) {
  const got = harnessRows[index];
  if (got === undefined) continue;
  if (got.name !== want.name || got.order !== want.order) {
    errors.push(`harness-identity 第 ${index + 1} 段是 ${got.name}@${got.order}，契约表记的是 ${want.name}@${want.order}`);
  }
  if (got.order >= 0 && got.order < 1000) {
    errors.push(`${got.name} 的 shadow order ${got.order} 落进了可见区间 —— 会与正文段抢位置`);
  }
}
// settings 不能再 import harness-identity 那个包（profile 里可能只装一半），所以镜像一份；
// 两边一致靠这条机检钉住（settings 自己那条漂移用例只看得见自己这一侧）。
if (JSON.stringify(harnessRows) !== JSON.stringify(settingsRows)) {
  errors.push('settings/lib/sections.mjs 的 SECTION_CATALOG 与 harness-identity 的 SECTION_TARGETS 不再逐项相等');
}

/* ── 3. 写者登记：新增一处 section 注册，必须先在这张表里说清它插在哪 ────────────────── */
const WRITERS = new Map([
  ['subplugins/skill-inject/index.mjs', 1],
  ['subplugins/super-power/index.mjs', 2],
  ['subplugins/tool-parallel/index.mjs', 1],
  ['subplugins/harness-identity/index.mjs', 1],
  ['subplugins/delegate/lib/delegate.mjs', 1],
]);
// 数 section 注册处：跳过整行注释（`//` 与块注释续行 `*`），并排除 `ctx.effect(..., 'adg-x.section()')` 那个
// 只是**标签字符串**里的 `.section()`（空括号 —— 注册一定带参数）。
const callSites = (text) =>
  text
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*)/.test(line))
    .filter((line) => /\.section\((?!\s*\))/.test(line)).length;
const sectionFiles = [];
const subRoot = path.join(root, 'subplugins');
const scanDir = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(abs);
      continue;
    }
    if (!/\.[cm]?js$/.test(entry.name)) continue;
    if (!/\.section\(/.test(fs.readFileSync(abs, 'utf8'))) continue;
    sectionFiles.push(path.relative(root, abs).replace(/\\/g, '/'));
  }
};
if (fs.existsSync(subRoot)) scanDir(subRoot);
for (const rel of sectionFiles) {
  if (!WRITERS.has(rel)) {
    errors.push(`${rel} 注册了 section，但不在契约表的 WRITERS 里 —— 先写清它插在第几位、夹在谁与谁之间`);
  }
}
for (const [rel, count] of WRITERS) {
  if (!sectionFiles.includes(rel)) {
    errors.push(`${rel} 曾被登记为 ${count} 处 section 注册，现在一处都找不到 —— 删了或挪了要同步删这一行`);
    continue;
  }
  // 只数**代码行**：注释里举例写的 `.section()` 不算一处注册（本仓库的注释很爱引用 API 形状）。
  const actual = callSites(read(rel));
  if (actual !== count) errors.push(`${rel} 的 section 注册从 ${count} 处变成了 ${actual} 处（登记表要跟着改）`);
}

/* ── 4. 派生而不是复制：delegate 的 persona 次序 ──────────────────────────────────── */
const delegateText = read('subplugins/delegate/lib/delegate.mjs');
if (!/order: systemPrompt\.getSectionOrder\('DEPLOYMENT_PERSONA_PREFIX'\)/.test(delegateText)) {
  errors.push("delegate 的 persona 次序不再走 getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') —— 写死数字就等于把平台次序复制一份");
}

for (const w of warns) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);
const bandSummary = bandValues.map((x) => x.order).join(' < ') === '99 < 100 < 101 < 810'
  ? '99 < 100 < 101，810 收尾'
  : bandValues.map((x) => `${x.name}=${x.order}`).join(' / ');
console.log(
  errors.length
    ? `段次序：可见 ${bandValues.length} 段（${bandSummary}）/ shadow ${harnessRows.length} 段 / 写者 ${sectionFiles.length} 处，ERROR ${errors.length}`
    : `段次序：可见 ${bandValues.length} 段（${bandSummary}）/ shadow ${harnessRows.length} 段（与 settings 镜像一致）/ 写者 ${sectionFiles.length} 处，与契约一致`,
);
process.exit(errors.length ? 1 : 0);
