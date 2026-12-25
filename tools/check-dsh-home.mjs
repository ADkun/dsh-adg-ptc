#!/usr/bin/env node
// DSH_HOME 双引号 ~ 机检：可跑命令把 ${DSH_HOME:-~/.dsh} 用双引号包住时，~ 不展开，必失败。
//
// 为什么需要它：2026-12-20 这个坑一次出现在 5 处可跑命令（AGENTS.md 生效方式表两行、browser/AGENTS.md、
// desktop/AGENTS.md、desktop/design.md 的探针命令），当时逐处手改，仓库里没有任何东西会在下次再写错时变红。
// 判据就是那个前引号：散文里的落点说明写 ${DSH_HOME:-~/.dsh} 是允许的（读者看路径形状、不执行）；
// 只有把它塞进双引号当命令跑才错，正确写法用 $HOME，即 ${DSH_HOME:-$HOME/.dsh}。
//
// 载体是纯文本扫描（零第三方依赖、干净克隆可离线跑，红线 5 同源）。退出码：0 通过 / 1 有 ERROR / 2 读不到扫描根。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// 坏写法从片段拼出来，避免本文件自身命中（前引号与 ${…} 不连续出现）。
const NEEDLE = '"' + '${DSH_HOME:-~/.dsh}';

let root = path.resolve(here, '..');
const argv = process.argv.slice(2);
const ri = argv.indexOf('--root');
if (ri !== -1) {
  if (argv[ri + 1] === undefined) { console.error('用法：check-dsh-home.mjs [--root <目录>]'); process.exit(2); }
  root = path.resolve(argv[ri + 1]);
}

const SKIP = new Set(['.git', 'node_modules', '_tmp', 'bundle', '.agents', '.dk', 'dist']);
const EXTS = new Set(['.md', '.mjs', '.js', '.cjs', '.sh', '.ps1', '.json', '.yml', '.yaml', '.txt', '.ts']);

const hits = [];
let scanned = 0;
const walk = (dir) => {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(abs); continue; }
    if (!e.isFile() || !EXTS.has(path.extname(e.name).toLowerCase())) continue;
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    scanned += 1;
    const lines = text.split('\n');
    for (let n = 0; n < lines.length; n += 1) {
      if (lines[n].includes(NEEDLE)) hits.push({ rel: path.relative(root, abs).split(path.sep).join('/'), line: n + 1, text: lines[n].trim() });
    }
  }
};

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) { console.error('读不到扫描根：' + root); process.exit(2); }
walk(root);

for (const h of hits) console.error('ERROR ' + h.rel + ':' + h.line + ': 可跑命令用了 ' + NEEDLE + ' 前缀，~ 在双引号内不展开；改写成 ${DSH_HOME:-$HOME/.dsh}');
console.log(hits.length
  ? 'DSH_HOME 双引号 ~：扫描 ' + scanned + ' 文件，命中 ' + hits.length + ' 处，逐处改成 $HOME 写法'
  : 'DSH_HOME 双引号 ~：扫描 ' + scanned + ' 文件，与现状一致（无坏前缀）');
process.exit(hits.length ? 1 : 0);