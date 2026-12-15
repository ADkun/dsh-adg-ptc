#!/usr/bin/env node
// 部署清单一致性机检 —— 现在只剩一件事要判：**两份安装脚本是不是真的只消费那一张部署计划**。
//
// 以前它判的是「install.ps1 / install.sh 里每张手写清单，覆盖不覆盖该模块的 files / main / exports /
// dsh.* 与运行期 import 闭包」。那条判据能抓住漏文件，却抓不住它自己的三个结构性缺陷：
//   · 同一批文件被抄了三遍（拷贝一张、安装一张、尾部稳定副本自检一张），18 枚 = 54 份清单；
//   · 尾部那张漏了 adg-super-power 整整一枚 —— 判据只看「清单 vs package.json」，不看「清单 vs 其它清单」；
//   · install.sh 只装了 18 枚里的 4 枚，而判据按「两张清单是否逐项一致」判，那 14 枚两边都没有，等于都通过。
// 现在文件集只有 tools/deploy-plan.mjs 一个推导处（四路取并集：files / 入口声明 / 相对 import 闭包 /
// package.json 自身 + dsh.deploy.extra），判据也随之变成两条：计划自身完整 + 脚本里没有第二份清单。
//
// 判据：
//   1. 计划自身完整 —— 交给 deploy-plan.mjs --verify（文件都在、闭包无遗漏、包名唯一、patch 与 client 进计划）；
//   2. install.ps1 与 install.sh 都调用 tools/deploy-plan.mjs（少一处就等于那份脚本在装另一批文件）；
//   3. 两份脚本里不许再出现手写文件清单（ps1 的 `$<键>Files = @(...)`、sh 的 `for <键>_rel in …`）——
//      有第二份就会漂移，而漂移的表现是某个文件没装进 profile、插件启动即 ERR_MODULE_NOT_FOUND。
// 退出码：0 通过（可带 WARN）/ 1 有 ERROR / 2 读不到安装脚本。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planAll, verify } from './deploy-plan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const errors = [];
const warns = [];

const readScript = (name) => {
  const abs = path.join(root, name);
  if (!fs.existsSync(abs)) {
    console.error(`读不到安装脚本：${name}`);
    process.exit(2);
  }
  return fs.readFileSync(abs, 'utf8');
};

const scripts = { 'install.ps1': readScript('install.ps1'), 'install.sh': readScript('install.sh') };

// 1. 计划自身。
const report = verify();
for (const w of report.warns) warns.push(w);
for (const e of report.errors) errors.push(e);

// 2. 两份脚本都得消费同一张表。
for (const [name, text] of Object.entries(scripts)) {
  if (!text.includes('deploy-plan.mjs')) {
    errors.push(`${name} 没有调用 tools/deploy-plan.mjs —— 它装的就不是这张计划里的文件集`);
  }
}

// 3. 不许再有第二份手写清单。
const psLists = [...scripts['install.ps1'].matchAll(/\$([A-Za-z][\w]*)\s*Files\s*=\s*@\(/g)].map((m) => m[1]);
if (psLists.length > 0) {
  errors.push(`install.ps1 里还有 ${psLists.length} 份手写文件清单（$${psLists.join(' / $')}）—— 文件集只能由 tools/deploy-plan.mjs 推导`);
}
const shLists = [...scripts['install.sh'].matchAll(/for\s+([A-Za-z][\w]*)_rel\s+in\s/g)].map((m) => m[1]);
if (shLists.length > 0) {
  errors.push(`install.sh 里还有 ${shLists.length} 份手写文件清单（${shLists.map((n) => `${n}_rel`).join(' / ')}）—— 文件集只能由 tools/deploy-plan.mjs 推导`);
}

// 4. 每个带 package.json 的 subplugins/<dir> 都必须在计划里（新加模块不会静默漏配）。
let rows = [];
try {
  rows = planAll();
} catch (error) {
  errors.push(`算不出部署计划：${error.message}`);
}
const planned = new Set(rows.map((row) => row.src));
const subRoot = path.join(root, 'subplugins');
if (fs.existsSync(subRoot)) {
  for (const entry of fs.readdirSync(subRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rel = `subplugins/${entry.name}`;
    if (!fs.existsSync(path.join(root, rel, 'package.json'))) continue;
    if (!planned.has(rel)) errors.push(`${rel} 有 package.json，但不在部署计划里 —— 装了也不会被部署`);
  }
}

for (const w of warns) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);
const total = rows.reduce((sum, row) => sum + row.files.length, 0);
console.log(
  errors.length
    ? `部署清单：${rows.length} 枚子插件 / ${total} 个文件，ERROR ${errors.length}`
    : `部署清单：${rows.length} 枚子插件 / ${total} 个文件，两份安装脚本都只消费 tools/deploy-plan.mjs（0 份手写清单），与 package.json 声明 / 运行期 import 一致`,
);
process.exit(errors.length ? 1 : 0);
