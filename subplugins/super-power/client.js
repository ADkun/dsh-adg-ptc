// adg-super-power 的浏览器半边：给「开着超能」的会话在**输入框（composer 卡片）**四周画一圈随主题
// 配色的光晕（开为主题色柔光，关为珍珠白微光）；点光晕即关（用户定稿：不做常驻控件，但关闭态也要
// 看得见 —— 一道几乎隐形的细线等于告诉用户"这里没有可以点的东西"）。
//
// 只认公开 DOM 契约：会话 id 从 [data-conversation-content] 读（id 在它自己身上或祖先的
// [data-conversation-session] 上）；画在哪由 [data-composer-card] 的矩形与圆角决定（光晕按卡片
// 圆角外扩几像素，离开卡片自带的边框）。不读别的插件的内部，不 import dsh 的任何模块。
//
// 为什么光晕是**真元素**而不是 CSS outline：outline 那一圈不接点击，点上去会穿过到下面的内容。
// 所以柔光本身是 pointer-events:none 的装饰层，真正接点击的是贴在卡片矩形**外面**的 12px 四条
// 命中带（覆盖外扩后的光环亮芯且不侵入卡片内部）—— 贴在外面是为了不挡滚动条与拖选。
//
// 只在输入框确实露在最上面时才画：手机端把左边栏收成抽屉时，抽屉连同遮罩会整块盖住输入框，
// 那圈固定定位的光晕会浮到抽屉之上、把侧边栏糊住。所以每次重画前先用 elementFromPoint 问「卡片正中
// 最上面的是谁」，落在卡片外就不画 —— 浏览器自己的命中测试，与任何内部类名 / 层号无关。
window.__ModuleLoader__.load({
  id: 'adg-super-power',
  factory: () => {
    const module = { exports: {} };
    const exports = module.exports;

    const NAME = 'adg-super-power';
    const ROUTE = '/api/adg-super-power/session';
    const CONFIG_ROUTE = '/api/adg-super-power/config';
    // 设置页保存成功后派发的同源 DOM 事件名（跨插件唯一契约：settings 浏览器半边写、本半边听）。
    const SETTINGS_SAVED = 'adg:settings:saved';
    const CONTENT_SEL = '[data-conversation-content]';
    const COMPOSER_SEL = '[data-composer-card]';
    const SESSION_SEL = '[data-conversation-session]';
    const SESSION_ATTR = 'data-conversation-session';
    // 抽屉开合只会改这两个属性（挂在 AppFrame 上）。它们本身**不参与判定**，只用来把重画提前到属性
    // 一变的那一帧 —— 否则要等 600ms 轮询，展开侧栏的瞬间光晕会在侧边栏上残留小半秒、命中带也会
    // 短暂压在上面吞点击。真被改名也不影响正确性：判定永远走 elementFromPoint，最坏退化成 600ms 轮询。
    const SIDEBAR_ATTRS = ['data-sidebar-collapsed', 'data-sidebar-drawer'];
    const RING_ATTR = 'data-adg-sp-ring';
    const BAND_ATTR = 'data-adg-sp-band';
    const HINT_ATTR = 'data-adg-sp-hint';
    const STYLE_ID = 'adg-super-power-style';
    // 命中带贴在卡片外 12px：完整覆盖外扩后的光环亮芯，又不侵入卡片内部。
    const BAND_PX = 12;
    const TICK_MS = 600;
    // 比这还窄/矮就不画（面板收起、分栏拖拽中的中间态），免得出现一条莫名其妙的细线。
    // 高度门槛压到 40px：输入框单行时实测只有 80~98px，卡在 80 会在某些主题下"看得见框却看不见光晕"。
    const MIN_WIDTH = 80;
    const MIN_HEIGHT = 40;

    // z-index 必须**高于输入框底座**（dsh 的 .composerSeat 是 z-index:9）：光晕/命中带是 append 到 body
    // 的 fixed 元素，若压在 9 之下，只有底座顶部那 36px 透明渐变里的一小段顶边露得出来（左右/下边被
    // 底座与贴在其上的「任务」面板整块盖住，命中带也被盖住、点不动）。取 30/31/32：在 9（输入框底座）
    // 与 20（AppFrame 的 .overlayLayer，全窗装饰层）之上、又在 100/1100（弹层/菜单/对话框）之下。抬高后整个
    // 矩形边框都在最上层 —— 左右两边自然也可见，即使上方被任务面板盖住，左右两边仍在、仍可点。
    // 手机端展开边栏抽屉时它是整块盖住输入框的（自带层号比这里高）；那种情况不靠压层号解决，交给
    // 下面 covered() 的「被盖住就不画」闸门兜住。
    const CSS = [
      '[data-adg-sp-ring]{position:fixed;box-sizing:border-box;border:0;background:transparent;border-radius:12px;pointer-events:none;z-index:30;transition:box-shadow .16s linear}',
      '[data-adg-sp-ring][data-on="1"]{box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 68%,transparent),0 0 12px 0 color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 32%,transparent),0 0 32px -4px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 26%,transparent)}',
      '[data-adg-sp-ring][data-on="0"]{box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary,#f9fafb) 40%,transparent),0 0 10px 0 color-mix(in srgb,var(--dsw-alias-label-primary,#f9fafb) 20%,transparent),0 0 26px -4px color-mix(in srgb,var(--dsw-alias-label-primary,#f9fafb) 14%,transparent)}',
      '[data-adg-sp-ring][data-on="1"][data-hover="1"],[data-adg-sp-ring][data-on="0"][data-hover="1"]{box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 90%,transparent),0 0 14px 0 color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 42%,transparent),0 0 36px -3px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 34%,transparent)}',
      '[data-adg-sp-band]{position:fixed;z-index:31;background:transparent}',
      '[data-adg-sp-band][data-readonly="0"]{cursor:pointer}',
      '[data-adg-sp-band][data-readonly="1"]{cursor:default}',
      '[data-adg-sp-hint]{position:fixed;z-index:32;pointer-events:none;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-primary,#c8d3dd);background:var(--dsw-specific-tip,rgba(24,26,30,.96));border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 38%,transparent);border-radius:6px;padding:4px 8px;white-space:nowrap;opacity:0;transition:opacity .12s linear}',
      '[data-adg-sp-hint][data-show="1"]{opacity:1}',
      '[data-adg-sp-hint][data-on="0"]{border-color:var(--dsw-alias-border-l2,rgba(148,163,184,.35))}',
    ].join('\n');

    // ─────────────────────────── 纯函数（无 DOM，导出给单测） ───────────────────────────

    /**
     * 四条命中带：按传入 thickness 贴在目标矩形（输入框）**外面**（缺省用 BAND_PX）；贴到视口边（外面没地方）时退回内侧。
     * 返回 [{ side, left, top, width, height }]，side 依次是 top / bottom / left / right。
     */
    function bandsOf(rect, view, thickness) {
      const t = Number(thickness) > 0 ? Number(thickness) : BAND_PX;
      const vw = Number(view && view.width) || 0;
      const vh = Number(view && view.height) || 0;
      const left = Number(rect && rect.left) || 0;
      const top = Number(rect && rect.top) || 0;
      const width = Number(rect && rect.width) || 0;
      const height = Number(rect && rect.height) || 0;
      const right = Number(rect && rect.right) || left + width;
      const bottom = Number(rect && rect.bottom) || top + height;
      const out = [];
      const push = (side, x, y, w, h) => {
        if (!(w > 0) || !(h > 0)) return;
        out.push({ side: side, left: x, top: y, width: w, height: h });
      };
      push('top', left, top - t >= 0 ? top - t : top, width, t);
      push('bottom', left, vh === 0 || bottom + t <= vh ? bottom : bottom - t, width, t);
      push('left', left - t >= 0 ? left - t : left, top, t, height);
      push('right', vw === 0 || right + t <= vw ? right : right - t, top, t, height);
      return out;
    }

    /**
     * 输入框正中被别的层整块盖住时返回 true（此时不该再画光晕）。
     * 问浏览器自己：卡片矩形正中那一点，最上层命中的元素是不是卡片或它的子孙。手机端展开
     * 左/右侧边栏抽屉时，抽屉与遮罩盖住输入框，命中会落到它们身上 → 判为被盖住。
     * 判不了一律当「没被盖住」保持原样绘制（没有 elementFromPoint / 点在视口外 / 返回空），
     * 免得因为读不到就凭空把光晕藏掉。
     */
    function covered(doc, card, box) {
      if (!card || !box) return false;
      if (!doc || typeof doc.elementFromPoint !== 'function') return false;
      const x = (Number(box.left) || 0) + (Number(box.width) || 0) / 2;
      const y = (Number(box.top) || 0) + (Number(box.height) || 0) / 2;
      if (!(x >= 0) || !(y >= 0)) return false;
      let hit = null;
      try {
        hit = doc.elementFromPoint(x, y);
      } catch (error) {
        return false;
      }
      if (hit === null || typeof hit !== 'object') return false;
      return !within(hit, card);
    }

    /** node 是不是 root 自己或 root 的子孙（沿 parentNode 链，真 DOM 与测试替身都能跑）。 */
    function within(node, root) {
      let n = node;
      for (let depth = 0; depth < 200 && n; depth++) {
        if (n === root) return true;
        n = n.parentNode;
      }
      return false;
    }

    /** 路由答复 → 界面要的 { on, inherited }；形状不对就当「不知道」（返回 null，不画）。 */
    function stateOf(payload) {
      if (!payload || typeof payload !== 'object') return null;
      if (payload.ok !== true || typeof payload.on !== 'boolean') return null;
      return { on: payload.on, inherited: payload.source === 'parent' };
    }

    /** 悬停时浮出的一句话。子代理会话跟着父会话走，所以它是只读的，明说不让点。 */
    function hintFor(state, busy) {
      if (busy) return '超能 · 切换中';
      if (!state) return '';
      if (state.inherited) return state.on ? '超能已开 · 随父会话（只读）' : '超能已关 · 随父会话（只读）';
      return state.on ? '超能已开 · 点关' : '超能已关 · 点开';
    }

    /** /config 答复 → 可匹配的 { ctrl, alt, shift, meta, code }；形状不对当「没有快捷键」（返回 null）。 */
    function shortcutState(payload) {
      if (!payload || typeof payload !== 'object' || payload.ok !== true) return null;
      const s = payload.shortcut;
      if (!s || typeof s !== 'object' || typeof s.code !== 'string' || s.code === '') return null;
      return { ctrl: s.ctrl === true, alt: s.alt === true, shift: s.shift === true, meta: s.meta === true, code: s.code };
    }

    /**
     * 键盘事件是否命中快捷键：只比 event.code 与四个修饰键（**精确相等**，多按少按都不算），
     * 与键盘布局 / 大小写无关（Shift 只改 event.key 的大小写、不改 event.code）。
     */
    function matchesChord(chord, event) {
      if (!chord || !event) return false;
      return (
        chord.ctrl === !!event.ctrlKey &&
        chord.alt === !!event.altKey &&
        chord.shift === !!event.shiftKey &&
        chord.meta === !!event.metaKey &&
        typeof event.code === 'string' &&
        event.code === chord.code
      );
    }

    // ─────────────────────────── 挂载 ───────────────────────────

    let styleDone = false;

    /**
     * 把光晕挂到 doc 上。
     * @param {{doc: Document, win: Window, fetchImpl?: Function}} options
     * @returns {{refresh: Function, dispose: Function, state: Function}}
     */
    function mount(options) {
      const doc = options.doc;
      const win = options.win;
      const fetchImpl =
        typeof options.fetchImpl === 'function'
          ? options.fetchImpl
          : win && typeof win.fetch === 'function'
            ? (url, init) => win.fetch(url, init)
            : null;

      let disposed = false;
      let observer = null;
      let ticker = 0;
      let scheduled = false;
      let el = null;
      let session = null;
      let state = null;
      let shortcut = null;
      let busy = false;
      let rect = null;
      let hover = null;
      let ring = null;
      let hint = null;
      const bands = [];

      ensureStyle();
      ensureDom();

      function ensureStyle() {
        if (styleDone) return;
        if (!doc || typeof doc.createElement !== 'function') return;
        const style = doc.createElement('style');
        style.setAttribute('id', STYLE_ID);
        style.textContent = CSS;
        const head = doc.head || doc.body;
        if (head && typeof head.appendChild === 'function') {
          head.appendChild(style);
          styleDone = true;
        }
      }

      function ensureDom() {
        const body = doc.body;
        ring = doc.createElement('div');
        ring.setAttribute(RING_ATTR, '');
        ring.setAttribute('data-on', '0');
        body.appendChild(ring);
        hint = doc.createElement('div');
        hint.setAttribute(HINT_ATTR, '');
        hint.setAttribute('data-show', '0');
        hint.setAttribute('data-on', '1');
        body.appendChild(hint);
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const band = doc.createElement('div');
          band.setAttribute(BAND_ATTR, side);
          band.setAttribute('data-on', '0');
          band.setAttribute('data-readonly', '0');
          band.addEventListener('click', onBandClick);
          band.addEventListener('mouseenter', () => {
            hover = side;
            render();
          });
          band.addEventListener('mouseleave', () => {
            if (hover === side) hover = null;
            render();
          });
          body.appendChild(band);
          bands.push({ side: side, node: band });
        }
      }

      function sessionOf(node) {
        if (!node || typeof node.getAttribute !== 'function') return null;
        const raw = node.getAttribute(SESSION_ATTR);
        return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
      }

      /** 会话 id 可能挂在 content 自己身上，也可能在祖先上（两种都认）。 */
      function sessionFor(node) {
        const own = sessionOf(node);
        if (own !== null) return own;
        if (node && typeof node.closest === 'function') {
          const host = node.closest(SESSION_SEL);
          if (host) return sessionOf(host);
        }
        return null;
      }

      function findContent() {
        if (!doc || typeof doc.querySelectorAll !== 'function') return null;
        for (const node of doc.querySelectorAll(CONTENT_SEL)) {
          if (sessionFor(node) !== null) return node;
        }
        return null;
      }

      /**
       * 光晕画在输入框那张圆角卡片上（[data-composer-card]）。先从会话内容往上找同一块对话根里的
       * 那张卡（分栏时不会串到别的会话），找不到再退到全文档第一张；都没有就返回 null（不画）。
       */
      function findComposer(content) {
        if (!doc || typeof doc.querySelector !== 'function') return null;
        let scope = content;
        for (let depth = 0; depth < 8 && scope; depth++) {
          if (typeof scope.querySelector === 'function') {
            const found = scope.querySelector(COMPOSER_SEL);
            if (found) return found;
          }
          scope = scope.parentElement || scope.parentNode;
        }
        return doc.querySelector(COMPOSER_SEL);
      }

      /** 卡片自己的圆角数值 px：0 是合法直角，原样返回 0；抛错、NaN、负数才退回 12。 */
      function radiusOf(node) {
        try {
          const computed = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(node) : null;
          const value = parseFloat(computed && computed.borderRadius);
          if (Number.isFinite(value) && value >= 0) return value;
        } catch (error) {
          // 取不到计算样式不影响画框：用兜底圆角。
        }
        return 12;
      }

      function place(node, box, radius) {
        node.style.cssText =
          'left:' + box.left + 'px;top:' + box.top + 'px;width:' + box.width + 'px;height:' + box.height + 'px' +
          (radius ? ';border-radius:' + radius : '');
      }

      function render() {
        if (disposed) return;
        const visible = state !== null && rect !== null;
        const on = state !== null && state.on === true;
        const inherited = state !== null && state.inherited === true;
        ring.setAttribute('data-on', on ? '1' : '0');
        ring.setAttribute('data-hover', hover !== null ? '1' : '0');
        for (const band of bands) {
          band.node.setAttribute('data-on', on ? '1' : '0');
          band.node.setAttribute('data-hover', hover === band.side ? '1' : '0');
          band.node.setAttribute('data-readonly', inherited ? '1' : '0');
        }
        const text = hintFor(state, busy);
        hint.setAttribute('data-on', on ? '1' : '0');
        if (visible && hover !== null && text !== '') {
          hint.textContent = text;
          hint.setAttribute('data-show', '1');
        } else {
          hint.setAttribute('data-show', '0');
        }
      }

      function layout() {
        if (disposed) return;
        const content = findContent();
        const nextSession = content === null ? null : sessionFor(content);
        if (nextSession !== session) {
          session = nextSession;
          state = null;
          busy = false;
          hover = null;
          if (session !== null) load(session);
        }
        const composer = content === null ? null : findComposer(content);
        el = composer;
        let box = null;
        let radius = 12;
        if (composer !== null && typeof composer.getBoundingClientRect === 'function') {
          const measured = composer.getBoundingClientRect();
          if (measured && (Number(measured.width) || 0) >= MIN_WIDTH && (Number(measured.height) || 0) >= MIN_HEIGHT) {
            box = measured;
            radius = radiusOf(composer);
          }
        }
        // 被抽屉/弹层整块盖住时和「没有卡片」一样处理：撤掉光晕与命中带，别浮到人家上面。
        const occluded = box !== null && covered(doc, composer, box);
        rect = box !== null && !occluded ? box : null;
        if (box === null || occluded) {
          ring.style.cssText = 'display:none';
          hint.setAttribute('data-show', '0');
          for (const band of bands) band.node.style.cssText = 'display:none';
          return;
        }
        const gap = radius === 0 ? 3 : 4;
        const ringBox = { left: box.left - gap, top: box.top - gap, width: box.width + gap * 2, height: box.height + gap * 2 };
        const ringRadius = (radius === 0 ? 0 : radius + gap) + 'px';
        place(ring, ringBox, ringRadius);
        const boxes = bandsOf(box, { width: win.innerWidth, height: win.innerHeight }, BAND_PX);
        for (const band of bands) {
          let found = null;
          for (const candidate of boxes) {
            if (candidate.side === band.side) {
              found = candidate;
              break;
            }
          }
          if (found === null) {
            band.node.style.cssText = 'display:none';
            continue;
          }
          place(band.node, found);
        }
        // 提示浮在输入框上沿之外，别盖住正在打的字；顶上没地方就压在内侧。
        const above = Number(box.top) - 34;
        hint.style.cssText = 'left:' + (Number(box.left) + 12) + 'px;top:' + (above >= 8 ? above : Number(box.top) + 8) + 'px';
      }

      function refresh() {
        if (disposed) return;
        layout();
        render();
      }

      function scheduleRefresh() {
        if (scheduled || disposed) return;
        scheduled = true;
        const run = () => {
          scheduled = false;
          refresh();
        };
        if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run);
        else win.setTimeout(run, 16);
      }

      function load(id) {
        if (fetchImpl === null) return;
        const url = ROUTE + '?id=' + encodeURIComponent(id);
        Promise.resolve(fetchImpl(url, { headers: { accept: 'application/json' } }))
          .then((response) => (response && response.ok ? response.json() : null))
          .then((payload) => {
            if (disposed || id !== session) return;
            state = stateOf(payload);
            render();
          })
          .catch(() => {
            // 拿不到就不画：宁可界面上什么都没有，也不要显示一个可能相反的颜色。
          });
      }

      function loadConfig() {
        if (fetchImpl === null) return;
        Promise.resolve(fetchImpl(CONFIG_ROUTE, { headers: { accept: 'application/json' } }))
          .then((response) => (response && response.ok ? response.json() : null))
          .then((payload) => {
            if (disposed) return;
            shortcut = shortcutState(payload);
          })
          .catch(() => {
            // 拿不到快捷键就不拦键盘：宁可没有快捷键，也不要拦错键。
          });
      }

      /** 切换**当前会话**的超能开关（光晕点击与快捷键共用这一条路径）。继承态只读、切换中不发。 */
      async function toggle() {
        if (disposed || busy || state === null || session === null || state.inherited) return;
        if (fetchImpl === null) return;
        const target = session;
        const want = !state.on;
        busy = true;
        render();
        try {
          const response = await fetchImpl(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: target, on: want }),
          });
          const payload = response && response.ok ? await response.json() : null;
          const next = stateOf(payload);
          if (!disposed && target === session && next !== null) state = next;
        } catch (error) {
          // 失败就保持原样；下一轮 tick 会重新取一次真相。
        }
        busy = false;
        if (!disposed) render();
      }

      function onBandClick(event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        toggle();
      }

      function onKeyDown(event) {
        // event.repeat：按住不放时系统会持续发 keydown，若不加这道闸，POST 在途之外的自动重复会来回翻转。
        if (disposed || (event && event.repeat === true) || !matchesChord(shortcut, event)) return;
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        toggle();
      }

      function start() {
        if (typeof win.MutationObserver === 'function' && doc.body) {
          observer = new win.MutationObserver(scheduleRefresh);
          observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: [SESSION_ATTR].concat(SIDEBAR_ATTRS) });
        }
        // 面板拖拽 / 窗口缩放 / 输入框长高都会挪矩形，单靠 MutationObserver 抓不到几何变化。
        if (typeof win.setInterval === 'function') ticker = win.setInterval(refresh, TICK_MS);
        if (typeof win.addEventListener === 'function') {
          win.addEventListener('resize', scheduleRefresh);
          // 快捷键：全局键盘监听；设置页保存后重取一次，改绑定无需刷新页面。
          win.addEventListener('keydown', onKeyDown);
          win.addEventListener(SETTINGS_SAVED, loadConfig);
        }
        loadConfig();
        refresh();
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        if (observer && typeof observer.disconnect === 'function') observer.disconnect();
        observer = null;
        if (ticker) {
          win.clearInterval(ticker);
          ticker = 0;
        }
        if (typeof win.removeEventListener === 'function') {
          win.removeEventListener('resize', scheduleRefresh);
          win.removeEventListener('keydown', onKeyDown);
          win.removeEventListener(SETTINGS_SAVED, loadConfig);
        }
        const nodes = [ring, hint].concat(bands.map((band) => band.node));
        for (const node of nodes) {
          if (node && node.parentNode) node.parentNode.removeChild(node);
        }
      }

      start();

      return {
        refresh: refresh,
        dispose: dispose,
        state: () => (state === null ? null : { on: state.on, inherited: state.inherited }),
        shortcut: () => (shortcut === null ? null : { ...shortcut }),
        dom: () => ({ ring: ring, hint: hint, bands: bands }),
      };
    }

    function apply(ctx) {
      ctx.effect(() => {
        const m = mount({ doc: document, win: window });
        return () => {
          m.dispose();
        };
      }, 'adg-super-power: session ring');
    }

    exports.apply = apply;
    exports.inject = [];
    exports.name = NAME;
    exports.ROUTE = ROUTE;
    exports.CONFIG_ROUTE = CONFIG_ROUTE;
    exports.SETTINGS_SAVED = SETTINGS_SAVED;
    exports.BAND_PX = BAND_PX;
    exports.mount = mount;
    exports.CSS = CSS;
    exports.bandsOf = bandsOf;
    exports.covered = covered;
    exports.stateOf = stateOf;
    exports.hintFor = hintFor;
    exports.matchesChord = matchesChord;
    exports.shortcutState = shortcutState;
    return module.exports;
  },
});
