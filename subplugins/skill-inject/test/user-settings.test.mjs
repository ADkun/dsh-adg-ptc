// adg-skill-inject 侧「用户设置」的自测：宽容读取 + 与设置页登记表的键/默认值/界对齐。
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
  MAX_TEXT_LENGTH,
  STORE_NAME,
  USER_DEFAULTS,
  readUserDefaults,
  settingsFile,
} from '../lib/user-settings.mjs';

/** 一份「出厂默认」的期望对象工厂（每次新建数组，避免被互相改动）。 */
function DEFAULT() {
  return {
    skillInjectEnabled: true,
    skillInjectSkills: ['execution-framework'],
    skillInjectSkillsSubagent: false,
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

test('USER_DEFAULTS: 出厂默认是「开着 + 一份执行框架 + 两个子代理开关都关 + 正文留空」', () => {
  assert.deepEqual(USER_DEFAULTS, DEFAULT());
  assert.equal(Object.isFrozen(USER_DEFAULTS), true);
  assert.equal(Object.isFrozen(USER_DEFAULTS.skillInjectSkills), true, '出厂技能数组也冻结');
  assert.equal(STORE_NAME, 'adg-settings.json');
  assert.equal(MAX_TEXT_LENGTH, 20000);
  assert.equal(MAX_SKILL_LENGTH, 100);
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

test('readUserDefaults: 文件不存在 / 坏 JSON / 不是对象 -> 出厂默认，不抛错', () => {
  withTempDir((dir) => {
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(path.join(dir, STORE_NAME), '{ not json');
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(path.join(dir, STORE_NAME), '[1,2,3]');
    assert.deepEqual(readUserDefaults(), DEFAULT());
    fs.writeFileSync(path.join(dir, STORE_NAME), 'null');
    assert.deepEqual(readUserDefaults(), DEFAULT());
  });
});

test('readUserDefaults: 缺项 / 项坏只影响那一项（含字符串形式的布尔）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: 'false' }));
    assert.deepEqual(readUserDefaults(), { ...DEFAULT(), skillInjectEnabled: false });
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: 'yes', skillInjectText: '正文', extraKey: 1 }));
    assert.deepEqual(readUserDefaults(), { ...DEFAULT(), skillInjectText: '正文' });
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: 42 }));
    assert.deepEqual(readUserDefaults(), DEFAULT());
  });
});

test('readUserDefaults: skillInjectSkills 宽容读法——逐项丢坏项、保留好项、保序去重、可空', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    for (const good of [
      ['thinking-framework'],
      ['execution-framework', 'thinking-framework'],
      ['my-skill', 'a1'],
    ]) {
      fs.writeFileSync(file, JSON.stringify({ skillInjectSkills: good }));
      assert.deepEqual(readUserDefaults().skillInjectSkills, good);
    }
    // 空数组合法（＝不注入任何技能）
    fs.writeFileSync(file, JSON.stringify({ skillInjectSkills: [] }));
    assert.deepEqual(readUserDefaults().skillInjectSkills, []);
    // 缺项 → 出厂默认
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true }));
    assert.deepEqual(readUserDefaults().skillInjectSkills, ['execution-framework']);
    // 非数组（读不出“列表”这个形状）→ 出厂默认
    for (const nonArray of ['execution-framework', 1, true, null, {}]) {
      fs.writeFileSync(file, JSON.stringify({ skillInjectSkills: nonArray }));
      assert.deepEqual(readUserDefaults().skillInjectSkills, ['execution-framework'], JSON.stringify(nonArray));
    }
    // 数组：逐项丢坏项、保留好项（保序去重）
    const partials = [
      { input: ['Elegant'], want: [] },
      { input: [' elegant'], want: [] },
      { input: [''], want: [] },
      { input: ['a/b'], want: [] },
      { input: ['../etc'], want: [] },
      { input: ['a b'], want: [] },
      { input: ['-x', 'x-'], want: [] },
      { input: ['x'.repeat(MAX_SKILL_LENGTH + 1)], want: [] },
      { input: ['execution-framework', 'execution-framework'], want: ['execution-framework'] },
      { input: ['execution-framework', 'Bad'], want: ['execution-framework'] },
      { input: ['thinking-framework', 'a/b', 'execution-framework'], want: ['thinking-framework', 'execution-framework'] },
      { input: [1, 'execution-framework', {}], want: ['execution-framework'] },
    ];
    for (const { input, want } of partials) {
      fs.writeFileSync(file, JSON.stringify({ skillInjectSkills: input }));
      assert.deepEqual(readUserDefaults().skillInjectSkills, want, JSON.stringify(input));
    }
  });
});

test('readUserDefaults: 技能 / 正文分别的子代理开关（读出 / 回落 / 字符串写法）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    for (const key of ['skillInjectSkillsSubagent', 'skillInjectTextSubagent']) {
      fs.writeFileSync(file, JSON.stringify({ [key]: true }));
      assert.equal(readUserDefaults()[key], true, key);
      fs.writeFileSync(file, JSON.stringify({ [key]: 'true' }));
      assert.equal(readUserDefaults()[key], true, key);
      fs.writeFileSync(file, JSON.stringify({ [key]: false }));
      assert.equal(readUserDefaults()[key], false, key);
      fs.writeFileSync(file, JSON.stringify({ [key]: 'false' }));
      assert.equal(readUserDefaults()[key], false, key);
      for (const bad of ['yes', 1, 0, null, {}, []]) {
        fs.writeFileSync(file, JSON.stringify({ [key]: bad }));
        assert.equal(readUserDefaults()[key], false, `${key} ${JSON.stringify(bad)}`);
      }
      fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true }));
      assert.equal(readUserDefaults()[key], false, `${key} 缺项`);
    }
  });
});

test('readUserDefaults: 返回的技能列表是全新数组（改它不影响出厂默认）', () => {
  withTempDir(() => {
    const got = readUserDefaults();
    got.skillInjectSkills.push('mutated');
    assert.deepEqual(USER_DEFAULTS.skillInjectSkills, ['execution-framework']);
    assert.deepEqual(readUserDefaults().skillInjectSkills, ['execution-framework']);
  });
});

test('readUserDefaults: 正文的长度上限（正好 20000 收，20001 不收）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    const long = 'x'.repeat(MAX_TEXT_LENGTH);
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: long }));
    assert.equal(readUserDefaults().skillInjectText.length, MAX_TEXT_LENGTH);
    fs.writeFileSync(file, JSON.stringify({ skillInjectText: `${long}x` }));
    assert.equal(readUserDefaults().skillInjectText, '');
  });
});
