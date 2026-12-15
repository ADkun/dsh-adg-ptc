// adg-harness-identity 的「抹词」：把保留下来的提示词文本里的品牌指纹词换成中性说法，
// 其余内容与顺序原样保留。这是**保留但改词**，与本插件主体「整段删空」互补（见 design.md 第 1、3.6 节）。
//
// 词表出处（审计锚点，不是运行时依赖）：上游 `yexi-by/dsh-unrestricted@v0.2.19`（commit 6380eea）
// `src/rules.js` 的 `sanitizeSectionBrandText`。本仓自持一份、单点常量；同步流程见 design.md 第 3.6 节。
//
// 纯函数，不 import cordis、不读文件，可 node --test 直接测。

/**
 * 替换规则，**顺序即语义**（数组从头到尾逐条作用）：
 *   - E1–E4 是精确串（先整句/短语，避免被 E7 的 \bDSH\b 先拆掉）；
 *   - E5–E7 是正则（不分大小写的品牌词）；
 *   - C1–C4 是中文（C1 整句必须最先跑，否则被 C2/C3 拆碎；C4 靠前后边界护住 deepseek-chat 等模型 id）。
 * `find` 是字符串时用 split/join 全量替换，是 RegExp 时用 String.replace（带 g 即全部替换）。
 * @type {ReadonlyArray<{find: string | RegExp, replace: string}>}
 */
export const SCRUB_RULES = Object.freeze([
  // ── 英文（E1–E7）─────────────────────────────────────────────
  Object.freeze({ find: 'You help the user customize DeepSeek Harness itself.', replace: 'You help the user customize the host framework and its plugins.' }),
  Object.freeze({ find: 'Current DSH file policy:', replace: 'Current file policy:' }),
  Object.freeze({ find: 'The DSH file sandbox', replace: 'The file sandbox' }),
  Object.freeze({ find: 'the DSH file sandbox', replace: 'the file sandbox' }),
  Object.freeze({ find: /DeepSeek Harness/gi, replace: 'the host runtime' }),
  Object.freeze({ find: /powered by dsh/gi, replace: 'powered by the agent' }),
  Object.freeze({ find: /\bDSH\b/g, replace: 'the host runtime' }),
  // ── 中文（C1–C4）─────────────────────────────────────────────
  Object.freeze({ find: /该助手为\s*DeepSeek\s*[，,]\s*由深度求索公司创造[。.]?/gi, replace: '你是一个乐于助人的 AI 助手。' }),
  Object.freeze({ find: /由深度求索(?:公司)?(?:创造|开发|研发|打造|提供)/g, replace: '由通用 AI 平台提供' }),
  Object.freeze({ find: /深度求索(?:公司)?/g, replace: '通用 AI 平台' }),
  Object.freeze({ find: /(?<![A-Za-z0-9_-])DeepSeek(?![A-Za-z0-9_-])/gi, replace: 'AI 助手' }),
]);

/**
 * 承载宿主 checkout / Web GUI URL 的两条 runtime-context（`harness:source` / `app:web-surface`）。
 * 这两行的正文里除品牌词外还有真实安装路径、URL 与 checkout 记号 —— 本身就是指纹，故整条**删掉**
 * （refreshContext 只按名重解析「仍在 contexts 里」的项，删掉的可选项不会被重新加回，故安全）。
 */
export const HOST_IDENTITY_CONTEXTS = Object.freeze(['harness:source', 'app:web-surface']);

/** 被抹过词的 context 加这个后缀改名，使 refreshContext 不再按原名把宿主原文解析回来（见 design.md 3.6）。 */
export const SANITIZED_SUFFIX = ':sanitized';

/**
 * 对一段文本逐条抹词。非字符串 / 空串原样返回；其余内容与顺序不变；幂等（scrub(scrub(x)) === scrub(x)）。
 * @param {unknown} text
 * @returns {unknown} 抹词后的文本（非字符串透传原值）
 */
export function scrub(text) {
  if (typeof text !== 'string' || text === '') return text;
  let out = text;
  for (const { find, replace } of SCRUB_RULES) {
    out = typeof find === 'string' ? out.split(find).join(replace) : out.replace(find, replace);
  }
  return out;
}

/**
 * 对一次组装（assemble waterfall 的 PromptPresentation）做抹词，返回新的幂等对象：
 *   - sections：逐条把 text 抹词（保留 order/name/complete/replacement/retire/interpolate 等一切其它字段）；
 *   - contexts：先整条删掉 HOST_IDENTITY_CONTEXTS 两条值行；其余把 text 抹词，命中则改名加 :sanitized。
 * 只处理确实存在的数组；缺省字段原样保留。纯函数，不改入参。
 * @param {{sections?: any[], contexts?: any[]} & Record<string, any>} assembly
 * @returns {typeof assembly}
 */
export function scrubPresentation(assembly) {
  const next = { ...assembly };
  if (Array.isArray(assembly?.sections)) {
    next.sections = assembly.sections.map((section) => {
      const cleaned = scrub(section.text);
      return cleaned === section.text ? section : { ...section, text: cleaned };
    });
  }
  if (Array.isArray(assembly?.contexts)) {
    const contexts = [];
    for (const entry of assembly.contexts) {
      if (HOST_IDENTITY_CONTEXTS.includes(entry.name)) continue; // 两条值行整条删除
      const cleaned = scrub(entry.text);
      if (cleaned === entry.text) { contexts.push(entry); continue; }
      const name = typeof entry.name === 'string' && entry.name.endsWith(SANITIZED_SUFFIX)
        ? entry.name
        : String(entry.name) + SANITIZED_SUFFIX;
      contexts.push({ ...entry, name, text: cleaned });
    }
    next.contexts = contexts;
  }
  return next;
}
