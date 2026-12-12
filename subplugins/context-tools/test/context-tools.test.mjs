import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply, inject, name, SECTION_NAME, SECTION_ORDER, targetPresetId } from '../index.mjs';
import { CONTEXT_TOOL_GROUPS, contextToolsText } from '../lib/catalog.mjs';
import {
  contextToolsTextNow,
  probeBundle,
  probeInstalledGroups,
  probeInstalledGroupsCached,
  resetProbeCache,
  resolveProfileDir,
} from '../lib/probe.mjs';

/** 造一个临时 profile：package.json + node_modules/<pkg>/{package.json, patch}。 */
function makeProfile({ bundles = [], packages = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-context-tools-'));
  fs.writeFileSync(
    path.join(root, 'package.json'),
    `${JSON.stringify({ dsh: { profile: { bundles } } }, undefined, 2)}\n`,
  );
  for (const entry of packages) {
    const pkgName = typeof entry === 'string' ? entry : entry.package;
    const patchName = typeof entry === 'string' ? 'dsh.bundle.patch.yml' : (entry.patch ?? 'dsh.bundle.patch.yml');
    const dir = path.join(root, 'node_modules', pkgName);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      `${JSON.stringify({ name: pkgName, dsh: { bundle: { patch: patchName } } }, undefined, 2)}\n`,
    );
    fs.writeFileSync(path.join(dir, patchName), '- insert: []\n');
  }
  return root;
}

function removeTree(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
}

function withEnv(profileDir, fn) {
  const saved = process.env.DSH_PROFILE_DIR;
  process.env.DSH_PROFILE_DIR = profileDir;
  resetProbeCache();
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved;
    resetProbeCache();
  }
}

test('mapping table 是冻结且顺序固定（billion-context → save-token → compaction-weave → dsh-adg-compact）', () => {
  assert.deepEqual(CONTEXT_TOOL_GROUPS.map((group) => group.key), ['billion-context', 'save-token', 'compaction-weave', 'dsh-adg-compact']);
  assert.ok(Object.isFrozen(CONTEXT_TOOL_GROUPS));
  assert.deepEqual([...CONTEXT_TOOL_GROUPS[0].tools], ['compress', 'decompress', 'search_context', 'acp_status']);
});

test('只装 billion-context：正文恰好出现它的四个工具，不出现其它组', () => {
  const root = makeProfile({ bundles: ['billion-context'], packages: ['billion-context'] });
  try {
    assert.deepEqual(probeInstalledGroups(root), ['billion-context']);
    const text = contextToolsText(['billion-context']);
    for (const tool of ['compress', 'decompress', 'search_context', 'acp_status']) assert.ok(text.includes(tool), tool);
    for (const tool of ['save_token_expand', 'context_compact', 'history_list', 'history_search', 'history_read']) assert.ok(!text.includes(tool), tool);
    assert.ok(text.startsWith('**本会话的上下文工具**：用 delegate 派子代理时，必须把这几个名字一并写进该次委派的 `tools`：'));
  } finally { removeTree(root); }
});

test('只装 compaction-weave：四个工具全有，且没有 billion/save-token 字样', () => {
  const root = makeProfile({ bundles: ['dsh-compaction-weave'], packages: ['dsh-compaction-weave'] });
  try {
    assert.deepEqual(probeInstalledGroups(root), ['compaction-weave']);
    const text = contextToolsText(['compaction-weave']);
    for (const tool of ['context_compact', 'history_list', 'history_search', 'history_read']) assert.ok(text.includes(tool), tool);
    for (const tool of ['compress', 'decompress', 'search_context', 'acp_status', 'save_token_expand']) assert.ok(!text.includes(tool), tool);
  } finally { removeTree(root); }
});

test('billion-context + compaction-weave 都装：两组按表顺序并入同一句', () => {
  const root = makeProfile({
    bundles: ['dsh-compaction-weave', 'billion-context'],
    packages: [{ package: 'billion-context' }, { package: 'dsh-compaction-weave', patch: 'cordis.patch.yml' }],
  });
  try {
    assert.deepEqual(probeInstalledGroups(root), ['billion-context', 'compaction-weave']);
    const text = contextToolsText(probeInstalledGroups(root));
    assert.equal(
      text,
      '**本会话的上下文工具**：用 delegate 派子代理时，必须把这几个名字一并写进该次委派的 `tools`：compress / decompress / search_context / acp_status / context_compact / history_list / history_search / history_read。',
    );
  } finally { removeTree(root); }
});

test('都不装：正文是空串（该句不出现）', () => {
  const root = makeProfile({ bundles: [], packages: [] });
  try {
    assert.deepEqual(probeInstalledGroups(root), []);
    assert.equal(contextToolsText([]), '');
  } finally { removeTree(root); }
});

test('save-token 组同样动态：只装它时只出现 save_token_expand', () => {
  const root = makeProfile({ bundles: ['dsh-plugin-save-token'], packages: ['dsh-plugin-save-token'] });
  try {
    assert.deepEqual(probeInstalledGroups(root), ['save-token']);
    const text = contextToolsText(['save-token']);
    assert.ok(text.includes('save_token_expand'));
    assert.ok(!text.includes('compress'));
  } finally { removeTree(root); }
});

test('dsh-adg-compact 组同样动态：只装它时只出现 fold / unfold / recall / budget / delay', () => {
  const root = makeProfile({ bundles: ['dsh-adg-compact'], packages: ['dsh-adg-compact'] });
  try {
    assert.deepEqual(probeInstalledGroups(root), ['dsh-adg-compact']);
    const text = contextToolsText(['dsh-adg-compact']);
    for (const tool of ['fold', 'unfold', 'recall', 'budget', 'delay']) assert.ok(text.includes(tool), tool);
    for (const tool of ['compress', 'save_token_expand', 'context_compact']) assert.ok(!text.includes(tool), tool);
  } finally { removeTree(root); }
});

test('判据两条都要成立：只在 bundles 里、node_modules 缺失或 patch 缺失都不算装', () => {
  const missingPackage = makeProfile({ bundles: ['billion-context'], packages: [] });
  const missingPatch = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-context-tools-'));
  try {
    fs.writeFileSync(path.join(missingPatch, 'package.json'), `${JSON.stringify({ dsh: { profile: { bundles: ['billion-context'] } } })}\n`);
    fs.mkdirSync(path.join(missingPatch, 'node_modules', 'billion-context'), { recursive: true });
    fs.writeFileSync(path.join(missingPatch, 'node_modules', 'billion-context', 'package.json'), '{"dsh":{"bundle":{"patch":"dsh.bundle.patch.yml"}}}\n');
    assert.equal(probeBundle(missingPackage, 'billion-context'), false);
    assert.equal(probeBundle(missingPatch, 'billion-context'), false);
  } finally { removeTree(missingPackage); removeTree(missingPatch); }
});

test('映射表可扩展：新增一条 demo 组即可被探测并进入正文，不改任何其它文件', () => {
  const groups = [
    ...CONTEXT_TOOL_GROUPS,
    Object.freeze({ key: 'demo', package: 'dsh-demo-plugin', tools: Object.freeze(['demo_read', 'demo_write']) }),
  ];
  const root = makeProfile({ bundles: ['dsh-demo-plugin'], packages: ['dsh-demo-plugin'] });
  try {
    assert.deepEqual(probeInstalledGroups(root, groups), ['demo']);
    assert.equal(
      contextToolsText(['demo'], groups),
      '**本会话的上下文工具**：用 delegate 派子代理时，必须把这几个名字一并写进该次委派的 `tools`：demo_read / demo_write。',
    );
  } finally { removeTree(root); }
});

test('缓存：同一 mtime 复用；package.json 变化后刷新', () => {
  const root = makeProfile({ bundles: ['billion-context'], packages: ['billion-context'] });
  const manifest = path.join(root, 'package.json');
  try {
    fs.utimesSync(manifest, new Date(1000), new Date(1000));
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 1000 }), ['billion-context']);
    // 缓存命中：即便包目录被删，短时间窗内仍返回上一次结果。
    fs.rmSync(path.join(root, 'node_modules', 'billion-context'), { recursive: true, force: true });
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 1100 }), ['billion-context']);
    // package.json 的 mtime 变了 ⇒ 重新探测，billion 已不存在 ⇒ 空。
    fs.utimesSync(manifest, new Date(2000), new Date(2000));
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 2100 }), []);
  } finally { removeTree(root); }
});

test('缓存：时间窗到期后即使 mtime 不变也重新探测', () => {
  const root = makeProfile({ bundles: ['billion-context'], packages: ['billion-context'] });
  const manifest = path.join(root, 'package.json');
  try {
    fs.utimesSync(manifest, new Date(1000), new Date(1000));
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 1000, ttlMs: 100 }), ['billion-context']);
    fs.rmSync(path.join(root, 'node_modules', 'billion-context'), { recursive: true, force: true });
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 1050, ttlMs: 100 }), ['billion-context']);
    assert.deepEqual(probeInstalledGroupsCached({ profileDir: root, now: 1200, ttlMs: 100 }), []);
  } finally { removeTree(root); }
});

test('resolveProfileDir：profileContext.dir 优先，env 兜底，绝不把 ~/.dsh 当 profiles 根', () => {
  const fakeCtx = (dir) => ({ get: (s) => (s === 'profileContext' ? { dir } : undefined) });
  // 官方来源优先：即便 env 给了别的，仍取 profileContext.dir
  assert.equal(resolveProfileDir({ ctx: fakeCtx('/real/profile'), env: { DSH_PROFILE_DIR: 'P' } }), '/real/profile');
  // 无 profileContext：DSH_PROFILE_DIR（精确目录）兜底
  assert.equal(resolveProfileDir({ env: { DSH_PROFILE_DIR: 'P' } }), 'P');
  // 无 profileContext、无 DSH_PROFILE_DIR、DSH_HOME 只是 home 根（无 profiles/）→ 空串，不退化成 ~/.dsh
  assert.equal(resolveProfileDir({ env: { DSH_HOME: '/home/u/.dsh' }, io: { readdirSync: () => { throw new Error('no profiles') } } }), '');
  // 完全无 ctx 无 env → 空串（不是 ~/.dsh）
  assert.equal(resolveProfileDir({ env: {} }), '');
  // ctx 候选数组：第一个无 profileContext，第二个有 → 取第二个
  assert.equal(resolveProfileDir({ ctx: [{ get: () => undefined }, fakeCtx('/second')] }), '/second');
});

test('resolveProfileDir：DSH_HOME 下恰好一个 profile 时才兜底（多个则空）', () => {
  const one = { readdirSync: () => [{ isDirectory: () => true, name: 'web' }] };
  assert.equal(resolveProfileDir({ env: { DSH_HOME: '/home/u/.dsh' }, io: one }), path.join('/home/u/.dsh', 'profiles', 'web'));
  const two = { readdirSync: () => [{ isDirectory: () => true, name: 'web' }, { isDirectory: () => true, name: 'other' }] };
  assert.equal(resolveProfileDir({ env: { DSH_HOME: '/home/u/.dsh' }, io: two }), '');
});

test('真实默认路径：只靠 ctx.get("profileContext").dir 命中已装 bundle（不注入任何 env/profileDir）', () => {
  const root = makeProfile({ bundles: ['billion-context'], packages: ['billion-context'] });
  const saved = process.env.DSH_PROFILE_DIR;
  delete process.env.DSH_PROFILE_DIR;
  resetProbeCache();
  try {
    // 直接调用 contextToolsTextNow，仅给 ctx（无 env / 无 profileDir）
    const ctx = { get: (s) => (s === 'profileContext' ? { dir: root } : undefined) };
    const text = contextToolsTextNow({ ctx });
    assert.ok(text.includes('compress') && text.includes('acp_status'));
    assert.ok(text.startsWith('**本会话的上下文工具**：用 delegate 派子代理时'));

    // 再走一遍真实链路：apply() + agent/created + section.text()（每次组装现取 profileContext.dir）
    const sections = [];
    const listeners = new Map();
    const pluginCtx = {
      effect(fn) { fn(); },
      on(ev, fn) { listeners.set(ev, fn); return () => {}; },
      get(s) {
        if (s === 'agentPresets') return { composedPreset: () => 'adg-ptc' };
        if (s === 'profileContext') return { dir: root };
        return undefined;
      },
    };
    apply(pluginCtx);
    const agent = {
      ctx: { get: (s) => (s === 'profileContext' ? { dir: root } : undefined), systemPrompt: { section: (v) => sections.push(v) } },
      session: { header: { agentPreset: 'adg-ptc' } },
    };
    resetProbeCache();
    listeners.get('agent/created')({ agent });
    assert.equal(sections.length, 1);
    assert.ok(sections[0].text().includes('compress'));
  } finally {
    if (saved === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = saved;
    removeTree(root);
    resetProbeCache();
  }
});

test('ctx 无 profileContext 时走 env 兜底（DSH_PROFILE_DIR）', () => {
  const root = makeProfile({ bundles: ['dsh-compaction-weave'], packages: ['dsh-compaction-weave'] });
  const saved = process.env.DSH_PROFILE_DIR;
  try {
    const ctx = { get: () => undefined }; // 无 profileContext
    process.env.DSH_PROFILE_DIR = root;
    resetProbeCache();
    const text = contextToolsTextNow({ ctx });
    assert.ok(text.includes('context_compact') && text.includes('history_read'));
  } finally {
    if (saved === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = saved;
    removeTree(root);
    resetProbeCache();
  }
});

test('插件接线：name/inject 契约 + 只给 adg-ptc preset 注册 + 正文每次现求值', () => {
  const root = makeProfile({ bundles: ['billion-context'], packages: ['billion-context'] });
  try {
    const listeners = new Map();
    const sections = [];
    const ctx = {
      effect(fn, label) { assert.equal(label, 'adg-context-tools.section()'); fn(); },
      on(event, fn) { listeners.set(event, fn); return () => {}; },
      get(service) { return service === 'agentPresets' ? { composedPreset: () => 'adg-ptc' } : undefined; },
    };
    assert.equal(name, 'adg-context-tools');
    assert.deepEqual(inject, ['systemPrompt']);
    apply(ctx);
    const section = { name: SECTION_NAME, order: SECTION_ORDER, text: () => 'x' };
    const agent = {
      ctx: { systemPrompt: { section: (value) => sections.push(value) } },
      session: { header: { agentPreset: 'adg-ptc' } },
    };
    withEnv(root, () => {
      listeners.get('agent/created')({ agent });
      assert.equal(sections.length, 1);
      assert.equal(sections[0].name, 'adg:context-tools');
      assert.equal(sections[0].order, 110);
      const text = sections[0].text();
      assert.ok(text.includes('compress'));
      assert.ok(text.includes('acp_status'));
    });
    // 非 adg-ptc：不注册（composedPreset 优先）
    const otherCtx = {
      effect(fn) { fn(); },
      on(event, fn) { listeners.set(event, fn); return () => {}; },
      get() { return { composedPreset: () => 'native-x' }; },
    };
    sections.length = 0;
    apply(otherCtx);
    listeners.get('agent/created')({ agent });
    assert.equal(sections.length, 0);
  } finally { removeTree(root); }
});

test('插件接线：一个相关插件都没装也注册空 section（之后装上无需新会话）', () => {
  const root = makeProfile({ bundles: [], packages: [] });
  try {
    const listeners = new Map();
    const sections = [];
    const ctx = {
      effect(fn) { fn(); },
      on(event, fn) { listeners.set(event, fn); return () => {}; },
      get() { return undefined; },
    };
    apply(ctx);
    const agent = {
      ctx: { systemPrompt: { section: (value) => sections.push(value) } },
      session: { header: { agentPreset: 'adg-ptc' } },
    };
    withEnv(root, () => {
      listeners.get('agent/created')({ agent });
      assert.equal(sections.length, 1);
      assert.equal(sections[0].text(), '');
    });
  } finally { removeTree(root); }
});

test('targetPresetId：composed 优先、header 后备、拿不到空串', () => {
  assert.equal(targetPresetId({ get: () => ({ composedPreset: () => 'adg-ptc' }) }, { ctx: {}, session: { header: { agentPreset: 'x' } } }), 'adg-ptc');
  assert.equal(targetPresetId({ get: () => undefined }, { ctx: {}, session: { header: { agentPreset: 'adg-ptc' } } }), 'adg-ptc');
  assert.equal(targetPresetId({ get: () => undefined }, { ctx: {}, session: {} }), '');
});
