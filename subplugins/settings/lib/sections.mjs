// 设置页「段过滤管理」的候选来源与原文预览。
//
// 为什么在这里枚举、而不是让设置页静态写死三行：需求要「段名 + 原文预览 + 当前状态」。
// 原文只能问系统提示词服务要。平台的 SystemPrompt 是全局服务（extends Service，名字
// systemPrompt），设置页用 ctx.get('systemPrompt') 惰性问它（与问 webServer / agentPresets
// 同一套写法），再调**无 scope** 的 assemble() —— 无 scope 时只装 global 提供者，返回的
// sections[] 正是三段固定话术的**原文**（assemble 会把函数型 text 解析成字符串）。
//
// 拿不到服务 / assemble 抛错 / 超时：退回静态 SECTION_CATALOG（只有段名与 order，无原文预览）。
// 这条退化路径保证「设置页永远列得出这三段、永远能勾选豁免」，只是少一段原文预览。
//
// 不采用「agent/created 时由 harness-identity 写嗅探缓存」那条兜底：那会多一个跨插件文件契约，
// 而全局 assemble() 这条路径可用（systemPrompt 是全局服务），静态 catalog 又足以覆盖退化场景，
// 故从简（少一处每会话落盘、少一条跨包契约）。这是本次选定的 B3 路径。

/**
 * 静态段清单（候选的兜底）：与 subplugins/harness-identity/lib/section.mjs 的 SECTION_TARGETS
 * 逐项同名同 order 同 complete。settings 不能 import 那个包（profile 里可能只装一半），故镜像一份；
 * 两边靠 subplugins/settings/test 的一条漂移用例钉住（名字 / order / complete / COMPLETE_PROTECTED 逐项相等）。
 * 顺序即页面顺序。complete 是平台当前快照（三段均 false），平台升级后随 harness-identity 一起复核。
 */
export const SECTION_CATALOG = Object.freeze([
  Object.freeze({ name: 'harness:identity', order: -1000, complete: false }),
  Object.freeze({ name: 'harness:source', order: 10000, complete: false }),
  Object.freeze({ name: 'app:web-surface', order: 10100, complete: false }),
]);

/**
 * 绝不允许被过滤（遮蔽）的段名 —— 与 harness-identity 的 COMPLETE_PROTECTED 同一份（镜像）。
 * complete:true 的段一旦被同名空段遮蔽，scoped 同名整条替换（dsh-scope 的 src/store.ts:208-216）
 * 会把那条 section 连同 complete 标志一并丢掉，于是 dsh-system-prompt 在 src/index.ts:688 早返回
 * 其余所有非空段 —— 系统提示词变成其余段拼起来，并非空串（空串只在 complete 段自身 text 本为空时
 * 出现）。assemble() 输出不带 complete 标志，运行时仍无法判定，故只能静态登记。
 * 判据（与 harness-identity 同一条）：SECTION_CATALOG 里每个 complete:true 的段，其 name 必须在本名单
 * 内；名单每一项也必须是 SECTION_CATALOG 里真实存在的段名。漂移用例同时钉住「本名单 ≡ harness-identity
 * 的 COMPLETE_PROTECTED」与「complete:true 段 ⊆ 本名单」。当前三段均非 complete、名单为空。
 */
export const COMPLETE_PROTECTED = Object.freeze([]);

/** 原文预览的长度上限（字符）；超长截断并加省略号，避免把整段长文本塞进 GET 响应。 */
const PREVIEW_LIMIT = 600;

/** assemble() 的最长等待（毫秒）：设置页读一次不该被一个卡住的 provider 拖死。 */
const ASSEMBLE_TIMEOUT_MS = 1500;

function previewOf(text) {
  if (typeof text !== 'string' || text === '') return '';
  return text.length > PREVIEW_LIMIT ? text.slice(0, PREVIEW_LIMIT) + '…' : text;
}

/**
 * 问全局 systemPrompt 服务要一份「按段名索引的原文」。拿不到 / 抛错 / 超时一律返回 null（＝退化为静态）。
 * @param {{get?: Function}} [ctx]
 * @returns {Promise<Map<string, {text: string}> | null>}
 */
async function liveSections(ctx) {
  try {
    const service = ctx?.get?.('systemPrompt');
    if (service === undefined || service === null || typeof service.assemble !== 'function') return null;
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(undefined), ASSEMBLE_TIMEOUT_MS);
    });
    const assembly = await Promise.race([Promise.resolve(service.assemble()), timeout]);
    clearTimeout(timer);
    const sections = Array.isArray(assembly?.sections) ? assembly.sections : null;
    if (sections === null) return null;
    const byName = new Map();
    for (const section of sections) {
      if (section && typeof section.name === 'string') {
        byName.set(section.name, { text: typeof section.text === 'string' ? section.text : '' });
      }
    }
    return byName;
  } catch {
    return null;
  }
}

/**
 * 给设置页的候选：每段 {value, label, order, present, protected, preview}。
 * value 与 label 都是段名（语言中立的稳定标识）；preview 是原文预览（拿不到为空串）；
 * present：true/false 表示当前 global 层是否注册了该段（退化为静态时是 null＝未知）。
 * @param {{get?: Function}} [ctx]
 * @returns {Promise<{value: string, label: string, order: number, present: boolean|null, protected: boolean, preview: string}[]>}
 */
export async function collectSectionOptions(ctx) {
  const live = await liveSections(ctx);
  return SECTION_CATALOG.map(({ name, order }) => {
    const found = live === null ? undefined : live.get(name);
    return {
      value: name,
      label: name,
      order,
      present: live === null ? null : found !== undefined,
      protected: COMPLETE_PROTECTED.includes(name),
      preview: previewOf(found?.text),
    };
  });
}
