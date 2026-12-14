// 测试夹具：造一棵"假的已装 DSH"和几个"假的 profile"，不碰真机。

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function tempRoot() {
  return mkdtemp(join(tmpdir(), 'adg-health-'));
}

/** 一条 need 在假 DSH 里的源码形状 —— 必须与 lib/scan.mjs 的四种匹配形状对得上。 */
export function sourceFor(need) {
  switch (need.kind) {
    case 'service':
      return "super(ctx, '" + need.name + "');";
    case 'event':
    case 'section':
    case 'slot':
      return "const key = '" + need.name + "';";
    default:
      return 'const marker = ' + JSON.stringify(need.name) + ';';
  }
}

/**
 * 造一棵假 DSH：每个包一个 index.js，里面按需写进契约名字。
 * @param {string} root 临时根
 * @param {object[]} contracts 契约清单
 * @param {{version?: string, skip?: string[]}} [options] skip 里的名字故意不写（模拟"平台改名了"）
 */
export async function makeDsh(root, contracts, options = {}) {
  const packagesDir = join(root, 'dsh', 'node_modules', '@deepseek-ai');
  await mkdir(join(root, 'dsh'), { recursive: true });
  await writeFile(
    join(root, 'dsh', 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/dsh', version: options.version ?? '9.9.9' }),
  );
  const skip = new Set(options.skip ?? []);
  const byPackage = new Map();
  for (const contract of contracts) {
    for (const need of contract.needs) {
      if (skip.has(need.name)) continue;
      const list = byPackage.get(need.pkg) ?? [];
      list.push(sourceFor(need));
      byPackage.set(need.pkg, list);
    }
  }
  for (const [pkg, lines] of byPackage) {
    const dir = join(packagesDir, pkg);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/' + pkg, version: '9.9.9' }));
    await writeFile(join(dir, 'index.js'), lines.join('\n') + '\n');
  }
  return { packagesDir, dshPackage: join(root, 'dsh') };
}

/**
 * 造一个假 profile。
 * @param {string} root 临时根
 * @param {{deps?: string[], bundles?: string[], copies?: string[]}} spec
 */
export async function makeProfile(root, spec) {
  const dir = join(root, 'profile');
  await mkdir(dir, { recursive: true });
  const deps = {};
  for (const name of spec.deps ?? []) deps[name] = 'file:' + name;
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'fake-profile', dependencies: deps, dsh: { profile: { bundles: spec.bundles ?? [] } } }),
  );
  for (const name of spec.copies ?? []) {
    const copy = join(dir, 'node_modules', name);
    await mkdir(copy, { recursive: true });
    await writeFile(join(copy, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
  return dir;
}

/** 两条够用的假契约（一条 host、一条 client），让判定测试不依赖真仓。 */
export const SAMPLE_CONTRACTS = [
  {
    plugin: 'adg-alpha',
    feature: '甲功能',
    half: 'host',
    needs: [
      { kind: 'service', name: 'tools', pkg: 'dsh-tools', optional: false },
      { kind: 'slot', name: 'settings.section', pkg: 'dsh-client-ui-settings', optional: false },
    ],
  },
  {
    plugin: 'adg-beta',
    feature: '乙功能',
    half: 'client',
    needs: [
      { kind: 'dom', name: 'data-chat-turn', pkg: 'dsh-client-ui-chat', optional: false },
      { kind: 'dom', name: 'data-bt-layout', pkg: 'dsh-client-ui-chat', optional: true },
    ],
  },
];
