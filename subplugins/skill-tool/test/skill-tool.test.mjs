// adg-skill-tool 的单元测试：内核纯函数、两个工具定义、注册门控与 index.mjs 的 apply 接线。
// 零副作用：只用 os.tmpdir() 下的临时目录与假 skills 服务，不碰真机技能根；真实挂载归 docs/testing-guide.md 的 M 系列。

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';

import { apply, inject as injectList, name as pluginName } from '../index.mjs';
import {
  DEFAULT_EXCLUDED_SKILLS,
  SKILL_NAME_RE,
  TARGET_PRESET,
  composedPresetId,
  isSkillName,
  isSubagentHeader,
  resolveExcludedSkills,
  shouldShadowFor,
} from '../lib/preset-gate.mjs';
import {
  DESCRIPTION_MAX_LENGTH,
  LIST_TOOL_NAME,
  SKILL_TOOL_NAME,
  buildListTool,
  buildSkillTool,
  catalogDescription,
  createLookup,
  located,
  parseLoadTarget,
  registerShadowTools,
  renderSkillContent,
  resolveContainedPath,
  usable,
} from '../lib/skill-tool.mjs';

// ---------------------------------------------------------------------------
// 夹具：临时技能根（全部住在 mkdtemp 目录里）与假 skills 服务
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'adg-skill-tool-'));
test.after(() => rmSync(ROOT, { recursive: true, force: true }));

const SKILLS_ROOT = join(ROOT, 'skills');
const POTETO_DIR = join(SKILLS_ROOT, 'poteto-mode');
const USER_ONLY_DIR = join(SKILLS_ROOT, 'user-only');
const EXCLUDED_DIR = join(SKILLS_ROOT, 'dsh-upgrade-plugin');
const PLAYBOOK_REL = 'playbooks/prototype.md';
const PLAYBOOK_TEXT = '# Prototype playbook\n\n以原型回答一个设计问题。\n';
const POTETO_CONTENT = '# poteto-mode\n\n正文 & <tag> 原样\n';
const USER_ONLY_CONTENT = '# user-only\n\n仅用户调用技能的正文\n';

mkdirSync(POTETO_DIR, { recursive: true });
mkdirSync(join(POTETO_DIR, 'playbooks'), { recursive: true });
mkdirSync(USER_ONLY_DIR, { recursive: true });
mkdirSync(EXCLUDED_DIR, { recursive: true });
writeFileSync(join(POTETO_DIR, 'SKILL.md'), POTETO_CONTENT, 'utf8');
writeFileSync(join(POTETO_DIR, 'playbooks', 'prototype.md'), PLAYBOOK_TEXT, 'utf8');
writeFileSync(join(USER_ONLY_DIR, 'SKILL.md'), USER_ONLY_CONTENT, 'utf8');
writeFileSync(join(EXCLUDED_DIR, 'SKILL.md'), '# dsh-upgrade-plugin\n', 'utf8');

/** 造一条技能定义（SkillDefinition）：`invocation.modelInvocable` 可单独设 false。 */
function makeSkill({ name, description, provider = 'filesystem', content, resourceBase, modelInvocable = true }) {
  return {
    name,
    description,
    provider,
    content,
    resourceBase,
    source: 'filesystem',
    invocation: { modelInvocable, userInvocable: true },
  };
}

/** 摘掉 content 变成 SkillSummary（list / snapshot 返回的形状）。 */
function summaryOf(definition) {
  const { content, ...summary } = definition;
  return summary;
}

/** 假 skills 服务：list / get / snapshot 三个入口都记调用。 */
function createFakeSkills(definitions) {
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  const calls = { list: [], get: [], snapshot: [] };
  return {
    calls,
    async list(lookup) {
      calls.list.push(lookup);
      return [...byName.values()].map(summaryOf);
    },
    async get(name, lookup) {
      calls.get.push({ name, lookup });
      return byName.get(name);
    },
    async snapshot(lookup) {
      calls.snapshot.push(lookup);
      return { skills: [...byName.values()].map(summaryOf), complete: true };
    },
  };
}

const DEFINITIONS = [
  makeSkill({
    name: 'poteto-mode',
    description: 'Poteto 模式入口\n  第二行   描述',
    content: POTETO_CONTENT,
    resourceBase: { kind: 'directory', path: POTETO_DIR, host: 'local' },
  }),
  makeSkill({
    name: 'user-only',
    description: '仅用户调用技能（disable-model-invocation）',
    content: USER_ONLY_CONTENT,
    resourceBase: { kind: 'directory', path: USER_ONLY_DIR, host: 'local' },
    modelInvocable: false,
  }),
  makeSkill({
    name: 'dsh-upgrade-plugin',
    description: '官方排除名单里的技能',
    content: '# dsh-upgrade-plugin\n',
    resourceBase: { kind: 'directory', path: EXCLUDED_DIR, host: 'local' },
  }),
  makeSkill({
    name: 'web-skill',
    description: 'url 形态的 skill',
    provider: 'web',
    content: '# web-skill\n',
    resourceBase: { kind: 'url', url: 'https://example.com/skills/web-skill' },
  }),
];

const SESSION = { header: {} };
const AGENT = { session: SESSION };

/** 只本机、host=local 的默认环境（located 不补 host）。 */
const HOST_ONLY_POLICY = { canSwitchHosts: () => false, localAlias: 'local' };
const WORKING_DIRECTORY = {
  host: (session) => (session === SESSION ? { id: 'local', cwd: '/work' } : undefined),
  ensure: async () => '/work',
};

function skillDeps(overrides = {}) {
  const skills = overrides.skills ?? createFakeSkills(DEFINITIONS);
  return {
    skills,
    deps: {
      getSkills: () => skills,
      getWorkingDirectory: () => WORKING_DIRECTORY,
      getExecHostPolicy: () => HOST_ONLY_POLICY,
      excludedSkills: resolveExcludedSkills(undefined),
      ...overrides.deps,
    },
  };
}

// ---------------------------------------------------------------------------
// U1–U3：技能名与加载目标解析
// ---------------------------------------------------------------------------

test('U1 isSkillName：只认小写字母数字与单连字符分段', () => {
  assert.deepEqual(String(SKILL_NAME_RE), '/^[a-z0-9]+(?:-[a-z0-9]+)*$/');
  for (const good of ['a', 'poteto-mode', 'a-1', 'x9-y8', 'dsh-upgrade-plugin']) {
    assert.equal(isSkillName(good), true, good);
  }
  const badNames = [
    '', 'Poteto', 'poteto-Mode', '-a', 'a-', 'a--b', 'a_b', 'a b', 'a/b', 'poteto-mode ',
    ' poteto-mode', undefined, null, 42, {}, ['a'], 'a.b',
  ];
  for (const bad of badNames) {
    assert.equal(isSkillName(bad), false, String(bad));
  }
});

test('U2 parseLoadTarget：合法纯技能名、相对 .md 路径、SKILL.md 归技能本体', () => {
  assert.deepEqual(parseLoadTarget('poteto-mode'), { kind: 'skill', skill: 'poteto-mode' });
  assert.deepEqual(parseLoadTarget('a/b.md'), { kind: 'file', skill: 'a', rel: 'b.md' });
  assert.deepEqual(parseLoadTarget('poteto-mode/playbooks/prototype.md'), {
    kind: 'file',
    skill: 'poteto-mode',
    rel: 'playbooks/prototype.md',
  });
  assert.deepEqual(parseLoadTarget('a/b.MD'), { kind: 'file', skill: 'a', rel: 'b.MD' });
  assert.deepEqual(parseLoadTarget('poteto-mode/playbooks/prototype'), {
    kind: 'file',
    skill: 'poteto-mode',
    rel: 'playbooks/prototype.md',
  });
  assert.deepEqual(parseLoadTarget('poteto-mode/SKILL'), { kind: 'skill', skill: 'poteto-mode' });
  assert.deepEqual(parseLoadTarget('poteto-mode/SKILL.md'), { kind: 'skill', skill: 'poteto-mode' });
  assert.deepEqual(parseLoadTarget('poteto-mode/skill.MD'), { kind: 'skill', skill: 'poteto-mode' });
});

test('U3 parseLoadTarget：非法形态逐个给出清晰英文原因', () => {
  const badInputs = [
    '../x.md',
    'a/./b.md',
    'a/../b.md',
    'a//b.md',
    'a/',
    'a\\b.md',
    'C:/x.md',
    '/abs/x.md',
    'Poteto-Mode',
    'a/b:c.md',
    '',
    '..',
    '?',
    undefined,
    null,
    42,
    {},
    ['a'],
  ];
  for (const raw of badInputs) {
    const parsed = parseLoadTarget(raw);
    assert.equal(parsed.kind, 'invalid', String(raw));
    assert.equal(typeof parsed.reason, 'string', String(raw));
    assert.ok(parsed.reason.length > 0, String(raw));
  }
  assert.deepEqual(parseLoadTarget('a/x.txt'), { kind: 'file', skill: 'a', rel: 'x.txt.md' });
  assert.match(parseLoadTarget('../x.md').reason, /is not a valid skill name/);
  assert.match(parseLoadTarget('a//b.md').reason, /empty segment/);
  assert.match(parseLoadTarget('').reason, /is empty/);
  assert.match(parseLoadTarget(42).reason, /must be a string/);
});
// ---------------------------------------------------------------------------
// U4–U9：受控读文件、目录描述、渲染与跨主机判据
// ---------------------------------------------------------------------------

test('U4 resolveContainedPath：正常读、不存在、越界、绝对路径与 symlink 越界', async (t) => {
  assert.equal(await resolveContainedPath(POTETO_DIR, PLAYBOOK_REL), PLAYBOOK_TEXT);
  assert.equal(await resolveContainedPath(POTETO_DIR, 'SKILL.md'), POTETO_CONTENT);
  await assert.rejects(
    () => resolveContainedPath(POTETO_DIR, 'playbooks/missing.md'),
    /does not exist in the skill directory/,
  );
  await assert.rejects(() => resolveContainedPath(POTETO_DIR, '../outside.md'), /escapes the skill directory/);
  await assert.rejects(
    () => resolveContainedPath(POTETO_DIR, 'playbooks/../../outside.md'),
    /escapes the skill directory/,
  );
  await assert.rejects(() => resolveContainedPath(POTETO_DIR, '/etc/passwd'), /escapes/);
  await assert.rejects(() => resolveContainedPath(POTETO_DIR, 'C:/x.md'), /escapes/);
  await assert.rejects(() => resolveContainedPath(POTETO_DIR, 'a\\b.md'), /escapes/);
  await assert.rejects(() => resolveContainedPath(POTETO_DIR, ''), /relative path is empty/);
  await assert.rejects(() => resolveContainedPath('', 'x.md'), /skill directory is missing/);
  // 目录不存在 → 与「文件不存在」分开说
  await assert.rejects(() => resolveContainedPath(join(ROOT, 'no-such-dir'), 'x.md'), /skill directory .* is not accessible/);

  // symlink 越界：真建 symlink 能成就用真 fs；建不了（Windows 无权限）就用注入 io 模拟
  const containedDir = join(ROOT, 'contained');
  const outsideDir = join(ROOT, 'outside');
  mkdirSync(containedDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, 'secret.md'), 'SECRET', 'utf8');
  writeFileSync(join(containedDir, 'ok.md'), 'OK', 'utf8');
  assert.equal(await resolveContainedPath(containedDir, 'ok.md'), 'OK');

  let linked = false;
  const link = join(containedDir, 'link-outside');
  try {
    symlinkSync(outsideDir, link, 'junction');
    linked = true;
  } catch (error) {
    t.diagnostic(`不能建 symlink（${error?.code ?? error?.message}）—— 改用注入 io 模拟越界`);
  }
  if (linked) {
    await assert.rejects(
      () => resolveContainedPath(containedDir, 'link-outside/secret.md'),
      /escapes the skill directory/,
    );
  }

  // 注入 io 模拟 symlink：realpath(base) 留在原处，realpath(target) 跳到目录外
  let readCalled = false;
  const escapingIo = {
    realpath: async (p) => {
      if (path.basename(p) === 'secret.md') return path.resolve(outsideDir, 'secret.md');
      return path.resolve(p);
    },
    readFile: async () => {
      readCalled = true;
      return 'SECRET';
    },
  };
  await assert.rejects(
    () => resolveContainedPath(containedDir, 'link-outside/secret.md', escapingIo),
    /escapes the skill directory/,
  );
  assert.equal(readCalled, false, '越界时不许读文件');

  // 注入 io 的正常路径：readFile 只收到 realpath 之后的目录内路径
  const seen = [];
  const okIo = {
    realpath: async (p) => path.resolve(p),
    readFile: async (p, encoding) => {
      seen.push({ p, encoding });
      return 'TEXT';
    },
  };
  assert.equal(await resolveContainedPath(containedDir, 'nested/ok.md', okIo), 'TEXT');
  assert.deepEqual(seen, [{ p: path.resolve(containedDir, 'nested', 'ok.md'), encoding: 'utf8' }]);
});

test('U5 catalogDescription：空白归一、trim、恰好 500 保留、501 截 497+...', () => {
  assert.equal(catalogDescription('  a\n\t  b   c  '), 'a b c');
  assert.equal(catalogDescription('\n\n'), '');
  assert.equal(catalogDescription(undefined), '');
  assert.equal(catalogDescription(42), '');
  const exact = 'x'.repeat(500);
  assert.equal(catalogDescription(exact), exact);
  assert.equal(catalogDescription(exact).length, 500);
  const over = 'y'.repeat(501);
  const trimmed = catalogDescription(over);
  assert.equal(trimmed.length, 500);
  assert.equal(trimmed, `${'y'.repeat(497)}...`);
  assert.equal(catalogDescription('z'.repeat(600), 10), `${'z'.repeat(7)}...`);
});

test('U6 renderSkillContent：四种 resourceBase 与官方逐字同形，转义只作用于 name 与提示文本', () => {
  assert.equal(DESCRIPTION_MAX_LENGTH, 500);
  const directory = renderSkillContent({
    name: 'poteto-mode',
    provider: 'filesystem',
    resourceBase: { kind: 'directory', path: 'skills/poteto-mode' },
    content: '# body',
  });
  assert.equal(
    directory,
    [
      '<skill_content name="poteto-mode">',
      '<skill_resources>',
      'Base directory for this skill: skills/poteto-mode',
      'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
      '</skill_resources>',
      '',
      '<skill_instructions>',
      '# body',
      '</skill_instructions>',
      '</skill_content>',
    ].join('\n'),
  );

  const withHost = renderSkillContent({
    name: 'x',
    provider: 'p',
    resourceBase: { kind: 'directory', path: 'a/b', host: 'other machine' },
    content: 'c',
  });
  assert.ok(withHost.includes('Base directory for this skill: a/b on host "other machine"\n'));

  const url = renderSkillContent({
    name: 'web-skill',
    provider: 'web',
    resourceBase: { kind: 'url', url: 'https://example.com/skills/web-skill' },
    content: '# web',
  });
  assert.equal(
    url,
    [
      '<skill_content name="web-skill">',
      '<skill_resources>',
      'Base URL for this skill: https://example.com/skills/web-skill',
      'Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.',
      '</skill_resources>',
      '',
      '<skill_instructions>',
      '# web',
      '</skill_instructions>',
      '</skill_content>',
    ].join('\n'),
  );

  const opaque = renderSkillContent({
    name: 'opaque-skill',
    provider: 'custom',
    resourceBase: { kind: 'opaque', description: '由自定义 provider 管理' },
    content: '# o',
  });
  assert.equal(
    opaque,
    [
      '<skill_content name="opaque-skill">',
      '<skill_resources>',
      'Resources for this skill: 由自定义 provider 管理',
      'Load referenced resources only as needed.',
      '</skill_resources>',
      '',
      '<skill_instructions>',
      '# o',
      '</skill_instructions>',
      '</skill_content>',
    ].join('\n'),
  );

  const plain = renderSkillContent({
    name: 'plain-skill',
    provider: 'filesystem',
    content: '# p',
  });
  assert.equal(
    plain,
    [
      '<skill_content name="plain-skill">',
      '<skill_resources>',
      'Resources for this skill are managed by provider "filesystem".',
      'Load referenced resources only as needed.',
      '</skill_resources>',
      '',
      '<skill_instructions>',
      '# p',
      '</skill_instructions>',
      '</skill_content>',
    ].join('\n'),
  );

  // 转义：name 用属性转义（& " <），提示文本用文本转义（& < >），正文原样
  const escaped = renderSkillContent({
    name: 'a"b&c<d',
    provider: 'p&<q>',
    resourceBase: { kind: 'directory', path: 'C:\\x&<y>' },
    content: '## 1 < 2 & 3 > 2\n\n"保留引号" & <tag>',
  });
  assert.ok(escaped.startsWith('<skill_content name="a&quot;b&amp;c&lt;d">'));
  assert.ok(escaped.includes('Base directory for this skill: C:\\x&amp;&lt;y&gt;\n'));
  assert.ok(escaped.includes('<skill_instructions>\n## 1 < 2 & 3 > 2\n\n"保留引号" & <tag>\n</skill_instructions>'));
  const escapedPlain = renderSkillContent({
    name: 'x',
    provider: 'p&<q>',
    content: 'c',
  });
  assert.ok(escapedPlain.includes('Resources for this skill are managed by provider "p&amp;&lt;q&gt;".'));
  const escapedUrl = renderSkillContent({
    name: 'x',
    provider: 'p',
    resourceBase: { kind: 'url', url: 'https://e.com/?a=1&b=<2>' },
    content: 'c',
  });
  assert.ok(escapedUrl.includes('Base URL for this skill: https://e.com/?a=1&amp;b=&lt;2&gt;\n'));
  const escapedOpaque = renderSkillContent({
    name: 'x',
    provider: 'p',
    resourceBase: { kind: 'opaque', description: 'a&b<c>' },
    content: 'c',
  });
  assert.ok(escapedOpaque.includes('Resources for this skill: a&amp;b&lt;c&gt;\n'));
});

test('U7 createLookup：可切换主机 / 只本机 / 无 host / 服务缺席，且依赖每次调用现取', async () => {
  const agent = { session: { header: {} } };
  const signal = new AbortController().signal;

  const switchableLookup = createLookup({
    getWorkingDirectory: () => ({ host: () => ({ id: 'local', cwd: '/work' }) }),
    getExecHostPolicy: () => ({ canSwitchHosts: () => true, localAlias: 'local' }),
  });
  assert.deepEqual(await switchableLookup(agent, signal), {
    cwd: '/work',
    host: 'local',
    hostIsOnlyMachine: false,
    switchable: true,
    signal,
    scope: agent,
  });

  const hostOnlyLookup = createLookup({
    getWorkingDirectory: () => ({ host: () => ({ id: 'local', cwd: '/work' }) }),
    getExecHostPolicy: () => ({ canSwitchHosts: () => false }),
  });
  assert.deepEqual(await hostOnlyLookup(agent, signal), {
    cwd: '/work',
    host: 'local',
    hostIsOnlyMachine: true,
    switchable: false,
    signal,
    scope: agent,
  });

  const noHostLookup = createLookup({
    getWorkingDirectory: () => ({
      host: () => undefined,
      ensure: async (a, s) => `/ensured:${a === agent}:${s === signal}`,
    }),
    getExecHostPolicy: () => ({}),
  });
  const noHost = await noHostLookup(agent, signal);
  assert.deepEqual(noHost, { cwd: '/ensured:true:true', switchable: false, signal, scope: agent });
  assert.equal('host' in noHost, false);
  assert.equal('hostIsOnlyMachine' in noHost, false);

  const absent = await createLookup({})(agent, signal);
  assert.deepEqual(absent, { cwd: undefined, switchable: false, signal, scope: agent });

  let policy = { canSwitchHosts: () => false };
  const liveLookup = createLookup({
    getWorkingDirectory: () => ({ host: () => ({ id: 'local', cwd: '/w' }) }),
    getExecHostPolicy: () => policy,
  });
  assert.equal((await liveLookup(agent, signal)).switchable, false);
  policy = { canSwitchHosts: () => true };
  assert.equal((await liveLookup(agent, signal)).switchable, true);
});

test('U8 usable：host-only-machine 下 directory 他机被排除，url / 无 base 通过', () => {
  const hostless = { cwd: '/w', switchable: false, scope: AGENT };
  const switchable = { cwd: '/w', host: 'local', hostIsOnlyMachine: false, switchable: true, scope: AGENT };
  const hostOnly = { cwd: '/w', host: 'local', hostIsOnlyMachine: true, switchable: false, scope: AGENT };

  const localDir = { resourceBase: { kind: 'directory', path: '/a', host: 'local' } };
  const otherDir = { resourceBase: { kind: 'directory', path: '/b', host: 'other' } };
  const bareDir = { resourceBase: { kind: 'directory', path: '/c' } };
  const urlSkill = { resourceBase: { kind: 'url', url: 'https://e.com/s' } };
  const opaqueSkill = { resourceBase: { kind: 'opaque', description: 'x' } };
  const noBase = {};

  for (const lookup of [hostless, switchable]) {
    for (const skill of [localDir, otherDir, bareDir, urlSkill, opaqueSkill, noBase]) {
      assert.equal(usable(lookup, skill), true);
    }
  }
  assert.equal(usable(hostOnly, localDir), true);
  assert.equal(usable(hostOnly, urlSkill), true);
  assert.equal(usable(hostOnly, noBase), true);
  assert.equal(usable(hostOnly, otherDir), false);
  assert.equal(usable(hostOnly, bareDir), false);
  assert.equal(usable(hostOnly, opaqueSkill), false);
});

test('U9 located：switchable 时 directory 补 host（base.host 优先，否则 localAlias）；否则不补', () => {
  const switchable = { cwd: '/w', host: 'local', hostIsOnlyMachine: false, switchable: true };
  const fixed = { cwd: '/w', switchable: false };
  const policy = { localAlias: 'local' };

  assert.deepEqual(located(undefined, switchable, policy), {});
  assert.deepEqual(located({ kind: 'url', url: 'https://e.com/s' }, switchable, policy), {
    resourceBase: { kind: 'url', url: 'https://e.com/s' },
  });
  assert.deepEqual(located({ kind: 'opaque', description: 'd' }, switchable, policy), {
    resourceBase: { kind: 'opaque', description: 'd' },
  });
  assert.deepEqual(located({ kind: 'directory', path: '/a' }, switchable, policy), {
    resourceBase: { kind: 'directory', path: '/a', host: 'local' },
  });
  assert.deepEqual(located({ kind: 'directory', path: '/a', host: 'from-base' }, switchable, policy), {
    resourceBase: { kind: 'directory', path: '/a', host: 'from-base' },
  });
  assert.deepEqual(located({ kind: 'directory', path: '/a' }, switchable, undefined), {
    resourceBase: { kind: 'directory', path: '/a' },
  });
  assert.deepEqual(located({ kind: 'directory', path: '/a', host: 'h' }, fixed, policy), {
    resourceBase: { kind: 'directory', path: '/a' },
  });
});
// ---------------------------------------------------------------------------
// U10–U12：两个工具定义与 execute
// ---------------------------------------------------------------------------

test('U10 buildSkillTool：定义形状同官方（name/host/raw schema/渲染/presentCall）', async () => {
  const { deps } = skillDeps();
  const tool = buildSkillTool(deps);
  assert.equal(SKILL_TOOL_NAME, 'skill');
  assert.equal(LIST_TOOL_NAME, 'list_all_skills');
  assert.equal(tool.name, SKILL_TOOL_NAME);
  assert.equal(tool.host, 'independent');
  assert.equal(tool.isConcurrencySafe(), true);
  assert.equal(tool.parameters.type, 'object');
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual(tool.parameters.required, ['name']);
  assert.equal(tool.parameters.properties.name.type, 'string');
  assert.equal(typeof tool.output.render, 'function');
  const schema = tool.output.schema;
  assert.equal(schema.type, 'object');
  assert.deepEqual(schema.required, ['name', 'provider', 'content']);
  assert.deepEqual(schema.properties.name, { type: 'string' });
  assert.deepEqual(schema.properties.provider, { type: 'string' });
  assert.deepEqual(schema.properties.content, { type: 'string' });
  assert.equal(schema.properties.resourceBase.oneOf.length, 3);
  assert.deepEqual(
    schema.properties.resourceBase.oneOf.map((branch) => branch.properties.kind.const),
    ['directory', 'url', 'opaque'],
  );
  assert.deepEqual(schema.properties.resourceBase.oneOf[0].required, ['kind', 'path']);
  assert.deepEqual(schema.properties.resourceBase.oneOf[1].required, ['kind', 'url']);
  assert.deepEqual(schema.properties.resourceBase.oneOf[2].required, ['kind', 'description']);
  assert.equal(schema.properties.resourceBase.required, undefined, 'oneOf 旁只允许注解');

  const value = {
    name: 'poteto-mode',
    provider: 'filesystem',
    resourceBase: { kind: 'directory', path: POTETO_DIR },
    content: POTETO_CONTENT,
  };
  assert.deepEqual(tool.output.render({ name: 'poteto-mode' }, value), [
    { type: 'text', text: renderSkillContent(value) },
  ]);
  assert.ok(tool.output.render({}, value)[0].text.startsWith('<skill_content name="poteto-mode">'));

  assert.deepEqual(tool.presentCall({ name: 'poteto-mode' }), {
    card: 'generic',
    title: 'Load skill poteto-mode',
    kind: 'read',
    rawInput: 'poteto-mode',
  });
  for (const bad of [undefined, null, {}, { name: 42 }, { name: null }, 'poteto-mode', 42]) {
    assert.equal(tool.presentCall(bad), undefined);
  }

  // 平台校验器认得这两份 raw JSON Schema（本机解析不到 @deepseek-ai/dsh-tools 时跳过）
  try {
    const { assertSupportedJsonSchema } = await import('@deepseek-ai/dsh-tools');
    const listTool = buildListTool(deps);
    for (const candidate of [tool, listTool]) {
      assertSupportedJsonSchema(candidate.parameters);
      assertSupportedJsonSchema(candidate.output.schema);
    }
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
});

test('U11 buildSkillTool().execute：仅用户调用技能能加载（核心承诺）且其余判据同官方', async () => {
  const { skills, deps } = skillDeps();
  const tool = buildSkillTool(deps);
  const exec = { agent: AGENT, signal: undefined };

  // modelInvocable:false 的仅用户调用技能 —— 本插件存在的理由
  const userOnly = await tool.execute({ name: 'user-only' }, exec);
  assert.equal(userOnly.name, 'user-only');
  assert.equal(userOnly.provider, 'filesystem');
  assert.equal(userOnly.content, USER_ONLY_CONTENT);
  assert.deepEqual(userOnly.resourceBase, { kind: 'directory', path: USER_ONLY_DIR });
  assert.deepEqual(skills.calls.list[0], {
    cwd: '/work',
    host: 'local',
    hostIsOnlyMachine: true,
    switchable: false,
    signal: undefined,
    scope: AGENT,
  });

  // 未知技能 / 排除名单 / 定义缺失 / 定义不可用 一律同一句报错
  await assert.rejects(() => tool.execute({ name: 'nope' }, exec), /skill "nope" is unknown or no longer available/);
  await assert.rejects(
    () => tool.execute({ name: 'dsh-upgrade-plugin' }, exec),
    /skill "dsh-upgrade-plugin" is unknown or no longer available/,
  );

  const remoteDef = makeSkill({
    name: 'remote-skill',
    description: '他机目录',
    content: '# remote',
    resourceBase: { kind: 'directory', path: '/other/remote-skill', host: 'other-machine' },
  });
  const hostOnlySkills = createFakeSkills([...DEFINITIONS, remoteDef]);
  const hostOnlyTool = buildSkillTool(skillDeps({ skills: hostOnlySkills }).deps);
  await assert.rejects(
    () => hostOnlyTool.execute({ name: 'remote-skill' }, exec),
    /skill "remote-skill" is unknown or no longer available/,
  );

  const ghostSkills = {
    async list() {
      return [{ name: 'ghost', description: 'x', provider: 'filesystem', resourceBase: undefined }];
    },
    async get() {
      return undefined;
    },
  };
  const ghostTool = buildSkillTool(skillDeps({ skills: ghostSkills }).deps);
  await assert.rejects(() => ghostTool.execute({ name: 'ghost' }, exec), /skill "ghost" is unknown or no longer available/);

  const ghostDefSkills = {
    async list() {
      return [{ name: 'ghost', description: 'x', provider: 'filesystem', resourceBase: undefined }];
    },
    async get() {
      return remoteDef;
    },
  };
  const ghostDefTool = buildSkillTool(skillDeps({ skills: ghostDefSkills }).deps);
  await assert.rejects(
    () => ghostDefTool.execute({ name: 'ghost' }, exec),
    /skill "ghost" is unknown or no longer available/,
  );

  // 技能目录内的 .md 文件
  const file = await tool.execute({ name: `poteto-mode/${PLAYBOOK_REL}` }, exec);
  assert.equal(file.name, `poteto-mode/${PLAYBOOK_REL}`);
  assert.equal(file.provider, 'filesystem');
  assert.equal(file.content, PLAYBOOK_TEXT);
  assert.deepEqual(file.resourceBase, { kind: 'directory', path: POTETO_DIR });
  const rendered = tool.output.render({ name: `poteto-mode/${PLAYBOOK_REL}` }, file);
  assert.ok(rendered[0].text.startsWith('<skill_content name="poteto-mode/playbooks/prototype.md">'));
  await assert.rejects(
    () => tool.execute({ name: 'poteto-mode/playbooks/missing.md' }, exec),
    /skill file "poteto-mode\/playbooks\/missing.md" not found or unreadable/,
  );
  await assert.rejects(() => tool.execute({ name: 'poteto-mode/../outside.md' }, exec), /must not contain/);

  // SKILL.md 归技能本体，不当文件加载
  const viaSkillMd = await tool.execute({ name: 'poteto-mode/SKILL.md' }, exec);
  assert.equal(viaSkillMd.name, 'poteto-mode');
  assert.equal(viaSkillMd.content, POTETO_CONTENT);

  // resourceBase 不是 directory → 明确报错
  await assert.rejects(() => tool.execute({ name: 'web-skill/notes.md' }, exec), /has no directory resource base/);

  // 没有 agent：lookup 回退 { signal, switchable: false }，不炸
  const web = await tool.execute({ name: 'web-skill' }, {});
  assert.equal(web.name, 'web-skill');
  assert.deepEqual(web.resourceBase, { kind: 'url', url: 'https://example.com/skills/web-skill' });
  const lastLookup = skills.calls.list[skills.calls.list.length - 1];
  assert.deepEqual(lastLookup, { signal: undefined, switchable: false });
  const bare = await tool.execute({ name: 'web-skill' });
  assert.equal(bare.name, 'web-skill');

  // 可切换主机：located 补 host: localAlias
  const switchDeps = {
    getSkills: () => createFakeSkills(DEFINITIONS),
    getWorkingDirectory: () => WORKING_DIRECTORY,
    getExecHostPolicy: () => ({ canSwitchHosts: () => true, localAlias: 'local' }),
    excludedSkills: resolveExcludedSkills(undefined),
  };
  const switchTool = buildSkillTool(switchDeps);
  const switched = await switchTool.execute({ name: 'poteto-mode' }, exec);
  assert.deepEqual(switched.resourceBase, { kind: 'directory', path: POTETO_DIR, host: 'local' });
  const switchedFile = await switchTool.execute({ name: `poteto-mode/${PLAYBOOK_REL}` }, exec);
  assert.deepEqual(switchedFile.resourceBase, { kind: 'directory', path: POTETO_DIR, host: 'local' });

  // 入参与服务缺失
  await assert.rejects(() => tool.execute({}, exec), /argument "name" must be a string/);
  await assert.rejects(() => tool.execute(undefined, exec), /argument "name" must be a string/);
  await assert.rejects(() => tool.execute({ name: 42 }, exec), /argument "name" must be a string/);
  const noExt = await tool.execute({ name: 'poteto-mode/playbooks/prototype' }, exec);
  assert.equal(noExt.name, 'poteto-mode/playbooks/prototype.md');
  assert.equal(noExt.content, PLAYBOOK_TEXT);
  await assert.rejects(
    () => tool.execute({ name: 'poteto-mode/nope' }, exec),
    /skill file "poteto-mode\/nope\.md" not found or unreadable/,
  );
  const noService = buildSkillTool({ ...deps, getSkills: () => undefined });
  await assert.rejects(() => noService.execute({ name: 'poteto-mode' }, exec), /skills service is unavailable/);
});

test('U12 buildListTool：列全部可加载技能（含仅用户调用）、排除名单、码点升序、描述截断与渲染', async () => {
  const { deps } = skillDeps();
  const tool = buildListTool(deps);
  assert.equal(tool.name, LIST_TOOL_NAME);
  assert.equal(tool.host, 'independent');
  assert.equal(tool.isConcurrencySafe(), true);
  assert.deepEqual(tool.parameters, { type: 'object', additionalProperties: false, properties: {} });
  assert.equal(tool.parameters.required, undefined);
  assert.equal(tool.output.schema.type, 'object');
  assert.deepEqual(tool.output.schema.required, ['skills']);
  assert.deepEqual(tool.output.schema.properties.skills.items.required, ['name', 'description']);
  assert.deepEqual(tool.output.schema.properties.incomplete, { type: 'boolean' });

  const exec = { agent: AGENT };
  const result = await tool.execute({}, exec);
  assert.deepEqual(result, {
    skills: [
      { name: 'poteto-mode', description: 'Poteto 模式入口 第二行 描述' },
      { name: 'user-only', description: '仅用户调用技能（disable-model-invocation）' },
      { name: 'web-skill', description: 'url 形态的 skill' },
    ],
  });
  assert.deepEqual(tool.output.render({}, result), [
    {
      type: 'text',
      text: [
        '- `poteto-mode`: Poteto 模式入口 第二行 描述',
        '- `user-only`: 仅用户调用技能（disable-model-invocation）',
        '- `web-skill`: url 形态的 skill',
      ].join('\n'),
    },
  ]);

  // 发现不全：值里带 incomplete: true，渲染末尾写一句提示
  const partialTool = buildListTool({
    ...deps,
    getSkills: () => ({
      async snapshot() {
        return { skills: [DEFINITIONS[1]], complete: false };
      },
    }),
  });
  const partialResult = await partialTool.execute({}, exec);
  assert.deepEqual(partialResult, {
    skills: [{ name: 'user-only', description: '仅用户调用技能（disable-model-invocation）' }],
    incomplete: true,
  });
  assert.equal(
    partialTool.output.render({}, partialResult)[0].text.endsWith(
      '\n\nSome skills could not be checked. Only confirmed skills are listed; discovery will be retried on the next call.',
    ),
    true,
  );

  // 空 → 固定一句
  const emptyTool = buildListTool(skillDeps({ skills: createFakeSkills([]) }).deps);
  assert.deepEqual(await emptyTool.execute({}, exec), { skills: [] });
  assert.deepEqual(emptyTool.output.render({}, { skills: [] }), [
    { type: 'text', text: 'No skills are available.' },
  ]);
  assert.deepEqual(emptyTool.output.render({}, {}), [
    { type: 'text', text: 'No skills are available.' },
  ]);

  // 码点升序（不是 localeCompare）+ 500 截断 + 他机技能被排除 + excludedSkills 透传
  const longDescription = 'q'.repeat(600);
  const listing = [
    makeSkill({ name: 'b-skill', description: longDescription }),
    makeSkill({ name: 'a-2', description: 'two' }),
    makeSkill({ name: 'a-10', description: 'ten' }),
    makeSkill({ name: 'z-skill', description: '  spaced\n\ttitle  ' }),
    makeSkill({ name: 'remote-skill', description: 'other', resourceBase: { kind: 'directory', path: '/other', host: 'other-machine' } }),
    makeSkill({ name: 'excluded-one', description: 'ex', resourceBase: undefined }),
  ];
  const orderedTool = buildListTool({
    getSkills: () => createFakeSkills(listing),
    getWorkingDirectory: () => WORKING_DIRECTORY,
    getExecHostPolicy: () => HOST_ONLY_POLICY,
    excludedSkills: resolveExcludedSkills({ excludedSkills: ['excluded-one'] }),
  });
  const ordered = await orderedTool.execute({}, exec);
  assert.deepEqual(ordered.skills.map((entry) => entry.name), ['a-10', 'a-2', 'b-skill', 'z-skill']);
  const truncated = ordered.skills.find((entry) => entry.name === 'b-skill');
  assert.equal(truncated.description.length, 500);
  assert.equal(truncated.description, `${'q'.repeat(497)}...`);
  assert.equal(ordered.skills.find((entry) => entry.name === 'z-skill').description, 'spaced title');
  // 不转义
  const raw = buildListTool(skillDeps({ skills: createFakeSkills([makeSkill({ name: 'x-skill', description: 'a<b> & "c"' })]) }).deps);
  const rawResult = await raw.execute({}, exec);
  assert.equal(raw.output.render({}, rawResult)[0].text, '- `x-skill`: a<b> & "c"');

  const noService = buildListTool({ ...deps, getSkills: () => undefined });
  await assert.rejects(() => noService.execute({}, exec), /skills service is unavailable/);
});
// ---------------------------------------------------------------------------
// U13–U16：注册门控、registerShadowTools 与 index.mjs 的 apply 接线
// ---------------------------------------------------------------------------

test('U13 门控纯函数：isSubagentHeader / composedPresetId / shouldShadowFor', () => {
  assert.equal(isSubagentHeader({ origin: 'subagent' }), true);
  assert.equal(isSubagentHeader({ origin: 'user', agentPreset: 'adg-ptc' }), false);
  assert.equal(isSubagentHeader({}), false);
  assert.equal(isSubagentHeader(undefined), false);
  assert.equal(isSubagentHeader(null), false);

  assert.equal(TARGET_PRESET, 'adg-ptc');
  const composedCtx = { get: (name) => (name === 'agentPresets' ? { composedPreset: () => 'adg-ptc' } : undefined) };
  assert.equal(composedPresetId(composedCtx, { ctx: {} }), 'adg-ptc');
  const throwingCtx = {
    get: () => ({
      composedPreset: () => {
        throw new Error('composition is gone');
      },
    }),
  };
  assert.equal(composedPresetId(throwingCtx, { ctx: {} }), undefined);
  assert.equal(composedPresetId({ get: () => undefined }, { ctx: {} }), undefined);
  assert.equal(composedPresetId({ get: () => ({ composedPreset: () => 42 }) }, { ctx: {} }), undefined);
  assert.equal(composedPresetId(undefined, undefined), undefined);
  assert.equal(composedPresetId({ get: () => ({}) }, { ctx: {} }), undefined);

  assert.equal(shouldShadowFor({}, 'adg-ptc'), true);
  assert.equal(shouldShadowFor({ agentPreset: 'adg-ptc' }, undefined), true);
  assert.equal(shouldShadowFor({ agentPreset: 'adg-ptc' }, 'adg-ptc'), true);
  assert.equal(shouldShadowFor({}, 'standard'), false);
  assert.equal(shouldShadowFor({}, 'adg-ptc-extra'), false);
  assert.equal(shouldShadowFor({}, ''), false);
  assert.equal(shouldShadowFor({}, undefined), false);
  assert.equal(shouldShadowFor(undefined, undefined), false);
  assert.equal(shouldShadowFor({}, 42), false);
  assert.equal(shouldShadowFor({ agentPreset: 42 }, undefined), false);
  // 子代理一律 false，即使身份就是 adg-ptc
  assert.equal(shouldShadowFor({ origin: 'subagent', agentPreset: 'adg-ptc' }, 'adg-ptc'), false);
  assert.equal(shouldShadowFor({ origin: 'subagent', agentPreset: 'adg-ptc' }, undefined), false);
});

test('U14 resolveExcludedSkills：缺省用默认；非数组 / 非法名抛 RangeError', () => {
  assert.deepEqual([...DEFAULT_EXCLUDED_SKILLS], ['dsh-upgrade-plugin']);
  assert.equal(Object.isFrozen(DEFAULT_EXCLUDED_SKILLS), true);
  const fromUndefined = resolveExcludedSkills(undefined);
  assert.equal(fromUndefined instanceof Set, true);
  assert.deepEqual([...fromUndefined], ['dsh-upgrade-plugin']);
  assert.deepEqual([...resolveExcludedSkills({})], ['dsh-upgrade-plugin']);
  assert.deepEqual([...resolveExcludedSkills({ excludedSkills: undefined })], ['dsh-upgrade-plugin']);
  assert.deepEqual([...resolveExcludedSkills({ excludedSkills: [] })], []);
  assert.deepEqual([...resolveExcludedSkills({ excludedSkills: ['a', 'b-c'] })], ['a', 'b-c']);
  // 返回的是新 Set，改它不污染冻结默认
  fromUndefined.add('x');
  assert.deepEqual([...DEFAULT_EXCLUDED_SKILLS], ['dsh-upgrade-plugin']);

  assert.throws(() => resolveExcludedSkills({ excludedSkills: 'x' }), RangeError);
  assert.throws(() => resolveExcludedSkills({ excludedSkills: 42 }), RangeError);
  assert.throws(() => resolveExcludedSkills({ excludedSkills: null }), RangeError);
  assert.throws(() => resolveExcludedSkills({ excludedSkills: [42] }), RangeError);
  assert.throws(() => resolveExcludedSkills({ excludedSkills: [''] }), RangeError);
  assert.throws(
    () => resolveExcludedSkills({ excludedSkills: ['Not-Valid'] }),
    /invalid excluded skill name "Not-Valid"/,
  );
});

/** 假 tools 对象：按需模拟重复注册与别的注册失败。 */
function createAgentTools({ duplicateOn = [], alwaysThrow = undefined } = {}) {
  const calls = [];
  const registered = [];
  const tools = {
    get() {
      return undefined;
    },
    register(definition) {
      calls.push(definition.name);
      if (alwaysThrow !== undefined) throw alwaysThrow;
      if (duplicateOn.includes(definition.name)) {
        throw new Error(`tool "${definition.name}" is already registered in this scope`);
      }
      registered.push(definition);
      return () => {
        const index = registered.indexOf(definition);
        if (index >= 0) registered.splice(index, 1);
      };
    },
  };
  return { tools, calls, registered };
}

/** 假 ctx：只提供 `agentPresets.composedPreset`（传 null 表示服务缺席）。 */
function gateCtx(preset, { missing = false } = {}) {
  return {
    get: (name) => {
      if (name !== 'agentPresets') return undefined;
      if (missing) return undefined;
      return { composedPreset: () => preset };
    },
  };
}

/** 去掉 dispose 函数后的结果形状（dispose 单独断言是函数）。 */
function shapeOf(result) {
  const { dispose, ...rest } = result;
  return rest;
}

test('U15 registerShadowTools：只给 adg-ptc 调度者注册两个工具，重复注册幂等、别的错照抛', async () => {
  const deps = () => ({
    getSkills: () => createFakeSkills(DEFINITIONS),
    getWorkingDirectory: () => ({ host: () => undefined, ensure: async () => '/w' }),
    getExecHostPolicy: () => HOST_ONLY_POLICY,
    excludedSkills: resolveExcludedSkills(undefined),
  });

  // 子代理 → 零注册
  {
    const { tools, calls } = createAgentTools();
    const agent = { session: { header: { origin: 'subagent', agentPreset: 'adg-ptc' } }, ctx: { tools } };
    const result = registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() });
    assert.deepEqual(shapeOf(result), { status: 'skipped', registered: [] });
    assert.equal(typeof result.dispose, 'function');
    assert.equal(calls.length, 0);
  }
  // 别的 preset → 零注册
  {
    const { tools, calls } = createAgentTools();
    const agent = { session: { header: {} }, ctx: { tools } };
    const result = registerShadowTools({ agent, ctx: gateCtx('standard'), ...deps() });
    assert.deepEqual(shapeOf(result), { status: 'skipped', registered: [] });
    assert.equal(calls.length, 0);
  }
  // 身份缺失 / 非 adg-ptc → 零注册（fail-closed）
  {
    const { tools, calls } = createAgentTools();
    const agent = { session: { header: {} }, ctx: { tools } };
    assert.equal(registerShadowTools({ agent, ctx: gateCtx(undefined), ...deps() }).status, 'skipped');
    assert.equal(registerShadowTools({ agent, ctx: gateCtx(undefined, { missing: true }), ...deps() }).status, 'skipped');
    assert.equal(registerShadowTools({ agent, ctx: gateCtx(42), ...deps() }).status, 'skipped');
    assert.equal(registerShadowTools({}).status, 'skipped');
    assert.equal(calls.length, 0);
  }

  // adg-ptc 调度者 → 恰好两个工具名：skill 与 list_all_skills（注册在 agent.ctx.tools 上）
  {
    const { tools, calls, registered } = createAgentTools();
    const agent = { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools } };
    const result = registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() });
    assert.deepEqual(shapeOf(result), { status: 'registered', registered: ['skill', 'list_all_skills'] });
    assert.equal(typeof result.dispose, 'function');
    assert.deepEqual(calls, ['skill', 'list_all_skills']);
    assert.deepEqual(registered.map((definition) => definition.name), ['skill', 'list_all_skills']);
    // 注册出来的工具带注入的依赖：能按名加载仅用户调用技能
    const loaded = await registered[0].execute({ name: 'user-only' }, { agent });
    assert.equal(loaded.content, USER_ONLY_CONTENT);
    // dispose 拆掉本次注册的两个工具
    result.dispose();
    assert.equal(registered.length, 0);
  }
  // 没有 agentPresets 服务时回落头里的 agentPreset
  {
    const { tools, calls } = createAgentTools();
    const agent = { session: { header: { origin: 'user', agentPreset: 'adg-ptc' } }, ctx: { tools } };
    const result = registerShadowTools({ agent, ctx: { get: () => undefined }, ...deps() });
    assert.equal(result.status, 'registered');
    assert.equal(calls.length, 2);
  }
  // excludedSkills 透传给两个工具
  {
    const { tools, registered } = createAgentTools();
    const agent = { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools } };
    registerShadowTools({
      agent,
      ctx: gateCtx('adg-ptc'),
      ...deps(),
      excludedSkills: new Set(['poteto-mode']),
    });
    await assert.rejects(
      () => registered[0].execute({ name: 'poteto-mode' }, { agent }),
      /skill "poteto-mode" is unknown or no longer available/,
    );
    const listResult = await registered[1].execute({}, { agent });
    assert.equal(listResult.skills.some((entry) => entry.name === 'poteto-mode'), false);
  }
  // 同 scope 重复注册：当幂等吞掉，两次都真调了 register，两个名字照记
  {
    const { tools, calls } = createAgentTools({ duplicateOn: ['skill', 'list_all_skills'] });
    const agent = { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools } };
    const result = registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() });
    assert.deepEqual(shapeOf(result), { status: 'registered', registered: ['skill', 'list_all_skills'] });
    assert.deepEqual(calls, ['skill', 'list_all_skills']);
    assert.equal(typeof result.dispose, 'function');
    assert.doesNotThrow(() => result.dispose());
  }
  // 别的注册错误照抛
  {
    const { tools } = createAgentTools({ alwaysThrow: new Error('boom: scope closed') });
    const agent = { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools } };
    assert.throws(
      () => registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() }),
      /boom: scope closed/,
    );
  }
  // 第二个工具注册失败时，第一个已注册的已拆掉（不留半个遮蔽）
  {
    const registered = [];
    const tools = {
      get: () => undefined,
      register(definition) {
        if (definition.name === LIST_TOOL_NAME) throw new Error('boom: second failed');
        registered.push(definition);
        return () => registered.splice(0);
      },
    };
    const agent = { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools } };
    assert.throws(
      () => registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() }),
      /boom: second failed/,
    );
    assert.equal(registered.length, 0);
  }
  // agent.ctx.tools 形状不符：fail-closed 抛错
  {
    const header = { agentPreset: 'adg-ptc' };
    for (const ctxShape of [
      undefined,
      {},
      { tools: {} },
      { tools: { get: () => undefined } },
      { tools: { register: () => {} } },
      { tools: { get: () => undefined, register: 'not-a-function' } },
    ]) {
      const agent = { session: { header }, ctx: ctxShape };
      assert.throws(
        () => registerShadowTools({ agent, ctx: gateCtx('adg-ptc'), ...deps() }),
        /tools\.get \/ register 不是函数/,
      );
    }
  }
});

/** 假宿主 ctx：收集 effect 标签与 disposer、on 的 handler，并给 `get` 读假服务。 */
function createHostCtx(services) {
  const handlers = new Map();
  const effects = [];
  const disposers = [];
  const warns = [];
  const ctx = {
    effect(fn, label) {
      effects.push(label);
      const dispose = fn();
      disposers.push(dispose);
      return dispose;
    },
    on(event, handler) {
      handlers.set(event, handler);
      return () => {
        handlers.delete(event);
      };
    },
    get(name) {
      return services[name];
    },
    logger: {
      warn(message) {
        warns.push(message);
      },
    },
  };
  return { ctx, handlers, effects, disposers, warns };
}

test('U16 index.mjs 的 apply：adg-ptc 调度者 → 两个工具、子代理 → 零注册、注册失败不外泄', async () => {
  assert.equal(pluginName, 'adg-skill-tool');
  assert.deepEqual(injectList, ['tools']);

  const skills = createFakeSkills(DEFINITIONS);
  const services = {
    skills,
    workingDirectory: WORKING_DIRECTORY,
    execHostPolicy: HOST_ONLY_POLICY,
    agentPresets: { composedPreset: () => TARGET_PRESET },
  };
  const host = createHostCtx(services);
  apply(host.ctx, { excludedSkills: ['dsh-upgrade-plugin'] });
  assert.deepEqual(host.effects, ['adg-skill-tool.shadow()']);
  const handler = host.handlers.get('agent/created');
  assert.equal(typeof handler, 'function');

  const { tools, calls, registered } = createAgentTools();
  // adg-ptc 调度者（identity 来自 composedPreset）
  handler({ agent: { session: { header: {}, origin: undefined }, ctx: { tools } } });
  assert.deepEqual(calls, ['skill', 'list_all_skills']);
  // 注册出来的 skill 工具用宿主服务现取：加载仅用户调用技能
  const loaded = await registered[0].execute({ name: 'user-only' }, { agent: { session: SESSION } });
  assert.equal(loaded.content, USER_ONLY_CONTENT);
  // 子代理 → 零注册
  handler({ agent: { session: { header: { origin: 'subagent', agentPreset: TARGET_PRESET } }, ctx: { tools } } });
  assert.equal(calls.length, 2);
  // 缺 payload / 缺 agent 都不抛、不注册
  assert.doesNotThrow(() => handler(undefined));
  assert.doesNotThrow(() => handler({}));
  assert.equal(calls.length, 2);

  // 别的 preset → 零注册
  const otherHost = createHostCtx({ ...services, agentPresets: { composedPreset: () => 'standard' } });
  apply(otherHost.ctx, undefined);
  const otherHandler = otherHost.handlers.get('agent/created');
  const otherTools = createAgentTools();
  otherHandler({ agent: { session: { header: { agentPreset: 'adg-ptc' } }, ctx: { tools: otherTools.tools } } });
  assert.equal(otherTools.calls.length, 0);

  // handler 内部抛错不外泄，只记一条 warn
  const failingHost = createHostCtx(services);
  apply(failingHost.ctx, undefined);
  const failingHandler = failingHost.handlers.get('agent/created');
  const throwingAgent = {
    session: { header: { agentPreset: TARGET_PRESET } },
    ctx: {
      tools: {
        get: () => undefined,
        register() {
          throw new Error('boom: scope closed');
        },
      },
    },
  };
  assert.doesNotThrow(() => failingHandler({ agent: throwingAgent }));
  assert.equal(failingHost.warns.length, 1);
  assert.match(failingHost.warns[0], /adg-skill-tool: shadow registration failed: boom: scope closed/);

  // 空白会话切换 preset：agent-preset/selected 触发重对齐 —— 标准 → adg-ptc 补注册，切回拆掉，重复事件幂等
  {
    let currentPreset = 'standard';
    const switchTools = createAgentTools();
    const switchAgent = { session: { header: {} }, ctx: { tools: switchTools.tools } };
    const switchHost = createHostCtx({
      ...services,
      agentPresets: { composedPreset: () => currentPreset },
      agents: { get: (id) => (id === 's-switch' ? switchAgent : undefined) },
    });
    apply(switchHost.ctx, undefined);
    const onSelected = switchHost.handlers.get('agent-preset/selected');
    assert.equal(typeof onSelected, 'function');
    assert.doesNotThrow(() => onSelected('missing-session'));
    onSelected('s-switch');
    assert.equal(switchTools.calls.length, 0);
    currentPreset = TARGET_PRESET;
    onSelected('s-switch');
    assert.deepEqual(switchTools.calls, ['skill', 'list_all_skills']);
    assert.equal(switchTools.registered.length, 2);
    onSelected('s-switch');
    assert.equal(switchTools.calls.length, 2);
    currentPreset = 'standard';
    onSelected('s-switch');
    assert.equal(switchTools.registered.length, 0);
  }

  // disposer 拆掉监听器
  assert.equal(failingHost.handlers.has('agent/created'), true);
  assert.equal(typeof failingHost.disposers[0], 'function');
  failingHost.disposers[0]();
  assert.equal(failingHost.handlers.has('agent/created'), false);

  // excludedSkills 非法：apply 当场抛 RangeError（插件挂载失败）
  assert.throws(
    () => apply(createHostCtx(services).ctx, { excludedSkills: ['Not-Valid'] }),
    RangeError,
  );
  assert.throws(() => apply(createHostCtx(services).ctx, { excludedSkills: 'nope' }), RangeError);
});
test('U17 契约自洽：插件名 = patch 行 id = package.json name，package.json 声明的文件与入口都在', () => {
  const moduleRoot = path.resolve(import.meta.dirname, '..');
  const pkg = JSON.parse(readFileSync(join(moduleRoot, 'package.json'), 'utf8'));
  const patch = readFileSync(join(moduleRoot, 'cordis.patch.yml'), 'utf8');
  assert.equal(pkg.name, 'adg-skill-tool');
  assert.equal(pkg.name, pluginName);
  assert.match(patch, new RegExp(`- id: ${pluginName}\\b`));
  assert.match(patch, /^\s+name: adg-skill-tool$/m);
  assert.match(patch, /excludedSkills:\s*\n\s+- dsh-upgrade-plugin/);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.scripts.test, 'node --test test');
  assert.equal(pkg.engines.node, '>=22');
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.4 || ^0.4.0-alpha.1');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.peerDependencies, undefined);
  for (const file of pkg.files) {
    assert.equal(existsSync(join(moduleRoot, file)), true, `files 里的 ${file} 必须真实存在`);
  }
  assert.equal(pkg.files.includes('test/skill-tool.test.mjs'), false, 'test/ 不进部署计划');
  assert.equal(pkg.files.includes('docs/design.md'), true);
  assert.equal(pkg.files.includes('docs/testing-guide.md'), true);
  for (const entry of Object.values(pkg.exports)) {
    assert.equal(existsSync(join(moduleRoot, entry)), true, `exports 里的 ${entry} 必须真实存在`);
  }
  // 运行期代码零 @deepseek-ai import（注释行不算）
  for (const codeFile of ['index.mjs', 'lib/skill-tool.mjs', 'lib/preset-gate.mjs']) {
    const source = readFileSync(join(moduleRoot, codeFile), 'utf8');
    for (const line of source.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
      assert.equal(trimmed.includes('@deepseek-ai/'), false, `${codeFile} 的运行期代码不许出现 @deepseek-ai/：${line}`);
    }
  }
});
