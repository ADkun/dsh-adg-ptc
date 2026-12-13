// adg-super-power 的浏览器半边：给「开着超能」的会话在**输入框（composer 卡片）**四周画一圈绿色
// 光晕；点光晕即关，关掉后原地换成**同形同宽的灰色光晕**（用户定稿：不做常驻控件，但关闭态也要
// 看得见 —— 一道几乎隐形的细线等于告诉用户"这里没有可以点的东西"）。
//
// 只认公开 DOM 契约：会话 id 从 [data-conversation-content] 读（id 在它自己身上或祖先的
// [data-conversation-session] 上）；画在哪由 [data-composer-card] 的矩形决定（它自带圆角，
// 光晕沿同一个圆角走）。不读别的插件的内部，不 import dsh 的任何模块。
//
// 为什么光晕是**真元素**而不是 CSS outline：outline 那一圈不接点击，点上去会穿过到下面的内容。
// 所以热闹的部分（1.5px 绿描边 + 外发光）是 pointer-events:none 的装饰层，真正接点击的是贴在
// 矩形**外面**的 6px 四条命中带 —— 贴在外面是为了不挡滚动条与拖选。
window.__ModuleLoader__.load({
  id: 'adg-super-power',
  factory: () => {
    const module = { exports: {} };
    const exports = module.exports;

    const NAME = 'adg-super-power';
    const ROUTE = '/api/adg-super-power/session';
    const CONTENT_SEL = '[data-conversation-content]';
    const COMPOSER_SEL = '[data-composer-card]';
    const SESSION_SEL = '[data-conversation-session]';
    const SESSION_ATTR = 'data-conversation-session';
    const RING_ATTR = 'data-adg-sp-ring';
    const BAND_ATTR = 'data-adg-sp-band';
    const HINT_ATTR = 'data-adg-sp-hint';
    const STYLE_ID = 'adg-super-power-style';
    const BAND_PX = 6;
    const TICK_MS = 600;
    // 比这还窄/矮就不画（面板收起、分栏拖拽中的中间态），免得出现一条莫名其妙的细线。
    // 高度门槛压到 40px：输入框单行时实测只有 80~98px，卡在 80 会在某些主题下"看得见框却看不见光晕"。
    const MIN_WIDTH = 80;
    const MIN_HEIGHT = 40;

    const CSS = [
      '[data-adg-sp-ring]{position:fixed;box-sizing:border-box;border-radius:12px;pointer-events:none;z-index:6;transition:border-color .16s linear,box-shadow .16s linear}',
      '[data-adg-sp-ring][data-on="1"]{border:1.5px solid #22c55e;box-shadow:0 0 18px rgba(34,197,94,.45)}',
      '[data-adg-sp-ring][data-on="0"]{border:1.5px solid rgba(148,163,184,.95);box-shadow:0 0 18px rgba(148,163,184,.42)}',
      '[data-adg-sp-ring][data-on="0"][data-hover="1"]{border-color:#22c55e;box-shadow:0 0 18px rgba(34,197,94,.40)}',
      '[data-adg-sp-band]{position:fixed;z-index:7;background:transparent}',
      '[data-adg-sp-band][data-readonly="0"]{cursor:pointer}',
      '[data-adg-sp-band][data-readonly="1"]{cursor:default}',
      '[data-adg-sp-band][data-on="0"][data-hover="1"]{background:rgba(34,197,94,.16)}',
      '[data-adg-sp-hint]{position:fixed;z-index:8;pointer-events:none;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#b6e3c6;background:rgba(9,12,10,.92);border:1px solid rgba(34,197,94,.38);border-radius:6px;padding:4px 8px;white-space:nowrap;opacity:0;transition:opacity .12s linear}',
      '[data-adg-sp-hint][data-show="1"]{opacity:1}',
      '[data-adg-sp-hint][data-on="0"]{border-color:rgba(148,163,184,.35);color:#c8d3dd}',
    ].join('\n');

    // ─────────────────────────── 纯函数（无 DOM，导出给单测） ───────────────────────────

    /**
     * 四条命中带：贴在目标矩形（输入框）**外面** 6px；贴到视口边（外面没地方）时退回内侧。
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

      /** 卡片自己的圆角（28px 之类）照搬到光晕上；拿不到就退回 CSS 里的 12px。 */
      function radiusOf(node) {
        try {
          const computed = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(node) : null;
          const radius = computed && computed.borderRadius;
          if (typeof radius === 'string' && radius !== '' && radius !== '0px') return radius;
        } catch (error) {
          // 取不到计算样式不影响画框：用兜底圆角。
        }
        return '12px';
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
        let radius = '12px';
        if (composer !== null && typeof composer.getBoundingClientRect === 'function') {
          const measured = composer.getBoundingClientRect();
          if (measured && (Number(measured.width) || 0) >= MIN_WIDTH && (Number(measured.height) || 0) >= MIN_HEIGHT) {
            box = measured;
            radius = radiusOf(composer);
          }
        }
        rect = box;
        if (box === null) {
          ring.style.cssText = 'display:none';
          hint.setAttribute('data-show', '0');
          for (const band of bands) band.node.style.cssText = 'display:none';
          return;
        }
        place(ring, box, radius);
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
        const above = Number(box.top) - 26;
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

      async function onBandClick(event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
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

      function start() {
        if (typeof win.MutationObserver === 'function' && doc.body) {
          observer = new win.MutationObserver(scheduleRefresh);
          observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: [SESSION_ATTR] });
        }
        // 面板拖拽 / 窗口缩放 / 输入框长高都会挪矩形，单靠 MutationObserver 抓不到几何变化。
        if (typeof win.setInterval === 'function') ticker = win.setInterval(refresh, TICK_MS);
        if (typeof win.addEventListener === 'function') win.addEventListener('resize', scheduleRefresh);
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
        if (typeof win.removeEventListener === 'function') win.removeEventListener('resize', scheduleRefresh);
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
    exports.BAND_PX = BAND_PX;
    exports.mount = mount;
    exports.CSS = CSS;
    exports.bandsOf = bandsOf;
    exports.stateOf = stateOf;
    exports.hintFor = hintFor;
    return module.exports;
  },
});
