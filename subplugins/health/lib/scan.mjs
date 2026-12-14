// adg-health 的静态检查内核：把「我们依赖的外部名字」拿去装好的 DSH 包里找。
//
// 判定口径（见 design.md 的「Need」一节）：
//   - service          宿主服务名 —— 按 cordis 的两种声明形状找（super(ctx, '名字' / provide('名字'））
//   - event / section / slot  注册表里的名字 —— 按带引号的字面量找
//   - dom / api / text 页面锚点 / 方法名 / 逐字原文 —— 按裸字串找
//
// 只做一件事：**去指定的包里找指定的名字**。满世界捞会把注释、README、别人的同名字串
// 都算进来，那等于没查 —— 所以每条 Need 必须自带 pkg。

import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

// 只认代码文件：README / package.json 里出现同名字串不算契约还在（那会变成永远通过的假绿）。
const TEXT_EXT = new Set(['.js', '.ts', '.mjs', '.cjs']);
const MAX_BYTES = 3 * 1024 * 1024;

/** 去掉所有空白后再比对：源码里的换行、缩进、逗号后的空格都能吃掉。 */
function flatten(text) {
  return text.replace(/\s+/g, '');
}

function quoted(name) {
  return ["'" + name + "'", '"' + name + '"'];
}

function serviceShapes(name) {
  return [
    "super(ctx,'" + name + "'",
    'super(ctx,"' + name + '"',
    "provide('" + name + "'",
    'provide("' + name + '"',
  ];
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 建一个「已装 DSH 包」的只读索引（按需读、读过的包在本次进程内缓存）。
 * @param {string[]} packageDirs 候选的 @deepseek-ai 目录，按顺序找，第一个命中的赢
 */
export function createPackageIndex(packageDirs) {
  const loaded = new Map();

  async function readPackage(pkg) {
    for (const base of packageDirs) {
      const root = join(base, pkg);
      if (!(await isFile(join(root, 'package.json')))) continue;
      const files = [];
      const walk = async (current) => {
        let entries;
        try {
          entries = await readdir(current, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const path = join(current, entry.name);
          if (entry.isDirectory()) {
            await walk(path);
            continue;
          }
          if (!TEXT_EXT.has(extname(entry.name))) continue;
          let info;
          try {
            info = await stat(path);
          } catch {
            continue;
          }
          if (info.size > MAX_BYTES) continue;
          let text;
          try {
            text = await readFile(path, 'utf8');
          } catch {
            continue;
          }
          files.push({ file: relative(root, path), text, flat: flatten(text) });
        }
      };
      await walk(root);
      return { root, files };
    }
    return null;
  }

  function load(pkg) {
    if (!loaded.has(pkg)) loaded.set(pkg, readPackage(pkg));
    return loaded.get(pkg);
  }

  /**
   * 找一条 Need。
   * @param {{kind: string, name: string, pkg: string}} need
   * @returns {Promise<{ok: boolean, file?: string, pkgMissing?: boolean}>}
   */
  async function find(need) {
    const pkg = await load(need.pkg);
    if (pkg === null) return { ok: false, pkgMissing: true };
    const hit = matcherFor(need);
    for (const item of pkg.files) {
      if (hit(item)) return { ok: true, file: item.file };
    }
    return { ok: false };
  }

  /** 插件是否声明了这个包（不受 pkg 里找不到名字影响）。 */
  async function hasPackage(name) {
    return (await load(name)) !== null;
  }

  return { find, hasPackage, available: packageDirs.length > 0 };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 一条 need → 「这个文件里有没有它」的谓词（每条 need 只编译一次）。
 *  - service：cordis 的两种声明形状（去空白后比）
 *  - event / section / slot：带引号的字面量
 *  - dom / api：整词边界 —— 免得 admitted 命中 admit、带后缀的属性名命中短名
 *  - text：逐字原文
 */
function matcherFor(need) {
  switch (need.kind) {
    case 'service': {
      const shapes = serviceShapes(need.name);
      return (item) => shapes.some((shape) => item.flat.includes(shape));
    }
    case 'event':
    case 'section':
    case 'slot': {
      const shapes = quoted(need.name);
      return (item) => shapes.some((shape) => item.text.includes(shape));
    }
    case 'dom': {
      // 属性名里连字符也是名字的一部分：带后缀的 data 属性不该命中更短的那个名字
      const pattern = new RegExp('(?<![A-Za-z0-9_-])' + escapeRegExp(need.name) + '(?![A-Za-z0-9_-])');
      return (item) => pattern.test(item.text);
    }
    case 'api': {
      const pattern = new RegExp('\\b' + escapeRegExp(need.name) + '\\b');
      return (item) => pattern.test(item.text);
    }
    default:
      return (item) => item.text.includes(need.name);
  }
}

/** 每条 Need 的人话标签（报告里用）。 */
export const KIND_LABEL = Object.freeze({
  service: '宿主服务',
  event: '宿主事件',
  section: '提示词段',
  slot: '页面槽位',
  dom: '网页锚点',
  api: '宿主方法',
  text: '平台原文',
});

/** 缺了这条 Need 时给人看的一句话。 */
export function missingText(need, hit) {
  const label = KIND_LABEL[need.kind] ?? need.kind;
  const where = hit && hit.pkgMissing === true
    ? '包 ' + need.pkg + ' 不在装了'
    : '在 ' + need.pkg + ' 里没找到';
  return '缺 ' + label + ' ' + need.name + ' —— ' + where;
}
