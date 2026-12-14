// 插件入口的接线：apply 只注册、不判错；facts 与 evaluateOnce 是纯的（overrides 可传）。

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SECTION_NAME, SECTION_ORDER, apply, buildFacts, evaluateOnce, profileDirOf } from '../index.mjs';
import { makeDsh, makeProfile, tempRoot, SAMPLE_CONTRACTS } from './fixtures.mjs';

async function factsFor(options = {}) {
  const root = await tempRoot();
  const { packagesDir } = await makeDsh(root, SAMPLE_CONTRACTS, { skip: options.skip ?? [] });
  const profileDir = await makeProfile(root, {
    deps: ['adg-alpha', 'adg-beta'],
    bundles: ['adg-alpha', 'adg-beta'],
    copies: ['adg-alpha', 'adg-beta'],
  });
  const facts = await buildFacts({
    packageDirs: options.packageDirs ?? [packagesDir],
    profileDir,
    contracts: SAMPLE_CONTRACTS,
    verifiedFile: null,
  });
  return facts;
}

test('三层合起来：一切就绪时会话那句是空串', async () => {
  const facts = await factsFor();
  const out = await evaluateOnce(facts, {
    'adg-alpha': { phase: 'active', diagnostic: null },
    'adg-beta': { phase: 'active', diagnostic: null },
  });
  assert.equal(out.broken.length, 0);
  assert.equal(out.text, '');
});

test('有坏项时点名功能并给出日志路径', async () => {
  const facts = await factsFor({ skip: ['data-chat-turn'] });
  const out = await evaluateOnce(facts, null);
  assert.equal(out.broken.length, 1);
  assert.match(out.text, /## adg 体检：1 项功能可能失效/);
  assert.match(out.text, /乙功能/);
  assert.match(out.text, /adg-health\.log/);
});

test('找不到装好的 DSH 时静态层不判坏（"查不到"不是"坏了"）', async () => {
  const facts = await factsFor({ packageDirs: [] });
  const out = await evaluateOnce(facts, null);
  assert.equal(out.broken.length, 0);
  assert.equal(out.results[0].staticUnknown, true);
  assert.equal(out.text, '');
});

test('profileDirOf：profileContext 优先（dir / name+home），没有才回落 DSH_PROFILE_DIR', () => {
  const saved = process.env.DSH_PROFILE_DIR;
  process.env.DSH_PROFILE_DIR = 'C:/some/other/profile';
  try {
    assert.equal(profileDirOf({ get: (key) => (key === 'profileContext' ? { dir: 'C:/real/profile' } : undefined) }), 'C:/real/profile');
    assert.equal(
      profileDirOf({ get: (key) => (key === 'profileContext' ? { name: 'web', home: 'C:/home' } : undefined) }),
      join('C:/home', 'profiles', 'web'),
    );
    assert.equal(profileDirOf({ get: () => undefined }), 'C:/some/other/profile');
    assert.equal(profileDirOf(undefined), 'C:/some/other/profile');
  } finally {
    process.env.DSH_PROFILE_DIR = saved;
  }
});

test('apply：给调度者注册 section，不给子代理注册；名字与 order 写死在这里', async () => {
  const home = await mkdtemp(join(tmpdir(), 'adg-health-home-'));
  const savedHome = process.env.DSH_HOME;
  const savedProfile = process.env.DSH_PROFILE_DIR;
  process.env.DSH_HOME = home;
  process.env.DSH_PROFILE_DIR = '';
  try {
    const sections = [];
    const handlers = new Map();
    const ctx = {
      effect(run) {
        run();
      },
      on(event, handler) {
        handlers.set(event, handler);
        return () => {};
      },
    };
    apply(ctx);
    const created = handlers.get('agent/created');
    assert.equal(typeof created, 'function');
    const agentCtx = { systemPrompt: { section: (entry) => sections.push(entry) } };
    created({ agent: { session: { header: { origin: 'subagent' } }, ctx: agentCtx } });
    assert.equal(sections.length, 0, '子代理不该拿到那段');
    created({ agent: { session: { header: {} }, ctx: agentCtx } });
    assert.equal(sections.length, 1);
    assert.equal(sections[0].name, SECTION_NAME);
    assert.equal(sections[0].order, SECTION_ORDER);
    assert.equal(sections[0].complete, false);
    assert.equal(sections[0].text(), '');
  } finally {
    process.env.DSH_HOME = savedHome;
    process.env.DSH_PROFILE_DIR = savedProfile;
  }
});
