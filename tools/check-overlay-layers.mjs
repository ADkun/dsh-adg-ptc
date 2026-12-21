#!/usr/bin/env node
// 覆盖层层号的跨包契约机检：十九个第一方子插件把各自的 <style> 注入**同一个** document，
// z-index 因此是一个跨包共用的命名空间 —— 每个包都只在自己的 CSS 里挑了个数，谁也不知道别人占了哪一段。
//
// 为什么需要它：层号此前只活在各自的 CSS 与注释里（super-power 的注释点名「dsh 的 .composerSeat 是 z-index:9」，
// turn-bookmarks 的注释写着「高于设置弹层(~1000)」，pinned-sessions 与 subagent-mgm 各自独立挑了 100）。
// 这类数字没有主人：改一个不报错，只会让某个浮层悄悄钻到别人下面或压住别人 —— 层序错了不产生任何日志，
// 只有人看着界面才觉得「怎么盖住了」。
//
// 它钉五件事：
//   1. 每个登记项的层号仍是契约里那个值（某个包悄悄调号 ⇒ ERROR）；
//   2. 登记项落在它所属的带里，带与带严格递增、互不重叠（30 装饰 < 100 浮层 < 1199 控件弹层 < 2147483000 置顶）；
//   3. subplugins 下任何一处 z-index 都要在 LAYERS（跨包层）或 LOCALS（容器内部叠放）里登记过；
//   4. 同一个包里两个不同选择器不许同号（同一个 document 里同号 = 谁压谁取决于 DOM 顺序）；
//   5. 登记表里每一项都要在源码里找得到（选择器改名 / 文件搬走 ⇒ ERROR，而不是静默失明）。
//
// 载体是**文本扫描**，不是 import：tools/ 全树零第三方依赖、干净克隆可离线跑（红线 5 同源）；
// 而 client.js 是给浏览器 __ModuleLoader__ 用的模块，本进程里根本 import 不起来。
// 退出码：0 通过 / 1 有 ERROR / 2 读不到受检目录或受检文件。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const SUBPLUGINS = path.join(root, 'subplugins');

const errors = [];
const warns = [];
const fail = (message) => errors.push(message);
const die = (message) => {
  console.error(message);
  process.exit(2);
};

/* ── 1. 契约：四带 ─────────────────────────────────────────────────────────────── */
// 带是**语义**，不是区间凑出来的：同一带里的元素可能同屏，所以带内要能分出先后；
// 跨带的先后是有理由的（装饰不许盖浮层、浮层不许盖控件弹层、置顶谁都不许盖）。
const BANDS = [
  { key: 'decor', label: '页内装饰（常驻，贴着输入框 / 侧边栏边缘）', min: 30, max: 32 },
  { key: 'overlay', label: '浮层（悬停提示 / 右键菜单 / toast / 模态）', min: 100, max: 103 },
  { key: 'popup', label: '控件弹层（拖动中的气泡与面板，要盖住上面所有浮层）', min: 1199, max: 1200 },
  { key: 'topmost', label: '置顶（悬停预览，谁都不许盖住）', min: 2147483000, max: 2147483000 },
];
// decor 带的下界必须盖住 dsh 自己的输入框底座：super-power 的注释记的是 .composerSeat 的 z-index:9。
// 这是**外部事实**（dsh 上游的样式）：升级后若真机上装饰被输入框盖住，先核这个数再核 decor 带。
const COMPOSER_SEAT_Z = 9;

/* ── 2. 跨包层：谁在哪一带、占哪个号 ─────────────────────────────────────────────── */
// 同一带里两个包占同一个号是允许的（同层靠 DOM 顺序），但必须几何上永不同屏 —— note 写的就是这条前提。
const LAYERS = [
  // super-power：输入框四周的光晕 / 命中带 / 提示，贴着 composerSeat 但必须盖住它。
  { pkg: 'super-power', selector: '[data-adg-sp-ring]', value: 30, band: 'decor' },
  { pkg: 'super-power', selector: '[data-adg-sp-band]', value: 31, band: 'decor' },
  { pkg: 'super-power', selector: '[data-adg-sp-hint]', value: 32, band: 'decor' },
  // maximize：侧边栏右缘那条 6px 的悬停带，与 super-power 的光晕**同占 30** —— 一个在侧边栏边缘、
  // 一个在输入框四周，几何上永不同屏。
  { pkg: 'maximize', selector: '.mz-dock', value: 30, band: 'decor', note: '与 super-power 的光晕同层，永不同屏' },
  // pinned-sessions：一张浮窗、一个右键菜单、一条 toast、一个重命名模态，四者能同时出现并互相压住。
  { pkg: 'pinned-sessions', selector: '.adg-ps-tip', value: 100, band: 'overlay' },
  { pkg: 'pinned-sessions', selector: '.adg-ps-menu', value: 101, band: 'overlay' },
  { pkg: 'pinned-sessions', selector: '.adg-ps-toast', value: 102, band: 'overlay' },
  { pkg: 'pinned-sessions', selector: '.adg-ps-modal', value: 103, band: 'overlay' },
  // subagent-mgm：右侧栏的右键菜单，与 pinned-sessions 的浮窗同层 —— 两者都是各自入口点开的菜单，同一时刻只开一个。
  { pkg: 'subagent-mgm', selector: '.smgm-menu', value: 100, band: 'overlay', note: '与 pinned-sessions 的菜单同层，同一时刻只开一个' },
  // effort-scrub：拖动时跟着指针的那条气泡必须在最上面，松手后的面板次之。
  { pkg: 'effort-scrub', selector: '[data-adg-es-hint]', value: 1199, band: 'popup' },
  { pkg: 'effort-scrub', selector: '[data-adg-es-root]', value: 1200, band: 'popup' },
  // turn-bookmarks：书签管理页里悬停轮次 chip 的问答预览，要盖住 dsh 自己的设置弹层（~1000）。
  { pkg: 'turn-bookmarks', selector: '.atb_mgr_tip', value: 2147483000, band: 'topmost' },
  // turn-bookmarks：侧栏脚按钮弹的书签浮窗，要盖住设置弹层与会话页，但不许盖住它自己的悬停预览；
  // 与 effort-scrub 的拖动气泡同占 1199 —— 一个跟着指针在模型位，一个从侧栏脚打开，永不同屏。
  { pkg: 'turn-bookmarks', selector: '.atb_win', value: 1199, band: 'popup', note: '与 effort-scrub 的拖动气泡同号，永不同屏' },
];

/* ── 3. 局部层：只在**自己那个堆叠上下文里**比，不参与跨包比较 ─────────────────────────── */
// 判据：值只在自己容器里有意义（绝对定位在宿主的 relative 容器内，或父元素已建了堆叠上下文）。
// 这类值不许落在任何一带里 —— 落进去就说明它其实是跨包层，必须挪进 LAYERS 表。
const LOCALS = [
  { pkg: 'bigger-choice', selector: '.dsh-bigger-choice-toggles', value: 1, why: '绝对定位在宿主 .searchRow（position:relative）内部' },
  { pkg: 'subagent-mgm', selector: '.smgm-menu:before', value: -1, why: '菜单自己的底色层，压在菜单内容之下' },
  { pkg: 'subagent-mgm', selector: '.smgm-head', value: 1, why: '菜单内部的 sticky 表头，只在菜单里比' },
  { pkg: 'turn-bookmarks', selector: '.atb_mgr_menu', value: 1, why: '浮窗里 ⋯ 菜单在页头自己的 flex 列内绝对定位，要压住下层卡片' },
];

/* ── 扫描：把 CSS 字符串里的 z-index 连同它的选择器一起读出来 ─────────────────────────── */
// 只扫**字符串字面量里**的东西：层号只会写在 CSS 文本里，而注释里写得再多也不是规则
// （super-power 的注释里就有一句「dsh 的 .composerSeat 是 z-index:9」，漏掉这一层就会多出一条幽灵浮层）。
// 做法是一个小状态机：代码态遇到引号就记下一段字符串（带起始偏移），代码态里顺手把 // 与 /* */ 涂白。
// 已知边界：模板字符串里的 `${...}` 整段按字符串内容处理 —— 本仓库的 CSS 模板里没有插值出来的注释，够用。
const segmentsOf = (text) => {
  const segments = [];
  let state = 'code';
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : '';
    if (state === 'code') {
      if (ch === '/' && (next === '/' || next === '*')) { state = next === '/' ? 'line' : 'block'; i += 2; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { state = ch; start = i + 1; i += 1; continue; }
      i += 1; continue;
    }
    if (state === 'line') { if (ch === '\n') state = 'code'; i += 1; continue; }
    if (state === 'block') { if (ch === '*' && next === '/') { state = 'code'; i += 2; continue; } i += 1; continue; }
    if (ch === '\\') { i += 2; continue; }
    if (ch === state) { segments.push({ start, text: text.slice(start, i) }); state = 'code'; }
    i += 1;
  }
  return segments;
};

// CSS 注释在字符串里是**正文**（maximize 的 DOCK_CSS 就带着一段），按等长涂白，偏移与行号都不动。
const blankCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));

// 从 z-index 的位置往回找它所属的选择器：越过声明、停在规则的 {，再往前收到上一个 } / { / ; 为止。
const selectorAt = (css, index) => {
  const open = css.lastIndexOf('{', index);
  if (open < 0) return '';
  let from = open - 1;
  while (from >= 0 && !/[{};]/.test(css[from])) from -= 1;
  return css.slice(from + 1, open).replace(/\s+/g, ' ').trim();
};

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

if (!fs.existsSync(SUBPLUGINS)) die(`读不到受检目录：${SUBPLUGINS}`);

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(abs); continue; }
    if (!/\.[cm]?js$/.test(entry.name)) continue;
    files.push(abs);
  }
};
walk(SUBPLUGINS);

const findings = [];
for (const abs of files) {
  const text = fs.readFileSync(abs, 'utf8');
  const rel = path.relative(root, abs).replace(/\\/g, '/');
  const parts = rel.split('/');
  const pkg = parts.length > 2 ? parts[1] : '';
  for (const segment of segmentsOf(text)) {
    const css = blankCssComments(segment.text);
    for (const match of css.matchAll(/z-index\s*:\s*(-?\d+)/g)) {
      const selector = selectorAt(css, match.index);
      findings.push({
        rel, pkg, selector, value: Number(match[1]),
        line: lineAt(text, segment.start + match.index),
      });
    }
  }
}

/* ── 4. 带自身的一致性 ──────────────────────────────────────────────────────────── */
const bandByKey = new Map(BANDS.map((band) => [band.key, band]));
if (bandByKey.size !== BANDS.length) fail('BANDS 里有重复的带名');
for (let i = 1; i < BANDS.length; i += 1) {
  const previous = BANDS[i - 1];
  const current = BANDS[i];
  if (!(previous.min <= previous.max)) fail(`带 ${previous.key} 的区间是空的（${previous.min}..${previous.max}）`);
  if (!(previous.max < current.min)) {
    fail(`带 ${previous.key}（..${previous.max}）与带 ${current.key}（${current.min}..）重叠或倒序 —— 两条带之间必须严格递增`);
  }
}
const decorBand = bandByKey.get('decor');
if (decorBand !== undefined && !(decorBand.min > COMPOSER_SEAT_Z)) {
  fail(`decor 带的下界 ${decorBand.min} 不高于 dsh 输入框底座的 ${COMPOSER_SEAT_Z} —— 装饰会被输入框盖住`);
}

/* ── 5. 登记表：值、带、同包唯一 ───────────────────────────────────────────────────── */
const declared = new Map();
for (const entry of LAYERS) {
  const key = `${entry.pkg}::${entry.selector}`;
  if (declared.has(key)) fail(`${entry.pkg} 的 ${entry.selector} 在 LAYERS 里登记了两遍`);
  declared.set(key, { ...entry, kind: 'LAYERS' });
}
for (const entry of LOCALS) {
  const key = `${entry.pkg}::${entry.selector}`;
  if (declared.has(key)) fail(`${entry.pkg} 的 ${entry.selector} 在 LAYERS 与 LOCALS 里各登记了一次`);
  declared.set(key, { ...entry, kind: 'LOCALS' });
}

const seen = new Map();
for (const finding of findings) {
  const key = `${finding.pkg}::${finding.selector}`;
  const entry = declared.get(key);
  if (entry === undefined) {
    fail(`${finding.rel}:${finding.line} 的 z-index:${finding.value}（选择器 ${finding.selector || '?'}）没有登记 —— 新增浮层要在本脚本的 LAYERS / LOCALS 表里写清它落在哪一带`);
    continue;
  }
  seen.set(key, finding);
  if (entry.value !== finding.value) {
    fail(`${finding.pkg} 的 ${finding.selector} 层号是 ${finding.value}，契约表记的是 ${entry.value} —— 调号要在表里写明理由（它可能与别的包换位）`);
  }
  if (entry.kind === 'LAYERS') {
    const band = bandByKey.get(entry.band);
    if (band === undefined) {
      fail(`${finding.pkg} 的 ${finding.selector} 登记的带 ${entry.band} 不在 BANDS 里`);
      continue;
    }
    if (finding.value < band.min || finding.value > band.max) {
      fail(`${finding.pkg} 的 ${finding.selector} 层号 ${finding.value} 落在「${band.label}」这一带（${band.min}..${band.max}）之外`);
    }
  } else {
    const clashing = BANDS.find((band) => finding.value >= band.min && finding.value <= band.max);
    if (clashing !== undefined) {
      fail(`${finding.pkg} 的 ${finding.selector} 层号 ${finding.value} 落在「${clashing.label}」带里 —— 那是跨包层的号段，局部层不许占（要么挪出这一带，要么登记进 LAYERS）`);
    }
  }
}

// 登记了却找不到：选择器改名 / 文件搬走 / 规则被删，都属于「契约表失明」。
for (const [key, entry] of declared) {
  if (seen.has(key)) continue;
  if (!fs.existsSync(path.join(SUBPLUGINS, entry.pkg))) {
    die(`契约表登记了 ${entry.pkg} 的 ${entry.selector}，但读不到 subplugins/${entry.pkg}/ —— 包名改了还是目录删了？`);
  }
  fail(`${entry.pkg} 的 ${entry.selector} 登记在契约表里，源码里却一处 z-index:${entry.value} 都找不到（选择器改名了？规则删了？）`);
}

// 同一个包里两个不同选择器同号：谁在上面就取决于 DOM 顺序，那是说不清的取舍。
const byPkg = new Map();
for (const finding of findings) {
  if (!byPkg.has(finding.pkg)) byPkg.set(finding.pkg, new Map());
  const byValue = byPkg.get(finding.pkg);
  const other = byValue.get(finding.value);
  if (other !== undefined) {
    fail(`${finding.pkg} 里 ${other.selector} 与 ${finding.selector} 同占 z-index:${finding.value} —— 同一个包里两个浮层必须能分出先后`);
  } else {
    byValue.set(finding.value, finding);
  }
}

// 跨包同号：允许，但要有人看得见（同层靠 DOM 顺序）。
const byValueAcross = new Map();
for (const finding of findings) {
  if (!byValueAcross.has(finding.value)) byValueAcross.set(finding.value, []);
  byValueAcross.get(finding.value).push(finding);
}
for (const [value, owners] of byValueAcross) {
  const packages = new Set(owners.map((owner) => owner.pkg));
  if (packages.size < 2) continue;
  warns.push(`z-index:${value} 被 ${owners.length} 处同占（${owners.map((owner) => `${owner.pkg} 的 ${owner.selector}`).join(' / ')}）—— 同层靠 DOM 顺序，确认它们不同屏或同屏时顺序无所谓`);
}

for (const warn of warns) console.warn(`WARN  ${warn}`);
for (const error of errors) console.error(`ERROR ${error}`);
const bandSummary = BANDS.map((band) => `${band.key}=${band.min === band.max ? band.min : `${band.min}..${band.max}`}`).join(' < ');
console.log(
  errors.length
    ? `覆盖层：${BANDS.length} 带 / ${LAYERS.length} 项跨包层 / ${LOCALS.length} 项局部层 / 扫到 ${findings.length} 处 z-index，ERROR ${errors.length}`
    : `覆盖层：${BANDS.length} 带（${bandSummary}）/ ${LAYERS.length} 项跨包层 / ${LOCALS.length} 项局部层 / 扫到 ${findings.length} 处 z-index，与契约一致`,
);
process.exit(errors.length ? 1 : 0);