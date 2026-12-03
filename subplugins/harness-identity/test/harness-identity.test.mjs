import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { name, inject, apply } from '../index.mjs';
import {
  SECTION_TARGETS,
  DEFAULT_PRESETS,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  SHADOW_TEXT,
  isPresetId,
  sanitizePresets,
  shouldInjectFor,
  shadowSections,
} from '../lib/section.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const modRoot = join(here, '..');

const EXPECTED = [
  { name: 'harness:identity', order: -1000 },
  { name: 'harness:source', order: 10000 },
  { name: 'app:web-surface', order: 10100 },
];

function makeAgent({ preset = 'adg-ptc', hasCtx = true } = {}) {
  const pushes = [];
  const agentCtx = hasCtx
    ? { systemPrompt: { section: (s) => { pushes.push(s); return () => {}; } } }
    : undefined;
  return { agent: { ctx: agentCtx, session: { header: { agentPreset: preset } } }, pushes };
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
  for (const rel of ['index.mjs', 'lib/section.mjs', 'lib/user-settings.mjs']) {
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
