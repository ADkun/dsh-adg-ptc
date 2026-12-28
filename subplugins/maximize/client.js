/**
 * dsh-maximize — 会话页右侧的「全屏」边缘悬浮按钮。
 *
 * 形态：平时贴着页面最右侧收成一条细线（完全不遮挡任何原有按钮）；
 * 鼠标移到这条线上、或用键盘聚焦到它时，按钮从右边缘滑出，点击进入/退出全屏；
 * 鼠标移开后自动收回成细线。
 *
 * 全屏时隐藏：顶部标题栏（header[data-window-drag]:has(...)）、底部输入框
 * （[data-composer-seat] 与 [data-conversation-composer-overlay]）、
 * 左侧边栏（ctx.layout.toggleSidebar()，并记住进入前展开状态，退出时还原）。
 * 右侧边栏不动 —— 按钮挂在 shell.overlay 覆盖整帧的浮层里，贴整页最右侧边缘。
 *
 * 再点一次按钮或按 ESC 退出全屏，恢复原样。
 * 正文区空白处双击也能进出全屏 —— 与按钮、ESC 走同一条 enter()/exit() 路径。
 * 全屏态存模块级变量：同一页生命周期内切换会话（overlay 槽重挂载）保持全屏。
 *
 * 文案走 ctx.locale.register/bind('dsh-maximize')，zh: enter=全屏 / exit=退出全屏 / enterHint、exitHint=带「也可双击空白处」的悬停提示。
 * 注册交给 ctx.effect 持有：条目热替换时归还词条，新实例才能再次注册。
 *
 * React 从 factory 的 require 拿（client.js 在 ModuleLoader 工厂垫片里执行，
 * 顶层 ESM import 解析不到裸说明符）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-maximize',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useRef, useCallback } = React;
    const h = React.createElement;

    const HIDE_CSS = `
header[data-window-drag]:has(> div[data-conversation-header-leading]) { display: none !important; }
[data-composer-seat], [data-conversation-composer-overlay] { display: none !important; }
`;

    // 边缘停靠样式：静止 = 贴右边缘一条细白光晕线；悬停/聚焦 = 细线隐去、按钮从右边缘滑出。
    // 细线兼作命中区，pointer-events 只落在它上面，不拦截页面其它点击。
    const DOCK_CSS = `
/* 静止态在右边缘保留一条细白光晕线（.mz-line）——这是插件原本的“停靠提示”，要保留。
   按钮的投影（光晕）必须装在会滑动的 .mz-btn 上，随按钮从右边缘滑入；不要挂到静止、没填充的
   .mz-clip 上——那样悬停瞬间会先露出一个空心圆角框，本体才滑进来。
   .mz-clip 只当一个透明裁切窗（宽 60 高 72）：容下按钮可见时的光晕，又在右边缘裁掉探出屏幕的部分，
   既不发生 38px 横向溢出、也不画出任何框。 */
.mz-dock{position:absolute;top:50%;right:0;transform:translateY(-50%);z-index:30;pointer-events:none;width:6px;height:84px}
.mz-line{position:absolute;top:50%;right:0;transform:translateY(-50%);width:5px;height:60px;border-radius:4px 0 0 4px;background:linear-gradient(180deg,rgba(130,135,145,.12),rgba(130,135,145,.55),rgba(130,135,145,.12));box-shadow:-1px 0 8px rgba(0,0,0,.22);pointer-events:auto;transition:opacity .2s ease}
.mz-dock:hover .mz-line,.mz-dock:focus-within .mz-line{opacity:0}
.mz-clip{position:absolute;top:50%;right:0;transform:translateY(-50%);width:60px;height:72px;overflow:hidden;pointer-events:none}
.mz-btn{position:absolute;top:50%;right:0;width:38px;height:38px;display:flex;align-items:center;justify-content:center;padding:0;margin:0;color:var(--dsw-alias-label-primary,#e8e8ea);background:rgba(24,24,28,.82);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.12);border-right:none;border-radius:12px 0 0 12px;box-shadow:-2px 0 16px rgba(0,0,0,.45);cursor:pointer;transform:translate(64px,-50%);opacity:0;pointer-events:none;transition:transform .34s cubic-bezier(.22,.61,.36,1),opacity .22s ease,background .15s ease}
.mz-dock:hover .mz-btn,.mz-dock:focus-within .mz-btn{transform:translate(0,-50%);opacity:1;pointer-events:auto}
.mz-btn:hover{background:rgba(40,40,46,.9)}
.mz-btn:active{background:rgba(54,54,62,.95)}
`;

    // Survive overlay-slot remounts (session switches) within one page lifetime.
    const surfaceState = { active: false, restoreSidebar: false };

    // 正文区空白处双击：落点最近祖先 [data-conversation-region] 必须是 chat（composer / 侧栏 / 顶栏 / 轨迹页
    // 都不在其内），且不能落在可交互元素、文字与媒体、面板自身（.mz-dock）或滚动条上；空会话（region 里
    // 没有 [data-chat-flow]）与双击后带非折叠选区时也不触发。不用 [tabindex] 当判据：ChatView 的 .scroll
    // 带 tabIndex=-1，会把整块正文排掉。
    const INTERACTIVE_SELECTOR = [
      'button', 'a[href]', 'input', 'textarea', 'select', 'option', 'summary', 'label',
      '[contenteditable]:not([contenteditable="false"])',
      '[role="button"]', '[role="link"]', '[role="textbox"]', '[role="menuitem"]', '[role="tab"]',
    ].join(', ');

    const TEXT_AND_MEDIA_SELECTOR = [
      'pre', 'code', 'table', 'img', 'video', 'canvas', 'svg', 'iframe',
      '[data-message-bubble]', '[data-chat-flow-key]', '[data-chat-flow-kind]',
    ].join(', ');

    const NON_BLANK_SELECTOR = `${INTERACTIVE_SELECTOR}, ${TEXT_AND_MEDIA_SELECTOR}, .mz-dock`;

    /** 这次双击算不算「正文区空白处」。纯判定；事件已被别处处理过（defaultPrevented）也不算。 */
    function isBlankDblClick(target, event) {
      if (!target || typeof target.closest !== 'function') return false;
      if (!event || event.defaultPrevented) return false;

      const region = target.closest('[data-conversation-region]');
      if (!region || region.getAttribute('data-conversation-region') !== 'chat') return false;

      if (!region.querySelector('[data-chat-flow]')) return false;   // 空会话（首页 hero）没有消息列
      if (target.closest(NON_BLANK_SELECTOR)) return false;

      const scroller = target.closest('[data-conversation-scroll]');
      if (scroller === target && typeof target.getBoundingClientRect === 'function') {
        const rect = target.getBoundingClientRect();
        const x = event.clientX - rect.left - (target.clientLeft || 0);
        const y = event.clientY - rect.top - (target.clientTop || 0);
        if (x >= target.clientWidth || y >= target.clientHeight) return false;   // 点在滚动条上
      }

      const doc = target.ownerDocument || (typeof document === 'undefined' ? null : document);
      const selection = doc && typeof doc.getSelection === 'function' ? doc.getSelection() : null;
      // 真双击空白处时 Chrome 会把选区拉到最近的词上（实测选过 "\n"，也选过正文里的一个字），
      // 所以只有「选区真的盖住了这次双击的那个点」才算选中了文字。
      if (selection && !selection.isCollapsed && String(selection).trim().length > 0 && selectionCoversPoint(selection, event)) return false;

      return true;
    }

    /** 选区里有没有一块矩形盖住这次双击的点 —— 盖住才说明用户双击的是文字。 */
    function selectionCoversPoint(selection, event) {
      const range = typeof selection.getRangeAt === 'function' && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      const rects = range && typeof range.getClientRects === 'function' ? range.getClientRects() : null;
      if (!rects) return true;
      for (const r of rects) {
        if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) return true;
      }
      return false;
    }

    function MaximizeButton({ ctx, t }) {
      const [active, setActive] = useState(surfaceState.active);
      const restoreSidebarRef = useRef(surfaceState.restoreSidebar);
      const rootRef = useRef(null);

      const getFrame = () =>
        rootRef.current ? rootRef.current.closest('[data-shell-overlay]')?.parentElement ?? null : null;

      const enter = useCallback(() => {
        const frame = getFrame();
        const sidebarCollapsed = frame ? frame.hasAttribute('data-sidebar-collapsed') : true;
        restoreSidebarRef.current = false;
        if (!sidebarCollapsed) {
          try { ctx.layout.toggleSidebar(); restoreSidebarRef.current = true; } catch {}
        }
        surfaceState.active = true;
        surfaceState.restoreSidebar = restoreSidebarRef.current;
        setActive(true);
      }, [ctx]);

      const exit = useCallback(() => {
        if (restoreSidebarRef.current) {
          try { ctx.layout.toggleSidebar(); } catch {}
          restoreSidebarRef.current = false;
        }
        surfaceState.active = false;
        surfaceState.restoreSidebar = false;
        setActive(false);
      }, [ctx]);

      useEffect(() => {
        if (!active) return undefined;
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); exit(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [active, exit]);

      useEffect(() => {
        const onDblClick = (e) => {
          if (!isBlankDblClick(e.target, e)) return;
          if (active) exit(); else enter();
        };
        document.addEventListener('dblclick', onDblClick);
        return () => document.removeEventListener('dblclick', onDblClick);
      }, [active, enter, exit]);

      const label = active ? t('exit') : t('enter');
      const hint = active ? t('exitHint') : t('enterHint');

      return h(
        'div',
        { ref: rootRef, className: 'mz-dock' },
        h('style', null, DOCK_CSS),
        active && h('style', null, HIDE_CSS),
        h('span', { className: 'mz-line', 'aria-hidden': true }),
        h(
          'span',
          { className: 'mz-clip' },
          h(
            'button',
            {
              type: 'button',
              className: 'mz-btn',
              onClick: (e) => {
                if (active) exit(); else enter();
                e.currentTarget.blur();
              },
              title: hint,
              'aria-label': label,
            },
            h(
              'svg',
              { viewBox: '0 0 16 16', width: 17, height: 17, 'aria-hidden': true, style: { display: 'block' } },
              active
                ? h('path', {
                    d: 'M2 6h5V1M14 10H9v5M14 6V1H9M2 10v5h5',
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.6,
                    strokeLinecap: 'round',
                  })
                : h('path', {
                    d: 'M6 1v5H1M10 15v-5h5M10 1v5h5M6 15v-5H1',
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.6,
                    strokeLinecap: 'round',
                  }),
            ),
          ),
        ),
      );
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register('dsh-maximize', {
            zh: {
              enter: '全屏', exit: '退出全屏',
              enterHint: '全屏（也可双击空白处）', exitHint: '退出全屏（也可双击空白处）',
            },
            en: {
              enter: 'Fullscreen', exit: 'Exit fullscreen',
              enterHint: 'Fullscreen (or double-click blank area)',
              exitHint: 'Exit fullscreen (or double-click blank area)',
            },
          }),
          'dsh-maximize: dictionaries',
        );
        const t = ctx.locale.bind('dsh-maximize');
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'dsh-maximize', order: 10 },
            () => h(MaximizeButton, { ctx, t }),
          ),
        );
      },
    };
  },
});
