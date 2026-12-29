// adg-skill-inject 的单元测试：内核纯函数、双通道选择规则、设置读取与接线后的现读行为。
// index.mjs 的 cordis 挂载形状仍由真实挂载验证（见 testing-guide.md），这里只测可离线复验的部分。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_MAIN_ONLY_SKILLS,
  DEFAULT_PRESETS,
  DEFAULT_SHARED_SKILLS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SKILL_LENGTH,
  MAX_SKILLS,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  resolveConfiguredSection,
  resolveSectionText,
  sanitizePresets,
  sanitizeSkills,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
  stripFrontmatter,
} from '../lib/section.mjs';
import { apply, sectionTextNow } from '../index.mjs';
import { PRESETS_KEY, STORE_NAME, readPresetWhitelist } from '../lib/user-settings.mjs';

/** 跑一段代码，期间把 DSH_PROFILE_DIR 指向临时目录（设置文件的落点），跑完恢复并删目录。 */
function withSettingsDir(settings, run) {
  const saved = process.env.DSH_PROFILE_DIR;
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-gate-'));
  process.env.DSH_PROFILE_DIR = dir;
  try {
    if (settings !== undefined) {
      writeFileSync(join(dir, STORE_NAME), JSON.stringify(settings), 'utf8');
    }
    return run(dir);
  } finally {
    if (saved === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('stripFrontmatter：剥掉头部 frontmatter，保留正文；无 frontmatter / CRLF / 正文分隔线均正确', () => {
  assert.equal(stripFrontmatter('---\nname: x\n---\n\n# 标题\n\n正文\n'), '# 标题\n\n正文\n');
  assert.equal(stripFrontmatter('# 直接正文\n'), '# 直接正文\n');
  const raw = '---\na: 1\n---\n\n正文\n\n---\n\n再出现分隔线\n';
  const out = stripFrontmatter(raw);
  assert.ok(out.startsWith('正文'));
  assert.ok(out.includes('再出现分隔线'));
  assert.equal(stripFrontmatter('---\r\na: 1\r\n---\r\n\r\n正文\r\n'), '正文\n');
});

const THINKING_BODY = '---\nname: thinking-framework\n---\n\n# 思维规范框架\n\nLEGACY-THINKING\n';
const OTHER_BODY = '---\nname: adg-doc-criterion\n---\n\n# 文档判据\n\nSHARED-DOCS\n';
const CUSTOM_BODY = '---\nname: my-skill\n---\n\n# 自定义技能\n\nMAIN-CUSTOM\n';
const FIXTURES = {
  'agsi-elegance': '---\nname: agsi-elegance\n---\n\n# Agsi 法则\n\nUNIFIED-AGSI\n',
  'agent-sediment': '---\nname: agent-sediment\n---\n\n# Agent 沉淀准则\n\nMAIN-ONLY-SEDIMENT\n',
  'thinking-framework': THINKING_BODY,
  'adg-doc-criterion': OTHER_BODY,
  'my-skill': CUSTOM_BODY,
};

/** 建一个临时技能根，写五份夹具技能；回调拿到「技能名 -> SKILL.md 路径」的解析器。 */
function withSkillFiles(run) {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-'));
  try {
    for (const [name, body] of Object.entries(FIXTURES)) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, 'SKILL.md'), body, 'utf8');
    }
    return run(skill => join(dir, skill, 'SKILL.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('sectionTextFor：真文件原样返回正文、不降级，frontmatter 不进注入文本', () => {
  withSkillFiles(resolvePath => {
    for (const [skill, marker] of [['agsi-elegance', 'UNIFIED-AGSI'], ['agent-sediment', 'MAIN-ONLY-SEDIMENT'], ['my-skill', 'MAIN-CUSTOM']]) {
      const got = sectionTextFor(resolvePath(skill), skill);
      assert.equal(got.degraded, false, skill);
      assert.ok(got.text.startsWith('# '), skill);
      assert.ok(got.text.includes(marker), skill);
      assert.ok(!got.text.includes('name: ' + skill), skill);
    }
  });
});

test('sectionTextFor：技能名只用于点名降级文案，不影响正文', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-'));
  try {
    const file = join(dir, 'SKILL.md');
    writeFileSync(file, OTHER_BODY, 'utf8');
    for (const omitted of [undefined, 'nope', 'Thinking', 'a/b']) {
      assert.deepEqual(sectionTextFor(file, omitted), { text: '# 文档判据\n\nSHARED-DOCS', degraded: false }, String(omitted));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sectionTextFor：文件缺失 / 空正文 → 点名实际技能的降级指令', () => {
  const missing = join(tmpdir(), 'adg-skill-inject-missing', 'SKILL.md');
  assert.equal(sectionTextFor(missing).text, fallbackText(DEFAULT_SKILL));
  assert.equal(sectionTextFor(missing).degraded, true);
  for (const skill of ['agsi-elegance', 'agent-sediment', 'thinking-framework']) {
    assert.equal(sectionTextFor(missing, skill).text, fallbackText(skill));
    assert.ok(fallbackText(skill).includes('skills/' + skill + '/SKILL.md'));
    assert.ok(!fallbackText(skill).includes('skills/agent-sediment/SKILL.md') || skill === 'agent-sediment');
  }
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-empty-'));
  try {
    const file = join(dir, 'SKILL.md');
    writeFileSync(file, '---\nname: x\n---\n\n   \n', 'utf8');
    assert.deepEqual(sectionTextFor(file, 'my-skill'), { text: fallbackText('my-skill'), degraded: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listSkills：只列出含 SKILL.md 的子目录、升序；根不存在时为空数组', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-list-'));
  try {
    for (const name of ['zeta', 'alpha', 'beta']) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, 'SKILL.md'), '---\nname: x\n---\n\nbody\n', 'utf8');
    }
    mkdirSync(join(dir, 'no-skill'), { recursive: true });
    writeFileSync(join(dir, 'loose.md'), 'x', 'utf8');
    assert.deepEqual(listSkills(dir), ['alpha', 'beta', 'zeta']);
    assert.deepEqual(listSkills(join(dir, 'does-not-exist')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shouldInjectFor：只按 preset 白名单，子代理不再在判据层排除；身份缺失 fail-closed', () => {
  assert.equal(shouldInjectFor({ origin: undefined, agentPreset: 'adg-ptc' }, 'adg-ptc'), true);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined), true);
  assert.equal(shouldInjectFor({ origin: 'subagent', agentPreset: 'adg-ptc' }, 'adg-ptc'), true);
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard'), false);
  for (const args of [[{}, undefined], [undefined, undefined], [{ agentPreset: 123 }, 123, ['adg-ptc']], [{}, '', ['adg-ptc']], [{ agentPreset: '' }, undefined, ['adg-ptc']], [{ agentPreset: null }, undefined, ['']]]) {
    assert.equal(shouldInjectFor(...args), false);
  }
  const presets = ['standard', 'my-preset'];
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard', presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'my-preset' }, undefined, presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', presets), false);
  assert.equal(shouldInjectFor({ origin: 'subagent', agentPreset: 'standard' }, 'standard', presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', []), false);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', 'adg-ptc'), false);
});

test('preset 白名单卫生化与读取：id 语法 / 去重保序截断 / 缺省与坏值回落', () => {
  for (const id of ['adg-ptc', 'standard', 'A_b.c:d', 'a']) assert.equal(isPresetId(id), true, id);
  for (const bad of ['', '-bad', '.bad', 'a/b', 'has space', 'a\\b', 12, null, undefined, {}]) assert.equal(isPresetId(bad), false, JSON.stringify(bad));
  assert.equal(isPresetId('a'.repeat(MAX_PRESET_ID_LENGTH)), true);
  assert.equal(isPresetId('a'.repeat(MAX_PRESET_ID_LENGTH + 1)), false);
  assert.equal(sanitizePresets(undefined), undefined);
  assert.equal(sanitizePresets('adg-ptc'), undefined);
  assert.deepEqual(sanitizePresets(['-bad', '', 'a/b']), []);
  assert.deepEqual(sanitizePresets(['standard', 'bad/x', 'standard', 'adg-ptc']), ['standard', 'adg-ptc']);
  const many = Array.from({ length: MAX_PRESETS + 5 }, (_, index) => 'p' + index);
  const clipped = sanitizePresets(many);
  assert.equal(clipped.length, MAX_PRESETS);
  assert.equal(clipped[0], 'p0');
  assert.equal(clipped[MAX_PRESETS - 1], 'p' + (MAX_PRESETS - 1));
  withSettingsDir(undefined, () => assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS]));
  withSettingsDir({}, () => assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS]));
  withSettingsDir({ [PRESETS_KEY]: 'adg-ptc' }, () => assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS]));
  withSettingsDir({ [PRESETS_KEY]: ['-bad', 'a/b'] }, () => assert.deepEqual(readPresetWhitelist(), []));
  withSettingsDir({ [PRESETS_KEY]: [] }, () => assert.deepEqual(readPresetWhitelist(), []));
  withSettingsDir({ [PRESETS_KEY]: ['standard', 'adg-ptc', 'standard'] }, () => assert.deepEqual(readPresetWhitelist(), ['standard', 'adg-ptc']));
});

test('isSubagentHeader：只有 origin === subagent 才是子代理', () => {
  assert.equal(isSubagentHeader({ origin: 'subagent' }), true);
  assert.equal(isSubagentHeader({ origin: 'subagent', agentPreset: 'adg-ptc' }), true);
  for (const header of [{ origin: 'user' }, { origin: undefined }, { agentPreset: 'adg-ptc' }, undefined]) {
    assert.equal(isSubagentHeader(header), false);
  }
});

test('契约常量：两组出厂默认、名称、上限与冻结性', () => {
  assert.equal(SECTION_NAME, 'adg:skill-inject');
  assert.equal(SECTION_ORDER, 100);
  assert.deepEqual(DEFAULT_SHARED_SKILLS, []);
  assert.deepEqual(DEFAULT_MAIN_ONLY_SKILLS, ['agsi-elegance', 'agent-sediment']);
  assert.ok(Object.isFrozen(DEFAULT_SHARED_SKILLS));
  assert.ok(Object.isFrozen(DEFAULT_MAIN_ONLY_SKILLS));
  assert.equal(DEFAULT_SKILL, 'agsi-elegance', '省略技能名的低层兜底取仅调度者组首项，不改变注入选择');
  assert.deepEqual(DEFAULT_PRESETS, ['adg-ptc']);
  assert.ok(Object.isFrozen(DEFAULT_PRESETS));
  assert.equal(MAX_PRESET_ID_LENGTH, 100);
  assert.equal(MAX_PRESETS, 50);
  assert.equal(MAX_SKILL_LENGTH, 100);
  assert.equal(MAX_SKILLS, 50);
});

test('技能 → 技能文件：路径按 DSH_HOME 拼装，不写死本机绝对路径', () => {
  const saved = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = join('X:', 'dsh-home');
    assert.equal(skillPathFor('agent-sediment'), join('X:', 'dsh-home', 'skills', 'agent-sediment', 'SKILL.md'));
    assert.equal(skillPathFor('thinking-framework'), join('X:', 'dsh-home', 'skills', 'thinking-framework', 'SKILL.md'));
    assert.equal(skillPathFor(), skillPathFor('agsi-elegance'));
  } finally {
    if (saved === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved;
  }
  assert.ok(DEFAULT_SKILL_PATH.endsWith(join('skills', 'agsi-elegance', 'SKILL.md')));
});

test('sanitizeSkills：逐项丢弃坏项、保序去重、长度 100 与每组 50 条上限', () => {
  assert.deepEqual(sanitizeSkills(undefined), []);
  assert.deepEqual(sanitizeSkills('agsi-elegance'), []);
  assert.deepEqual(sanitizeSkills([null, 42, '', ' elegant', 'a/b', '../etc', 'Bad', 'a b', 'x_y']), []);
  assert.deepEqual(
    sanitizeSkills(['adg-doc-criterion', 'Bad', 'adg-doc-criterion', 'thinking-framework', 'x'.repeat(MAX_SKILL_LENGTH + 1), 'agent-sediment']),
    ['adg-doc-criterion', 'thinking-framework', 'agent-sediment'],
  );
  assert.equal(sanitizeSkills(['a'.repeat(MAX_SKILL_LENGTH)])[0].length, MAX_SKILL_LENGTH);
  assert.deepEqual(sanitizeSkills(['a'.repeat(MAX_SKILL_LENGTH + 1)]), []);
  const many = Array.from({ length: MAX_SKILLS + 5 }, (_, index) => 'skill-' + index);
  const clipped = sanitizeSkills(many);
  assert.equal(clipped.length, MAX_SKILLS);
  assert.equal(clipped[0], 'skill-0');
  assert.equal(clipped[MAX_SKILLS - 1], 'skill-' + (MAX_SKILLS - 1));
});

test('resolveSectionText：技能按列表顺序，自定义正文永远最后；空输入返回空串', () => {
  withSkillFiles(resolvePath => {
    const got = resolveSectionText({ skills: ['thinking-framework', 'adg-doc-criterion'], customText: 'TAIL', resolvePath });
    assert.equal(got.degraded, false);
    assert.ok(got.text.indexOf('LEGACY-THINKING') < got.text.indexOf('SHARED-DOCS'));
    assert.ok(got.text.trimEnd().endsWith('TAIL'));
    const onlyText = resolveSectionText({ skills: [], customText: 'ONLY', resolvePath: () => { throw new Error('不该读文件'); } });
    assert.deepEqual(onlyText, { text: 'ONLY', degraded: false });
    const none = resolveSectionText({ skills: [], customText: '   ', resolvePath: () => { throw new Error('不该读文件'); } });
    assert.deepEqual(none, { text: '', degraded: false });
  });
});

test('resolveSectionText：缺失技能走降级，自定义正文仍在最后；低层输入同样丢弃非法与重复项', () => {
  const missing = skill => join(tmpdir(), 'adg-skill-inject-missing-x', skill, 'SKILL.md');
  const got = resolveSectionText({ skills: ['agent-sediment'], customText: 'TAIL', resolvePath: missing });
  assert.equal(got.degraded, true);
  assert.ok(got.text.includes(fallbackText('agent-sediment')));
  assert.ok(got.text.trimEnd().endsWith('TAIL'));
  withSkillFiles(resolvePath => {
    const seen = [];
    const spy = skill => { seen.push(skill); return resolvePath(skill); };
    const bad = resolveSectionText({ skills: ['adg-doc-criterion', 'Bad/Name', 'adg-doc-criterion', '../etc', 42, 'thinking-framework'], resolvePath: spy });
    assert.equal(bad.degraded, false);
    assert.deepEqual(seen, ['adg-doc-criterion', 'thinking-framework']);
  });
});

test('resolveConfiguredSection：总开关关闭 → 整段为空，什么都不读', () => {
  for (const options of [{}, { subagent: true }]) {
    const got = resolveConfiguredSection(
      { skillInjectEnabled: false, skillInjectSkillsShared: ['agsi-elegance'], skillInjectSkillsMainOnly: ['agent-sediment'], skillInjectText: 'TAIL', skillInjectTextSubagent: true },
      { ...options, resolvePath: () => { throw new Error('不该读文件'); } },
    );
    assert.deepEqual(got, { text: '', degraded: false }, JSON.stringify(options));
  }
  assert.deepEqual(resolveConfiguredSection(undefined), { text: '', degraded: false });
});

test('resolveConfiguredSection：调度者顺序 = 统一组列表顺序 → 仅调度者组列表顺序 → 非空自定义正文', () => {
  withSkillFiles(resolvePath => {
    const got = resolveConfiguredSection(
      {
        skillInjectEnabled: true,
        skillInjectSkillsShared: ['agsi-elegance', 'adg-doc-criterion'],
        skillInjectSkillsMainOnly: ['agent-sediment', 'my-skill'],
        skillInjectText: '  TAIL  ',
        skillInjectTextSubagent: true,
      },
      { resolvePath },
    );
    assert.equal(got.degraded, false);
    const positions = ['UNIFIED-AGSI', 'SHARED-DOCS', 'MAIN-ONLY-SEDIMENT', 'MAIN-CUSTOM', 'TAIL'].map(marker => got.text.indexOf(marker));
    assert.ok(positions.every(index => index >= 0), JSON.stringify(positions));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, '顺序必须严格递增');
    assert.equal(got.text.match(/TAIL/g).length, 1, '自定义正文原样追加且只一次');
  });
});

test('resolveConfiguredSection：子代理只取统一组；自定义正文只在 skillInjectTextSubagent === true 时接在最后', () => {
  withSkillFiles(resolvePath => {
    const base = {
      skillInjectEnabled: true,
      skillInjectSkillsShared: ['adg-doc-criterion', 'agsi-elegance'],
      skillInjectSkillsMainOnly: ['agent-sediment', 'my-skill'],
      skillInjectText: 'TAIL',
    };
    const silent = resolveConfiguredSection({ ...base, skillInjectTextSubagent: false }, { subagent: true, resolvePath });
    assert.ok(silent.text.indexOf('SHARED-DOCS') < silent.text.indexOf('UNIFIED-AGSI'));
    for (const absent of ['MAIN-ONLY-SEDIMENT', 'MAIN-CUSTOM', 'TAIL']) assert.ok(!silent.text.includes(absent), absent);
    const withText = resolveConfiguredSection({ ...base, skillInjectTextSubagent: true }, { subagent: true, resolvePath });
    assert.ok(withText.text.indexOf('UNIFIED-AGSI') < withText.text.indexOf('TAIL'));
    for (const absent of ['MAIN-ONLY-SEDIMENT', 'MAIN-CUSTOM']) assert.ok(!withText.text.includes(absent), absent);
    const mainWithFlagFalse = resolveConfiguredSection({ ...base, skillInjectTextSubagent: false }, { resolvePath });
    assert.ok(mainWithFlagFalse.text.includes('MAIN-ONLY-SEDIMENT'));
    assert.ok(mainWithFlagFalse.text.includes('MAIN-CUSTOM'));
    assert.ok(mainWithFlagFalse.text.trimEnd().endsWith('TAIL'), '调度者从不看技能/正文的子代理开关');
    const onlyMain = resolveConfiguredSection(
      { skillInjectEnabled: true, skillInjectSkillsShared: [], skillInjectSkillsMainOnly: ['agent-sediment'], skillInjectText: '', skillInjectTextSubagent: true },
      { resolvePath },
    );
    assert.ok(onlyMain.text.startsWith('# Agent 沉淀准则'));
    const subEmpty = resolveConfiguredSection(
      { skillInjectEnabled: true, skillInjectSkillsShared: [], skillInjectSkillsMainOnly: ['agent-sediment'], skillInjectText: '', skillInjectTextSubagent: true },
      { subagent: true, resolvePath },
    );
    assert.deepEqual(subEmpty, { text: '', degraded: false }, '仅调度者组绝不外泄给子代理');
  });
});

test('resolveConfiguredSection：跨组同名以统一组为准，重复项忽略且调度者只收一次', () => {
  withSkillFiles(resolvePath => {
    const read = [];
    const spy = skill => { read.push(skill); return resolvePath(skill); };
    const settings = {
      skillInjectEnabled: true,
      skillInjectSkillsShared: ['adg-doc-criterion', 'agsi-elegance'],
      skillInjectSkillsMainOnly: ['agsi-elegance', 'agent-sediment', 'adg-doc-criterion', 'agent-sediment', 'my-skill'],
      skillInjectText: 'TAIL',
    };
    const main = resolveConfiguredSection(settings, { resolvePath: spy });
    assert.deepEqual(read, ['adg-doc-criterion', 'agsi-elegance', 'agent-sediment', 'my-skill']);
    assert.equal(main.degraded, false);
    for (const marker of ['UNIFIED-AGSI', 'SHARED-DOCS', 'MAIN-ONLY-SEDIMENT', 'MAIN-CUSTOM', 'TAIL']) {
      assert.equal(main.text.split(marker).length - 1, 1, marker + ' 必须恰好出现一次');
    }
    assert.ok(main.text.indexOf('SHARED-DOCS') < main.text.indexOf('UNIFIED-AGSI'), '统一组内部保持自己的列表顺序');
    assert.ok(main.text.indexOf('UNIFIED-AGSI') < main.text.indexOf('MAIN-ONLY-SEDIMENT'));
    assert.ok(main.text.indexOf('MAIN-ONLY-SEDIMENT') < main.text.indexOf('MAIN-CUSTOM'));
    assert.ok(main.text.indexOf('MAIN-CUSTOM') < main.text.indexOf('TAIL'));
    read.length = 0;
    const sub = resolveConfiguredSection(settings, { subagent: true, resolvePath: spy });
    assert.deepEqual(read, ['adg-doc-criterion', 'agsi-elegance'], '子代理只读统一组，重复项不算新增');
    assert.ok(!sub.text.includes('MAIN-ONLY-SEDIMENT') && !sub.text.includes('MAIN-CUSTOM') && !sub.text.includes('TAIL'));
  });
});

test('resolveConfiguredSection：运行时仍按组丢弃非法项、去重；每组 50 条各把住，合并后的调度者可收 100 条', () => {
  withSkillFiles(resolvePath => {
    const dirty = resolveConfiguredSection(
      {
        skillInjectEnabled: true,
        skillInjectSkillsShared: ['Bad', 'agsi-elegance', 'agsi-elegance', 42, 'a'.repeat(MAX_SKILL_LENGTH + 1), 'adg-doc-criterion'],
        skillInjectSkillsMainOnly: ['agent-sediment', 'a/b', 'agent-sediment', '', 'my-skill'],
        skillInjectText: 'TAIL',
      },
      { resolvePath },
    );
    assert.ok(dirty.text.indexOf('UNIFIED-AGSI') < dirty.text.indexOf('SHARED-DOCS'));
    assert.ok(dirty.text.indexOf('SHARED-DOCS') < dirty.text.indexOf('MAIN-ONLY-SEDIMENT'));
    assert.ok(dirty.text.indexOf('MAIN-ONLY-SEDIMENT') < dirty.text.indexOf('MAIN-CUSTOM'));
    for (const marker of ['UNIFIED-AGSI', 'SHARED-DOCS', 'MAIN-ONLY-SEDIMENT', 'MAIN-CUSTOM']) {
      assert.equal(dirty.text.split(marker).length - 1, 1, marker);
    }
    const shared = Array.from({ length: MAX_SKILLS + 3 }, (_, index) => 'shared-' + index);
    const mainOnly = Array.from({ length: MAX_SKILLS + 3 }, (_, index) => 'main-' + index);
    const read = [];
    const missing = skill => { read.push(skill); return join(tmpdir(), 'adg-skill-inject-none', skill, 'SKILL.md'); };
    const got = resolveConfiguredSection(
      { skillInjectEnabled: true, skillInjectSkillsShared: shared, skillInjectSkillsMainOnly: mainOnly, skillInjectText: '' },
      { resolvePath: missing },
    );
    assert.equal(got.degraded, true);
    assert.equal(read.length, MAX_SKILLS * 2);
    assert.deepEqual(read.slice(0, MAX_SKILLS), shared.slice(0, MAX_SKILLS));
    assert.deepEqual(read.slice(MAX_SKILLS), mainOnly.slice(0, MAX_SKILLS));
    read.length = 0;
    resolveConfiguredSection(
      { skillInjectEnabled: true, skillInjectSkillsShared: shared, skillInjectSkillsMainOnly: mainOnly, skillInjectText: '' },
      { subagent: true, resolvePath: missing },
    );
    assert.deepEqual(read, shared.slice(0, MAX_SKILLS));
  });
});

// ── 端到端：真实设置文件 + 仓库自己那两份出厂技能 ─────────────────────────────

test('实时注入：缺省文件用新出厂两组；调度者只收仅调度者组两项，子代理不收技能', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
  const bodyOf = name => stripFrontmatter(readFileSync(join(repoRoot, 'skills', name, 'SKILL.md'), 'utf8')).trim();
  const sharedBody = bodyOf('agsi-elegance');
  const mainOnlyBody = bodyOf('agent-sediment');
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = repoRoot;
  try {
    withSettingsDir(undefined, () => {
      assert.equal(sectionTextNow(), sharedBody + '\n\n' + mainOnlyBody);
      assert.equal(sectionTextNow({ subagent: true }), '');
      assert.deepEqual(DEFAULT_SHARED_SKILLS, [], '调度者收到 agsi 与沉淀准则来自仅调度者组，不是统一组');
    });
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});

test('实时注入：改新键下一次调用即换；自定义正文永远最后；总开关关闭两者都空', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
  const bodyOf = name => stripFrontmatter(readFileSync(join(repoRoot, 'skills', name, 'SKILL.md'), 'utf8')).trim();
  const shared = bodyOf('unslop');
  const thinking = bodyOf('thinking-framework');
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = repoRoot;
  try {
    withSettingsDir({ skillInjectEnabled: true }, dir => {
      const file = join(dir, STORE_NAME);
      const write = value => writeFileSync(file, JSON.stringify(value));
      assert.equal(sectionTextNow(), [bodyOf('agsi-elegance'), bodyOf('agent-sediment')].join('\n\n'), '缺新键 → 新默认仅调度者组按出厂顺序注入');
      assert.equal(sectionTextNow({ subagent: true }), '', '缺新键 → 统一组默认空，子代理不收技能');
      write({ skillInjectEnabled: true, skillInjectSkillsShared: ['unslop'], skillInjectSkillsMainOnly: ['thinking-framework'], skillInjectText: 'TAIL' });
      assert.equal(sectionTextNow(), [shared, thinking, 'TAIL'].join('\n\n'));
      assert.equal(sectionTextNow({ subagent: true }), shared, '默认不把自定义正文给子代理');
      write({ skillInjectEnabled: true, skillInjectSkillsShared: ['unslop'], skillInjectSkillsMainOnly: ['thinking-framework'], skillInjectText: 'TAIL', skillInjectTextSubagent: true });
      assert.equal(sectionTextNow({ subagent: true }), [shared, 'TAIL'].join('\n\n'));
      assert.equal(sectionTextNow(), [shared, thinking, 'TAIL'].join('\n\n'), '正文子代理开关不改变调度者');
      write({ skillInjectEnabled: false, skillInjectSkillsShared: ['unslop'], skillInjectSkillsMainOnly: ['thinking-framework'], skillInjectText: 'TAIL', skillInjectTextSubagent: true });
      assert.equal(sectionTextNow(), '');
      assert.equal(sectionTextNow({ subagent: true }), '');
      write({ skillInjectEnabled: true, skillInjectSkillsShared: 'bad', skillInjectSkillsMainOnly: 'bad' });
      assert.equal(sectionTextNow(), bodyOf('agsi-elegance') + '\n\n' + bodyOf('agent-sediment'), '非数组新键回落新默认');
    });
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});

// ── 接线：agent/created 与 agent-preset/selected 两处都按白名单对齐 ──────────────

test('接线：新建时不在白名单不注册；切进白名单补挂；重复事件幂等；切出拆掉；作用域拆除摘监听', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = repoRoot;
  try {
    withSettingsDir({ skillInjectEnabled: true }, () => {
      const handlers = new Map();
      let disposed = 0;
      let cleanups = [];
      const agentsById = new Map();
      const ctx = {
        effect(setup) { const cleanup = setup(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup; },
        on(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
        get(name) {
          if (name === 'agentPresets') return { composedPreset: (agentCtx) => agentCtx.composed };
          if (name === 'agents') return { get: (id) => agentsById.get(id) };
          return undefined;
        },
      };
      apply(ctx);
      assert.deepEqual([...handlers.keys()].sort(), ['agent-preset/selected', 'agent/created']);

      const sections = [];
      const agentCtx = {
        composed: 'ptc',
        systemPrompt: { section(section) { sections.push(section); return () => { disposed += 1; }; } },
      };
      const agent = { id: 's1', ctx: agentCtx, session: { header: { agentPreset: 'ptc' } } };
      agentsById.set('s1', agent);

      // 默认 preset 下新建：不在白名单，不注册。
      handlers.get('agent/created')({ agent });
      assert.equal(sections.length, 0);

      // 空白会话切进 adg-ptc：select 只发 agent-preset/selected，不重发 agent/created。
      agentCtx.composed = 'adg-ptc';
      handlers.get('agent-preset/selected')('s1', 'adg-ptc');
      assert.equal(sections.length, 1, '切进白名单 preset 必须补挂 section');
      assert.equal(sections[0].name, SECTION_NAME);
      assert.equal(sections[0].order, SECTION_ORDER);
      assert.equal(sections[0].text(), sectionTextNow());

      // 重复事件幂等：不再注册第二份。
      handlers.get('agent-preset/selected')('s1', 'adg-ptc');
      handlers.get('agent/created')({ agent });
      assert.equal(sections.length, 1);

      // 切出白名单：拆掉已注册的 section。
      agentCtx.composed = 'ptc';
      handlers.get('agent-preset/selected')('s1', 'ptc');
      assert.equal(disposed, 1);
      assert.equal(sections.length, 1);

      // 子代理头走同一段注册，text 闭包按 subagent 现判。
      const subCtx = { composed: 'adg-ptc', systemPrompt: { section(section) { sections.push(section); return () => {}; } } };
      const sub = { id: 's2', ctx: subCtx, session: { header: { agentPreset: 'adg-ptc', origin: 'subagent' } } };
      handlers.get('agent/created')({ agent: sub });
      assert.equal(sections.length, 2);
      assert.equal(sections[1].text(), sectionTextNow({ subagent: true }));

      // 插件作用域拆除：两个监听器都摘掉。
      for (const cleanup of cleanups.splice(0).reverse()) cleanup();
      assert.equal(handlers.size, 0);
    });
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});

test('实时注入：旧两键硬切——旧自定义列表与旧布尔不回灌，自定义正文两键仍生效', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
  const bodyOf = name => stripFrontmatter(readFileSync(join(repoRoot, 'skills', name, 'SKILL.md'), 'utf8')).trim();
  const sharedBody = bodyOf('agsi-elegance');
  const mainOnlyBody = bodyOf('agent-sediment');
  const thinking = bodyOf('thinking-framework');
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = repoRoot;
  try {
    withSettingsDir(
      { skillInjectEnabled: true, skillInjectSkills: ['thinking-framework'], skillInjectSkillsSubagent: true, skillInjectText: 'OLD-TAIL', skillInjectTextSubagent: false },
      dir => {
        const file = join(dir, STORE_NAME);
        assert.equal(sectionTextNow(), [sharedBody, mainOnlyBody, 'OLD-TAIL'].join('\n\n'));
        const sub = sectionTextNow({ subagent: true });
        assert.equal(sub, '', '旧布尔 true 不得把统一组变非空或给子代理任何技能');
        assert.ok(!sub.includes(thinking) && !sub.includes('OLD-TAIL'));
        writeFileSync(file, JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['thinking-framework'], skillInjectSkillsSubagent: true, skillInjectText: 'OLD-TAIL', skillInjectTextSubagent: true }));
        assert.equal(sectionTextNow({ subagent: true }), 'OLD-TAIL', '旧技能布尔忽略：子代理没有默认技能，但正文子代理既有 true 仍生效');
        assert.equal(sectionTextNow(), [sharedBody, mainOnlyBody, 'OLD-TAIL'].join('\n\n'), '调度者仍收出厂两项再接旧自定义正文');
        assert.ok(!sectionTextNow({ subagent: true }).includes(thinking), '旧列表里的 thinking-framework 绝不回流');
      },
    );
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});
