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
  assert.ok(clientSource.includes('realignTip'), '滚动 / 缩放时要按 data-row-key 把卡片重新锚定，而不是直接收起');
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
    /\.adg-ps-row:hover:has\(\.adg-ps-pin\) \.adg-ps-meta[^{]*\{display:none\}/,
    '悬停时把那格时间让给按钮 —— 但那行真有按钮时才算',
  );
  assert.equal(
    /\.adg-ps-row:hover \.adg-ps-meta\{/.test(clientSource),
    false,
    '不许无条件藏时间',
  );
  // 两个方向都走原生那一对动作，且只有这两处写入口。
  assert.ok(clientSource.includes("const ACTION_PIN = 'workspace/pinSession'"));
  assert.ok(clientSource.includes("const ACTION_UNPIN = 'workspace/unpinSession'"));
  assert.match(clientSource, /action === ACTION_UNPIN \? uiWorkspace\.unpinSession\(id\) : uiWorkspace\.pinSession\(id\)/,
    '置顶与取消置顶各走各的原生方法，不许自己拼动作名');
  assert.match(clientSource, /call\.catch\(/, '被宿主拒掉时只记 warn，不许把异常冒到事件循环外');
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

test('关注：组名走自己的词表，成员是「置顶 ∪ 起了状态的会话」，行按置顶与否决定图钉方向', () => {
  assert.ok(clientSource.includes("const LOCALE_NS = 'adg-pinned-sessions'"));
  assert.ok(clientSource.includes("const DICT = { zh: { group: '关注' }, en: { group: 'Following' } }"));
  assert.ok(clientSource.includes("locale.register(LOCALE_NS, DICT)"), '组名自己注册，不往 dsh 的词表里塞');
  assert.ok(clientSource.includes("group: own('group')"), '组头文案取自己的词表');
  assert.equal(clientSource.includes("t('row.pinned')"), false, '不再借 dsh 的「已置顶」当组名');
  // 组与行的内部标识、折叠键都跟着改名：旧的「pinned」只留在包名与类前缀里。
  assert.ok(clientSource.includes("const GROUP_ROW_KEY = 'workspace:adg-following'"));
  assert.ok(clientSource.includes("const COLLAPSED_KEY = 'adg.following.collapsed'"));
  assert.ok(clientSource.includes('const members = followMembers(list, snapshot, statuses)'));
  assert.match(clientSource, /const action = row\.pinned \? ACTION_UNPIN : ACTION_PIN/);
});
