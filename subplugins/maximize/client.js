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
 * 全屏态存模块级变量：同一页生命周期内切换会话（overlay 槽重挂载）保持全屏。
 *
 * 文案走 ctx.locale.register/bind('dsh-maximize')，zh: enter=全屏 / exit=退出全屏。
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

      const label = active ? t('exit') : t('enter');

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
              title: label,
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
            zh: { enter: '全屏', exit: '退出全屏' },
            en: { enter: 'Fullscreen', exit: 'Exit fullscreen' },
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
