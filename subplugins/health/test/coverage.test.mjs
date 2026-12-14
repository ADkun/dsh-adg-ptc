// 「用到了却没登记」机检：每个子插件的源码里出现的外部名字，必须落在它自己的
// health.mjs 里（或明确写进 ignore 说明"这是本插件自己的标记 / 第三方的东西"）。
//
// 它防的是：以后给某个插件新加一个依赖，却忘了登记 —— 那种欠账只会在下次 DSH 升级时
// 变成一次静默失效。判据见 subplugins/health/design.md 的「Coverage」。

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadContracts } from '../lib/contracts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_SUBPLUGINS = join(HERE, '..', '..');

/** 宿主自己供给的前端库：不是 DSH 的契约，不算漏登记。 */
const HOST_LIBS = new Set(['react', 'react-dom']);

async function sources(dir) {
  const out = [];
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
        if (entry.name === 'test' || entry.name === 'node_modules') continue;
        await walk(path);
        continue;
      }
      if (!['.js', '.mjs'].includes(extname(entry.name))) continue;
      try {
        out.push({ file: path, text: await readFile(path, 'utf8') });
      } catch {
        // 读不到就不管（不是源码问题）
      }
    }
  };
  await walk(dir);
  return out;
}

/** 从源码里抽出所有"外部名字"：注入的服务、监听的事件、页面锚点、import 的 DSH 包。 */
export function extractNames(text) {
  const found = new Set();
  const push = (value) => {
    if (typeof value === 'string' && value !== '') found.add(value);
  };
  for (const match of text.matchAll(/inject\s*[:=]\s*\[([^\]]*)\]/g)) {
    for (const part of match[1].split(',')) {
      const quoted = part.trim().match(/^['"]([^'"]+)['"]$/);
      if (quoted !== null) push(quoted[1]);
    }
  }
  for (const match of text.matchAll(/inject\(\s*\[([^\]]*)\]/g)) {
    for (const part of match[1].split(',')) {
      const quoted = part.trim().match(/^['"]([^'"]+)['"]$/);
      if (quoted !== null) push(quoted[1]);
    }
  }
  for (const match of text.matchAll(/ctx\.get\(\s*'([^']+)'/g)) push(match[1]);
  for (const match of text.matchAll(/ctx\.on\(\s*'([^']+)'/g)) push(match[1]);
  for (const match of text.matchAll(/\bdata-[a-z][a-z0-9-]+/g)) push(match[0]);
  for (const match of text.matchAll(/from\s+'(@deepseek-ai\/[a-z0-9-]+)'/g)) push(match[1]);
  for (const match of text.matchAll(/require\('(@deepseek-ai\/[a-z0-9-]+)'\)/g)) push(match[1]);
  return found;
}

test('「用到了却没登记」：每个外部名字都要在清单里，或在 ignore 里说明', async () => {
  const contracts = await loadContracts(REPO_SUBPLUGINS);
  const byPlugin = new Map(contracts.map((contract) => [contract.plugin, contract]));
  const dirs = (await readdir(REPO_SUBPLUGINS, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  const misses = [];
  for (const dir of dirs) {
    let pkgName;
    try {
      pkgName = JSON.parse(await readFile(join(REPO_SUBPLUGINS, dir, 'package.json'), 'utf8')).name;
    } catch {
      continue;
    }
    const contract = byPlugin.get(pkgName);
    assert.ok(contract !== undefined, dir + ' 没有 health.mjs 清单');
    const declared = new Set(contract.needs.map((need) => need.name));
    const declaredPackages = new Set(contract.needs.map((need) => need.pkg));
    const ignored = new Set(contract.ignore ?? []);
    for (const { file, text } of await sources(join(REPO_SUBPLUGINS, dir))) {
      for (const name of extractNames(text)) {
        const where = name + '（' + dir + '/' + file.split(dir + '\\').pop() + '）';
        if (name.startsWith('@deepseek-ai/')) {
          const short = name.slice('@deepseek-ai/'.length);
          if (declaredPackages.has(short)) continue;
          misses.push(where + ' —— 这个包没在任何一条 need 的 pkg 里');
          continue;
        }
        if (HOST_LIBS.has(name)) continue;
        if (declared.has(name) || ignored.has(name)) continue;
        if (name.startsWith('data-adg') || /^adg[:.]/.test(name) || name.startsWith('adg-')) continue;
        misses.push(where + ' —— 既没登记，也没在 ignore 里说明');
      }
    }
  }
  assert.deepEqual(misses, [], '有名字用到了却没登记：\n' + misses.join('\n'));
});
