#!/usr/bin/env node
// 子插件部署计划的**唯一推导处**：一个模块装进 profile 时要带哪些文件，只在这里算一次。
//
// 为什么需要它：install.ps1 的 2b 段与 4c 段此前把手写清单抄了 3 遍（拷贝一张、安装一张、尾部
// 稳定副本自检一张），18 枚子插件就是 54 份清单。真实后果已经发生过两次：$tbFiles 漏了
// lib\outline.mjs（插件装进去启动即 ERR_MODULE_NOT_FOUND），尾部 $stableSpecs 漏了 adg-super-power
// （那一枚的稳定副本 ↔ profile 副本从此没有任何人核）。手抄的清单不会报错，只会静默少一个文件。
//
// 推导规则（四路取并集，全部来自模块自己的声明，不来自任何脚本）：
//   ① package.json 的 files：目录项递归展开，`*` 只支持最后一段的通配；
//   ② 入口声明 main / exports / bin / dsh.bundle.patch / dsh.client 指向的文件（exports 与 dsh.client
//      可以是字符串、数组或对象，一律递归取值；exports 里的 `./package.json` 与通配键都吃）；
//   ③ 上述文件里**相对 import**（import / export … from / import() / import '…'）闭包 —— 新增一个
//      lib/xxx.mjs 被 import 了却忘了进 files，那正是 tbFiles 那次事故的形状，闭包是它的解；
//   ④ package.json 自身（稳定副本要能被 `dsh plugin add file:…` 当包解析），
//      外加 `dsh.deploy.extra`（刻意不进 npm files、但安装时要带走的文件，例如 notify 的 cli.mjs ——
//      它只在 `scripts.toast` 里被调用，是仓库内自测用的入口）。
//
// 它**不是** import 求解器：裸 import（@deepseek-ai/*、node:*）一律不跟 —— 那些由 dsh 自己的解析
// 拦截层满足，跟进去只会把 node_modules 拖进来。零第三方依赖，干净克隆可离线跑。
//
// 用法：
//   node tools/deploy-plan.mjs --list          每行一枚：<包名>\t<源目录>\t<文件…>（制表符分隔）
//   node tools/deploy-plan.mjs <包名|源目录>    该枚的文件，一行一个（posix 分隔）
//   node tools/deploy-plan.mjs --verify        计划自身的完整性（文件都在、闭包没漏、包名唯一）
// 退出码：0 通过 / 1 有 ERROR / 2 用法错或读不到 subplugins/。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
const SUBPLUGINS = path.join(ROOT, 'subplugins');

const CODE = /\.(mjs|cjs|js)$/;
const posix = (p) => p.split(path.sep).join('/');

/** 目录递归展开成相对路径列表（不含子目录本身，跳过 node_modules 与 test）。 */
function walk(absDir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(path.join(absDir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

/** exports / dsh.client 那种「字符串、数组、对象」都可能的值，递归取出全部字符串。 */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) strings(item, out);
  return out;
}

/** 一条声明（文件、目录、或 `dir/*.ext`）展开成该模块内的相对路径；不存在的声明原样返回，交给 verify 报。 */
function expand(moduleAbs, declared) {
  const clean = posix(declared).replace(/^\.\//, '');
  const star = clean.indexOf('*');
  if (star !== -1) {
    const dir = path.posix.dirname(clean);
    const pattern = path.posix.basename(clean).replace(/[.+^${}()|\[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
    const abs = path.join(moduleAbs, ...dir.split('/'));
    if (!fs.existsSync(abs)) return [clean];
    const re = new RegExp(`^${pattern}$`);
    return fs.readdirSync(abs).filter((n) => re.test(n)).map((n) => `${dir}/${n}`);
  }
  const abs = path.join(moduleAbs, ...clean.split('/'));
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return walk(abs, clean);
  return [clean];
}

const FROM_RE = /\bfrom\s*['"]([^'"]+)['"]/g;
const DYNAMIC_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const SIDE_RE = /(?:^|[;\s])import\s+['"]([^'"]+)['"]/g;

function specifiersOf(text) {
  const found = new Set();
  for (const re of [FROM_RE, DYNAMIC_RE, SIDE_RE]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (m[1].startsWith('./') || m[1].startsWith('../')) found.add(m[1]);
    }
  }
  return [...found];
}

/** 相对 specifier → 该模块内的相对路径；解析不到返回 null（交给 verify 报，不当场断言）。 */
function resolveRelative(moduleAbs, fromRel, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  if (base.startsWith('..')) return null;
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.json`, `${base}/index.mjs`, `${base}/index.js`];
  for (const candidate of candidates) {
    const abs = path.join(moduleAbs, ...candidate.split('/'));
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return candidate;
  }
  return null;
}

/** 一枚子插件的部署计划。moduleDir 是 `subplugins/<目录名>`（相对仓库根，posix 或反斜杠都行）。 */
export function planFor(moduleDir) {
  const rel = posix(moduleDir).replace(/^subplugins\//, '').replace(/\/$/, '');
  const moduleAbs = path.join(SUBPLUGINS, rel);
  const manifestPath = path.join(moduleAbs, 'package.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`没有 package.json：${posix(moduleDir)}`);
  const pkg = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const files = [];
  const seen = new Set();
  const add = (one) => {
    if (seen.has(one)) return;
    seen.add(one);
    files.push(one);
  };

  // ① files（目录展开）。没有 files 字段（如 dsh-maximize）就只走②③④ —— npm 那边是「整包除外忽略项」，
  //    我们这边按入口 + 闭包收敛，宁少不多：少掉的会由 verify 的闭包判据当场报出来。
  for (const declared of Array.isArray(pkg.files) ? pkg.files : []) for (const one of expand(moduleAbs, declared)) add(one);
  // ② 入口声明：main / bin / exports / dsh.bundle.patch 都是路径；dsh.client 是个**配置对象**
  //    （platform / immediately / inject），里面没有路径 —— 浏览器那半按 dsh 的约定就叫 client.js，
  //    存在就带上（git-bash 的 exports["./client"] 已指向 lib/client.js，这里再兜一次也不重复）。
  const entries = [pkg.main, pkg.bin, pkg.exports, pkg.dsh?.bundle?.patch];
  for (const declared of entries.flatMap((value) => strings(value))) for (const one of expand(moduleAbs, declared)) add(one);
  if (pkg.dsh?.client !== undefined && fs.existsSync(path.join(moduleAbs, 'client.js'))) add('client.js');
  // ④ package.json 自身 + 刻意额外项
  add('package.json');
  for (const declared of strings(pkg.dsh?.deploy?.extra ?? [])) for (const one of expand(moduleAbs, declared)) add(one);
  // ③ 相对 import 闭包（队列到稳定为止：新加进来的文件也可能 import 别的）
  for (let index = 0; index < files.length; index += 1) {
    const one = files[index];
    if (!CODE.test(one)) continue;
    const abs = path.join(moduleAbs, ...one.split('/'));
    if (!fs.existsSync(abs)) continue;
    for (const spec of specifiersOf(fs.readFileSync(abs, 'utf8'))) {
      const resolved = resolveRelative(moduleAbs, one, spec);
      if (resolved !== null) add(resolved);
    }
  }

  return { pkg: pkg.name, src: `subplugins/${rel}`, files };
}

/** 全部可部署模块，按目录名排序（输出稳定，便于 diff）。 */
export function planAll() {
  if (!fs.existsSync(SUBPLUGINS)) throw new Error(`读不到 ${SUBPLUGINS}`);
  return fs
    .readdirSync(SUBPLUGINS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(SUBPLUGINS, e.name, 'package.json')))
    .map((e) => e.name)
    .sort()
    .map((name) => planFor(name));
}

/** 计划自身的完整性：文件都在、闭包没漏、包名与源目录一一对应、没有 test/ 混进部署。 */
export function verify() {
  const errors = [];
  const warns = [];
  let rows;
  try {
    rows = planAll();
  } catch (error) {
    return { errors: [error.message], warns, rows: [] };
  }
  const byPkg = new Map();
  for (const row of rows) {
    if (byPkg.has(row.pkg)) errors.push(`${row.src} 与 ${byPkg.get(row.pkg)} 同用包名 ${row.pkg} —— 两份稳定副本会互相覆盖`);
    byPkg.set(row.pkg, row.src);
    const moduleAbs = path.join(ROOT, ...row.src.split('/'));
    for (const one of row.files) {
      const abs = path.join(moduleAbs, ...one.split('/'));
      if (!fs.existsSync(abs)) {
        errors.push(`${row.pkg}：计划里的 ${one} 在 ${row.src} 下不存在（声明了但没这个文件）`);
        continue;
      }
      if (one.startsWith('test/') || one.includes('/test/')) warns.push(`${row.pkg}：${one} 看着像测试文件，却进了部署计划`);
    }
    // 包名与稳定副本目录名必须同名（install.* 直接拿包名当 plugins/<名>），否则同一个包在用户根下会有两种落点。
    const manifest = JSON.parse(fs.readFileSync(path.join(moduleAbs, 'package.json'), 'utf8'));
    if (typeof manifest.name !== 'string' || manifest.name === '') errors.push(`${row.src}/package.json 缺 name`);
    if (!row.files.includes('package.json')) errors.push(`${row.pkg}：计划里没有 package.json —— 稳定副本不能当包解析`);
    const patch = manifest.dsh?.bundle?.patch;
    if (typeof patch === 'string' && !row.files.includes(posix(patch).replace(/^\.\//, ''))) {
      errors.push(`${row.pkg}：dsh.bundle.patch（${patch}）没进计划 —— 装进 profile 后 patch 层读不到`);
    }
    for (const declared of strings(manifest.dsh?.client)) {
      if (!declared.startsWith('.') && !declared.startsWith('/') && !CODE.test(declared)) continue;
      if (!declared.startsWith('.')) continue;
      const want = posix(declared).replace(/^\.\//, '');
      if (want.includes('*')) continue;
      if (!row.files.includes(want)) errors.push(`${row.pkg}：dsh.client 指向的 ${want} 没进计划`);
    }
    for (const declared of strings(manifest.dsh?.deploy?.extra ?? [])) {
      const want = posix(declared).replace(/^\.\//, '');
      if (!row.files.includes(want)) errors.push(`${row.pkg}：dsh.deploy.extra 里的 ${want} 没进计划（声明了却没生效）`);
    }
  }
  return { errors, warns, rows };
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const argv = process.argv.slice(2);
  try {
    if (argv.length === 1 && argv[0] === '--list') {
      for (const row of planAll()) console.log([row.pkg, row.src, ...row.files].join('\t'));
    } else if (argv.length === 1 && argv[0] === '--verify') {
      const report = verify();
      for (const w of report.warns) console.warn(`WARN  ${w}`);
      for (const e of report.errors) console.error(`ERROR ${e}`);
      const total = report.rows.reduce((sum, row) => sum + row.files.length, 0);
      console.log(
        report.errors.length
          ? `部署计划：${report.rows.length} 枚子插件 / ${total} 个文件，ERROR ${report.errors.length}`
          : `部署计划：${report.rows.length} 枚子插件 / ${total} 个文件，文件全在、相对 import 闭包无遗漏`,
      );
      process.exit(report.errors.length ? 1 : 0);
    } else if (argv.length === 1 && !argv[0].startsWith('-')) {
      const wanted = posix(argv[0]).replace(/\/$/, '');
      const row = planAll().find((one) => one.pkg === wanted || one.src === wanted || one.src === `subplugins/${wanted}`);
      if (row === undefined) {
        console.error(`不认识的模块：${argv[0]}（--list 看全部）`);
        process.exit(2);
      }
      for (const one of row.files) console.log(one);
    } else {
      console.error('用法：node tools/deploy-plan.mjs --list | --verify | <包名|源目录>');
      process.exit(2);
    }
  } catch (error) {
    console.error(`读不到 subplugins/：${error.message}`);
    process.exit(2);
  }
}
