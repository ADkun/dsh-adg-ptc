// adg-skill-inject 侧「用户设置」的自测：两组清单的宽容读取、旧键硬切、自定义正文原义保留与冻结默认。
//
// 纪律与仓库其它模块一致：零依赖、零副作用 —— 落盘只发生在 mkdtemp 出来的临时目录里，
// 靠 DSH_PROFILE_DIR 指过去，用例结束时恢复环境变量并删目录。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MAX_SKILL_LENGTH,
  MAX_SKILLS,
  MAX_TEXT_LENGTH,
  STORE_NAME,
  USER_DEFAULTS,
  factoryDefaults,
  readUserDefaults,
  settingsFile,
} from '../lib/user-settings.mjs';

/** 一份「出厂默认」的期望对象工厂（每次新建数组，避免被互相改动）。 */
function DEFAULT() {
  return {
    skillInjectEnabled: true,
    skillInjectSkillsShared: [],
    skillInjectSkillsMainOnly: ['agsi-elegance', 'agent-sediment'],
    skillInjectText: '',
    skillInjectTextSubagent: false,
  };
}

/** 跑一段代码，期间把两个环境变量换成临时目录，跑完恢复并删目录。 */
function withTempDir(run) {
  const saved = { profile: process.env.DSH_PROFILE_DIR, home: process.env.DSH_HOME };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-skill-inject-settings-'));
  process.env.DSH_PROFILE_DIR = dir;
  delete process.env.DSH_HOME;
  try {
    return run(dir);
  } finally {
    if (saved.profile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved.profile;
    if (saved.home === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved.home;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('USER_DEFAULTS / factoryDefaults：开着 + 统一组为空 + 仅调度者组依次 agsi-elegance、agent-sediment + 正文空且不给子代理', () => {
  assert.deepEqual(USER_DEFAULTS, DEFAULT());
  assert.equal(Object.isFrozen(USER_DEFAULTS), true);
  assert.equal(Object.isFrozen(USER_DEFAULTS.skillInjectSkillsShared), true, '统一组出厂数组冻结');
  assert.equal(Object.isFrozen(USER_DEFAULTS.skillInjectSkillsMainOnly), true, '仅调度者组出厂数组冻结');
  assert.equal(STORE_NAME, 'adg-settings.json');
  assert.equal(MAX_TEXT_LENGTH, 20000);
  assert.equal(MAX_SKILL_LENGTH, 100);
  assert.equal(MAX_SKILLS, 50);
  assert.deepEqual(factoryDefaults(), DEFAULT());
  const first = factoryDefaults();
  first.skillInjectSkillsShared.push('mutated');
  first.skillInjectSkillsMainOnly.push('mutated');
  assert.deepEqual(USER_DEFAULTS, DEFAULT(), '工厂副本可改但碰不到冻结默认');
  assert.deepEqual(factoryDefaults(), DEFAULT(), '每个调用方拿到全新的数组');
});

test('settingsFile(): 与宿主同口径（DSH_PROFILE_DIR 优先，其次 DSH_HOME）', () => {
  const saved = { profile: process.env.DSH_PROFILE_DIR, home: process.env.DSH_HOME };
  try {
    process.env.DSH_PROFILE_DIR = path.join('C:', 'profiles', 'work');
    assert.equal(settingsFile(), path.join('C:', 'profiles', 'work', STORE_NAME));
    delete process.env.DSH_PROFILE_DIR;
    process.env.DSH_HOME = path.join('C:', 'dsh-home');
    assert.equal(settingsFile(), path.join('C:', 'dsh-home', STORE_NAME));
  } finally {
    if (saved.profile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved.profile;
    if (saved.home === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved.home;
  }
});

test('readUserDefaults: 文件不存在 / 坏 JSON / 不是对象 -> 出厂默认，不抛错、每次新数组', () => {
  withTempDir((dir) => {
    const first = readUserDefaults();
    assert.deepEqual(first, DEFAULT());
    first.skillInjectSkillsShared.push('x');
    first.skillInjectSkillsMainOnly.push('y');
    assert.deepEqual(readUserDefaults(), DEFAULT(), '改返回值不影响下一次读取或冻结默认');
    fs.writeFileSync(path.join(dir, STORE_NAME), '{ not json');
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(path.join(dir, STORE_NAME), '[1,2,3]');
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(path.join(dir, STORE_NAME), 'null');
    assert.deepEqual(readUserDefaults(), DEFAULT());
  });
});

test('readUserDefaults: 缺项 / 坏项只影响那一项（含字符串形式布尔），自定义正文既有值原义保留', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: 'false' }));
    assert.deepEqual(readUserDefaults(), { ...DEFAULT(), skillInjectEnabled: false });
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: 'yes', skillInjectText: '正文', extraKey: 1 }));
    assert.deepEqual(readUserDefaults(), { ...DEFAULT(), skillInjectText: '正文' });
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: 42 }));
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: '  保留首尾空白  ' }));
    assert.equal(readUserDefaults().skillInjectText, '  保留首尾空白  ');
  });
});

test('readUserDefaults: 两组清单各自宽容读——合法数组如实（含空、保序去重截断），缺项 / 非数组回落该组新默认', () => {
  const cases = [
    { key: 'skillInjectSkillsShared', fallback: [], other: 'skillInjectSkillsMainOnly', valid: [['adg-doc-criterion', 'agsi-elegance'], ['my-skill', 'a1']] },
    { key: 'skillInjectSkillsMainOnly', fallback: ['agsi-elegance', 'agent-sediment'], other: 'skillInjectSkillsShared', valid: [['thinking-framework', 'agent-sediment'], ['my-skill', 'a1']] },
  ];
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    for (const { key, fallback, other, valid } of cases) {
      const write = value => fs.writeFileSync(file, JSON.stringify({ [key]: value }));
      for (const good of [...valid, []]) {
        write(good);
        const got = readUserDefaults();
        assert.deepEqual(got[key], good, key + ' 合法数组如实');
        assert.deepEqual(got[other], DEFAULT()[other], key + ' 不影响另一组');
      }
      write(undefined);
      fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true }));
      assert.deepEqual(readUserDefaults()[key], fallback, key + ' 缺项回落');
      for (const nonArray of ['x', 1, true, null, {}]) {
        write(nonArray);
        assert.deepEqual(readUserDefaults()[key], fallback, key + ' 非数组合 ' + JSON.stringify(nonArray) + ' 回落');
      }
      const partials = [
        { input: ['Elegant'], want: [] },
        { input: [' elegant'], want: [] },
        { input: [''], want: [] },
        { input: ['a/b'], want: [] },
        { input: ['../etc'], want: [] },
        { input: ['a b'], want: [] },
        { input: ['-x', 'x-'], want: [] },
        { input: ['x'.repeat(MAX_SKILL_LENGTH + 1)], want: [] },
        { input: ['a'.repeat(MAX_SKILL_LENGTH)], want: ['a'.repeat(MAX_SKILL_LENGTH)] },
        { input: ['agsi-elegance', 'agsi-elegance'], want: ['agsi-elegance'] },
        { input: ['agsi-elegance', 'Bad'], want: ['agsi-elegance'] },
        { input: ['adg-doc-criterion', 'a/b', 'thinking-framework'], want: ['adg-doc-criterion', 'thinking-framework'] },
        { input: [1, 'agsi-elegance', {}], want: ['agsi-elegance'] },
      ];
      for (const { input, want } of partials) {
        write(input);
        assert.deepEqual(readUserDefaults()[key], want, key + ' ' + JSON.stringify(input));
      }
      const many = Array.from({ length: MAX_SKILLS + 7 }, (_, index) => 'skill-' + index);
      write(many);
      assert.deepEqual(readUserDefaults()[key], many.slice(0, MAX_SKILLS), key + ' 组内截到 MAX_SKILLS');
    }
  });
});

test('readUserDefaults: 旧两键硬切——不迁移旧自定义列表、旧布尔不回流，不把旧默认 thinking-framework 带回', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, JSON.stringify({
      skillInjectEnabled: true,
      skillInjectSkills: ['thinking-framework', 'my-skill'],
      skillInjectSkillsSubagent: true,
      skillInjectText: 'OLD-TAIL',
      skillInjectTextSubagent: true,
    }));
    const got = readUserDefaults();
    assert.deepEqual(got, {
      skillInjectEnabled: true,
      skillInjectSkillsShared: [],
      skillInjectSkillsMainOnly: ['agsi-elegance', 'agent-sediment'],
      skillInjectText: 'OLD-TAIL',
      skillInjectTextSubagent: true,
    });
    assert.equal('skillInjectSkills' in got, false, '退役键不出现在读取结果');
    assert.equal('skillInjectSkillsSubagent' in got, false, '退役布尔不出现在读取结果');
    fs.writeFileSync(file, JSON.stringify({ skillInjectSkills: [] }));
    assert.deepEqual(readUserDefaults(), DEFAULT(), '旧的空自定义列表也不能清空新默认');
    fs.writeFileSync(file, JSON.stringify({
      skillInjectSkills: ['thinking-framework'],
      skillInjectSkillsSubagent: true,
      skillInjectSkillsShared: [],
      skillInjectSkillsMainOnly: ['my-skill'],
    }));
    const both = readUserDefaults();
    assert.deepEqual(both.skillInjectSkillsShared, [], '新键存在时按新键（空数组有效）');
    assert.deepEqual(both.skillInjectSkillsMainOnly, ['my-skill']);
    assert.equal('skillInjectSkills' in both, false);
  });
});

test('readUserDefaults: 正文子代理开关与总开关（true / false / 字符串写法 / 坏值与缺项回落）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    for (const key of ['skillInjectEnabled', 'skillInjectTextSubagent']) {
      for (const [raw, want] of [[true, true], ['true', true], [false, false], ['false', false]]) {
        fs.writeFileSync(file, JSON.stringify({ [key]: raw }));
        assert.equal(readUserDefaults()[key], want, key + ' ' + JSON.stringify(raw));
      }
      for (const bad of ['yes', 1, 0, null, {}, []]) {
        fs.writeFileSync(file, JSON.stringify({ [key]: bad }));
        assert.equal(readUserDefaults()[key], key === 'skillInjectEnabled', key + ' 坏值回落 ' + JSON.stringify(bad));
      }
    }
  });
});

test('readUserDefaults: 自定义正文的长度上限（正好 20000 收，20001 回落空串）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    const long = 'x'.repeat(MAX_TEXT_LENGTH);
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: long }));
    assert.equal(readUserDefaults().skillInjectText.length, MAX_TEXT_LENGTH);
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: long + 'x' }));
    assert.equal(readUserDefaults().skillInjectText, '');
  });
});
