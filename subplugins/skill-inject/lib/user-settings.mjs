// adg-skill-inject 侧的「用户设置」：读 adg-settings 那一页写下的注入开关、注入技能与注入正文。
//
// 为什么直接读文件、不 import `adg-settings` 那个包：两者是各自独立的插件包，profile 里
// 可能只装了其中一个（import 一个解析不到的包会在挂载期把整个插件炸掉）。设置文件是两个
// 模块之间**唯一**的契约，所以「设置页保存后立即生效」是真的 —— 每次组装系统提示词都重读
// 一次文件，不是热重载、也不需要重启 dsh。
//
// 键名与界的真相在 dsh-adg-ptc/subplugins/settings/lib/schema.mjs（本文件只**读**、不定义）。
// subplugins/settings/test/settings.test.mjs 里有一条跨模块的漂移检查：核对本文件读的五个键都还在
// 登记表里、默认值与长度上限也一致。认不得的键、多出来的键一律忽略。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 与 adg-settings 的 STORE_NAME 同名（文件契约，两个模块各核一次）。 */
export const STORE_NAME = 'adg-settings.json';

/** 「注入正文」的长度上限：与登记表上 `skillInjectText` 的 `maxLength` 一致。 */
export const MAX_TEXT_LENGTH = 20000;

/** 「注入哪些技能」里每个技能名的长度上限：与登记表上 `skillInjectSkills` 的 `maxLength` 一致。 */
export const MAX_SKILL_LENGTH = 100;

/** 「注入哪些技能」的条目上限：与登记表上 `skillInjectSkills` 的 `maxItems` 一致。 */
export const MAX_SKILLS = 50;

/**
 * 五项出厂默认：与登记表（`subplugins/settings/lib/schema.mjs` 的 `DEFAULTS`）逐项一致。
 * `skillInjectSkills` 是有序技能目录名数组（`<DSH_HOME>/skills/<名字>/SKILL.md`），出厂一份执行框架；
 * `skillInjectText: ''` 指「设置页没填自定义正文」，非空白时它**永远排在所有技能正文之后**；
 * `skillInjectSkillsSubagent` / `skillInjectTextSubagent` 分别控制「技能」与「正文」要不要也注入子代理
 * （默认都关 ＝ 只注入调度者）。
 */
export const USER_DEFAULTS = Object.freeze({
  skillInjectEnabled: true,
  skillInjectSkills: Object.freeze(['execution-framework']),
  skillInjectSkillsSubagent: false,
  skillInjectText: '',
  skillInjectTextSubagent: false,
});

/** 设置文件的落点（与 `subplugins/settings/index.js` 的 `settingsFile()` 同一口径）。 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

/** `true` / `false` 与它们的字符串写法都算；别的都算「没写这一项」。 */
function validBoolean(value) {
  if (value === true || value === false) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

/** 技能名语法与 DSH 的 `isSkillName` 一致：小写字母/数字，段间单连字符。含路径分隔符即不合法。 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * 宽容读法：**逐项丢弃坏项、保留好项**（顺序不变）。坏项＝非字符串 / 空串 / 超长 /
 * 非法技能名（含 `../` 这类路径穿越）/ 重复项；保留的项按出现顺序去重，最多 MAX_SKILLS 条。
 * 非数组（读不出“列表”这个形状）才返回 `undefined`，让调用方回落出厂默认列表。
 * 全被丢掉时返回空数组 `[]`（＝不注入任何技能正文），与「列表为空」同义。返回全新数组。
 */
function validSkillList(value) {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_SKILL_LENGTH || !SKILL_NAME.test(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_SKILLS) break;
  }
  return out;
}

/** 出厂默认的一份浅拷贝（数组也是新的），供读取失败 / 缺项时回落，避免调用方改到冻结的 USER_DEFAULTS。 */
function factoryDefaults() {
  return {
    skillInjectEnabled: USER_DEFAULTS.skillInjectEnabled,
    skillInjectSkills: [...USER_DEFAULTS.skillInjectSkills],
    skillInjectSkillsSubagent: USER_DEFAULTS.skillInjectSkillsSubagent,
    skillInjectText: USER_DEFAULTS.skillInjectText,
    skillInjectTextSubagent: USER_DEFAULTS.skillInjectTextSubagent,
  };
}

/**
 * 一份（可能被手改过的）设置文件里读得出来的五项；缺项 / 坏项一律回落到出厂默认。
 *
 * 读不出来（文件不存在 / 不是 JSON / 不是对象）就是「页面还没保存过」，**不抛错**：
 * 注入本身才是主线，一份坏掉的设置文件不该让系统提示词组装挂掉。
 */
export function readUserDefaults(file = settingsFile()) {
  const defaults = factoryDefaults();
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return defaults;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const text =
    typeof raw.skillInjectText === 'string' && raw.skillInjectText.length <= MAX_TEXT_LENGTH
      ? raw.skillInjectText
      : defaults.skillInjectText;
  return {
    skillInjectEnabled: validBoolean(raw.skillInjectEnabled) ?? defaults.skillInjectEnabled,
    skillInjectSkills: validSkillList(raw.skillInjectSkills) ?? defaults.skillInjectSkills,
    skillInjectSkillsSubagent: validBoolean(raw.skillInjectSkillsSubagent) ?? defaults.skillInjectSkillsSubagent,
    skillInjectText: text,
    skillInjectTextSubagent: validBoolean(raw.skillInjectTextSubagent) ?? defaults.skillInjectTextSubagent,
  };
}
