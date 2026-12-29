// settings 模块的自测：登记表的不变量、三层优先级、同源路由的读写/拒绝、以及一条
// **跨模块漂移检查**（设置页登记的键 vs adg-notify 真正读的键）。
//
// 纪律（与 notify、delegate 的测试同一套）：零依赖、零副作用 —— 不弹通知、
// 不起进程、不碰真机 profile。所有落盘都发生在 mkdtemp 出来的临时目录里，靠
// DSH_PROFILE_DIR 指过去，每个用例结束时恢复环境变量。
//
// 跑法：cd subplugins/settings && node --test test

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULTS,
  FIELDS,
  KINDS,
  buildEffective,
  describeFields,
  fieldFor,
  normalizeSettings,
  refuseMessage,
  sanitizeSectionList,
  sanitizeSkillList,
  validValue,
} from '../lib/schema.mjs';
import { listSkillNames } from '../lib/skills.mjs';
import { STORE_NAME, apply, name as pluginName, settingsFile } from '../index.js';
import {
  MAX_TITLE_LENGTH,
  STORE_NAME as NOTIFY_STORE_NAME,
  USER_DEFAULTS,
  readUserDefaults,
  resolveRequest,
} from '../../notify/lib/user-settings.mjs';
import {
  LIMITS as INJECT_LIMITS,
  MAX_SKILLS,
  MAX_SKILL_LENGTH,
  MAX_TEXT_LENGTH,
  PRESETS_KEY as INJECT_PRESETS_KEY,
  STORE_NAME as INJECT_STORE_NAME,
  USER_DEFAULTS as INJECT_DEFAULTS,
  readPresetWhitelist as readInjectPresets,
  readUserDefaults as readInjectDefaults,
} from '../../skill-inject/lib/user-settings.mjs';
import {
  DEFAULT_MAIN_ONLY_SKILLS as INJECT_DEFAULT_MAIN_ONLY,
  DEFAULT_PRESETS as INJECT_DEFAULT_PRESETS,
  DEFAULT_SHARED_SKILLS as INJECT_DEFAULT_SHARED,
  listSkills as injectListSkills,
} from '../../skill-inject/lib/section.mjs';
import {
  DEFAULT_TIMEOUT_SECONDS as TTM_DEFAULT,
  MAX_TIMEOUT_SECONDS as TTM_MAX,
  MIN_TIMEOUT_SECONDS as TTM_MIN,
  STORE_NAME as TTM_STORE_NAME,
  USER_DEFAULTS as TTM_DEFAULTS,
} from '../../tool-timeout-mgm/lib/user-settings.mjs';
import {
  DEFAULT_SHORTCUT as SUPER_DEFAULT,
  normalizeShortcut as superNormalize,
  parseShortcut as superParse,
} from '../../super-power/lib/hotkey.mjs';
import {
  SHORTCUT_KEY as SUPER_SHORTCUT_KEY,
  STORE_NAME as SUPER_STORE_NAME,
  USER_DEFAULTS as SUPER_DEFAULTS,
  readShortcut as superReadShortcut,
} from '../../super-power/lib/user-settings.mjs';
import {
  DELEGATE_SETTING_KEY,
  STORE_NAME as DELEGATE_STORE_NAME,
  USER_DEFAULTS as DELEGATE_DEFAULTS,
  readDelegateModelSelection,
} from '../../delegate/lib/user-settings.mjs';
import {
  SECTION_CATALOG,
  COMPLETE_PROTECTED as CATALOG_COMPLETE_PROTECTED,
  collectSectionOptions,
} from '../lib/sections.mjs';
import {
  SECTION_TARGETS as HI_SECTION_TARGETS,
  COMPLETE_PROTECTED as HI_COMPLETE_PROTECTED,
  MAX_SEGMENT_EXEMPT as HI_MAX_SEGMENT_EXEMPT,
  MAX_SEGMENT_NAME_LENGTH as HI_MAX_SEGMENT_NAME_LENGTH,
} from '../../harness-identity/lib/section.mjs';
import {
  LIMITS as HI_LIMITS,
  PRESETS_KEY as HI_PRESETS_KEY,
  SECTION_EXEMPT_KEY,
  SECTION_LIMITS,
  STORE_NAME as HI_STORE_NAME,
  WORD_SCRUB_KEY,
  readPresetWhitelist as readHarnessPresets,
  readSectionExempt,
  readWordScrub,
} from '../../harness-identity/lib/user-settings.mjs';
import { checkVendored } from '../../../tools/vendored.mjs';

/** 客户端 half 写死在 client.js 里的那两条常量（这里钉住契约）。 */
const ROUTE_PREFIX = '/api/adg-settings';
const ROUTE = `${ROUTE_PREFIX}/settings`;

/** 全 `default` 的 origin（新增登记项时不必逐条改断言）。 */
function allDefaults() {
  return Object.fromEntries(FIELDS.map((field) => [field.key, 'default']));
}

/** 一个字段的界：字符串给 `maxLength`，整数给 `[min, max]`，布尔什么都没有。 */
function boundsOf(field) {
  if (field.kind === 'string') return { maxLength: field.maxLength };
  if (field.kind === 'integer') return { min: field.min, max: field.max };
  return {};
}

/** 跑一段代码（可以返回 promise），期间把两个环境变量换成临时目录，**settle 之后**才清掉。 */
async function withTempDir(run) {
  const saved = {
    profile: process.env.DSH_PROFILE_DIR,
    home: process.env.DSH_HOME,
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-settings-'));
  process.env.DSH_PROFILE_DIR = dir;
  process.env.DSH_HOME = dir; // 技能根也指到临时目录，测试不读真机 ~/.dsh/skills
  try {
    return await run(dir);
  } finally {
    if (saved.profile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved.profile;
    if (saved.home === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved.home;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 一个假 ctx：真跑 `ctx.inject` 的注册回调，把注册出来的路由记下来。 */
function harness(config) {
  const routes = [];
  const logged = { warn: [], info: [] };
  const ctx = {
    logger: {
      warn: (message) => logged.warn.push(String(message)),
      info: (message) => logged.info.push(String(message)),
      debug: () => {},
    },
    get: () => undefined,
    inject: (names, run) => {
      const scoped = {
        logger: ctx.logger,
        get: ctx.get,
        effect: (body) => {
          body();
        },
        webServer: {
          register: (route) => {
            routes.push(route);
            return () => {};
          },
        },
      };
      run(scoped);
    },
  };
  apply(ctx, config);
  assert.equal(routes.length, 1, 'apply 应该注册恰好一条路由');
  assert.equal(routes[0].kind, 'prefix');
  assert.equal(routes[0].path, ROUTE_PREFIX);
  return { route: routes[0], logged };
}

/** 一个假 req/res：把一次请求走完路由，返回 {status, headers, json}。 */
function request(route, method, body, headers = {}, path_ = '/settings') {
  return new Promise((resolve, reject) => {
    const chunks =
      body === undefined
        ? []
        : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8')];
    const req = {
      url: `${ROUTE_PREFIX}${path_}`,
      method,
      headers: { host: '127.0.0.1:3080', ...headers },
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
      on(event, handler) {
        if (event === 'data') for (const chunk of chunks) handler(chunk);
        if (event === 'end') handler();
        return this;
      },
    };
    const res = {
      status: 0,
      headers: null,
      writeHead(status, headers_) {
        this.status = status;
        this.headers = headers_;
      },
      end(text) {
        try {
          resolve({ status: this.status, headers: this.headers, json: JSON.parse(text), req });
        } catch (error) {
          reject(error);
        }
      },
    };
    route.handler(req, res).catch(reject);
  });
}

// ── 框架不变量 ────────────────────────────────────────────────────────────────

test('I1: 登记表自洽 —— 键唯一、kind 合法、必备字段齐全、界与 kind 配套', () => {
  assert.deepEqual(KINDS, ['boolean', 'string', 'integer', 'enum', 'skill', 'skillList', 'presetList', 'sectionList', 'keybinding']);
  const keys = FIELDS.map((field) => field.key);
  assert.equal(new Set(keys).size, keys.length, '键不能重名');
  // 键集合就是那十五项（注入六项 —— 注入目标白名单 + 总开关 + 统一组 + 仅调度者组 + 自定义正文 + 正文子代理开关；
  // 外加通知三项、run_code 超时一项、去除固定段三项、超能快捷键一项、delegate 子模型开关一项）。顺序即页面顺序（技能注入 → 通知 → 工具超时 → 去除固定段 → 超能 → 子模型选择）。
  assert.deepEqual(keys, [
    'skillInjectPresets',
    'skillInjectEnabled',
    'skillInjectSkillsShared',
    'skillInjectSkillsMainOnly',
    'skillInjectText',
    'skillInjectTextSubagent',
    'notifyTitle',
    'notifySound',
    'notifyPersist',
    'runCodeTimeoutSeconds',
    'harnessIdentityPresets',
    'harnessIdentitySectionExempt',
    'harnessIdentityWordScrub',
    'superPowerShortcut',
    'delegateModelSelection',
  ]);
  for (const retired of ['skillInjectSkills', 'skillInjectSkillsSubagent']) {
    assert.equal(keys.includes(retired), false, retired + ' 已退役，不得留在登记表');
    assert.equal(fieldFor(retired), undefined);
  }
  for (const field of FIELDS) {
    assert.ok(KINDS.includes(field.kind), `${field.key}: kind 必须是 ${KINDS.join('/')}`);
    assert.equal(typeof field.group, 'string');
    assert.equal(typeof field.consumer, 'string', `${field.key}: 要写清谁读它`);
    assert.equal(field.labelKey, `field.${field.key}.label`);
    assert.equal(field.hintKey, `field.${field.key}.hint`);
    assert.equal('default' in field, true);
    if (field.kind === 'string') {
      assert.ok(Number.isInteger(field.maxLength) && field.maxLength > 0, `${field.key}: 要给出 maxLength`);
    }
    if (field.kind === 'integer') {
      assert.ok(Number.isInteger(field.min) && Number.isInteger(field.max));
      assert.ok(field.min <= field.max);
    }
    if (field.kind === 'enum') {
      // 界的真相在登记表里（R4）：客户端拿 allowValues 画下拉，宿主拿它判合法。
      assert.ok(Object.isFrozen(field.allowValues), `${field.key}: allowValues 要是冻结数组`);
      assert.ok(Array.isArray(field.allowValues) && field.allowValues.length >= 2, `${field.key}: 至少要两个选项`);
      for (const value of field.allowValues) {
        assert.equal(typeof value, 'string', `${field.key}: 选项值要是字符串`);
        assert.equal(value.trim(), value, `${field.key}: 选项值不该带首尾空白`);
      }
      assert.equal(new Set(field.allowValues).size, field.allowValues.length, `${field.key}: 选项不能重复`);
      assert.ok(field.allowValues.includes(field.default), `${field.key}: default 要在 allowValues 里`);
    }
    if (field.kind === 'skill') {
      // 'skill' 用 maxLength 作长度上限，default 必须是合法技能名（选项在宿主 GET 时实时枚举）。
      assert.ok(Number.isInteger(field.maxLength) && field.maxLength > 0, `${field.key}: 要给出 maxLength`);
      assert.equal(typeof field.default, 'string');
      assert.match(field.default, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${field.key}: default 要是合法技能名`);
    }
    if (field.kind === 'skillList') {
      // 'skillList' 用 maxLength 限每个技能名、maxItems 限条目数；default 是合法技能名数组（可空、冻结）。
      assert.ok(Number.isInteger(field.maxLength) && field.maxLength > 0, `${field.key}: 要给出 maxLength`);
      assert.ok(Number.isInteger(field.maxItems) && field.maxItems > 0, `${field.key}: 要给出 maxItems`);
      assert.ok(Array.isArray(field.default) && Object.isFrozen(field.default), `${field.key}: default 要是冻结数组`);
      assert.ok(field.default.length <= field.maxItems, `${field.key}: default 条目数不该超上限`);
      for (const skill of field.default) {
        assert.match(skill, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${field.key}: default 每项要是合法技能名`);
      }
    }
    if (field.kind === 'presetList') {
      // 'presetList' 与 skillList 同形的界，只是项是 preset 的 config.id（候选由宿主向 agentPresets 服务问）。
      assert.ok(Number.isInteger(field.maxLength) && field.maxLength > 0, `${field.key}: 要给出 maxLength`);
      assert.ok(Number.isInteger(field.maxItems) && field.maxItems > 0, `${field.key}: 要给出 maxItems`);
      assert.ok(Array.isArray(field.default) && Object.isFrozen(field.default), `${field.key}: default 要是冻结数组`);
      assert.ok(field.default.length <= field.maxItems, `${field.key}: default 条目数不该超上限`);
      for (const preset of field.default) {
        assert.match(preset, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/, `${field.key}: default 每项要是合法 preset id`);
      }
    }
    if (field.kind === 'sectionList') {
      // 'sectionList' 与 presetList 同形的界，项是系统提示词段名（候选由宿主枚举 global 段）。
      assert.ok(Number.isInteger(field.maxLength) && field.maxLength > 0, `${field.key}: 要给出 maxLength`);
      assert.ok(Number.isInteger(field.maxItems) && field.maxItems > 0, `${field.key}: 要给出 maxItems`);
      assert.ok(Array.isArray(field.default) && Object.isFrozen(field.default), `${field.key}: default 要是冻结数组`);
      assert.ok(field.default.length <= field.maxItems, `${field.key}: default 条目数不该超上限`);
      for (const segment of field.default) {
        assert.match(segment, /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/, `${field.key}: default 每项要是合法段名`);
      }
    }
  }
});

test('I2: 每一条 default 都能通过自己的 validValue（页面一开不能就是红的）', () => {
  for (const field of FIELDS) {
    assert.deepEqual(validValue(field, field.default), field.default, `${field.key} 的 default 不合法`);
  }
  assert.deepEqual(DEFAULTS, Object.fromEntries(FIELDS.map((field) => [field.key, field.default])));
});

test('I3: describeFields() 只有数据（客户端拿到的是 JSON 化的登记表）', () => {
  const fields = describeFields();
  assert.deepEqual(JSON.parse(JSON.stringify(fields)), fields);
  assert.equal(fields.length, FIELDS.length);
  // 挑一条不带候选集的字段逐字段比对（skill / skillList / presetList 会多带一个 options，见下两条）。
  const flag = fields.find((field) => field.key === 'notifySound');
  assert.deepEqual(flag, { ...fieldFor('notifySound') });
  for (const field of fields) {
    if (field.kind !== 'skill' && field.kind !== 'skillList' && field.kind !== 'presetList' && field.kind !== 'sectionList') {
      assert.equal('options' in field, false, `${field.key}: 非候选型字段不该带 options`);
    }
  }
});

test('I3: describeFields(skillNames) 给 kind=skillList 的字段附上 options（value/label 都是技能名）', () => {
  const fields = describeFields(['adg-doc-criterion', 'my-skill']);
  const lists = fields.filter((field) => field.kind === 'skillList');
  assert.ok(lists.length >= 1, '至少要有一个 skillList 字段');
  for (const list of lists) {
    assert.deepEqual(list.options, [
      { value: 'adg-doc-criterion', label: 'adg-doc-criterion' },
      { value: 'my-skill', label: 'my-skill' },
    ]);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(fields)), fields, '带 options 也要能 JSON 化');
  // 别的字段不带 options。
  const flag = fields.find((field) => field.key === 'skillInjectEnabled');
  assert.equal('options' in flag, false);
});

test('I3: describeFields(skillNames, presetOptions) 给 kind=presetList 的字段附上 options（value=id、label=显示名）', () => {
  const presetOptions = [
    { value: 'adg-ptc', label: 'Adg PTC 模式 (adg-ptc)' },
    { value: 'standard', label: 'standard' },
  ];
  const fields = describeFields(['thinking-framework'], presetOptions);
  const lists = fields.filter((field) => field.kind === 'presetList');
  assert.ok(lists.length >= 1, '至少要有一个 presetList 字段');
  for (const list of lists) {
    assert.deepEqual(list.options, presetOptions);
    // 宿主拷一份出去：调用方之后改自己的数组或元素，不该影响页面看到的东西。
    assert.notEqual(list.options, presetOptions);
    assert.notEqual(list.options[0], presetOptions[0]);
  }
  // 不传候选时给空数组（没有 agentPresets 服务的 composition 只少一列候选，页面照样能读能写）。
  for (const list of describeFields().filter((field) => field.kind === 'presetList')) {
    assert.deepEqual(list.options, []);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(fields)), fields, '带 options 也要能 JSON 化');
});

// ── 校验面 ────────────────────────────────────────────────────────────────────

test('validValue: 布尔收 true/false 与它们的字符串写法，别的都拒', () => {
  const field = fieldFor('notifySound');
  assert.equal(validValue(field, true), true);
  assert.equal(validValue(field, false), false);
  assert.equal(validValue(field, 'true'), true);
  assert.equal(validValue(field, 'false'), false);
  for (const bad of ['yes', 1, 0, null, undefined, {}, []]) {
    assert.equal(validValue(field, bad), undefined, `${JSON.stringify(bad)} 不该被接受`);
  }
});

test('validValue: 字符串收非空白且在长度内，原样返回', () => {
  const field = fieldFor('notifyTitle');
  assert.equal(validValue(field, '浏览器操作需要你登录'), '浏览器操作需要你登录');
  assert.equal(validValue(field, ' DS H '), ' DS H ', '不做 trim：原样落盘');
  assert.equal(validValue(field, 'x'.repeat(field.maxLength)).length, field.maxLength);
  for (const bad of ['', '   ', 'x'.repeat(field.maxLength + 1), 7, null, undefined, ['x']]) {
    assert.equal(validValue(field, bad), undefined, `${JSON.stringify(bad)} 不该被接受`);
  }
});

test('validValue: 整数只收整数字面量（空串/小数/空白串都不算）', () => {
  const field = { key: 'notifyDelay', kind: 'integer', min: 0, max: 600000 };
  assert.equal(validValue(field, 0), 0);
  assert.equal(validValue(field, 8000), 8000);
  assert.equal(validValue(field, '8000'), 8000, '手改的 JSON 里可能是字符串');
  assert.equal(validValue(field, 600000), 600000);
  for (const bad of ['', ' 8000 ', '8000.0', 1.5, -1, 600001, null, undefined, true, 'abc']) {
    assert.equal(validValue(field, bad), undefined, `${JSON.stringify(bad)} 不该被接受`);
  }
});

test('validValue: enum 只收与 allowValues 成员严格相等的字符串（不折叠大小写、不 trim）', () => {
  const field = { key: 'mode', kind: 'enum', allowValues: Object.freeze(['alpha', 'beta']) };
  for (const good of field.allowValues) {
    assert.equal(validValue(field, good), good, `${good} 是合法值`);
  }
  const bad = ['Alpha', 'ALPHA', ' alpha', 'alpha ', '\talpha', 'alpha\n', '', '   ', 'gamma', 'true', 'false', 0, 1, true, false, null, undefined, {}, [], ['alpha']];
  for (const value of bad) {
    assert.equal(validValue(field, value), undefined, `${JSON.stringify(value)} 不该被接受`);
  }
});

test('validValue: skill 只收合法技能名（小写字母/数字、单连字符，长度内），含路径分隔符即拒', () => {
  const field = { key: 'skill', kind: 'skill', maxLength: 100 };
  for (const good of ['adg-doc-criterion', 'thinking-framework', 'my-skill', 'a1', 'x'.repeat(field.maxLength)]) {
    assert.equal(validValue(field, good), good, `${good} 是合法技能名`);
  }
  const bad = ['Elegant', ' elegant', 'elegant ', '', '   ', 'a/b', '../etc', 'a\\b', 'a b', '-x', 'x-', 'x_y', 'x'.repeat(field.maxLength + 1), 0, 1, true, null, undefined, {}, [], ['x']];
  for (const value of bad) {
    assert.equal(validValue(field, value), undefined, `${JSON.stringify(value)} 不该被接受`);
  }
});

test('validValue: skillList 收「有序、可空、不重复、每项合法」的技能名数组，返回新数组', () => {
  const field = fieldFor('skillInjectSkillsShared');
  assert.equal(field.kind, 'skillList');
  assert.deepEqual(validValue(field, ['thinking-framework']), ['thinking-framework']);
  assert.deepEqual(validValue(field, ['thinking-framework', 'adg-doc-criterion']), ['thinking-framework', 'adg-doc-criterion'], '保留顺序');
  assert.deepEqual(validValue(field, []), [], '空数组合法');
  const bad = [
    'thinking-framework',
    ['thinking-framework', 'thinking-framework'],
    ['Elegant'],
    ['a/b'],
    [1],
    ['x'.repeat(field.maxLength + 1)],
    Array.from({ length: field.maxItems + 1 }, (_, i) => `s${i}`),
    null, undefined, {}, 5,
  ];
  for (const value of bad) {
    assert.equal(validValue(field, value), undefined, `${JSON.stringify(value)} 不该被接受`);
  }
});

test('sanitizeSkillList: 读侧逐项丢坏项、保序去重、超 maxItems 截断', () => {
  const field = fieldFor('skillInjectSkillsShared');
  assert.deepEqual(
    sanitizeSkillList(field, ['thinking-framework', 'a/b', 'thinking-framework', 'Elegant', 'adg-doc-criterion']),
    ['thinking-framework', 'adg-doc-criterion'],
  );
  assert.deepEqual(sanitizeSkillList(field, ['Elegant']), []);
  assert.deepEqual(sanitizeSkillList(field, []), []);
  assert.equal(sanitizeSkillList(field, 'x'), undefined, '非数组返回 undefined');
  assert.equal(sanitizeSkillList(field, null), undefined);
  const many = Array.from({ length: field.maxItems + 5 }, (_, i) => 's' + i);
  assert.equal(sanitizeSkillList(field, many).length, field.maxItems, '超 maxItems 截断到上限');
});

test('refuseMessage: 九种 kind 各一句可读的拒绝理由，且都点名是哪个键', () => {
  const text = { key: 'notifyTitle', kind: 'string', maxLength: 80 };
  const flag = { key: 'notifySound', kind: 'boolean' };
  const count = { key: 'notifyDelay', kind: 'integer', min: 0, max: 600000 };
  const choice = { key: 'mode', kind: 'enum', allowValues: Object.freeze(['alpha', 'beta']) };
  const skill = { key: 'skill', kind: 'skill', maxLength: 100 };
  const list = fieldFor('skillInjectSkillsShared');
  assert.match(refuseMessage(text), /^notifyTitle must be a non-empty string of at most 80 characters$/);
  assert.match(refuseMessage(flag), /^notifySound must be true or false$/);
  assert.match(refuseMessage(count), /^notifyDelay must be an integer between 0 and 600000$/);
  assert.equal(refuseMessage(choice), 'mode must be one of: alpha, beta');
  assert.equal(refuseMessage(skill), 'skill must be a skill name (lowercase letters, digits and single hyphens), at most 100 characters');
  assert.equal(refuseMessage(list), `${list.key} must be a list of at most ${list.maxItems} unique skill names (lowercase letters, digits and single hyphens), each at most ${list.maxLength} characters`);
  const sections = fieldFor('harnessIdentitySectionExempt');
  assert.equal(refuseMessage(sections), 'harnessIdentitySectionExempt must be a list of at most ' + sections.maxItems + ' unique section names (lowercase letters, digits and . : -), each at most ' + sections.maxLength + ' characters');
  const kb = fieldFor('superPowerShortcut');
  assert.equal(refuseMessage(kb), 'superPowerShortcut must be a key combination like Ctrl+Alt+Shift+S (modifiers Ctrl/Alt/Shift/Meta in that order + one key)');
});

test('normalizeSettings: skillList 读侧逐项容错——保留好项、丢坏项、非数组才 dropped', () => {
  const warned = [];
  const logger = { warn: (message) => warned.push(String(message)) };
  const ok = normalizeSettings(
    { skillInjectSkillsShared: ['thinking-framework', 'adg-doc-criterion'] },
    logger,
  );
  assert.deepEqual(ok.settings.skillInjectSkillsShared, ['thinking-framework', 'adg-doc-criterion']);
  const partial = normalizeSettings(
    { skillInjectSkillsShared: ['a/b', 'thinking-framework', 'thinking-framework', 'Elegant'] },
    logger,
  );
  assert.deepEqual(partial.settings.skillInjectSkillsShared, ['thinking-framework']);
  assert.deepEqual(partial.dropped, []);
  assert.ok(warned.some((line) => line.includes('trimming skillInjectSkillsShared')));
  const bad = normalizeSettings({ skillInjectSkillsShared: 'a/b' }, logger);
  assert.deepEqual(bad.settings, {});
  assert.deepEqual(bad.dropped, ['skillInjectSkillsShared']);
  assert.ok(warned.some((line) => line.includes('dropping skillInjectSkillsShared')));
});

test('normalizeSettings: 认不得的键记在 unknown，非法值记在 dropped 并逐条警告', () => {
  const warned = [];
  const logger = { warn: (message) => warned.push(String(message)) };
  const { settings, unknown, dropped } = normalizeSettings(
    {
      notifyTitle: '自定义标题',
      notifySound: 'false',
      notifyPersist: 'nope',
      legacyFlag: 1,
      notifyDelay: 5,
    },
    logger,
    'the settings file (/tmp/x.json)',
  );
  assert.deepEqual(settings, { notifyTitle: '自定义标题', notifySound: false });
  assert.deepEqual(unknown, ['legacyFlag', 'notifyDelay']);
  assert.deepEqual(dropped, ['notifyPersist']);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^adg-settings: dropping notifyPersist="nope" in the settings file \(\/tmp\/x\.json\)/);
  assert.match(warned[0], /\(notifyPersist must be true or false\)$/);
});

test('normalizeSettings: 退役注入两键从读写契约中消失——静默跳过、不告警、不计 unknown/dropped；其他真未知键照常报', () => {
  const warned = [];
  const logger = { warn: (message) => warned.push(String(message)) };
  const input = {
    skillInjectSkills: ['thinking-framework', 'my-skill'],
    skillInjectSkillsSubagent: true,
    skillInjectText: '保留的旧自定义正文',
    skillInjectTextSubagent: true,
    legacyFlag: 1,
  };
  const result = normalizeSettings(input, logger, 'the settings file (/tmp/legacy.json)');
  assert.deepEqual(result.settings, { skillInjectText: '保留的旧自定义正文', skillInjectTextSubagent: true });
  assert.deepEqual(result.unknown, ['legacyFlag'], '退役两键不得混入 unknown');
  assert.deepEqual(result.dropped, [], '退役两键不得混入 dropped');
  assert.deepEqual(warned, [], '退役两键不得产生任何告警');
  assert.equal('skillInjectSkills' in result.settings, false);
  assert.equal('skillInjectSkillsSubagent' in result.settings, false);
  // 哪怕旧值本身是垃圾，也按已退役键静默跳过，而不是按坏值告警。
  const dirty = normalizeSettings({ skillInjectSkills: 'anything', skillInjectSkillsSubagent: 'nope' }, logger);
  assert.deepEqual(dirty, { settings: {}, unknown: [], dropped: [] });
  assert.deepEqual(warned, []);
});

test('normalizeSettings: 不是对象的输入是「空的设置」而不是崩溃', () => {
  for (const bad of [null, undefined, 42, 'x', ['a']]) {
    const result = normalizeSettings(bad);
    assert.deepEqual(result, { settings: {}, unknown: [], dropped: [] });
  }
});

test('buildEffective: 设置文件 > 插件 Config > 内置默认，逐格标出来源', () => {
  const { value, origin } = buildEffective({
    stored: { notifySound: false },
    configured: { notifyTitle: '来自 Config', notifySound: true },
    defaults: DEFAULTS,
  });
  assert.deepEqual(value, { ...DEFAULTS, notifyTitle: '来自 Config', notifySound: false });
  assert.deepEqual(origin, { ...allDefaults(), notifyTitle: 'configured', notifySound: 'stored' });
});

// ── 设置文件的落点 ────────────────────────────────────────────────────────────

test('settingsFile(): DSH_PROFILE_DIR 优先，其次 DSH_HOME，最后 ~/.dsh', () => {
  const saved = { profile: process.env.DSH_PROFILE_DIR, home: process.env.DSH_HOME };
  try {
    process.env.DSH_PROFILE_DIR = path.join('C:', 'profiles', 'work');
    assert.equal(settingsFile(), path.join('C:', 'profiles', 'work', STORE_NAME));
    delete process.env.DSH_PROFILE_DIR;
    process.env.DSH_HOME = path.join('C:', 'dsh-home');
    assert.equal(settingsFile(), path.join('C:', 'dsh-home', STORE_NAME));
    delete process.env.DSH_HOME;
    assert.equal(settingsFile(), path.join(os.homedir(), '.dsh', STORE_NAME));
  } finally {
    if (saved.profile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved.profile;
    if (saved.home === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved.home;
  }
});

test('插件名与路由前缀是契约（patch 行的 id 必须等于 export const name）', () => {
  assert.equal(pluginName, 'adg-settings');
  assert.equal(STORE_NAME, 'adg-settings.json');
});

// ── 跨模块漂移检查（I1 的守卫）───────────────────────────────────────────────

test('漂移: 设置页登记的 notify 三项与 adg-notify 真正读的键/默认值/界一致', () => {
  const consumed = FIELDS.filter((field) => field.consumer === 'adg-notify').map((field) => field.key);
  assert.deepEqual(consumed, Object.keys(USER_DEFAULTS), 'adg-notify 读的键必须与登记表逐项对上');
  for (const field of FIELDS.filter((item) => item.consumer === 'adg-notify')) {
    assert.deepEqual(USER_DEFAULTS[field.key], field.default, `${field.key} 的默认值两边不一致`);
  }
  assert.equal(fieldFor('notifyTitle').maxLength, MAX_TITLE_LENGTH);
  assert.equal(NOTIFY_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');
});

test('漂移: 设置页登记的注入五项（内容层）与 adg-skill-inject 真正读的键/默认值/界一致', () => {
  // 白名单那一项由下面单独核对：它不是 readUserDefaults() 的五个内容键之一（注册层单独读）。
  const consumed = FIELDS.filter(
    (field) => field.consumer === 'adg-skill-inject' && field.kind !== 'presetList',
  ).map((field) => field.key);
  assert.deepEqual(consumed, Object.keys(INJECT_DEFAULTS), 'adg-skill-inject 读的键必须与登记表逐项对上');
  for (const field of FIELDS.filter((item) => item.consumer === 'adg-skill-inject' && item.kind !== 'presetList')) {
    assert.deepEqual(INJECT_DEFAULTS[field.key], field.default, field.key + ' 的默认值两边不一致');
  }
  assert.equal(fieldFor('skillInjectText').maxLength, MAX_TEXT_LENGTH);
  for (const key of ['skillInjectSkillsShared', 'skillInjectSkillsMainOnly']) {
    assert.equal(fieldFor(key).kind, 'skillList', key + ' 复用 skillList 控件');
    assert.equal(fieldFor(key).maxLength, MAX_SKILL_LENGTH, key + ' 单项上限一致');
    assert.equal(fieldFor(key).maxItems, MAX_SKILLS, key + ' 每组条目上限一致');
  }
  assert.deepEqual(fieldFor('skillInjectSkillsShared').default, []);
  assert.deepEqual(fieldFor('skillInjectSkillsMainOnly').default, ['agsi-elegance', 'agent-sediment']);
  assert.deepEqual(fieldFor('skillInjectSkillsShared').default, [...INJECT_DEFAULT_SHARED]);
  assert.deepEqual(fieldFor('skillInjectSkillsMainOnly').default, [...INJECT_DEFAULT_MAIN_ONLY]);
  assert.deepEqual(INJECT_DEFAULTS.skillInjectSkillsShared, []);
  assert.deepEqual(INJECT_DEFAULTS.skillInjectSkillsMainOnly, ['agsi-elegance', 'agent-sediment']);
  assert.equal(Object.hasOwn(INJECT_DEFAULTS, 'skillInjectSkills'), false, '旧单列表不在读取结果里');
  assert.equal(Object.hasOwn(INJECT_DEFAULTS, 'skillInjectSkillsSubagent'), false, '旧技能布尔不在读取结果里');
  // 同一个临时技能根，设置页（subplugins/settings/lib/skills.mjs）与注入侧（section.mjs 的 listSkills）列出的名字要一致。
  const skillsRootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-skills-root-'));
  try {
    for (const name of ['adg-doc-criterion', 'agent-sediment', 'zzz']) {
      fs.mkdirSync(path.join(skillsRootDir, name), { recursive: true });
      fs.writeFileSync(path.join(skillsRootDir, name, 'SKILL.md'), '---\nname: ' + name + '\n---\n\nbody\n');
    }
    assert.deepEqual(listSkillNames(skillsRootDir), injectListSkills(skillsRootDir), '两处列技能同口径');
  } finally {
    fs.rmSync(skillsRootDir, { recursive: true, force: true });
  }
  assert.equal(INJECT_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');
});

test('漂移: 设置页登记的注入目标白名单与 adg-skill-inject 的键/默认值/界一致（三层语义）', async () => {
  const field = fieldFor('skillInjectPresets');
  assert.equal(field.consumer, 'adg-skill-inject');
  assert.equal(field.kind, 'presetList');
  assert.equal(INJECT_PRESETS_KEY, field.key, '白名单键名两边要一致');
  assert.deepEqual(field.default, [...INJECT_DEFAULT_PRESETS], '出厂白名单两边要一致');
  assert.deepEqual(INJECT_LIMITS.default, INJECT_DEFAULT_PRESETS, '消费方露出的出厂值与 lib 里的同一份');
  assert.equal(field.maxLength, INJECT_LIMITS.maxLength, '单个 preset id 的长度上限两边要一致');
  assert.equal(field.maxItems, INJECT_LIMITS.maxItems, '白名单条目上限两边要一致');
  // 读写两侧同一条 preset id 正则（schema 的 PRESET_ID 不导出，用行为核对）。
  for (const preset of ['adg-ptc', 'A_b.c:d', 'standard']) {
    assert.notEqual(validValue(field, [preset]), undefined, `${preset} 应是合法 preset id`);
  }
  for (const preset of ['-bad', 'a/b', '', 'has space']) {
    assert.equal(validValue(field, [preset]), undefined, `${JSON.stringify(preset)} 应被拒`);
  }
  // 消费方读法：缺键→出厂 / 非数组→出厂 / 数组全坏→空数组（＝哪个 preset 都不注入）。
  await withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, '{}');
    assert.deepEqual(readInjectPresets(file), [...INJECT_DEFAULT_PRESETS]);
    fs.writeFileSync(file, JSON.stringify({ [INJECT_PRESETS_KEY]: 'adg-ptc' }));
    assert.deepEqual(readInjectPresets(file), [...INJECT_DEFAULT_PRESETS]);
    fs.writeFileSync(file, JSON.stringify({ [INJECT_PRESETS_KEY]: ['-bad', 'a/b'] }));
    assert.deepEqual(readInjectPresets(file), []);
    fs.writeFileSync(file, JSON.stringify({ [INJECT_PRESETS_KEY]: ['standard', 'adg-ptc', 'standard'] }));
    assert.deepEqual(readInjectPresets(file), ['standard', 'adg-ptc']);
  });
});

test('漂移: 设置页登记的 run_code 超时一项与 adg-tool-timeout-mgm 真正读的键/默认值/界一致', () => {
  const consumed = FIELDS.filter((field) => field.consumer === 'adg-tool-timeout-mgm').map((field) => field.key);
  assert.deepEqual(consumed, Object.keys(TTM_DEFAULTS), 'adg-tool-timeout-mgm 读的键必须与登记表逐项对上');
  const field = fieldFor('runCodeTimeoutSeconds');
  assert.deepEqual(TTM_DEFAULTS[field.key], field.default, `${field.key} 的默认值两边不一致`);
  assert.equal(field.min, TTM_MIN, '界下限两边不一致');
  assert.equal(field.max, TTM_MAX, '界上限两边不一致');
  assert.equal(field.default, TTM_DEFAULT, '默认秒数两边不一致');
  assert.equal(TTM_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');
});

test('漂移: 设置页登记的 superPowerShortcut 与 adg-super-power 的键/默认值/界一致', () => {
  const field = fieldFor('superPowerShortcut');
  assert.equal(field.consumer, 'adg-super-power');
  assert.equal(field.kind, 'keybinding');
  assert.equal(SUPER_SHORTCUT_KEY, field.key, '键名两边要一致');
  assert.equal(field.default, SUPER_DEFAULT, '默认值两边要一致');
  assert.equal(SUPER_DEFAULTS[field.key], field.default, 'USER_DEFAULTS 与登记表一致');
  assert.equal(SUPER_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');

  const good = ['Ctrl+Alt+Shift+S', 'Ctrl+S', 'Alt+Shift+F5', 'Meta+ArrowUp', 'Ctrl+0', 'Ctrl+Alt+Delete'];
  const bad = [
    'S', 'Ctrl+', 'Ctrl+Alt+S+', 'Shift+Ctrl+S', 'Ctrl+Ctrl+S', 'Ctrl+Alt+shift+s',
    'Ctrl+Alt+Shift+SS', 'Ctrl+Alt+Shift+Unknown', '', 'ctrl+s', 123, null, undefined,
  ];
  for (const value of good) {
    // 两端都接受，且归一后等于原值（规范串）——settings 的 validValue 与 super-power 的 normalize/parse 同一套。
    assert.equal(validValue(field, value), value, `settings 应接受 ${value}`);
    assert.equal(superNormalize(value), value, `super-power 应接受 ${value}`);
    assert.notEqual(superParse(value), null, `super-power 应解析出 ${value}`);
  }
  for (const value of bad) {
    assert.equal(validValue(field, value), undefined, `settings 应拒绝 ${JSON.stringify(value)}`);
    assert.equal(superNormalize(value), null, `super-power 应拒绝 ${JSON.stringify(value)}`);
  }

  // 消费方读法：缺文件 / 坏值 / 非对象都回落到出厂默认；合法值如实读出。
  return withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    assert.equal(superReadShortcut(file), SUPER_DEFAULT, '缺文件回落默认');
    fs.writeFileSync(file, JSON.stringify({ [SUPER_SHORTCUT_KEY]: 'Alt+Shift+K' }));
    assert.equal(superReadShortcut(file), 'Alt+Shift+K', '合法值如实读出');
    fs.writeFileSync(file, JSON.stringify({ [SUPER_SHORTCUT_KEY]: 'Shift+Alt+K' }));
    assert.equal(superReadShortcut(file), SUPER_DEFAULT, '坏值回落默认');
    fs.writeFileSync(file, JSON.stringify({ [SUPER_SHORTCUT_KEY]: 42 }));
    assert.equal(superReadShortcut(file), SUPER_DEFAULT, '非字符串回落默认');
    fs.writeFileSync(file, 'not json');
    assert.equal(superReadShortcut(file), SUPER_DEFAULT, '坏 JSON 回落默认');
  });
});

let clientPromise;
function loadClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const specs = [];
      const hadWindow = 'window' in globalThis;
      const prevWindow = globalThis.window;
      globalThis.window = globalThis.window || {};
      globalThis.window.__ModuleLoader__ = { load: (spec) => specs.push(spec) };
      try {
        await import('../client.js');
        const reactStub = {
          createElement: () => null,
          useCallback: (fn) => fn,
          useEffect: () => {},
          useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
        };
        return specs[0].factory(() => reactStub);
      } finally {
        if (!hadWindow) delete globalThis.window;
        else globalThis.window = prevWindow;
      }
    })();
  }
  return clientPromise;
}

test('keybinding: 客户端录制(eventToShortcut)与本地校验(isValidKeybinding)与宿主归一一致', async () => {
  const client = await loadClient();
  assert.equal(client.eventToShortcut({ code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true }), 'Ctrl+Alt+Shift+S');
  assert.equal(client.eventToShortcut({ code: 'F5', ctrlKey: true }), 'Ctrl+F5');
  assert.equal(client.eventToShortcut({ code: 'ArrowUp', metaKey: true }), 'Meta+ArrowUp');
  assert.equal(client.eventToShortcut({ code: 'ControlLeft', ctrlKey: true }), null, '只按修饰键不算');
  assert.equal(client.eventToShortcut({ code: 'KeyS' }), null, '没有修饰键不算');
  const field = fieldFor('superPowerShortcut');
  for (const value of ['Ctrl+Alt+Shift+S', 'Ctrl+S', 'Alt+Shift+F5', 'Meta+ArrowUp', 'Ctrl+0']) {
    assert.equal(client.isValidKeybinding(value), true, `${value} 应合法`);
    assert.equal(validValue(field, value), value, `宿主也应接受 ${value}`);
  }
  for (const value of ['S', 'Ctrl+', 'Shift+Ctrl+S', 'Ctrl+Ctrl+S', '', 'ctrl+s']) {
    assert.equal(client.isValidKeybinding(value), false, `${JSON.stringify(value)} 应非法`);
  }
});

test('R12: 词表只注册一次（zh/en/ja），作用域拆除后可重挂', async () => {
  const client = await loadClient();
  const NS = 'settings.adgSettings';
  // 与 dsh-client-locale 同口径：同 ns + locale 重复注册直接抛错。
  const dicts = new Map();
  const locale = {
    active: 'zh',
    register(ns, entries) {
      let owner = dicts.get(ns);
      if (!owner) dicts.set(ns, (owner = new Map()));
      for (const [tag] of Object.entries(entries)) {
        if (owner.has(tag)) throw new Error(`locale namespace "${ns}" already has locale "${tag}"`);
      }
      for (const [tag, dict] of Object.entries(entries)) owner.set(tag, dict);
      return () => {
        const current = dicts.get(ns);
        for (const [tag, dict] of Object.entries(entries)) {
          if (current?.get(tag) === dict) current.delete(tag);
        }
      };
    },
    bind(ns) {
      return (key) => dicts.get(ns)?.get(this.active)?.[key] ?? key;
    },
  };
  function createScope() {
    const cleanups = [];
    return {
      ctx: {
        locale,
        slots: { inject(_name, setup) { return setup() }, register() { return () => {} } },
        effect(setup) {
          const cleanup = setup();
          if (typeof cleanup === 'function') cleanups.push(cleanup);
          return cleanup;
        },
      },
      dispose() { for (const cleanup of cleanups.splice(0).reverse()) cleanup() },
    };
  }

  const first = createScope();
  assert.doesNotThrow(() => client.apply(first.ctx), '一次挂载只能注册一次词表');
  assert.deepEqual([...dicts.get(NS).keys()].sort(), ['en', 'ja', 'zh']);
  const t = locale.bind(NS);
  assert.equal(t('nav'), 'Adg 设置');
  locale.active = 'en';
  assert.equal(t('nav'), 'Adg settings');
  locale.active = 'ja';
  assert.equal(t('nav'), 'Adg 設定');
  first.dispose();
  assert.equal(dicts.get(NS).size, 0, '拆除后词条必须归还');

  const second = createScope();
  assert.doesNotThrow(() => client.apply(second.ctx), '热替换重挂不得撞已占用的词条');
  second.dispose();
});

test('漂移: 注入插件读得懂设置页写的开关与自定义正文，缺新键用新出厂默认', () => {
  withTempDir((dir) => {
    fs.writeFileSync(
      path.join(dir, STORE_NAME),
      `${JSON.stringify({ skillInjectEnabled: false, skillInjectText: '自定义正文' }, undefined, 2)}\n`,
    );
    assert.deepEqual(readInjectDefaults(), {
      skillInjectEnabled: false,
      skillInjectSkillsShared: [],
      skillInjectSkillsMainOnly: ['agsi-elegance', 'agent-sediment'],
      skillInjectText: '自定义正文',
      skillInjectTextSubagent: false,
    });
    fs.writeFileSync(path.join(dir, STORE_NAME), JSON.stringify({ skillInjectText: '' }));
    assert.deepEqual(readInjectDefaults(), {
      skillInjectEnabled: true,
      skillInjectSkillsShared: [],
      skillInjectSkillsMainOnly: ['agsi-elegance', 'agent-sediment'],
      skillInjectText: '',
      skillInjectTextSubagent: false,
    });
  });
});

test('漂移: 两组技能列表各走三条路径（合法数组如实 / 键缺失与非数组回落该组新默认 / 数组内坏项逐项丢弃）', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    for (const [key, fallback, other, otherDefault] of [
      ['skillInjectSkillsShared', [], 'skillInjectSkillsMainOnly', ['agsi-elegance', 'agent-sediment']],
      ['skillInjectSkillsMainOnly', ['agsi-elegance', 'agent-sediment'], 'skillInjectSkillsShared', []],
    ]) {
      for (const skills of [['thinking-framework'], ['thinking-framework', 'adg-doc-criterion'], []]) {
        fs.writeFileSync(file, JSON.stringify({ [key]: skills }));
        const got = readInjectDefaults();
        assert.deepEqual(got[key], skills, key + ' ' + JSON.stringify(skills) + ' 要被如实读出来');
        assert.deepEqual(got[other], otherDefault, '另一组保持出厂默认');
      }
      fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true }));
      assert.deepEqual(readInjectDefaults()[key], fallback, key + ' 键缺失要回落该组新默认');
      // 非数组：整项回落该组新默认
      for (const nonArray of ['thinking-framework', 1, true, null, {}]) {
        fs.writeFileSync(file, JSON.stringify({ [key]: nonArray }));
        assert.deepEqual(readInjectDefaults()[key], fallback, key + ' 非数组要回落该组新默认');
      }
      // 数组内坏项：逐项丢弃、保序去重、保留好项
      const partials = [
        { input: ['Elegant'], want: [] },
        { input: ['a/b'], want: [] },
        { input: ['thinking-framework', 'thinking-framework'], want: ['thinking-framework'] },
        { input: ['thinking-framework', 'Bad', 'adg-doc-criterion'], want: ['thinking-framework', 'adg-doc-criterion'] },
      ];
      for (const { input, want } of partials) {
        fs.writeFileSync(file, JSON.stringify({ [key]: input }));
        assert.deepEqual(readInjectDefaults()[key], want, key + ' 数组内坏项 ' + JSON.stringify(input) + ' 要逐项丢弃、保留好项');
      }
    }
  });
});

test('漂移: 只剩正文子代理开关；旧技能子代理布尔即使为 true 也不回流', async () => {
  await withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true, skillInjectSkillsSubagent: true, skillInjectTextSubagent: true }));
    const on = readInjectDefaults();
    assert.equal(on.skillInjectTextSubagent, true, '正文子代理 true 要被如实读出来');
    assert.equal(Object.hasOwn(on, 'skillInjectSkillsSubagent'), false, '旧技能子代理键不读不回流');
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true, skillInjectTextSubagent: false }));
    assert.equal(readInjectDefaults().skillInjectTextSubagent, false);
    fs.writeFileSync(file, JSON.stringify({ skillInjectEnabled: true }));
    assert.equal(readInjectDefaults().skillInjectTextSubagent, false, '键缺失要回落出厂默认 false');
  });
});

test('漂移: cordis.patch.yml 的 config 出厂值与登记表 default 一致', () => {
  const raw = fs.readFileSync(path.join(import.meta.dirname, '..', 'cordis.patch.yml'), 'utf8');
  const lines = raw.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === 'config:');
  assert.notEqual(start, -1, 'cordis.patch.yml 里要有 config: 块');
  const config = {};
  const re = /^        (\w+): (.*)$/;
  for (const line of lines.slice(start + 1)) {
    const match = re.exec(line);
    if (!match) break;
    const [, key, value] = match;
    if (value === "''") config[key] = '';
    else if (value === 'true') config[key] = true;
    else if (value === 'false') config[key] = false;
    else if (/^-?\d+$/.test(value)) config[key] = Number(value);
    else if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      config[key] = inner === '' ? [] : inner.split(',').map((item) => item.trim());
    } else if (value.startsWith("'") && value.endsWith("'")) config[key] = value.slice(1, -1);
    else assert.fail(`cordis.patch.yml 的 config.${key} 值认不出来：${JSON.stringify(value)}`);
  }
  assert.deepEqual(
    Object.keys(config).sort(),
    FIELDS.map((field) => field.key).sort(),
    'config 里的键集合必须与登记表逐项对上',
  );
  for (const field of FIELDS) {
    assert.deepEqual(config[field.key], field.default, `config.${field.key} 与登记表 default 不一致`);
  }
});

test('漂移: notify 的 readUserDefaults 认得设置页写下的那份文件', () => {
  withTempDir((dir) => {
    fs.writeFileSync(
      path.join(dir, STORE_NAME),
      `${JSON.stringify({ notifyTitle: '自定义标题', notifySound: false, notifyPersist: false }, undefined, 2)}\n`,
    );
    assert.deepEqual(readUserDefaults(), { notifyTitle: '自定义标题', notifySound: false, notifyPersist: false });
    // 生产路径是 `apply` 里 `defaults: () => readUserDefaults()`；这里照着接上。
    const request_ = resolveRequest({ message: '需要你登录' }, readUserDefaults());
    assert.equal(request_.title, '自定义标题');
    assert.equal(request_.silent, true);
    assert.ok(Number.isInteger(request_.disappearAfterMs), '关掉常驻后要给出存活毫秒');
  });
});

test('漂移: 没保存过设置文件时 notify 落到出厂默认，请求形状里不多写字段', () => {
  withTempDir(() => {
    assert.deepEqual(readUserDefaults(), { ...USER_DEFAULTS });
    assert.deepEqual(resolveRequest({ message: 'x' }), { message: 'x', title: USER_DEFAULTS.notifyTitle });
  });
});

// ── 同源路由 ──────────────────────────────────────────────────────────────────

test('GET /settings: 没保存过时三层里的第三层生效，并给出登记表与落点', () => {
  withTempDir((dir) => {
    const { route } = harness();
    return request(route, 'GET').then(async ({ status, json, headers }) => {
      assert.equal(status, 200);
      assert.equal(headers['content-type'], 'application/json; charset=utf-8');
      assert.equal(headers['cache-control'], 'no-store');
      assert.deepEqual(json.value, DEFAULTS);
      assert.deepEqual(json.origin, allDefaults());
      assert.deepEqual(json.stored, {});
      assert.deepEqual(json.unknown, []);
      assert.deepEqual(json.dropped, []);
      assert.deepEqual(json.fields, describeFields(listSkillNames(), [], await collectSectionOptions()));
      assert.equal(json.file, path.join(dir, STORE_NAME));
    });
  });
});

test('POST 写盘 + GET 读回：保存后 origin 变成 stored，文件是 0600 的原子写', () => {
  withTempDir((dir) => {
    const { route } = harness();
    return request(route, 'POST', { notifyTitle: '自定义标题', notifySound: false, notifyPersist: false })
      .then(({ status, json }) => {
        assert.equal(status, 200);
        assert.deepEqual(json.value, {
          ...DEFAULTS,
          notifyTitle: '自定义标题',
          notifySound: false,
          notifyPersist: false,
        });
        assert.deepEqual(json.origin, {
          ...allDefaults(),
          notifyTitle: 'stored',
          notifySound: 'stored',
          notifyPersist: 'stored',
        });
        const file = path.join(dir, STORE_NAME);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
          notifyTitle: '自定义标题',
          notifySound: false,
          notifyPersist: false,
        });
        assert.equal(fs.existsSync(`${file}.tmp`), false, '临时文件必须已经改名走');
        if (process.platform !== 'win32') {
          assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        }
        return request(route, 'GET');
      })
      .then(({ json }) => {
        assert.equal(json.value.notifyTitle, '自定义标题');
        assert.equal(json.stored.notifySound, false);
      });
  });
});

test('POST 是逐键合并不是整份替换：后一次保存不会抹掉前一次的键', () => {
  withTempDir(() => {
    const { route } = harness();
    return request(route, 'POST', { notifyTitle: 'A' })
      .then(({ status }) => {
        assert.equal(status, 200);
        return request(route, 'POST', { notifySound: false });
      })
      .then(({ status, json }) => {
        assert.equal(status, 200);
        assert.deepEqual(json.value, { ...DEFAULTS, notifyTitle: 'A', notifySound: false });
        assert.deepEqual(json.origin, { ...allDefaults(), notifyTitle: 'stored', notifySound: 'stored' });
      });
  });
});

test('POST: 空体、非 JSON、认不得的键一律 400，且什么也不落盘', () => {
  withTempDir((dir) => {
    const { route } = harness();
    const file = path.join(dir, STORE_NAME);
    return request(route, 'POST', {})
      .then(({ status, json }) => {
        assert.equal(status, 400);
        assert.equal(json.error, 'no settings provided');
        return request(route, 'POST', Buffer.from('{ not json', 'utf8'));
      })
      .then(({ status, json }) => {
        assert.equal(status, 400);
        assert.equal(json.error, 'no settings provided');
        return request(route, 'POST', { legacyFlag: true });
      })
      .then(({ status, json }) => {
        assert.equal(status, 400);
        assert.match(json.error, /^unknown setting "legacyFlag" \(not in lib\/schema\.mjs\)$/);
        assert.equal(fs.existsSync(file), false, '被拒的请求不许写盘');
      });
  });
});

test('POST: 值不合法 400 并点名是哪一格，且不动已保存的值', () => {
  withTempDir((dir) => {
    const { route, logged } = harness();
    return request(route, 'POST', { notifyTitle: '好标题' })
      .then(() => request(route, 'POST', { notifySound: 'yes' }))
      .then(({ status, json }) => {
        assert.equal(status, 400);
        assert.equal(json.field, 'notifySound');
        assert.equal(json.error, 'notifySound must be true or false');
        return request(route, 'GET');
      })
      .then(({ json }) => {
        assert.equal(json.value.notifyTitle, '好标题', '上一次保存的值要还在');
        assert.equal(json.origin.notifySound, 'default');
        const file = JSON.parse(fs.readFileSync(path.join(dir, STORE_NAME), 'utf8'));
        assert.deepEqual(file, { notifyTitle: '好标题' });
        assert.ok(logged.info.some((line) => line.includes('saved notifyTitle')));
      });
  });
});

test('插件 Config 是中间层：页面没保存过时用它，保存过的键以文件为准', () => {
  withTempDir(() => {
    // 认不得的 Config 键只警告、不进系统。
    const { route, logged } = harness({ notifyTitle: '来自 Config', notifyPersist: false, typoKey: 1 });
    assert.ok(
      logged.warn.some((line) => line.includes('ignoring unknown key "typoKey" in the plugin Config')),
    );
    return request(route, 'GET')
      .then(({ json }) => {
        assert.deepEqual(json.value, { ...DEFAULTS, notifyTitle: '来自 Config', notifyPersist: false });
        assert.deepEqual(json.origin, {
          ...allDefaults(),
          notifyTitle: 'configured',
          notifyPersist: 'configured',
        });
        return request(route, 'POST', { notifySound: false });
      })
      .then(({ json }) => {
        assert.equal(json.value.notifyTitle, '来自 Config', '没保存过的键仍由 Config 定');
        assert.equal(json.origin.notifyTitle, 'configured');
        assert.equal(json.origin.notifySound, 'stored');
        assert.equal(json.origin.notifyPersist, 'configured');
      });
  });
});

test('DELETE /settings: 删掉文件、回到 Config 与内置默认，日志说清「清掉了」', () => {
  withTempDir((dir) => {
    const { route, logged } = harness();
    const file = path.join(dir, STORE_NAME);
    return request(route, 'POST', { notifyTitle: 'A' })
      .then(() => request(route, 'DELETE'))
      .then(({ status, json }) => {
        assert.equal(status, 200);
        assert.equal(fs.existsSync(file), false);
        assert.deepEqual(json.value, DEFAULTS);
        assert.deepEqual(json.origin, allDefaults());
        assert.ok(logged.info.some((line) => line.includes('settings cleared')));
      });
  });
});

test('坏掉的设置文件不会让页面崩：坏值丢掉、认不得的键报出来', () => {
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    fs.writeFileSync(file, '{ this is not json');
    const { route, logged } = harness();
    return request(route, 'GET')
      .then(({ json }) => {
        assert.deepEqual(json.value, DEFAULTS);
        assert.deepEqual(logged.warn, [], '读不出 JSON 是「没保存过」，不是错误');
        fs.writeFileSync(
          file,
          `${JSON.stringify({ notifySound: 'nope', notifyTitle: '好的', legacyFlag: 2 }, undefined, 2)}\n`,
        );
        return request(route, 'GET');
      })
      .then(({ json }) => {
        assert.equal(json.value.notifyTitle, '好的');
        assert.equal(json.value.notifySound, DEFAULTS.notifySound);
        assert.deepEqual(json.dropped, ['notifySound']);
        assert.deepEqual(json.unknown, ['legacyFlag']);
        assert.ok(logged.warn.some((line) => line.includes('dropping notifySound="nope"')));
      });
  });
});

test('退役键的路由验收: 旧文件只读新默认+保留两键自定义正文；旧键不被静默写回，保存后磁盘只剩新键', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, STORE_NAME);
    const legacy = {
      skillInjectSkills: ['thinking-framework', 'my-skill'],
      skillInjectSkillsSubagent: true,
      skillInjectText: 'OLD-TAIL',
      skillInjectTextSubagent: true,
    };
    fs.writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n');
    const { route, logged } = harness();
    const got = await request(route, 'GET');
    assert.equal(got.status, 200);
    assert.deepEqual(got.json.value, {
      ...DEFAULTS,
      skillInjectText: 'OLD-TAIL',
      skillInjectTextSubagent: true,
    }, '旧技能两键不生效：新两组回到新出厂默认；自定义正文两键保留');
    assert.deepEqual(got.json.stored, { skillInjectText: 'OLD-TAIL', skillInjectTextSubagent: true }, '归一结果不含退役键');
    assert.deepEqual(got.json.unknown, [], '退役键不计 unknown');
    assert.deepEqual(got.json.dropped, []);
    assert.deepEqual(logged.warn, [], '读旧文件不告警');
    // 旧页面若 POST 已退役键，不接收为新设置（POST 的未知键契约仍然拒绝，不静默成功）。
    for (const retired of ['skillInjectSkills', 'skillInjectSkillsSubagent']) {
      const rejected = await request(route, 'POST', { [retired]: ['thinking-framework'] });
      assert.equal(rejected.status, 400, retired);
      assert.match(rejected.json.error, new RegExp('^unknown setting "' + retired + '"'));
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), legacy, '被拒请求不动磁盘');
    }
    // 页面按新登记表保存：从归一后的 stored 合并，旧键自然消失，无须迁移。
    const posted = await request(route, 'POST', { skillInjectSkillsShared: ['adg-doc-criterion'], skillInjectSkillsMainOnly: [] });
    assert.equal(posted.status, 200);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(saved, {
      skillInjectSkillsShared: ['adg-doc-criterion'],
      skillInjectSkillsMainOnly: [],
      skillInjectText: 'OLD-TAIL',
      skillInjectTextSubagent: true,
    });
    assert.equal('skillInjectSkills' in saved, false);
    assert.equal('skillInjectSkillsSubagent' in saved, false);
    assert.ok(posted.json.value.skillInjectSkillsShared[0] === 'adg-doc-criterion');
    assert.equal(posted.json.origin.skillInjectText, 'stored', '自定义正文仍沿用已存值');
  });
});

test('请求栅栏：非回环 Host、cross-site、外站 Origin 一律 403，不读也不写', () => {
  withTempDir(() => {
    const { route } = harness();
    return request(route, 'GET', undefined, { host: 'evil.example.com' })
      .then(({ status, json }) => {
        assert.equal(status, 403);
        assert.equal(json.error, 'forbidden');
        return request(route, 'GET', undefined, { 'sec-fetch-site': 'cross-site' });
      })
      .then(({ status }) => {
        assert.equal(status, 403);
        return request(route, 'POST', { notifyTitle: 'x' }, { origin: 'https://evil.example.com' });
      })
      .then(({ status }) => {
        assert.equal(status, 403);
        return request(route, 'GET', undefined, { origin: 'http://127.0.0.1:3080', referer: 'http://127.0.0.1:3080/' });
      })
      .then(({ status }) => {
        assert.equal(status, 200, '同源请求要放行');
      });
  });
});

test('connection 服务在场时以它的判定为准（不自己再判一次）', () => {
  withTempDir(() => {
    const routes = [];
    const ctx = {
      logger: { warn: () => {}, info: () => {}, debug: () => {} },
      get: (service) =>
        service === 'connection'
          ? {
              admit: (req) => (req.headers.host === '127.0.0.1:3080' ? undefined : { rejection: 401 }),
            }
          : undefined,
      inject: (_names, run) =>
        run({
          logger: ctx.logger,
          get: ctx.get,
          effect: (body) => body(),
          webServer: { register: (route) => routes.push(route) },
        }),
    };
    apply(ctx);
    return request(routes[0], 'GET', undefined, { host: 'elsewhere.local' })
      .then(({ status, json }) => {
        assert.equal(status, 401);
        assert.equal(json.error, 'unauthorized');
        return request(routes[0], 'GET');
      })
      .then(({ status }) => {
        assert.equal(status, 200, 'connection 放行就不该被结构栅栏拦下');
      });
  });
});

test('路由表：只有 /settings，方法只认 GET/POST/DELETE', () => {
  withTempDir(() => {
    const { route } = harness();
    return request(route, 'HEAD')
      .then(({ status, json }) => {
        assert.equal(status, 405);
        assert.equal(json.error, 'method not allowed');
        return request(route, 'GET', undefined, {}, '/other');
      })
      .then(({ status, json }) => {
        assert.equal(status, 404);
        assert.equal(json.error, 'not found');
      });
  });
});

test('R12 双清单文案: 中英文标题/标签精确，提示讲清默认、对象、顺序、统一组优先去重与正文最后；旧控件文案已删除', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const required = [
    "'group.skillInject': '技能注入'",
    "'group.skillInject': 'Skill injection'",
    "'field.skillInjectEnabled.label': '启用注入'",
    "'field.skillInjectEnabled.label': 'Enable injection'",
    "'field.skillInjectSkillsShared.label': '统一注入（调度者＋子代理）'",
    "'field.skillInjectSkillsShared.label': 'Shared injection (scheduler + subagents)'",
    "'field.skillInjectSkillsMainOnly.label': '仅调度者注入'",
    "'field.skillInjectSkillsMainOnly.label': 'Scheduler-only injection'",
    // 中文 hints：出厂默认为空/两项依次、对象、组内顺序、跨组优先去重、自定义正文最后。
    '出厂默认为空，所以默认不给任何子代理注入技能。加入本组的技能会同时注入调度者和全部子代理，组内按列表顺序取',
    '同名技能同时出现在两组时以本组为准，另一组的重复项忽略，调度者只收一次。自定义正文永远排在最后',
    '出厂默认依次为 agsi-elegance、agent-sediment。本组只注入调度者，任何子代理都收不到，也不受「正文也注入子代理」开关影响',
    '组内按列表顺序追加在「统一注入」之后；与统一组同名的项忽略，不会重复注入。自定义正文仍排在最后',
    '调度者的顺序固定为统一组技能 → 仅调度者组技能 → 本段',
    '子代理是否收到统一组技能与本开关无关，仅调度者组始终不注入子代理',
    // 自定义正文输入框的实际占位语：留空不追加，独立于技能文件。
    "skillInjectTextPlaceholder: '留空＝不追加自定义正文，也不读取任何技能文件'",
    "skillInjectTextPlaceholder: 'Leave empty to add no custom text; no skill file is read'",
    "placeholder: t('skillInjectTextPlaceholder')",
    // 默认统一组为空时列表中可见的提示：只说明本组不追加，不暗示整个调度者不注入。
    "skillEmpty: '（本组为空，不追加技能）'",
    "skillEmpty: '(this group is empty — it adds no skills)'",
    // 英文 hints：同一组事实。
    'Ships empty, so by default no skill is injected into any subagent. Skills added to this group are injected into both the scheduler and every subagent, in list order',
    'if the same skill appears in both groups, this group wins, the duplicate in the other group is ignored, and the scheduler receives it only once. Custom text always comes last',
    'Ships with agsi-elegance, then agent-sediment, in that order. This group is injected into the scheduler only; no subagent ever receives it, and the “Also inject text into subagents” toggle does not affect it',
    'Appended in list order after “Shared injection”; an item also present in the shared group is ignored here, so nothing is injected twice. Custom text still comes last',
    'The scheduler order is always shared-group skills → scheduler-only skills → this text',
    'whether subagents receive the skills listed in the shared group is unaffected, and scheduler-only skills never go to them',
  ];
  for (const snippet of required) assert.ok(source.includes(snippet), 'client.js 缺少文案/语义：' + snippet);
  for (const retired of ['skillInjectSkills', 'skillInjectSkillsSubagent']) {
    assert.equal(source.includes("'field." + retired + ".label'"), false, retired + ' 旧控件标签应删除');
    assert.equal(source.includes("'field." + retired + ".hint'"), false, retired + ' 旧控件提示应删除');
  }
  assert.ok(!source.includes('技能也注入子代理'), '旧布尔控件文案必须移除');
  assert.ok(!source.includes('Also inject skills into subagents'), '旧布尔控件英文文案必须移除');
  assert.ok(!source.includes('useSkillFile'), '旧占位语键已无引用');
  assert.ok(!source.includes('留空即使用所选技能') && !source.includes('Leave empty to use the selected skill'), '留空不得声称会读取技能文件');
  assert.ok(!source.includes('不注入技能正文') && !source.includes('no skill text will be injected'), '空组提示不得声称整段不注入');
});

test('R12/I13: 客户端 DICT 覆盖了每条登记项与分组的文案键（zh 与 en 各一份）', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const wanted = new Set(['meta.title', 'meta.description']);
  for (const field of FIELDS) {
    wanted.add(field.labelKey);
    wanted.add(field.hintKey);
    wanted.add(`group.${field.group}`);
    // enum 的每个选项各要一条 option.<键>.<值>（R12：少一份页面就显示裸键）。
    for (const value of field.allowValues ?? []) wanted.add(`option.${field.key}.${value}`);
  }
  for (const key of wanted) {
    const definitions = source.split(`'${key}':`).length - 1;
    assert.ok(definitions >= 2, `client.js 的 DICT 里 ${key} 只有 ${definitions} 份（需要 zh 与 en 各一份）`);
  }
});

test('R13: 设置页入口与侧边栏入口同 id、同一个页面组件', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes("const PANEL_ID = 'adg-settings'"), true, '面板 id 固定为 adg-settings');
  assert.equal(source.includes("name: 'sidebar.panellist'"), true, '侧边栏入口仍在');
  assert.equal(/name: 'settings\.section',\s*id: PANEL_ID,/.test(source), true, '设置页 section id 与侧边栏 id 同值');
  assert.equal(/name: 'settings\.section'[\s\S]{0,200}AdgSettingsPage/.test(source), true, '设置页入口渲染同一个 AdgSettingsPage');
  assert.equal(/name: 'settings\.section\.icon',\s*id: PANEL_ID,/.test(source), true, '设置页导航图标复用齿轮图标');
});

test('请求体有上限：超过 64KB 直接掐掉，答 400 且不写盘', () => {
  withTempDir((dir) => {
    const { route } = harness();
    const huge = Buffer.alloc(70 * 1024, 0x61);
    return request(route, 'POST', huge).then(({ status, req }) => {
      assert.equal(status, 400);
      assert.equal(req.destroyed, true, '超限的请求要被 destroy 掉');
      assert.equal(fs.existsSync(path.join(dir, STORE_NAME)), false);
    });
  });
});

test('validValue: sectionList 收「有序、可空、不重复、合法段名」的数组，返回新数组', () => {
  const field = fieldFor('harnessIdentitySectionExempt');
  assert.equal(field.kind, 'sectionList');
  assert.deepEqual(validValue(field, []), []);
  assert.deepEqual(validValue(field, ['harness:identity']), ['harness:identity']);
  assert.deepEqual(validValue(field, ['app:web-surface', 'harness:identity']), ['app:web-surface', 'harness:identity'], '保留顺序');
  const bad = [
    'harness:identity',
    ['harness:identity', 'harness:identity'],
    ['Harness:identity'],
    ['a/b'],
    ['a b'],
    [''],
    [1],
    ['x'.repeat(field.maxLength + 1)],
    Array.from({ length: field.maxItems + 1 }, (_, i) => 's:' + i),
    null, undefined, {}, 5,
  ];
  for (const value of bad) assert.equal(validValue(field, value), undefined, JSON.stringify(value));
});

test('validValue: keybinding 收规范串、拒非法串（至少一个修饰键 + 合法键名，修饰键顺序固定）', () => {
  const field = fieldFor('superPowerShortcut');
  assert.equal(field.kind, 'keybinding');
  for (const good of ['Ctrl+Alt+Shift+S', 'Ctrl+S', 'Alt+Shift+F5', 'Meta+ArrowUp', 'Ctrl+0', 'Ctrl+Alt+Delete']) {
    assert.equal(validValue(field, good), good, `${good} 应被接受`);
  }
  for (const bad of ['S', 'Ctrl+', 'Ctrl+Alt+S+', 'Shift+Ctrl+S', 'Ctrl+Ctrl+S', 'Ctrl+Alt+shift+s', 'Ctrl+Alt+Shift+SS', 'Ctrl+Alt+Shift+SpaceX', '', 'ctrl+s', 123, null, undefined, {}]) {
    assert.equal(validValue(field, bad), undefined, `${JSON.stringify(bad)} 应被拒`);
  }
});

test('sanitizeSectionList: 读侧逐项丢坏项、保序去重、超 maxItems 截断', () => {
  const field = fieldFor('harnessIdentitySectionExempt');
  assert.deepEqual(sanitizeSectionList(field, ['harness:identity', 'a/b', 'harness:identity', 'Bad', 'app:web-surface']), ['harness:identity', 'app:web-surface']);
  assert.deepEqual(sanitizeSectionList(field, ['Elegant']), []);
  assert.deepEqual(sanitizeSectionList(field, []), []);
  assert.equal(sanitizeSectionList(field, 'x'), undefined);
  const many = Array.from({ length: field.maxItems + 5 }, (_, i) => 's:' + i);
  assert.equal(sanitizeSectionList(field, many).length, field.maxItems);
});

test('I3: describeFields(..., sectionOptions) 给 kind=sectionList 附 options（拷贝）', () => {
  const sectionOptions = [
    { value: 'harness:identity', label: 'harness:identity', order: -1000, present: true, protected: false, preview: 'You are an AI agent' },
    { value: 'app:web-surface', label: 'app:web-surface', order: 10100, present: true, protected: false, preview: 'Web GUI' },
  ];
  const list = describeFields([], [], sectionOptions).find((f) => f.kind === 'sectionList');
  assert.deepEqual(list.options, sectionOptions);
  assert.notEqual(list.options, sectionOptions);
  assert.notEqual(list.options[0], sectionOptions[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(list)), list);
});

test('漂移: 段豁免 sectionList 的键/默认/界与 adg-harness-identity 一致', () => {
  const field = fieldFor('harnessIdentitySectionExempt');
  assert.equal(field.kind, 'sectionList');
  assert.equal(SECTION_EXEMPT_KEY, field.key);
  assert.deepEqual(field.default, [...SECTION_LIMITS.default]);
  assert.deepEqual(field.default, []);
  assert.equal(field.maxLength, SECTION_LIMITS.maxLength);
  assert.equal(field.maxItems, SECTION_LIMITS.maxItems);
  assert.equal(field.maxLength, HI_MAX_SEGMENT_NAME_LENGTH);
  assert.equal(field.maxItems, HI_MAX_SEGMENT_EXEMPT);
  for (const segment of ['harness:identity', 'app:web-surface', 'a.b:c-d']) {
    assert.notEqual(validValue(field, [segment]), undefined, segment);
  }
  for (const segment of ['-bad', 'a/b', 'a b', '']) {
    assert.equal(validValue(field, [segment]), undefined, JSON.stringify(segment));
  }
  withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    assert.deepEqual(readSectionExempt(file), []);
    fs.writeFileSync(file, 'not json');
    assert.deepEqual(readSectionExempt(file), []);
    fs.writeFileSync(file, JSON.stringify({ [SECTION_EXEMPT_KEY]: 'harness:identity' }));
    assert.deepEqual(readSectionExempt(file), []);
    fs.writeFileSync(file, JSON.stringify({ [SECTION_EXEMPT_KEY]: ['harness:identity', 'a/b', 'harness:identity', 'app:web-surface'] }));
    assert.deepEqual(readSectionExempt(file), ['harness:identity', 'app:web-surface']);
  });
});

test('漂移: 设置页登记的 harnessIdentityPresets 与 adg-harness-identity 的键/默认值/界一致（三层语义）', async () => {
  const field = fieldFor('harnessIdentityPresets');
  assert.equal(field.consumer, 'adg-harness-identity');
  assert.equal(field.kind, 'presetList');
  assert.equal(HI_PRESETS_KEY, field.key, '白名单键名两边要一致');
  assert.deepEqual(field.default, [...HI_LIMITS.default], '出厂白名单两边要一致');
  assert.equal(field.maxLength, HI_LIMITS.maxLength, '单个 preset id 的长度上限两边要一致');
  assert.equal(field.maxItems, HI_LIMITS.maxItems, '白名单条目上限两边要一致');
  assert.equal(HI_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');
  // 消费方读法：缺文件 / 缺键 / 非数组 → 出厂；数组全坏 → 空数组（＝谁都不覆盖）；合法数组如实采用。
  await withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    assert.deepEqual(readHarnessPresets(file), [...HI_LIMITS.default], '缺文件回落出厂白名单');
    fs.writeFileSync(file, '{}');
    assert.deepEqual(readHarnessPresets(file), [...HI_LIMITS.default], '缺键回落出厂白名单');
    fs.writeFileSync(file, 'not json');
    assert.deepEqual(readHarnessPresets(file), [...HI_LIMITS.default], '坏 JSON 回落出厂白名单');
    fs.writeFileSync(file, JSON.stringify({ [HI_PRESETS_KEY]: 'adg-ptc' }));
    assert.deepEqual(readHarnessPresets(file), [...HI_LIMITS.default], '非数组回落出厂白名单');
    fs.writeFileSync(file, JSON.stringify({ [HI_PRESETS_KEY]: ['-bad', 'a/b'] }));
    assert.deepEqual(readHarnessPresets(file), [], '数组全坏 → 空数组（谁都不覆盖）');
    fs.writeFileSync(file, JSON.stringify({ [HI_PRESETS_KEY]: ['standard', 'adg-ptc', 'standard'] }));
    assert.deepEqual(readHarnessPresets(file), ['standard', 'adg-ptc'], '合法数组如实采用（去重保序）');
  });
});

test('漂移: 设置页登记的 delegateModelSelection 与 adg-delegate 的键/默认值一致', () => {
  const field = fieldFor('delegateModelSelection');
  assert.equal(field.consumer, 'adg-delegate');
  assert.equal(field.kind, 'boolean');
  assert.equal(DELEGATE_SETTING_KEY, field.key, '键名两边要一致');
  assert.deepEqual(Object.keys(DELEGATE_DEFAULTS), [field.key], 'adg-delegate 读的键必须与登记表逐项对上');
  assert.equal(DELEGATE_DEFAULTS[field.key], field.default, '默认值两边一致');
  assert.equal(DELEGATE_STORE_NAME, STORE_NAME, '设置文件名是两个模块之间的契约');
  return withTempDir((dir) => {
    const file = path.join(dir, STORE_NAME);
    assert.equal(readDelegateModelSelection(file), false, '缺文件回落关');
    fs.writeFileSync(file, JSON.stringify({ [DELEGATE_SETTING_KEY]: true }));
    assert.equal(readDelegateModelSelection(file), true, '合法 true 如实读出');
    fs.writeFileSync(file, JSON.stringify({ [DELEGATE_SETTING_KEY]: 'false' }));
    assert.equal(readDelegateModelSelection(file), false, '字符串 false 也认');
    fs.writeFileSync(file, JSON.stringify({ [DELEGATE_SETTING_KEY]: 42 }));
    assert.equal(readDelegateModelSelection(file), false, '非法值回落关');
  });
});

test('漂移: 七份 vendored settings-file 副本与作者版逐字相同（tools/vendored.mjs 的哈希门）', () => {
  const report = checkVendored();
  assert.deepEqual(report.problems, [], '副本与作者版不一致：改作者版后跑 node tools/vendored.mjs --write');
  assert.equal(report.checked, 7, '七个消费方各一份副本');
});
test('漂移: 抹词开关 boolean 的键/默认与 adg-harness-identity 一致', () => {
  const field = fieldFor('harnessIdentityWordScrub');
  assert.equal(field.kind, 'boolean');
  assert.equal(WORD_SCRUB_KEY, field.key);
  assert.equal(field.default, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-settings-scrub-'));
  try {
    const file = path.join(dir, STORE_NAME);
    assert.equal(readWordScrub(file), true, 'missing -> default true');
    fs.writeFileSync(file, JSON.stringify({ [WORD_SCRUB_KEY]: false }));
    assert.equal(readWordScrub(file), false, 'explicit false honored');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('漂移: settings 的段候选目录与 harness-identity 的 SECTION_TARGETS / COMPLETE_PROTECTED 一致', () => {
  assert.deepEqual(SECTION_CATALOG.map((s) => s.name), HI_SECTION_TARGETS.map((s) => s.name));
  assert.deepEqual(SECTION_CATALOG.map((s) => s.order), HI_SECTION_TARGETS.map((s) => s.order));
  assert.deepEqual(SECTION_CATALOG.map((s) => s.complete), HI_SECTION_TARGETS.map((s) => s.complete));
  assert.deepEqual([...CATALOG_COMPLETE_PROTECTED], [...HI_COMPLETE_PROTECTED]);
  // 平台标为 complete:true 的段必须在 COMPLETE_PROTECTED 内（settings 侧镜像钉住，与 harness S6 同一条判据）。
  for (const s of SECTION_CATALOG) {
    if (s.complete === true) {
      assert.ok(CATALOG_COMPLETE_PROTECTED.includes(s.name), `complete 段 ${s.name} 必须列入 COMPLETE_PROTECTED`);
    }
  }
  // COMPLETE_PROTECTED 不得登记不存在的段名。
  for (const n of CATALOG_COMPLETE_PROTECTED) {
    assert.ok(SECTION_CATALOG.some((s) => s.name === n), `${n} 不在 SECTION_CATALOG 中`);
  }
});

test('collectSectionOptions: 无 systemPrompt 服务时退化为静态目录（无预览、present=null）', async () => {
  const options = await collectSectionOptions(undefined);
  assert.deepEqual(options.map((o) => o.value), SECTION_CATALOG.map((s) => s.name));
  for (const option of options) {
    assert.equal(option.present, null);
    assert.equal(option.preview, '');
    assert.equal(option.protected, false);
  }
});

test('collectSectionOptions: 有 systemPrompt 服务时用无 scope assemble() 取原文与在册', async () => {
  const served = [
    { name: 'harness:identity', text: 'You are an AI agent, powered by DeepSeek Harness.' },
    { name: 'app:web-surface', text: 'You are interacting with the user through the Web GUI.' },
    { name: 'deployment:persona-prefix', text: 'persona' },
  ];
  const ctx = { get: (service) => (service === 'systemPrompt' ? { assemble: async () => ({ sections: served }) } : undefined) };
  const options = await collectSectionOptions(ctx);
  const byName = Object.fromEntries(options.map((o) => [o.value, o]));
  assert.equal(byName['harness:identity'].present, true);
  assert.equal(byName['harness:identity'].preview, 'You are an AI agent, powered by DeepSeek Harness.');
  assert.equal(byName['app:web-surface'].present, true);
  assert.equal(byName['harness:source'].present, false);
  assert.equal(byName['harness:source'].preview, '');
});

test('collectSectionOptions: assemble 抛错时安全退化为静态目录', async () => {
  const ctx = { get: (service) => (service === 'systemPrompt' ? { assemble: async () => { throw new Error('boom'); } } : undefined) };
  const options = await collectSectionOptions(ctx);
  assert.deepEqual(options.map((o) => o.value), SECTION_CATALOG.map((s) => s.name));
  assert.equal(options[0].present, null);
});
