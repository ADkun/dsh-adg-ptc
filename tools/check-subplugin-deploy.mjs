#!/usr/bin/env node
// 部署清单一致性机检：install.ps1 / install.sh 里每个「拷哪些文件」的手写清单，
// 必须覆盖该模块 package.json 声明的入口（main / exports / dsh.bundle.patch / dsh.client）
// 与运行期真实 import 的每个本地文件。
// 唯一失败模式（也是它存在的理由）：install.ps1 的 $tbFiles 曾漏 lib\outline.mjs，
// 装进 profile 后 index.mjs 的静态 import 解析不到，dsh 启动即 ERR_MODULE_NOT_FOUND。
// 退出码：0 通过（可带 WARN）/ 1 有 ERROR / 2 读不到安装脚本。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

// PowerShell：$<key>Src = Join-Path $here '<dir>' 配 $<key>Files = @('a', 'lib\b.mjs', ...)
function psBlocks(text) {
  const srcs = new Map();
  for (const m of text.matchAll(/\$([A-Za-z][\w]*)\s*Src\s*=\s*Join-Path\s+\$here\s+'([^']+)'/g)) {
    srcs.set(m[1].toLowerCase(), norm(m[2]));
  }
  const blocks = [];
  for (const m of text.matchAll(/\$([A-Za-z][\w]*)Files\s*=\s*@\(([\s\S]*?)\)/g)) {
    const key = m[1].toLowerCase();
    blocks.push({
      key,
      line: lineOf(text, m.index),
      src: srcs.get(key) ?? null,
      items: [...m[2].matchAll(/'([^']+)'/g)].map((x) => norm(x[1])),
    });
  }
  return blocks;
}

// Bash：<key>_src="$here/<dir>" 配 for <key>_rel in a b lib/c \ 续行 ; do（# 起为注释，剥掉）
function shBlocks(text) {
  const srcs = new Map();
  for (const m of text.matchAll(/([A-Za-z][\w]*)_src="\$here\/?([^"]+)"/g)) srcs.set(m[1], norm(m[2]));
  const blocks = [];
  for (const m of text.matchAll(/for\s+([A-Za-z][\w]*)_rel\s+in\s+([\s\S]*?);\s*do/g)) {
    const key = m[1];
    const raw = m[2].replace(/\\\s*\n/g, ' ').replace(/(^|\s)#[^\n]*/g, ' ');
    blocks.push({
      key,
      line: lineOf(text, m.index),
      src: srcs.get(key) ?? null,
      items: raw.split(/\s+/).filter(Boolean).map(norm),
    });
  }
  return blocks;
}

// package.json 声明了、运行期会加载的文件集合（不经 import 的那批：client.js 走 exports、cordis.patch.yml 走 dsh.bundle.patch）
function manifestFiles(pkg) {
  const out = new Set();
  const collect = (v) => {
    if (typeof v === 'string') {
      // 通配（"./lib/*": "./lib/*.mjs"）不是单个文件，跳过 —— 别把模式当文件名要求
      if (v.startsWith('./') && !v.includes('*')) out.add(norm(v));
      return;
    }
    if (Array.isArray(v)) for (const x of v) collect(x);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) collect(v[k]);
  };
  collect(pkg.main);
  collect(pkg.exports);
  // 只认 dsh 里真实加载的两个字符串字段；其它键（如 dsh.client.inject 里的样式表）不硬要求
  if (typeof pkg.dsh?.bundle?.patch === 'string') collect(pkg.dsh.bundle.patch);
  if (typeof pkg.dsh?.client === 'string') collect(pkg.dsh.client);
  return out;
}

// 从给定入口出发，按静态相对 import 递归收集闭包（相对路径按引用者所在目录解析）
const JS_EXT = /\.(mjs|cjs|js)$/;
function importClosure(srcDir, roots) {
  const wanted = new Map(); // 文件 -> 第一个引用它的文件
  const queue = roots.filter((f) => fs.existsSync(path.join(srcDir, f)));
  const seen = new Set(queue);
  while (queue.length) {
    const rel = queue.shift();
    let src;
    try {
      src = fs.readFileSync(path.join(srcDir, rel), 'utf8');
    } catch {
      continue;
    }
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"](\.\/[^'"]+)['"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(norm(rel)), norm(m[1])));
      if (!wanted.has(target)) wanted.set(target, rel);
      if (!seen.has(target) && JS_EXT.test(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return wanted;
}

const errors = [];
const warns = [];
let blockCount = 0;
const perScript = new Map();
const psSources = new Set();
const itemsBySource = { 'install.ps1': new Map(), 'install.sh': new Map() };

for (const { file, parser } of [
  { file: 'install.ps1', parser: psBlocks },
  { file: 'install.sh', parser: shBlocks },
]) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) {
    console.error(`ERROR 读不到 ${file}（按脚本自身位置定位仓库根，别只拷走这个脚本）`);
    process.exit(2);
  }
  const blocks = parser(fs.readFileSync(abs, 'utf8'));
  perScript.set(file, blocks.length);
  for (const b of blocks) {
    blockCount += 1;
    const where = `${file}:${b.line}（${b.key}）`;
    if (!b.src) {
      errors.push(`${where} 找不到对应的源目录变量 —— 解析不到 <key>Src / <key>_src，结构变了。`);
      continue;
    }
    if (file === 'install.ps1') psSources.add(b.src);
    itemsBySource[file].set(b.src, b.items);
    const srcDir = path.join(root, b.src);
    if (!fs.existsSync(srcDir)) {
      errors.push(`${where} 源目录不存在：${b.src}`);
      continue;
    }
    const listed = new Set(b.items);
    if (listed.size !== b.items.length) {
      const dup = b.items.filter((x, i) => b.items.indexOf(x) !== i);
      warns.push(`${where} 清单有重复项：${[...new Set(dup)].join(', ')}`);
    }
    for (const rel of b.items) {
      if (!fs.existsSync(path.join(srcDir, rel))) {
        errors.push(`${where} 清单项在源里不存在：${rel}（${b.src}）`);
      }
    }
    let pkg = null;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));
    } catch {
      // 没有 package.json 的纯静态部署不套下面两条
    }
    if (pkg) {
      for (const rel of pkg.files ?? []) {
        const abs = path.join(srcDir, norm(rel));
        // npm 允许 files 写目录（如 "lib"）表示整目录；本仓库清单按文件列，所以目录项只作提示不强制
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) continue;
        if (!listed.has(norm(rel))) {
          errors.push(`${where} package.json 的 files 里有 ${rel}，清单没写 —— 装进 profile 会缺这个文件。`);
        }
      }
      for (const rel of manifestFiles(pkg)) {
        if (!listed.has(rel)) {
          errors.push(`${where} package.json 的 main/exports/dsh 指向 ${rel}，清单没写 —— 那个加载路径进 profile 后解析不到。`);
        }
      }
    }
    // 清单里每个 JS 文件都可能是入口（cli.mjs 这类不在 index 的 import 图上）
    const roots = b.items.filter((f) => JS_EXT.test(f));
    for (const [rel, importer] of importClosure(srcDir, roots)) {
      if (!listed.has(rel)) {
        errors.push(`${where} ${importer} 运行期 import 了 ${rel}，清单没写 —— 装进 profile 后启动即 ERR_MODULE_NOT_FOUND。`);
      }
    }
  }
}

// 同一个模块同时出现在两份安装脚本里时，两份清单必须逐项一致（本仓库声明两个脚本行为等价）
for (const [src, psItems] of itemsBySource['install.ps1']) {
  const shItems = itemsBySource['install.sh'].get(src);
  if (!shItems) continue;
  const onlyPs = psItems.filter((x) => !shItems.includes(x));
  const onlySh = shItems.filter((x) => !psItems.includes(x));
  if (onlyPs.length || onlySh.length) {
    errors.push('install.sh 与 install.ps1 对 ' + src + ' 的部署清单不一致：仅 ps 有 [' + onlyPs.join(', ') + ']，仅 sh 有 [' + onlySh.join(', ') + ']。');
  }
}

// 每个带 package.json 的 subplugins/<dir> 都必须被某个 install.ps1 部署块覆盖（新增模块不会静默漏配）
const subRoot = path.join(root, 'subplugins');
if (fs.existsSync(subRoot)) {
  for (const e of fs.readdirSync(subRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const rel = `subplugins/${e.name}`;
    if (!fs.existsSync(path.join(root, rel, 'package.json'))) continue;
    if (!psSources.has(rel)) {
      errors.push(`${rel} 有 package.json，但 install.ps1 里没有任何部署块把它当源目录 —— 装了也不会被部署。`);
    }
  }
}

for (const w of warns) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);
const summary = [...perScript].map(([f, n]) => `${f} ${n} 个`).join(' / ');
console.log(
  errors.length
    ? `部署清单：${blockCount} 个部署块（${summary}），ERROR ${errors.length}`
    : `部署清单：${blockCount} 个部署块（${summary}），与 package.json 声明 / 运行期 import 一致`,
);
process.exit(errors.length ? 1 : 0);
