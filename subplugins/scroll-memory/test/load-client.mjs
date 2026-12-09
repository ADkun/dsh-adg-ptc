// 把 client.js 载进来：整文件就是一次 window.__ModuleLoader__.load({ id, factory })，
// 所以摆一个假的 __ModuleLoader__ 把 spec 接住，再跑 factory 拿导出。
// 结果缓存在 globalThis 上：dsh 沙箱里跑测试要加 --test-isolation=none，那时多个测试文件共用
// 一个进程、ES 模块只求值一次 —— 不缓存的话第二个文件会拿到空数组。
const KEY = Symbol.for('adg-scroll-memory.test.loaded');

async function load() {
  const specs = [];
  globalThis.window = globalThis.window || {};
  globalThis.window.__ModuleLoader__ = { load: spec => { specs.push(spec); } };
  await import('../client.js');
  const spec = specs[0];
  return { spec, client: spec.factory(() => { throw new Error('client.js 不应 require 任何模块'); }) };
}

export const loaded = globalThis[KEY] === undefined ? (globalThis[KEY] = await load()) : globalThis[KEY];
