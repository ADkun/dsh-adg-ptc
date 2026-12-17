// adg-delegate 的子模型选择单元测试（零依赖：node:test + node:assert/strict）。
// 对应 design.md 的 I20（子模型选择：镜像平台纯函数 + 调用时校验 + 默认路由 + 发现工具）。
// 跑法：cd subplugins/delegate && node --test test（沙箱加 --test-isolation=none）。

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LIST_MODELS_TOOL_NAME,
  assertAllowedModelSelection,
  delegate,
  delegateModelCatalog,
  delegationModelRequest,
  hasDelegationModelRequest,
  listDelegateModels,
  parentOptionsForDelegation,
  requestedAgentOptions,
  resolveChildAgentOptions,
} from '../lib/delegate.mjs';

/** 断言某个函数抛出带指定 code 的错误。 */
function throwsCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.code, code, `期望 code=${code}，实得 ${error.code}：${error.message}`);
    return true;
  });
}

// ── 纯函数：delegationModelRequest / hasDelegationModelRequest ──────────────
test('MS1 delegationModelRequest 把空串当没传', () => {
  assert.deepEqual(delegationModelRequest({ provider: 'a', model: '', reasoning_effort: '' }), { provider: 'a' });
  assert.deepEqual(delegationModelRequest({}), {});
  assert.deepEqual(delegationModelRequest({ provider: 'a', model: 'b', reasoning_effort: 'high' }), { provider: 'a', model: 'b', reasoning_effort: 'high' });
});

test('MS2 hasDelegationModelRequest 任一字段有值即为 true', () => {
  assert.equal(hasDelegationModelRequest({}), false);
  assert.equal(hasDelegationModelRequest({ model: 'b' }), true);
});

// ── 纯函数：requestedAgentOptions ──────────────────────────────────────────
test('MS3 没显式选择 ⇒ 原样返回 configured', () => {
  assert.deepEqual(requestedAgentOptions({ provider: 'x' }, {}, true, undefined, {}), { provider: 'x' });
  assert.equal(requestedAgentOptions(undefined, {}, true, undefined, {}), undefined);
});

test('MS4 关了却传模型 ⇒ MODEL_SELECTION_DISABLED', () => {
  throwsCode(() => requestedAgentOptions(undefined, { provider: 'a', model: 'b' }, false, undefined, {}), 'MODEL_SELECTION_DISABLED');
});

test('MS5 provider/model 必须成对，reasoning_effort 需要两者都在', () => {
  throwsCode(() => requestedAgentOptions(undefined, { provider: 'a' }, true, undefined, {}), 'INVALID_MODEL_REQUEST');
  throwsCode(() => requestedAgentOptions(undefined, { model: 'b' }, true, undefined, {}), 'INVALID_MODEL_REQUEST');
  throwsCode(() => requestedAgentOptions(undefined, { reasoning_effort: 'high' }, true, undefined, {}), 'INVALID_MODEL_REQUEST');
});

test('MS6 命中白名单 ⇒ 叠加 provider/model/reasoningEffort', () => {
  const out = requestedAgentOptions(undefined, { provider: 'a', model: 'b', reasoning_effort: 'high' }, true, { routes: [{ provider: 'a', model: 'b' }] }, {});
  assert.deepEqual(out, { provider: 'a', model: 'b', reasoningEffort: 'high' });
  const out2 = requestedAgentOptions(undefined, { provider: 'a', model: 'b' }, true, { routes: [{ provider: 'a', model: 'b' }] }, {});
  assert.equal(out2.provider, 'a'); assert.equal(out2.model, 'b'); assert.equal('reasoningEffort' in out2, true); assert.equal(out2.reasoningEffort, undefined);
});

test('MS7 白名单里没有 ⇒ MODEL_ROUTE_NOT_ALLOWED', () => {
  throwsCode(() => requestedAgentOptions(undefined, { provider: 'a', model: 'c' }, true, { routes: [{ provider: 'a', model: 'b' }] }, {}), 'MODEL_ROUTE_NOT_ALLOWED');
});

test('MS8 没有白名单（平台关）⇒ 只放行父路由', () => {
  assert.equal(assertAllowedModelSelection(undefined, { provider: 'a', model: 'b' }, { provider: 'a', model: 'b' }), undefined);
  throwsCode(() => assertAllowedModelSelection(undefined, { provider: 'a', model: 'b' }, { provider: 'a', model: 'z' }), 'MODEL_ROUTE_NOT_ALLOWED');
});

// ── 纯函数：parentOptionsForDelegation ─────────────────────────────────────
test('MS9 parentOptionsForDelegation 合并 options 与 model.current()，去掉创建期路由键', () => {
  const parent = {
    options: { provider: 'created-p', model: 'created-m', reasoningEffort: 'low', maxTokens: 9, keep: 1 },
    model: { current: () => ({ provider: 'live-p', model: 'live-m', reasoningEffort: 'high' }) },
  };
  assert.deepEqual(parentOptionsForDelegation(parent), { maxTokens: 9, keep: 1, provider: 'live-p', model: 'live-m', reasoningEffort: 'high' });
  assert.deepEqual(parentOptionsForDelegation({}), {});
});

// ── 纯函数：resolveChildAgentOptions ───────────────────────────────────────
test('MS10 关且没传 ⇒ undefined（继承父）', () => {
  assert.equal(resolveChildAgentOptions({ args: {}, enabled: false }), undefined);
});

test('MS11 关却传 ⇒ MODEL_SELECTION_DISABLED', () => {
  throwsCode(() => resolveChildAgentOptions({ args: { provider: 'a', model: 'b' }, enabled: false }), 'MODEL_SELECTION_DISABLED');
});

test('MS12 开 + 命中白名单 ⇒ agentOptions', () => {
  const out = resolveChildAgentOptions({ args: { provider: 'a', model: 'b' }, enabled: true, service: { allowedRoutes: () => [{ provider: 'a', model: 'b' }] }, parentOptions: {} });
  assert.equal(out.provider, 'a'); assert.equal(out.model, 'b');
});

test('MS13 开 + 无显式选择 + 平台有默认 ⇒ 用默认路由', () => {
  const out = resolveChildAgentOptions({ args: {}, enabled: true, service: { defaultRoute: () => ({ provider: 'd', model: 'dm' }) }, parentOptions: {} });
  assert.equal(out.provider, 'd'); assert.equal(out.model, 'dm'); assert.equal(out.reasoningEffort, undefined);
});

test('MS14 开 + 平台未配白名单 + 选父路由放行、选别的拒绝', () => {
  const service = { allowedRoutes: () => undefined };
  const out = resolveChildAgentOptions({ args: { provider: 'a', model: 'b' }, enabled: true, service, parentOptions: { provider: 'a', model: 'b' } });
  assert.equal(out.provider, 'a');
  throwsCode(() => resolveChildAgentOptions({ args: { provider: 'a', model: 'z' }, enabled: true, service, parentOptions: { provider: 'a', model: 'b' } }), 'MODEL_ROUTE_NOT_ALLOWED');
});

test('MS15 开 + 白名单空/非法（allowedRoutes 抛 INVALID）⇒ 冒泡', () => {
  const service = { allowedRoutes: () => { const e = new Error('empty'); e.code = 'INVALID_MODEL_SELECTION_SETTINGS'; throw e; } };
  throwsCode(() => resolveChildAgentOptions({ args: { provider: 'a', model: 'b' }, enabled: true, service, parentOptions: {} }), 'INVALID_MODEL_SELECTION_SETTINGS');
});

// ── 纯函数：delegateModelCatalog ──────────────────────────────────────────
test('MS16 关闭 ⇒ 报未开启', () => {
  const c = delegateModelCatalog({ enabled: false });
  assert.equal(c.enabled, false); assert.deepEqual(c.routes, []); assert.match(c.note, /未开启/);
});

test('MS17 开 + 平台未开启白名单 ⇒ routes 空、提示去配', () => {
  const c = delegateModelCatalog({ enabled: true, service: { allowedRoutes: () => undefined } });
  assert.equal(c.enabled, true); assert.deepEqual(c.routes, []); assert.match(c.note, /未开启|父模型/);
});

test('MS18 开 + 有路由与默认 ⇒ 列出并标默认', () => {
  const c = delegateModelCatalog({ enabled: true, service: { allowedRoutes: () => [{ provider: 'a', model: 'b' }], defaultRoute: () => ({ provider: 'a', model: 'b' }) } });
  assert.deepEqual(c.routes, [{ provider: 'a', model: 'b' }]); assert.deepEqual(c.default, { provider: 'a', model: 'b' });
});

test('MS19 开 + allowedRoutes 抛错 ⇒ 不抛，给可操作提示', () => {
  const c = delegateModelCatalog({ enabled: true, service: { allowedRoutes: () => { throw new Error('boom'); } } });
  assert.equal(c.enabled, true); assert.deepEqual(c.routes, []); assert.match(c.note, /不可用/);
});

test('MS20 listDelegateModels 读开关+服务', async () => {
  const off = await listDelegateModels({ readModelSelectionEnabled: () => false });
  assert.equal(off.enabled, false);
  const on = await listDelegateModels({ readModelSelectionEnabled: () => true, services: () => ({ subagentModelSelection: { allowedRoutes: () => [{ provider: 'a', model: 'b' }] } }) });
  assert.equal(on.enabled, true); assert.deepEqual(on.routes, [{ provider: 'a', model: 'b' }]);
});

test('MS21 工具名常量', () => { assert.equal(LIST_MODELS_TOOL_NAME, 'list_delegate_models'); });

// ── delegate() 集成：agentOptions 真正摊进 startActivation 的 spec ─────────
function integrationDeps({ enabled, service }) {
  const calls = [];
  const subagents = {
    getProvider: () => undefined,
    async startActivation(spec) { calls.push(spec); return { childId: spec.childId, dispose: async () => {} }; },
  };
  return {
    calls,
    deps: {
      services: () => ({ subagents, subagentModelSelection: service }),
      readModelSelectionEnabled: () => enabled,
      rememberFace: () => {},
      takeFace: () => ({ status: 'applied' }),
      rememberChild: () => {},
    },
  };
}
function integrationExec() {
  return {
    agent: { id: 'p1', options: {}, model: { current: () => ({ provider: 'a', model: 'b' }) }, ctx: { tools: { view: () => ({ restrictableNames: new Set(['Read', 'send_message']) }) } } },
    signal: undefined,
  };
}
test('MS22 开 + 显式选模型 ⇒ spec.agentOptions 带 provider/model；无选择时不含该键', async () => {
  const fx = integrationDeps({ enabled: true, service: { allowedRoutes: () => [{ provider: 'x', model: 'y' }] } });
  await delegate({ description: 'd', prompt: 'p', provider: 'x', model: 'y' }, integrationExec(), fx.deps);
  assert.equal(fx.calls.length, 1);
  assert.equal(fx.calls[0].agentOptions.provider, 'x');
  assert.equal(fx.calls[0].agentOptions.model, 'y');
  const fx2 = integrationDeps({ enabled: true, service: { defaultRoute: () => undefined } });
  await delegate({ description: 'd', prompt: 'p' }, integrationExec(), fx2.deps);
  assert.equal('agentOptions' in fx2.calls[0], false, '没选模型时 spec 不该有 agentOptions 键');
});

test('MS23 关 + 传模型 ⇒ 抛 MODEL_SELECTION_DISABLED 且不发起 startActivation', async () => {
  const fx = integrationDeps({ enabled: false, service: undefined });
  await assert.rejects(() => delegate({ description: 'd', prompt: 'p', provider: 'x', model: 'y' }, integrationExec(), fx.deps), (e) => e.code === 'MODEL_SELECTION_DISABLED');
  assert.equal(fx.calls.length, 0);
});

test('MS24 开 + 白名单拒绝 ⇒ 抛 MODEL_ROUTE_NOT_ALLOWED 且不发起 startActivation', async () => {
  const fx = integrationDeps({ enabled: true, service: { allowedRoutes: () => [{ provider: 'x', model: 'y' }] } });
  await assert.rejects(() => delegate({ description: 'd', prompt: 'p', provider: 'x', model: 'other' }, integrationExec(), fx.deps), (e) => e.code === 'MODEL_ROUTE_NOT_ALLOWED');
  assert.equal(fx.calls.length, 0);
});
