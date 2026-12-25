// adg-skill-tool 的纯内核：两个工具定义（`skill` 与 `list_all_skills`）的构造函数、技能名/相对路径
// 解析、渲染与官方同形的查找判据。零副作用、依赖全部注入（假 skills 服务与临时目录即可直测）。
//
// 为什么形状必须与官方 dsh-tool-skill / dsh-skill 逐字同形：
//   - 工具名 `skill`、入参 `name`、渲染文本必须含 `<skill_content name="…">` —— `dsh-adg-compact` 的技能
//     重注入（`skill-reinject.mjs`）只认事件里工具名 `skill` 与那份渲染文本；
//   - 与官方的**唯一**行为差异：不查 `invocation.modelInvocable`，所以 `disable-model-invocation: true`
//     的仅用户调用技能也能按精确名加载（那正是官方 skill 工具抛 `SKILL_NOT_MODEL_INVOCABLE` 的情形）；
//   - 另加 `<skill>/<相对 .md 路径>` 加载技能目录内的 .md 文件（官方没有这条入口），路径必须留在技能目录内。
//
// 设计、不变量与注册门控见 docs/design.md；测试指南见 docs/testing-guide.md。

import { realpath as fsRealpath, readFile as fsReadFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_EXCLUDED_SKILLS,
  SKILL_NAME_RE,
  composedPresetId,
  isSkillName,
  shouldShadowFor,
} from './preset-gate.mjs';

// `SKILL_NAME_RE` / `isSkillName` 只在 preset-gate.mjs 写一次，这里转出去给测试与调用方。
export { SKILL_NAME_RE, isSkillName };

/** 技能描述进单行目录时的上限（与官方 dsh-skill 的 `catalogDescription` 默认值相同）。 */
export const DESCRIPTION_MAX_LENGTH = 500;

/** 替代官方 skill 工具的工具名（必须是 `skill`：重注入只认这个名字）。 */
export const SKILL_TOOL_NAME = 'skill';

/** 列出全部可加载技能的工具名。 */
export const LIST_TOOL_NAME = 'list_all_skills';

/** `SKILL.md` 的小写形式：相对路径等于它时归为技能本体，不暴露成文件加载。 */
const SKILL_MD = 'skill.md';

// ---------------------------------------------------------------------------
// 加载目标解析
// ---------------------------------------------------------------------------

/**
 * 把 `skill` 工具的 `name` 入参解析成「加载技能本体」或「加载技能目录内的 .md 文件」。
 *
 * - 不含 `/`：必须是合法技能名（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`）→ `{ kind: "skill", skill }`；
 * - 含 `/`：第一段是技能名（同样必须合法），其余按 `/` 切段，每段非空、不是 `.` / `..`、不含
 *   反斜杠 / 冒号 / NUL；相对路径省略 `.md` 后缀时自动补上（`playbooks/prototype` 等于
 *   `playbooks/prototype.md`，因此永远只读 `.md` 文件）；
 * - 补齐后的相对路径大小写不敏感等于 `SKILL.md` → 归为**技能本体**（`SKILL.md` 是技能，不暴露成文件加载）；
 * - 其余 → `{ kind: "invalid", reason }`，`reason` 是清晰的英文原因。
 *
 * @param {unknown} raw 用户/模型给的 `name` 入参
 * @returns {{kind: 'skill', skill: string} | {kind: 'file', skill: string, rel: string} | {kind: 'invalid', reason: string}}
 */
export function parseLoadTarget(raw) {
  if (typeof raw !== 'string') return { kind: 'invalid', reason: 'skill name must be a string' };
  if (raw.length === 0) return { kind: 'invalid', reason: 'skill name is empty' };
  if (!raw.includes('/')) {
    return isSkillName(raw)
      ? { kind: 'skill', skill: raw }
      : { kind: 'invalid', reason: `"${raw}" is not a valid skill name` };
  }
  const segments = raw.split('/');
  const skill = segments[0];
  const rest = segments.slice(1);
  if (!isSkillName(skill)) {
    return { kind: 'invalid', reason: `"${skill}" is not a valid skill name` };
  }
  for (const segment of rest) {
    if (segment.length === 0) {
      return { kind: 'invalid', reason: `relative path "${raw}" has an empty segment` };
    }
    if (segment === '.' || segment === '..') {
      return { kind: 'invalid', reason: `relative path "${raw}" must not contain "." or ".." segments` };
    }
    if (segment.includes('\\') || segment.includes(':') || segment.includes('\0')) {
      return { kind: 'invalid', reason: `relative path "${raw}" must use "/" and stay inside the skill directory` };
    }
  }
  const rel = rest.join('/');
  const effectiveRel = rel.toLowerCase().endsWith('.md') ? rel : `${rel}.md`;
  if (effectiveRel.toLowerCase() === SKILL_MD) {
    return { kind: 'skill', skill };
  }
  return { kind: 'file', skill, rel: effectiveRel };
}

// ---------------------------------------------------------------------------
// 技能目录内文件的受控读取
// ---------------------------------------------------------------------------

/**
 * 读技能目录内的一个相对路径文件，并保证它留在 `baseDir` 之内。
 *
 * 两道守卫缺一不可：① 纯字符串校验（拒绝绝对路径与 `.` / `..` / 反斜杠 / 冒号 / NUL 段）后
 * `path.resolve` + `path.relative` 判包含；② 对 `baseDir` 与目标各自 `realpath` 后重新判包含
 * （防 symlink 越界）。读文件走注入的 `io.readFile`（默认 `node:fs/promises` 的 `readFile`）。
 *
 * @param {string} baseDir 技能目录（`resourceBase.path`）
 * @param {string} relPath 技能目录内的相对路径（`/` 分隔）
 * @param {{realpath?: (p: string) => Promise<string>, readFile?: (p: string, enc: string) => Promise<string>}} [io]
 * @returns {Promise<string>} 文件文本（UTF-8）
 */
export async function resolveContainedPath(baseDir, relPath, io = {}) {
  const realpath = typeof io?.realpath === 'function' ? io.realpath : fsRealpath;
  const readFile = typeof io?.readFile === 'function' ? io.readFile : fsReadFile;
  if (typeof baseDir !== 'string' || baseDir.length === 0) {
    throw new Error('skill directory is missing');
  }
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw new Error('relative path is empty');
  }
  if (path.isAbsolute(relPath) || relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw new Error(`path "${relPath}" escapes the skill directory`);
  }
  const segments = relPath.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\\') ||
      segment.includes(':') ||
      segment.includes('\0')
    ) {
      throw new Error(`path "${relPath}" escapes the skill directory`);
    }
  }
  const base = path.resolve(baseDir);
  const target = path.resolve(base, ...segments);
  const relative = path.relative(base, target);
  if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`path "${relPath}" escapes the skill directory`);
  }
  let realBase;
  try {
    realBase = await realpath(base);
  } catch (error) {
    throw new Error(`skill directory "${baseDir}" is not accessible`, { cause: error });
  }
  let realTarget;
  try {
    realTarget = await realpath(target);
  } catch (error) {
    const code = error?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new Error(`file "${relPath}" does not exist in the skill directory`, { cause: error });
    }
    throw new Error(`file "${relPath}" is not accessible`, { cause: error });
  }
  const realRelative = path.relative(realBase, realTarget);
  if (realRelative.length === 0 || realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
    throw new Error(`path "${relPath}" escapes the skill directory`);
  }
  try {
    return await readFile(realTarget, 'utf8');
  } catch (error) {
    throw new Error(`file "${relPath}" is not readable`, { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 目录描述与渲染（与官方 dsh-skill 逐字同形）
// ---------------------------------------------------------------------------

/**
 * 单行技能描述：空白归一、首尾去空白；超过 `maxLength` 时截到 `maxLength - 3` 再补 `...`。
 * 与官方 `catalogDescription` 逐字一致。
 *
 * @param {unknown} value 原始描述
 * @param {number} [maxLength] 上限（默认 `DESCRIPTION_MAX_LENGTH`）
 * @returns {string}
 */
export function catalogDescription(value, maxLength = DESCRIPTION_MAX_LENGTH) {
  const normalized = (typeof value === 'string' ? value : '').replaceAll(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}

/** 属性值转义（只用于 `<skill_content name="…">`）：`&` `"` `<`。 */
function escapeAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');
}

/** 文本转义（provider / 路径 / host / url / description）：`&` `<` `>`；**不用于正文**。 */
function escapeText(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** `resourceBase.host` 后缀：` on host "x"`（host 是 JSON 串，与官方同形）。 */
function hostSuffix(host) {
  return host === undefined ? '' : ` on host ${escapeText(JSON.stringify(host))}`;
}

/** `<skill_resources>` 里的两行（取决于 resourceBase 的 kind；与官方逐字同形）。 */
function renderResourceHint(skill) {
  const base = skill?.resourceBase;
  if (base === undefined || base === null) {
    return [
      `Resources for this skill are managed by provider "${escapeText(skill?.provider)}".`,
      'Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'directory') {
    return [
      `Base directory for this skill: ${escapeText(base.path)}${hostSuffix(base.host)}`,
      'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'url') {
    return [
      `Base URL for this skill: ${escapeText(base.url)}`,
      'Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'opaque') {
    return [
      `Resources for this skill: ${escapeText(base.description)}`,
      'Load referenced resources only as needed.',
    ];
  }
  return [
    `Resources for this skill are managed by provider "${escapeText(skill?.provider)}".`,
    'Load referenced resources only as needed.',
  ];
}

/**
 * `<skill_content>` 渲染，与官方 dsh-skill 的 `renderSkillContent` 逐字同形。
 *
 * 转义只作用于 name（属性）与 provider / 路径 / host / url / description（文本）；`content` 原样
 * 不转义 —— 官方注释明说正文 verbatim（技能正文是 Markdown，转义 `>` 会把引用块与表格写坏）。
 *
 * @param {{name: string, provider: string, resourceBase?: object, content: string}} skill
 * @returns {string}
 */
export function renderSkillContent(skill) {
  return [
    `<skill_content name="${escapeAttr(skill.name)}">`,
    '<skill_resources>',
    ...renderResourceHint(skill),
    '</skill_resources>',
    '',
    '<skill_instructions>',
    skill.content,
    '</skill_instructions>',
    '</skill_content>',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 跨主机查找判据（与官方 dsh-tool-skill 逐字同形）
// ---------------------------------------------------------------------------

/**
 * 造一个「按 agent 现取 lookup」的函数：`lookupFor` 的依赖注入版。
 * 每个依赖都在调用那一刻现取，服务缺席不抛（交给调用方按缺服务处理）。
 *
 * @param {{getWorkingDirectory?: () => any, getExecHostPolicy?: () => any}} deps
 * @returns {(agent: any, signal?: AbortSignal) => Promise<object>}
 */
export function createLookup({ getWorkingDirectory, getExecHostPolicy } = {}) {
  return async function lookup(agent, signal) {
    const policy = typeof getExecHostPolicy === 'function' ? getExecHostPolicy() : undefined;
    const canSwitch = policy?.canSwitchHosts?.(agent?.session);
    const switchable = canSwitch === true;
    const hostIsOnlyMachine = canSwitch === false;
    const workingDirectory = typeof getWorkingDirectory === 'function' ? getWorkingDirectory() : undefined;
    const host = workingDirectory?.host?.(agent?.session);
    if (host === undefined) {
      const cwd = await workingDirectory?.ensure?.(agent, signal);
      return { cwd, switchable, signal, scope: agent };
    }
    return { cwd: host.cwd, host: host.id, hostIsOnlyMachine, switchable, signal, scope: agent };
  };
}

/**
 * 这个技能在本次 lookup 的环境里能不能用（与官方 `usable` 逐字同形）：
 * 只有「只本机（`hostIsOnlyMachine === true`）且 lookup 有具体 host」时，才按 resourceBase 过滤 ——
 * 无 base / `url` 都能用；`directory` 必须正好在这台 host 上；`opaque` 不可用。
 *
 * @param {object} lookup
 * @param {{resourceBase?: object}} skill 技能摘要或定义
 * @returns {boolean}
 */
export function usable(lookup, skill) {
  if (lookup?.host === undefined || lookup?.hostIsOnlyMachine !== true) return true;
  const base = skill?.resourceBase;
  return base === undefined || base.kind === 'url' || (base.kind === 'directory' && base.host === lookup.host);
}

/**
 * 把技能的 resourceBase 换成「这次调用所在的机器」能用的形态（与官方 `located` 逐字同形）：
 * 无 base → `{}`；非 directory（url / opaque）原样复制；directory 在**可切换主机**时补上
 * `host: base.host ?? execHostPolicy.localAlias`，不可切换或缺策略时只留 `{ kind, path }`。
 *
 * @param {object | undefined} base 技能的 resourceBase
 * @param {object} lookup
 * @param {{localAlias?: string} | undefined} execHostPolicy
 * @returns {{resourceBase?: object}}
 */
export function located(base, lookup, execHostPolicy) {
  if (base === undefined || base === null) return {};
  if (base.kind !== 'directory') return { resourceBase: { ...base } };
  const policy = execHostPolicy;
  if (!lookup?.switchable || policy === undefined || policy === null) {
    return { resourceBase: { kind: 'directory', path: base.path } };
  }
  return { resourceBase: { kind: 'directory', path: base.path, host: base.host ?? policy.localAlias } };
}

/**
 * 工具 execute 里统一用的 lookup 解析：没有 agent（例如非会话调用）时回退
 * `{ signal, switchable: false }`（照官方），否则调注入的 lookup。
 */
async function lookupForExec(lookup, exec) {
  if (exec?.agent === undefined || exec?.agent === null) {
    return { signal: exec?.signal, switchable: false };
  }
  return await lookup(exec.agent, exec.signal);
}

/** 取 skills 服务，拿不到就抛（工具调用失败、而不是静默空结果）。 */
function requireSkills(getSkills) {
  const skills = typeof getSkills === 'function' ? getSkills() : undefined;
  if (skills === undefined || skills === null) {
    throw new Error('skills service is unavailable');
  }
  return skills;
}

/** 排除名单归一：缺省用 `DEFAULT_EXCLUDED_SKILLS`（与官方配置一致），其余按 Set 用。 */
function normalizeExcluded(excludedSkills) {
  if (excludedSkills === undefined) return new Set(DEFAULT_EXCLUDED_SKILLS);
  return excludedSkills instanceof Set ? excludedSkills : new Set(excludedSkills ?? []);
}

// ---------------------------------------------------------------------------
// 工具定义：skill
// ---------------------------------------------------------------------------

/** `skill` 工具的入参 schema（raw JSON Schema：平台直接收下，不 import @deepseek-ai/*）。 */
const SKILL_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: {
      type: 'string',
      description:
        'The exact skill name from the available skills list, or `<skill>/<relative path>` to load a `.md` file inside a skill directory (`.md` may be omitted).',
    },
  },
  required: ['name'],
};

/** `skill` 工具的输出 schema（与官方 dsh-tool-skill 同形；resourceBase 三分支 oneOf）。 */
const SKILL_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    provider: { type: 'string' },
    resourceBase: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', const: 'directory' },
            path: { type: 'string' },
            host: { type: 'string' },
          },
          required: ['kind', 'path'],
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', const: 'url' },
            url: { type: 'string' },
          },
          required: ['kind', 'url'],
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', const: 'opaque' },
            description: { type: 'string' },
          },
          required: ['kind', 'description'],
        },
      ],
    },
    content: { type: 'string' },
  },
  required: ['name', 'provider', 'content'],
};

const SKILL_DESCRIPTION =
  'Load the full instructions for any installed skill by its exact name, including skills marked ' +
  'user-invocable only that the built-in skill catalog hides. Also loads a `.md` file inside a skill ' +
  'directory when `name` is `<skill>/<relative path>` (for example `poteto-mode/playbooks/prototype`; `.md` may be omitted). ' +
  'To load a skill itself use its exact name — `SKILL.md` is the skill, not a file. Call `list_all_skills` ' +
  'to see every loadable skill name.';

/**
 * 构造替代官方 `skill` 的工具定义（`name` 必须是 `skill`：重注入只认它）。
 *
 * 唯一与官方不同的判据：**不查 `invocation.modelInvocable`**（仅用户调用技能也能加载）。
 * 其余（名字合法性、排除名单、可用性、`skill "${name}" is unknown or no longer available` 的报错、
 * 输出形状与渲染、`presentCall`、`host: "independent"`）与官方逐字同形。
 *
 * @param {{getSkills?: () => any, getWorkingDirectory?: () => any, getExecHostPolicy?: () => any, excludedSkills?: Set<string> | string[], io?: object}} deps
 * @returns {object} 平台直接收下的工具定义对象
 */
export function buildSkillTool({ getSkills, getWorkingDirectory, getExecHostPolicy, excludedSkills, io } = {}) {
  const excluded = normalizeExcluded(excludedSkills);
  const lookup = createLookup({ getWorkingDirectory, getExecHostPolicy });
  return {
    name: SKILL_TOOL_NAME,
    host: 'independent',
    description: SKILL_DESCRIPTION,
    parameters: SKILL_PARAMETERS,
    output: {
      schema: SKILL_OUTPUT_SCHEMA,
      render(_args, value) {
        return [{ type: 'text', text: renderSkillContent(value) }];
      },
    },
    isConcurrencySafe: () => true,
    presentCall(args) {
      if (args === null || typeof args !== 'object' || typeof args.name !== 'string') return undefined;
      return {
        card: 'generic',
        title: `Load skill ${args.name}`,
        kind: 'read',
        rawInput: args.name,
      };
    },
    async execute(args, exec) {
      const rawName = args !== null && typeof args === 'object' && typeof args.name === 'string' ? args.name : undefined;
      if (rawName === undefined) {
        throw new Error('skill: argument "name" must be a string');
      }
      const target = parseLoadTarget(rawName);
      if (target.kind === 'invalid') {
        throw new Error(`skill: ${target.reason}`);
      }
      const context = await lookupForExec(lookup, exec);
      const skills = requireSkills(getSkills);
      const list = await skills.list(context);
      const summary = Array.isArray(list)
        ? list.find((entry) => entry?.name === target.skill && usable(context, entry))
        : undefined;
      // 刻意不查 invocation.modelInvocable：仅用户调用技能也按精确名加载（本插件存在的理由）。
      if (excluded.has(target.skill) || summary === undefined) {
        throw new Error(`skill "${target.skill}" is unknown or no longer available`);
      }
      const definition = await skills.get(target.skill, context);
      if (definition === undefined || definition === null || !usable(context, definition)) {
        throw new Error(`skill "${target.skill}" is unknown or no longer available`);
      }
      const policy = typeof getExecHostPolicy === 'function' ? getExecHostPolicy() : undefined;
      const baseInfo = located(definition.resourceBase, context, policy);
      if (target.kind === 'skill') {
        return {
          name: definition.name,
          provider: definition.provider,
          ...baseInfo,
          content: definition.content,
        };
      }
      if (definition.resourceBase?.kind !== 'directory') {
        throw new Error(`skill "${target.skill}" has no directory resource base to load files from`);
      }
      let text;
      try {
        text = await resolveContainedPath(definition.resourceBase.path, target.rel, io);
      } catch (error) {
        throw new Error(`skill file "${target.skill}/${target.rel}" not found or unreadable`, {
          cause: error,
        });
      }
      return {
        name: `${target.skill}/${target.rel}`,
        provider: definition.provider,
        ...baseInfo,
        content: text,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// 工具定义：list_all_skills
// ---------------------------------------------------------------------------

const LIST_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

const LIST_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    skills: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['name', 'description'],
      },
    },
    incomplete: { type: 'boolean' },
  },
  required: ['skills'],
};

const LIST_INCOMPLETE_NOTICE =
  'Some skills could not be checked. Only confirmed skills are listed; discovery will be retried on the next call.';

const LIST_DESCRIPTION =
  'List every installed skill that the `skill` tool can load, including skills marked user-invocable ' +
  'only that the built-in skill catalog hides. Returns each skill name with its single-line description; ' +
  'read the full instructions by calling `skill` with the exact name.';

/**
 * 构造 `list_all_skills` 的工具定义（无参）：列出 `skill` 能加载的全部技能。
 *
 * 过滤：`!excludedSkills.has(name) && usable(lookup, s)`；排序：按 `name` 的码点字典序升序
 * （`<` / `>` 直接比较，不用 `localeCompare`：结果不随运行环境的区域设置变）；描述经
 * `catalogDescription` 压成单行（上限 500）。渲染每行 ``- `${name}`: ${description}``，不转义，
 * 空数组输出 `No skills are available.`。
 *
 * @param {{getSkills?: () => any, getWorkingDirectory?: () => any, getExecHostPolicy?: () => any, excludedSkills?: Set<string> | string[]}} deps
 * @returns {object} 平台直接收下的工具定义对象
 */
export function buildListTool({ getSkills, getWorkingDirectory, getExecHostPolicy, excludedSkills } = {}) {
  const excluded = normalizeExcluded(excludedSkills);
  const lookup = createLookup({ getWorkingDirectory, getExecHostPolicy });
  return {
    name: LIST_TOOL_NAME,
    host: 'independent',
    description: LIST_DESCRIPTION,
    parameters: LIST_PARAMETERS,
    output: {
      schema: LIST_OUTPUT_SCHEMA,
      render(_args, value) {
        const entries = Array.isArray(value?.skills) ? value.skills : [];
        const notice = value?.incomplete === true ? `\n\n${LIST_INCOMPLETE_NOTICE}` : '';
        if (entries.length === 0) {
          return [{ type: 'text', text: `No skills are available.${notice}` }];
        }
        const text = entries.map((entry) => `- \`${entry.name}\`: ${entry.description}`).join('\n');
        return [{ type: 'text', text: `${text}${notice}` }];
      },
    },
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      const context = await lookupForExec(lookup, exec);
      const skills = requireSkills(getSkills);
      const snapshot = await skills.snapshot(context);
      const raw = Array.isArray(snapshot?.skills) ? snapshot.skills : [];
      const entries = raw
        .filter((entry) => entry !== null && entry !== undefined && !excluded.has(entry.name) && usable(context, entry))
        .map((entry) => ({ name: entry.name, description: catalogDescription(entry.description) }));
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return !snapshot?.complete ? { skills: entries, incomplete: true } : { skills: entries };
    },
  };
}

// ---------------------------------------------------------------------------
// 注册：只给 adg-ptc 调度者的 agent.ctx（own layer）
// ---------------------------------------------------------------------------

/**
 * 按注册门控决定是否给这一个 agent 注册两个遮蔽工具，并真的注册。
 *
 * - 门控在 `lib/preset-gate.mjs`：**非子代理**且 preset 身份是 `adg-ptc` 才继续；不通过返回
 *   `{ status: "skipped", registered: [] }`、**零注册**；
 * - 注册只落 `agent.ctx.tools.register` —— 那是该 agent 自己的 own layer（近层遮蔽官方 `skill`，
 *   且不受 `restrict()` 只裁继承层的过滤）；
 * - `agent.ctx.tools.get` / `register` 缺一或不是函数 → **抛错**（fail-closed：不许把「没注册上」
 *   当成功；外层 `index.mjs` 会吞下并记日志，不拖垮其它 agent）；
 * - 注册抛的错消息命中 `/already registered in this scope/` → 当幂等吞掉（该名字仍记进 `registered`），
 *   别的错误照抛。
 *
 * @param {{agent?: any, ctx?: any, getSkills?: () => any, getWorkingDirectory?: () => any, getExecHostPolicy?: () => any, excludedSkills?: Set<string> | string[], io?: object}} deps
 * @returns {{status: 'skipped' | 'registered', registered: string[], dispose: () => void}} `dispose` 拆掉本次注册（供 preset 切换时重对齐用）
 */
export function registerShadowTools({
  agent,
  ctx,
  getSkills,
  getWorkingDirectory,
  getExecHostPolicy,
  excludedSkills,
  io,
} = {}) {
  const header = agent?.session?.header;
  const presetId = composedPresetId(ctx, agent);
  if (!shouldShadowFor(header, presetId)) return { status: 'skipped', registered: [], dispose() {} };
  const tools = agent?.ctx?.tools;
  const get = tools?.get;
  const register = tools?.register;
  if (typeof get !== 'function' || typeof register !== 'function') {
    throw new Error(
      'adg-skill-tool: agent.ctx.tools.get / register 不是函数（API 形状变了）—— ' +
        '拒绝把「没注册」当成「已遮蔽」',
    );
  }
  const deps = { getSkills, getWorkingDirectory, getExecHostPolicy, excludedSkills, io };
  const definitions = [buildSkillTool(deps), buildListTool(deps)];
  const registered = [];
  const disposers = [];
  const dispose = () => {
    for (const disposer of disposers.splice(0)) {
      try {
        disposer();
      } catch {
        // 拆除失败不掩盖主流程（scope 可能已拆）
      }
    }
  };
  for (const definition of definitions) {
    try {
      const disposer = register.call(tools, definition);
      if (typeof disposer === 'function') disposers.push(disposer);
    } catch (error) {
      if (!/already registered in this scope/.test(String(error?.message ?? error))) {
        dispose();
        throw error;
      }
    }
    registered.push(definition.name);
  }
  return { status: 'registered', registered, dispose };
}
