/**
 * 形状与来源契约：这个包的可装载形状，以及"只靠公开契约"这条红线的机检。
 * 全是文本/结构断言 —— 真机行为在 testing-guide.md 的探针里验。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loaded } from './load-client.mjs';

const { client, spec } = loaded;
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const clientSource = read('client.js');
const hostSource = read('index.mjs');
const patch = read('cordis.patch.yml');
const pkg = JSON.parse(read('package.json'));

test('浏览器半边：工厂 id 与导出面', () => {
  assert.equal(spec.id, 'adg-pinned-sessions');
  assert.equal(client.name, 'adg-pinned-sessions');
  assert.equal(typeof client.apply, 'function');
  assert.equal(typeof client.mount, 'function');
  assert.equal(typeof client.followMembers, 'function');
  assert.equal(typeof client.runningChildCount, 'function');
  assert.equal(typeof client.statusRank, 'function');
  assert.equal(typeof client.relativeTime, 'function');
  assert.deepEqual(client.inject, ['workspaces', 'sessions', 'uiWorkspace', 'uiSession', 'layout', 'locale']);
});

test('宿主半边：只有一行空 apply，不注册任何工具', () => {
  assert.match(hostSource, /export const name = 'adg-pinned-sessions'/);
  assert.match(hostSource, /export function apply\(\) \{\}/);
  for (const banned of ['registerTool', 'tools.register', 'inject = [']) {
    assert.equal(hostSource.includes(banned), false, '宿主半边不该出现 ' + banned);
  }
});

test('三个名字一致：包名 / 行 id / 工厂 id', () => {
  assert.equal(pkg.name, 'adg-pinned-sessions');
  assert.match(patch, /- id: adg-pinned-sessions/);
  assert.match(patch, /name: adg-pinned-sessions/);
  assert.equal(spec.id, pkg.name);
});

test('包形状：client 半边的入口与装载方式', () => {
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.deepEqual(pkg.dsh.client, { platform: 'web', immediately: true, inject: [] });
  assert.ok(pkg.files.includes('client.js'));
  assert.ok(pkg.files.includes('cordis.patch.yml'));
});

test('只靠公开 DOM 契约：不写盘符路径、不 require、不按类名哈希、不用 !important', () => {
  assert.equal(/[A-Za-z]:\\/.test(clientSource), false, 'client.js 不得出现本机盘符路径');
  assert.equal(/require\(/.test(clientSource), false, 'client.js 不得 require 任何模块');
  assert.equal(clientSource.includes('[class*='), false, '禁止按类名片段选元素（类名是构建期哈希）');
  assert.equal(clientSource.includes('!important'), false, '样式不得靠 !important 压 dsh');
  for (const contract of ['[data-sidebar-list-area]', '[data-row-key^="workspace:"]', '[role="tree"]']) {
    assert.ok(clientSource.includes(contract), '必须靠公开契约定位：' + contract);
  }
});

test('颜色只走主题变量，样式里没有常量色值', () => {
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(clientSource), false, '样式里不得出现常量色值');
  assert.ok(clientSource.includes('var(--dsw-alias-interactive-bg-hover)'));
  assert.ok(clientSource.includes('var(--dsw-radius-md'));
  assert.ok(clientSource.includes('var(--dsw-alias-hovercard-bg'), '浮窗用 dsh 自己那张悬停卡片的底色令牌');
});

test('标记属性与类前缀：只碰自己的节点', () => {
  for (const marker of ['data-adg-follow-group', 'data-adg-follow-row', 'data-adg-follow-tip']) {
    assert.ok(clientSource.includes(marker), '缺标记属性 ' + marker);
  }
  const classes = [...clientSource.matchAll(/adg-ps-[a-z-]+/g)].map(match => match[0]);
  assert.ok(classes.length > 0);
  for (const name of classes) assert.match(name, /^adg-ps-/);
});

test('本插件不注册槽：没有 ctx.slots', () => {
  assert.equal(clientSource.includes('ctx.slots'), false);
});
test('悬停浮窗：挂在 body 上、只往行的右边长、不抢指针事件、不用原生 title', () => {
  assert.match(clientSource, /\.adg-ps-tip\{[^}]*position:fixed/);
  assert.match(clientSource, /\.adg-ps-tip\{[^}]*pointer-events:none/);
  assert.match(clientSource, /\.adg-ps-tip\{[^}]*z-index:100/);
  assert.match(clientSource, /\.adg-ps-tip\[data-show="true"\]\{display:flex/);
  assert.match(clientSource, /@keyframes adg-ps-tip-in\{from\{opacity:0\}/, '出场只淡入（100ms，与原生卡片的 fade 同拍）');
  assert.ok(
    clientSource.includes('(doc.body || doc.documentElement).appendChild(tip)'),
    '浮窗必须挂在 body 上：放进会话树会被侧边栏的滚动容器裁掉',
  );
  assert.ok(
    clientSource.includes('rect.right + TIP_GAP'),
    '浮窗的左边缘只能落在行的右边缘之外 —— 一个会话标题都不许压住',
  );
  assert.ok(
    clientSource.includes('Math.min(244, room)'),
    '右边放不下时收窄换行，不许往左翻（往左翻就会压住侧边栏）',
  );
  assert.equal(
    clientSource.includes("setAttribute('title'"),
    false,
    '不得再用原生 title 提示：与浮窗二选一，两个一起会叠成两个提示',
  );
  assert.ok(clientSource.includes('if (tip !== null) {'), '卸载要摘掉浮窗节点');
});
test('浮窗的稳定性契约：滚动只重锚不收起、点行不弹卡、换语言即重画、样式按引用计数回收', () => {
  assert.ok(clientSource.includes('realignTip'), '滚动 / 缩放时要按自己的行键（data-adg-key）把卡片重新锚定，而不是直接收起');
  assert.equal(
    /addEventListener\('scroll',\s*hideTip/.test(clientSource),
    false,
    '滚动不许直接 hideTip：正文流式输出时一直在滚，卡片会在用户没看完时消失',
  );
  assert.ok(
    clientSource.includes('byPointer') && clientSource.includes("if (!byPointer) showTip(element)"),
    '点行时浏览器会把焦点给行，focus 里必须按输入模态判一次，否则每次点行都弹卡',
  );
  assert.ok(
    clientSource.includes('watch(locale)'),
    '文案是 read() 时按当前语言取的，换语言必须订阅 locale 才会立刻重画',
  );
  assert.ok(
    clientSource.includes('styleOwners'),
    '两个实例同时活着时，先卸载的那个不许把共享 <style> 带走（引用计数）',
  );
  assert.ok(clientSource.includes('styles.ensure()'), '样式被别的副本带走后，下一轮 refresh 要补回来');
});

test('浮窗文字只用悬停卡片那一族令牌（底色是深色的，正文标签族在浅色主题下读不出来）', () => {
  // 底色两种主题都是 --dsw-alias-hovercard-bg（深色），而 --dsw-alias-label-primary 在浅色主题里
  // 是近黑（对比度 1.4:1）。原生悬停卡片用的是 hovercard-label-* 那一族，这里必须跟它同源。
  assert.match(clientSource, /\.adg-ps-tip\{[^}]*color:var\(--dsw-alias-hovercard-label-primary/, '标题用 hovercard-label-primary');
  assert.match(clientSource, /\.adg-ps-tip-ws\{[^}]*var\(--dsw-alias-hovercard-label-secondary/, '工作区名用 hovercard-label-secondary');
  assert.match(clientSource, /\.adg-ps-tip-path\{[^}]*var\(--dsw-alias-hovercard-label-tertiary/, '路径用 hovercard-label-tertiary');
});

test('行首状态指示：转环 / 圆点与原生同一套几何，颜色只走 state 令牌', () => {
  // 几何：原生是 14px 的 24 视框双圆（轨道 + 12/150 的弧），圆点是 10px 框里 60% 的实心圆。
  assert.ok(clientSource.includes("svg.setAttribute('viewBox', '0 0 24 24')"), '转环用原生那个 24 视框');
  assert.match(clientSource, /stroke-dasharray:12 150/, '弧的初始 dasharray 与原生相同');
  assert.match(clientSource, /animation:adg-ps-spin 1\.5s linear infinite/, '转环 1.5s 一圈');
  assert.match(clientSource, /\.adg-ps-dot\{[^}]*width:10px;height:10px/, '圆点 10px');
  assert.match(clientSource, /\.adg-ps-dot::after\{[^}]*inset:20%/, '实心圆占 60%');
  // 颜色只准走 state 令牌（不许写死色值）。
  assert.ok(clientSource.includes('--dsw-alias-state-success-primary'), '已完成走 success 令牌');
  assert.ok(clientSource.includes('--dsw-alias-state-warn-primary'), '待处理走 warn 令牌');
  // 无障碍与降级：指示器本身 aria-hidden（行上 aria-label 已经把状态念出来），并尊重减少动效。
  assert.match(clientSource, /dot\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(clientSource, /svg\.setAttribute\('aria-hidden', 'true'\)/);
  assert.ok(clientSource.includes('prefers-reduced-motion'), '减少动效时不转');
});

test('图钉：悬停才露出，置顶行上是取消置顶、只因状态进来的行上是置顶', () => {
  assert.match(clientSource, /\.adg-ps-pin\{[^}]*display:none/, '静止不显示：只在悬停 / 键盘聚焦时露出来');
  assert.match(
    clientSource,
    /\.adg-ps-row:hover \.adg-ps-pin[^{]*\{display:inline-flex\}/,
    '悬停行时露出那颗图钉',
  );
  // 时间让位必须带 :has(.adg-ps-pin) 守卫：权限不给按钮的那一行，悬停后时间不许凭空消失
  // （否则右侧只剩一个空洞，而原生行在"没有那颗按钮"时是留着时间的）。
  assert.match(
    clientSource,
    /\.adg-ps-row:hover:has\(\.adg-ps-pin\) \.adg-ps-resting[^{]*\{display:none\}/,
    '悬停时把右侧那条静止带（标签 / 时间 / 常显钉）让给按钮 —— 但那行真有按钮时才算',
  );
  assert.equal(
    /\.adg-ps-row:hover \.adg-ps-resting\{/.test(clientSource),
    false,
    '不许无条件藏静止带',
  );
  // 方向必须从字形上看得出来：原生是「已置顶→实心钉、可置顶→空心钉」。
  assert.ok(
    clientSource.includes("action === ACTION_UNPIN ? ICON_PIN_FILL : ICON_PIN_OUTLINE"),
    '两个方向的图钉用两个字形（实心 / 空心），与原生 PinSession 一致',
  );
  // 置顶行另有一颗静止常显的钉：没有它，「钉住了」与「它又有状态了」在界面上分不开。
  assert.ok(clientSource.includes("marked.className = 'adg-ps-pinned'"), '置顶行有一颗常显的图钉标记');
  assert.ok(clientSource.includes("marked.setAttribute('role', 'img')"), '那颗标记对读屏器是一个图，不是一个装饰');
  // 触屏：只藏时间，待处理标签留着（与原生 Rows.module.css 的 hover:none 分支同款）。
  assert.match(clientSource, /\.adg-ps-row:has\(\.adg-ps-pin\) \.adg-ps-time,/, '触屏只藏时间');
  assert.equal(
    /\.adg-ps-row:has\(\.adg-ps-pin\) \.adg-ps-badge/.test(clientSource),
    false,
    '触屏不许把待处理标签一起藏掉',
  );
  // 写失败的回应：错误色 + 行上的失败态属性（dsh 没有对插件开放的 toast 服务）。
  assert.ok(clientSource.includes("setAttribute('data-adg-pin-failed'"), '写失败时行上有可见的失败态');
  assert.match(clientSource, /Promise\.resolve\(call\)\.catch\(/, '被宿主拒掉时接住它，不许把异常冒到事件循环外');
  // 两个方向都走原生那一对动作，且只有这两处写入口。
  assert.ok(clientSource.includes("const ACTION_PIN = 'workspace/pinSession'"));
  assert.ok(clientSource.includes("const ACTION_UNPIN = 'workspace/unpinSession'"));
  assert.match(clientSource, /action === ACTION_UNPIN \? uiWorkspace\.unpinSession\(id\) : uiWorkspace\.pinSession\(id\)/,
    '置顶与取消置顶各走各的原生方法，不许自己拼动作名');
  assert.ok(clientSource.includes('markFailed(hostElement)'), '写失败时把那一行交给失败态处理');
  assert.ok(clientSource.includes("button.setAttribute('data-action', action)"), '按钮上记着自己这次是哪个动作');
  assert.ok(clientSource.includes("t(action === ACTION_UNPIN ? 'menu.unpinSession' : 'menu.pinSession')"),
    '按钮文案用 dsh 自己的词表（八语言都在），不自造');
  assert.ok(clientSource.includes("button.addEventListener('click'"), '必须是按钮，不是再点一次行');
  assert.ok(clientSource.includes("if (event.target !== element) return"), '焦点在按钮上时，行不许把 Enter/Space 当成"打开会话"');
  assert.equal(
    clientSource.includes("button.addEventListener('keydown'"),
    false,
    '按钮不自己截 keydown：全截会把 Ctrl+K 这类全局快捷键掐死，行上的 target 判定已经放行',
  );
  // 权限：与原生 PinSession 走同一个入口（uiSession.whenAccess），资源是 **session** 不是 workspace，
  // 且两个方向各问各的动作名。
  assert.ok(
    clientSource.includes("face.whenAccess(sessionId, action, () =>"),
    '权限判据必须是 uiSession.whenAccess(sessionId, action, …)：workspace 资源上永远没有这两条动作',
  );
  assert.equal(
    /remoteAccess\.source\(|source\('workspace'/.test(clientSource),
    false,
    '不自己去 remoteAccess.source 查资源（那是资源 kind 拥有者的入口，且 kind 会判错）',
  );
  assert.ok(clientSource.includes('pinAllowed'), '拿不到 whenAccess 时按本机放开；没授权就不建按钮');
});

test('关注：组名 / 草稿 / 新会话前缀走自己的八语言词表，成员与图钉方向照旧', () => {
  assert.ok(clientSource.includes("const LOCALE_NS = 'adg-pinned-sessions'"));
  // 八种语言都要有（dsh 自己的词表就是八份），否则回退链会落到 en，中文用户切到日文会看到英文。
  for (const [locale, word, draft, newPrefix] of [
    ['zh', '关注', '草稿', '新-'], ['en', 'Following', 'Draft', 'New-'], ['ja', 'フォロー中', '下書き', '新規-'], ['es', 'Siguiendo', 'Borrador', 'Nuevo-'],
    ['fr', 'Suivi', 'Brouillon', 'Nouveau-'], ['de', 'Gefolgt', 'Entwurf', 'Neu-'], ['ru', 'Отслеживаемые', 'Черновик', 'Новый-'], ['pt', 'Seguindo', 'Rascunho', 'Novo-'],
  ]) {
    const line = clientSource.split('\n').find(text => text.trim().startsWith(locale + ': {'));
    assert.ok(line, '词表缺 ' + locale);
    assert.ok(line.includes("group: '" + word + "'"), locale + ' 的组名');
    assert.ok(line.includes("draft: '" + draft + "'"), locale + ' 的 draft 必须是 ' + draft);
    assert.ok(line.includes("newPrefix: '" + newPrefix + "'"), locale + ' 的 newPrefix 必须是 ' + newPrefix);
  }
  assert.equal((clientSource.match(/\bdraft: '[^']*'/g) || []).length, 8, 'draft 词条恰好八语言');
  assert.equal((clientSource.match(/\bnewPrefix: '[^']*'/g) || []).length, 8, 'newPrefix 词条恰好八语言');
  assert.ok(clientSource.includes("own('draft')") && clientSource.includes("own('newPrefix')"), '两个新词条经自己的 locale.bind 取');
  assert.ok(clientSource.includes('locale.register(LOCALE_NS, DICT)'), '组名自己注册，不往 dsh 的词表里塞');
  assert.ok(clientSource.includes('group: ownGroup(),'), '组头文案取自己的词表');
  // 两实例并存时重复注册会抛（locale 对同 ns+locale 抛 already has locale）：那才退回 dsh 的 row.pinned。
  assert.ok(clientSource.includes("ownGroup = () => t('row.pinned')"), '重复注册失败时退回 dsh 词表兜底');
  assert.match(clientSource, /try \{\s*return locale\.register\(LOCALE_NS, DICT\)/, '注册要接住重复注册的异常');
  // 组与行的内部标识、折叠键都跟着改名：旧的「pinned」只留在包名与类前缀里。
  assert.ok(clientSource.includes("const GROUP_ROW_KEY = 'workspace:adg-following'"));
  assert.ok(clientSource.includes("const COLLAPSED_KEY = 'adg.following.collapsed'"));
  assert.ok(clientSource.includes('applyOrder(followMembers(list, snapshot, statuses, retained, drafts), readOrder())'), 'read() 把同一份草稿 Map 交给 followMembers，再在默认顺序上叠本地显式顺序');
  assert.match(clientSource, /const action = row\.pinned \? ACTION_UNPIN : ACTION_PIN/);
});

test('自己的行键不叫 data-row-key：dsh 的 AnimatedRows 会把它当自己的行复制出去', () => {
  // AnimatedRows.readPositions() 用 querySelectorAll('[data-row-key]') 建 FLIP 位置表，凡是
  // 不在它这次渲染集合里的键，它会把节点克隆一份当「离场覆盖层」淡出；我们的组永远不在
  // 那个集合里，用同名属性就会被整块复制（真装配才看得见，所以用文本契约钉住）。
  assert.ok(clientSource.includes("const KEY_ATTR = 'data-adg-key'"));
  assert.ok(clientSource.includes('element.setAttribute(KEY_ATTR, SESSION_PREFIX + row.id)'), '行的键用自己的属性');
  assert.ok(clientSource.includes('head.setAttribute(KEY_ATTR, GROUP_ROW_KEY)'), '组头的键用自己的属性');
  assert.equal(
    clientSource.includes("setAttribute('data-row-key'"),
    false,
    '一个自己的节点都不许写 data-row-key',
  );
  // 但找原生行仍然只认 dsh 的公开属性（那是我们唯一的锚点）。
  assert.ok(clientSource.includes('[data-sidebar-list-area] [data-row-key^="workspace:"]'), '锚点仍用原生的 data-row-key');
});

test('浮窗延迟与原生同拍（800ms），键盘用户仍立刻看到', () => {
  assert.ok(clientSource.includes('const TIP_DELAY_MS = 800'), '延迟与原生 HoverCard 的 openDelayMs 一致');
  assert.equal(clientSource.includes('const TIP_DELAY_MS = 160'), false, '不再比原生快五倍');
});

test('折叠在存储不可用时仍然有效（内存兜底），组头到第一行也补上那 2px', () => {
  assert.ok(clientSource.includes('let collapsedMemory = null'), '折叠态有一份内存副本');
  assert.ok(clientSource.includes('collapsedMemory = collapsed;'), '写失败也先改内存值，点组头不许当场没反应');
  assert.ok(clientSource.includes('.adg-ps-rows{margin-top:2px}'), '原生 .groupSection > * + * 管的那 2px 由我们补');
});

test('样式与回收的细目：hover 底色门控在 hover:hover 里、时间与原生同值 -1px、组带自己的实例记号、关注组整体淡色圆角外框', () => {
  // 触屏没有真 hover：不门控的话点一下就会把那一行「粘」成 hover 底色（原生在 @media (hover:hover) 里）。
  assert.match(clientSource, /@media \(hover:hover\)\{\.adg-ps-head:hover,\.adg-ps-row:hover\{/);
  assert.match(clientSource, /\.adg-ps-row\[aria-selected="true"\]\{background-color/);
  // 原生 .time 有 margin-inline-end:-1px；少了它右侧时间比原生靠右 1px。
  assert.match(clientSource, /\.adg-ps-time\{margin-inline-end:-1px\}/);
  // 卸载只收自己那一份：组上带实例记号，别的实例（HMR / 探针）还在用就不许连带摘掉。
  assert.match(clientSource, /data-adg-follow-owner/);
  assert.match(clientSource, /querySelectorAll\('\[data-adg-follow-owner="' \+ owner \+ '"\]'\)/);
  // 记号必须是全局唯一的：两份模块副本各有自己的自增计数器，撞号就等于「先卸载的摘掉幸存者的组」。
  assert.ok(clientSource.includes('randomUUID'), '实例记号要么用 randomUUID，要么用时间戳 + 随机串');
  assert.equal(/mountSeq/.test(clientSource), false, '不许再用模块级自增计数器当实例记号');
  // 关注组是一张淡色圆角卡片：外框走 border-l2、圆角走 radius-lg、内边距 4 —— 缺一项就不是「整体括起来」的卡片。
  assert.match(clientSource, /\.adg-ps-group\{[^}]*border:1px solid var\(--dsw-alias-border-l2\)/, '关注组套一圈淡色外框（border-l2，与设置卡同档）');
  assert.match(clientSource, /\.adg-ps-group\{[^}]*border-radius:var\(--dsw-radius-lg/, '外框用大圆角，与行 12 圆角同心');
  assert.match(clientSource, /\.adg-ps-group\{[^}]*padding:4px/, '外框留 4px 内边距，行不贴边');
});

test('标记未读：只是最低优先级的手动指示（蓝点令牌不变），来源仍是本地两份集合（自己 + dsm 只读镜像）', () => {
  // 面板自己的一份存储 + dsh-sessions-manager 的一份（只读镜像），两份并起来决定蓝点。
  assert.ok(clientSource.includes("const UNREAD_KEY = 'adg.following.unread'"), '面板自有未读集合的键');
  assert.ok(clientSource.includes("const DSM_UNREAD_KEY = 'dsm-manual-unread-v1'"), 'dsm 未读集合的键（只读镜像）');
  assert.ok(clientSource.includes('const readUnreadIds = () =>'), '两份集合并起来读');
  assert.match(
    clientSource,
    /\.adg-ps-dot\[data-state="unread"\]\{color:var\(--dsw-alias-state-business-primary\)\}/,
    '蓝点用 business 令牌（与 dsm 同色），不写死色值',
  );
  // 行首最终档位只在 read() 算一次：真实状态 > 草稿 > 手动未读。蓝点不再压过任何更高指示。
  assert.ok(clientSource.includes("if (indicator === null && row.draft) indicator = { state: 'draft', label: own('draft') };"), '状态之后是草稿');
  assert.ok(clientSource.includes("else if (indicator === null && isUnread) indicator = { state: 'unread', label: own('unread') };"), '草稿之后才是手动未读蓝点');
  assert.equal(/if \(row\.unread\) slot\.appendChild/.test(clientSource), false, '手动未读不再单独抢行首图标');
  assert.ok(clientSource.includes("else if (row.status === 'warning' || row.status === 'done' || row.status === 'unread') slot.appendChild(makeDot(doc, row.status));"), 'buildRow 只按最终 row.status 画点');
  assert.ok(clientSource.includes("unreadLabel: isUnread && indicator.state !== 'unread' ? own('unread') : null,"), '未读被更高图标盖住时仍保留 aria 补充，蓝点已显示时不重复');
  assert.ok(clientSource.includes('if (row.unreadLabel) spoken.push(row.unreadLabel);'), '未读补充进读屏 aria-label');
  assert.ok(clientSource.includes('row.unread ? labels.markRead() : labels.markUnread()'), 'unread 布尔仍只驱动菜单的已读 / 未读');
});

test('右键菜单：标记已读/未读 · 重命名 · 复制 Session ID 各走真入口，自建浮层挂 body，卸载回收（上移 / 下移与材质见另两条用例）', () => {
  // 自建 role=menu 浮层（注入行没有 React fiber，原生 portal 菜单挂不上），固定定位避免被滚动容器裁掉。
  assert.ok(clientSource.includes("panel.setAttribute('role', 'menu')"), '菜单走 role=menu');
  assert.ok(clientSource.includes("panel.setAttribute('data-adg-follow-menu', '')"), '菜单带自己的标记属性');
  assert.match(clientSource, /\.adg-ps-menu\{position:fixed/, '菜单 fixed 挂在 body 上');
  assert.ok(clientSource.includes('(doc.body || doc.documentElement).appendChild(panel)'), '菜单挂在 body 上');
  // 三个动作：标记（读/未读切换，文案现取当前语言）、重命名、复制。
  assert.ok(clientSource.includes('row.unread ? labels.markRead() : labels.markUnread()'), '标记项按当前状态显示已读 / 未读');
  assert.ok(clientSource.includes('labels.rename()'), '重命名项');
  assert.ok(clientSource.includes('labels.copyId()'), '复制 Session ID 项');
  // 标记：先清净自己那份再清净 dsm 那份（优先点它的原生蓝点，否则删存储）。
  assert.ok(clientSource.includes('function setUnread(id, next)'), '标记未读走 setUnread');
  assert.ok(clientSource.includes('clearDsmUnread(id)'), '取消标记时联动清 dsm 的那份');
  assert.ok(clientSource.includes("nativeRow.querySelector('[data-dsm-dot]')"), '优先点 dsm 自己的蓝点（走它的开关，缓存/存储/重绘一致）');
  // 重命名：与原生 RenameForm 同一条 sessions.using 路径。
  assert.ok(clientSource.includes("sessions.using(id, { source: 'workspaceOperation' }"), '重命名走宿主 sessions.using（与原生改名同路）');
  assert.ok(clientSource.includes('ref.binding.session.rename(title)'), '改名落到会话绑定上');
  // 复制：剪贴板。
  assert.ok(clientSource.includes('navigator.clipboard.writeText'), '复制 Session ID 走剪贴板');
  // 文案：标记/未读来自自己的词表，其余复用 dsh 的 workspace 词表。
  assert.ok(clientSource.includes("markRead: () => own('markRead')"), '标记已读文案来自自己的八语言词表');
  assert.ok(clientSource.includes("rename: () => t('rename')"), '重命名复用 dsh 词表的 rename');
  assert.ok(clientSource.includes("copyId: () => t('menu.sessionId')"), '复制复用 dsh 词表的 menu.sessionId');
  // 卸载回收：菜单、弹窗、气泡都不留在宿主 DOM 上。
  assert.ok(clientSource.includes('closeMenu();') && clientSource.includes('closeRename();'), 'dispose 关掉菜单与弹窗');
  assert.ok(clientSource.includes("data-adg-follow-modal"), '弹窗带回收标记');
});

test('拖动排序：本地顺序键、纯函数 applyOrder 与上移 / 下移菜单项', () => {
  assert.ok(clientSource.includes("const ORDER_KEY = 'adg.following.order'"), '本地顺序存 adg.following.order（纯界面偏好）');
  assert.ok(clientSource.includes('function applyOrder(members, order)'), '重排是纯函数 applyOrder');
  assert.ok(clientSource.includes('exports.applyOrder = applyOrder'), 'applyOrder 导出，便于单测');
  assert.ok(clientSource.includes('applyOrder(followMembers(list, snapshot, statuses, retained, drafts), readOrder())'), 'read() 把本地顺序叠在默认顺序上');
  // 行可拖动、拖动中带标记、dragover 实时搬动、dragend 落本地。
  assert.ok(clientSource.includes("element.setAttribute('draggable', 'true')"), '行可拖动');
  assert.ok(clientSource.includes("element.setAttribute('data-adg-dragging', '')"), '拖动中的行有标记（淡出反馈）');
  assert.ok(clientSource.includes("rowsBox.addEventListener('dragover'"), 'dragover 里实时搬动 DOM');
  assert.ok(clientSource.includes("addEventListener('dragend'"), 'dragend 落本地并重画');
  assert.ok(clientSource.includes("rowsBox.addEventListener('drop'"), 'drop 阻止默认行为');
  // 菜单里的上移 / 下移，各走 reorderVisible；边界行用 aria-disabled 置灰（仍可聚焦）。
  assert.ok(clientSource.includes('labels.moveUp()') && clientSource.includes('labels.moveDown()'), '菜单有上移 / 下移两项');
  assert.ok(clientSource.includes('reorderVisible(row.id, -1)') && clientSource.includes('reorderVisible(row.id, 1)'), '上移下移各挪一格');
  assert.ok(clientSource.includes("item.setAttribute('aria-disabled', 'true')"), '禁用项走 aria-disabled（仍可聚焦）');
  assert.ok(clientSource.includes("moveUp: () => own('moveUp')"), '上移文案来自自己的八语言词表');
  assert.ok(clientSource.includes("moveDown: () => own('moveDown')"));
});

test('右键菜单材质：与原生菜单同源（菜单面填充 + 背景模糊 + 面板投影），并叠 80% 不透明度', () => {
  // 原生菜单面是半透明玻璃：底色 --dsw-menu-surface-fill、背景模糊 --dsw-menu-backdrop-filter、投影 --dsw-elevation-panel。
  assert.match(clientSource, /\.adg-ps-menu\{[^}]*background:var\(--dsw-menu-surface-fill/, '菜单底用原生的 --dsw-menu-surface-fill（不再是实心 bg-overlay）');
  assert.match(clientSource, /\.adg-ps-menu\{[^}]*backdrop-filter:var\(--dsw-menu-backdrop-filter/, '背景模糊与原生同源');
  assert.match(clientSource, /\.adg-ps-menu\{[^}]*box-shadow:var\(--dsw-elevation-panel/, '投影用原生的 elevation-panel');
  assert.match(clientSource, /\.adg-ps-menu\{[^}]*opacity:\.8/, '整体叠 80% 不透明的半透效果');
  // 兜底仍在（surface-fill 缺失时退回 bg-overlay）：只要求不是「拿 bg-overlay 当唯一底色」。
  assert.equal(/\.adg-ps-menu\{[^}]*background:var\(--dsw-alias-bg-overlay\)[;}]/.test(clientSource), false, '菜单底色不再直接用实心 bg-overlay');
});

test('右键「定位」：只靠公开 DOM 契约把会话在原工作区滚出来并高亮，绝不打开会话', () => {
  assert.ok(clientSource.includes('labels.locate()'), '菜单里有定位项');
  assert.ok(clientSource.includes("locate: () => own('locate')"), '定位文案来自自有八语言词表');
  assert.ok(clientSource.includes("locateFailed: () => own('locateFailed')"), '定位失败有 toast 文案');
  assert.ok(clientSource.includes('exports.revealGroupPath = revealGroupPath'), '展开路径由纯函数 revealGroupPath 给出并导出供单测');
  assert.ok(clientSource.includes('async function locateSession'), '定位逻辑由 locateSession 承担');
  assert.ok(clientSource.includes('locate: locateSession'), 'locateSession 接到 mount 的 locate 回调');
  assert.ok(clientSource.includes("element.setAttribute('data-adg-reveal', '')"), '高亮用自有属性 data-adg-reveal（不写 data-row-key）');
  assert.ok(clientSource.includes('scrollIntoView'), '滚到那一行');
  assert.ok(clientSource.includes("'overflow:'"), '行数水位线挡着时点分组自己的「显示更多」');
  assert.ok(clientSource.includes('[data-sidebar-list-area]'), '定位只认公开契约做锚');
  assert.equal((clientSource.match(/locate: '/g) || []).length, 8, '八语言都要有 locate 文案');
  assert.equal((clientSource.match(/locateFailed: '/g) || []).length, 8, '八语言都要有 locateFailed 文案');
  // 定位是只读动作：locateSession 体内不许打开会话。
  const start = clientSource.indexOf('async function locateSession');
  const end = clientSource.indexOf('view = mount({', start);
  const body = clientSource.slice(start, end);
  assert.equal(body.includes('openSession'), false, '定位不许打开会话（点行才是打开）');
  assert.equal(body.includes('setAttribute(\'data-row-key\''), false, '不许往宿主行上写 data-row-key');
});

test('草稿：只读 conversation 键的 JSON.draft 汇成 Map 交给 followMembers，DRAFT_RANK=4 / RETAINED_RANK=5，read() 每轮重读', () => {
  assert.ok(clientSource.includes("const DRAFT_KEY_PREFIX = 'dsh.conversation.'"), '宿主 conversation 键前缀');
  assert.ok(clientSource.includes('const DRAFT_RANK = 4;'), '只有草稿的活跃行第 4 档');
  assert.ok(clientSource.includes('const RETAINED_RANK = 5;'), '点开暂留顺延到第 5 档');
  assert.ok(clientSource.includes('function followMembers(list, snapshot, statuses, retainedId, drafts = new Map())'), '第五参 defaults 到空 Map，旧调用兼容');
  assert.ok(clientSource.includes("const DRAFT_RANK = 4;") && clientSource.includes("if (!summary || (summary.blank === true && !draftMap.has(id)) || summary.origin === 'subagent') return null;"), 'blank 只在没有草稿键时剔除；归档和子代理仍先拦');
  for (const field of ['draft: draftMap.has(id),', "draftText: draftMap.get(id) || '',", 'blank: summary.blank === true,']) {
    assert.ok(clientSource.includes(field), 'rowOf 缺字段 ' + field);
  }
  // statusRank 的导出行为不变（仅真实状态）；草稿档只活在本文件 followMembers 的本地 rank 里。
  assert.equal(/function statusRank\(status\) \{[^}]*DRAFT_RANK/.test(clientSource), false, 'statusRank 不把草稿伪装成真实状态');
  assert.ok(clientSource.includes('const rank = statusTier !== null ? statusTier : draftMap.has(id) ? DRAFT_RANK : id === keep ? RETAINED_RANK : null;'), '活跃段档位：状态 > 草稿 > 暂留');
  assert.ok(clientSource.includes('const rank = statusTier !== null ? statusTier : draftMap.has(keep) ? DRAFT_RANK : RETAINED_RANK;'), '暂留不在 ids 的回退路径也用同一套档位');

  const helperStart = clientSource.indexOf('function readDrafts(ids)');
  const helperEnd = clientSource.indexOf('function readCollapsed()', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, '必须有唯一的 readDrafts helper');
  const helper = clientSource.slice(helperStart, helperEnd);
  assert.ok(helper.includes('JSON.parse(raw)'), '解析宿主会话记录 JSON');
  assert.ok(helper.includes("typeof draft === 'string'"), '兼容旧版字符串草稿');
  assert.ok(helper.includes("typeof draft.text === 'string'"), '快照对象读 text');
  assert.ok(helper.includes('Array.isArray(draft.quotes) && draft.quotes.length > 0'), '快照对象 quotes 为非空数组才算');
  assert.ok(helper.includes("if (text.trim() === '' && !quotes) continue;"), '空白文本 / 仅附件 / 仅引用字段不算草稿');
  assert.ok(helper.includes("drafts.set(id, text.replace(/\\s+/g, ' ').trim());"), '展示文本折叠所有空白再 trim');
  assert.equal(/setItem\(|removeItem\(/.test(helper), false, 'readDrafts 只读：没有写 / 删 / 清 conversation 键');
  assert.ok(helper.includes('store.getItem(DRAFT_KEY_PREFIX + id)'), '键严格是 dsh.conversation.<sessionId>');
  for (const part of [
    'for (const raw of (snapshot && snapshot.pinnedSessionIds) || []) candidates.add(String(raw));',
    'const listed = list ? (list.ids || Object.keys(list.byId || {})) : [];',
    'for (const raw of listed) candidates.add(String(raw));',
    'if (retained !== null) candidates.add(retained);',
    'const drafts = readDrafts(candidates);',
    'applyOrder(followMembers(list, snapshot, statuses, retained, drafts), readOrder())',
  ]) assert.ok(clientSource.includes(part), 'read() 的候选并集 / 同一份 Map / 调用缺少：' + part);
  assert.equal((clientSource.match(/readDrafts\(/g) || []).length, 2, 'readDrafts 只有定义与 read() 里一次调用');
  // 跨标签 storage：保留旧的四个键，另接受 null(clear) 与任何 dsh.conversation. 前缀键。
  const storageStart = clientSource.indexOf('const onStorage = event => {');
  const storageEnd = clientSource.indexOf("window.addEventListener('storage', onStorage)", storageStart);
  const storage = clientSource.slice(storageStart, storageEnd);
  assert.ok(storage.includes('key === COLLAPSED_KEY || key === UNREAD_KEY || key === DSM_UNREAD_KEY || key === ORDER_KEY'), '原有界面偏好键通知照旧');
  assert.ok(storage.includes("key === null || (typeof key === 'string' && key.indexOf(DRAFT_KEY_PREFIX) === 0)"), 'storage.clear 与草稿键前缀都会刷新');
});

test('草稿铅笔与行首单图标：自绘 14px SVG、只走 tertiary 变量，read() 定最终档位，buildRow 只看 row.status', () => {
  const iconStart = clientSource.indexOf('function makeDraftIcon(doc)');
  const iconEnd = clientSource.indexOf('function buildRow(row)', iconStart);
  assert.ok(iconStart >= 0 && iconEnd > iconStart, '必须定义 makeDraftIcon');
  const icon = clientSource.slice(iconStart, iconEnd);
  for (const part of [
    "doc.createElementNS(SVG_NS, 'svg')",
    "svg.setAttribute('class', 'adg-ps-draft-svg')",
    "svg.setAttribute('width', '14')",
    "svg.setAttribute('height', '14')",
    "svg.setAttribute('viewBox', '0 0 24 24')",
    "svg.setAttribute('fill', 'none')",
    "svg.setAttribute('stroke', 'currentColor')",
    "svg.setAttribute('stroke-width', '2')",
    "svg.setAttribute('stroke-linecap', 'round')",
    "svg.setAttribute('stroke-linejoin', 'round')",
    "svg.setAttribute('aria-hidden', 'true')",
    "'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4'",
    "doc.createElementNS(SVG_NS, 'path')",
  ]) assert.ok(icon.includes(part), '铅笔 SVG 缺契约：' + part);
  assert.equal(/doc\.createElement\(/.test(icon), false, '铅笔全部用 createElementNS 构建');
  assert.equal(icon.includes('innerHTML'), false, '不拼 HTML 字符串');
  assert.equal(icon.includes("'use'") || icon.includes('href'), false, '不用 sprite <use>，只有铅笔本体两条 path');
  assert.match(clientSource, /\.adg-ps-draft-svg\{flex:0 0 auto;color:var\(--dsw-alias-label-tertiary\)\}/, '铅笔颜色只用主题 tertiary 变量，无新色值');

  const buildStart = clientSource.indexOf('function buildRow(row)');
  const buildEnd = clientSource.indexOf('let menu = null;', buildStart);
  const build = clientSource.slice(buildStart, buildEnd);
  const ongoingAt = build.indexOf("if (row.status === 'ongoing') slot.appendChild(makeSpinner(doc));");
  const dotsAt = build.indexOf("else if (row.status === 'warning' || row.status === 'done' || row.status === 'unread') slot.appendChild(makeDot(doc, row.status));");
  const draftAt = build.indexOf("else if (row.status === 'draft') slot.appendChild(makeDraftIcon(doc));");
  assert.ok(ongoingAt >= 0 && dotsAt > ongoingAt && draftAt > dotsAt, 'buildRow 只按最终 row.status 画：转环 → 点 → 铅笔，顺序互斥');
  const slotStart = build.indexOf("const slot = doc.createElement('span');");
  const titleStart = build.indexOf("const title = doc.createElement('span');", slotStart);
  assert.equal(build.slice(slotStart, titleStart).includes('row.unread'), false, '行首槽的绘制不看 row.unread（不再二次覆盖）');
  // read() 只算一次最终 indicator，row.status/statusLabel 装的就是它；unread 布尔单独留给菜单。
  for (const part of [
    'let indicator = statusOf(status, t);',
    "if (indicator === null && row.draft) indicator = { state: 'draft', label: own('draft') };",
    "else if (indicator === null && isUnread) indicator = { state: 'unread', label: own('unread') };",
    'unread: isUnread,',
    'status: indicator === null ? null : indicator.state,',
    'statusLabel: indicator === null ? null : indicator.label,',
    "unreadLabel: isUnread && indicator.state !== 'unread' ? own('unread') : null,",
  ]) assert.ok(clientSource.includes(part), 'read() 最终档位缺失：' + part);
});

test('空白草稿标题：仅 blank+draft 合成；可见标题完整走既有 CSS 省略，shortTitle / tooltip / aria 取前 80 码点 + …，rawTitle 不动', () => {
  for (const part of [
    'const workspaceName = row.workspace && row.workspace.title ? row.workspace.title : t(\'group.ungrouped\');',
    'const draftTitle = row.blank && row.draft;',
    "? (row.draftText !== '' ? row.draftText : own('newPrefix') + workspaceName)",
    ": (row.title === '' ? t('session.untitled') : row.title);",
    "const shortTitle = draftTitle && row.draftText !== '' && Array.from(row.draftText).length > 80",
    "? Array.from(row.draftText).slice(0, 80).join('') + '…'",
    ': title;',
    'shortTitle,',
    'rawTitle: row.title,',
  ]) assert.ok(clientSource.includes(part), '标题合成 / 短标题契约缺失：' + part);
  assert.ok(clientSource.includes("own('newPrefix')"), '新会话前缀走自有词表');
  assert.equal(clientSource.includes('row.title.slice'), false, '可见标题不按字符截断；单行省略交给 CSS');
  assert.match(clientSource, /\.adg-ps-label,\.adg-ps-title\{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;line-height:20px\}/, '既有 .adg-ps-title 单行省略规则还在');
  // buildRow 把三个字段各归其位：data-adg-title=shortTitle、可见 span=title、读屏首段=shortTitle。
  const buildStart = clientSource.indexOf('function buildRow(row)');
  const buildEnd = clientSource.indexOf('let menu = null;', buildStart);
  const build = clientSource.slice(buildStart, buildEnd);
  assert.ok(build.includes("const shortTitle = typeof row.shortTitle === 'string' ? row.shortTitle : row.title;"), 'mount 直调旧行数据（无 shortTitle）仍可用 title 作短标题');
  assert.ok(build.includes("element.setAttribute('data-adg-title', shortTitle);"), '浮窗 data-adg-title 取 shortTitle');
  assert.ok(build.includes('const spoken = [shortTitle];'), 'aria-label 首段取 shortTitle');
  assert.ok(build.includes('title.textContent = row.title;'), '可见标题节点用完整 title');
  assert.ok(clientSource.includes("input.value = typeof row.rawTitle === 'string' ? row.rawTitle : row.title;"), '重命名预填仍取宿主 rawTitle，不取合成标题 / 草稿');
});
