/**
 * adg-scroll-memory —— 浏览器半边：记住每个会话最后的阅读位置，再打开这个会话时自动回到那里。
 *
 * 要解决的事：dsh 自己的聊天气泡滚动位置只活在内存里（apply.ts 里的 chatScrollPositions 那张
 * Map），一旦关掉 dsh 再打开，每个会话都从最底部（最新一条）开始 —— 之前读到哪全靠重找。
 * 本插件把这个位置持久化到浏览器 localStorage，会话再次激活时用同一套锚点（顶行 + 行内偏移）
 * 把视图还原回去。
 *
 * 为什么只用 DOM + localStorage，不碰 dsh 内部：
 *   - chatScroll.save / read 只注入给 ChatView 组件，第三方拿不到那份 Map。
 *   - 但 dsh 还原位置用的锚点本身是公开 DOM 契约：行上的 data-chat-anchor-key、滚动容器
 *     [data-conversation-scroll]、会话标记 [data-conversation-session]。照着这套契约读写 scrollTop，
 *     不需要 import dsh 任何模块，也不改 dsh 任何代码。
 *   - 位置是「这台浏览器上这个人读到哪」的界面偏好，天然属于浏览器本地（与 pinned-sessions 把
 *     折叠状态放 localStorage 同一口径），不做跨设备同步、不落会话目录、不新增路由。
 *
 * 时机（对着 dsh 的真实行为设计，详见 design.md 的「为什么能盖住 dsh 的自动到底」）：
 *   - 会话刚打开时 dsh 会把视图拉到最底（内存里没记忆 -> followTail）。本插件在检测到会话切换后起
 *     一个有限帧循环（最长 RESTORE_WINDOW_MS），每帧把 scrollTop 重新对回锚点，直到锚点落位且 dsh
 *     自己也不再贴尾（data-chat-following-tail 消失）为止；用户一动（滚轮 / 触摸 / 指针 / 翻页键）
 *     就立刻收手，把控制权还给用户。
 *   - 滚动时防抖保存当前锚点；贴近底部不保存（底部就等于 dsh 的默认行为，记它没有意义）。
 *
 * 不注册任何工具，也不写进 preset/agent.cordis.yml：它只是界面增强，不是能力面。
 */
window.__ModuleLoader__.load({
  id: 'adg-scroll-memory',
  factory: () => {
    const module = { exports: {} };
    const exports = module.exports;

    const NAME = 'adg-scroll-memory';
    // localStorage 键：每个会话一条 { a 锚点键, o 锚点相对视口顶的偏移, t 原始 scrollTop, u 更新时间 }。
    const STORE_KEY = 'qjf.zrwdkmpYl6hbnvxP';
    // 最多记多少个会话的位置，超了按最旧淘汰；避免 localStorage 无限增长。
    const MAX_ENTRIES = 400;
    // 距底 <= 这个像素就算「在底部」：底部不记忆（等价 dsh 默认行为）。与 dsh 的跟随阈值同量级。
    const BOTTOM_THRESHOLD = 24;
    // 滚动停止后再过这么久才落盘，避免每帧写 localStorage。
    const SAVE_DEBOUNCE_MS = 180;
    // 会话打开后最多花这么久把位置对回去（要等 dsh 约 500ms 采样、放弃贴尾）。
    const RESTORE_WINDOW_MS = 1600;
    // 连续多少帧「锚点已对正且 dsh 不再贴尾」才判定还原完成、收手。
    const SETTLE_FRAMES = 2;
    // 从头到尾还原最多花这么久（内容持续增长时逐帧顺延 RESTORE_WINDOW_MS，但硬顶在此，避免无限重试）。
    const MAX_RESTORE_MS = 8000;

    const SCROLL_SEL = '[data-conversation-scroll]';
    const SESSION_SEL = '[data-conversation-session]';
    const ANCHOR_SEL = '[data-chat-anchor-key]';
    const ANCHOR_ATTR = 'data-chat-anchor-key';
    const FOLLOW_ATTR = 'data-chat-following-tail';
    const SCROLL_KEYS = { PageUp: 1, PageDown: 1, Home: 1, End: 1, ArrowUp: 1, ArrowDown: 1, ' ': 1, Spacebar: 1 };

    // ─────────────────────────── 纯函数（无 DOM，导出给单测） ───────────────────────────

    // 是否贴着底部（离地 <= 阈值）。
    function nearBottom(metrics, threshold) {
      const t = typeof threshold === 'number' ? threshold : BOTTOM_THRESHOLD;
      const floor = Number(metrics && metrics.floor) || 0;
      const top = Number(metrics && metrics.top) || 0;
      return Math.abs(floor - top) <= t;
    }

    // 从存储里的原始字符串解析成 { 会话id: 条目 }。容错：坏 JSON / 坏字段一律丢掉，绝不抛。
    function parseStore(raw) {
      const empty = {};
      if (typeof raw !== 'string' || raw.length === 0) return empty;
      let data = null;
      try { data = JSON.parse(raw); } catch (e) { return empty; }
      const src = data && typeof data === 'object' && data.s && typeof data.s === 'object' ? data.s : null;
      if (src === null) return empty;
      const out = {};
      for (const id of Object.keys(src)) {
        if (typeof id !== 'string' || id.length === 0) continue;
        const e = src[id];
        if (!e || typeof e !== 'object') continue;
        const a = typeof e.a === 'string' && e.a.length > 0 ? e.a : null;
        const o = Number(e.o);
        const t = Number(e.t);
        if (a === null || !Number.isFinite(o) || !Number.isFinite(t)) continue;
        const u = Number.isFinite(Number(e.u)) ? Number(e.u) : 0;
        out[id] = { a: a, o: o, t: t, u: u };
      }
      return out;
    }

    // 反向序列化；空表返回空串（调用方据此删除键，不留空对象）。
    function serializeStore(map) {
      const s = {};
      let count = 0;
      for (const id of Object.keys(map || {})) {
        const e = map[id];
        if (!e || typeof e.a !== 'string') continue;
        s[id] = { a: e.a, o: Number(e.o) || 0, t: Number(e.t) || 0, u: Number(e.u) || 0 };
        count += 1;
      }
      if (count === 0) return '';
      return JSON.stringify({ v: 1, s: s });
    }

    // 写入 / 覆盖一个会话的条目；超过上限时按 u（更新时间）淘汰最旧的若干个。
    function putEntry(map, id, entry, now) {
      const next = Object.assign({}, map);
      next[id] = { a: entry.a, o: Number(entry.o) || 0, t: Number(entry.t) || 0, u: Number(now) || 0 };
      const ids = Object.keys(next);
      if (ids.length > MAX_ENTRIES) {
        ids.sort((x, y) => (next[x].u || 0) - (next[y].u || 0));
        const drop = ids.length - MAX_ENTRIES;
        for (let i = 0; i < drop; i += 1) delete next[ids[i]];
      }
      return next;
    }

    // 删掉一个会话的条目（副本，不改入参）。
    function removeEntry(map, id) {
      if (!map || !(id in map)) return Object.assign({}, map || {});
      const next = Object.assign({}, map);
      delete next[id];
      return next;
    }

    // 从「已扣掉视口顶」的行矩形里挑最上面那张可见行为的锚点。rows: [{ key, top, bottom }]，top/bottom
    // 都是相对视口顶的偏移（= rect.top - viewportTop）。返回 { a, o }（o = 该行距视口顶的偏移）或 null。
    function pickAnchor(rows, viewportTop, viewportBottom) {
      if (!Array.isArray(rows) || rows.length === 0) return null;
      let best = null;
      for (const row of rows) {
        if (!row || typeof row.key !== 'string' || row.key.length === 0) continue;
        if (row.bottom <= viewportTop + 0.5) continue;
        if (row.top >= viewportBottom) continue;
        if (best === null || row.top < best.top) best = row;
      }
      if (best === null) return null;
      return { a: best.key, o: best.top - viewportTop };
    }

    // 要让锚点落位，scrollTop 该设成多少：若找到了锚点行，按「当前 scrollTop + 行相对视口偏移 - 目标偏移」
    // 求值；没找到就退回保存时的原始 scrollTop。结果夹在 [0, floor]。
    function desiredTop(input) {
      const floor = Math.max(0, Number(input.floor) || 0);
      let target;
      if (input.rowTop !== null && input.rowTop !== undefined && Number.isFinite(Number(input.rowTop))) {
        target = (Number(input.scrollTop) || 0) + (Number(input.rowTop) || 0) - (Number(input.viewportTop) || 0) - (Number(input.anchorTop) || 0);
      } else {
        target = Number(input.savedTop) || 0;
      }
      const clamped = Math.max(0, Math.min(floor, target));
      return Math.round(clamped);
    }

    // 把状态推到可读值：位置随「行键 + 行内偏移 + 原始 top」三元组保存，虚拟列表重排也能对回同一行。
    // ─────────────────────────── 运行时（DOM） ───────────────────────────

    function nowMs(win) {
      try { if (win && win.performance && typeof win.performance.now === 'function') return win.performance.now(); } catch (e) {}
      return Date.now();
    }

    function mount(options) {
      const doc = options.doc;
      const win = options.win;
      let disposed = false;
      let activeSession = null;
      let scroller = null;
      let intentScroller = null;
      let saveTimer = 0;
      let pending = null;      // { el, sid }：等待落盘的滚动
      let restoring = null;    // { sid, pos, deadline, settled }
      let frameId = 0;
      let observer = null;
      let ticker = 0;
      let scheduled = false;

      function adapter() {
        try {
          const s = win && win.localStorage;
          return s && typeof s.getItem === 'function' ? s : null;
        } catch (e) { return null; }
      }
      function readMap() {
        const s = adapter();
        if (s === null) return {};
        let raw = null;
        try { raw = s.getItem(STORE_KEY); } catch (e) { raw = null; }
        return parseStore(raw);
      }
      function writeMap(map) {
        const s = adapter();
        if (s === null) return;
        const text = serializeStore(map);
        try {
          if (text === '') s.removeItem(STORE_KEY);
          else s.setItem(STORE_KEY, text);
        } catch (e) {}
      }

      function sessionOf(el) {
        if (!el || typeof el.closest !== 'function') return null;
        const host = el.closest(SESSION_SEL);
        if (!host) return null;
        const id = host.getAttribute('data-conversation-session');
        return id && id.length > 0 ? id : null;
      }
      function findScroller() {
        const all = doc.querySelectorAll(SCROLL_SEL);
        for (const el of all) if (sessionOf(el) !== null) return el;
        return null;
      }
      function metricsOf(el) {
        const top = Number(el.scrollTop) || 0;
        const floor = Math.max(0, (Number(el.scrollHeight) || 0) - (Number(el.clientHeight) || 0));
        return { top: top, floor: floor };
      }
      // 量出所有锚点行，坐标换成相对视口顶的偏移。
      function measuredRows(el, viewportTop) {
        const nodes = el.querySelectorAll(ANCHOR_SEL);
        const rows = [];
        for (const node of nodes) {
          if (typeof node.hasAttribute === 'function' && node.hasAttribute('hidden')) continue;
          const key = node.getAttribute(ANCHOR_ATTR);
          if (!key) continue;
          const rect = node.getBoundingClientRect();
          rows.push({ key: key, top: rect.top - viewportTop, bottom: rect.bottom - viewportTop });
        }
        return rows;
      }
      // 抓当前阅读位置：贴底返回 { bottom:true }；否则 { a, o, t }；抓不到锚点返回 null。
      function capture(el) {
        const m = metricsOf(el);
        if (nearBottom(m)) return { bottom: true };
        const rect = el.getBoundingClientRect();
        const viewportBottom = (Number(el.clientHeight) || 0);
        const rows = measuredRows(el, rect.top);
        const anchor = pickAnchor(rows, 0, viewportBottom);
        if (anchor === null) return null;
        return { a: anchor.a, o: anchor.o, t: m.top };
      }

      function flushSave() {
        saveTimer = 0;
        const p = pending;
        pending = null;
        if (restoring !== null || disposed) return;
        if (!p || !p.el || !p.el.isConnected) return;
        if (sessionOf(p.el) !== p.sid) return; // 内容已被换成别的会话，放弃这条，避免记错会话
        const pos = capture(p.el);
        if (pos === null) return;
        const map = readMap();
        if (pos.bottom) writeMap(removeEntry(map, p.sid));
        else writeMap(putEntry(map, p.sid, pos, Date.now())); // u 用墙钟：跨重启可比，putEntry 按它淘汰最旧
      }
      function scheduleSave() {
        if (restoring !== null || disposed) return;
        if (saveTimer) win.clearTimeout(saveTimer);
        saveTimer = win.setTimeout(flushSave, SAVE_DEBOUNCE_MS);
      }
      function onScroll() {
        const el = scroller;
        if (!el) return;
        const sid = sessionOf(el);
        if (sid === null) return;
        pending = { el: el, sid: sid };
        scheduleSave();
      }

      function followingTail(el) {
        return el.querySelector('[' + FOLLOW_ATTR + ']') !== null;
      }
      function stopRestore() {
        restoring = null;
        if (frameId) {
          try { if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frameId); } catch (e) {}
          frameId = 0;
        }
      }
      function kick() {
        if (restoring === null || frameId || disposed) return;
        if (typeof win.requestAnimationFrame === 'function') frameId = win.requestAnimationFrame(tick);
        else frameId = win.setTimeout(tick, 16);
      }
      function tick() {
        frameId = 0;
        if (disposed || restoring === null) return;
        const el = scroller;
        if (!el || !el.isConnected || sessionOf(el) !== restoring.sid) { stopRestore(); return; }
        // 内容还在长（图片撑高、历史行陆续进 DOM）就把窗口顺延，但不超过硬顶 MAX_RESTORE_MS；
        // 这样锚点行晚到时不会被过早的 1600ms 时限误判为放弃。
        const h = Number(el.scrollHeight) || 0;
        if (h !== restoring.lastHeight) {
          restoring.lastHeight = h;
          restoring.deadline = Math.min(restoring.hardDeadline, nowMs(win) + RESTORE_WINDOW_MS);
        }
        const rect = el.getBoundingClientRect();
        const rows = measuredRows(el, rect.top);
        let rowTop = null;
        for (const row of rows) { if (row.key === restoring.pos.a) { rowTop = row.top; break; } }
        const m = metricsOf(el);
        const target = desiredTop({
          floor: m.floor,
          scrollTop: m.top,
          rowTop: rowTop,
          viewportTop: 0,
          anchorTop: restoring.pos.o,
          savedTop: restoring.pos.t
        });
        const before = Number(el.scrollTop) || 0;
        if (Math.abs(target - before) > 1) el.scrollTop = target;
        const after = Number(el.scrollTop) || 0;
        // 只有真正找到锚点行（rowTop 非空）才允许判定落位；行还没渲染时的原始-top 回退不算数。
        const aligned = rowTop !== null && Math.abs(target - after) <= 1 && !followingTail(el);
        if (aligned) restoring.settled += 1; else restoring.settled = 0;
        if (restoring.settled >= SETTLE_FRAMES) { stopRestore(); return; }
        if (nowMs(win) > restoring.deadline) { stopRestore(); return; }
        kick();
      }
      function beginRestore(sid) {
        if (saveTimer) { win.clearTimeout(saveTimer); saveTimer = 0; }
        pending = null;
        stopRestore();
        if (sid === null) return;
        const entry = readMap()[sid];
        if (!entry) return; // 没记忆 -> 交给 dsh 默认（落到底）
        const start = nowMs(win);
        restoring = { sid: sid, pos: entry, deadline: start + RESTORE_WINDOW_MS, hardDeadline: start + MAX_RESTORE_MS, lastHeight: -1, settled: 0 };
        kick();
      }

      function onIntent(event) {
        if (event && event.type === 'keydown') {
          const key = event.key;
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('[data-composer-seat]') !== null) return;
          if (!key || !SCROLL_KEYS[key]) return;
        }
        if (restoring !== null) stopRestore();
      }
      function bindIntent(el) {
        el.addEventListener('wheel', onIntent, true);
        el.addEventListener('touchstart', onIntent, true);
        el.addEventListener('pointerdown', onIntent, true);
        el.addEventListener('keydown', onIntent, true);
        intentScroller = el;
      }
      function unbindIntent(el) {
        el.removeEventListener('wheel', onIntent, true);
        el.removeEventListener('touchstart', onIntent, true);
        el.removeEventListener('pointerdown', onIntent, true);
        el.removeEventListener('keydown', onIntent, true);
        if (intentScroller === el) intentScroller = null;
      }

      function attachScroller(el) {
        scroller = el;
        el.addEventListener('scroll', onScroll, true);
        bindIntent(el);
      }
      function detachScroller() {
        if (scroller !== null) {
          scroller.removeEventListener('scroll', onScroll, true);
          unbindIntent(scroller);
        }
        scroller = null;
      }

      function refresh() {
        if (disposed) return;
        const el = findScroller();
        if (el === null) {
          if (scroller !== null) detachScroller();
          activeSession = null;
          return;
        }
        if (el !== scroller) { detachScroller(); attachScroller(el); }
        const sid = sessionOf(el);
        if (sid !== activeSession) {
          activeSession = sid;
          beginRestore(sid);
        }
      }
      function scheduleRefresh() {
        if (scheduled || disposed) return;
        scheduled = true;
        const run = () => { scheduled = false; refresh(); };
        if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run);
        else win.setTimeout(run, 16);
      }

      function onLeave() {
        if (saveTimer) { win.clearTimeout(saveTimer); saveTimer = 0; }
        const el = scroller;
        if (!el || !el.isConnected) return;
        const sid = sessionOf(el);
        if (sid === null) return;
        const pos = capture(el);
        if (pos === null) return;
        const map = readMap();
        if (pos.bottom) writeMap(removeEntry(map, sid));
        else writeMap(putEntry(map, sid, pos, Date.now())); // u 用墙钟：跨重启可比，putEntry 按它淘汰最旧
      }
      function onVisibility() {
        if (doc.visibilityState === 'hidden' || doc.hidden === true) onLeave();
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        stopRestore();
        if (saveTimer) { win.clearTimeout(saveTimer); saveTimer = 0; }
        if (observer && typeof observer.disconnect === 'function') observer.disconnect();
        observer = null;
        if (ticker) { win.clearInterval(ticker); ticker = 0; }
        if (typeof win.removeEventListener === 'function') {
          win.removeEventListener('pagehide', onLeave);
          win.removeEventListener('beforeunload', onLeave);
          win.removeEventListener('visibilitychange', onVisibility);
        }
        detachScroller();
      }

      // 启动
      if (typeof win.MutationObserver === 'function' && doc.body) {
        observer = new win.MutationObserver(scheduleRefresh);
        observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: [SESSION_SEL.slice(1, -1)] });
      }
      if (typeof win.setInterval === 'function') ticker = win.setInterval(refresh, 600);
      if (typeof win.addEventListener === 'function') {
        win.addEventListener('pagehide', onLeave);
        win.addEventListener('beforeunload', onLeave);
        win.addEventListener('visibilitychange', onVisibility);
      }
      refresh();

      return { refresh: refresh, dispose: dispose, flush: flushSave };
    }

    function apply(ctx) {
      ctx.effect(() => {
        const m = mount({ doc: document, win: window });
        return () => { m.dispose(); };
      }, 'adg-scroll-memory: reading position');
    }

    exports.apply = apply;
    exports.inject = [];
    exports.name = NAME;
    exports.STORE_KEY = STORE_KEY;
    exports.BOTTOM_THRESHOLD = BOTTOM_THRESHOLD;
    exports.mount = mount;
    exports.nearBottom = nearBottom;
    exports.parseStore = parseStore;
    exports.serializeStore = serializeStore;
    exports.putEntry = putEntry;
    exports.removeEntry = removeEntry;
    exports.pickAnchor = pickAnchor;
    exports.desiredTop = desiredTop;
    return module.exports;
  }
});
