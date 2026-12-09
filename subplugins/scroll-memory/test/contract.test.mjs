// 契约用例：对源码/清单做文本断言，钉住「只靠公开 DOM 契约、只写浏览器本地、不注册工具、无绝对路径」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const here = new URL('../', import.meta.url);
const read = name => readFile(new URL(name, here), 'utf8');
const client = await read('client.js');
const indexJs = await read('index.mjs');
const cordis = await read('cordis.patch.yml');
const pkg = JSON.parse(await read('package.json'));
// preset 是仓库根下、与 subplugins 平级
const preset = await readFile(new URL('../../../preset/agent.cordis.yml', here), 'utf8').catch(() => '');

test('只认公开 DOM 契约（排他）：源码只允许出现以下 data-* 契约', () => {
  const allowed = new Set(['data-conversation-scroll', 'data-conversation-session', 'data-chat-anchor-key', 'data-chat-following-tail', 'data-composer-seat']);
  for (const token of allowed) assert.ok(client.includes(token), '缺少 DOM 契约 ' + token);
  const used = new Set();
  for (const m of client.matchAll(/(?:^|[^\w-])(data-[a-z][a-z0-9-]*)/g)) used.add(m[1]);
  for (const u of used) assert.ok(allowed.has(u), '出现未登记（非公开）的 data-* 契约：' + u);
});

test('不写本机绝对路径、不用类名选择器、不 !important', () => {
  assert.ok(!/[A-Za-z]:[\\/]/.test(client), '出现盘符绝对路径');
  assert.ok(!/\/(?:Users|home|var|opt|etc|srv|mnt|root)\//.test(client), '出现 unix 绝对路径');
  assert.ok(!/querySelector(?:All)?\(\s*['"]\./.test(client), '用了类名选择器（类名是构建期哈希，会变）');
  assert.ok(!/\[class\*=/.test(client), '用了 [class*=] 选择器');
  assert.ok(!/!important/.test(client), '出现 !important');
  assert.ok(!/\brequire\s*\(/.test(client), 'client.js 不应 require 任何模块');
  assert.ok(!/getElementsByClassName/.test(client), '不应按类名取元素 getElementsByClassName');
  assert.ok(!/querySelector(?:All)?\(\s*`/.test(client), '不应使用模板字符串拼类名选择器');
  assert.ok(!/\\\\[A-Za-z0-9_.-]/.test(client), '不应出现 UNC 路径');
});

test('不新增路由、不 fetch、不碰宿主 webServer、不自带 import（自包含）', () => {
  assert.ok(!/\bfetch\s*\(/.test(client), '不应 fetch');
  assert.ok(!/webServer/.test(client), '不应碰 webServer');
  assert.ok(!/\/api\//.test(client), '不应新增路由');
  assert.ok(!/^\s*import\s/m.test(client), 'client.js 不应有 ES import（应自包含）');
  assert.ok(!/\bfrom\s+['"]/.test(client), 'client.js 不应 from 导入');
});

test('只把位置写进浏览器 localStorage（adapter 是唯一存储入口）', () => {
  assert.ok(client.includes('localStorage'), '应使用 localStorage');
  assert.ok(client.includes('STORE_KEY'), '应有稳定存储键');
  assert.match(client, /const STORE_KEY = '[A-Za-z0-9._-]{12,}';/);
});

test('淘汰时间戳用墙钟（Date.now），跨重启可比', () => {
  assert.ok(client.includes('Date.now()'), '存储时间戳应使用 Date.now()');
  assert.ok(!/putEntry\([^\n]*nowMs\(/.test(client), 'putEntry 的时间戳不应喂 nowMs（performance.now 跨重启不可比）');
});

test('不注册任何工具：exports.inject 为空，且 preset 里没有它', () => {
  assert.match(client, /exports\.inject = \[\];/);
  assert.ok(!/ctx\.tools/.test(client), '不应注册工具');
  assert.ok(!/registerTool|defineTool/.test(indexJs + client), '不应注册工具');
  assert.equal(preset.includes('adg-scroll-memory'), false, 'preset/agent.cordis.yml 不应登记本插件');
});

test('三个名字一致：包名 / 行 id / 模块 name = adg-scroll-memory', () => {
  assert.equal(pkg.name, 'adg-scroll-memory');
  assert.match(indexJs, /export const name = 'adg-scroll-memory';/);
  assert.match(client, /exports\.name = NAME;/);
  assert.match(client, /const NAME = 'adg-scroll-memory';/);
  assert.match(cordis, /id: adg-scroll-memory/);
  assert.match(cordis, /name: adg-scroll-memory/);
});

test('清单形状：main 指 index.mjs、client 立即加载、files 含 client.js', () => {
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.dsh.client.immediately, true);
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('client.js'));
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
});

test('宿主半边只有一个空 apply，不引入任何东西', () => {
  assert.match(indexJs, /export function apply\(\) \{\}/);
  assert.ok(!/^\s*import\s/m.test(indexJs), 'index.mjs 不应 import');
});
