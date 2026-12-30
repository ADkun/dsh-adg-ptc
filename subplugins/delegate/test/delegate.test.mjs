// adg-delegate 的单元测试（零依赖：node:test + node:assert/strict）。
//
// 覆盖 design.md 的不变量（用例编号与 testing-guide.md 的「用例总表」一一对应）。
// 全程不写磁盘、不起 cordis、不碰真会话；唯一的外部真件是 `@deepseek-ai/dsh-tools` 的
// 真 `defineTool`（作者侧 schema 方言写错必须当场炸，这是 D1 的全部意义）。
//
// 跑法：cd subplugins/delegate && node --test test
//       DSH 沙箱里加 --test-isolation=none（见 testing-guide.md）。

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { defineTool } from '@deepseek-ai/dsh-tools';

import { createAskUserTool, createDelegateTool } from '../index.mjs';
import {
  ASK_TOOL_NAME,
  BUILTIN_DENY,
  CONTINUATION_TOOL,
  PERSONA_SECTION,
  RESERVED_PTC_NAME,
  SUBAGENT_KINDS,
  SUBAGENT_PROVIDER,
  TOOL_NAME,
  answerResult,
  applyChildFace,
  askUser,
  assertCallerAgent,
  buildFace,
  buildRequest,
  createChildFaces,
  createOwnerIndex,
  delegate,
  newChildId,
  planToolFilter,
  questionRequest,
  tryReadRestrictableNames,
  resolveAskOwner,
  shadowSendMessage,
  toolsNote,
} from '../lib/delegate.mjs';

/** 模块根目录：从 import.meta.url 推，绝不写死本机绝对路径。 */
const MODULE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 一份「典型 profile」的可用全局工具名：五个内置禁用名全在，外加 `notify_user`（它故意**不在**名单里）。
 *
 * **刻意不含任何上下文工具**（`compress` / `fold` / `unfold` / …）：那批名字会被 `planToolFilter`
 * 自动补进 allow 清单，放进来会让下面每条 allow 断言都跟着目录表漂。它们由
 * `test/context-tools.test.mjs` 的 C 系列覆盖。
 */
const KNOWN = [
  'Read',
  'Write',
  'Edit',
  'Bash',
  'Glob',
  'Grep',
  'web_search',
  'agent',
  'delegate',
  'workflow',
  'ralph',
  'ask_user_question',
  'ask_user',
  'notify_user',
  'send_message',
];

const BASE_ARGS = {
  description: '读一下 preset 的委派行',
  prompt: '目标：数清委派行条数。要做什么：只读 preset/agent.cordis.yml。不要做什么：不要改文件。验收标准：报出条数与行号。',
};

/**
 * 假调用方智能体。`view` 除了给对照表，还记下自己被喂的实参 ——
 * 「scope key ＝ 调用方 Agent 自己」是本插件依赖的平台约定，D9 会断言它。
 */
function fakeParent(names = KNOWN, seen = []) {
  return {
    id: 'scheduler-session-1',
    ctx: {
      tools: {
        view(scope) {
          seen.push(scope);
          return { restrictableNames: new Set(names) };
        },
      },
    },
  };
}

/**
 * 假 SubagentRuntime：只实现本插件会调的 `startActivation`（平台唯一入口），
 * 把收到的 spec 原样记下来，并回一个带 dispose 的 activation（回收要可观测）。
 *
 * 真实平台的时序是**先装配子代理、再投递首条 prompt、最后返回** —— `onCreate(spec)`
 * 就是本插件模拟"建立窗口"（`agent/created`）的那一格；`childId` 回显预留的那个 id。
 */
function fakeSubagents() {
  const calls = { startActivation: [], disposed: [] };
  const runtime = {
    calls,
    onCreate: undefined,
    async startActivation(spec) {
      calls.startActivation.push(spec);
      runtime.onCreate?.(spec);
      return {
        childId: spec.childId ?? 'child-session-1',
        messageId: 'message-1',
        dispose: async () => {
          calls.disposed.push(spec);
        },
      };
    },
  };
  return runtime;
}

/**
 * 假子代理（`agents.get(childId)` 回的那个活实例）：记下 `tools.restrict` 与
 * `systemPrompt.section` 的每次调用 —— 能力面走建立窗口 / 创建后窗口，
 * 测试就在这个窗口的接收端断言。
 */
function fakeChild({ sendMessage } = {}) {
  const ledger = { restrict: [], sections: [], registered: [] };
  const child = {
    id: 'child-session-1',
    ctx: {
      tools: {
        restrict: (filter) => ledger.restrict.push(filter),
        // `get` / `register` 是影子注册要用的那一对：缺省让 `get` 一律回 undefined，
        // 没传假件的用例就自然走 'absent' 分支（没有 send_message 就没有那段提示）。
        get: (name) => (name === CONTINUATION_TOOL ? sendMessage : undefined),
        register: (definition) => ledger.registered.push(definition),
      },
      systemPrompt: {
        getSectionOrder: (name) => `order-of-${name}`,
        section: (spec) => ledger.sections.push(spec),
      },
    },
  };
  return { child, ledger };
}

/**
 * 一套典型夹具：假 runtime + 假子代理 + agents 服务 + 配对表与能力面表。
 *
 * `establishment: true`（缺省）模拟平台真实时序 —— 子代理一被 announce，全局层的
 * `agent/created` 监听就把本次能力面贴上去（抢在首轮装配之前）；`false` 模拟"没赶上
 * 建立窗口"，此时 `delegate` 走创建后窗口的兜底路径（需要 agents 服务）。
 */
function fixture({ names = KNOWN, establishment = true, sendMessage } = {}) {
  const faces = createChildFaces();
  const subagents = fakeSubagents();
  const { child, ledger } = fakeChild({ sendMessage });
  const agents = { get: (id) => (id === child.id ? child : undefined) };
  subagents.onCreate = (spec) => {
    child.id = spec.childId ?? child.id;
    if (establishment) faces.applyFor(child);
  };
  const deps = {
    services: () => ({ subagents, agents }),
    rememberFace: (childId, face) => faces.remember(childId, face),
    takeFace: (childId) => faces.take(childId),
  };
  return { subagents, child, ledger, agents, faces, deps, parent: fakeParent(names) };
}

function depsFor(subagents, warn, agents) {
  const faces = createChildFaces();
  return {
    services: () => ({ subagents, ...(agents === undefined ? {} : { agents }) }),
    rememberFace: (childId, face) => faces.remember(childId, face),
    takeFace: (childId) => faces.take(childId),
    ...(warn === undefined ? {} : { warn }),
  };
}

test('D1 工具定义能用真的 defineTool 编出来（作者侧方言与 output 对象根方言）', () => {
  const definition = createDelegateTool();

  assert.equal(definition.name, TOOL_NAME);
  assert.equal(TOOL_NAME, 'delegate');

  // parameters：隐式属性映射 + 属性上的 required:true → 顶层 required 数组；根是隐式开对象。
  assert.deepEqual(Object.keys(definition.parameters.properties), [
    'description',
    'prompt',
    'tools',
    'persona',
    'background',
    'provider',
    'model',
    'reasoning_effort',
  ]);
  assert.deepEqual(definition.parameters.required, ['description', 'prompt']);
  assert.deepEqual(definition.parameters.properties.tools.items, { type: 'string' });
  assert.equal(definition.parameters.properties.background.type, 'boolean');
  assert.ok(!('additionalProperties' in definition.parameters));

  // output：对象根 + 显式 additionalProperties:false + 属性上的 required:true。
  assert.equal(definition.output.schema.type, 'object');
  assert.equal(definition.output.schema.additionalProperties, false);
  assert.deepEqual(definition.output.schema.required, [
    'description',
    'subagent_id',
    'kind',
    'tools',
    'tools_note',
    'persona',
  ]);
  assert.deepEqual(definition.output.schema.properties.kind.enum, [...SUBAGENT_KINDS]);
  assert.deepEqual(definition.output.schema.properties.persona.enum, ['set', 'unset']);

  // 编出来的 `isConcurrencySafe(args)` 会先按 parameters 校验一遍实参，再问作者侧那支函数：
  // 实参不成立时返回 false（调度器保守地当独占），实参成立时才是本工具声明的 true。
  assert.equal(definition.isConcurrencySafe({ description: BASE_ARGS.description, prompt: BASE_ARGS.prompt }), true);
  assert.equal(definition.isConcurrencySafe({}), false);
  assert.equal(typeof definition.timeoutMs, 'number');

  // 反向对照一：把对象根形状写进 parameters，真 defineTool 当场拒（证明上面那套形状不是"随便写都过"）
  assert.throws(
    () =>
      defineTool({
        name: 'probe-object-root',
        description: 'd',
        parameters: { type: 'object', properties: { a: { type: 'string' } } },
        output: { schema: definition.output.schema, render: () => [] },
        async execute() {
          return {};
        },
      }),
    /parameters\.type must be a value schema object/,
  );

  // 反向对照二：output 是硬要求，缺了直接炸（真实现是读 `output.render` 时的 TypeError）
  assert.throws(
    () =>
      defineTool({
        name: 'probe-no-output',
        description: 'd',
        parameters: { a: { type: 'string' } },
        async execute() {
          return {};
        },
      }),
    /reading 'render'/,
  );
});

test('D2 tools 省略 ⇒ 只下发 deny、不含 allow；deny 必须与可用名求交', async () => {
  const fx = fixture();
  const out = await delegate({ ...BASE_ARGS }, { agent: fx.parent, signal: undefined }, fx.deps);

  // 内置 deny 走创建后窗口贴到子代理身上（平台的 request 已不承载 toolFilter）
  const filter = fx.ledger.restrict[0];
  assert.deepEqual(Object.keys(filter), ['deny']);
  assert.equal('allow' in filter, false);
  assert.deepEqual(filter.deny, [...BUILTIN_DENY]);
  assert.ok(filter.deny.every((name) => KNOWN.includes(name)));

  assert.deepEqual(out.tools, []);
  assert.equal(out.kind, 'continuable');
  assert.match(out.subagent_id, /^[0-9a-f-]{36}$/);
  assert.equal(out.persona, 'unset');
  assert.match(out.tools_note, /^未过滤：子代理拿到它继承到的全部工具/);
  assert.match(out.tools_note, new RegExp(`减去 ${BUILTIN_DENY.length} 项：${BUILTIN_DENY.join('、')}`));

  // 瘦 profile（只有 Read + delegate）：其余四个名字根本不在表里 ——
  // agent/workflow/ralph/ask_user_question 要看对应工具插件是否挂载，
  // 绝不能把未注册的名字塞进 deny（平台会抛 names unknown global tool，整次委派失败）。
  const lean = fixture({ names: ['Read', 'delegate'] });
  await delegate({ ...BASE_ARGS }, { agent: lean.parent, signal: undefined }, lean.deps);
  assert.deepEqual(lean.ledger.restrict[0], { deny: ['delegate'] });
});

test('D3 tools 给清单 ⇒ allow 与 deny 同时下发（allow 只留清单里的可用名）', async () => {
  const fx = fixture();
  const out = await delegate(
    { ...BASE_ARGS, tools: ['Read', 'Bash', 'delegate'], persona: '你是一个只读侦察兵' },
    { agent: fx.parent, signal: undefined },
    fx.deps,
  );

  const filter = fx.ledger.restrict[0];
  assert.deepEqual(Object.keys(filter).sort(), ['allow', 'deny']);
  assert.deepEqual(filter.allow, ['Read', 'Bash', 'ask_user', CONTINUATION_TOOL]);
  assert.deepEqual(filter.deny, [...BUILTIN_DENY]);
  assert.deepEqual(out.tools, ['Read', 'Bash', 'ask_user', CONTINUATION_TOOL]);
  assert.equal(out.persona, 'set');
  // 「只保留…」只列**调用方点名的**：send_message 与上下文工具各有一句专门说（下面两条断言）
  assert.match(out.tools_note, /^只保留你点名的 2 个：Read、Bash；/);
  assert.match(out.tools_note, /send_message 是平台续接通道/);
  assert.match(out.tools_note, /忽略了 1 个点名的名字：delegate（内置禁用）/);
});

test('D4 清单里的未知名被剔除、去重，并逐条出现在 tools_note 里（不静默丢弃）', async () => {
  const fx = fixture();
  const out = await delegate(
    { ...BASE_ARGS, tools: ['Read', 'Read', 'nosuch_tool', 'agent_brower', ''] },
    { agent: fx.parent, signal: undefined },
    fx.deps,
  ).catch((error) => error);

  // 空字符串是"不是工具名"的坏值（不是未知名），当场抛
  assert.ok(out instanceof Error);
  assert.match(out.message, /tools 里只能放工具名字符串/);

  const fx2 = fixture();
  const out2 = await delegate(
    { ...BASE_ARGS, tools: ['Read', 'Read', 'nosuch_tool', 'agent_brower'] },
    { agent: fx2.parent, signal: undefined },
    fx2.deps,
  );
  assert.deepEqual(out2.tools, ['Read', 'ask_user', CONTINUATION_TOOL]);
  assert.match(out2.tools_note, /^只保留你点名的 1 个：Read；/);
  assert.match(out2.tools_note, /忽略了 2 个点名的名字/);
  assert.match(out2.tools_note, /nosuch_tool（这次没有这个工具名）/);
  assert.match(out2.tools_note, /agent_brower（这次没有这个工具名）/);

  // 纯函数层直接读：ignored 的结构就是模型看到的那份反馈
  // ignored 保持调用方点名的先后顺序（模型能一眼对上自己写的清单，而不是被重排过的一份）
  const plan = planToolFilter(['Read', 'nosuch_tool', 'delegate'], new Set(KNOWN));
  assert.deepEqual(plan.ignored, [
    { name: 'nosuch_tool', reason: 'unknown' },
    { name: 'delegate', reason: 'denied' },
  ]);
  assert.match(toolsNote(plan), /Read/);
});

test('D5 内置 deny 六个名字即使被点名也不进 allow（且仍在 deny 里）；notify_user 不在名单里', async () => {
  const fx = fixture();
  const out = await delegate(
    { ...BASE_ARGS, tools: [...BUILTIN_DENY, 'Read'] },
    { agent: fx.parent, signal: undefined },
    fx.deps,
  );

  const filter = fx.ledger.restrict[0];
  assert.deepEqual(filter.allow, ['Read', 'ask_user', CONTINUATION_TOOL]);
  for (const denied of BUILTIN_DENY) {
    assert.ok(!filter.allow.includes(denied), `${denied} 不该进 allow`);
  }
  assert.deepEqual(filter.deny, [...BUILTIN_DENY]);
  assert.deepEqual(out.tools, ['Read', 'ask_user', CONTINUATION_TOOL]);
  for (const denied of BUILTIN_DENY) {
    assert.match(out.tools_note, new RegExp(`${denied}（内置禁用）`));
  }
  assert.match(out.tools_note, new RegExp(`忽略了 ${BUILTIN_DENY.length} 个点名的名字`));

  // 反向对照：notify_user **刻意不在**名单里 —— 点名它就该真的给下去
  // （它单向、不阻塞；撞上登录墙的后台子代理要能自己第一时间提醒人，而不是等调度者中转）
  const notifyFx = fixture();
  const outNotify = await delegate(
    { ...BASE_ARGS, tools: ['Read', 'notify_user'] },
    { agent: notifyFx.parent, signal: undefined },
    notifyFx.deps,
  );
  const notifyFilter = notifyFx.ledger.restrict[0];
  assert.deepEqual(notifyFilter.allow, ['Read', 'notify_user', 'ask_user', CONTINUATION_TOOL]);
  assert.deepEqual(notifyFilter.deny, [...BUILTIN_DENY]);
  assert.deepEqual(outNotify.tools, ['Read', 'notify_user', 'ask_user', CONTINUATION_TOOL]);

  // 空数组：本 profile 没有续接通道时，allow 下发时必须是"已定义的空清单"，不能退化成不下发 allow
  const none = fixture({ names: ['Read'] });
  const out2 = await delegate({ ...BASE_ARGS, tools: [] }, { agent: none.parent, signal: undefined }, none.deps);
  assert.deepEqual(none.ledger.restrict[0].allow, []);
  assert.deepEqual(out2.tools, []);
  assert.match(out2.tools_note, /^空清单：本次不下发任何任务能力/);
});

test('D6 点名 run_code ⇒ 当场拒绝（抛错），且在调用任何服务之前', async () => {
  const fx = fixture();
  await assert.rejects(
    () =>
      delegate({ ...BASE_ARGS, tools: ['Read', RESERVED_PTC_NAME] }, { agent: fx.parent, signal: undefined }, fx.deps),
    (error) => {
      assert.match(error.message, /run_code/);
      assert.match(error.message, /PTC 传输保留名/);
      return true;
    },
  );
  assert.equal(fx.subagents.calls.startActivation.length, 0);
  assert.equal(fx.ledger.restrict.length, 0);

  // 纯函数层：run_code 走的是"抛错"，不是"剔除并写明"
  assert.throws(() => planToolFilter([RESERVED_PTC_NAME], new Set(KNOWN)), /run_code/);
});

test('D7 没有调用方智能体（exec.agent undefined）⇒ 抛错', async () => {
  assert.throws(() => assertCallerAgent(undefined), /delegate: 需要一个调用方智能体/);
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, {}, depsFor(fakeSubagents())),
    /delegate: 需要一个调用方智能体（exec.agent 是 undefined）/,
  );
  // 缺 subagents 服务也要报清楚（缺哪个报哪个）
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, { agent: fakeParent(), signal: undefined }, {}),
    /需要 subagents 服务/,
  );
});

test('D8 request 只有 prompt 与 parent；label/signal 归 spec，persona/toolFilter/maxDepth 都不进 request', () => {
  const parent = fakeParent();
  const request = buildRequest(BASE_ARGS, parent);
  assert.deepEqual(Object.keys(request), ['prompt', 'parent']);
  assert.deepEqual(request.prompt, [{ type: 'text', text: BASE_ARGS.prompt }]);
  assert.equal(request.parent, parent);
  // 平台契约：label 与 signal 在 SubagentActivationSpec 上；persona / toolFilter 走创建后窗口
  assert.equal('label' in request, false);
  assert.equal('signal' in request, false);
  assert.equal('persona' in request, false);
  assert.equal('toolFilter' in request, false);
  assert.equal('maxDepth' in request, false);
});

test('D9 走 startActivation（平台唯一入口），spec 键恰为平台要的那一组，能力面贴到子代理身上', async () => {
  const seen = [];
  const parent = fakeParent(KNOWN, seen);
  const fx = fixture();
  const signal = new AbortController().signal;

  const out = await delegate({ ...BASE_ARGS }, { agent: parent, signal }, fx.deps);

  assert.equal(fx.subagents.calls.startActivation.length, 1);
  const spec = fx.subagents.calls.startActivation[0];
  assert.deepEqual(Object.keys(spec), ['provider', 'label', 'childId', 'prompt', 'parent', 'signal', 'delivery']);
  assert.equal(spec.provider, SUBAGENT_PROVIDER);
  assert.equal(SUBAGENT_PROVIDER, 'spawn');
  assert.equal(spec.label, BASE_ARGS.description);
  assert.equal(spec.signal, signal);
  assert.equal(spec.delivery, 'parent');
  // 预留 childId（I18）：能力面靠它才能在建立窗口里被认出来
  assert.equal(spec.childId, out.subagent_id);
  // 平台契约（DSH 0.2.2-rc.5）：prompt / parent 是 spec 的**顶层**字段（没有嵌套 request）；
  // 引擎 startActivation 直接读 spec.parent.id 校验活父、startLocal 读 spec.prompt 投递首条消息。
  // 改回嵌套 request 会让 spec.parent 变成 undefined，读 .id 当场崩（这次 DSH 升级踩的就是它）。
  assert.equal(spec.parent, parent);
  assert.deepEqual(spec.prompt, [{ type: 'text', text: BASE_ARGS.prompt }]);
  assert.equal('maxDepth' in spec, false);
  assert.equal('persona' in spec, false);
  assert.equal('toolFilter' in spec, false);

  // 能力面在**建立窗口**下发：内置 deny 进 restrict；没给 persona ⇒ 仍注册一个**空**段
  // （空段 = 遮蔽掉继承来的调度者 persona；不注册就等于让子代理带着它开工，I7）
  assert.equal(fx.ledger.restrict.length, 1);
  assert.deepEqual(fx.ledger.restrict[0].deny, [...BUILTIN_DENY]);
  assert.equal('allow' in fx.ledger.restrict[0], false);
  assert.deepEqual(fx.ledger.sections, [
    { name: PERSONA_SECTION, order: 'order-of-DEPLOYMENT_PERSONA_PREFIX', text: '' },
  ]);

  assert.equal(out.kind, SUBAGENT_KINDS[0]);
  assert.equal(out.kind, 'continuable');
  assert.match(out.subagent_id, /^[0-9a-f-]{36}$/);
  assert.equal(out.description, BASE_ARGS.description);

  // 对照表是从**调用方自己的**工具视图里读的：view 的实参必须是那个 Agent 对象
  assert.deepEqual(seen, [parent]);

  // background: true 显式给了也走同一条路（平台没有别的路）
  const fx2 = fixture();
  const out2 = await delegate({ ...BASE_ARGS, background: true }, { agent: parent, signal }, fx2.deps);
  assert.equal(fx2.subagents.calls.startActivation.length, 1);
  assert.equal(out2.kind, 'continuable');

  // childId 取不到不许当成功回报
  const broken = {
    calls: { startActivation: [], disposed: [] },
    async startActivation() {
      return { messageId: 'message-1', dispose: async () => {} };
    },
  };
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, { agent: parent, signal }, depsFor(broken, undefined, { get: () => undefined })),
    /没有返回 childId/,
  );
});

test('D10 background:false ⇒ 当场报错（本机 dsh 没有 start，spawn 一律可续），且零服务调用', async () => {
  const fx = fixture();
  await assert.rejects(
    () => delegate({ ...BASE_ARGS, background: false }, { agent: fx.parent, signal: undefined }, fx.deps),
    /background:false（前台一次性）在当前 dsh 版本不可用/,
  );
  assert.equal(fx.subagents.calls.startActivation.length, 0);
  assert.equal(fx.ledger.restrict.length, 0);
});

test('D11 读不出可用工具名（0.3.0 无 view）⇒ 降级为 null，不阻断派发', async () => {
  const noView = { id: 'a', ctx: {} };
  const notSet = { id: 'a', ctx: { tools: { view: () => ({}) } } };
  const emptySet = { id: 'a', ctx: { tools: { view: () => ({ restrictableNames: new Set() }) } } };

  // 0.3.0：view 缺失或形状不符时不再 fail-closed，返回 null 让 deny 全量下发、allow 交平台校验。
  for (const parent of [noView, notSet, emptySet]) assert.equal(tryReadRestrictableNames(parent), null);

  // 形状对了就是一张 Set（0.2.2 路径）
  const known = tryReadRestrictableNames(fakeParent());
  assert.ok(known instanceof Set);
  assert.ok(known.has('delegate'));
});

test('D12 入口三件套 / 工具名三处一致 / 零依赖 / 无本机绝对路径', async () => {
  const entry = await readFile(join(MODULE_ROOT, 'index.mjs'), 'utf8');
  const lib = await readFile(join(MODULE_ROOT, 'lib', 'delegate.mjs'), 'utf8');
  const patch = await readFile(join(MODULE_ROOT, 'cordis.patch.yml'), 'utf8');
  const pkg = JSON.parse(await readFile(join(MODULE_ROOT, 'package.json'), 'utf8'));

  assert.match(entry, /export const name = 'adg-delegate';/);
  assert.match(entry, /export const inject = \['tools'\];/);
  assert.match(entry, /export function apply\(ctx\) \{/);
  assert.match(patch, /^\s*- id: adg-delegate$/m);
  assert.match(patch, /^\s*name: adg-delegate$/m);
  assert.match(patch, /^- insert:$/m);
  assert.equal(pkg.name, 'adg-delegate');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');

  // 纯逻辑层只允许 import 同目录那份纯数据表（上下文工具目录）：
  // 不碰 cordis、不碰 @deepseek-ai/*、不碰 node:*（这一层要能脱离 dsh 单独跑）
  assert.deepEqual(
    [...lib.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((match) => match[1]),
    ['./context-tools.mjs'],
  );
  assert.ok(!/from\s+'@deepseek-ai\//.test(lib));

  for (const [file, source] of [
    ['index.mjs', entry],
    ['lib/delegate.mjs', lib],
  ]) {
    assert.ok(!/[A-Za-z]:[\\/]/.test(source), `${file} 里出现盘符绝对路径`);
    assert.ok(!/~[\\/]/.test(source), `${file} 里出现用户根路径`);
  }
});

test('D13 真 defineTool 编出的定义能在假服务上跑通一次完整调用并 render 出一行人话', async () => {
  const fx = fixture();
  const definition = createDelegateTool({ services: fx.deps.services });
  const value = await definition.execute({ ...BASE_ARGS, tools: ['Read'] }, { agent: fx.parent, signal: undefined });

  assert.match(value.subagent_id, /^[0-9a-f-]{36}$/);
  assert.equal(value.kind, 'continuable');
  assert.deepEqual(value.tools, ['Read', 'ask_user', CONTINUATION_TOOL]);
  // 能力面真的贴到了子代理身上
  assert.deepEqual(fx.ledger.restrict[0], { allow: ['Read', 'ask_user', CONTINUATION_TOOL], deny: [...BUILTIN_DENY] });
  const rendered = definition.output.render({}, value);
  assert.equal(rendered[0].type, 'text');
  assert.match(rendered[0].text, new RegExp(value.subagent_id));
  assert.match(rendered[0].text, /只保留你点名的 1 个：Read；/);
});

// ── ask_user（I12）：子代理的提问通道 ────────────────────────────────────────
// 这几条测的是本插件对平台边界的那一处**绕行**：平台只准 live runtime root 提问
// （子代理调 `ask_user_question` 拿 `DELEGATED_CALLER`），所以提问的 owner 换成派它的那个人。
// 关键词：交出去的一定是**调度者**这个活实例，拿不到就抛错而不是降级成"以子代理名义问"。

test('D14 ask_user 的定义能用真 defineTool 编出来（参数在属性上必填，两值枚举的 asked_as）', () => {
  const definition = createAskUserTool();

  assert.equal(definition.name, ASK_TOOL_NAME);
  assert.equal(ASK_TOOL_NAME, 'ask_user');

  assert.deepEqual(definition.parameters.required, ['questions']);
  assert.equal(definition.parameters.properties.questions.type, 'array');
  assert.equal(definition.parameters.properties.questions.items.type, 'object');
  assert.deepEqual(definition.parameters.properties.questions.items.properties.id, {
    type: 'string',
    description: '稳定 id；答案按它回显。',
  });
  assert.deepEqual(definition.parameters.properties.questions.items.required, ['id', 'question']);
  assert.equal(definition.parameters.properties.questions.items.properties.multi_select.type, 'boolean');

  assert.equal(definition.output.schema.additionalProperties, false);
  assert.deepEqual(definition.output.schema.required, ['asked_as', 'answers']);
  assert.deepEqual(definition.output.schema.properties.asked_as.enum, ['scheduler', 'self']);

  // 它等的是人：声明成"同一次里不许并发"，且**刻意不设** timeoutMs（等的是人去登录，不是秒级动作）
  assert.equal(definition.isConcurrencySafe({ questions: [{ id: 'q1', question: '好了吗' }] }), false);
  assert.equal(definition.timeoutMs, undefined);
});

test('D15 子代理调用 ⇒ 以派它的那个调度者为 owner 问出去，答案是脱拷贝的', async () => {
  const parent = { id: 'scheduler-1' };
  const child = { id: 'child-session-1' };
  const asked = [];
  const userQuestions = {
    async ask(request) {
      asked.push(request);
      return { answers: [{ id: 'login', selected: ['好了'], custom: undefined }] };
    },
  };
  const agents = { get: (id) => (id === 'scheduler-1' ? parent : undefined) };

  const out = await askUser(
    [{ id: 'login', question: '登录好了吗？', header: '登录', options: [{ label: '好了', description: '我已在窗口里登录' }] }],
    { agent: child, signal: undefined },
    { services: () => ({ agents, userQuestions }), ownerIdOf: () => 'scheduler-1' },
  );

  assert.equal(out.asked_as, 'scheduler');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].agent, parent, 'agent 必须是调度者那个活实例，不是子代理');
  assert.deepEqual(asked[0].questions, [
    { id: 'login', question: '登录好了吗？', header: '登录', options: [{ label: '好了', description: '我已在窗口里登录' }] },
  ]);
  // 没写的键不许凭空出现（`multi_select` → `multiSelect` 只在给了的时候带）
  assert.ok(!('multiSelect' in asked[0].questions[0]));
  assert.deepEqual(out.answers, [{ id: 'login', selected: ['好了'] }]);
});

test('D16 调度者自己调用 ⇒ owner 就是自己（asked_as: self），multi_select 映射成 multiSelect', async () => {
  const parent = { id: 'scheduler-1' };
  const asked = [];
  const userQuestions = { ask: async (request) => (asked.push(request), { answers: [{ id: 'q', selected: ['继续'] }] }) };

  const out = await askUser(
    [{ id: 'q', question: '继续吗？', multi_select: true }],
    { agent: parent },
    { services: () => ({ agents: { get: () => undefined }, userQuestions }), ownerIdOf: () => undefined },
  );

  assert.equal(out.asked_as, 'self');
  assert.equal(asked[0].agent, parent);
  assert.equal(asked[0].questions[0].multiSelect, true);
});

test('D17 拿不到调度者的活实例 ⇒ 抛错且**不**去问（绝不降级成以子代理名义问）', async () => {
  const child = { id: 'child-session-1' };
  let asked = 0;
  const userQuestions = { ask: async () => (asked += 1, { answers: [] }) };

  await assert.rejects(
    () =>
      askUser([{ id: 'q', question: 'x' }], { agent: child }, {
        services: () => ({ agents: { get: () => undefined }, userQuestions }),
        ownerIdOf: () => 'scheduler-gone',
      }),
    /不是活着的会话/,
  );
  assert.equal(asked, 0);

  // agents 服务没挂载也一样：不猜、不降级
  assert.throws(() => resolveAskOwner(child, 'scheduler-1', undefined), /需要 agents 服务/);

  // userQuestions 服务没挂载 ⇒ 说清是缺哪条链路，而不是"不可用"三个字
  await assert.rejects(
    () => askUser([{ id: 'q', question: 'x' }], { agent: child }, { services: () => ({}), ownerIdOf: () => undefined }),
    /需要 userQuestions 服务/,
  );
});

test('D18 问题与答案的形状当场校验（空数组 / 空 id / 重复 id / 缺正文 / 服务没给 answers）', () => {
  const parent = { id: 'p' };

  assert.throws(() => questionRequest(undefined, parent), /至少要有 1 个问题/);
  assert.throws(() => questionRequest([], parent), /至少要有 1 个问题/);
  assert.throws(() => questionRequest([{ question: 'x' }], parent), /非空的字符串 id/);
  assert.throws(() => questionRequest([{ id: 'a', question: 'x' }, { id: 'a', question: 'y' }], parent), /出现了两次/);
  assert.throws(() => questionRequest([{ id: 'a', question: '   ' }], parent), /缺少 question 正文/);
  assert.throws(() => answerResult({}), /没有返回 answers 数组/);
  assert.throws(() => answerResult({ answers: undefined }), /没有返回 answers 数组/);

  // 问题正文与选项都脱拷贝：服务拿到的是新对象，改它不会改调用方的数组
  const source = { id: 'a', question: 'x', options: [{ label: 'l' }] };
  const request = questionRequest([source], parent);
  request.questions[0].options[0].label = 'changed';
  assert.equal(source.options[0].label, 'l');

  // 没有调用方智能体 ⇒ 抛错（与委托路径同一条前端约束）
  assert.throws(() => assertCallerAgent({}, ASK_TOOL_NAME), /需要一个调用方智能体/);
});

test('D19 配对表只记成形的一对；ask_user 不许在 BUILTIN_DENY 里（子代理必须有提问通道）', () => {
  const owners = createOwnerIndex();
  assert.equal(owners.ownerIdOf('child-1'), undefined);

  owners.remember('child-1', { id: 'scheduler-1' });
  assert.equal(owners.ownerIdOf('child-1'), 'scheduler-1');

  owners.remember('', { id: 'scheduler-1' }); // 空 childId 不记
  owners.remember('child-2', {}); // 没有 id 的调用方不记
  owners.remember('child-3', undefined);
  assert.equal(owners.size(), 1);
  assert.equal(owners.ownerIdOf(undefined), undefined);

  // 这条是**红线级**的：禁掉 ask_user 就等于把子代理打回"单向喊一声 + 轮询"
  assert.ok(!BUILTIN_DENY.includes(ASK_TOOL_NAME));
  assert.ok(BUILTIN_DENY.includes('ask_user_question'), '平台那条仍要对子代理关闭');
});

test('D20 可续路径把 (childId → 调度者) 交给配对表', async () => {
  const parent = fakeParent();
  const pairs = [];
  const fx = fixture();
  await delegate(BASE_ARGS, { agent: parent }, {
    ...fx.deps,
    rememberChild: (childId, owner) => pairs.push([childId, owner]),
  });
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0][1], parent);
  assert.match(pairs[0][0], /^[0-9a-f-]{36}$/);
});

test('D21 真 defineTool 编出的 ask_user 能在假服务上跑通一次完整调用并 render 出一行人话', async () => {
  const parent = { id: 'scheduler-1' };
  const asked = [];
  const definition = createAskUserTool({
    services: () => ({
      agents: { get: (id) => (id === 'scheduler-1' ? parent : undefined) },
      userQuestions: { ask: async (request) => (asked.push(request), { answers: [{ id: 'q1', selected: ['好了'] }] }) },
    }),
    ownerIdOf: () => 'scheduler-1',
  });

  const value = await definition.execute(
    { questions: [{ id: 'q1', question: '登录好了吗？', options: [{ label: '好了' }] }] },
    { agent: { id: 'child-1' } },
  );

  assert.equal(value.asked_as, 'scheduler');
  assert.equal(asked[0].agent, parent);
  const rendered = definition.output.render({}, value);
  assert.equal(rendered[0].type, 'text');
  assert.match(rendered[0].text, /scheduler/);
  assert.match(rendered[0].text, /好了/);
});

// ── 创建后窗口的能力面下发（I16）────────────────────────────────────────────
// 平台把 per-child persona / toolFilter 从委派缝隙里拿掉了；本插件用与平台
// applyChildOverrides 同形的方式在创建后窗口贴上去。这几条钉住形状与 fail-closed 口径。

test('D22 applyChildFace：persona **一律**注册成 deployment:persona-prefix 段（没给就是空段＝遮蔽）、toolFilter 走 restrict；形状不符 fail-closed', () => {
  const { child, ledger } = fakeChild();
  const applied = applyChildFace(child, { persona: '你是只读侦察兵', filter: { deny: ['delegate'] } });
  assert.deepEqual(applied, ['toolFilter', 'persona']);
  assert.deepEqual(ledger.restrict, [{ deny: ['delegate'] }]);
  assert.deepEqual(ledger.sections, [
    { name: 'deployment:persona-prefix', order: 'order-of-DEPLOYMENT_PERSONA_PREFIX', text: '你是只读侦察兵' },
  ]);

  // 没给 persona ⇒ 仍注册**空**段：不注册就是不遮蔽，子代理会带着继承来的调度者 persona 开工
  const bare = fakeChild();
  assert.deepEqual(applyChildFace(bare.child, {}), ['persona']);
  assert.equal(bare.ledger.restrict.length, 0);
  assert.deepEqual(bare.ledger.sections, [{ name: PERSONA_SECTION, order: 'order-of-DEPLOYMENT_PERSONA_PREFIX', text: '' }]);

  // 取不到活实例 ⇒ 抛错
  assert.throws(() => applyChildFace(undefined, { filter: { deny: ['delegate'] } }), /取不到子代理的活实例/);

  // restrict 不是函数 ⇒ 抛错（绝不把没受限的子代理当成"已按清单下发"）
  const noRestrict = { id: 'c', ctx: { tools: {} } };
  assert.throws(() => applyChildFace(noRestrict, { filter: { deny: ['delegate'] } }), /tools\.restrict 不是函数/);

  // systemPrompt 形状不符 ⇒ 抛错（绝不把"没给 persona"当成"给了"）
  const noPrompt = { id: 'c', ctx: { tools: { restrict: () => {} } } };
  assert.throws(() => applyChildFace(noPrompt, { persona: 'p' }), /systemPrompt\.section 不可用/);
});

test('D28 能力面在**建立窗口**贴上（子代理首轮装配之前）—— 不是等 startActivation 返回之后', async () => {
  const fx = fixture();
  // 平台真实时序：装配 → 投递首条 prompt → 返回。断言"贴上"发生在返回之前
  let restrictedAtReturn = 0;
  const spec = (await delegate({ ...BASE_ARGS, persona: '你是档案管理员' }, { agent: fx.parent, signal: undefined }, fx.deps));
  assert.equal(spec.persona, 'set');
  restrictedAtReturn = fx.ledger.sections.length;
  assert.equal(restrictedAtReturn, 1, '建立窗口里就该有 persona 段');
  assert.deepEqual(fx.ledger.sections, [
    { name: PERSONA_SECTION, order: 'order-of-DEPLOYMENT_PERSONA_PREFIX', text: '你是档案管理员' },
  ]);
  // 建立窗口贴过之后，创建后窗口不再重复贴（否则同名段重复注册会抛）
  assert.equal(fx.ledger.restrict.length, 1);
  assert.equal(fx.ledger.sections.length, 1);
});

test('D29 没赶上建立窗口 ⇒ 退回创建后窗口贴一次（兜底不静默）', async () => {
  const fx = fixture({ establishment: false });
  const out = await delegate({ ...BASE_ARGS, persona: '你是档案管理员' }, { agent: fx.parent, signal: undefined }, fx.deps);
  assert.equal(out.persona, 'set');
  assert.deepEqual(fx.ledger.sections, [
    { name: PERSONA_SECTION, order: 'order-of-DEPLOYMENT_PERSONA_PREFIX', text: '你是档案管理员' },
  ]);
});

test('D30 建立窗口里贴失败 ⇒ 不吞掉：回收子代理后把原始错误抛给调用方', async () => {
  const fx = fixture();
  const brokenChild = { ctx: { tools: { restrict: () => {} } } };
  fx.child.ctx = brokenChild.ctx; // 没有 systemPrompt ⇒ applyChildFace 抛错
  await assert.rejects(
    () => delegate({ ...BASE_ARGS, persona: 'p' }, { agent: fx.parent, signal: undefined }, fx.deps),
    /systemPrompt\.section 不可用/,
  );
  assert.equal(fx.subagents.calls.disposed.length, 1);
});

test('D31 预留 childId 与平台回显不一致 ⇒ 抛错（能力边界不可信，不许当成功）', async () => {
  const fx = fixture();
  fx.subagents.startActivation = async (spec) => ({
    childId: 'someone-else',
    messageId: 'm',
    dispose: async () => {},
  });
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, { agent: fx.parent, signal: undefined }, fx.deps),
    /与预留的/,
  );
  assert.equal(fx.faces.size(), 0, '不一致时登记表不许残留');
});

test('D32 buildFace：persona 恒为字符串（没给＝空串，不是 undefined）；newChildId 每次不同', () => {
  const plan = planToolFilter(undefined, new Set(KNOWN));
  assert.deepEqual(buildFace({}, plan), { persona: '', filter: plan.filter });
  assert.equal(buildFace({ persona: 'p' }, plan).persona, 'p');
  assert.equal(buildFace({ persona: 42 }, plan).persona, '', '非字符串一律当没给');

  const a = newChildId();
  const b = newChildId();
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.notEqual(a, b);
});

test('D33 回显的 persona 只认**非空字符串**：空串也算 unset（不许把"贴了空段"报成给了）', async () => {
  for (const [persona, expected] of [
    ['你是档案管理员', 'set'],
    ['', 'unset'],
    [undefined, 'unset'],
  ]) {
    const fx = fixture();
    const args = persona === undefined ? { ...BASE_ARGS } : { ...BASE_ARGS, persona };
    const out = await delegate(args, { agent: fx.parent, signal: undefined }, fx.deps);
    assert.equal(out.persona, expected);
    // 无论 set/unset，persona 段**都**注册了（unset 时是一段空串，靠它遮蔽继承来的调度者 persona）
    assert.equal(fx.ledger.sections.length, 1);
    assert.equal(fx.ledger.sections[0].text, persona ?? '');
  }
});

test('D34 建立窗口监听器不把异常抛回平台：applyFor 吞下错误只记状态', () => {
  const faces = createChildFaces();
  faces.remember('child-x', { persona: 'p', filter: undefined });
  // ctx 缺 systemPrompt ⇒ applyChildFace 抛，但 applyFor 不许把这条错误抛给 agent/created 的派发方
  const broken = { id: 'child-x', ctx: { tools: { restrict: () => {} } } };
  assert.equal(faces.applyFor(broken), true);
  const entry = faces.take('child-x');
  assert.equal(entry.status, 'failed');
  assert.match(String(entry.error), /systemPrompt\.section 不可用/);

  // 没登记的 agent / 已经收口过的 agent ⇒ 一律返回 false（监听器是全局的，别人的 agent 也会经过）
  assert.equal(faces.applyFor({ id: 'someone-else', ctx: {} }), false);
  assert.equal(faces.applyFor(undefined), false);
  assert.equal(faces.applyFor(broken), false);
});

test('D23 能力面下发失败 ⇒ 回收子代理再抛错；agents 服务缺失同理（绝不留下没受限的子代理当成功）', async () => {
  const parent = fakeParent();

  // 兜底路径（没赶上建立窗口）取不回子代理 ⇒ 回收 + 抛错
  const noAgents = fakeSubagents();
  const noAgentsDeps = {
    services: () => ({ subagents: noAgents }),
    rememberFace: () => {},
    takeFace: () => undefined,
  };
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, { agent: parent, signal: undefined }, noAgentsDeps),
    /需要 agents 服务/,
  );
  assert.equal(noAgents.calls.disposed.length, 1);

  // agents.get 取不到活实例 ⇒ applyChildFace 抛错 ⇒ 回收
  const fx = fixture({ establishment: false });
  fx.agents.get = () => undefined;
  await assert.rejects(
    () => delegate({ ...BASE_ARGS }, { agent: parent, signal: undefined }, fx.deps),
    /取不到子代理的活实例/,
  );
  assert.equal(fx.subagents.calls.disposed.length, 1);

  // 正常路径不回收
  const ok = fixture();
  await delegate({ ...BASE_ARGS }, { agent: ok.parent, signal: undefined }, ok.deps);
  assert.equal(ok.subagents.calls.disposed.length, 0);
});

// ── send_message 是平台续接通道（I17）────────────────────────────────────
// 平台在 startActivation 时就按子代理继承到的工具目录追加了续接提示；本插件在创建后窗口
// 下发的 allow 不能把它剥掉，否则提示与工具面自相矛盾。这几条钉住"无条件保留"的口径。

test('D24 send_message 是平台续接通道：显式传 tools 没点名它，allow 仍含它', () => {
  const plan = planToolFilter(['Read', 'Bash'], new Set(KNOWN));
  assert.deepEqual(plan.tools, ['Read', 'Bash', 'ask_user', CONTINUATION_TOOL]);
  assert.ok(plan.filter.allow.includes(CONTINUATION_TOOL));
  assert.deepEqual(plan.filter.allow, ['Read', 'Bash', 'ask_user', CONTINUATION_TOOL]);
  // 点名过就不再重复追加
  const named = planToolFilter(['Read', 'ask_user', CONTINUATION_TOOL], new Set(KNOWN));
  assert.deepEqual(named.tools, ['Read', 'ask_user', CONTINUATION_TOOL]);
  // tools_note 反映保留事实（不静默）
  assert.match(toolsNote(plan), new RegExp(CONTINUATION_TOOL + ' 是平台续接通道'));
});

test('D25 knownNames 里没有 send_message ⇒ 不强行注入（且不抛错）', () => {
  const lean = new Set(['Read', 'delegate', 'notify_user']);
  const plan = planToolFilter(['Read', 'Bash'], lean);
  assert.deepEqual(plan.tools, ['Read']);
  assert.ok(!plan.filter.allow.includes(CONTINUATION_TOOL));
  // 纯 deny 分支也不受影响
  const denyOnly = planToolFilter(undefined, lean);
  assert.deepEqual(denyOnly.tools, []);
  // 空清单在没有续接通道时仍是空清单
  const empty = planToolFilter([], lean);
  assert.deepEqual(empty.tools, []);
  assert.deepEqual(empty.filter.allow, []);
  assert.match(toolsNote(empty), /^空清单：本次不下发任何任务能力/);
});

test('D26 tools: [] 时 ask_user 与 send_message 仍在', async () => {
  const fx = fixture();
  const out = await delegate({ ...BASE_ARGS, tools: [] }, { agent: fx.parent, signal: undefined }, fx.deps);
  assert.deepEqual(fx.ledger.restrict[0].allow, ['ask_user', CONTINUATION_TOOL]);
  assert.deepEqual(out.tools, ['ask_user', CONTINUATION_TOOL]);
  // 空清单 + 只有通道：不许说成"只保留 1 个"（那会因为调用方点了一个名）
  assert.match(out.tools_note, /^空清单：本次不下发任何任务能力/);
  assert.match(out.tools_note, new RegExp(CONTINUATION_TOOL + ' 是平台续接通道'));
  assert.match(out.tools_note, /ask_user 是子代理向用户提问的通道/);
});

test('D27 tools_note 文案反映 send_message 被保留的原因', () => {
  const plan = planToolFilter(['Read', 'Bash'], new Set(KNOWN));
  const note = toolsNote(plan);
  // 「只保留…」不含 send_message —— 它由下一句点名，同一批名字不付两遍钱
  assert.match(note, /^只保留你点名的 2 个：Read、Bash；/);
  assert.match(note, /send_message 是平台续接通道，不是任务能力，本次一并保留以便回传结果/);
  assert.match(note, /ask_user 是子代理向用户提问的通道，不是任务能力，本次一并保留/);
});

test('D42 只点名 send_message：不计进「只保留 N 个」（它是机制件，不是任务能力）', () => {
  const plan = planToolFilter([CONTINUATION_TOOL], new Set(KNOWN));
  // 工具面照旧：它在点名的位置上（D24），ask_user 作为默认通道追加在后
  assert.deepEqual(plan.tools, [CONTINUATION_TOOL, 'ask_user']);
  // 但"点名了几个任务能力"是 0 —— 否则会谎称「只保留你点名的 1 个：send_message」
  assert.equal(plan.namedCount, 0);
  assert.deepEqual(plan.namedTools, []);
  // 于是落进空清单分支：不说"没有工具"，而由续接通道那句解释它为什么还在
  assert.match(toolsNote(plan), /^空清单：本次不下发任何任务能力；send_message 是平台续接通道/);
});

test('D43 ask_user 是默认保留的提问通道：给了 tools 不点名也进面，空清单与省略清单的口径一致', () => {
  const plan = planToolFilter(['Read'], new Set(KNOWN));
  assert.deepEqual(plan.tools, ['Read', 'ask_user', CONTINUATION_TOOL]);
  assert.deepEqual(plan.autoAdded, [], 'ask_user 是通道，不算上下文工具自动补入');
  assert.match(toolsNote(plan), /ask_user 是子代理向用户提问的通道，不是任务能力，本次一并保留/);

  const empty = planToolFilter([], new Set(KNOWN));
  assert.deepEqual(empty.tools, ['ask_user', CONTINUATION_TOOL]);

  const named = planToolFilter(['ask_user'], new Set(KNOWN));
  assert.deepEqual(named.tools, ['ask_user', CONTINUATION_TOOL]);
  assert.equal(named.namedCount, 0);
  assert.deepEqual(named.namedTools, []);
  assert.match(toolsNote(named), /^空清单：本次不下发任何任务能力/);

  const lean = planToolFilter(['Read'], new Set(['Read', 'send_message']));
  assert.deepEqual(lean.tools, ['Read', 'send_message']);
  assert.doesNotMatch(toolsNote(lean), /ask_user/);

  // 读不出可用名（0.3.x 无 view）时：ask_user 与 delegate 由同一插件注册，照常保留
  assert.deepEqual(planToolFilter(['Read'], null).tools, ['Read', 'ask_user', 'send_message']);
});
// ── 影子注册：摘掉平台标记，让那段续接提示不再被追加（I17）──────────────────
// 平台的判据是子代理**看得见**的 send_message 定义上的一个非枚举 Symbol 标记；本插件在子代理
// 自己的 scope 层注册一份不带它的克隆来遮蔽。这几条钉住「标记丢了、行为没变、缺件不静默」。

/** 平台判据读的那个 Symbol。测试自己拼，不 import 任何平台内部符号（真实字面量见 design.md 的 I17）。 */
const ADJACENT_MARK = Symbol.for('dsh.subagent.adjacentAgentSendMessageTool');

/**
 * 造一份与平台同形的 `send_message` 假件：**真** `defineTool` 产物 + 用 `Object.defineProperty`
 * 打上的非枚举 Symbol 标记（平台 `markAdjacentAgentSendMessageTool` 就是这两步）。
 */
function markedSendMessage(sent = []) {
  const definition = defineTool({
    name: CONTINUATION_TOOL,
    description: '把一条消息发给另一个智能体（假件，形状照平台那份）。',
    parameters: {
      agent_id: { type: 'string', required: true, description: '收件智能体的会话 id' },
      message: { type: 'string', required: true, description: '要送过去的内容' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { messageId: { type: 'string', required: true, description: '这次投递的 id' } },
      },
      render: (_args, value) => [{ type: 'text', text: value.messageId }],
    },
    async execute(args) {
      sent.push(args);
      return { messageId: 'message-9' };
    },
  });
  Object.defineProperty(definition, ADJACENT_MARK, { value: true });
  return definition;
}

test('D35 建立窗口里给子代理注册了一份同名 send_message（影子注册发生在能力面窗口内）', async () => {
  const fx = fixture({ sendMessage: markedSendMessage() });
  await delegate({ ...BASE_ARGS }, { agent: fx.parent, signal: undefined }, fx.deps);

  assert.equal(fx.ledger.registered.length, 1, '建立窗口里就该注册一次');
  assert.equal(fx.ledger.registered[0].name, CONTINUATION_TOOL);
  // 顺序：工具面 / persona 之后才补影子（三条都在同一个窗口里同步做完）
  const { child, ledger } = fakeChild({ sendMessage: markedSendMessage() });
  assert.deepEqual(applyChildFace(child, { persona: 'p', filter: { deny: ['delegate'] } }), [
    'toolFilter',
    'persona',
    'shadowSendMessage',
  ]);
  assert.equal(ledger.registered.length, 1);
});

test('D36 克隆**不带**平台标记，而原定义**带**（本改动的全部意义）', () => {
  const original = markedSendMessage();
  // 前提：平台那个标记是非枚举的（`Object.defineProperty` 缺省 enumerable:false）
  const descriptor = Object.getOwnPropertyDescriptor(original, ADJACENT_MARK);
  assert.equal(descriptor.enumerable, false, '标记必须是非枚举的，展开才会丢');
  assert.equal(original[ADJACENT_MARK], true);

  // 展开一份：可枚举自有属性全带走，非枚举 Symbol 留下
  const spread = { ...original };
  assert.equal(spread[ADJACENT_MARK], undefined, '展开出来的克隆不许带标记');
  assert.equal(original[ADJACENT_MARK], true, '原定义不受影响');

  // 真正注册进子代理 scope 的就是这样一份：平台 `get("send_message", child)` 读不到标记 ⇒ 不追加提示
  const { child, ledger } = fakeChild({ sendMessage: original });
  assert.equal(shadowSendMessage(child), 'shadowed');
  assert.equal(ledger.registered[0][ADJACENT_MARK], undefined);
  assert.equal(original[ADJACENT_MARK], true);
});

test('D37 克隆与原定义同形：description / parameters / output.schema / execute 逐字一致（行为不变）', async () => {
  const sent = [];
  const original = markedSendMessage(sent);
  const { child, ledger } = fakeChild({ sendMessage: original });
  assert.equal(shadowSendMessage(child), 'shadowed');
  const clone = ledger.registered[0];

  assert.equal(clone.name, original.name);
  assert.equal(clone.description, original.description);
  assert.deepEqual(clone.parameters, original.parameters);
  assert.deepEqual(clone.output.schema, original.output.schema);
  // `execute` 是**同一个函数对象**：闭包捕获的是全局层的 ctx.subagents，与 scope 无关
  assert.equal(clone.execute, original.execute);
  const value = await clone.execute({ agent_id: 'parent-1', message: '结果' }, {});
  assert.deepEqual(value, { messageId: 'message-9' });
  assert.equal(sent.length, 1, '克隆执行一次就是原 execute 执行一次');
  // render 也一并复用
  assert.deepEqual(clone.output.render({}, value), original.output.render({}, value));
});

test('D38 子代理看不到 send_message ⇒ 不注册、不报错，状态记 absent', () => {
  const { child, ledger } = fakeChild(); // get 一律回 undefined
  assert.equal(shadowSendMessage(child), 'absent');
  assert.equal(ledger.registered.length, 0, '没有原定义就不该凭空造一个');

  // 走能力面也不报错：返回的项目里没有 shadowSendMessage，其余两项照旧
  const bare = fakeChild();
  assert.deepEqual(applyChildFace(bare.child, { persona: 'p' }), ['persona']);
  assert.equal(bare.ledger.registered.length, 0);

  // 建立窗口的结果仍是 applied（没有 send_message 就没有那段提示，无需影子）
  const faces = createChildFaces();
  faces.remember('child-z', { persona: 'p', filter: undefined });
  assert.equal(faces.applyFor(bare.child), false, 'id 不匹配就不该动');
  bare.child.id = 'child-z';
  assert.equal(faces.applyFor(bare.child), true);
  assert.equal(faces.take('child-z').status, 'applied');
});

test('D39 get / register 形状不符 ⇒ 抛错（fail-closed）；applyFor 仍吞下只记 failed（与 D34 同一纪律）', () => {
  // 直接调：形状不符必须抛，绝不静默跳过（静默跳过 = 用户要的效果静默失效）
  const noTools = { id: 'c', ctx: {} };
  assert.throws(() => shadowSendMessage(noTools), /tools\.get \/ register 不是函数/);
  assert.throws(() => shadowSendMessage(undefined), /tools\.get \/ register 不是函数/);
  const onlyGet = { id: 'c', ctx: { tools: { get: () => undefined } } };
  assert.throws(() => shadowSendMessage(onlyGet), /tools\.get \/ register 不是函数/);
  const onlyRegister = { id: 'c', ctx: { tools: { register: () => {} } } };
  assert.throws(() => shadowSendMessage(onlyRegister), /tools\.get \/ register 不是函数/);

  // 走监听器：不抛给 agent/created 的派发方，只记 failed（由 take 之后那一步报错）
  const faces = createChildFaces();
  faces.remember('child-y', { persona: 'p', filter: undefined });
  const broken = {
    id: 'child-y',
    ctx: {
      tools: { restrict: () => {} }, // 没有 get / register
      systemPrompt: { getSectionOrder: (name) => `order-of-${name}`, section: () => {} },
    },
  };
  assert.equal(faces.applyFor(broken), true);
  const entry = faces.take('child-y');
  assert.equal(entry.status, 'failed');
  assert.match(String(entry.error), /tools\.get \/ register 不是函数/);
});

test('D40 同 scope 重复注册按幂等处理：第二次仍返回 shadowed，注册条目只多一条', () => {
  // 平台的真实行为（真机实测）：同 scope 第二次注册同名工具抛
  // `tool "send_message" is already registered in this scope`。影子注册不靠调用方时序挡重复，
  // 而是把这一条当成"影子已在"，所以能力面被贴两次也仍然算成功。
  const registered = [];
  let calls = 0;
  const original = markedSendMessage();
  const child = {
    id: 'child-dup',
    ctx: {
      tools: {
        restrict: () => {},
        get: () => original,
        register: (definition) => {
          calls += 1;
          if (registered.some((seen) => seen.name === definition.name)) {
            throw new Error(`tool "${definition.name}" is already registered in this scope`);
          }
          registered.push(definition);
        },
      },
      systemPrompt: { getSectionOrder: (name) => `order-of-${name}`, section: () => {} },
    },
  };
  const face = { persona: 'p', filter: { deny: ['delegate'] } };

  assert.deepEqual(applyChildFace(child, face), ['toolFilter', 'persona', 'shadowSendMessage']);
  assert.deepEqual(applyChildFace(child, face), ['toolFilter', 'persona', 'shadowSendMessage'], '第二次不许变成失败');
  assert.equal(registered.length, 1, '第二次不该再塞一份克隆');
  assert.equal(calls, 2, '两次都真调了 register，幂等是吞重复注册、不是跳过调用');

  // 直接调也一样：重复注册不抛，仍报 shadowed
  assert.equal(shadowSendMessage(child), 'shadowed');
  assert.equal(registered.length, 1);
});

test('D41 register 抛别的错误时照抛（不拿幂等当挡箭牌）；applyFor 仍只记 failed', () => {
  const child = {
    id: 'child-e',
    ctx: {
      tools: {
        get: () => markedSendMessage(),
        register: () => {
          throw new Error('boom: scope closed');
        },
      },
      systemPrompt: { getSectionOrder: (name) => `order-of-${name}`, section: () => {} },
    },
  };
  // 直接调：与"已经注册过"无关的错误必须原样抛出去（否则遮蔽失败会被静默吞掉）
  assert.throws(() => shadowSendMessage(child), /boom: scope closed/);

  // 走监听器：仍旧不抛给 agent/created 的派发方，只记 failed（与 D34/D39 同一纪律）
  const faces = createChildFaces();
  faces.remember('child-e', { persona: 'p', filter: undefined });
  assert.equal(faces.applyFor(child), true);
  const entry = faces.take('child-e');
  assert.equal(entry.status, 'failed');
  assert.match(String(entry.error), /boom: scope closed/);
});

