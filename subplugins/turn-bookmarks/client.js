/**
 * adg-turn-bookmarks — 浏览器半边。
 *
 * 做三件事，都不改动 dsh 自己的 UI 结构：
 *   1. 在每轮回答末尾的尾部槽（conversation.chat.turnTail）放一颗 ☆：点一下收藏，
 *      再点一下取消。收藏状态来自本会话的 sidecar（宿主半边那条路由）。
 *      目录栏的刻度条上**右键**也是同一个开关（左键仍是 dsh 原生跳转）。
 *   2. 一个 DOM"上色器"：把被收藏的轮次在右侧目录栏（TurnNavigator）的轨道条上染成粉色，
 *      并在正文里那一轮的提问行左侧加一道粉色标记。轨道条本身就是按钮，点击即原生跳转
 *      （已加载的直接滚过去，未加载的由 dsh 自己翻页）—— 本插件不另造跳转。
 *   3. 官方设置（左下「更多 / 账号菜单」→「设置」）里一个独立的「书签管理」页：跨会话列出书签，
 *      按「活跃 / 已归档」分页，再按工作区分组（组名可折叠/展开、工具栏一键折叠全部），卡上只显示会话标题，
 *      可跳转、可统一编辑删除、并可一键维护清理已删会话。
 *
 * 为什么上色要靠 DOM 属性而不是改 dsh 的组件：TurnNavigator 由 ChatView 直接渲染、不经过任何
 * slot，第三方无法往里插元素。所以只在它已有的 <button data-index> 上加一个 data-adg-tb 属性，
 * 用 CSS 覆盖伪元素的颜色 —— 类名哈希每版都会变，属性名不会。
 *
 * 颜色一律走主题变量，只有"重点粉"是常量（用户点名要粉色）。
 */
window.__ModuleLoader__.load({
  id: 'adg-turn-bookmarks',
  factory: require => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const { createElement: h, useEffect, useMemo, useState } = React;

    const NS = 'adg.turnBookmarks';
    const ROUTE = '/api/adg-turn-bookmarks';
    // sessions / workspaces / uiWorkspace：书签管理页靠它们取会话标题、按工作区分组、并点开某个会话。
    const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace'];
    /** 重点色：用户点名要的粉色。 */
    const PINK = '#ff5c9d';
    /** 书签管理页在官方设置里的 section id（图标注册要与它同 id）。 */
    const SECTION_ID = 'turn-bookmarks';

    /** 文案：星标两键 + 书签管理页（section 入口、标题、状态、动作、跳转、编辑态）。 */
    const DICT = {
      zh: {
        add: '收藏这一轮（右侧目录栏会标成粉色）',
        remove: '取消收藏这一轮',
        nav: '书签管理',
        title: '书签管理',
        sub: '跨会话查看并清理你收藏过的轮次。书签按工作区分组，点组名折叠/展开；点会话标题可直接跳过去；点「编辑」后可统一取消；书签随会话目录保存，删会话即一起消失。',
        loading: '正在加载…',
        emptyActive: '还没有活跃书签。在任意一轮末尾点一下星标即可收藏。',
        emptyArchived: '没有已归档会话的书签。',
        error: '读取失败，请重试。',
        refresh: '刷新',
        retry: '重试',
        clear: '清空该会话',
        confirmClear: '确认清空',
        edit: '编辑',
        done: '完成',
        open: '打开会话',
        cantOpen: '该会话当前不在列表里，暂时无法打开',
        turn: '第 %d 轮',
        count: '%d 个书签',
        tabActive: '活跃',
        tabArchived: '已归档',
        workspace: '工作区',
        collapseAll: '折叠全部分组',
        expandAll: '展开全部分组',
        sessions: '%d 个会话',
        ungrouped: '未分组工作区',
        archivedBadge: '已归档',
        maintain: '维护',
        maintaining: '维护中…',
        deletedNotice: '检测到 %d 条书签属于已删除的会话。',
        maintainHint: '点「维护」清理这些书签。',
        cleanNone: '没有需要清理的书签。',
      },
      en: {
        add: 'Bookmark this turn (the rail mark turns pink)',
        remove: 'Remove this bookmark',
        nav: 'Bookmarks',
        title: 'Bookmarks',
        sub: 'Review and clean up your bookmarked turns across sessions. Bookmarks are grouped by workspace — click a group name to fold or unfold it; click a title to open it; use Edit to remove. Bookmarks live with their session folder and vanish with it.',
        loading: 'Loading…',
        emptyActive: 'No active bookmarks yet. Click the star at the end of any turn to bookmark it.',
        emptyArchived: 'No bookmarks from archived sessions.',
        error: 'Failed to load. Try again.',
        refresh: 'Refresh',
        retry: 'Retry',
        clear: 'Clear session',
        confirmClear: 'Confirm clear',
        edit: 'Edit',
        done: 'Done',
        open: 'Open session',
        cantOpen: 'This session isn’t in the list right now, so it can’t be opened.',
        turn: 'Turn %d',
        count: '%d bookmarks',
        tabActive: 'Active',
        tabArchived: 'Archived',
        workspace: 'Workspace',
        collapseAll: 'Collapse all',
        expandAll: 'Expand all',
        sessions: '%d sessions',
        ungrouped: 'Unassigned workspace',
        archivedBadge: 'Archived',
        maintain: 'Clean up',
        maintaining: 'Cleaning…',
        deletedNotice: '%d bookmarks belong to deleted sessions.',
        maintainHint: 'Click “Clean up” to remove them.',
        cleanNone: 'Nothing to clean up.',
      },
    };

    const STYLE = [
      '[data-turn-tail]{position:relative!important;flex-direction:column!important;align-items:stretch!important;gap:16px!important}',
      '[data-turn-tail][data-actions-reveal] .atb_star{position:absolute!important;inset-inline-start:0!important;bottom:0!important}',
      '[data-turn-tail][data-actions-reveal]:has(.atb_star)>*:last-child{margin-inline-start:calc(36px + var(--dsh-content-font-delta,0px))!important}',
      '.atb_star{display:inline-flex;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta,0px));height:calc(28px + var(--dsh-content-font-delta,0px));padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:calc(16px + var(--dsh-content-font-delta,0px));line-height:1;cursor:pointer;transition:color 120ms ease,background-color 120ms ease}',
      '.atb_star:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.atb_star[data-on="1"]{color:' + PINK + '}',
      '.atb_star:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      'button[data-index][data-adg-tb="1"]:before{background:' + PINK + ' !important;opacity:1 !important;transform:translateY(-50%) scaleX(1) !important}',
      '[data-chat-turn][data-chat-flow-kind="user"][data-adg-tb="1"]{box-shadow:inset 3px 0 0 0 ' + PINK + '}',
      '@media (prefers-reduced-motion: reduce){.atb_star{transition:none}}',
      '.atb_mgr{display:flex;flex-direction:column;gap:16px;padding:4px 2px;color:var(--dsw-alias-label-primary)}',
      '.atb_mgr_head{display:flex;flex-direction:column;gap:4px}',
      '.atb_mgr_title{font-size:16px;font-weight:600;line-height:1.4}',
      '.atb_mgr_sub{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}',
      '.atb_mgr_bar{display:flex;align-items:center;gap:8px}',
      '.atb_mgr_btn{appearance:none;border:1px solid var(--dsw-alias-line-divider,rgba(128,128,128,.3));background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;padding:6px 10px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer}',
      '.atb_mgr_btn:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.atb_mgr_btn:disabled{opacity:.5;cursor:default}',
      '.atb_mgr_state{font-size:13px;line-height:1.6;color:var(--dsw-alias-label-tertiary);padding:22px 0;text-align:center}',
      '.atb_mgr_card{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--dsw-alias-line-divider,rgba(128,128,128,.22));border-radius:var(--dsw-radius-md,10px)}',
      '.atb_mgr_cardhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.atb_mgr_jump{flex:0 1 auto;min-width:0;appearance:none;border:0;background:transparent;padding:0;margin:0;font:inherit;font-size:13px;font-weight:600;line-height:1.3;color:inherit;text-align:start;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.atb_mgr_jump:hover{text-decoration:underline}',
      '.atb_mgr_jump:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:4px}',
      '.atb_mgr_jumpicon{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-left:4px}',
      '.atb_mgr_static{flex:0 1 auto;min-width:0;font-size:13px;font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.atb_mgr_spacer{margin-left:auto}',
      '.atb_mgr_tabs{display:flex;gap:6px}',
      '.atb_mgr_tab{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;padding:6px 12px;border-radius:999px;cursor:pointer}',
      '.atb_mgr_tab:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.atb_mgr_tab[data-active="1"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-line-divider,rgba(128,128,128,.3))}',
      '.atb_mgr_notice{display:flex;align-items:center;gap:10px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:rgba(255,92,157,.08);border:1px solid rgba(255,92,157,.3);border-radius:var(--dsw-radius-md,10px);padding:10px 12px}',
      '.atb_mgr_notice_txt{flex:1 1 auto;min-width:0}',
      '.atb_mgr_badge{flex:none;font-size:10.5px;line-height:1;padding:3px 7px;border-radius:999px;color:' + PINK + ';border:1px solid #ff5c9d55}',
      '.atb_mgr_groups{display:flex;flex-direction:column;gap:12px}',
      '.atb_mgr_group{display:flex;flex-direction:column;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-line-divider,rgba(128,128,128,.22));border-radius:var(--dsw-radius-md,10px)}',
      '.atb_mgr_grouphead{display:flex;align-items:center;gap:8px;appearance:none;border:0;background:transparent;padding:0;margin:0;font:inherit;font-size:13px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary);text-align:start;cursor:pointer;min-width:0}',
      '.atb_mgr_grouphead:hover .atb_mgr_groupname{text-decoration:underline}',
      '.atb_mgr_grouphead:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:4px}',
      '.atb_mgr_groupchev{flex:none;width:12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1}',
      '.atb_mgr_groupname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.atb_mgr_groupmeta{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11.5px;font-weight:400}',
      '.atb_mgr_groupbody{display:flex;flex-direction:column;gap:10px;padding-left:10px}',
      '.atb_mgr_groupbody[hidden]{display:none}',
      '.atb_mgr_meta{font-size:11px;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono,ui-monospace,monospace)}',
      '.atb_mgr_chips{display:flex;flex-wrap:wrap;gap:6px}',
      '.atb_mgr_chip{display:inline-flex;align-items:center;gap:4px;font:inherit;font-size:12px;line-height:1;padding:5px 8px;border-radius:999px;border:1px solid #ff5c9d55;color:' + PINK + ';background:transparent;cursor:pointer}',
      '.atb_mgr_chip:hover{background:#ff5c9d1f}',
      '.atb_mgr_chip_x{opacity:.7;font-size:13px;line-height:1}',
      '.atb_mgr_chipstatic{display:inline-flex;align-items:center;font-size:12px;line-height:1;padding:5px 8px;border-radius:999px;border:1px solid #ff5c9d55;color:' + PINK + ';background:transparent}',
      '.atb_mgr_foot{display:flex;align-items:center;gap:8px}',
      '.atb_mgr_count{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.atb_mgr_clear{margin-left:auto}',
      '.atb_mgr_clear[data-armed="1"]{color:#e5484d;border-color:#e5484d}',
    ].join('');

    /** 插入样式表并返回卸载函数；tag 的 data-plugin 同时充当重复求值的守卫（热重载时不叠第二份）。 */
    function addStyles() {
      if (typeof document === 'undefined') return () => {};
      if (document.querySelector('style[data-plugin="adg-turn-bookmarks"]') !== null) return () => {};
      const tag = document.createElement('style');
      tag.dataset.plugin = 'adg-turn-bookmarks';
      tag.textContent = STYLE;
      document.head.appendChild(tag);
      return () => {
        tag.remove();
      };
    }

    /** sessionId -> { turns:Set<number>, loaded, loading, subs:Set<Function> } */
    const sessions = new Map();
    /** 书签管理页聚合缓存（stale-while-revalidate）：进页面先秒开上次结果，再后台刷新到最新。 */
    let aggregateCache = null; // { sessions }
    /** 分组折叠偏好（模块级，不进 settings schema）：关掉设置弹窗再开仍保留；只在本机内存，不写后端。 */
    let collapsedGroups = new Set();

    function slotOf(sessionId) {
      let slot = sessions.get(sessionId);
      if (slot === undefined) {
        slot = { turns: new Set(), loaded: false, loading: null, subs: new Set() };
        sessions.set(sessionId, slot);
      }
      return slot;
    }

    function notify(sessionId) {
      const slot = sessions.get(sessionId);
      if (slot === undefined) return;
      for (const listener of Array.from(slot.subs)) {
        try {
          listener();
        } catch {
          // 单个订阅者出错不连累别的
        }
      }
    }

    /**
     * 客户端只做一次轻量清洗用于渲染；真正的校验在宿主 lib/bookmarks.mjs（回包还会覆盖一遍）。
     */
    function cleanTurns(raw) {
      const out = [];
      if (!Array.isArray(raw)) return out;
      for (const value of raw) {
        if (typeof value !== 'number') continue;
        if (!Number.isInteger(value) || value < 0) continue;
        if (!out.includes(value)) out.push(value);
      }
      return out;
    }

    function routeFor(sessionId) {
      return ROUTE + '/' + encodeURIComponent(sessionId);
    }

    function ensureLoaded(sessionId) {
      const slot = slotOf(sessionId);
      if (slot.loaded) return Promise.resolve();
      if (slot.loading !== null) return slot.loading;
      slot.loading = fetch(routeFor(sessionId), { headers: { accept: 'application/json' } })
        .then(response => response.json())
        .then(payload => {
          slot.turns = new Set(cleanTurns(payload === null || payload === undefined ? [] : payload.turns));
          slot.loaded = true;
        })
        .catch(error => {
          console.warn('[adg-turn-bookmarks] 读取书签失败：', error);
        })
        .finally(() => {
          slot.loading = null;
          notify(sessionId);
          schedulePaint();
        });
      return slot.loading;
    }

    function toggle(sessionId, turn) {
      const slot = slotOf(sessionId);
      const before = new Set(slot.turns);
      if (slot.turns.has(turn)) slot.turns.delete(turn);
      else slot.turns.add(turn);
      notify(sessionId);
      schedulePaint();
      const payload = Array.from(slot.turns).sort((left, right) => left - right);
      fetch(routeFor(sessionId), {
        method: 'PUT',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ turns: payload }),
      })
        .then(response =>
          response.json().then(body => {
            if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
            return body;
          }),
        )
        .then(body => {
          slot.turns = new Set(cleanTurns(body === null || body === undefined ? [] : body.turns));
          slot.loaded = true;
          notify(sessionId);
          schedulePaint();
        })
        .catch(error => {
          slot.turns = before;
          notify(sessionId);
          schedulePaint();
          console.warn('[adg-turn-bookmarks] 保存书签失败：', error);
        });
    }

    /** 上色器的共享状态：当前会话 + 轨道下标到轮次的映射。 */
    const view = { sessionId: null, railTurns: [] };
    const frame = { pending: false, last: 0 };

    /**
     * 流式输出时 body 每帧都在变，按 rAF 合并之外再加一个最小间隔（80ms），
     * 免得长会话里每帧都全文档扫一遍按钮和提问行。
     */
    const MIN_PAINT_INTERVAL_MS = 80;
    function schedulePaint() {
      if (frame.pending) return;
      frame.pending = true;
      const elapsed = Date.now() - frame.last;
      const wait = elapsed >= MIN_PAINT_INTERVAL_MS ? 0 : MIN_PAINT_INTERVAL_MS - elapsed;
      const run = () => {
        frame.pending = false;
        frame.last = Date.now();
        paint();
      };
      if (wait === 0 && typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
      else setTimeout(run, wait === 0 ? 16 : wait);
    }

    /**
     * 轨道条下标 -> 轮次。dsh 的目录栏 items = 已加载轮次 ∪ turnOutline，按 turn 升序；
     * turnOutline 覆盖整条日志的每一轮，所以只取它就足够对齐下标。
     */
    function computeRailTurns(outline) {
      const turns = new Set();
      if (Array.isArray(outline)) {
        for (const entry of outline) {
          const value = entry === null || entry === undefined ? undefined : entry.turn;
          if (typeof value === 'number' && Number.isInteger(value) && value >= 0) turns.add(value);
        }
      }
      return Array.from(turns).sort((left, right) => left - right);
    }

    /** 兜底：从 aria-label（「跳转到第 3 轮」/「Jump to turn 3」）里取第一个数字。 */
    function turnFromLabel(element) {
      const label = element.getAttribute('aria-label');
      if (typeof label !== 'string') return null;
      const found = label.match(/[0-9]+/);
      if (found === null) return null;
      const value = Number(found[0]);
      return Number.isInteger(value) && value >= 0 ? value : null;
    }

    function applyAttr(element, on) {
      if (on) {
        if (element.getAttribute('data-adg-tb') !== '1') element.setAttribute('data-adg-tb', '1');
      } else if (element.hasAttribute('data-adg-tb')) {
        element.removeAttribute('data-adg-tb');
      }
    }

    /** 一个刻度按钮对应的轮次号：优先 aria-label，回退 turnOutline 下标（见 R5）。 */
    function turnForButton(button) {
      const index = Number(button.getAttribute('data-index'));
      const mapped = Number.isInteger(index) && index >= 0 && index < view.railTurns.length ? view.railTurns[index] : null;
      const fromLabel = turnFromLabel(button);
      return fromLabel === null ? mapped : fromLabel;
    }

    function paint() {
      if (typeof document === 'undefined') return;
      const slot = view.sessionId === null ? undefined : sessions.get(view.sessionId);
      const marked = slot === undefined ? new Set() : slot.turns;
      // 目录栏刻度就是唯一的 button[data-index]（全应用 grep 只有它），再用 aria-label 里的
      // "turn/轮" 认一遍，避免将来别处出现同属性按钮被误染。轮次号**优先从 aria-label 读**：
      // 它不依赖"下标与 outline 对齐"，流式新轮次让 outline 短暂落后时也不会染错一格。
      for (const button of document.querySelectorAll('button[data-index]')) {
        const label = button.getAttribute('aria-label');
        if (typeof label !== 'string' || !/turn|轮/i.test(label)) continue;
        const turn = turnForButton(button);
        applyAttr(button, turn !== null && marked.has(turn));
      }
      const rows = document.querySelectorAll('[data-chat-turn][data-chat-flow-kind="user"]');
      for (const row of rows) {
        const turn = Number(row.getAttribute('data-chat-turn'));
        applyAttr(row, Number.isInteger(turn) && marked.has(turn));
      }
    }

    /** 启动上色器并返回卸载函数（观察器、监听器、帧回调全部回收）。 */
    function startPainter() {
      if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {};
      const observer = new MutationObserver(() => {
        schedulePaint();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const repaint = () => {
        schedulePaint();
      };
      document.addEventListener('scroll', repaint, true);
      window.addEventListener('resize', repaint);
      /**
       * 右键刻度 = 收藏/取消（左键仍走 dsh 原生跳转，本插件绝不拦 click）。
       * 捕获阶段接住，先 preventDefault 免得弹浏览器菜单；认不出刻度就原样放行。
       */
      const onContextMenu = event => {
        const target = event.target;
        if (target === null || typeof target.closest !== 'function') return;
        const button = target.closest('button[data-index]');
        if (button === null) return;
        const label = button.getAttribute('aria-label');
        if (typeof label !== 'string' || !/turn|轮/i.test(label)) return;
        if (view.sessionId === null || view.sessionId === undefined) return;
        const turn = turnForButton(button);
        if (turn === null) return;
        event.preventDefault();
        event.stopPropagation();
        toggle(view.sessionId, turn);
      };
      document.addEventListener('contextmenu', onContextMenu, true);
      schedulePaint();
      return () => {
        observer.disconnect();
        document.removeEventListener('scroll', repaint, true);
        document.removeEventListener('contextmenu', onContextMenu, true);
        window.removeEventListener('resize', repaint);
        // 卸载时把自己打上的标记全部收回，别在宿主 DOM 上留孤儿属性。
        for (const element of document.querySelectorAll('[data-adg-tb]')) {
          element.removeAttribute('data-adg-tb');
        }
      };
    }

    /** 每轮回答末尾的一颗星。 */
    function TurnBookmarkStar(props) {
      const { turn, sessionId, t } = props;
      const hasTurn = turn !== null && turn !== undefined && typeof turn.turn === 'number';
      const turnNo = hasTurn ? turn.turn : null;
      const isOpen = turn !== null && turn !== undefined && turn.status === 'open';
      const [, bump] = useState(0);

      // 会话作用域槽会补齐 useProjection；万一没给，退化成"只上正文色、不染轨道"。
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : () => undefined;

      useEffect(() => {
        if (sessionId === null || sessionId === undefined) return undefined;
        const slot = slotOf(sessionId);
        const listener = () => bump(value => value + 1);
        slot.subs.add(listener);
        return () => {
          slot.subs.delete(listener);
        };
      }, [sessionId]);

      useEffect(() => {
        if (sessionId === null || sessionId === undefined) return;
        view.sessionId = sessionId;
        ensureLoaded(sessionId);
        schedulePaint();
      }, [sessionId]);

      const outline = useProjection('turnOutline');
      useEffect(() => {
        view.railTurns = computeRailTurns(outline);
        schedulePaint();
      }, [outline]);

      if (turnNo === null || isOpen) return null;
      const marked = sessionId !== null && sessionId !== undefined && slotOf(sessionId).turns.has(turnNo);
      const label = t(marked ? 'remove' : 'add');
      return h(
        'button',
        {
          type: 'button',
          className: 'atb_star',
          'data-on': marked ? '1' : '0',
          'aria-pressed': marked,
          'aria-label': label,
          title: label,
          onClick: () => {
            if (sessionId === null || sessionId === undefined) return;
            toggle(sessionId, turnNo);
          },
        },
        h('span', { 'aria-hidden': 'true' }, marked ? '★' : '☆'),
      );
    }

    // ---- 书签管理页（官方设置 settings.section 的内容列）--------------------------------

    /** 把聚合路由回包收成可渲染的会话记录；空书签与坏记录直接丢。status 决定分页。 */
    function cleanSessions(raw) {
      const out = [];
      if (!Array.isArray(raw)) return out;
      for (const record of raw) {
        if (record === null || record === undefined) continue;
        if (typeof record.sessionId !== 'string' || record.sessionId === '') continue;
        const turns = cleanTurns(record.turns);
        if (turns.length === 0) continue;
        const status =
          record.status === 'archived' ? 'archived' : record.status === 'deleted' ? 'deleted' : 'active';
        out.push({
          sessionId: record.sessionId,
          project: typeof record.project === 'string' ? record.project : '',
          updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : undefined,
          turns,
          status,
        });
      }
      return out;
    }

    /** 一个 id 的等价写法：原样 / 去掉 session- / 补上 session-（跨服务对齐 id 用）。 */
    function idCandidates(id) {
      const out = [];
      if (typeof id !== 'string' || id === '') return out;
      const bare = id.startsWith('session-') ? id.slice('session-'.length) : id;
      for (const value of [id, bare, 'session-' + bare]) {
        if (!out.includes(value)) out.push(value);
      }
      return out;
    }

    /** 路径比较用：反斜杠归一为斜杠、去尾斜杠、小写。 */
    function normalizePath(value) {
      let text = String(value).replace(/\\/g, '/');
      if (text.length > 1 && text.endsWith('/')) text = text.replace(/\/+$/, '');
      return text.toLowerCase();
    }

    /** 从记录里现算三种状态的数量（卡片增删后即时更新徽标）。 */
    function deriveCounts(records) {
      const counts = { active: 0, archived: 0, deleted: 0 };
      for (const record of records) {
        if (record.status === 'archived') counts.archived += 1;
        else if (record.status === 'deleted') counts.deleted += 1;
        else counts.active += 1;
      }
      return counts;
    }

    /**
     * 按工作区分组：用稳定 key 聚合，label 只作显示——同名工作区不串组、同一工作区不被拆组。
     * 组顺序按记录首次出现（宿主已按 updatedAt 降序）。
     */
    function groupByWorkspace(records, infoOf) {
      const groups = new Map();
      for (const record of records) {
        const info = infoOf(record);
        let group = groups.get(info.key);
        if (group === undefined) {
          group = { key: info.key, label: info.label, records: [] };
          groups.set(info.key, group);
        }
        group.records.push(record);
      }
      return Array.from(groups.values());
    }

    /** cwd 的最后一段（同时认 / 与 \ 分隔），用字符码判分隔符以免引入转义噪音。 */
    function baseName(value) {
      let start = 0;
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code === 47 || code === 92) start = index + 1;
      }
      return value.slice(start);
    }

    function shortId(sessionId) {
      const bare = sessionId.startsWith('session-') ? sessionId.slice('session-'.length) : sessionId;
      return bare.slice(0, 8);
    }

    function formatTime(ms) {
      try {
        return new Date(ms).toLocaleString();
      } catch {
        return '';
      }
    }

    function turnText(t, turnNo) {
      return t('turn').replace('%d', String(turnNo));
    }

    function countText(t, count) {
      return t('count').replace('%d', String(count));
    }

    /** 某个会话在客户端会话目录里的摘要：按 id 的等价写法逐个查（取不到就是 undefined）。 */
    function findSummary(byId, sessionId) {
      if (!byId) return undefined;
      for (const candidate of idCandidates(sessionId)) {
        const summary = byId[candidate];
        if (summary !== undefined) return summary;
      }
      return undefined;
    }

    /** 工作区显示名：title 优先，退回归一化路径末段，再退回短 id。 */
    function workspaceLabel(workspace) {
      if (workspace && typeof workspace.title === 'string' && workspace.title.trim() !== '') return workspace.title.trim();
      if (workspace && typeof workspace.path === 'string' && workspace.path !== '') {
        const last = baseName(workspace.path);
        if (last !== '') return last;
      }
      return shortId(String(workspace && workspace.workspaceId ? workspace.workspaceId : ''));
    }

    /** 分组键：工作区 id 优先、其次归一化路径；都没有就返回空串（调用方统一归「未分组工作区」）。 */
    function workspaceKey(workspace) {
      if (workspace && typeof workspace.workspaceId === 'string' && workspace.workspaceId !== '') return 'id:' + workspace.workspaceId;
      if (workspace && typeof workspace.path === 'string' && workspace.path !== '') return 'path:' + normalizePath(workspace.path);
      return '';
    }

    /**
     * 书签管理页：读聚合路由，按会话分「活跃 / 已归档」两页列出书签，页内再按工作区分组。
     * 工作区只作分组头（可折叠/展开，工具栏一键折叠全部），卡上只留会话标题（displayTitle）；
     * 点标题跳到该会话并关掉设置；工具栏一个「编辑」按钮统一切换全页可删态（防误触）；「维护」清掉已删会话的书签。
     * 加载优化：模块级 aggregateCache 先秒开上次结果、再后台刷新；会话/工作区映射与分组用 useMemo 缓存。
     */
    function BookmarkManagerPage(props) {
      const t = props.t;
      const sessionsStore = props.sessions;
      const workspacesStore = props.workspaces;

      const [reloadKey, setReloadKey] = useState(0);
      const [state, setState] = useState(() => ({
        status: aggregateCache === null ? 'loading' : 'ready',
        sessions: aggregateCache === null ? [] : aggregateCache.sessions,
        error: null,
      }));
      const [tab, setTab] = useState('active');
      const [editing, setEditing] = useState(false);
      const [collapsed, setStateCollapsed] = useState(() => new Set(collapsedGroups));
      const [armed, setArmed] = useState(null);
      const [maintaining, setMaintaining] = useState(false);
      const [listState, setListState] = useState(() =>
        sessionsStore && sessionsStore.list && typeof sessionsStore.list.getSnapshot === 'function'
          ? sessionsStore.list.getSnapshot()
          : null,
      );
      const [wsState, setWsState] = useState(() =>
        workspacesStore && workspacesStore.list && typeof workspacesStore.list.getSnapshot === 'function'
          ? workspacesStore.list.getSnapshot()
          : null,
      );

      // 折叠偏好只在本地内存里回写：关掉设置重开仍保留，但从不写后端、不进 settings schema。
      useEffect(() => {
        collapsedGroups = collapsed;
      }, [collapsed]);

      // 会话目录（标题）订阅。
      useEffect(() => {
        if (!sessionsStore || !sessionsStore.list || typeof sessionsStore.list.subscribe !== 'function') return undefined;
        const read = () => {
          try {
            setListState(sessionsStore.list.getSnapshot());
          } catch {
            // 拿不到快照就沿用上一次，别让整页崩掉
          }
        };
        read();
        return sessionsStore.list.subscribe(read);
      }, [sessionsStore]);

      // 工作区目录（书签按工作区分组）订阅。
      useEffect(() => {
        if (!workspacesStore || !workspacesStore.list || typeof workspacesStore.list.subscribe !== 'function') return undefined;
        const read = () => {
          try {
            setWsState(workspacesStore.list.getSnapshot());
          } catch {
            // 同上
          }
        };
        read();
        return workspacesStore.list.subscribe(read);
      }, [workspacesStore]);

      // 拉聚合：有缓存先渲染缓存（秒开），后台刷新到最新；无缓存才显示加载骨架。
      useEffect(() => {
        let cancelled = false;
        if (aggregateCache === null) setState(previous => ({ ...previous, status: 'loading', error: null }));
        fetch(ROUTE, { headers: { accept: 'application/json' } })
          .then(response => response.json())
          .then(payload => {
            if (cancelled) return;
            const raw = payload === null || payload === undefined ? [] : payload.sessions;
            const records = cleanSessions(raw);
            aggregateCache = { sessions: records };
            setState({ status: 'ready', sessions: records, error: null });
          })
          .catch(error => {
            if (cancelled) return;
            console.warn('[adg-turn-bookmarks] 读取书签总览失败：', error);
            if (aggregateCache === null) setState({ status: 'error', sessions: [], error: String(error) });
          });
        return () => {
          cancelled = true;
        };
      }, [reloadKey]);

      // 会话 id 的等价写法 -> 摘要 / 工作区，建一次映射供每张卡 O(1) 查。
      const byId = listState && listState.byId ? listState.byId : null;
      const workspaceIndex = useMemo(() => {
        const bySession = new Map();
        const byPath = new Map();
        const items = wsState && Array.isArray(wsState.items) ? wsState.items : [];
        for (const workspace of items) {
          const label = workspaceLabel(workspace);
          const key = workspaceKey(workspace) || 'path:' + normalizePath(workspace.path || label);
          const value = { key, label };
          if (workspace.path) byPath.set(normalizePath(workspace.path), value);
          for (const sessionId of workspace.sessionIds || []) {
            for (const candidate of idCandidates(String(sessionId))) bySession.set(candidate, value);
          }
        }
        return { bySession, byPath };
      }, [wsState]);

      function updateSessions(updater) {
        setState(current => {
          const sessions = typeof updater === 'function' ? updater(current.sessions) : updater;
          aggregateCache = { sessions };
          return { ...current, sessions };
        });
      }

      function persist(sessionId, remaining) {
        const init =
          remaining.length === 0
            ? { method: 'DELETE', headers: { accept: 'application/json' } }
            : {
                method: 'PUT',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ turns: remaining }),
              };
        fetch(routeFor(sessionId), init)
          .then(response =>
            response.json().then(body => {
              if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
              return body;
            }),
          )
          .then(body => {
            const turns = cleanTurns(body === null || body === undefined ? [] : body.turns);
            updateSessions(records =>
              records
                .map(record => (record.sessionId === sessionId ? { ...record, turns } : record))
                .filter(record => record.turns.length > 0),
            );
          })
          .catch(error => {
            console.warn('[adg-turn-bookmarks] 更新书签失败：', error);
            setReloadKey(key => key + 1);
          });
      }

      function removeTurn(sessionId, turnNo) {
        const record = state.sessions.find(item => item.sessionId === sessionId);
        if (record === undefined) return;
        const remaining = record.turns.filter(value => value !== turnNo);
        setArmed(null);
        updateSessions(records =>
          records
            .map(item => (item.sessionId === sessionId ? { ...item, turns: remaining } : item))
            .filter(item => item.turns.length > 0),
        );
        persist(sessionId, remaining);
      }

      function clearSession(sessionId) {
        if (armed !== sessionId) {
          setArmed(sessionId);
          return;
        }
        setArmed(null);
        updateSessions(records => records.filter(item => item.sessionId !== sessionId));
        fetch(routeFor(sessionId), { method: 'DELETE', headers: { accept: 'application/json' } })
          .then(response =>
            response.json().then(body => {
              if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
              return body;
            }),
          )
          .catch(error => {
            console.warn('[adg-turn-bookmarks] 清空书签失败：', error);
            setReloadKey(key => key + 1);
          });
      }

      /** 维护：把 status==='deleted'（会话日志已不在）的 sidecar 逐条删掉，再回读一次。 */
      function maintain() {
        const dead = state.sessions.filter(record => record.status === 'deleted');
        if (dead.length === 0) return;
        setMaintaining(true);
        Promise.all(
          dead.map(record =>
            fetch(routeFor(record.sessionId), { method: 'DELETE', headers: { accept: 'application/json' } })
              .then(response => response.ok)
              .catch(() => false),
          ),
        ).finally(() => {
          setMaintaining(false);
          setReloadKey(key => key + 1);
        });
      }

      function toggleEditing() {
        setArmed(null);
        setEditing(current => !current);
      }

      function toggleGroup(key) {
        setStateCollapsed(current => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      }

      function jumpTo(record, summary) {
        if (record.status !== 'active' || summary === undefined) return;
        try {
          if (typeof props.openSession === 'function') props.openSession(summary.id || record.sessionId);
        } catch (error) {
          console.warn('[adg-turn-bookmarks] 打开会话失败：', error);
          return;
        }
        if (typeof props.close === 'function') props.close();
      }

      function titleOf(record, summary) {
        const title = summary && typeof summary.displayTitle === 'string' ? summary.displayTitle.trim() : '';
        return title !== '' ? title : shortId(record.sessionId);
      }

      function workspaceOf(record, summary) {
        for (const candidate of idCandidates(record.sessionId)) {
          const found = workspaceIndex.bySession.get(candidate);
          if (found !== undefined) return found;
        }
        if (summary && typeof summary.cwd === 'string' && summary.cwd !== '') {
          const path = normalizePath(summary.cwd);
          const matched = workspaceIndex.byPath.get(path);
          if (matched !== undefined) return matched;
          const last = baseName(summary.cwd);
          if (last !== '') return { key: 'path:' + path, label: last };
        }
        if (typeof record.project === 'string' && record.project !== '') {
          return { key: 'project:' + record.project, label: record.project };
        }
        return { key: 'unknown', label: t('ungrouped') };
      }

      const counts = deriveCounts(state.sessions);
      const groups = useMemo(() => {
        const records = tab === 'archived'
          ? state.sessions.filter(record => record.status === 'archived')
          : state.sessions.filter(record => record.status === 'active');
        return groupByWorkspace(records, record => workspaceOf(record, findSummary(byId, record.sessionId)));
      }, [state.sessions, tab, byId, workspaceIndex]);
      // 折叠键带 tab 前缀：切页不串、一键只动当前页，另一页的折叠偏好保留。
      const groupKeyOf = group => tab + ':' + group.key;
      const allCollapsed = groups.length > 0 && groups.every(group => collapsed.has(groupKeyOf(group)));

      const children = [
        h('div', { key: 'head', className: 'atb_mgr_head' },
          h('div', { className: 'atb_mgr_title' }, t('title')),
          h('div', { className: 'atb_mgr_sub' }, t('sub')),
        ),
        h('div', { key: 'bar', className: 'atb_mgr_bar' },
          h('button', {
            type: 'button',
            className: 'atb_mgr_btn',
            disabled: state.status === 'loading',
            onClick: () => setReloadKey(key => key + 1),
          }, t('refresh')),
          h('button', {
            type: 'button',
            className: 'atb_mgr_btn',
            disabled: maintaining || counts.deleted === 0,
            title: counts.deleted === 0 ? t('cleanNone') : t('maintain'),
            onClick: maintain,
          }, maintaining ? t('maintaining') : t('maintain')),
          h('button', {
            type: 'button',
            className: 'atb_mgr_btn',
            disabled: groups.length === 0,
            onClick: () => setStateCollapsed(current => {
              const next = new Set(current);
              for (const group of groups) {
                const key = groupKeyOf(group);
                if (allCollapsed) next.delete(key);
                else next.add(key);
              }
              return next;
            }),
          }, allCollapsed ? t('expandAll') : t('collapseAll')),
          h('button', {
            type: 'button',
            className: 'atb_mgr_btn atb_mgr_spacer',
            'aria-pressed': editing,
            onClick: toggleEditing,
          }, editing ? t('done') : t('edit')),
        ),
      ];

      if (counts.deleted > 0) {
        children.push(
          h('div', { key: 'notice', className: 'atb_mgr_notice' },
            h('span', { className: 'atb_mgr_notice_txt' },
              t('deletedNotice').replace('%d', String(counts.deleted)) + ' ' + t('maintainHint'),
            ),
            h('button', {
              type: 'button',
              className: 'atb_mgr_btn',
              disabled: maintaining,
              onClick: maintain,
            }, maintaining ? t('maintaining') : t('maintain')),
          ),
        );
      }

      children.push(
        h('div', { key: 'tabs', className: 'atb_mgr_tabs' },
          h('button', {
            type: 'button',
            className: 'atb_mgr_tab',
            'data-active': tab === 'active' ? '1' : '0',
            onClick: () => { setArmed(null); setTab('active'); },
          }, t('tabActive') + ' ' + String(counts.active)),
          h('button', {
            type: 'button',
            className: 'atb_mgr_tab',
            'data-active': tab === 'archived' ? '1' : '0',
            onClick: () => { setArmed(null); setTab('archived'); },
          }, t('tabArchived') + ' ' + String(counts.archived)),
        ),
      );

      if (state.status === 'loading') {
        children.push(h('div', { key: 'loading', className: 'atb_mgr_state' }, t('loading')));
      } else if (state.status === 'error') {
        children.push(
          h('div', { key: 'error', className: 'atb_mgr_state' },
            t('error'),
            h('button', { type: 'button', className: 'atb_mgr_btn', onClick: () => setReloadKey(key => key + 1) }, t('retry')),
          ),
        );
      } else if (groups.length === 0) {
        children.push(h('div', { key: 'empty', className: 'atb_mgr_state' }, tab === 'archived' ? t('emptyArchived') : t('emptyActive')));
      } else {
        children.push(
          h('div', { key: 'groups', className: 'atb_mgr_groups' },
            groups.map((group, groupIndex) => {
              const groupKey = groupKeyOf(group);
              const bodyId = 'atb_mgr_g_' + String(groupIndex);
              const isCollapsed = collapsed.has(groupKey);
              const bookmarkCount = group.records.reduce((total, record) => total + record.turns.length, 0);
              return h('section', {
                key: group.key,
                className: 'atb_mgr_group',
                'data-collapsed': isCollapsed ? '1' : '0',
              },
                h('button', {
                  type: 'button',
                  className: 'atb_mgr_grouphead',
                  'aria-expanded': !isCollapsed,
                  'aria-controls': bodyId,
                  title: t('workspace') + '：' + group.label,
                  onClick: () => toggleGroup(groupKey),
                },
                  h('span', { className: 'atb_mgr_groupchev', 'aria-hidden': 'true' }, isCollapsed ? '▸' : '▾'),
                  h('span', { className: 'atb_mgr_groupname' }, group.label),
                  h('span', { className: 'atb_mgr_groupmeta' },
                    t('sessions').replace('%d', String(group.records.length)) + ' · ' + countText(t, bookmarkCount),
                  ),
                ),
                h('div', { className: 'atb_mgr_groupbody', id: bodyId, hidden: isCollapsed },
                  group.records.map(record => {
                    const summary = findSummary(byId, record.sessionId);
                    const openable = record.status === 'active' && summary !== undefined;
                    const titleText = titleOf(record, summary);
                    const titleNode = openable
                      ? h('button', {
                          type: 'button',
                          className: 'atb_mgr_jump',
                          title: t('open'),
                          'aria-label': t('open') + '：' + titleText,
                          onClick: () => jumpTo(record, summary),
                        },
                          titleText,
                          h('span', { className: 'atb_mgr_jumpicon', 'aria-hidden': 'true' }, '↗'),
                        )
                      : h('span', { className: 'atb_mgr_static', title: record.status === 'archived' ? t('archivedBadge') : t('cantOpen') }, titleText);
                    return h('div', { key: record.sessionId, className: 'atb_mgr_card', 'data-status': record.status },
                      h('div', { className: 'atb_mgr_cardhead' },
                        titleNode,
                        record.status === 'archived' ? h('span', { className: 'atb_mgr_badge' }, t('archivedBadge')) : null,
                        h('span', { className: 'atb_mgr_meta' }, shortId(record.sessionId)),
                        typeof record.updatedAt === 'number'
                          ? h('span', { className: 'atb_mgr_meta' }, formatTime(record.updatedAt))
                          : null,
                      ),
                      h('div', { className: 'atb_mgr_chips' },
                        record.turns.map(turnNo =>
                          editing
                            ? h('button', {
                                key: turnNo,
                                type: 'button',
                                className: 'atb_mgr_chip',
                                title: t('remove'),
                                onClick: () => removeTurn(record.sessionId, turnNo),
                              },
                                turnText(t, turnNo),
                                h('span', { className: 'atb_mgr_chip_x', 'aria-hidden': 'true' }, '×'),
                              )
                            : h('span', { key: turnNo, className: 'atb_mgr_chipstatic' }, turnText(t, turnNo)),
                        ),
                      ),
                      h('div', { className: 'atb_mgr_foot' },
                        h('span', { className: 'atb_mgr_count' }, countText(t, record.turns.length)),
                        editing
                          ? h('button', {
                              type: 'button',
                              className: 'atb_mgr_btn atb_mgr_clear',
                              'data-armed': armed === record.sessionId ? '1' : '0',
                              onClick: () => clearSession(record.sessionId),
                            }, armed === record.sessionId ? t('confirmClear') : t('clear'))
                          : null,
                      ),
                    );
                  }),
                ),
              );
            }),
          ),
        );
      }

      return h('div', { className: 'atb_mgr' }, children);
    }

    /** 官方设置左侧导航的书签图标（可选；不注册就用默认齿轮）。 */
    function BookmarkGlyph(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 18;
      const active = props.active === true;
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z',
          fill: active ? PINK : 'none',
          stroke: active ? PINK : 'currentColor',
          'stroke-width': 1.8,
          'stroke-linejoin': 'round',
        }),
      );
    }

    function apply(ctx) {
      ctx.effect(() => addStyles(), 'adg-turn-bookmarks: styles');
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'adg-turn-bookmarks: dictionaries');

      ctx.slots.inject('conversation.chat.turnTail', () =>
        ctx.slots.register(
          {
            name: 'conversation.chat.turnTail',
            id: 'adg-turn-bookmarks-star',
            order: 10,
            locale: NS,
          },
          props => h(TurnBookmarkStar, { ...props, t }),
        ),
      );

      // 官方设置「更多 → 设置」弹窗里的独立书签管理页：注册一个 settings.section（左侧导航入口）
      // 与可选的 settings.section.icon（书签图标；不注册则用默认齿轮）。
      // inject face 在渲染时求值：sessions 取会话标题，openSession 走 uiWorkspace 跳转。
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          {
            name: 'settings.section',
            id: SECTION_ID,
            order: 100,
            locale: NS,
            label: () => t('nav'),
            inject: () => ({
              t,
              sessions: ctx.get('sessions'),
              workspaces: ctx.get('workspaces'),
              openSession: sessionId => {
                const workspace = ctx.get('uiWorkspace');
                if (workspace && typeof workspace.openSession === 'function') workspace.openSession(sessionId);
              },
            }),
          },
          BookmarkManagerPage,
        ),
      );

      ctx.slots.inject('settings.section.icon', () =>
        ctx.slots.register(
          {
            name: 'settings.section.icon',
            id: SECTION_ID,
            locale: NS,
          },
          props => h(BookmarkGlyph, { size: props.size, active: props.active }),
        ),
      );

      ctx.effect(() => startPainter(), 'adg-turn-bookmarks: rail painter');
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = 'adg-turn-bookmarks';
    return module.exports;
  },
});
