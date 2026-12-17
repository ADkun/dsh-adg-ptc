// vendored 文件的哈希门：一份作者版，多个逐字副本。
//
// 为什么需要它：有几种代码**必须**在多个插件包里各存一份（它们各自独立装进 profile，
// import 不到别的包），但「各存一份」的代价是改一处漏一处 —— 而且漂移不报错，只表现为
// 两个插件对同一份文件理解不同。这里把「作者版」钉在 `tools/vendored/`，副本由本脚本
// 逐字生成，`--check` 用字节哈希判等：漂移即 ERROR 并指名。
//
// 用法（零依赖，cwd 随意）：
//   node tools/vendored.mjs --list     每行 '<作者版>\t<副本>'
//   node tools/vendored.mjs --check    逐份比对：缺文件 / 字节不等 / 未登记的副本 都是 ERROR
//   node tools/vendored.mjs --write    用作者版覆盖全部副本（新建缺失的）
// 退出码：0 通过（--list 恒 0）/ 1 有 ERROR / 2 用法错或读不到作者版。

import fs from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '..');

/**
 * 登记表：一份作者版 → 它的全部逐字副本（相对仓库根）。
 * 加一份新的 vendored 文件 = 在这里加一条；`lib/settings-file.mjs` 这一条同时定义了
 * 「副本该叫什么叫在哪」—— 别在别处再手抄一份路径。
 */
export const VENDORED = Object.freeze([
  Object.freeze({
    source: 'tools/vendored/settings-file.mjs',
    copies: Object.freeze([
      'subplugins/notify/lib/settings-file.mjs',
      'subplugins/skill-inject/lib/settings-file.mjs',
      'subplugins/super-power/lib/settings-file.mjs',
      'subplugins/harness-identity/lib/settings-file.mjs',
      'subplugins/tool-timeout-mgm/lib/settings-file.mjs',
      'subplugins/settings/lib/settings-file.mjs',
      'subplugins/delegate/lib/settings-file.mjs',
    ]),
  }),
]);

/** 仓库内相对路径 → 绝对路径。 */
function absolute(relative) {
  return path.join(ROOT, relative);
}

/** 第一处不同的行号与两侧内容（只用于报错，不是 diff 工具）。 */
function firstDifference(wanted, actual) {
  const a = wanted.split('\n');
  const b = actual.split('\n');
  const lines = Math.max(a.length, b.length);
  for (let i = 0; i < lines; i += 1) {
    if (a[i] !== b[i]) {
      return {
        line: i + 1,
        wanted: a[i] === undefined ? '<文件在本行结束>' : a[i],
        actual: b[i] === undefined ? '<文件在本行结束>' : b[i],
      };
    }
  }
  return { line: 0, wanted: '', actual: '' };
}

/**
 * 逐份比对（纯函数式：只读不写）。
 * @returns {{ok: boolean, problems: string[], checked: number}}
 */
export function checkVendored() {
  const problems = [];
  let checked = 0;
  const registered = new Set();
  for (const entry of VENDORED) {
    let wanted;
    try {
      wanted = fs.readFileSync(absolute(entry.source), 'utf8');
    } catch {
      problems.push(`读不到作者版 ${entry.source}`);
      continue;
    }
    for (const copy of entry.copies) {
      registered.add(copy);
      checked += 1;
      let actual;
      try {
        actual = fs.readFileSync(absolute(copy), 'utf8');
      } catch {
        problems.push(`${copy} 不存在（跑 node tools/vendored.mjs --write 生成）`);
        continue;
      }
      if (actual === wanted) continue;
      const at = firstDifference(wanted, actual);
      problems.push(`${copy} 与 ${entry.source} 不一致（第 ${at.line} 行：应为 ${JSON.stringify(at.wanted)}，实为 ${JSON.stringify(at.actual)}）—— 别改副本，改作者版后跑 --write`);
    }
  }
  // 未登记的副本同样是漂移：有人把它又拷了一份出去，那份从此无人管。
  const subplugins = path.join(ROOT, 'subplugins');
  for (const dir of fs.readdirSync(subplugins, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const candidate = `subplugins/${dir.name}/lib/settings-file.mjs`;
    if (fs.existsSync(absolute(candidate)) && !registered.has(candidate)) {
      problems.push(`${candidate} 是未登记的副本（把它填进 tools/vendored.mjs 的 VENDORED，或删掉）`);
    }
  }
  return { ok: problems.length === 0, problems, checked };
}

/** 用作者版覆盖全部副本。返回写过 / 跳过的路径（内容已经一样就跳过，免得白改时间戳）。 */
export function writeVendored() {
  const written = [];
  const skipped = [];
  for (const entry of VENDORED) {
    const bytes = fs.readFileSync(absolute(entry.source));
    for (const copy of entry.copies) {
      const target = absolute(copy);
      let existing;
      try {
        existing = fs.readFileSync(target);
      } catch {
        existing = undefined;
      }
      if (existing !== undefined && existing.equals(bytes)) {
        skipped.push(copy);
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
      written.push(copy);
    }
  }
  return { written, skipped };
}

/**
 * 命令行入口，返回退出码。只在**被直接执行**时跑：用 import 本文件的人（漂移用例）要拿到
 * 纯函数，不能让顶层的 process.exit 把测试进程带走。
 * @param {string[]} argv
 * @returns {0|1|2}
 */
function main(argv) {
  const flags = argv.slice(2);
  if (flags.length !== 1 || !['--list', '--check', '--write'].includes(flags[0])) {
    process.stderr.write('用法: node tools/vendored.mjs --list | --check | --write\n');
    return 2;
  }

  if (flags[0] === '--list') {
    for (const entry of VENDORED) {
      for (const copy of entry.copies) process.stdout.write(`${entry.source}\t${copy}\n`);
    }
    return 0;
  }

  if (flags[0] === '--write') {
    const { written, skipped } = writeVendored();
    for (const copy of written) process.stdout.write(`写入 ${copy}\n`);
    process.stdout.write(`vendored: 写入 ${written.length} 份，未变 ${skipped.length} 份\n`);
    return 0;
  }

  const report = checkVendored();
  for (const problem of report.problems) process.stdout.write(`ERROR ${problem}\n`);
  process.stdout.write(`vendored: 比对 ${report.checked} 份，${report.problems.length} 个错误\n`);
  return report.ok ? 0 : 1;
}

// 直接执行才跑 CLI（resolve 掉 `node tools/vendored.mjs` 与 `./tools/vendored.mjs` 的差别）。
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main(process.argv));
}
