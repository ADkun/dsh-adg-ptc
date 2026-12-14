// adg-tool-parallel 的可测内核：正文常量 + 正文变体（PTC 特例）+ 「这个 scope 是不是
// PTC 呈现」的判定 + 「这个 scope 当前看得见哪些工具、哪些能并发」的现算。
//
// 这个文件刻意不 import 任何 cordis API —— 只用纯函数与字符串常量，
// `node --test test` 能在零依赖下直接测它；index.mjs 只做"把内核接到 cordis 上"。
//
// ── 正文：通用主体 + 一句 PTC 特例 ──────────────────────────────────────
// 主体讲的是**平台通用**的并发调度：一次输出里可以发多个工具调用，平台按每个工具
// 自己的并发安全声明调度（声明了并发的并行跑，没声明的一律独占）。标准呈现与 PTC
// 呈现都成立 —— 依据：dsh-tools 的 `executionMode` 与两个执行器共用同一条
// `executeToolBatch` 并发通道，原生执行器的并发上限默认 10（见 design.md 第 5 节）。
// PTC 呈现只多一件事：那次"多个调用"落在同一个 `run_code` 程序里。所以它被降级成
// 追加**一句**特例（PTC_NOTE），只在 isPtcAgent 为真时接上。
//
// ── 判定：是不是 PTC 呈现（只决定正文变体，不再是注入门槛）────────────────
// 判定只用**公开 API**：`ctx.get('tools').selectExecutor(agent).describe(...)`。
// rc.5 起，工具呈现由每个 scope 的**执行器**决定（PTC 执行器 vs native 执行器）：
// `run_code` 是保留名、从不进任何 layer，所以 `view().visible` / `get('run_code')`
// 永远拿不到它 —— 旧判据在 rc.5 恒失效。真正的口径是"这个 scope 的执行器
// `describe(...)` 出来的结果里声明了 `run_code`"：PTC 执行器声明
// `knownNames: ['run_code']` 且 schemas 里就是 run_code；native 执行器不声明。
// 平台组装系统提示词时对执行器的那次调用正是 `describe(definitions(scope))`。
// 传 scope 时传**agent 对象本身** —— agent 的 scope key 就是这个实例。
//
// ── 清单：哪些工具能并发 ───────────────────────────────────────────────
// 正文里**不写死任何工具名**。工具集合会随 dsh 升级、随每个 agent 的工具面变化；
// 一份写死的清单一过期，模型就会拿过期清单下结论（"这个能并发"其实早变了）。
// 所以清单每次组装提示词时现算：取这个 scope 当前可见的工具定义，按平台调度器
// 同一口径分类（有并发安全声明 ⇒ 可并发，没有 ⇒ 独占），渲染成正文末尾一小节。
// 平台侧的同一个口径见 dsh-tools 的 `executionMode`：没有 `isConcurrencySafe`
// 就没有并发安全声明，一律独占；分类器抛错也一律独占。
// 注意：**不**用"无参调用 isConcurrencySafe({}) 去探测真假" —— 平台那份实现会先
// 校验参数，必填参数的工具会被误判成不安全。只看"有没有这个函数属性"。

/**
 * 平台保留的 PTC 呈现传输层工具名（也是本插件判定 PTC 呈现时用的那个名字）。
 *
 * 全仓库唯一允许出现在正文里的工具名，且只出现在 `PTC_NOTE` 那一句里。
 */
export const RUN_CODE_NAME = 'run_code';

/**
 * 注入正文的主体：**通用**表述，唯一真相源。index.mjs 只 import 它，不另抄一份。
 *
 * 这段话是**操作指引**（怎么把活拆成一次输出里的多个调用），不随会话变化 —— 所以
 * 它是常量。但它**不含任何工具名**（`run_code` 只在 PTC_NOTE 里）：工具名会过期
 * （见文件头），工具清单现算后追加在后面。
 */
export const GUIDE_TEXT = `## 并行执行（一次输出里多做）

动手前先想清楚：这轮要做的事能拆成哪些工具调用，它们之间有没有依赖。

- **无依赖的，一次全发**：互不影响、也不需要对方结果的调用，在同一次输出里一起发出去，不要拆成几轮。
- **有依赖的，串行接**：后一个要用前一个的输出，就把前一个的结果拿到手之后再发下一个 —— 别为了"多发几个"把有依赖的也一起发出去。
- **一次能干完的，别拆成多次**：多一轮就多一份上下文、多一次等待。

平台按每个工具**自己的并发安全声明**调度这些调用：声明了并发的真的并行跑；没声明的一律独占 —— 它不返回，排在它后面的调用就都等着（等于一道屏障）。所以你不用背下哪几个工具能并发：无依赖的调用一起发出去就是对的，最坏情况是独占的退化成串行，不报错、也不丢结果。唯一要留神的只有一点：别让一个慢调用挡在快调用前面。

并发的调用有平台上限，超出的那批会排队。
`;

/**
 * PTC 呈现专用的一句特例：把"一次输出里多发"落到 `run_code` 程序里。
 *
 * 只在这一种情况下追加：那个 scope 的执行器是 PTC 执行器（`isPtcAgent` 为真）。
 * 标准呈现的会话不该看到这段话 —— 它们没有 `run_code`，读到只会困惑。
 */
export const PTC_NOTE = `这场对话里的工具是经 \`run_code\` 调的：所谓「一次输出里多发」，就是在同一次 \`run_code\` 程序里并发 \`await tools.x()\` 把结果一起拿回来。`;

/**
 * 动态清单前面的一句过渡：告诉模型这份清单是**现算**的，别把它当常量。
 *
 * 同样**不含任何工具名** —— 它描述的是"清单怎么来的"，不是"清单里有什么"。
 */
export const CLASSIFICATION_NOTE = `下面这份清单是这次组装提示词时**从你当前可见的工具里现算**出来的：新工具出现、你的工具面变化，它都会跟着变。具体到某一次调用，平台仍按实参再判一次（参数不合法也算不安全），以调度结果为准。
`;

/**
 * 判定一个 scope 是不是 PTC 呈现（现在只用来选正文变体，不再决定注不注入）。
 *
 * 判据（公开 API，与平台组装提示词时对执行器的调用同源）：
 *   `ctx.get('tools').selectExecutor(agent).describe(tools.definitions(agent))`
 *   的结果里 `knownNames`（或兜底 `schemas`）含 `run_code`。
 *
 * 为什么等价于「这个 scope 是 PTC 呈现」（rc.5 契约，升级后重核 design.md 第 5 节）：
 *   - 呈现由每个 scope 的执行器决定：PTC 执行器 / native 执行器各注册一个，
 *     `selectExecutor(scope)` 沿 scope 链解析（最近优先，preset 覆盖其下 agent）。
 *   - `run_code` 是保留名、从不进任何 layer ⇒ `view().visible` 里永远没有它，
 *     旧的 `get('run_code')` 判据恒为 undefined，已失效。
 *   - PTC 执行器的 `describe` 返回 `knownNames:['run_code']`；native 的执行器
 *     只把可见工具投影成 schemas、不带 knownNames。所以"describe 结果里声明了
 *     run_code"就是"这个 scope 用 PTC 执行器"的公开判据。
 *
 * 为什么必须 try/catch：`selectExecutor` 在没有执行器时抛
 * `ToolExecutorUnavailableError`；PTC 执行器的 `describe` 要现造传输层（取 PTC
 * runtime 等），缺服务时会抛错。异常一律当作"不是 PTC"（→ 用通用正文）。
 *
 * @param {{get?: (name: string) => unknown}} ctx 插件挂载上下文
 * @param {unknown} agent 目标 agent（scope key 就是它自己）
 * @returns {boolean}
 */
export function isPtcAgent(ctx, agent) {
  try {
    if (ctx === null || typeof ctx !== 'object') return false;
    if (typeof ctx.get !== 'function') return false;
    if (agent === null || agent === undefined) return false;
    const tools = ctx.get('tools');
    if (tools === null || typeof tools !== 'object') return false;
    if (typeof tools.selectExecutor !== 'function') {
      // DSH 0.3.0：selectExecutor/definitions 已移除（tool-registry-roots）。PTC 根注册表下
      // ctx.tools.getAll(agent) 只列 run_code 这一个程序入口，据此判定 PTC。
      if (typeof tools.getAll === 'function') {
        try {
          const defs = tools.getAll(agent);
          if (Array.isArray(defs)
            && defs.some((d) => d !== null && typeof d === 'object' && d.name === RUN_CODE_NAME)) return true;
        } catch {
          // 落到下面的 return false。
        }
      }
      return false;
    }
    // 取这个 scope 的执行器：PTC 与 native 各注册一个，selectExecutor 沿 scope 链解析。
    const executor = tools.selectExecutor(agent);
    if (executor === null || typeof executor !== 'object') return false;
    if (typeof executor.describe !== 'function') return false;
    // describe 就是平台组装提示词时对执行器的那次调用
    // （dsh-tools 构造器：executor.describe(definitions(scope, toolSet))）。
    const definitions = typeof tools.definitions === 'function' ? tools.definitions(agent) : [];
    const description = executor.describe(definitions);
    if (description === null || typeof description !== 'object') return false;
    // 先查 knownNames（PTC 执行器显式声明 ['run_code']）；
    // 再兜底查 schemas 里有没有 name === 'run_code'（兼容只给 schemas 的版本）。
    if (Array.isArray(description.knownNames) && description.knownNames.includes(RUN_CODE_NAME)) {
      return true;
    }
    if (Array.isArray(description.schemas)
      && description.schemas.some((schema) => schema !== null && typeof schema === 'object' && schema.name === RUN_CODE_NAME)) {
      return true;
    }
    return false;
  } catch {
    // 判据本身抛错（无执行器 / PTC runtime 缺失等）—— 一律按"不是 PTC"处理。
    return false;
  }
}

/**
 * 把一个 scope 的可见工具定义分成"可并发"与"独占"两列。
 *
 * 口径与平台调度器同源（dsh-tools 的 `executionMode`）：定义上**有**
 * `isConcurrencySafe` 函数属性 ⇒ 平台会拿实参问它，答 true 就并行 ⇒ 归可并发；
 * **没有**这个属性 ⇒ 平台直接判独占。分类器存在但不是函数（形状不对）也归独占 ——
 * 平台那侧会调用失败并兜底成独占，这里提前一步兜底。
 *
 * 故意**不**去调用 `isConcurrencySafe`：平台那份实现会先校验参数，无参探测会把
 * 必填参数的工具误判成不安全。分类只回答"有没有声明"，具体某一次调用的结论
 * 交给平台（这一点也写进了 CLASSIFICATION_NOTE）。
 *
 * `run_code` 本身不进任何一列：它就是"一次调用里发多个子调用"的那个入口，
 * 把它列进清单里只会让模型去并发调用它自己。
 *
 * @param {Iterable<[string, unknown]>} visible 可见工具定义（Map 或条目数组）
 * @returns {{parallel: string[], exclusive: string[]}} 两列，按名称排序
 */
export function classifyVisibleTools(visible) {
  const parallel = [];
  const exclusive = [];
  try {
    if (visible === null || visible === undefined) return { parallel, exclusive };
    if (typeof visible[Symbol.iterator] !== 'function') return { parallel, exclusive };
    for (const entry of visible) {
      if (!entry) continue;
      const name = entry[0];
      const definition = entry[1];
      if (typeof name !== 'string' || name === '') continue;
      if (name === RUN_CODE_NAME) continue;
      const declared = definition !== null
        && typeof definition === 'object'
        && typeof definition.isConcurrencySafe === 'function';
      if (declared) parallel.push(name);
      else exclusive.push(name);
    }
  } catch {
    // 集合形状不认识（迭代器抛错等）—— 已经收进来的算命，剩下的不猜。
  }
  parallel.sort();
  exclusive.sort();
  return { parallel, exclusive };
}

/**
 * 把两列渲染成正文末尾的那一小节。
 *
 * 空列不渲染（一列都没有时返回空串，由调用方决定要不要渲染整节）。
 * 名字用反引号包起来：这是给模型看的清单，一眼能看出是工具名。
 *
 * @param {{parallel?: string[], exclusive?: string[]}} lists 分类结果
 * @returns {string}
 */
export function renderToolLists({ parallel, exclusive } = {}) {
  const safe = Array.isArray(parallel) ? parallel : [];
  const locked = Array.isArray(exclusive) ? exclusive : [];
  const lines = [];
  if (safe.length > 0) {
    lines.push('本次可并发（平台会并行跑它们）：' + safe.map((name) => '`' + name + '`').join('、'));
  }
  if (locked.length > 0) {
    lines.push('本次独占（它不返回，后面的都等着）：' + locked.map((name) => '`' + name + '`').join('、'));
  }
  return lines.join('\n');
}

/**
 * 组装完整正文：通用主体 + （PTC 呈现时）一句特例 + （清单现算成功时）一句过渡 + 两列清单。
 *
 * `ptc` 由调用方（`index.mjs` 的 text provider）用 `isPtcAgent(ctx, scope)` 现判后传入：
 * 内核不自己去判定，保持纯函数、可在测试里直接喂两种变体。
 *
 * 取工具的路径：`ctx.get('tools')` 拿 dsh-tools 的 ToolRuntime（cordis 的按名取服务，
 * 不需要 inject），再 `tools.view(scope)` 取**这个 scope** 当前看得见的工具集合 ——
 * view 按 scope 链解析（越近的 scope 覆盖越远的，global 层最后），所以传子代理的
 * scope 进去，看到的就是**那个 agent** 的工具面。ToolRuntime 是全局单例，它那几层
 * scoped layer 是共享的，所以不同 agent 各看各的视图。
 *
 * 整个函数体 try/catch：任何一步失败（服务不存在、view 抛错、返回形状不对）都只
 * 返回主体（PTC 呈现时连同那句特例），少一段清单不影响指引成立，绝不能让提示词
 * 组装炸掉。
 *
 * @param {{ctx?: unknown, scope?: unknown, ptc?: boolean}} input ctx、目标 scope（agent 实例）与呈现变体
 * @returns {string} 完整正文
 */
export function guideTextFor({ ctx, scope, ptc = false } = {}) {
  const body = ptc === true ? `${GUIDE_TEXT.trimEnd()}\n\n${PTC_NOTE.trimEnd()}\n` : GUIDE_TEXT;
  try {
    if (ctx === null || typeof ctx !== 'object') return body;
    if (typeof ctx.get !== 'function') return body;
    const tools = ctx.get('tools');
    if (tools === null || typeof tools !== 'object') return body;
    // 取「scope 当前可见的工具」：0.2.2 走 view().visible；0.3.0 起 view 移除，改用
    // ToolsService.visible(scope)（同形状 Map，含 PTC 下可绑定的工具），再兜底 getAll()。
    let visible;
    if (typeof tools.view === 'function') {
      const view = tools.view(scope);
      if (view !== null && typeof view === 'object') visible = view.visible;
    } else if (typeof tools.visible === 'function') {
      visible = tools.visible(scope);
    } else if (typeof tools.getAll === 'function') {
      const defs = tools.getAll(scope);
      if (Array.isArray(defs)) visible = defs.map((d) => [d && d.name, d]);
    }
    if (visible === undefined) return body;
    const lists = classifyVisibleTools(visible);
    const rendered = renderToolLists(lists);
    if (rendered === '') return body;
    // 常量都带结尾换行（照抄原文本块），拼接前先去掉，免得中间空出三行。
    return `${body.trimEnd()}\n\n${CLASSIFICATION_NOTE.trimEnd()}\n\n${rendered}\n`;
  } catch {
    // 现算失败只丢清单，不丢指引。
    return body;
  }
}