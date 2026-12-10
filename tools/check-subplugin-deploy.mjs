#!/usr/bin/env node
// 部署清单与源码的一致性机检：install.ps1 / install.sh 里每个 "拷哪些文件" 的手写清单，
// 必须覆盖该模块的 package.json `files` 与运行期真实 import 的每个本地文件。
// 唯一失败模式（也是它存在的理由）：install.ps1 的 $tbFiles 曾漏 lib\\outline.mjs，
// 装进 profile 后 index.mjs 的静态 import 解析不到，dsh 启动即 ERR_MODULE_NOT_FOUND。
// 退出码：0 通过 / 1 有 ERROR / 2 读不到安装脚本。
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

// Bash：<key>_src="$here/<dir>" 配 for <key>_rel in a b lib/c \\ 续行 ; do
function shBlocks(text) {
  const srcs = new Map();
  for (const m of text.matchAll(/([A-Za-z][\w]*)_src="\$here\/?([^"]+)"/g)) srcs.set(m[1], norm(m[2]));
  const blocks = [];
  for (const m of text.matchAll(/for\s+([A-Za-z][\w]*)_rel\s+in\s+([\s\S]*?);\s*do/g)) {
    const key = m[1];
    blocks.push({
      key,
      line: lineOf(text, m.index),
      src: srcs.get(key) ?? null,
      items: m[2].replace(/\\\s*\n/g, ' ').split(/\s+/).filter(Boolean).map(norm),
    });
  }
  return blocks;
}

// 从入口文件出发，按静态相对 import 递归收集该模块运行期必须存在的文件
const ENTRY = ['index.mjs', 'index.js', 'client.js'];
function runtimeFiles(srcDir, items) {
  const wanted = new Map(); // 文件 -> 第一个引用它的文件
  const queue = ENTRY.filter((f) => fs.existsSync(path.join(srcDir, f)));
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
      // 相对路径按引用者所在目录解析：lib\user-settings.mjs 里的 './toast.mjs' 指的是 lib/toast.mjs
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(norm(rel)), norm(m[1])));
      if (!wanted.has(target)) wanted.set(target, rel);
      if (!seen.has(target) && /\.(mjs|cjs|js)$/.test(target)) {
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

for (const { file, parser } of [
  { file: 'install.ps1', parser: psBlocks },
  { file: 'install.sh', parser: shBlocks },
]) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) {
    console.error(`ERROR 读不到 ${file}（本脚本按仓库根定位安装脚本，别在子目录里跑）`);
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

    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));
      for (const rel of pkg.files ?? []) {
        if (!listed.has(norm(rel))) {
          errors.push(`${where} package.json 的 files 里有 ${rel}，清单没写 —— 装进 profile 会缺这个文件。`);
        }
      }
    } catch {
      // 没有 package.json 的模块（纯静态文件部署）不套这条判据
    }

    for (const [rel, importer] of runtimeFiles(srcDir, b.items)) {
      if (!listed.has(rel)) {
        errors.push(`${where} ${importer} 运行期 import 了 ${rel}，清单没写 —— 装进 profile 后启动即 ERR_MODULE_NOT_FOUND。`);
      }
    }
  }
}

for (const w of warns) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);
const summary = [...perScript].map(([f, n]) => `${f} ${n} 个`).join(' / ');
console.log(
  errors.length
    ? `部署清单：${blockCount} 个部署块（${summary}），ERROR ${errors.length}`
    : `部署清单：${blockCount} 个部署块（${summary}），与 package.json files / 运行期 import 一致`,
);
process.exit(errors.length ? 1 : 0);
