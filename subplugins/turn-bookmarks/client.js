/**
 * adg-turn-bookmarks — 浏览器半边。
 *
 * 做三件事，都不改动 dsh 自己的 UI 结构：
 *   1. 在每轮回答末尾的尾部槽（conversation.chat.turnTail）放一颗 ☆：点一下收藏，
 *      再点一下取消。收藏状态来自本会话的 sidecar（宿主半边那条路由）。
 *      目录栏的刻度条上**右键**也是同一个开关（左键仍是 dsh 原生跳转）。
 *   2. 一个 DOM"上色器"：把被收藏的轮次在右侧目录栏（TurnNavigator）的轨道条上染成粉色，
 *      并在正文里那一轮的提问行左侧加一道粉色标记。轨道条本身就是按钮，点击即原生跳转
 *      （已加载的直接滚过去，未加载的由 dsh 自己翻页）—— 本插件不另造跳转，只在新会话打开后
 *      对那颗原生按钮补一次 .click()，让它把视图滚到收藏的轮次。
 *   3. 左侧边栏「书签管理」面板：跨会话列出书签，按「活跃 / 已归档」分页，再按工作区分组
 *      （组名可折叠/展开、工具栏一键折叠全部），卡上只显示会话标题；点会话标题或某轮书签会打开会话
 *      并自动定位到那一轮，可统一编辑删除、并可一键维护清理已删会话。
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
    // hover 预览用 portal 挂到 document.body：既避开 .atb_mgr_page 的 overflow 裁切，也避开
    // 设置弹层可能的 transform 祖先把 position:fixed 变成"相对它"定位。react-dom 不可用时退回内联。
    let createPortal = null;
    try {
      const reactDom = require('react-dom');
      if (reactDom && typeof reactDom.createPortal === 'function') createPortal = reactDom.createPortal;
    } catch {
      createPortal = null;
    }

    const NS = 'adg.turnBookmarks';
    const ROUTE = '/api/adg-turn-bookmarks';
    // sessions / workspaces / uiWorkspace：书签管理页靠它们取会话标题、按工作区分组、并点开某个会话。
    const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace'];
    /** 重点色：用户点名要的粉色。 */
    const PINK = '#ff5c9d';
    /** 悬停预览的估算高度（1 行强 prompt + 最多 3 行 caption + 上下内边距），用于判上/下翻转。 */
    const TIP_EST_HEIGHT = 92;
    /** 书签管理面板 id：同时作 sidebar.panellist 的 id 与 main 面板的 key（图标注册也要同 id）。 */
    const SECTION_ID = 'turn-bookmarks';
    /** 轮次注释上限（与 lib/bookmarks.mjs 的 MAX_NOTE_LENGTH 同值，客户端只做渲染前清洗）。 */
    const MAX_NOTE_LENGTH = 40;

    /** 文案：星标两键 + 书签管理页（侧边栏入口、标题、状态、动作、跳转、编辑态）。 */
    const DICT = {
      zh: {
        add: '收藏这一轮（右侧目录栏会标成粉色）',
        remove: '取消收藏这一轮',
        nav: '书签管理',
        title: '书签管理',
        sub: '跨会话查看并清理你收藏过的轮次。书签按工作区分组，点组名折叠/展开；点会话标题可直接跳到该轮；点「编辑」后可统一取消；书签随会话目录保存，删会话即一起消失。右键轮次可写注释。',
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
        noteHint: '右键写注释',
        notePlaceholder: '写一句注释…',
        noteTooLong: '最多 40 字（当前 %d 字）',
        noteFailed: '保存失败，请重试',
      },
      en: {
        add: 'Bookmark this turn (the rail mark turns pink)',
        remove: 'Remove this bookmark',
        nav: 'Bookmarks',
        title: 'Bookmarks',
        sub: 'Review and clean up your bookmarked turns across sessions. Bookmarks are grouped by workspace — click a group name to fold or unfold it; click a title to open it at that turn; use Edit to remove. Bookmarks live with their session folder and vanish with it. Right-click a turn to write a note.',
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
        noteHint: 'Right-click to write a note',
        notePlaceholder: 'Write a note…',
        noteTooLong: 'Up to 40 characters (now %d)',
        noteFailed: 'Couldn’t save. Try again.',
      },
    };

    const STYLE = [
      '[data-turn-tail]{position:relative!important;flex-direction:column!important;align-items:stretch!important;gap:16px!important}',
      '[data-turn-tail][data-actions-reveal] .atb_star{position:absolute!important;inset-inline-start:0!important;bottom:0!important}',
      // 原生操作栏让位：星标宽 (28px + δ) + 间隙 8px = 36px + δ
      '[data-turn-tail][data-actions-reveal]:has(.atb_star)>*:last-child{margin-inline-start:calc(36px + var(--dsh-content-font-delta,0px))!important}',
      '.atb_star{display:inline-flex;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta,0px));height:calc(28px + var(--dsh-content-font-delta,0px));padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:calc(16px + var(--dsh-content-font-delta,0px));line-height:1;cursor:pointer;opacity:0;transition:opacity 120ms ease,color 120ms ease,background-color 120ms ease}',
      // 默认隐藏；悬停该轮回复区/尾部、悬停或键盘聚焦星标本身、以及已收藏时淡入（收藏态常显，便于看见与取消）
      '[data-turn-tail]:hover .atb_star,[data-chat-turn]:hover .atb_star,.atb_star:hover,.atb_star:focus-visible,.atb_star[data-on="1"]{opacity:1}',
      '.atb_star:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.atb_star[data-on="1"]{color:' + PINK + '}',
      '.atb_star:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      '@media (hover:none){.atb_star{opacity:1}}',
      // DS Bot 皮肤默认隐藏了 DSH 原生轮次导航（ds-bot/src/client/styles-dsh.js 的 div:has(> nav [class*="_marks"]){display:none!important}），
      // 并叠加 DSH 自己的 @container (width<=900px) 窄宽兜底；这里仅在宽屏 + DS Bot 皮肤下解禁。
      // 只用结构选择器 [class*="_marks"]，不写死构建期哈希类名。
      // 让位只作用于右对齐的用户气泡内容层（.bt-umsg 里的 _bubble）：margin 只平移不缩宽；
      // 助手气泡受 DS-Bot --bt-msg-w:0.8 限制，右缘本就离轨道很远（实测窄列 1173 < 导航左缘 1284），不给它加 padding 以免白缩内容。
      '@media (min-width:900px){body[data-bt-layout] div:has(> nav [class*="_marks"]){display:block!important}body[data-bt-layout] div:has(> nav [class*="_marks"])>nav{display:block!important}body[data-bt-layout] .bt-umsg [class*="_bubble"]{margin-right:60px!important}}',
      'button[data-index][data-adg-tb="1"]:before{background:' + PINK + ' !important;opacity:1 !important;transform:translateY(-50%) scaleX(1) !important}',
      '[data-chat-turn][data-chat-flow-kind="user"][data-adg-tb="1"]{box-shadow:inset 3px 0 0 0 ' + PINK + '}',
      '@media (prefers-reduced-motion: reduce){.atb_star{transition:none}}',
      '.atb_mgr_page{box-sizing:border-box;height:100%;overflow:auto;padding:22px 26px}',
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
      '.atb_mgr_chipstatic{display:inline-flex;align-items:center;appearance:none;font:inherit;font-size:12px;line-height:1;padding:5px 8px;border-radius:999px;border:1px solid #ff5c9d55;color:' + PINK + ';background:transparent;cursor:pointer}',
      '.atb_mgr_chipnote{display:inline-block;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.atb_mgr_chipturn{margin-left:4px;font-size:10.5px;line-height:1;opacity:.55;white-space:nowrap}',
      '.atb_mgr_chipedit{display:inline-flex;align-items:center;gap:4px;max-width:100%}',
      '.atb_mgr_noteinput{box-sizing:border-box;width:220px;max-width:100%;font:inherit;font-size:12px;line-height:1;padding:4px 8px;border-radius:999px;border:1px solid #ff5c9d;outline:none;background:transparent;color:var(--dsw-alias-label-primary)}',
      '.atb_mgr_noteinput:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
      '.atb_mgr_notecount{font-size:10.5px;line-height:1;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.atb_mgr_notecount[data-over="1"]{color:#e5484d}',
      '.atb_mgr_noteerr{font-size:11px;line-height:1.3;color:#e5484d;white-space:nowrap}',
      // hover 轮次 chip 弹出的问答预览（仿 dsh 会话页右侧 TurnNavigator 的悬停气泡：强 prompt 一行 + caption response 三行）。
      '.atb_mgr_tip{box-sizing:border-box;z-index:2147483000;display:flex;flex-direction:column;gap:4px;max-height:120px;overflow:hidden;padding:10px 12px;border-radius:var(--dsw-radius-lg,16px);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-overlay,#20242b));box-shadow:var(--dsw-elevation-panel,0 12px 32px rgba(0,0,0,.45));pointer-events:none}',
      '.atb_mgr_tip_prompt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;font-size:13px;font-weight:600;line-height:1.35}',
      '.atb_mgr_tip_response{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
      '.atb_mgr_foot{display:flex;align-items:center;gap:8px}',
      '.atb_mgr_count{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.atb_mgr_clear{margin-left:auto}',
      '.atb_mgr_clear[data-armed="1"]{color:#e5484d;border-color:#e5484d}',
    ].join('');

    /** 样式标签的 data-plugin 值：既是重复求值的守卫，也是「这一条是谁的」的唯一记号。 */
    const STYLE_TAG = 'adg-turn-bookmarks';

    /**
     * 插一次样式，按**引用计数**回收（与 pinned-sessions 的 addStyles 同一套写法）：tag 同时兼作
     * 重复求值守卫（同一个页面里可能同时活着两个实例 —— HMR、插件重挂、探针与已装实例并存），
     * 谁先卸载都不许把共享的那条 <style> 带走，否则幸存者会瞬间变成一堆无样式方块 ——
     * 星标、轨道染色、正文粉线、管理页的卡片与浮窗全都靠这一条。
     */
    let styleOwners = 0;
    function addStyles() {
      if (typeof document === 'undefined') return { ensure: () => {}, remove: () => {} };
      let style = document.querySelector('style[data-plugin="' + STYLE_TAG + '"]');
      if (style === null) {
        style = document.createElement('style');
        style.dataset.plugin = STYLE_TAG;
        style.textContent = STYLE;
        document.head.appendChild(style);
      }
      styleOwners += 1;
      /** 自己那条 <style> 被别人的卸载带走时补回来（paint 每轮都调，代价只是一次选择器）。 */
      const ensure = () => {
        const live = document.querySelector('style[data-plugin="' + STYLE_TAG + '"]');
        if (live !== null && live !== style && live.parentNode !== null) { style = live; return; }
        if (style.parentNode === null) document.head.appendChild(style);
      };
      const remove = () => {
        styleOwners -= 1;
        if (styleOwners > 0) return;
        styleOwners = 0;
        // 还有别的模块副本活着时，它那份计数是 1、看不到这里归零 —— 所以再按 DOM 判一次：
        // 树上还留着我们打上的任何标记（data-adg-tb 挂在轨道刻度与提问行上）就说明样式仍有人在用。
        // 延一帧再判：同一轮卸载里，画家那边的清理（它扫掉自己画过的标记）可能排在这之后，
        // 当场判会把「自己刚画过」误读成「还有人用」，于是留下一条再没人认领的死样式。
        const sweep = () => {
          if (document.querySelector('[data-adg-tb]') !== null) return;
          style.remove();
        };
        if (typeof setTimeout === 'function') setTimeout(sweep, 0);
        else sweep();
      };
      return { ensure, remove };
    }

    /** 当前这条样式的句柄：`ensure` 每轮自愈（paint 里调），`remove` 按引用计数回收。 */
    let styles = { ensure: () => {}, remove: () => {} };

    /**
     * DS Bot 皮肤下解禁 DSH 原生轮次导航后的布局重算：只触发一次 resize，
     * 让轨道虚拟化按新宽度重新测量并渲染刻度。轨道本身仍是 DSH 原生的
     * nav / button[data-index]，染色与跳转继续走 railNav / paint / 原生 .click()。
     */
    function startBotRail() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
      const nudge = () => {
        if (document.body === null || document.body === undefined) return;
        if (document.body.dataset === undefined || document.body.dataset.btLayout === undefined) return;
        if (typeof window.requestAnimationFrame !== 'function') return;
        window.requestAnimationFrame(() => {
          try {
            window.dispatchEvent(new window.Event('resize'));
          } catch (error) {
            // 重算失败不影响主流程：轨道只是暂时不显示刻度，滚动/换会话会再触发 paint。
          }
        });
      };
      nudge();
      const delayed = setTimeout(nudge, 500);
      let observer = null;
      const stopAt = setTimeout(() => {
        if (observer !== null) {
          observer.disconnect();
          observer = null;
        }
      }, 5000);
      if (typeof MutationObserver === 'function' && document.body !== null && document.body !== undefined) {
        observer = new MutationObserver(() => {
          if (document.querySelector('[class*="_marks"]') === null) return;
          nudge();
          if (observer !== null && document.querySelector('nav button[data-index]') !== null) {
            observer.disconnect();
            observer = null;
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }
      return () => {
        clearTimeout(delayed);
        clearTimeout(stopAt);
        if (observer !== null) observer.disconnect();
      };
    }

    /** sessionId -> { turns:Set<number>, notes:Record<string,string>, loaded, loading, subs:Set<Function> } */
    const sessions = new Map();
    /** 书签管理页聚合缓存（stale-while-revalidate）：进页面先秒开上次结果，再后台刷新到最新。 */
    let aggregateCache = null; // { sessions }
    /** 分组折叠偏好（模块级，不进 settings schema）：面板重开仍保留；只在本机内存，不写后端。 */
    let collapsedGroups = new Set();

    function slotOf(sessionId) {
      let slot = sessions.get(sessionId);
      if (slot === undefined) {
        slot = { turns: new Set(), notes: {}, loaded: false, loading: null, subs: new Set() };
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

    // @adg-note-helpers-begin
    /** 注释的字符数：按 Unicode 码点计（中文、emoji 都算 1），与服务端同口径。 */
    function noteLength(text) {
      return Array.from(typeof text === 'string' ? text : '').length;
    }

    /** 客户端的注释清洗：只留 turns 里的轮次，值须 string，trim 后为空或超 40 字丢弃。 */
    function cleanNotes(raw, turns) {
      const out = {};
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
      for (const turn of Array.isArray(turns) ? turns : []) {
        const key = String(turn);
        if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
        const value = raw[key];
        if (typeof value !== 'string') continue;
        const text = value.trim();
        if (text === '') continue;
        if (noteLength(text) > MAX_NOTE_LENGTH) continue;
        out[key] = text;
      }
      return out;
    }
    // @adg-note-helpers-end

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
          const turns = cleanTurns(payload === null || payload === undefined ? [] : payload.turns);
          slot.turns = new Set(turns);
          slot.notes = cleanNotes(payload === null || payload === undefined ? {} : payload.notes, turns);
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
      const beforeNotes = Object.assign({}, slot.notes);
      if (slot.turns.has(turn)) {
        slot.turns.delete(turn);
        delete slot.notes[String(turn)];
      } else {
        slot.turns.add(turn);
      }
      notify(sessionId);
      schedulePaint();
      const payload = Array.from(slot.turns).sort((left, right) => left - right);
      const notePayload = cleanNotes(slot.notes, payload);
      fetch(routeFor(sessionId), {
        method: 'PUT',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ turns: payload, notes: notePayload }),
      })
        .then(response =>
          response.json().then(body => {
            if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
            return body;
          }),
        )
        .then(body => {
          const turns = cleanTurns(body === null || body === undefined ? [] : body.turns);
          slot.turns = new Set(turns);
          slot.notes = cleanNotes(body === null || body === undefined ? {} : body.notes, turns);
          slot.loaded = true;
          notify(sessionId);
          schedulePaint();
        })
        .catch(error => {
          slot.turns = before;
          slot.notes = beforeNotes;
          notify(sessionId);
          schedulePaint();
          console.warn('[adg-turn-bookmarks] 保存书签失败：', error);
        });
    }

    /** 上色器的共享状态：当前会话 + 轨道下标到轮次的映射。 */
    const view = { sessionId: null, railTurns: [] };
    const frame = { pending: false, last: 0 };

    // @adg-jump-helpers-begin —— 以下纯函数会被测试原样抽出做行为验证，别引用闭包外的变量。
    /** 轨道刻度：只用公开 data-index，不碰构建期哈希类名，也不依赖 aria-label 的语言。 */
    function railButtons(doc) {
      if (doc === null || typeof doc.querySelectorAll !== 'function') return [];
      return Array.prototype.slice.call(doc.querySelectorAll('button[data-index]'));
    }

    /** 兜底：从 aria-label（「跳转到第 3 轮」/「Jump to turn 3」/「加载并跳转到第 3 轮」）取轮次。 */
    function turnFromLabel(element) {
      const label = element.getAttribute('aria-label');
      if (typeof label !== 'string') return null;
      const found = label.match(/[0-9]+/);
      if (found === null) return null;
      const value = Number(found[0]);
      return Number.isInteger(value) && value >= 0 ? value : null;
    }

    /** 刻度对应的轮次：aria-label 优先（任意数字语言），读不到才按 data-index + railTurns 回退。 */
    function buttonTurn(button, railTurns) {
      const fromLabel = turnFromLabel(button);
      if (fromLabel !== null) return fromLabel;
      const index = Number(button.getAttribute('data-index'));
      if (Number.isInteger(index) && index >= 0 && Array.isArray(railTurns)) {
        const fromOutline = railTurns[index];
        if (Number.isInteger(fromOutline) && fromOutline >= 0) return fromOutline;
      }
      return null;
    }

    /**
     * 刻度所在的 nav：从带 data-index 的按钮往上找，且该 nav 里确有同类按钮。
     * 不按 aria-label 文案筛语言，只按「数字轮次 + 同组按钮」认轨道，避免全应用其它
     * data-index 按钮（tanstack/devtools 等）被误当刻度。
     */
    function railNav(doc) {
      const buttons = railButtons(doc);
      for (const button of buttons) {
        if (typeof button.closest !== 'function') continue;
        const nav = button.closest('nav');
        if (nav === null || nav === undefined || typeof nav.querySelectorAll !== 'function') continue;
        const inside = Array.prototype.slice.call(nav.querySelectorAll('button[data-index]'));
        if (inside.length === 0) continue;
        if (inside.some(candidate => turnFromLabel(candidate) !== null)) return nav;
        // 某些 locale 的 aria-label 可能暂时拿不到数字；轨道 nav 的首子是 scroller，
        // 仍按公开结构认它，轮次号交给 buttonTurn 的 data-index + railTurns 回退。
        const first = nav.firstElementChild;
        if (first !== null && first !== undefined && first.nodeType === 1) return nav;
      }
      return null;
    }

    /** 只取轨道 nav 内的刻度；全应用其它 data-index 按钮一律不碰。 */
    function railButtonsInNav(doc) {
      const nav = railNav(doc);
      if (nav === null) return [];
      const inside = Array.prototype.slice.call(nav.querySelectorAll('button[data-index]'));
      return inside.filter(button => typeof button.closest !== 'function' || button.closest('nav') === nav);
    }

    /**
     * 找到刻度的滚动容器：DSH 的 nav 第一个子元素就是 scroller，不改类名也能拿到。
     * 它只用来把目标刻度滚进虚拟窗口，最终跳转仍由 button.click() 走 dsh 原生逻辑。
     */
    function railScroller(doc, buttons) {
      const nav = railNav(doc);
      if (nav === null) return null;
      const first = nav.firstElementChild;
      if (first !== null && first !== undefined && first.nodeType === 1) return first;
      return typeof nav.querySelector === 'function' ? nav.querySelector('div') : null;
    }

    /** 目标轮次在数据里的下标：outline 有就用它，否则按「轮次从 1 连续」兜底。 */
    function targetIndex(turn, railTurns) {
      if (Array.isArray(railTurns)) {
        const found = railTurns.indexOf(turn);
        if (found >= 0) return found;
      }
      return turn > 0 ? turn - 1 : 0;
    }

    /**
     * 计算下一次要试的 scrollTop。DSH 的虚拟轨道每轮 10px、前后各 1px padding，
     * 居中公式 start + 5 - clientHeight/2。试过的位置记在 probes 里，不重复扫。
     */
    function probeScrollTops(scroller, turn, railTurns, probes) {
      const max = Math.max(0, Number(scroller.scrollHeight || 0) - Number(scroller.clientHeight || 0));
      const marks = scroller.firstElementChild;
      const rawHeight = marks !== null && marks !== undefined && marks.style !== undefined ? parseFloat(marks.style.height) : NaN;
      const total = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : Number(scroller.scrollHeight || 0);
      const count = Math.max(1, Math.round((total - 2) / 10));
      const index = Math.min(count - 1, targetIndex(turn, railTurns));
      const wanted = Math.round(6 + index * 10 - Number(scroller.clientHeight || 0) / 2);
      const candidates = [wanted, 0, max * 0.25, max * 0.5, max * 0.75, max];
      for (const candidate of candidates) {
        const value = Math.max(0, Math.min(max, Math.round(candidate)));
        if (probes.indexOf(value) < 0) {
          probes.push(value);
          return value;
        }
      }
      return null;
    }

    /**
     * 一次定位尝试：目标刻度在当前 DOM 就点它；否则先探测虚拟轨道把刻度滚进窗口；
     * 轨道不存在或候选耗尽时才退到已渲染正文提问行。status=waiting 表示暂时无法定位。
     */
    function performJumpStep(doc, turn, context) {
      if (doc === null || typeof doc.querySelectorAll !== 'function' || !Number.isInteger(turn) || turn < 0) return { status: 'waiting' };
      const buttons = railButtonsInNav(doc);
      for (const button of buttons) {
        if (buttonTurn(button, context.railTurns) !== turn) continue;
        button.click();
        return { status: 'clicked' };
      }
      const scroller = railScroller(doc, buttons);
      if (scroller !== null && typeof scroller.scrollTop === 'number') {
        const probes = Array.isArray(context.probes) ? context.probes : [];
        const value = probeScrollTops(scroller, turn, context.railTurns, probes);
        if (value !== null) {
          scroller.scrollTop = value;
          return { status: 'scrolled' };
        }
      }
      const row = typeof doc.querySelector === 'function'
        ? doc.querySelector('[data-chat-turn="' + turn + '"][data-chat-flow-kind="user"]')
        : null;
      if (row !== null && row !== undefined && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'center' });
        return { status: 'row' };
      }
      return { status: 'waiting' };
    }

    function jumpExpired(pending, now) {
      return pending.turn !== null && now > pending.expires;
    }

    function jumpMatchesSession(viewSessionId, pending) {
      return pending.sessionId !== null && viewSessionId === pending.sessionId;
    }

    /**
     * openSession 把 main 从书签管理切回 chat 时，正文提问行先到、TurnNavigator 后到。
     * 轨道尚未渲染就滚正文行会把 pending 提前消费掉，所以这里只认轨道是否存在。
     */
    function waitingForRail(doc) {
      return railButtonsInNav(doc).length === 0;
    }

    /** 下一次自唤醒延迟的纯计算，供假时钟行为用例钉住（不靠字符串断言）。 */
    function nextWakeDelay(now, nextProbeAt, status, gap) {
      if (status === 'throttled') return Math.max(0, Number(nextProbeAt) - Number(now));
      return Math.max(0, Number(gap) || 0);
    }
    // @adg-jump-helpers-end

    /**
     * 从书签页点开会话时要顺带定位到那一轮。openSession 只认会话 id，没有 turn 参数；
     * 这里把目标轮次挂在模块级，等新会话的星标把 view.sessionId 切过去后，由 paint() 反复尝试：
     * 先把虚拟轨道滚到目标刻度附近，找到后点 dsh 自己的按钮（右键收藏那条路完全不碰 click）。
     */
    const pendingJump = { sessionId: null, turn: null, expires: 0, probes: [], nextProbeAt: 0 };
    const PENDING_JUMP_MS = 10000;
    const PROBE_GAP_MS = 150;
    let pendingWake = null;
    function cancelPendingWake() {
      if (pendingWake !== null) {
        clearTimeout(pendingWake);
        pendingWake = null;
      }
    }
    function wakePendingJump(delay) {
      if (pendingWake !== null) return;
      pendingWake = setTimeout(() => {
        pendingWake = null;
        if (pendingJump.turn === null) return;
        paint();
      }, Math.max(0, Number(delay) || 0));
    }
    function clearPendingJump() {
      cancelPendingWake();
      pendingJump.sessionId = null;
      pendingJump.turn = null;
      pendingJump.expires = 0;
      pendingJump.probes = [];
      pendingJump.nextProbeAt = 0;
    }
    function notePendingJump(sessionId, turn) {
      clearPendingJump();
      pendingJump.sessionId = sessionId;
      pendingJump.turn = turn;
      pendingJump.expires = Date.now() + PENDING_JUMP_MS;
      pendingJump.probes = [];
      pendingJump.nextProbeAt = 0;
    }
    function consumePendingJump() {
      const now = Date.now();
      if (jumpExpired(pendingJump, now)) {
        clearPendingJump();
        return;
      }
      if (pendingJump.turn === null || !jumpMatchesSession(view.sessionId, pendingJump)) return;
      if (now < pendingJump.nextProbeAt) {
        // 关键：节流早退必须自己约下一次唤醒，否则静态会话在 150ms 后再没人推进。
        wakePendingJump(nextWakeDelay(now, pendingJump.nextProbeAt, 'throttled', PROBE_GAP_MS));
        return;
      }
      // 关键：openSession 后轨道比正文晚到。此刻退正文行会 clearPendingJump，
      // 等 TurnNavigator 渲染出来 dsh 已把 active 恢复到原轮次，jump 就永久丢了。
      if (waitingForRail(document)) {
        pendingJump.nextProbeAt = now + PROBE_GAP_MS;
        wakePendingJump(nextWakeDelay(now, pendingJump.nextProbeAt, 'waiting', PROBE_GAP_MS));
        return;
      }
      const result = performJumpStep(document, pendingJump.turn, {
        railTurns: view.railTurns,
        probes: pendingJump.probes,
      });
      if (result.status === 'clicked' || result.status === 'row') {
        clearPendingJump();
        return;
      }
      // 给虚拟列表一点渲染时间，别在同一帧里连扫好几个位置把目标跳过去；候选耗尽也别忙等。
      if (result.status === 'scrolled' || result.status === 'waiting') {
        pendingJump.nextProbeAt = now + PROBE_GAP_MS;
        wakePendingJump(nextWakeDelay(now, pendingJump.nextProbeAt, result.status, PROBE_GAP_MS));
      }
    }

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

    function applyAttr(element, on) {
      if (on) {
        if (element.getAttribute('data-adg-tb') !== '1') element.setAttribute('data-adg-tb', '1');
      } else if (element.hasAttribute('data-adg-tb')) {
        element.removeAttribute('data-adg-tb');
      }
    }

    /** 一个刻度按钮对应的轮次号：优先 aria-label，回退 turnOutline 下标（见 R5）。 */
    function turnForButton(button) {
      return buttonTurn(button, view.railTurns);
    }

    function paint() {
      if (typeof document === 'undefined') return;
      // 每轮自愈：另一个模块副本卸载时可能把共享的那条 <style> 带走过。
      styles.ensure();
      const slot = view.sessionId === null ? undefined : sessions.get(view.sessionId);
      const marked = slot === undefined ? new Set() : slot.turns;
      // 只在 DSH 轨道 nav 内取刻度：按 aria-label 里的数字认轮次（8 种 locale 文案不同，
      // 但都带目标轮次数字），读不到才回退 railTurns[i]。不按 turn/轮 文案筛，也不碰
      // 宿主/其它插件在 nav 外渲染的 data-index 按钮。
      for (const button of railButtonsInNav(document)) {
        const turn = turnForButton(button);
        applyAttr(button, turn !== null && marked.has(turn));
      }
      const rows = document.querySelectorAll('[data-chat-turn][data-chat-flow-kind="user"]');
      for (const row of rows) {
        const turn = Number(row.getAttribute('data-chat-turn'));
        applyAttr(row, Number.isInteger(turn) && marked.has(turn));
      }
      consumePendingJump();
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
        const nav = railNav(document);
        if (nav === null || (typeof nav.contains === 'function' && !nav.contains(button))) return;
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
        clearPendingJump();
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

    // ---- 书签管理页（左侧边栏面板 + 同名 main 面板的内容）----------------------------

    // @adg-tip-helpers-begin
    /**
     * 计算 hover 预览在视口内的落点：优先放 chip 上方，上方不够则翻到下方；水平夹紧到 [margin, vw-width-margin]。
     * 纯函数、只看输入（rect + 视口宽 + 估算高度），可离线用例钉住边界。
     */
    function placeTooltip(rect, viewportWidth, estHeight) {
      const margin = 8;
      const gap = 8;
      const vw = typeof viewportWidth === 'number' && viewportWidth > 0 ? viewportWidth : 1024;
      const width = Math.min(320, Math.max(160, vw - margin * 2));
      let left = rect.left;
      if (left + width > vw - margin) left = vw - width - margin;
      if (left < margin) left = margin;
      let top = rect.top - estHeight - gap;
      if (top < margin) top = rect.bottom + gap;
      return { left: Math.round(left), top: Math.round(top), width: Math.round(width) };
    }
    // @adg-tip-helpers-end

    /** 聚合回包里的每书签轮预览 -> Map<轮次, {prompt,response}>；形状不对/两串皆空一律丢弃。 */
    function cleanPreviews(raw) {
      const map = new Map();
      if (!Array.isArray(raw)) return map;
      for (const entry of raw) {
        if (entry === null || typeof entry !== 'object') continue;
        const turn = entry.turn;
        if (!Number.isInteger(turn) || turn < 0) continue;
        const prompt = typeof entry.prompt === 'string' ? entry.prompt : '';
        const response = typeof entry.response === 'string' ? entry.response : '';
        if (prompt === '' && response === '') continue;
        map.set(turn, { prompt, response });
      }
      return map;
    }

    /** 把聚合路由回包收成可渲染的会话记录；空书签与坏记录直接丢。status 决定分页。 */
    function cleanSessions(raw) {
      const out = [];
      if (!Array.isArray(raw)) return out;
      for (const record of raw) {
        if (record === null || record === undefined) continue;
        if (typeof record.sessionId !== 'string' || record.sessionId === '') continue;
        const turns = cleanTurns(record.turns);
        if (turns.length === 0) continue;
        const notes = cleanNotes(record.notes, turns);
        const status =
          record.status === 'archived' ? 'archived' : record.status === 'deleted' ? 'deleted' : 'active';
        out.push({
          sessionId: record.sessionId,
          project: typeof record.project === 'string' ? record.project : '',
          updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : undefined,
          turns,
          notes,
          status,
          previews: cleanPreviews(record.previews),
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
     * 点标题或轮次 chip 打开会话并自动定位到该轮（借 dsh 原生跳转）；工具栏一个「编辑」按钮统一切换全页可删态（防误触）；「维护」清掉已删会话的书签。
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
      const [tip, setTip] = useState(null);
      const [noteEdit, setNoteEdit] = useState(null); // null | { sessionId, turnNo }
      const [noteDraft, setNoteDraft] = useState('');
      const [noteError, setNoteError] = useState('');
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

      // 折叠偏好只在本地内存里回写：面板重开仍保留，但从不写后端、不进 settings schema。
      useEffect(() => {
        collapsedGroups = collapsed;
      }, [collapsed]);

      // 悬停预览是 viewport-fixed：页面一滚就与 chip 脱位，滚动即收起（捕获阶段能收到祖先滚动）。
      useEffect(() => {
        if (tip === null || typeof window === 'undefined') return undefined;
        const hide = () => setTip(null);
        window.addEventListener('scroll', hide, true);
        return () => window.removeEventListener('scroll', hide, true);
      }, [tip]);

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

      function persist(sessionId, remaining, remainingNotes) {
        const notes = cleanNotes(remainingNotes, remaining);
        const init =
          remaining.length === 0
            ? { method: 'DELETE', headers: { accept: 'application/json' } }
            : {
                method: 'PUT',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ turns: remaining, notes }),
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
            const nextNotes = cleanNotes(body === null || body === undefined ? {} : body.notes, turns);
            updateSessions(records =>
              records
                .map(record => (record.sessionId === sessionId ? { ...record, turns, notes: nextNotes } : record))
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
        const remainingNotes = Object.assign({}, record.notes || {});
        delete remainingNotes[String(turnNo)];
        setArmed(null);
        updateSessions(records =>
          records
            .map(item => (item.sessionId === sessionId ? { ...item, turns: remaining, notes: remainingNotes } : item))
            .filter(item => item.turns.length > 0),
        );
        persist(sessionId, remaining, remainingNotes);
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

      /** 悬停或键盘聚焦某轮的 chip 时，按 chip 的视口矩形弹一个仿原生的问答预览（prompt 空则退回「第 N 轮」）。 */
      function showTip(event, preview, turnNo) {
        if (preview === undefined || preview === null) return;
        const el = event === undefined || event === null ? undefined : event.currentTarget;
        if (el === undefined || el === null || typeof el.getBoundingClientRect !== 'function') return;
        const viewportWidth = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024;
        const place = placeTooltip(el.getBoundingClientRect(), viewportWidth, TIP_EST_HEIGHT);
        setTip({
          turnNo,
          prompt: typeof preview.prompt === 'string' && preview.prompt !== '' ? preview.prompt : turnText(t, turnNo),
          response: typeof preview.response === 'string' ? preview.response : '',
          left: place.left,
          top: place.top,
          width: place.width,
        });
      }
      function hideTip() {
        setTip(null);
      }

      /** 右键轮次 chip：原地切到单行输入框，预填现有注释（无则空）并全选。 */
      function startNoteEdit(sessionId, turnNo, note) {
        setTip(null);
        setNoteEdit({ sessionId, turnNo });
        setNoteDraft(typeof note === 'string' ? note : '');
        setNoteError('');
      }

      function cancelNoteEdit() {
        setNoteEdit(null);
        setNoteError('');
      }

      /**
       * 保存注释（Enter / 失焦）：先本地乐观改，再 PUT 整份 {turns, notes}。
       * 超 40 字不保存、留在输入框旁提示；写失败回滚注释并把草稿留在输入框里。
       */
      function commitNote(sessionId, turnNo) {
        const record = state.sessions.find(item => item.sessionId === sessionId);
        if (record === undefined) {
          setNoteEdit(null);
          return;
        }
        const draft = noteDraft;
        const text = draft.trim();
        const trimmedLength = noteLength(text);
        if (trimmedLength > MAX_NOTE_LENGTH) {
          setNoteError(t('noteTooLong').replace('%d', String(trimmedLength)));
          return;
        }
        const beforeNotes = Object.assign({}, record.notes || {});
        const before = typeof beforeNotes[String(turnNo)] === 'string' ? beforeNotes[String(turnNo)] : '';
        if (text === before) {
          setNoteEdit(null);
          setNoteError('');
          return;
        }
        const nextNotes = Object.assign({}, beforeNotes);
        if (text === '') delete nextNotes[String(turnNo)];
        else nextNotes[String(turnNo)] = text;
        updateSessions(records =>
          records.map(item => (item.sessionId === sessionId ? { ...item, notes: nextNotes } : item)),
        );
        setNoteEdit(null);
        setNoteError('');
        fetch(routeFor(sessionId), {
          method: 'PUT',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ turns: record.turns, notes: nextNotes }),
        })
          .then(response =>
            response.json().then(body => {
              if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
              return body;
            }),
          )
          .then(body => {
            const turns = cleanTurns(body === null || body === undefined ? [] : body.turns);
            const savedNotes = cleanNotes(body === null || body === undefined ? {} : body.notes, turns);
            updateSessions(records =>
              records.map(item => (item.sessionId === sessionId ? { ...item, turns, notes: savedNotes } : item)),
            );
          })
          .catch(error => {
            console.warn('[adg-turn-bookmarks] 保存注释失败：', error);
            updateSessions(records =>
              records.map(item => (item.sessionId === sessionId ? { ...item, notes: beforeNotes } : item)),
            );
            setNoteEdit({ sessionId, turnNo });
            setNoteDraft(draft);
            setNoteError(t('noteFailed'));
          });
      }

      function jumpTo(record, summary, turnNo) {
        if (record.status !== 'active' || summary === undefined) return;
        const turn = Number(turnNo);
        if (!Number.isInteger(turn) || turn < 0) return;
        if (typeof props.openSession !== 'function') return;
        const sessionId = summary.id || record.sessionId;
        let opened = false;
        try {
          opened = props.openSession(sessionId) !== false;
        } catch (error) {
          console.warn('[adg-turn-bookmarks] 打开会话失败：', error);
          return;
        }
        // 只有 openSession 真发起后才登记；失败/不支持时绝不留下 10 秒的悬挂 pending。
        if (!opened) return;
        notePendingJump(sessionId, turn);
        // 设置页入口带着 DSH 给的 close：不关弹层就在后面打开会话，定位等于没做。
        if (typeof props.close === 'function') props.close();
        schedulePaint();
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
                          onClick: () => jumpTo(record, summary, record.turns[0]),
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
                        record.turns.map(turnNo => {
                          const note = record.notes && typeof record.notes[String(turnNo)] === 'string'
                            ? record.notes[String(turnNo)]
                            : '';
                          const editingThisNote =
                            noteEdit !== null && noteEdit.sessionId === record.sessionId && noteEdit.turnNo === turnNo;
                          if (editingThisNote) {
                            const noteChars = noteLength(noteDraft.trim());
                            const over = noteChars > MAX_NOTE_LENGTH;
                            return h('span', { key: turnNo, className: 'atb_mgr_chipedit' },
                              h('input', {
                                type: 'text',
                                className: 'atb_mgr_noteinput',
                                value: noteDraft,
                                placeholder: t('notePlaceholder'),
                                'aria-label': t('noteHint'),
                                'aria-invalid': noteError === '' ? undefined : 'true',
                                autoFocus: true,
                                onFocus: event => {
                                  if (typeof event.currentTarget.select === 'function') event.currentTarget.select();
                                },
                                onChange: event => {
                                  setNoteDraft(event.target.value);
                                  if (noteError !== '') setNoteError('');
                                },
                                onKeyDown: event => {
                                  if ((event.nativeEvent && event.nativeEvent.isComposing) || event.keyCode === 229) return;
                                  if (event.key === 'Enter') {
                                    event.preventDefault();
                                    commitNote(record.sessionId, turnNo);
                                  } else if (event.key === 'Escape') {
                                    event.preventDefault();
                                    cancelNoteEdit();
                                  }
                                },
                                onBlur: () => commitNote(record.sessionId, turnNo),
                                onClick: event => event.stopPropagation(),
                              }),
                              h('span', { className: 'atb_mgr_notecount', 'data-over': over ? '1' : '0' },
                                String(noteChars) + '/' + String(MAX_NOTE_LENGTH)),
                              noteError === '' ? null : h('span', { className: 'atb_mgr_noteerr', role: 'alert' }, noteError),
                            );
                          }
                          const noteChildren = note === ''
                            ? turnText(t, turnNo)
                            : [
                                h('span', { key: 'note', className: 'atb_mgr_chipnote' }, note),
                                h('span', { key: 'turn', className: 'atb_mgr_chipturn' }, turnText(t, turnNo)),
                              ];
                          const chipLabel = (note === '' ? '' : note + ' · ') + t('open') + ' · ' + turnText(t, turnNo) + ' · ' + t('noteHint');
                          if (editing) {
                            return h('button', {
                              key: turnNo,
                              type: 'button',
                              className: 'atb_mgr_chip',
                              title: t('remove') + ' · ' + t('noteHint'),
                              'aria-label': t('remove') + ' · ' + turnText(t, turnNo) + ' · ' + t('noteHint'),
                              onClick: () => removeTurn(record.sessionId, turnNo),
                              onContextMenu: event => {
                                event.preventDefault();
                                startNoteEdit(record.sessionId, turnNo, note);
                              },
                            },
                              noteChildren,
                              h('span', { className: 'atb_mgr_chip_x', 'aria-hidden': 'true' }, '×'),
                            );
                          }
                          const preview = record.previews instanceof Map ? record.previews.get(turnNo) : undefined;
                          const chipProps = {
                            key: turnNo,
                            type: 'button',
                            className: 'atb_mgr_chipstatic',
                            title: chipLabel,
                            'aria-label': chipLabel,
                            onClick: () => jumpTo(record, summary, turnNo),
                            onContextMenu: event => {
                              event.preventDefault();
                              startNoteEdit(record.sessionId, turnNo, note);
                            },
                          };
                          if (preview !== undefined) {
                            chipProps.onMouseEnter = event => showTip(event, preview, turnNo);
                            chipProps.onMouseLeave = hideTip;
                            chipProps.onFocus = event => showTip(event, preview, turnNo);
                            chipProps.onBlur = hideTip;
                            // 气泡在场且正是这一轮时，用 aria-describedby 把它挂到 chip：读屏焦点也能播报预览内容。
                            chipProps['aria-describedby'] = tip !== null && tip.turnNo === turnNo ? 'atb-mgr-tip' : undefined;
                          }
                          return h('button', chipProps, noteChildren);
                        }),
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

      const page = h('div', { className: 'atb_mgr' }, children);
      if (tip === null) return page;
      const tipNode = h('div', {
        key: 'atb-tip',
        id: 'atb-mgr-tip',
        className: 'atb_mgr_tip',
        role: 'tooltip',
        style: { position: 'fixed', top: tip.top + 'px', left: tip.left + 'px', width: tip.width + 'px' },
      },
        h('div', { className: 'atb_mgr_tip_prompt' }, tip.prompt),
        tip.response !== '' ? h('div', { className: 'atb_mgr_tip_response' }, tip.response) : null,
      );
      if (typeof document === 'undefined' || createPortal === null) return h(React.Fragment, null, page, tipNode);
      return h(React.Fragment, null, page, createPortal(tipNode, document.body));
    }

    /** main 面板的页面壳：layout 的 .mainPanel 不给滚动/内边距，这里补上（与 Adg 设置同口径）。 */
    function BookmarkManagerPanel(props) {
      return h('div', { className: 'atb_mgr_page' }, h(BookmarkManagerPage, props));
    }

    /** 侧边栏「书签管理」面板的书签图标（与 sidebar.panellist 同 id，DSH 经 sidebar.panel.icon 找它）。 */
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
      ctx.effect(() => {
        styles = addStyles();
        return () => {
          const handle = styles;
          styles = { ensure: () => {}, remove: () => {} };
          handle.remove();
        };
      }, 'adg-turn-bookmarks: styles');
      ctx.effect(() => startBotRail(), 'adg-turn-bookmarks: ds-bot rail');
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

      // 两个入口、一个页面：侧边栏点它 → 同名 main 面板；「更多 → 设置」点它 → settings.section。
      // 图标就是这里注册的组件 —— DSH 的 sidebar.panel.icon 工厂会按 id 回头渲染它。
      // main 面板没有内边距/滚动，所以用 BookmarkManagerPanel 这层壳补上，和 Adg 设置的 as_page 同口径。
      const managerFace = () => ({
        t,
        sessions: ctx.get('sessions'),
        workspaces: ctx.get('workspaces'),
        openSession: sessionId => {
          const workspace = ctx.get('uiWorkspace');
          if (!workspace || typeof workspace.openSession !== 'function') return false;
          workspace.openSession(sessionId);
          return true;
        },
      });

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          { name: 'main', key: SECTION_ID, locale: NS, inject: managerFace },
          BookmarkManagerPanel,
        ),
      );

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: SECTION_ID, order: 5, label: () => t('nav'), locale: NS },
          BookmarkGlyph,
        ),
      );

      ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          { name: 'settings.section', id: SECTION_ID, order: 5, label: () => t('nav') },
          props => h(BookmarkManagerPanel, Object.assign(managerFace(), props)),
        ),
      );

      ctx.slots.inject('settings.section.icon', () =>
        ctx.slots.register(
          { name: 'settings.section.icon', id: SECTION_ID },
          BookmarkGlyph,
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
