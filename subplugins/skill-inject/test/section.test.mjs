// adg-skill-inject 的单元测试：只测 lib/section.mjs 的纯函数（零依赖、不碰 cordis）。
// index.mjs 的接线部分（ctx.on / agentCtx.systemPrompt.section 的调用形状）属于运行期行为，
// 由真实挂载验证（根 README 的「真实挂载验证」）。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_PRESETS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  resolveSectionText,
  sanitizePresets,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
  stripFrontmatter,
} from '../lib/section.mjs';
import { sectionTextNow } from '../index.mjs';
import { PRESETS_KEY, STORE_NAME, readPresetWhitelist } from '../lib/user-settings.mjs';

/**
 * 跑一段代码，期间把 DSH_PROFILE_DIR 指向临时目录（设置文件的落点），跑完恢复并删目录。
 * 内容层闸门读的是设置文件，所以这一段用真实文件契约验，不 mock。
 */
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

test('stripFrontmatter：剥掉头部 frontmatter，保留正文', () => {
  const raw = '---\nname: "thinking-framework"\ndescription: "x"\n---\n\n# 正文标题\n\n正文第一段。\n';
  assert.equal(stripFrontmatter(raw), '# 正文标题\n\n正文第一段。\n');
});

test('stripFrontmatter：没有 frontmatter 的文件原样返回', () => {
  const raw = '# 直接正文\n';
  assert.equal(stripFrontmatter(raw), '# 直接正文\n');
});

test('stripFrontmatter：正文里出现 --- 不影响（只剥第一块）', () => {
  const raw = '---\na: 1\n---\n\n正文\n\n---\n\n再出现分隔线\n';
  const out = stripFrontmatter(raw);
  assert.ok(out.startsWith('正文'));
  assert.ok(out.includes('再出现分隔线'));
});

test('stripFrontmatter：CRLF 归一化', () => {
  const raw = '---\r\na: 1\r\n---\r\n\r\n正文\r\n';
  assert.equal(stripFrontmatter(raw), '正文\r\n'.replace(/\r\n/g, '\n'));
});

const THINKING_BODY = '---\nname: thinking-framework\n---\n\n# 思维规范框架\n\n先全面思考。\n';
const OTHER_BODY = '---\nname: adg-doc-criterion\n---\n\n# 文档判据\n\n00 工作循环\n';
const CUSTOM_BODY = '---\nname: my-skill\n---\n\n# 自定义技能\n\n不多也不少。\n';

/** 建一个临时的 skills 根，写三份技能文件，回调拿到「技能名 -> SKILL.md 路径」的解析器。 */
function withSkillFiles(run) {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-'));
  try {
    for (const [name, body] of [
      ['thinking-framework', THINKING_BODY],
      ['adg-doc-criterion', OTHER_BODY],
      ['my-skill', CUSTOM_BODY],
    ]) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, 'SKILL.md'), body, 'utf8');
    }
    return run(skill => join(dir, skill, 'SKILL.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('sectionTextFor：真文件 → 原样返回正文、不降级（不加标题/导语）', () => {
  withSkillFiles(resolvePath => {
    const t = sectionTextFor(resolvePath('thinking-framework'), 'thinking-framework');
    assert.equal(t.degraded, false);
    assert.ok(t.text.startsWith('# 思维规范框架'), '注入正文就是文件正文本身');
    assert.ok(t.text.includes('先全面思考。'));
    assert.ok(!t.text.includes('name: thinking-framework'), 'frontmatter 不该出现在注入正文里');

    const e = sectionTextFor(resolvePath('adg-doc-criterion'), 'adg-doc-criterion');
    assert.equal(e.degraded, false);
    assert.ok(e.text.startsWith('# 文档判据'));
    assert.ok(e.text.includes('00 工作循环'));

    const g = sectionTextFor(resolvePath('my-skill'), 'my-skill');
    assert.equal(g.degraded, false);
    assert.ok(g.text.startsWith('# 自定义技能'));
    assert.ok(g.text.includes('不多也不少。'));
  });
});

test('sectionTextFor：技能名不影响正文（正文原样，与选了哪个技能无关）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-'));
  try {
    const file = join(dir, 'SKILL.md');
    writeFileSync(file, OTHER_BODY, 'utf8');
    for (const omitted of [undefined, 'nope', 'Thinking', 'a/b']) {
      const { text, degraded } = sectionTextFor(file, omitted);
      assert.equal(degraded, false);
      assert.equal(text, '# 文档判据\n\n00 工作循环', String(omitted));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sectionTextFor：文件缺失 → 降级指令（提示实际要找的那份技能文件）', () => {
  const missing = join(tmpdir(), 'adg-skill-inject-missing', 'SKILL.md');
  assert.equal(sectionTextFor(missing).text, fallbackText(DEFAULT_SKILL), '缺省 = 出厂技能');
  assert.equal(sectionTextFor(missing, 'thinking-framework').text, fallbackText('thinking-framework'));
  assert.equal(sectionTextFor(missing, 'adg-doc-criterion').text, fallbackText('adg-doc-criterion'));
  assert.equal(sectionTextFor(missing).degraded, true);
});

test('sectionTextFor：空文件 → 降级指令', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-'));
  try {
    const file = join(dir, 'SKILL.md');
    writeFileSync(file, '---\nname: x\n---\n\n   \n', 'utf8');
    for (const skill of ['my-skill', 'thinking-framework', 'adg-doc-criterion']) {
      const { text, degraded } = sectionTextFor(file, skill);
      assert.equal(degraded, true);
      assert.equal(text, fallbackText(skill));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fallbackText：降级文案提示的是这次实际要找的那份技能，不写死一份', () => {
  const thinking = fallbackText('thinking-framework');
  assert.ok(thinking.startsWith('## thinking-framework（正文缺失，降级指令）'));
  assert.ok(thinking.includes('skills/thinking-framework/SKILL.md'));
  assert.ok(!thinking.includes('skills/adg-doc-criterion/SKILL.md'), 'thinking 的降级文案不该点名别份');

  const other = fallbackText('adg-doc-criterion');
  assert.ok(other.startsWith('## adg-doc-criterion（正文缺失，降级指令）'));
  assert.ok(other.includes('skills/adg-doc-criterion/SKILL.md'));

  assert.equal(fallbackText(), thinking, '不给参数 = 出厂技能');
});

test('listSkills：只列出含 SKILL.md 的子目录、升序；根不存在时为空数组', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adg-skill-inject-list-'));
  try {
    for (const name of ['zeta', 'alpha', 'beta']) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, 'SKILL.md'), '---\nname: x\n---\n\nbody\n', 'utf8');
    }
    mkdirSync(join(dir, 'no-skill'), { recursive: true }); // 无 SKILL.md，不该出现
    writeFileSync(join(dir, 'loose.md'), 'x', 'utf8'); // 文件，不该出现
    assert.deepEqual(listSkills(dir), ['alpha', 'beta', 'zeta']);
    assert.deepEqual(listSkills(join(dir, 'does-not-exist')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shouldInjectFor：缺省白名单＝只勾 adg-ptc（运行期判定 / 会话头后备 / 子代理都不排除）', () => {
  assert.equal(shouldInjectFor({ origin: undefined, agentPreset: 'adg-ptc' }, 'adg-ptc'), true);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, undefined), true);
  assert.equal(
    shouldInjectFor({ origin: 'subagent', agentPreset: 'adg-ptc' }, 'adg-ptc'),
    true,
    '子代理在判据层不再排除，由内容层开关决定',
  );
});

test('shouldInjectFor：其他 preset（standard 等）→ 不注入（缺省白名单里没有）', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard'), false);
});

test('shouldInjectFor：两者都拿不到 / 身份非字符串或空串 → 不注入（宁漏勿错）', () => {
  assert.equal(shouldInjectFor({}, undefined), false);
  assert.equal(shouldInjectFor(undefined, undefined), false);
  assert.equal(shouldInjectFor({ agentPreset: 123 }, 123, ['adg-ptc']), false);
  assert.equal(shouldInjectFor({}, '', ['adg-ptc']), false);
  assert.equal(shouldInjectFor({ agentPreset: '' }, undefined, ['adg-ptc']), false);
  assert.equal(shouldInjectFor({ agentPreset: null }, undefined, ['']), false);
});

test('shouldInjectFor：白名单可配 —— 新 preset 勾上就注入，adg-ptc 取消勾选就不注入', () => {
  const presets = ['standard', 'my-preset'];
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard', presets), true);
  assert.equal(shouldInjectFor({ agentPreset: 'my-preset' }, undefined, presets), true, '会话头后备同口径');
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', presets), false);
  assert.equal(shouldInjectFor({ origin: 'subagent', agentPreset: 'standard' }, 'standard', presets), true);
});

test('shouldInjectFor：空白名单 / 非数组 → 不注入（读侧会回落出厂，判据层自己不猜）', () => {
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', []), false);
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard', []), false);
  assert.equal(shouldInjectFor({ agentPreset: 'adg-ptc' }, 'adg-ptc', 'adg-ptc'), false);
  assert.equal(shouldInjectFor({ agentPreset: 'standard' }, 'standard', undefined), false, '默认参数只对 adg-ptc 放行');
});

test('isPresetId：宽松到第三方 id，拒掉路径 / 空白 / 空串 / 超长', () => {
  for (const id of ['adg-ptc', 'standard', 'A_b.c:d', 'a']) {
    assert.equal(isPresetId(id), true, id);
  }
  for (const bad of ['', '-bad', '.bad', 'a/b', 'has space', 'a\\b', 12, null, undefined, {}]) {
    assert.equal(isPresetId(bad), false, JSON.stringify(bad));
  }
  assert.equal(isPresetId('a'.repeat(MAX_PRESET_ID_LENGTH)), true);
  assert.equal(isPresetId('a'.repeat(MAX_PRESET_ID_LENGTH + 1)), false);
});

test('sanitizePresets：非数组→undefined；全坏→空数组；去重保序截断', () => {
  assert.equal(sanitizePresets(undefined), undefined);
  assert.equal(sanitizePresets('adg-ptc'), undefined);
  assert.deepEqual(sanitizePresets(['-bad', '', 'a/b']), []);
  assert.deepEqual(sanitizePresets(['standard', 'bad/x', 'standard', 'adg-ptc']), ['standard', 'adg-ptc']);
  const many = Array.from({ length: MAX_PRESETS + 5 }, (_, index) => `p${index}`);
  const clipped = sanitizePresets(many);
  assert.equal(clipped.length, MAX_PRESETS);
  assert.equal(clipped[0], 'p0');
  assert.equal(clipped[MAX_PRESETS - 1], `p${MAX_PRESETS - 1}`);
});

test('readPresetWhitelist：缺键 / 读不出 / 非数组→出厂；全坏→空数组；合法→如实（含空数组）', () => {
  withSettingsDir(undefined, () => {
    assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS], '文件不存在→出厂');
  });
  withSettingsDir({}, () => {
    assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS], '键缺失→出厂');
  });
  withSettingsDir({ [PRESETS_KEY]: 'adg-ptc' }, () => {
    assert.deepEqual(readPresetWhitelist(), [...DEFAULT_PRESETS], '非数组→出厂');
  });
  withSettingsDir({ [PRESETS_KEY]: ['-bad', 'a/b'] }, () => {
    assert.deepEqual(readPresetWhitelist(), [], '全坏→空数组');
  });
  withSettingsDir({ [PRESETS_KEY]: [] }, () => {
    assert.deepEqual(readPresetWhitelist(), [], '空数组＝用户明确哪个 preset 都不注入');
  });
  withSettingsDir({ [PRESETS_KEY]: ['standard', 'adg-ptc', 'standard'] }, () => {
    assert.deepEqual(readPresetWhitelist(), ['standard', 'adg-ptc'], '去重保序');
  });
});

test('isSubagentHeader：origin 是 subagent 才是子代理（别的 origin / 缺 origin 都不是）', () => {
  assert.equal(isSubagentHeader({ origin: 'subagent' }), true);
  assert.equal(isSubagentHeader({ origin: 'subagent', agentPreset: 'adg-ptc' }), true);
  assert.equal(isSubagentHeader({ origin: 'user' }), false);
  assert.equal(isSubagentHeader({ origin: undefined }), false);
  assert.equal(isSubagentHeader({ agentPreset: 'adg-ptc' }), false);
  assert.equal(isSubagentHeader(undefined), false);
});

// ── 内容层闸门（两个独立设置键：skillInjectSkillsSubagent / skillInjectTextSubagent）─────

test('内容层闸门：正文开关关时子代理拿不到自定义正文，调度者照旧拿到', () => {
  withSettingsDir({ skillInjectEnabled: true, skillInjectSkills: [], skillInjectText: '框架正文' }, () => {
    assert.equal(sectionTextNow({ subagent: true }), '', '正文闸门默认关 ⇒ 子代理没有正文');
    assert.notEqual(sectionTextNow(), '', '调度者照旧拿到正文');
    assert.ok(sectionTextNow().includes('框架正文'));
  });
});

test('内容层闸门：正文开关开时子代理拿到同一段自定义正文', () => {
  withSettingsDir(
    { skillInjectEnabled: true, skillInjectSkills: [], skillInjectText: '框架正文', skillInjectTextSubagent: true },
    () => {
      assert.equal(sectionTextNow({ subagent: true }), sectionTextNow(), '子代理与调度者拿同一段正文');
      assert.ok(sectionTextNow({ subagent: true }).includes('框架正文'));
    },
  );
});

test('内容层闸门：技能与正文两个子代理开关互不影响（只开正文一侧）', () => {
  withSettingsDir(
    { skillInjectEnabled: true, skillInjectSkills: [], skillInjectText: '框架正文', skillInjectTextSubagent: true, skillInjectSkillsSubagent: false },
    () => {
      // 技能列表为空，正文开关开 ⇒ 子代理拿到正文
      assert.equal(sectionTextNow({ subagent: true }), '框架正文');
    },
  );
});

test('内容层闸门：正文设置缺省时按「关」处理（子代理拿不到）', () => {
  withSettingsDir({ skillInjectEnabled: true, skillInjectSkills: [], skillInjectText: '框架正文' }, () => {
    assert.equal(sectionTextNow({ subagent: true }), '');
  });
});

test('内容层闸门：总开关关着时谁都没有正文', () => {
  withSettingsDir(
    {
      skillInjectEnabled: false,
      skillInjectSkills: ['thinking-framework'],
      skillInjectSkillsSubagent: true,
      skillInjectText: '框架正文',
      skillInjectTextSubagent: true,
    },
    () => {
      assert.equal(sectionTextNow({ subagent: true }), '');
      assert.equal(sectionTextNow(), '');
    },
  );
});

test('契约常量：名字与取值符合仓库口径', () => {
  assert.equal(SECTION_NAME, 'adg:thinking-framework', 'section 唯一名与选哪份技能无关，保持不变');
  assert.equal(SECTION_ORDER, 100);
  assert.deepEqual(DEFAULT_PRESETS, ['adg-ptc'], '出厂白名单 = 只勾 Adg PTC 模式');
  assert.ok(Object.isFrozen(DEFAULT_PRESETS), '出厂白名单是冻结的，消费方改不动它');
  assert.equal(MAX_PRESET_ID_LENGTH, 100);
  assert.equal(MAX_PRESETS, 50);
  assert.equal(DEFAULT_SKILL, 'thinking-framework', '出厂技能 = 思考框架');
});

test('技能 → 技能文件：路径拼装（不写死本机绝对路径）', () => {
  const saved = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = join('X:', 'dsh-home');
    assert.equal(skillPathFor('thinking-framework'), join('X:', 'dsh-home', 'skills', 'thinking-framework', 'SKILL.md'));
    assert.equal(skillPathFor('adg-doc-criterion'), join('X:', 'dsh-home', 'skills', 'adg-doc-criterion', 'SKILL.md'));
    assert.equal(skillPathFor(), skillPathFor('thinking-framework'), '缺省 = 出厂技能');
  } finally {
    if (saved === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved;
  }
  assert.ok(DEFAULT_SKILL_PATH.endsWith(join('skills', 'thinking-framework', 'SKILL.md')));
});

// ── resolveSectionText：多技能按顺序在前，自定义正文永远最后 ─────────────────────

test('resolveSectionText：技能正文在前（按列表顺序），自定义正文永远最后', () => {
  withSkillFiles(resolvePath => {
    const { text, degraded } = resolveSectionText({
      skills: ['thinking-framework', 'adg-doc-criterion'],
      customText: '自定义尾巴',
      resolvePath,
    });
    assert.equal(degraded, false);
    const iThink = text.indexOf('# 思维规范框架');
    const iOther = text.indexOf('# 文档判据');
    const iCustom = text.indexOf('自定义尾巴');
    assert.ok(iThink >= 0 && iOther >= 0 && iCustom >= 0, '三段都在');
    assert.ok(iThink < iOther, '技能按列表顺序');
    assert.ok(iOther < iCustom, '自定义正文永远排在所有技能正文之后');
  });
});

test('resolveSectionText：只填自定义正文、技能列表为空 → 只有正文、不读文件', () => {
  const { text, degraded } = resolveSectionText({
    skills: [],
    customText: '只有我这一段',
    resolvePath: () => {
      throw new Error('不该读任何技能文件');
    },
  });
  assert.equal(degraded, false);
  assert.equal(text, '只有我这一段');
});

test('resolveSectionText：只有技能、正文留空 → 只有技能正文', () => {
  withSkillFiles(resolvePath => {
    const { text } = resolveSectionText({ skills: ['thinking-framework'], customText: '', resolvePath });
    assert.ok(text.startsWith('# 思维规范框架'));
    assert.ok(!text.includes('# 文档判据'));
  });
});

test('resolveSectionText：技能文件缺失 → 该技能走降级文案，自定义正文仍在最后', () => {
  const resolvePath = skill => join(tmpdir(), 'adg-skill-inject-missing-x', skill, 'SKILL.md');
  const { text, degraded } = resolveSectionText({ skills: ['thinking-framework'], customText: '尾巴', resolvePath });
  assert.equal(degraded, true);
  assert.ok(text.includes(fallbackText('thinking-framework')));
  assert.ok(text.trimEnd().endsWith('尾巴'));
});

test('resolveSectionText：技能列表规范化（非数组→空、非法名丢弃、去重）', () => {
  const seen = [];
  const resolvePath = skill => {
    seen.push(skill);
    return join(tmpdir(), 'adg-none', skill, 'SKILL.md');
  };
  // 非数组 → 空数组，不读任何文件
  resolveSectionText({ skills: 'nope', resolvePath });
  assert.deepEqual(seen, []);
  seen.length = 0;
  resolveSectionText({ skills: ['adg-doc-criterion', 'Bad/Name', 'adg-doc-criterion', '../etc', 42, 'thinking-framework'], resolvePath });
  assert.deepEqual(seen, ['adg-doc-criterion', 'thinking-framework'], '只保留合法且不重复的技能');
});

test('resolveSectionText：既无技能正文也无自定义正文 → 空串', () => {
  const { text, degraded } = resolveSectionText({
    skills: [],
    customText: '   ',
    resolvePath: () => {
      throw new Error('不该读文件');
    },
  });
  assert.equal(text, '');
  assert.equal(degraded, false);
});

// ── 端到端：设置键换一下，注入正文真的换（用仓库自己那两份真文件）───────────────

test('技能切换：skillInjectSkills 换一下注入的正文跟着换；技能子代理闸门独立', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = repoRoot;
  try {
    assert.equal(skillPathFor('thinking-framework'), join(repoRoot, 'skills', 'thinking-framework', 'SKILL.md'));
    assert.equal(skillPathFor('adg-doc-criterion'), join(repoRoot, 'skills', 'adg-doc-criterion', 'SKILL.md'));

    withSettingsDir({ skillInjectEnabled: true, skillInjectText: '' }, (dir) => {
      const fallback = sectionTextNow();
      assert.ok(fallback.startsWith('# 思维规范框架'), '缺项 → 出厂思考框架那份文件正文');

      for (const [skills, marker] of [
        [['thinking-framework'], '# 思维规范框架'],
        [['adg-doc-criterion'], '# 角色与原则'],
        [['thinking-framework', 'adg-doc-criterion'], '# 思维规范框架'],
      ]) {
        writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: skills }));
        assert.ok(sectionTextNow().startsWith(marker), JSON.stringify(skills));
      }

      // 多技能顺序：thinking 在 adg-doc-criterion 前
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['thinking-framework', 'adg-doc-criterion'] }));
      const multi = sectionTextNow();
      assert.ok(multi.indexOf('# 思维规范框架') < multi.indexOf('# 角色与原则'), '按列表顺序拼接');

      // 技能子代理闸门：默认关 ⇒ 子代理无；开 ⇒ 子代理有
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['thinking-framework'], skillInjectText: '' }));
      assert.equal(sectionTextNow({ subagent: true }), '', '技能闸门默认关 ⇒ 子代理无技能正文');
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['thinking-framework'], skillInjectSkillsSubagent: true }));
      assert.ok(sectionTextNow({ subagent: true }).startsWith('# 思维规范框架'), '技能闸门开 ⇒ 子代理有技能正文');

      // 非数组 → 回落出厂技能文件
      for (const bad of ['Thinking', 'a/b', '../etc']) {
        writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: bad }));
        assert.ok(sectionTextNow().startsWith('# 思维规范框架'), '非数组 ' + JSON.stringify(bad) + ' 回落出厂技能');
      }
      // 数组内坏项：逐项丢弃、保留好项（保序去重）
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['Bad'] }));
      assert.equal(sectionTextNow(), '', '全坏项 ⇒ 空列表 ⇒ 不注入任何技能正文');
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['thinking-framework', 'thinking-framework'] }));
      assert.ok(sectionTextNow().startsWith('# 思维规范框架'), '重复项去重后保留一份');
      writeFileSync(join(dir, STORE_NAME), JSON.stringify({ skillInjectEnabled: true, skillInjectSkills: ['Bad', 'thinking-framework'] }));
      assert.ok(sectionTextNow().startsWith('# 思维规范框架'), '坏项丢掉、好项保留');
    });
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});
