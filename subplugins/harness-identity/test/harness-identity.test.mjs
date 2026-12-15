import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { name, inject, apply } from '../index.mjs';
import {
  SECTION_TARGETS,
  COMPLETE_PROTECTED,
  DEFAULT_PRESETS,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SEGMENT_EXEMPT,
  MAX_SEGMENT_NAME_LENGTH,
  SHADOW_TEXT,
  isPresetId,
  isSegmentName,
  sanitizePresets,
  sanitizeSegmentExempt,
  shouldInjectFor,
  shadowSections,
} from '../lib/section.mjs';
import { SECTION_EXEMPT_KEY, WORD_SCRUB_KEY, readSectionExempt, readWordScrub } from '../lib/user-settings.mjs';
import { scrub, scrubPresentation, HOST_IDENTITY_CONTEXTS, SANITIZED_SUFFIX } from '../lib/brand-scrub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const modRoot = join(here, '..');

const EXPECTED = [
  { name: 'harness:identity', order: -1000, complete: false },
  { name: 'harness:source', order: 10000, complete: false },
  { name: 'app:web-surface', order: 10100, complete: false },
];

function makeAgent({ preset = 'adg-ptc', hasCtx = true } = {}) {
  const pushes = [];
  const assembleHandlers = [];
  const agentCtx = hasCtx
    ? {
        systemPrompt: { section: (s) => { pushes.push(s); return () => {}; } },
        on: (event, cb) => { if (event === 'system-prompt/assemble') assembleHandlers.push(cb); return () => {}; },
      }
    : undefined;
  return { agent: { ctx: agentCtx, session: { header: { agentPreset: preset } } }, pushes, assembleHandlers };
}

function makeCtx({ agentPresets = undefined } = {}) {
  const listeners = [];
  const labels = [];
  let lastDisposer;
  return {
    effect(fn, label) {
      labels.push(label);
      lastDisposer = fn();
      return lastDisposer;
    },
    on(event, cb) {
      if (event !== 'agent/created') return () => {};
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    get(service) {
      return service === 'agentPresets' ? agentPresets : undefined;
    },
    _emit(payload) {
      for (const l of listeners.slice()) l(payload);
    },
    _listeners: listeners,
    _labels: labels,
    _dispose() { if (typeof lastDisposer === 'function') lastDisposer(); },
  };
}

test('G1 header.agentPreset=adg-ptc -> true default whitelist', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined), true);
});

test('G2 preset not in whitelist -> false', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'native-x' }, undefined), false);
});

test('G3 composedPresetId wins over header -> true', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'native-x' }, 'adg-ptc'), true);
});

test('G4 header missing -> false (fail-closed)', () => {
  assert.equal(shouldInjectFor(undefined, undefined), false);
});

test('G5 empty header -> false', () => {
  assert.equal(shouldInjectFor({}, undefined), false);
});

test('G6 whitelist configurable', () => {
  const presets = Object.freeze(['adg-ptc', 'ptc', 'my-third-party-preset']);
  assert.equal(shouldInjectFor({ agentPreset: 'ptc' }, undefined, presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'my-third-party-preset' }, undefined, presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, undefined, presets), false);
});

test('G7 empty whitelist -> never', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined, []), false);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', []), false);
});

test('G8 whitelist not an array -> false, no throw', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined, null), false);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined, 'adg-ptc'), false);
});

test('G9 empty or non-string identity -> false', () => {
  assert.equal(shouldInjectFor({ agentPreset: '' }, undefined, ['adg-ptc']), false);
  assert.equal(shouldInjectFor({ agentPreset: 42 }, undefined, ['adg-ptc']), false);
  assert.equal(shouldInjectFor(undefined, '', ['adg-ptc']), false);
});

test('P1 sanitizePresets keeps valid list', () => {
  assert.deepEqual(sanitizePresets(['adg-ptc', 'ptc']), ['adg-ptc', 'ptc']);
  assert.deepEqual(sanitizePresets(['ptc', 'ptc', 'adg-ptc']), ['ptc', 'adg-ptc']);
  assert.deepEqual(sanitizePresets(['Third.Party_Preset:v2']), ['Third.Party_Preset:v2']);
});

test('P2 sanitizePresets non-array -> undefined', () => {
  assert.equal(sanitizePresets(undefined), undefined);
  assert.equal(sanitizePresets(null), undefined);
  assert.equal(sanitizePresets('adg-ptc'), undefined);
  assert.equal(sanitizePresets({ 0: 'adg-ptc' }), undefined);
});

test('P3 sanitizePresets drops bad items', () => {
  assert.deepEqual(sanitizePresets(['../etc', 'adg-ptc', '', '   ', 42, null, 'ptc']), ['adg-ptc', 'ptc']);
  assert.deepEqual(sanitizePresets(['/abs/path', 'a b', '-leading-dash']), []);
});

test('P4 sanitizePresets all bad -> empty array', () => {
  const out = sanitizePresets([null, 1, '']);
  assert.deepEqual(out, []);
  assert.notEqual(out, undefined);
});

test('P5 sanitizePresets length caps', () => {
  const long = 'a'.repeat(MAX_PRESET_ID_LENGTH + 1);
  assert.deepEqual(sanitizePresets([long, 'adg-ptc']), ['adg-ptc']);
  const many = Array.from({ length: MAX_PRESETS + 10 }, (_, i) => 'p' + i);
  assert.equal(sanitizePresets(many).length, MAX_PRESETS);
});

test('P6 isPresetId rejects path shapes', () => {
  assert.equal(isPresetId('adg-ptc'), true);
  assert.equal(isPresetId('standard'), true);
  assert.equal(isPresetId('.adg-ptc'), false);
  assert.equal(isPresetId('a/b'), false);
  assert.equal(isPresetId(''), false);
  assert.equal(isPresetId(undefined), false);
});

test('P7 DEFAULT_PRESETS frozen with adg-ptc', () => {
  assert.ok(Object.isFrozen(DEFAULT_PRESETS));
  assert.deepEqual([...DEFAULT_PRESETS], ['adg-ptc']);
});

test('S1 shadowSections returns three sections', () => {
  assert.deepEqual(shadowSections(), [
    { name: 'harness:identity', order: -1000, text: '' },
    { name: 'harness:source', order: 10000, text: '' },
    { name: 'app:web-surface', order: 10100, text: '' },
  ]);
});

test('S2 section names verbatim and default whitelist', () => {
  assert.deepEqual(SECTION_TARGETS.map((t) => t.name), [
    'harness:identity',
    'harness:source',
    'app:web-surface',
  ]);
  assert.deepEqual([...DEFAULT_PRESETS], ['adg-ptc']);
});

test('S3 orders align with platform', () => {
  assert.deepEqual(SECTION_TARGETS, EXPECTED);
  for (const { order } of SECTION_TARGETS) assert.equal(Number.isFinite(order), true);
});

test('S4 SHADOW_TEXT empty', () => {
  assert.equal(SHADOW_TEXT, '');
  for (const s of shadowSections()) assert.equal(s.text, '');
});

test('W0 one agent/created listener and effect label', () => {
  const ctx = makeCtx();
  apply(ctx);
  assert.deepEqual(ctx._labels, ['adg-harness-identity.section()']);
  assert.equal(ctx._listeners.length, 1);
});

test('W1 adg-ptc agent registers three sections', () => {
  const ctx = makeCtx();
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'adg-ptc' });
  ctx._emit({ agent });
  assert.equal(pushes.length, 3);
  assert.deepEqual(pushes, [
    { name: 'harness:identity', order: -1000, text: '' },
    { name: 'harness:source', order: 10000, text: '' },
    { name: 'app:web-surface', order: 10100, text: '' },
  ]);
});

test('W2 non adg-ptc agent registers nothing', () => {
  const ctx = makeCtx();
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'native-x' });
  ctx._emit({ agent });
  assert.equal(pushes.length, 0);
});

test('W3 composedPreset adg-ptc overrides header', () => {
  const ctx = makeCtx({ agentPresets: { composedPreset: () => 'adg-ptc' } });
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'native-x' });
  ctx._emit({ agent });
  assert.equal(pushes.length, 3);
});

test('W4 composedPreset other wins', () => {
  const ctx = makeCtx({ agentPresets: { composedPreset: () => 'native-x' } });
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'adg-ptc' });
  ctx._emit({ agent });
  assert.equal(pushes.length, 0);
});

test('W5 payload without agent does not throw', () => {
  const ctx = makeCtx();
  apply(ctx);
  assert.doesNotThrow(() => ctx._emit({}));
  assert.doesNotThrow(() => ctx._emit(undefined));
});

test('W6 missing agent.ctx does not throw', () => {
  const ctx = makeCtx();
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'adg-ptc', hasCtx: false });
  assert.doesNotThrow(() => ctx._emit({ agent }));
  assert.equal(pushes.length, 0);
});

test('W7 section() throwing does not escape', () => {
  const ctx = makeCtx();
  apply(ctx);
  const agent = {
    ctx: { systemPrompt: { section: () => { throw new Error('boom'); } } },
    session: { header: { agentPreset: 'adg-ptc' } },
  };
  assert.doesNotThrow(() => ctx._emit({ agent }));
});

test('W8 disposer removes listener', () => {
  const ctx = makeCtx();
  apply(ctx);
  assert.equal(ctx._listeners.length, 1);
  ctx._dispose();
  assert.equal(ctx._listeners.length, 0);
});

test('W9 without agentPresets service still works', () => {
  const ctx = makeCtx({ agentPresets: undefined });
  apply(ctx);
  const { agent, pushes } = makeAgent({ preset: 'adg-ptc' });
  ctx._emit({ agent });
  assert.equal(pushes.length, 3);
});

test('C1 export name equals insert id', () => {
  const yml = readFileSync(join(modRoot, 'cordis.patch.yml'), 'utf8');
  const m = yml.match(/- id:\s*(\S+)/);
  assert.equal(name, 'adg-harness-identity');
  assert.equal(m && m[1], name);
});

test('C2 inject is systemPrompt only', () => {
  assert.deepEqual(inject, ['systemPrompt']);
});

test('C3 package.json fields', () => {
  const pkg = JSON.parse(readFileSync(join(modRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'adg-harness-identity');
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.engines.node, '>=22');
});

test('C4 no @deepseek-ai imports', () => {
  for (const rel of ['index.mjs', 'lib/section.mjs', 'lib/user-settings.mjs', 'lib/brand-scrub.mjs']) {
    const src = readFileSync(join(modRoot, rel), 'utf8');
    assert.equal(/@deepseek-ai/.test(src), false, rel);
  }
});

test('C5 section names and orders present', () => {
  const src = readFileSync(join(modRoot, 'index.mjs'), 'utf8') + readFileSync(join(modRoot, 'lib/section.mjs'), 'utf8');
  assert.match(src, /harness:identity/);
  assert.match(src, /harness:source/);
  assert.match(src, /app:web-surface/);
  assert.match(src, /-1000/);
  assert.match(src, /10000/);
  assert.match(src, /10100/);
});

test('S5 shadowSections(exempt) skips exempt names, keeps order', () => {
  assert.deepEqual(shadowSections(['harness:identity']).map((s) => s.name), ['harness:source', 'app:web-surface']);
  assert.deepEqual(shadowSections(['harness:identity', 'app:web-surface']).map((s) => s.name), ['harness:source']);
  assert.deepEqual(shadowSections(['harness:identity', 'harness:source', 'app:web-surface']), []);
});

test('S6 shadowSections never shadows a COMPLETE_PROTECTED name', () => {
  for (const { name } of shadowSections([])) assert.equal(COMPLETE_PROTECTED.includes(name), false);
  // 平台标为 complete:true 的段必须都在 COMPLETE_PROTECTED 内（complete 即保护，漏加即失败）。
  for (const t of SECTION_TARGETS) {
    if (t.complete === true) {
      assert.ok(COMPLETE_PROTECTED.includes(t.name), `complete 段 ${t.name} 必须列入 COMPLETE_PROTECTED`);
    }
  }
  // COMPLETE_PROTECTED 不得登记不存在的段名（禁止死项 / 拼写错造成的假保护）。
  for (const n of COMPLETE_PROTECTED) {
    assert.ok(SECTION_TARGETS.some((t) => t.name === n), `${n} 不在 SECTION_TARGETS 中`);
  }
  // 即便豁免名单塞满所有目标段，COMPLETE_PROTECTED 里的段也永不被遮蔽。
  const allNames = SECTION_TARGETS.map((t) => t.name);
  for (const s of shadowSections(allNames)) assert.equal(COMPLETE_PROTECTED.includes(s.name), false);
});

test('P8 sanitizeSegmentExempt tolerant + cap', () => {
  assert.deepEqual(sanitizeSegmentExempt(['harness:identity', 'app:web-surface']), ['harness:identity', 'app:web-surface']);
  assert.deepEqual(sanitizeSegmentExempt(['harness:identity', 'harness:identity', 'a/b', '', 'Bad', 'app:web-surface']), ['harness:identity', 'app:web-surface']);
  assert.equal(sanitizeSegmentExempt('harness:identity'), undefined);
  assert.equal(sanitizeSegmentExempt(null), undefined);
  assert.deepEqual(sanitizeSegmentExempt([null, 1, '']), []);
  const many = Array.from({ length: MAX_SEGMENT_EXEMPT + 5 }, (_, i) => 's:' + i);
  assert.equal(sanitizeSegmentExempt(many).length, MAX_SEGMENT_EXEMPT);
});

test('P9 isSegmentName accepts dotted/colon/dash names, rejects path shapes', () => {
  for (const good of ['harness:identity', 'app:web-surface', 'a.b', 'x-1:y.2']) assert.equal(isSegmentName(good), true, good);
  for (const bad of ['', 'Harness:identity', 'a/b', '../etc', 'a b', 'x'.repeat(MAX_SEGMENT_NAME_LENGTH + 1), 1, null, undefined]) assert.equal(isSegmentName(bad), false, JSON.stringify(bad));
});

test('U1 readSectionExempt: missing/bad -> [] ; array tolerant', () => {
  const dir = mkdtempSync(join(os.tmpdir(), 'adg-hi-'));
  try {
    const file = join(dir, 'adg-settings.json');
    assert.deepEqual(readSectionExempt(file), [], 'missing file -> []');
    writeFileSync(file, 'not json');
    assert.deepEqual(readSectionExempt(file), [], 'bad json -> []');
    writeFileSync(file, JSON.stringify({ other: 1 }));
    assert.deepEqual(readSectionExempt(file), [], 'key missing -> []');
    writeFileSync(file, JSON.stringify({ [SECTION_EXEMPT_KEY]: 'harness:identity' }));
    assert.deepEqual(readSectionExempt(file), [], 'non-array -> []');
    writeFileSync(file, JSON.stringify({ [SECTION_EXEMPT_KEY]: ['harness:identity', 'a/b', 'harness:identity'] }));
    assert.deepEqual(readSectionExempt(file), ['harness:identity'], 'good kept, bad/new dup dropped');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('W10 exempt from settings file reduces pushed sections (wiring)', () => {
  const dir = mkdtempSync(join(os.tmpdir(), 'adg-hi-w-'));
  const saved = { p: process.env.DSH_PROFILE_DIR, h: process.env.DSH_HOME };
  try {
    process.env.DSH_PROFILE_DIR = dir;
    process.env.DSH_HOME = dir;
    writeFileSync(join(dir, 'adg-settings.json'), JSON.stringify({ harnessIdentityPresets: ['adg-ptc'], harnessIdentitySectionExempt: ['harness:identity'] }));
    const ctx = makeCtx();
    apply(ctx);
    const { agent, pushes } = makeAgent({ preset: 'adg-ptc' });
    ctx._emit({ agent });
    assert.deepEqual(pushes.map((s) => s.name), ['harness:source', 'app:web-surface']);
  } finally {
    if (saved.p === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = saved.p;
    if (saved.h === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = saved.h;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── 抹词（brand scrub）用例：WS1–WS7 / U2 ──────────────────────────────

const WS_MAP = [
  ['E1', 'You help the user customize DeepSeek Harness itself.', 'You help the user customize the host framework and its plugins.'],
  ['E2', 'Current DSH file policy: workspace-write.', 'Current file policy: workspace-write.'],
  ['E3', 'The DSH file sandbox does X', 'The file sandbox does X'],
  ['E4', 'enforced by the DSH file sandbox may', 'enforced by the file sandbox may'],
  ['E5', 'DeepSeek Harness is here', 'the host runtime is here'],
  ['E6', 'powered by dsh rocks', 'powered by the agent rocks'],
  ['E7', 'DSH is big', 'the host runtime is big'],
  ['C1', '该助手为DeepSeek，由深度求索公司创造。', '你是一个乐于助人的 AI 助手。'],
  ['C2', '由深度求索公司创造', '由通用 AI 平台提供'],
  ['C3', '深度求索出品', '通用 AI 平台出品'],
  ['C4', '这是 DeepSeek 模型', '这是 AI 助手 模型'],
];

test('WS1 scrub maps each E1-E7 / C1-C4 rule', () => {
  for (const [id, input, want] of WS_MAP) assert.equal(scrub(input), want, id);
});

test('WS2 order-sensitive: The DSH file sandbox -> The file sandbox (not split by E7)', () => {
  assert.equal(scrub('The DSH file sandbox'), 'The file sandbox');
  assert.equal(scrub('Current DSH file policy: The DSH file sandbox'), 'Current file policy: The file sandbox');
});

test('WS3 C4 keeps model ids; standalone DeepSeek -> AI 助手', () => {
  for (const keep of ['deepseek-chat', 'DeepSeek-V3', 'use deepseek-reasoner']) assert.equal(scrub(keep), keep, keep);
  assert.equal(scrub('独立 DeepSeek 独立'), '独立 AI 助手 独立');
});

test('WS4 C1 whole Chinese persona sentence', () => {
  assert.equal(scrub('该助手为DeepSeek，由深度求索公司创造。'), '你是一个乐于助人的 AI 助手。');
});

test('WS5 non-string / empty / brand-free pass through unchanged', () => {
  for (const v of ['', 42, null, undefined]) assert.equal(scrub(v), v);
  assert.equal(scrub('plain clean text'), 'plain clean text');
});

test('WS6 idempotent: scrub(scrub(x)) === scrub(x)', () => {
  for (const s of ['You help the user customize DeepSeek Harness itself. Current DSH file policy: The DSH file sandbox powered by dsh DSH', '该助手为DeepSeek，由深度求索公司创造。深度求索 DeepSeek deepseek-chat', 'plain']) {
    assert.equal(scrub(scrub(s)), scrub(s), s);
  }
});

test('scrubPresentation: section scrubbed, complete preserved, value-line ctx deleted, sandbox ctx renamed, input immutable', () => {
  const asm = {
    sections: [
      { name: 'deploy.policy', order: 500, text: 'The DSH file sandbox applies.' },
      { name: 'harness:identity', order: -1000, text: '' },
      { name: 'persona', order: 0, text: 'clean', complete: true },
    ],
    contexts: [
      { name: 'sandbox:policy', text: 'Current DSH file policy: workspace-write.' },
      { name: 'harness:source', text: 'Current DeepSeek Harness implementation checkout: C:/x.' },
      { name: 'app:web-surface', text: 'Current DeepSeek Harness Web GUI URL: http://x.' },
      { name: 'date', text: '2026-12-15' },
    ],
    variables: { v: '1' },
  };
  const out = scrubPresentation(asm);
  assert.equal(out.sections[0].text, 'The file sandbox applies.');
  assert.equal(out.sections[1].text, '');
  assert.equal(out.sections[2].complete, true);
  assert.equal(out.sections[2].text, 'clean');
  assert.deepEqual(out.contexts.map((c) => c.name), ['sandbox:policy' + SANITIZED_SUFFIX, 'date']);
  assert.equal(out.contexts[0].text, 'Current file policy: workspace-write.');
  assert.equal(out.contexts[1].text, '2026-12-15');
  assert.deepEqual(out.variables, { v: '1' });
  assert.equal(asm.sections[0].text, 'The DSH file sandbox applies.');
  assert.equal(asm.contexts.length, 4);
  assert.deepEqual([...HOST_IDENTITY_CONTEXTS], ['harness:source', 'app:web-surface']);
});

async function withProfileFile(contents, fn) {
  const dir = mkdtempSync(join(os.tmpdir(), 'adg-hi-ws-'));
  const saved = { p: process.env.DSH_PROFILE_DIR, h: process.env.DSH_HOME };
  try {
    process.env.DSH_PROFILE_DIR = dir;
    process.env.DSH_HOME = dir;
    writeFileSync(join(dir, 'adg-settings.json'), JSON.stringify(contents));
    return await fn();
  } finally {
    if (saved.p === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = saved.p;
    if (saved.h === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = saved.h;
    rmSync(dir, { recursive: true, force: true });
  }
}

const WS_ASSEMBLY = () => ({
  sections: [
    { name: 'harness:identity', order: -1000, text: '' },
    { name: 'deploy.policy', order: 500, text: 'The DSH file sandbox applies. You help the user customize DeepSeek Harness itself.' },
  ],
  contexts: [
    { name: 'sandbox:policy', text: 'Current DSH file policy: workspace-write.' },
    { name: 'harness:source', text: 'Current DeepSeek Harness implementation checkout: C:/x.' },
    { name: 'app:web-surface', text: 'Current DeepSeek Harness Web GUI URL: http://x.' },
    { name: 'date', text: '2026-12-15' },
  ],
  variables: {},
});

test('WS7 integration: adg-ptc assemble handler scrubs brand + drops value lines (default on)', async () => {
  await withProfileFile({ harnessIdentityPresets: ['adg-ptc'] }, async () => {
    const ctx = makeCtx();
    apply(ctx);
    const { agent, assembleHandlers } = makeAgent({ preset: 'adg-ptc' });
    ctx._emit({ agent });
    assert.equal(assembleHandlers.length, 1, 'adg-ptc agent 应注册恰好一个 assemble 监听器');
    const base = WS_ASSEMBLY();
    const out = await assembleHandlers[0](base, {}, () => Promise.resolve(base));
    assert.equal(out.sections[0].text, '');
    assert.equal(out.sections[1].text, 'The file sandbox applies. You help the user customize the host framework and its plugins.');
    assert.deepEqual(out.contexts.map((c) => c.name), ['sandbox:policy' + SANITIZED_SUFFIX, 'date']);
    assert.equal(out.contexts[0].text, 'Current file policy: workspace-write.');
    const flat = JSON.stringify(out);
    for (const bad of ['DeepSeek', 'DSH', 'checkout', '深度求索']) assert.equal(flat.includes(bad), false, 'brand token leaked: ' + bad);
  });
});

test('WS7b switch off (harnessIdentityWordScrub:false) leaves assembly untouched', async () => {
  await withProfileFile({ harnessIdentityPresets: ['adg-ptc'], [WORD_SCRUB_KEY]: false }, async () => {
    const ctx = makeCtx();
    apply(ctx);
    const { agent, assembleHandlers } = makeAgent({ preset: 'adg-ptc' });
    ctx._emit({ agent });
    const base = WS_ASSEMBLY();
    const out = await assembleHandlers[0](base, {}, () => Promise.resolve(base));
    assert.equal(out, base, 'flag off 必须原样返回 next() 的结果');
    assert.equal(out.contexts.length, 4);
    assert.equal(out.sections[1].text.includes('DSH'), true);
  });
});

test('WS7c non adg-ptc agent registers no assemble handler', async () => {
  await withProfileFile({ harnessIdentityPresets: ['adg-ptc'] }, () => {
    const ctx = makeCtx();
    apply(ctx);
    const { agent, assembleHandlers } = makeAgent({ preset: 'native-x' });
    ctx._emit({ agent });
    assert.equal(assembleHandlers.length, 0);
  });
});

test('U2 readWordScrub: default true; explicit false honored; non-bool/bad -> true', () => {
  const dir = mkdtempSync(join(os.tmpdir(), 'adg-hi-u2-'));
  try {
    const file = join(dir, 'adg-settings.json');
    assert.equal(readWordScrub(file), true, 'missing file -> default true');
    writeFileSync(file, 'not json');
    assert.equal(readWordScrub(file), true, 'bad json -> true');
    writeFileSync(file, JSON.stringify({ [WORD_SCRUB_KEY]: false }));
    assert.equal(readWordScrub(file), false, 'explicit false honored');
    writeFileSync(file, JSON.stringify({ [WORD_SCRUB_KEY]: 'false' }));
    assert.equal(readWordScrub(file), true, 'non-boolean -> default true');
    writeFileSync(file, JSON.stringify({ other: 1 }));
    assert.equal(readWordScrub(file), true, 'missing key -> default true');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


