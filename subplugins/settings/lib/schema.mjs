// adg 设置框架的**唯一登记表**。
//
// 「加一项用户可配的东西」在这里只做两件事：往 FIELDS 里加一条，然后在
// subplugins/settings/client.js 的 DICT 里补两条文案（`field.<键>.label` / `.hint`）。宿主按 kind
// 校验、按界拒绝越界值；客户端按 kind 选控件、按 group 聚卡片 —— 两边的逻辑都不用改。
//
// 三条不变量（破了框架就不成立，见 subplugins/settings/design.md）：
//   I1 键名的真相只在本文件。读这些键的模块不 import 本包，只按文件契约读自己那几个键
//      （消费方是 subplugins/notify/lib/user-settings.mjs、subplugins/skill-inject/lib/user-settings.mjs 与
//      subplugins/tool-timeout-mgm/lib/user-settings.mjs），它们的自测里各有一条漂移检查：
//      核对读的键都还在这张表里、默认值与界也一致。
//   I2 每个字段的 `default` 都必须能通过自己的 `validValue` —— 页面「恢复默认」与宿主的
//      最后一层回退都指它，一个不合法或不合界的 default 会让设置页一开就是红的。
//   I3 kind 的种类与行为只在下面那张 `KIND_ENTRIES` 表里写一次：每种 kind 一条，一条说清
//      拒绝文案 / 写侧严格校验 / 读侧宽容校验 / 候选集来源 / 是不是有序列表。现有一共九种：
//      `boolean` / `string` / `integer` / `enum` / `skill` / `skillList` / `presetList` /
//      `sectionList` / `keybinding`。新增一种 kind = 在这张表里加一条 + 在客户端那两张表
//      （`client.js` 的 `KIND_FACETS` 与 `VIEWS`）各加一条；那是「改框架」，不属于「加一项」。
//      五种带候选集的专用 kind：`skill`（从技能根选一个）与 `skillList`（有序多选、可空）的候选由
//      宿主 GET 时实时枚举技能根（`lib/skills.mjs`）；`presetList`（有序多选、可空）的候选是宿主
//      向 agentPresets 服务现问出来的全部 preset（`lib/presets.mjs`）；`sectionList`（有序多选、
//      可空）的候选是当前 global 段的段名（`lib/sections.mjs`）；`keybinding` 收一条快捷键规范串。
//
// 为什么登记表住宿主侧：页面能写哪些键、什么值算合法，必须由宿主说了算（客户端只是画
// 控件）。一个手改过的设置文件、或一个越界的 POST，都不会把值带进系统。

import { validBoolean } from './settings-file.mjs';

/** 技能目录名的合法语法（与 subplugins/skill-inject/lib/section.mjs 的 SKILL_NAME 同一条正则；防路径穿越）。 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * agent preset id 的合法语法（与 subplugins/harness-identity/lib/section.mjs 的 PRESET_ID 同一条正则）。
 * 比技能名宽：允许大写、下划线、点与冒号，好容纳第三方 preset 的 id；但只收「一段标识符」——
 * 不许空白、不许斜杠、不许点开头（防的是把设置文件里的值当路径用）。
 */
const PRESET_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/**
 * 系统提示词段名（section name）的合法语法（与 subplugins/harness-identity/lib/section.mjs 的
 * SEGMENT_NAME 同一条正则）：小写字母/数字分段，段间用 `.` / `:` / `-` 连接，如
 * `harness:identity` / `app:web-surface`。挡住空白、斜杠、路径形状（防把值当路径用）。
 */
const SEGMENT_NAME = /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/;

/**
 * 快捷键（`kind: 'keybinding'`）的规范 Grammar —— 与 subplugins/super-power/lib/hotkey.mjs
 * 是同一套（super-power 不能 import 本包，本包也不能 import 它；两份实现靠漂移用例钉成一致）：
 *   Shortcut := Modifier ('+' Modifier)* '+' Key
 *   Modifier := 'Ctrl' | 'Alt' | 'Shift' | 'Meta'（按此顺序、不重复、至少一个）
 *   Key      := 'A'..'Z' | '0'..'9' | 'F1'..'F24' | 下面 NAMED 里的名字
 * 存的是一个**规范串**（人读、可显示、可手改）；匹配发生在浏览器半边，一律用 event.code。
 */
const KEYBINDING_MODIFIERS = Object.freeze(['Ctrl', 'Alt', 'Shift', 'Meta']);
const KEYBINDING_NAMED = new Set([
  'Enter', 'Escape', 'Space', 'Tab', 'Backspace', 'Delete', 'Insert',
  'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const KEYBINDING_MAX_LENGTH = 64;

/** 人读键名是否合法（字母 / 数字 / F1–F24 / 命名键）。 */
function isKeybindingKeyName(name) {
  if (typeof name !== 'string') return false;
  if (/^[A-Z]$/.test(name)) return true;
  if (/^[0-9]$/.test(name)) return true;
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(name)) return true;
  return KEYBINDING_NAMED.has(name);
}

/**
 * 校验并归一一条快捷键规范串：合法返回规范串（与输入相等），否则返回 `undefined`。
 * 严格：修饰键顺序固定、不重复、至少一个；键名必须在表里。
 */
export function normalizeKeybinding(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > KEYBINDING_MAX_LENGTH) return undefined;
  const parts = raw.split('+');
  if (parts.length < 2) return undefined;
  const name = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  let last = -1;
  for (const mod of mods) {
    const index = KEYBINDING_MODIFIERS.indexOf(mod);
    if (index < 0 || index <= last) return undefined;
    last = index;
  }
  if (mods.length === 0) return undefined;
  if (!isKeybindingKeyName(name)) return undefined;
  return parts.join('+');
}

/**
 * 有序列表类三种 kind 的项规则（差别只有「项长什么样」）。
 * `noun` 进拒绝文案，所以三种 kind 的 400 正文各说各的。
 */
const LIST_ITEM = Object.freeze({
  skillList: Object.freeze({ pattern: SKILL_NAME, noun: 'skill names (lowercase letters, digits and single hyphens)' }),
  presetList: Object.freeze({ pattern: PRESET_ID, noun: 'agent preset ids' }),
  sectionList: Object.freeze({ pattern: SEGMENT_NAME, noun: 'section names (lowercase letters, digits and . : -)' }),
});

/** 列表里的一项是否合法：是字符串、非空、不超长、合该 kind 的语法。 */
function itemAccepted(field, item, pattern) {
  return typeof item === 'string' && item.length > 0 && item.length <= field.maxLength && pattern.test(item);
}

/** 列表类 kind 的**写侧**（POST / Config）：有序、可空、每项合法、不许重复、不超条目上限。返回新数组。 */
function validList(field, raw, pattern) {
  if (!Array.isArray(raw) || raw.length > field.maxItems) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!itemAccepted(field, item, pattern) || seen.has(item)) return undefined;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * 列表类 kind 的**读侧**（手改过的设置文件）：逐项丢掉坏项、保序去重、超 `maxItems` 截断。
 * 非数组返回 `undefined`（调用方按 unknown / dropped 处理）。
 */
function sanitizeList(field, raw, pattern) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!itemAccepted(field, item, pattern) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= field.maxItems) break;
  }
  return out;
}

/** 列表类 kind 的拒绝文案（三种只差「项是什么」，所以共用一句话型）。 */
function listRefuse(field) {
  const item = LIST_ITEM[field.kind];
  return `${field.key} must be a list of at most ${field.maxItems} unique ${item.noun}, each at most ${field.maxLength} characters`;
}

/**
 * **kind 的唯一登记表**：一种 kind 一条，说的是它在宿主侧的四处行为。
 * 客户端那侧对应 `subplugins/settings/client.js` 的 `KIND_FACETS`（草稿 / 就地校验 / 请求体 / 显示）
 * 与 `VIEWS`（控件）—— 三张表各管一端，加一种 kind 要三处都加，`KINDS` 会当场对不上。
 *
 *   - `refuse(field)`     不合法的值该说什么（400 正文；客户端本地校验用同一套界）。
 *   - `valid(field, raw)` **写侧**：严格，`undefined` = 拒。
 *   - `read(field, raw)`  **读侧**：宽容（逐项丢坏项）；省略即与 `valid` 相同。
 *   - `options`           控件候选集从哪来（'skills' / 'presets' / 'sections'）；没有候选集就省略。
 *   - `list`              值是「有序数组」：读侧的逐项容错与 `normalizeSettings` 的截断告警都看它。
 */
const KIND_ENTRIES = Object.freeze({
  boolean: Object.freeze({
    refuse: field => `${field.key} must be true or false`,
    valid: (field, raw) => validBoolean(raw),
  }),
  string: Object.freeze({
    refuse: field =>
      field.allowEmpty === true
        ? `${field.key} must be a string of at most ${field.maxLength} characters (empty means "use the default")`
        : `${field.key} must be a non-empty string of at most ${field.maxLength} characters`,
    valid: (field, raw) => {
      if (typeof raw !== 'string') return undefined;
      if (raw.length > field.maxLength) return undefined;
      if (field.allowEmpty === true) return raw;
      if (raw.trim() === '') return undefined;
      return raw;
    },
  }),
  integer: Object.freeze({
    refuse: field => `${field.key} must be an integer between ${field.min} and ${field.max}`,
    valid: (field, raw) => {
      const value = integerValue(raw);
      if (value === undefined) return undefined;
      return value < field.min || value > field.max ? undefined : value;
    },
  }),
  enum: Object.freeze({
    refuse: field => `${field.key} must be one of: ${field.allowValues.join(', ')}`,
    // 严格相等：不折叠大小写、不 trim —— 内部值只有 allowValues 里那几个英文串。
    valid: (field, raw) => (typeof raw === 'string' && field.allowValues.includes(raw) ? raw : undefined),
  }),
  skill: Object.freeze({
    refuse: field =>
      `${field.key} must be a skill name (lowercase letters, digits and single hyphens), at most ${field.maxLength} characters`,
    valid: (field, raw) => (itemAccepted(field, raw, SKILL_NAME) ? raw : undefined),
    options: 'skills',
  }),
  skillList: Object.freeze({
    refuse: listRefuse,
    valid: (field, raw) => validList(field, raw, SKILL_NAME),
    read: (field, raw) => sanitizeList(field, raw, SKILL_NAME),
    list: true,
    options: 'skills',
  }),
  presetList: Object.freeze({
    refuse: listRefuse,
    valid: (field, raw) => validList(field, raw, PRESET_ID),
    read: (field, raw) => sanitizeList(field, raw, PRESET_ID),
    list: true,
    options: 'presets',
  }),
  sectionList: Object.freeze({
    refuse: listRefuse,
    valid: (field, raw) => validList(field, raw, SEGMENT_NAME),
    read: (field, raw) => sanitizeList(field, raw, SEGMENT_NAME),
    list: true,
    options: 'sections',
  }),
  keybinding: Object.freeze({
    refuse: field =>
      `${field.key} must be a key combination like Ctrl+Alt+Shift+S (modifiers Ctrl/Alt/Shift/Meta in that order + one key)`,
    // 合法就返回归一后的规范串（语义见下方 normalizeKeybinding 的 Grammar）。
    valid: (field, raw) => normalizeKeybinding(raw),
  }),
});

/** 支持的控件 / 校验类别（= 上面那张表的键，顺序即表序）。 */
export const KINDS = Object.freeze(Object.keys(KIND_ENTRIES));

/** 一个 kind 的登记项；认不得的 kind 按 `string` 处理（与收敛前的老行为相同）。 */
function kindEntry(field) {
  return KIND_ENTRIES[field.kind] ?? KIND_ENTRIES.string;
}
/**
 * 已退役的设置键：不出现在 FIELDS，也不得由页面再写入。
 * 读侧 normalizeSettings 对它们静默丢弃（既不进 settings，也不计 unknown / dropped、不告警）；
 * 下一次保存由调用方从归一后的 stored 出发，落盘的只有新键。旧默认值不做迁移。
 */
export const RETIRED_KEYS = Object.freeze(['skillInjectSkills', 'skillInjectSkillsSubagent']);
const RETIRED = new Set(RETIRED_KEYS);

/**
 * 字段登记表。数组顺序 = 页面顺序；`group` 相同的一组进同一张卡片。
 * `consumer` 记「谁读这个键」，改动时按它去核对消费方（不参与运行时）。
 *
 * 可选的显示 / 校验修饰（都只在这张表里写，宿主与客户端都不另立一份）：
 *   - `allowEmpty: true` —— 字符串允许空值（「留空 = 跟随默认」的语义由消费方定义）。
 *     不加这一条时，空串与全空白一律算非法值（I2 的默认值也必须能过自己的 validValue）。
 *   - `multiline: true` —— 客户端把它画成多行文本框（仍是 `kind: 'string'`，不是新 kind）。
 *   - `allowValues: [...]` —— `kind: 'enum'` 的取值集合（冻结数组）。客户端按它画下拉选项，
 *     宿主按它校验；两端都不另立一份界（R4）。
 *
 * `kind: 'skill'` 用 `maxLength` 作长度上限（与 string 同），并按 DSH 的技能名语法校验；
 * 它的下拉选项不写在这里，而是宿主 GET 时用 `lib/skills.mjs` 实时枚举技能根、塞进字段的
 * `options`（[{value, label}]），客户端照画。
 *
 * `kind: 'skillList'` 是「有序、可空」的技能名数组：同样用 `maxLength` 限每个技能名长度，另用
 * `maxItems` 限条目数；候选项同样由宿主 GET 时实时枚举塞进 `options`，客户端画成可增删/可排序的列表。
 * 写半边（`validValue`，POST 用）严格：任一项非法即整表拒；读半边（`sanitizeSkillList`，
 * `normalizeSettings` 读文件用）宽容：逐项丢弃坏项、保留好项（去重、保序、超 `maxItems` 截断）。
 */
export const FIELDS = Object.freeze([
  Object.freeze({
    key: 'skillInjectPresets',
    kind: 'presetList',
    group: 'skillInject',
    default: Object.freeze(['adg-ptc']),
    maxLength: 100,
    maxItems: 50,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectPresets.label',
    hintKey: 'field.skillInjectPresets.hint',
  }),
  Object.freeze({
    key: 'skillInjectEnabled',
    kind: 'boolean',
    group: 'skillInject',
    default: true,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectEnabled.label',
    hintKey: 'field.skillInjectEnabled.hint',
  }),
  Object.freeze({
    key: 'skillInjectSkillsShared',
    kind: 'skillList',
    group: 'skillInject',
    default: Object.freeze([]),
    maxLength: 100,
    maxItems: 50,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectSkillsShared.label',
    hintKey: 'field.skillInjectSkillsShared.hint',
  }),
  Object.freeze({
    key: 'skillInjectSkillsMainOnly',
    kind: 'skillList',
    group: 'skillInject',
    default: Object.freeze(['agsi-elegance', 'agent-sediment']),
    maxLength: 100,
    maxItems: 50,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectSkillsMainOnly.label',
    hintKey: 'field.skillInjectSkillsMainOnly.hint',
  }),
  Object.freeze({
    key: 'skillInjectText',
    kind: 'string',
    group: 'skillInject',
    default: '',
    allowEmpty: true,
    multiline: true,
    maxLength: 20000,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectText.label',
    hintKey: 'field.skillInjectText.hint',
  }),
  Object.freeze({
    key: 'skillInjectTextSubagent',
    kind: 'boolean',
    group: 'skillInject',
    default: false,
    consumer: 'adg-skill-inject',
    labelKey: 'field.skillInjectTextSubagent.label',
    hintKey: 'field.skillInjectTextSubagent.hint',
  }),
  Object.freeze({
    key: 'notifyTitle',
    kind: 'string',
    group: 'notify',
    default: 'DSH 通知',
    maxLength: 80,
    consumer: 'adg-notify',
    labelKey: 'field.notifyTitle.label',
    hintKey: 'field.notifyTitle.hint',
  }),
  Object.freeze({
    key: 'notifySound',
    kind: 'boolean',
    group: 'notify',
    default: true,
    consumer: 'adg-notify',
    labelKey: 'field.notifySound.label',
    hintKey: 'field.notifySound.hint',
  }),
  Object.freeze({
    key: 'notifyPersist',
    kind: 'boolean',
    group: 'notify',
    default: true,
    consumer: 'adg-notify',
    labelKey: 'field.notifyPersist.label',
    hintKey: 'field.notifyPersist.hint',
  }),
  Object.freeze({
    key: 'runCodeTimeoutSeconds',
    kind: 'integer',
    group: 'toolTimeout',
    default: 300,
    min: 1,
    max: 3600,
    consumer: 'adg-tool-timeout-mgm',
    labelKey: 'field.runCodeTimeoutSeconds.label',
    hintKey: 'field.runCodeTimeoutSeconds.hint',
  }),
  Object.freeze({
    key: 'harnessIdentityPresets',
    kind: 'presetList',
    group: 'harnessIdentity',
    default: Object.freeze(['adg-ptc']),
    maxLength: 100,
    maxItems: 50,
    consumer: 'adg-harness-identity',
    labelKey: 'field.harnessIdentityPresets.label',
    hintKey: 'field.harnessIdentityPresets.hint',
  }),
  Object.freeze({
    key: 'harnessIdentitySectionExempt',
    kind: 'sectionList',
    group: 'harnessIdentity',
    default: Object.freeze([]),
    maxLength: 100,
    maxItems: 20,
    consumer: 'adg-harness-identity',
    labelKey: 'field.harnessIdentitySectionExempt.label',
    hintKey: 'field.harnessIdentitySectionExempt.hint',
  }),
  Object.freeze({
    key: 'harnessIdentityWordScrub',
    kind: 'boolean',
    group: 'harnessIdentity',
    default: true,
    consumer: 'adg-harness-identity',
    labelKey: 'field.harnessIdentityWordScrub.label',
    hintKey: 'field.harnessIdentityWordScrub.hint',
  }),
  Object.freeze({
    key: 'superPowerShortcut',
    kind: 'keybinding',
    group: 'superPower',
    default: 'Ctrl+Alt+Shift+S',
    maxLength: KEYBINDING_MAX_LENGTH,
    consumer: 'adg-super-power',
    labelKey: 'field.superPowerShortcut.label',
    hintKey: 'field.superPowerShortcut.hint',
  }),
  Object.freeze({
    key: 'delegateModelSelection',
    kind: 'boolean',
    group: 'delegate',
    default: false,
    consumer: 'adg-delegate',
    labelKey: 'field.delegateModelSelection.label',
    hintKey: 'field.delegateModelSelection.hint',
  }),
]);

/** 内置默认值（I2：每一条都必须能通过 `validValue`）。 */
export const DEFAULTS = Object.freeze(
  Object.fromEntries(FIELDS.map((field) => [field.key, field.default])),
);

/** 一个键的登记项，或 `undefined`（``= 宿主不认识的键）。 */
export function fieldFor(key) {
  return FIELDS.find((field) => field.key === key);
}

/** 一个不合法的值该说什么：宿主的 400 正文，客户端的本地校验用同一套界。 */
export function refuseMessage(field) {
  return kindEntry(field).refuse(field);
}

/**
 * 整数字面量：一个真整数，或一个只由十进制数字组成的字符串。
 * 特意**不**用裸 `Number()`：`Number('')` 与 `Number(null)` 都是 0，那会把一个空值悄悄
 * 变成「0」带进系统；`1.5` 与 `' 1 '` 同样不算。
 */
function integerValue(raw) {
  if (typeof raw === 'number') return Number.isInteger(raw) ? raw : undefined;
  if (typeof raw === 'string' && /^-?\d+$/.test(raw)) return Number(raw);
  return undefined;
}

/**
 * 校验一个值：通过就返回规范化后的值，否则 `undefined`。
 * 布尔接受 `true` / `false` 与它们的字符串写法（设置页与手改的 JSON 都走这条路）。
 * 每种 kind 的判据只写在 `KIND_ENTRIES` 的 `valid` 里 —— 这张表只在这一处被查。
 */
export function validValue(field, raw) {
  return kindEntry(field).valid(field, raw);
}

/**
 * 读文件时的宽容版列表校验：数组里**逐项**丢掉坏项（非字符串 / 空串 / 超长 / 语法不合 / 重复项），
 * 保留好项（保序、去重、最多 `maxItems` 条）。非数组返回 `undefined`（调用方按 dropped 处理）。
 * 与 `validValue` 的严格面相对：写半边（POST）整表拒，读半边（normalizeSettings）逐项容错。
 *
 * 三个导出名只是把同一个 `sanitizeList` 绑到各自的项规则上（名字不动：消费方与自测按名字取）。
 */
export function sanitizePresetList(field, raw) {
  return sanitizeList(field, raw, PRESET_ID);
}

export function sanitizeSkillList(field, raw) {
  return sanitizeList(field, raw, SKILL_NAME);
}

export function sanitizeSectionList(field, raw) {
  return sanitizeList(field, raw, SEGMENT_NAME);
}

/**
 * 一份（可能被手改过的）设置：只留认得的键、只留合法的值。`skillList` 读侧逐项容错（见 sanitizeSkillList）。
 *
 * 读文件时用它的宽容面（坏值丢掉 + 警告），POST 时用它的严格面（宿主自己按 `validValue`
 * 逐键拒），两种调用共用同一套判据 —— 区别只在调用方怎么处理回报的三个列表。
 *
 * @returns {{settings: object, unknown: string[], dropped: string[]}}
 *   `unknown` = 登记表里没有、也不是已退役键的键；`dropped` = 认得的键但不合法的值。
 *   RETIRED_KEYS（旧技能清单与旧技能子代理布尔）静默跳过，不进 settings / unknown / dropped，也不告警。
 */
export function normalizeSettings(raw, logger, where = 'a settings file') {
  const settings = {};
  const unknown = [];
  const dropped = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { settings, unknown, dropped };
  }
  for (const [key, value] of Object.entries(raw)) {
    const field = fieldFor(key);
    if (field === undefined) {
      if (RETIRED.has(key)) continue;
      unknown.push(key);
      continue;
    }
    const entry = kindEntry(field);
    // 读侧：列表类走各自的宽容面，其余就是写侧那一条判据。
    const accepted = (entry.read ?? entry.valid)(field, value);
    if (accepted === undefined) {
      dropped.push(key);
      logger?.warn?.(
        `adg-settings: dropping ${key}=${JSON.stringify(value)} in ${where} (${refuseMessage(field)})`,
      );
      continue;
    }
    if (entry.list === true && Array.isArray(value) && accepted.length < value.length) {
      logger?.warn?.(
        `adg-settings: trimming ${key} in ${where} to ${accepted.length}/${value.length} valid unique entries`,
      );
    }
    settings[key] = accepted;
  }
  return { settings, unknown, dropped };
}

/**
 * 三层优先级：设置文件 > 本插件行的 Config > 内置默认，并回报每一格来自哪一层
 * （页面上的「当前生效」按 `origin` 标出来源）。
 */
export function buildEffective({ stored = {}, configured = {}, defaults = DEFAULTS } = {}) {
  const value = {};
  const origin = {};
  for (const field of FIELDS) {
    if (stored[field.key] !== undefined) {
      value[field.key] = stored[field.key];
      origin[field.key] = 'stored';
      continue;
    }
    if (configured[field.key] !== undefined) {
      value[field.key] = configured[field.key];
      origin[field.key] = 'configured';
      continue;
    }
    value[field.key] = defaults[field.key];
    origin[field.key] = 'default';
  }
  return { value, origin };
}

/**
 * 交给客户端 half 的登记表：只有数据、没有函数，可以原样 JSON 化。
 * 带候选集的 kind（`KIND_ENTRIES` 的 `options` 那一格）附带 `options: [{value, label, …}]`：
 * 技能 / 技能清单来自宿主实时枚举的技能根，presetList 来自宿主向 agentPresets 服务现问出来的
 * 全部 preset，sectionList 来自当前 global 段的段名。客户端照 `options` 画控件；其余字段原样。
 * @param {string[]} [skillNames] 当前可用技能名（缺省空数组）
 * @param {{value: string, label: string}[]} [presetOptions] 当前可选的 preset（缺省空数组）
 * @param {{value: string, label: string}[]} [sectionOptions] 当前可选的段（缺省空数组）
 */
export function describeFields(skillNames = [], presetOptions = [], sectionOptions = []) {
  const pools = { skills: skillNames, presets: presetOptions, sections: sectionOptions };
  return FIELDS.map((field) => {
    const source = kindEntry(field).options;
    if (source === undefined) return { ...field };
    // 技能名是字符串（选项值与显示名同形），preset / 段是 {value, label, …}：两种都拷成新对象再发出去。
    return {
      ...field,
      options: pools[source].map((option) => (typeof option === 'string' ? { value: option, label: option } : { ...option })),
    };
  });
}
