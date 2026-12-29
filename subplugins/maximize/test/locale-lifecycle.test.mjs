/**
 * dsh-maximize 的浏览器半边会跟随 DSH 的条目生命周期热替换：旧条目先拆、新条目再挂。
 * 这里用与 dsh-client-locale 同口径的词表替身跑真实的 client.js，钉住两件事：
 * 中英文一次注册；旧条目拆除时归还自己占的词条，让下一次挂载不撞 already has locale。
 */
import { strict as assert } from 'node:assert'
import test from 'node:test'

const NS = 'dsh-maximize'

/** 只保留本次要观测的 register / dispose / bind 语义；重复占用时同样抛错。 */
class LocaleRegistry {
  constructor() {
    this.dicts = new Map()
    this.active = 'zh'
  }

  register(ns, localeOrDicts, dict) {
    const pairs = typeof localeOrDicts === 'string' ? [[localeOrDicts, dict]] : Object.entries(localeOrDicts)
    let locales = this.dicts.get(ns)
    if (!locales) {
      locales = new Map()
      this.dicts.set(ns, locales)
    }
    for (const [locale] of pairs) {
      if (locales.has(locale.toLowerCase())) {
        throw new Error(`locale namespace "${ns}" already has locale "${locale}"`)
      }
    }
    for (const [locale, entries] of pairs) locales.set(locale.toLowerCase(), entries)
    return () => {
      const owner = this.dicts.get(ns)
      if (!owner) return
      for (const [locale, entries] of pairs) {
        const key = locale.toLowerCase()
        if (owner.get(key) === entries) owner.delete(key)
      }
    }
  }

  bind(ns) {
    return key => {
      for (const locale of [this.active, 'en']) {
        const hit = this.dicts.get(ns)?.get(locale)?.[key]
        if (hit !== undefined) return hit
      }
      return key
    }
  }
}

async function loadClient() {
  let spec
  globalThis.window = { __ModuleLoader__: { load(value) { spec = value } } }
  // 带查询串另起一份模块实例：--test-isolation=none 时同进程里 dblclick.test.mjs 已先 import 过
  // 裸 ../client.js，模块缓存会让本次 import 不再求值、__ModuleLoader__.load 不触发，spec 为 undefined。
  await import('../client.js?locale-lifecycle')
  const React = { createElement() {}, useState() {}, useEffect() {}, useRef() {}, useCallback() {} }
  return spec.factory(name => {
    assert.equal(name, 'react')
    return React
  })
}

/** 只实现 apply 用到的 ctx 面：effect 收集回调交出的清理函数，作用域拆除时逐个执行。 */
function createScope(locale) {
  const cleanups = []
  return {
    ctx: {
      locale,
      slots: { inject(_name, setup) { return setup() }, register() { return () => {} } },
      effect(setup) {
        const cleanup = setup()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
        return cleanup
      },
    },
    dispose() {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    },
  }
}

test('词条随作用域注册；旧条目拆除后重挂不报重复，中英文仍各自可用', async () => {
  const client = await loadClient()
  const locale = new LocaleRegistry()

  const first = createScope(locale)
  client.apply(first.ctx)
  assert.deepEqual([...locale.dicts.get(NS).keys()].sort(), ['en', 'zh'])
  assert.equal(locale.bind(NS)('enter'), '全屏')
  assert.equal(locale.bind(NS)('exit'), '退出全屏')
  assert.match(locale.bind(NS)('enterHint'), /双击空白处/, '悬停提示要告诉用户还能双击空白处进全屏')
  assert.match(locale.bind(NS)('exitHint'), /双击空白处/, '悬停提示要告诉用户全屏内也能双击空白处退出')
  locale.active = 'en'
  assert.equal(locale.bind(NS)('enter'), 'Fullscreen')
  assert.equal(locale.bind(NS)('exit'), 'Exit fullscreen')
  assert.equal(locale.bind(NS)('enterHint'), 'Fullscreen (or double-click blank area)')
  assert.equal(locale.bind(NS)('exitHint'), 'Exit fullscreen (or double-click blank area)')

  first.dispose()

  // 旧条目拆除后，同一页面会立刻挂上新条目；泄漏的注册会在这里报 already has locale。
  const second = createScope(locale)
  assert.doesNotThrow(() => client.apply(second.ctx))
  assert.deepEqual([...locale.dicts.get(NS).keys()].sort(), ['en', 'zh'], '旧作用域的词条必须已归还，新作用域只留自己的一份')
  locale.active = 'zh'
  assert.equal(locale.bind(NS)('enter'), '全屏')
  assert.match(locale.bind(NS)('enterHint'), /双击空白处/, '重挂之后新作用域也带着提示词条')
  assert.match(locale.bind(NS)('exitHint'), /双击空白处/)
  second.dispose()
  assert.equal(locale.dicts.get(NS).size, 0)
})
