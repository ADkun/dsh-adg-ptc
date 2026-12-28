/**
 * 双击正文区空白处进出全屏 —— 在真实 client.js 上跑的行为测试。
 *
 * 假 React 只实现 client.js 真正用到的五个钩子：createElement 造普通对象并接上 ref，useState 存一份可读的
 * 值并记下 setter 的写入，useEffect 记下 fn 与 deps、由测试 flush 时「先跑上次清理函数、再按 deps 变化重跑」。
 * DOM 是手搭的一棵假元素树；迷你选择器匹配器只认逗号列表、tag、.class、[attr]、[attr="v"]、:not([...])，
 * 碰到别的形状当场抛错 —— 生产选择器写歪时这份测试立刻失败。
 *
 * 断言只认用户能观测到的东西：ctx.layout.toggleSidebar 是否被调、按钮的 aria-label 与 title 是否翻转、
 * document 上的 dblclick 监听是否还在。
 */
import { strict as assert } from 'node:assert'
import test from 'node:test'

// ---------- 迷你选择器匹配器 ----------

const selectorCache = new Map()

function parseCompound(raw, full) {
  if (raw === '') throw new Error(`选择器里出现空项：${full}`)
  const spec = { tag: null, classes: [], attrs: [], nots: [] }
  let i = 0
  const tagMatch = /^[a-zA-Z][\w-]*/.exec(raw)
  if (tagMatch) {
    spec.tag = tagMatch[0].toLowerCase()
    i = tagMatch[0].length
  }
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '.') {
      const m = /^\.([\w-]+)/.exec(raw.slice(i))
      if (!m) throw new Error(`不支持的 class 选择器：${full}`)
      spec.classes.push(m[1])
      i += m[0].length
    } else if (ch === '[') {
      const end = raw.indexOf(']', i)
      if (end < 0) throw new Error(`属性选择器没闭合：${full}`)
      const body = raw.slice(i + 1, end)
      const m = /^([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?$/.exec(body)
      if (!m) throw new Error(`不支持的属性选择器 [${body}]：${full}`)
      spec.attrs.push({ name: m[1], value: m[2] ?? m[3] ?? m[4] ?? null })
      i = end + 1
    } else if (raw.startsWith(':not(', i)) {
      let j = i + 4
      let depth = 0
      for (; j < raw.length; j += 1) {
        if (raw[j] === '(') depth += 1
        else if (raw[j] === ')') { depth -= 1; if (depth === 0) break }
      }
      if (depth !== 0) throw new Error(`:not() 没闭合：${full}`)
      spec.nots.push(parseCompound(raw.slice(i + 5, j).trim(), full))
      i = j + 1
    } else {
      throw new Error(`不支持的选择器形状 "${raw.slice(i)}"：${full}`)
    }
  }
  return spec
}

function parseSelectorList(selector) {
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of selector) {
    if (ch === '(' || ch === '[') depth += 1
    else if (ch === ')' || ch === ']') depth -= 1
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  if (depth !== 0) throw new Error(`选择器括号不配对：${selector}`)
  parts.push(cur)
  return parts.map(raw => parseCompound(raw.trim(), selector))
}

function compiled(selector) {
  let specs = selectorCache.get(selector)
  if (!specs) {
    specs = parseSelectorList(selector)
    selectorCache.set(selector, specs)
  }
  return specs
}

function matchesCompound(node, spec) {
  if (spec.tag && node.tag !== spec.tag) return false
  const classAttr = node.getAttribute('class')
  const classes = classAttr ? classAttr.split(/\s+/).filter(Boolean) : []
  for (const c of spec.classes) if (!classes.includes(c)) return false
  for (const a of spec.attrs) {
    const v = node.getAttribute(a.name)
    if (v === null) return false
    if (a.value !== null && v !== a.value) return false
  }
  for (const n of spec.nots) if (matchesCompound(node, n)) return false
  return true
}

function matches(node, selector) {
  return compiled(selector).some(spec => matchesCompound(node, spec))
}

// ---------- 假元素树 ----------

const nodeProto = {
  get parentElement() { return this.parent },
  getAttribute(name) {
    if (name === 'class') {
      const v = this.attrs.class ?? this.attrs.className
      return v === undefined ? null : v
    }
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null
  },
  hasAttribute(name) { return this.getAttribute(name) !== null },
  closest(selector) {
    for (let cur = this; cur; cur = cur.parent) if (matches(cur, selector)) return cur
    return null
  },
  querySelector(selector) {
    const walk = nodes => {
      for (const child of nodes) {
        if (child.tag && matches(child, selector)) return child
        const deeper = walk(child.children ?? [])
        if (deeper) return deeper
      }
      return null
    }
    return walk(this.children ?? [])
  },
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } },
}

function makeNode(tag, attrs = {}, children = [], ownerDocument = null) {
  const node = Object.create(nodeProto)
  node.tag = tag.toLowerCase()
  node.attrs = { ...attrs }
  node.children = []
  node.parent = null
  node.ownerDocument = ownerDocument
  node.clientWidth = 0
  node.clientHeight = 0
  node.clientLeft = 0
  node.clientTop = 0
  for (const child of children) {
    node.children.push(child)
    child.parent = node
  }
  return node
}

function createDocument(selection) {
  const listeners = new Map()
  let current = selection
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatch(type, event) { for (const fn of [...(listeners.get(type) ?? [])]) fn(event) },
    listenerCount(type) { return listeners.get(type)?.size ?? 0 },
    getSelection() { return current },
    setSelection(next) { current = next },
  }
}

function createWindow() {
  const listeners = new Map()
  return {
    __ModuleLoader__: { load() {} },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    listenerCount(type) { return listeners.get(type)?.size ?? 0 },
  }
}

/** 正文区假页面：region(chat) > scroll > [flow(消息气泡 / flow 行 / 按钮), 空白 div, .mz-dock, composer(region=composer)]。 */
function buildPage({ doc, withFlow = true }) {
  const mk = (tag, attrs, children) => makeNode(tag, attrs, children, doc)

  const blank = mk('div', { class: 'blank-spacer' })
  const bubbleText = mk('p', {})
  const bubble = mk('div', { 'data-message-bubble': '' }, [bubbleText])
  const flowRowInner = mk('span', {})
  const flowRow = mk('div', { 'data-chat-flow-key': 'row-1' }, [flowRowInner])
  const buttonLabel = mk('span', {})
  const button = mk('button', {}, [buttonLabel])
  // .mz-dock 故意放进正文区里：只有它真被「.mz-dock 内的落点也算非空白」挡下，这条用例才判得动
  // （放 region 外会被 region 判据先挡掉，测不到这一条）。
  const dockLine = mk('span', { class: 'mz-line' })
  const dock = mk('div', { class: 'mz-dock' }, [dockLine])

  const flow = mk('div', { 'data-chat-flow': '' }, [bubble, flowRow, button])
  const scroll = mk('div', { 'data-conversation-scroll': '' }, withFlow ? [flow, blank, dock] : [blank, dock])
  // 滚动条几何：内容区 = x∈[10,410)、y∈[20,320)，clientLeft/clientTop 为 0。
  scroll.getBoundingClientRect = () => ({ left: 10, top: 20, right: 410, bottom: 320, width: 400, height: 300 })
  scroll.clientWidth = 400
  scroll.clientHeight = 300
  scroll.clientLeft = 0
  scroll.clientTop = 0

  const composerInner = mk('div', {})
  const composer = mk('div', { 'data-composer-seat': '', 'data-conversation-region': 'composer' }, [composerInner])
  scroll.children.push(composer)
  composer.parent = scroll

  const region = mk('div', { 'data-conversation-content': '', 'data-conversation-region': 'chat' }, [scroll])
  const sidebarInner = mk('div', {})
  const sidebar = mk('aside', { 'data-sidebar': '' }, [sidebarInner])

  // 别的 region 值（已装 dsh 里目前只有 chat / composer 两个值）。它里面也放一份 [data-chat-flow]，
  // 这样只有「最近祖先的 region 值必须等于 chat」这一条才挡得下它 —— 让那条判据不是空转。
  const otherRegionInner = mk('div', {}, [])
  const otherRegionFlow = mk('div', { 'data-chat-flow': '' }, [otherRegionInner])
  const otherRegion = mk('div', { 'data-conversation-region': 'trajectory' }, [otherRegionFlow])

  return { blank, bubble, bubbleText, flow, flowRow, flowRowInner, button, buttonLabel, dock, dockLine, scroll, composer, composerInner, region, sidebar, sidebarInner, otherRegion, otherRegionFlow, otherRegionInner }
}

// ---------- 假 React ----------

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false
  return a.every((v, i) => Object.is(v, b[i]))
}

function createReact() {
  const cells = []
  let cursor = 0
  let pending = []

  const react = {
    createElement(type, props, ...children) {
      const node = Object.create(nodeProto)
      node.tag = typeof type === 'string' ? type.toLowerCase() : null
      node.type = type
      node.props = props ?? {}
      node.attrs = node.props
      node.children = []
      node.parent = null
      node.ownerDocument = null
      node.clientWidth = 0
      node.clientHeight = 0
      node.clientLeft = 0
      node.clientTop = 0
      for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false || child === true) continue
        node.children.push(child)
        if (typeof child === 'object') child.parent = node
      }
      if (node.attrs.ref && typeof node.attrs.ref === 'object') node.attrs.ref.current = node
      return node
    },
    useState(init) {
      const i = cursor++
      if (!cells[i]) cells[i] = { kind: 'state', value: typeof init === 'function' ? init() : init, writes: [] }
      const cell = cells[i]
      const set = next => {
        const value = typeof next === 'function' ? next(cell.value) : next
        cell.value = value
        cell.writes.push(value)
      }
      return [cell.value, set]
    },
    useRef(init) {
      const i = cursor++
      if (!cells[i]) cells[i] = { kind: 'ref', current: init }
      return cells[i]
    },
    useCallback(fn) {
      cursor++
      return fn
    },
    useEffect(fn, deps) {
      const i = cursor++
      if (!cells[i]) cells[i] = { kind: 'effect', hasRun: false, deps: undefined, cleanup: undefined }
      pending.push({ i, fn, deps })
    },
  }

  function render(component) {
    cursor = 0
    pending = []
    return component()
  }

  /** 一次渲染之后跑 effect：先跑上次的清理函数，再按 deps 是否变化决定要不要重跑。 */
  function flush() {
    for (const { i, fn, deps } of pending.splice(0)) {
      const cell = cells[i]
      const changed = !cell.hasRun || deps === undefined || !sameDeps(cell.deps, deps)
      if (!changed) continue
      if (typeof cell.cleanup === 'function') {
        const cleanup = cell.cleanup
        cell.cleanup = undefined
        cleanup()
      }
      cell.hasRun = true
      cell.deps = deps
      const cleanup = fn()
      if (typeof cleanup === 'function') cell.cleanup = cleanup
    }
  }

  function unmount() {
    for (const cell of cells) {
      if (cell && cell.kind === 'effect' && typeof cell.cleanup === 'function') {
        const cleanup = cell.cleanup
        cell.cleanup = undefined
        cleanup()
      }
    }
  }

  return { react, render, flush, unmount }
}

// ---------- 挂载真实 client.js ----------

const LABELS = { enter: 'enter-label', exit: 'exit-label', enterHint: 'enter-hint', exitHint: 'exit-hint' }

let spec = null

async function loadSpec() {
  if (spec) return spec
  globalThis.window = { __ModuleLoader__: { load(value) { spec = value } }, addEventListener() {}, removeEventListener() {} }
  await import('../client.js')
  assert.equal(spec?.id, 'dsh-maximize', 'client.js 应向 __ModuleLoader__ 注册 dsh-maximize')
  return spec
}

function findTag(node, tag) {
  if (!node) return null
  if (node.tag === tag) return node
  for (const child of node.children ?? []) {
    const hit = findTag(child, tag)
    if (hit) return hit
  }
  return null
}

async function mount({ selection = null, sidebarCollapsed = false, withFlow = true } = {}) {
  const loaded = await loadSpec()
  const doc = createDocument(selection)
  const win = createWindow()
  globalThis.document = doc
  globalThis.window = win

  const page = buildPage({ doc, withFlow })
  const reactCtl = createReact()
  let slotRender = null
  let toggleSidebarCalls = 0
  const ctx = {
    layout: { toggleSidebar() { toggleSidebarCalls += 1 } },
    locale: { register: () => () => {}, bind: () => key => LABELS[key] ?? key },
    slots: {
      inject(_name, setup) { return setup() },
      register(_desc, render) { slotRender = render; return () => {} },
    },
    effect(setup) { return setup() },
  }

  const client = loaded.factory(name => {
    assert.equal(name, 'react')
    return reactCtl.react
  })
  client.apply(ctx)
  assert.equal(typeof slotRender, 'function', 'client.js 应把组件注册进 shell.overlay 槽')

  // dock 根挂进 shell 叠层；overlay 的父元素就是 shell 那一帧（左侧栏展开时没有 data-sidebar-collapsed）。
  const frame = makeNode('div', sidebarCollapsed ? { 'data-sidebar-collapsed': '' } : {})
  const overlay = makeNode('div', { 'data-shell-overlay': '' })
  overlay.parent = frame

  let tree = null
  function rerender() {
    const element = slotRender()
    tree = reactCtl.render(() => element.type(element.props))
    tree.parent = overlay
    reactCtl.flush()
    return tree
  }

  function dblclick(target, { clientX = 100, clientY = 100, defaultPrevented = false } = {}) {
    doc.dispatch('dblclick', {
      target,
      clientX,
      clientY,
      defaultPrevented,
      preventDefault() { this.defaultPrevented = true },
      stopPropagation() {},
    })
  }

  return {
    page,
    doc,
    win,
    rerender,
    dblclick,
    unmount: () => reactCtl.unmount(),
    toggleSidebarCalls: () => toggleSidebarCalls,
    ariaLabel: () => findTag(tree, 'button')?.attrs['aria-label'],
    title: () => findTag(tree, 'button')?.attrs.title,
  }
}

/** 负例的对照：同一次挂载里点空白处必须真的进全屏，否则「没触发」证明不了那条判据。 */
function assertBlankArmed(m) {
  const before = m.toggleSidebarCalls()
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), before + 1, '同一页里双击空白处应当照常进全屏')
}

// ---------- 用例 ----------

test('正文区空白处双击：非全屏进全屏、全屏内同样双击退出（走同一条 enter()/exit() 路径）', async () => {
  const m = await mount()
  m.rerender()
  assert.equal(m.ariaLabel(), 'enter-label')
  assert.equal(m.title(), 'enter-hint')
  assert.equal(m.toggleSidebarCalls(), 0)

  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 1, '进全屏时折叠左栏')
  m.rerender()
  assert.equal(m.ariaLabel(), 'exit-label', '进全屏后按钮语义翻成「退出全屏」')
  assert.equal(m.title(), 'exit-hint')

  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 2, '退全屏时还原左栏')
  m.rerender()
  assert.equal(m.ariaLabel(), 'enter-label')
})

test('落点在消息气泡内不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.bubbleText)
  assert.equal(m.toggleSidebarCalls(), 0)
  m.rerender()
  assert.equal(m.ariaLabel(), 'enter-label')
  assertBlankArmed(m)
})

test('落点在 [data-chat-flow-key] 行内不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.flowRowInner)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('落点在正文区的按钮内不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.buttonLabel)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('落点在输入框区（region=composer）内不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.composerInner)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('落点最近的 [data-conversation-region] 值不是 chat 时不触发（哪怕里面也有 [data-chat-flow]）', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.otherRegionInner)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('落点在 region 之外的侧栏里不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.sidebarInner)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('空会话（region 里没有 [data-chat-flow]）不触发', async () => {
  const empty = await mount({ withFlow: false })
  empty.rerender()
  assert.equal(empty.doc.listenerCount('dblclick'), 1, '监听在，但被空会话判据挡下')
  empty.dblclick(empty.page.blank)
  assert.equal(empty.toggleSidebarCalls(), 0)

  // 对照：同一份假页面补上消息列就照常触发。
  const full = await mount({ withFlow: true })
  full.rerender()
  full.dblclick(full.page.blank)
  assert.equal(full.toggleSidebarCalls(), 1)
})

test('落点在 .mz-dock 内不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.dockLine)
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('落点是滚动容器自身：点在滚动条上不触发，点在内容区触发', async () => {
  const m = await mount()
  m.rerender()
  // 内容区左侧 x = 100 - 10 = 90 < 400，y = 100 - 20 = 80 < 300。
  m.dblclick(m.page.scroll, { clientX: 500, clientY: 100 })
  assert.equal(m.toggleSidebarCalls(), 0, '横向落在右侧滚动条条带上')
  m.dblclick(m.page.scroll, { clientX: 100, clientY: 400 })
  assert.equal(m.toggleSidebarCalls(), 0, '纵向落在底部滚动条条带上')
  m.dblclick(m.page.scroll, { clientX: 100, clientY: 100 })
  assert.equal(m.toggleSidebarCalls(), 1, '同样是滚动容器自身，落在内容区就触发')
})

test('双击后留有非折叠选区不触发；选区折叠或没有选区则触发', async () => {
  const m = await mount({ selection: { isCollapsed: false, toString: () => '选中的正文' } })
  m.rerender()
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 0, '用户刚选中了文字，不该被当成空白处双击')

  m.doc.setSelection({ isCollapsed: false, toString: () => '' })
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 1, '非折叠但一个字都没选中不算')

  m.doc.setSelection({ isCollapsed: false, toString: () => '\n' })
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 2, '真双击空白处会选到空白字符（换行 / 空格），trim 后为空仍算空白')

  m.doc.setSelection({ isCollapsed: false, toString: () => '   \n  ' })
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 3, '只有空白字符的选区不算选中文字')

  m.doc.setSelection({ isCollapsed: true, toString: () => '选中的正文' })
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 4, '折叠选区不算选中')

  // Chrome 真双击空白时会把选区拉到最近的词上（选中文字在别处、不在点下面）—— 仍算空白。
  m.doc.setSelection({ isCollapsed: false, toString: () => '还', rangeCount: 1, getRangeAt: () => ({ getClientRects: () => [{ left: 800, top: 600, right: 830, bottom: 620 }] }) })
  m.dblclick(m.page.blank, { clientX: 100, clientY: 100 })
  assert.equal(m.toggleSidebarCalls(), 5, '选区在别处、没盖住双击点，就按空白处理')

  // 反过来：选区矩形盖住了双击点（用户双击的确实是选中的文字）—— 不触发。
  m.doc.setSelection({ isCollapsed: false, toString: () => '还', rangeCount: 1, getRangeAt: () => ({ getClientRects: () => [{ left: 80, top: 80, right: 130, bottom: 120 }] }) })
  m.dblclick(m.page.blank, { clientX: 100, clientY: 100 })
  assert.equal(m.toggleSidebarCalls(), 5, '选区盖住双击点才算选中了文字')

  m.doc.setSelection(null)
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 6, '拿不到选区时按空白处理')
})

test('事件已被别处处理（defaultPrevented）不触发', async () => {
  const m = await mount()
  m.rerender()
  m.dblclick(m.page.blank, { defaultPrevented: true })
  assert.equal(m.toggleSidebarCalls(), 0)
  assertBlankArmed(m)
})

test('组件卸载后监听器被摘掉，再双击不触发', async () => {
  const m = await mount()
  m.rerender()
  assert.equal(m.doc.listenerCount('dblclick'), 1)
  m.unmount()
  assert.equal(m.doc.listenerCount('dblclick'), 0, 'effect 清理函数要摘掉 dblclick 监听')
  m.dblclick(m.page.blank)
  assert.equal(m.toggleSidebarCalls(), 0)
})

test('dblclick 监听注册在 document 上，不在 window 上', async () => {
  const m = await mount()
  m.rerender()
  assert.equal(m.doc.listenerCount('dblclick'), 1)
  assert.equal(m.win.listenerCount('dblclick'), 0)
})
