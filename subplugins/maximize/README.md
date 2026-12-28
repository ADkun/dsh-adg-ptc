# dsh-maximize

DSH 插件：会话页**右侧边缘**的「全屏」悬浮按钮。

平时贴着页面最右侧收成一条细线，不遮挡任何原有按钮；鼠标移到细线上（或用键盘聚焦到它）时，按钮从右边缘滑出，点击进入/退出全屏，鼠标移开自动收回收成细线。全屏时隐藏顶部标题栏、底部输入框，并折叠左侧边栏（退出时还原）；右侧边栏不动。

按钮采用毛玻璃风（半透明深底 + 模糊背景 + 细边框），左圆角、右边贴齐页面边缘，仅保留全屏/退出图标，悬停显示「全屏（也可双击空白处）/ 退出全屏（也可双击空白处）」提示。中英文文案自动跟随 DSH 语言。

## 形态与交互

- **静止**：贴右边缘的一条 5×60 细线，垂直居中；只占 6px 宽，几乎不可见，也不拦截页面其它点击。
- **滑出**：鼠标移到细线 / 键盘 Tab 聚焦时，按钮由右边缘滑出并淡入（左圆角、右边贴齐，无缝隙，避免悬停抖动）。
- **收纳**：鼠标移开、焦点移走后自动缩回细线。
- **双击空白**：在会话正文区的空白处双击也能进出全屏（只是快捷方式，唯一可见入口仍是右缘细线）。只在正文区空白处生效：消息、文字与控件、滚动条、右缘细线以及输入框区都不算，空会话与双击落在文字上（那一下会把文字选中）也不触发；全屏内同样可以双击空白退出。
- **不遮挡**：垂直居中定位在右边缘中段，避开右侧边栏顶部工具栏（分栏 / 全屏 / 收起右侧边栏），也避开右边缘的拖拽手柄。
- **层号是跨包契约**：`.mz-dock` 的 `z-index: 30` 登记在 `tools/check-overlay-layers.mjs` 的 `decor` 带（页内装饰），与 `adg-super-power` 的光晕 30 同层、靠 DOM 顺序分先后。改这个数会被那条机检拦下（同包不同选择器不许同号、不许越出带）。

## 功能

| 项 | 说明 |
|---|---|
| 全屏开关 | 悬停右边缘细线滑出按钮，点击进入/退出全屏 |
| 自动收纳 | 平时收成细线；鼠标移开 / 失焦后收回 |
| 隐藏顶栏 | 隐藏 `header[data-window-drag]`（含对话/轨迹 tabs） |
| 隐藏输入框 | 隐藏 `[data-composer-seat]` 与轨迹页的 `[data-conversation-composer-overlay]` |
| 折叠左栏 | 走 `ctx.layout.toggleSidebar()`，退出时还原进入前状态（原本已折叠则不误展开） |
| 右栏不动 | 右侧边栏开着时按钮仍贴整页最右缘、垂直居中，不压顶部工具栏 |
| 双击空白进出 | 双击正文区空白处也可进出全屏（与按钮、ESC 走同一条进/退全屏路径） |
| ESC 退出 | 按 `ESC` 或再次点击按钮恢复原样 |
| 状态持久 | 同一页切换会话（overlay 槽重挂载）保持全屏态 |

## 安装

本地安装（推荐用于自建 DSH 环境）：

```bash
# 克隆仓库
git clone https://github.com/ADkun/dsh-maximize.git
cd dsh-maximize

# 在 DSH profile 目录下以 bundle 形式安装（以 web profile 为例）
dsh plugin add ./dsh-maximize
# 或通过插件管理器加载 bundle
```

安装后**刷新页面**一次，客户端模块才会注册到 `shell.overlay` 插槽并显示按钮。

## 文件结构

```
dsh-maximize/
├── client.js        # 客户端半边：React 组件注入 shell.overlay 插槽
├── index.js         # 宿主半边：空实现（纯客户端插件）
├── cordis.patch.yml # Loader patch：注册 bundle id/name
├── package.json     # 包元数据，声明 dsh.client 平台 web
├── test/            # 词条生命周期回归测试（不随插件部署）
└── README.md
```

## 开发注意

`client.js` 运行在 DSH ModuleLoader 工厂垫片中，**不能**使用顶层 `import ... from 'react'`（裸说明符在工厂作用域外无法解析）。必须用工厂模式获取 React：

```js
window.__ModuleLoader__.load({
  id: 'dsh-maximize',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useRef, useCallback } = React;
    const h = React.createElement;
    // ...
  },
});
```

悬停/收纳纯用 CSS 实现（`.mz-dock:hover`、`:focus-within` 配合 `pointer-events` 与 `transform`），无需 JS 监听鼠标移动。

中英文词条用一次 `ctx.locale.register('dsh-maximize', { zh: {...}, en: {...} })` 交给 `ctx.effect` 持有，再由 `ctx.locale.bind('dsh-maximize')` 取文案：条目热替换时旧作用域归还词条，新实例才能无冲突地重新注册。改完浏览器半边走 `node --test test`。

## License

MIT
