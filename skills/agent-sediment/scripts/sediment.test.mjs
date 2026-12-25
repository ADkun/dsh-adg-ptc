// 33 个 test()（夹具编号 1–38）：脚本是这套规则里唯一有判断成分的地方，判据必须是可复跑的断言。
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, conclusionOf, contentHit, FIELDS, group, load, renderTop, slugNear, tokenize, withTopic } from './sediment.mjs';

const CLI = fileURLToPath(new URL('./sediment.mjs', import.meta.url));
const run = (args, root) => spawnSync(process.execPath, [CLI, ...args, '--root', root], { encoding: 'utf8' });

const ledger = (files) => {
  const root = mkdtempSync(join(tmpdir(), 'sediment-'));
  for (const [p, text] of Object.entries(files)) {
    const abs = join(root, p);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  }
  return root;
};

const doc = (topic, conclusion, kind = 'knowledge') => '---\nkind: ' + kind + '\nstatus: confirmed'
  + (topic ? '\ntopic: ' + topic : '') + '\nsources: 2026-12-25 用户确认\nupdated: 2026-12-16\n---\n\n' + conclusion + '\n';

test('夹具1-6：拼写近义的命中与不命中，走 dedupe 的出口判定', () => {
  // 判的是模型真会碰到的东西：写前查重报不报近似。打分函数换算法而判定不变，这里照样绿。
  const hits = ledger({
    '.agents/knowledge/deploy-plan.md': doc('deploy', '**结论**：部署计划由清单推导'),
    '.agents/knowledge/section-order.md': doc('deploy', '**结论**：提示词段的次序'),
    '.agents/knowledge/dsh-market-version.md': doc('deploy', '**结论**：市场版本号的口径'),
  });
  const near = (slug) => {
    const r = run(['dedupe', slug, '--topic', 'deploy'], hits);
    assert.equal(r.status, 3, slug + ' 应报近似：' + r.stdout);
    assert.match(r.stdout, /近义（拼写）/);
  };
  near('deploy-plans');                 // 复数归一
  near('order-sections');               // 词序无关
  near('dsh-market-version-empty');     // 前缀
  const misses = ledger({
    '.agents/knowledge/deploy-plan.md': doc('deploy', '**结论**：部署计划由清单推导'),
    '.agents/knowledge/read-tool-elides-long-lines.md': doc('deploy', '**结论**：读工具截断长行'),
  });
  const far = (slug) => assert.equal(run(['dedupe', slug, '--topic', 'deploy'], misses).status, 0, slug + ' 不该报近似');
  far('install-plan');                 // 只共享通用尾词 plan，不是同义证据
  far('section-order');                // 无关对
  far('http-fence-triplicated');       // 负样本
  rmSync(hits, { recursive: true, force: true });
  rmSync(misses, { recursive: true, force: true });
});

test('夹具7：同内容不同名走 BM25（拼写这一路确实不报）', () => {
  const entries = [
    { slug: 'file-lock-rules', conclusion: '文件锁的接管范围与判据' },
    { slug: 'http-fence-triplicated', conclusion: '同源栅栏在三个包里各写一份且已分叉' },
  ];
  assert.ok(slugNear('lock-scope', 'file-lock-rules').score < 0.45);
  const hits = contentHit('lock-scope 文件锁的接管范围', entries, 3);
  assert.equal(hits[0].entry.slug, 'file-lock-rules');
  assert.equal(hits[0].why, 'bm25');
  assert.ok(hits[0].hits.includes('lock') && hits[0].hits.includes('接管'), '附命中词');
});

test('夹具8：二元组对不上的形状走字面兜底', () => {
  const hits = contentHit('太长', [{ slug: 'x', conclusion: '长太' }], 3);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].why, 'cjk');
});

test('夹具9：空查询与空语料都返回空，不抛错', () => {
  assert.deepEqual(contentHit('', [{ slug: 'a', conclusion: 'b' }]), []);
  assert.deepEqual(contentHit('a', []), []);
});

test('夹具10：结论行四形态，且显式标记优先于标题', () => {
  assert.deepEqual(conclusionOf('\n**结论**：甲\n'), { text: '甲', shape: 'marker' });
  assert.deepEqual(conclusionOf('\n# 乙\n'), { text: '乙', shape: 'heading' });
  assert.deepEqual(conclusionOf('\n## 丙\n'), { text: '丙', shape: 'heading' }, '任意级标题');
  assert.deepEqual(conclusionOf('\n**结论**（2026-12-16 实测）：带括号的结论\n'), { text: '带括号的结论', shape: 'marker' }, '标记后可夹一段括号');
  assert.deepEqual(conclusionOf('\n一句话：丁\n'), { text: '丁', shape: 'prefix' });
  assert.deepEqual(conclusionOf('\n戊\n'), { text: '戊', shape: 'plain' });
  assert.equal(conclusionOf('\n\n').shape, 'none');
  assert.equal(conclusionOf('\n# 标题\n\n说话\n\n**结论**：真正的结论\n').text, '真正的结论', '别把标题当结论');
});

test('夹具11：withTopic 只动 topic 一行，其余逐字节不动', () => {
  const t = '---\nkind: knowledge\nsources:\n  - a\n  - b\nupdated: 2026-12-16\n---\n\n**结论**：x\n';
  const out = withTopic(t, 'deploy');
  assert.ok(out.includes('\ntopic: deploy\n'));
  assert.ok(out.includes('sources:\n  - a\n  - b'), '多行 sources 必须原样保留');
  assert.ok(!withTopic(out, 'install').includes('topic: deploy'));
});

test('夹具12：分词三轨：CJK 二元组、标识符拆词、混排', () => {
  const t = tokenize('刷新 refreshEventId 召回');
  assert.ok(t.includes('刷新'));
  assert.ok(t.includes('refresh') && t.includes('event'));
});

test('夹具13：两文件成桶、单文件留上层，顶层不泄露桶内文件名', () => {
  const root = ledger({
    '.agents/findings/a.md': doc('install', '**结论**：甲', 'finding'),
    '.agents/findings/b.md': doc('install', '**结论**：乙', 'finding'),
    '.agents/knowledge/c.md': doc('deploy', '**结论**：丙'),
  });
  const gs = group(load(root));
  assert.equal(gs.filter((g) => g.bucket).length, 1);
  assert.equal(gs.find((g) => g.bucket).topic, 'install');
  const top = renderTop(gs);
  assert.ok(top.includes('findings/install/'), '成桶指向目录');
  assert.ok(top.includes('knowledge/c.md'), '单条指向文件');
  assert.ok(!top.includes('a.md'), '顶层不列桶内文件名');
  rmSync(root, { recursive: true, force: true });
});

test('夹具14：index 会真的搬文件，且幂等（索引与磁盘不许不一致）', () => {
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：甲'),
    '.agents/knowledge/b.md': doc('deploy', '**结论**：乙'),
  });
  assert.equal(run(['index'], root).status, 0);
  assert.ok(existsSync(join(root, '.agents/knowledge/deploy/a.md')));
  assert.ok(existsSync(join(root, '.agents/knowledge/deploy/AGENTS.md')));
  assert.ok(!existsSync(join(root, '.agents/knowledge/a.md')), '旧位置要搬走');
  assert.match(run(['index'], root).stdout, /移动 0 个文件/, '第二次幂等');
  assert.equal(run(['check'], root).status, 0);
  rmSync(root, { recursive: true, force: true });
});

test('夹具15：同名目标绝不覆盖（宁可报冲突也不静默丢记录）', () => {
  const root = ledger({
    '.agents/findings/a/notes.md': doc('topic-a', '**结论**：ALPHA', 'finding'),
    '.agents/findings/b/notes.md': doc('topic-b', '**结论**：BETA', 'finding'),
  });
  const r = run(['index'], root);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /拒绝覆盖同名文件/);
  assert.ok(existsSync(join(root, '.agents/findings/a/notes.md')), '两份都要在');
  assert.ok(existsSync(join(root, '.agents/findings/b/notes.md')));
  assert.equal(run(['check'], root).status, 1, '冲突必须让 check 变红');
  rmSync(root, { recursive: true, force: true });
});

test('夹具16：中文 topic 必须报错，不许静默清空', () => {
  const root = ledger({ '.agents/knowledge/a.md': doc('部署', '**结论**：甲') });
  const c = run(['check'], root);
  assert.equal(c.status, 1);
  assert.match(c.stdout, /topic 非法/);
  const d = run(['dedupe', 'x', '--topic', '部署'], root);
  assert.equal(d.status, 1, d.stdout);
  assert.match(d.stdout, /ASCII kebab-case/);
  rmSync(root, { recursive: true, force: true });
});

test('夹具17：索引缺失或过期必须被 check 抓到', () => {
  const root = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：甲') });
  const before = run(['check'], root);
  assert.equal(before.status, 1, '没跑 index 就该红');
  assert.match(before.stdout, /索引与磁盘不一致/);
  assert.equal(run(['index'], root).status, 0);
  assert.equal(run(['check'], root).status, 0, '跑过 index 之后转绿');
  rmSync(root, { recursive: true, force: true });
});

test('夹具18：只共享一个词只作提示，不算命中（闸不能变成狼来了）', () => {
  const root = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：提示词每次都重发') });
  assert.equal(run(['index'], root).status, 0);
  const d = run(['dedupe', 'brand-new', '--topic', 'deploy', '--conclusion', '凡事都要重发一遍'], root);
  assert.equal(d.status, 0, d.stdout);
  assert.match(d.stdout, /弱重合/);
  rmSync(root, { recursive: true, force: true });
});

test('夹具19：空账本首条免 --new-topic，且 index 不搭骨架', () => {
  const root = ledger({});
  const d = run(['dedupe', 'first-record', '--topic', 'deploy'], root);
  assert.equal(d.status, 0, d.stdout);
  assert.match(d.stdout, /首个主题/);
  assert.equal(run(['index'], root).status, 0);
  assert.equal(existsSync(join(root, '.agents', 'AGENTS.md')), false, '不该写出空索引');
  rmSync(root, { recursive: true, force: true });
});

test('夹具20：根指针只补不建', () => {
  const root = ledger({
    'AGENTS.md': '# 本仓\n\n正文。\n',
    '.agents/knowledge/a.md': doc('deploy', '**结论**：甲'),
  });
  assert.equal(run(['index'], root).status, 0);
  assert.ok(readFileSync(join(root, 'AGENTS.md'), 'utf8').includes('.agents/AGENTS.md'), '缺指针就补一行');
  const bare = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：甲') });
  assert.equal(run(['index'], bare).status, 0);
  assert.equal(existsSync(join(bare, 'AGENTS.md')), false, '没有根 AGENTS.md 就不新建');
  rmSync(root, { recursive: true, force: true });
  rmSync(bare, { recursive: true, force: true });
});

test('夹具22：空账本是合法态，check 不红', () => {
  const root = ledger({ '.agents/knowledge/.keep': '' });
  assert.equal(run(['check'], root).status, 0, '空账本不该永远红');
  rmSync(root, { recursive: true, force: true });
});

test('夹具23：目标已有一模一样的副本 ⇒ 当并发搬过，不算冲突', () => {
  const body = doc('deploy', '**结论**：乙');
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：甲'),
    '.agents/knowledge/b.md': body,
    '.agents/knowledge/deploy/b.md': body,
  });
  const r = run(['index'], root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!r.stdout.includes('拒绝覆盖'), '同内容的既存目标不是冲突');
  assert.ok(existsSync(join(root, '.agents/knowledge/deploy/a.md')));
  rmSync(root, { recursive: true, force: true });
});

test('夹具24：没有根 AGENTS.md 只 WARN，不建文件、不判错', () => {
  const root = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：甲'), 'package.json': '{}\n' });
  const r = run(['index'], root);
  assert.equal(r.status, 0);
  const c = run(['check'], root);
  assert.equal(c.status, 0);
  assert.match(c.stdout, /没有根 AGENTS\.md/);
  assert.equal(existsSync(join(root, 'AGENTS.md')), false, '不替人建根文件');
  rmSync(root, { recursive: true, force: true });
});

test('夹具25：没有 .agents 的工作区跑 index 不新建目录（不预建空骨架）', () => {
  const root = ledger({ 'package.json': '{}\n' });
  assert.equal(run(['index'], root).status, 0);
  assert.equal(existsSync(join(root, '.agents')), false, '不该为加锁或写索引而建空目录');
  rmSync(root, { recursive: true, force: true });
});

test('夹具26：被杀进程留下的陈旧锁不挡路（死 pid 立即摘除）', () => {
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：甲'),
    '.agents/.index.lock': '999999',
  });
  const r = run(['index'], root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(existsSync(join(root, '.agents/.index.lock')), false, '锁要摘掉');
  assert.equal(run(['check'], root).status, 0);
  rmSync(root, { recursive: true, force: true });
});

test('夹具27：旧结构（有记录但零 topic + 旧的三层索引）必须变红，index 会删掉旧索引', () => {
  const root = ledger({
    '.agents/knowledge/a.md': '---\nkind: knowledge\nstatus: confirmed\n---\n\n**结论**：甲\n',
    '.agents/knowledge/AGENTS.md': '# knowledge 索引\n\n- 旧的每本大表\n',
  });
  const before = run(['check'], root);
  assert.equal(before.status, 1);
  assert.match(before.stdout, /都没有 topic（旧结构）/);
  assert.match(before.stdout, /旧的三层索引/);
  const idx = run(['index'], root);
  assert.equal(idx.status, 0, idx.stdout + idx.stderr);
  assert.match(idx.stdout, /删掉旧的三层索引/);
  assert.equal(existsSync(join(root, '.agents/knowledge/AGENTS.md')), false, '旧索引要删掉');
  assert.equal(run(['check'], root).status, 1, '还没补 topic，仍应红');
  rmSync(root, { recursive: true, force: true });
});

test('夹具28：有记录零 topic 时 dedupe 说「旧结构」，不是「空账本」', () => {
  const root = ledger({
    '.agents/knowledge/a.md': '---\nkind: knowledge\nstatus: confirmed\n---\n\n**结论**：甲\n',
  });
  const d = run(['dedupe', 'new-one', '--topic', 'deploy'], root);
  assert.equal(d.status, 0, d.stdout);
  assert.match(d.stdout, /旧结构/);
  assert.match(d.stdout, /migrate --dry-run/);
  assert.ok(!d.stdout.includes('空账本'), '不许把非空旧账本说成空账本');
  rmSync(root, { recursive: true, force: true });
});

test('夹具21：check 对缺正文与缺 frontmatter 判 ERROR', () => {
  const noBody = ledger({ '.agents/knowledge/k.md': '---\nkind: knowledge\n---\n\n' });
  assert.equal(run(['check'], noBody).status, 1);
  assert.equal(check(noBody).noConclusion.length, 1);
  const noFront = ledger({ '.agents/knowledge/k.md': '光秃秃的正文\n' });
  assert.equal(check(noFront).noFront.length, 1);
  rmSync(noBody, { recursive: true, force: true });
  rmSync(noFront, { recursive: true, force: true });
});

test('夹具29：技能正文自带脚本锚点，别处不再留无前缀的相对名', () => {
  // 这份正文是被整段贴进系统提示词的（注入器只剥 frontmatter、不带来源路径），所以锚点必须在正文里。
  const body = readFileSync(fileURLToPath(new URL('../SKILL.md', import.meta.url)), 'utf8');
  const anchor = 'skills/agent-sediment/scripts/sediment.mjs';
  assert.ok(body.includes(anchor), '正文缺锚点：注进系统提示词后模型无从定位脚本');
  assert.ok(!body.replace(anchor, '').includes('scripts/sediment.mjs'), '还有无前缀的 scripts/sediment.mjs 引用');
  assert.ok(existsSync(fileURLToPath(new URL('./sediment.mjs', import.meta.url))), '锚点指向的脚本必须存在');
  // 移植说明（换 harness / 换技能根要改前缀）只住在 README 与账本：写进正文是每轮请求的常驻成本。
  assert.ok(!/harness/.test(body), '正文不写 harness 移植说明（那属 README 与账本）');
  // 正文写的字段表 == load() 读的字段（FIELDS）：改一边漏另一边，在这里红。
  const seg = body.match(/frontmatter 五字段：([^。]*)/);
  assert.ok(seg, '正文要有「frontmatter 五字段：」那一句');
  assert.deepEqual([...seg[1].replace(/（[^）]*）/g, '').matchAll(/`([^`]+)`/g)].map((m) => m[1]), FIELDS,
    '正文的字段表与脚本读的字段不一致');
});

test('夹具30：help 是命令入口：help / --help / 无参数打总览，help <命令> 只打该条', () => {
  const root = ledger({});
  const top = run(['help'], root);
  assert.equal(top.status, 0);
  for (const c of ['topics', 'dedupe', 'search', 'check', 'index', 'migrate', 'retopic', 'help']) assert.ok(top.stdout.includes(c), '总览要列 ' + c);
  assert.ok(top.stdout.trimEnd().split('\n').length <= 30, '总览 ≤ 30 行');
  assert.ok(top.stdout.trimEnd().split('\n').every((l) => [...l].length <= 100), '行宽 ≤ 100');
  const bare = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(bare.stdout, top.stdout, '无参数也打总览');
  assert.equal(run(['--help'], root).stdout, top.stdout, '--help 同总览');
  for (const c of ['topics', 'dedupe', 'search', 'check', 'index', 'migrate', 'retopic']) {
    const d = run(['help', c], root);
    assert.equal(d.status, 0);
    assert.ok(d.stdout.includes(c), 'help ' + c + ' 要提到自己');
    assert.ok(d.stdout.trimEnd().split('\n').length <= 8, 'help ' + c + ' ≤ 8 行');
  }
  const bad = run(['dedupe'], root);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /→ sediment\.mjs help dedupe/);
  const unknown = run(['nope'], root);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stdout, /sediment\.mjs help 看全部/);
  rmSync(root, { recursive: true, force: true });
});

test('夹具31：结论里的竖线不会撑破主题索引表格', () => {
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：甲 | 乙'),
    '.agents/knowledge/b.md': doc('deploy', '**结论**：丙'),
    '.agents/knowledge/c.md': doc('deploy', '**结论**：丁').replace('status: confirmed', 'status: ok|wip'),
  });
  assert.equal(run(['index'], root).status, 0);
  const tbl = readFileSync(join(root, '.agents/knowledge/deploy/AGENTS.md'), 'utf8');
  const row = tbl.split('\n').find((l) => l.includes('a.md'));
  assert.ok(row.includes('甲 \\| 乙'), '竖线在单元格里要转义：' + row);
  assert.equal(row.split(/(?<!\\)\|/).length, 5, '仍是 4 列：' + row);
  const rowC = tbl.split('\n').find((l) => l.includes('c.md'));
  assert.ok(rowC.includes('ok\\|wip'), '状态列同样转义：' + rowC);
  assert.equal(rowC.split(/(?<!\\)\|/).length, 5, '状态列也是 4 列：' + rowC);
  assert.equal(run(['check'], root).status, 0, 'index 与 check 同一口径写、同一口径读');
  rmSync(root, { recursive: true, force: true });
});

test('夹具32：kind 与账本目录不符、kind 不在枚举里，都判 ERROR', () => {
  const wrong = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：甲', 'finding') });
  assert.equal(run(['index'], wrong).status, 0);
  const c = run(['check'], wrong);
  assert.equal(c.status, 1, c.stdout);
  assert.match(c.stdout, /kind 与账本不符/);
  const bogus = ledger({ '.agents/findings/a.md': doc('deploy', '**结论**：甲', 'defect') });
  assert.equal(run(['index'], bogus).status, 0);
  const c2 = run(['check'], bogus);
  assert.equal(c2.status, 1, c2.stdout);
  assert.match(c2.stdout, /kind 与账本不符/);
  // question 也是合法 kind，但只住 knowledge/ —— 枚举漏了它或归属判反了都在这里红。
  const q = ledger({ '.agents/knowledge/a.md': doc('deploy', '**结论**：甲', 'question') });
  assert.equal(run(['index'], q).status, 0);
  assert.equal(run(['check'], q).status, 0, 'question 住 knowledge/ 合法');
  const qWrong = ledger({ '.agents/findings/a.md': doc('deploy', '**结论**：甲', 'question') });
  assert.equal(run(['index'], qWrong).status, 0);
  assert.match(run(['check'], qWrong).stdout, /kind 与账本不符/);
  rmSync(q, { recursive: true, force: true });
  rmSync(qWrong, { recursive: true, force: true });
  rmSync(wrong, { recursive: true, force: true });
  rmSync(bogus, { recursive: true, force: true });
});

test('夹具33：frontmatter 缺 kind / status / sources / updated 判 ERROR，块列表 sources 不算缺', () => {
  const lines = ['kind: knowledge', 'status: confirmed', 'topic: deploy', 'sources: 2026-12-25 用户确认', 'updated: 2026-12-25'];
  for (const drop of ['kind', 'status', 'sources', 'updated']) {
    const fm = lines.filter((l) => !l.startsWith(drop + ':')).join('\n');
    const root = ledger({ '.agents/knowledge/a.md': '---\n' + fm + '\n---\n\n**结论**：甲\n' });
    assert.equal(run(['index'], root).status, 0);
    const c = run(['check'], root);
    assert.equal(c.status, 1, '缺 ' + drop + ' 要红：' + c.stdout);
    assert.match(c.stdout, /缺 frontmatter 字段/);
    assert.match(c.stdout, new RegExp(drop));
    rmSync(root, { recursive: true, force: true });
  }
  const block = ledger({
    '.agents/knowledge/a.md': '---\nkind: knowledge\nstatus: confirmed\ntopic: deploy\nsources:\n  - 2026-12-25 用户确认\nupdated: 2026-12-25\n---\n\n**结论**：甲\n',
  });
  assert.equal(run(['index'], block).status, 0);
  assert.equal(run(['check'], block).status, 0, '块列表 sources 在场，不算缺');
  rmSync(block, { recursive: true, force: true });
});

test('夹具34：migrate --dry-run 只列还没有 topic 的文件，不猜主题', () => {
  const root = ledger({
    '.agents/knowledge/has-topic.md': doc('deploy', '**结论**：甲'),
    '.agents/knowledge/no-topic.md': '---\nkind: knowledge\nstatus: confirmed\nsources: 2026-12-25\nupdated: 2026-12-25\n---\n\n**结论**：乙\n',
  });
  const r = run(['migrate', '--dry-run'], root);
  assert.equal(r.status, 0, r.stdout);
  assert.ok(r.stdout.includes('no-topic.md'), '要列待补的文件');
  assert.ok(!r.stdout.includes('has-topic.md'), '已有 topic 的不列');
  assert.ok(!/建议 topic/.test(r.stdout), '不再猜主题');
  rmSync(root, { recursive: true, force: true });
});

test('夹具35：落盘链把 index 与 check 写成一条命令，正文与 help 都要说', () => {
  // 第一次用的模型只看得到正文与 help：写成 `index` → `check`，它就会分两次调，多一次 bash 往返（445ms）。
  const body = readFileSync(fileURLToPath(new URL('../SKILL.md', import.meta.url)), 'utf8');
  assert.ok(body.includes('`index && check`'), '正文的落盘链要写 index && check');
  const root = ledger({});
  const top = run(['help'], root);
  assert.ok(top.stdout.includes('index && check'), 'help 总览的落盘链要写 index && check');
  assert.ok(run(['help', 'index'], root).stdout.includes('index && check'), 'help index 也要说连写');
  rmSync(root, { recursive: true, force: true });
});

test('夹具36：search 两路——中文问题按标题＋结论排序，符号词与 sources 路径靠字面命中并给出命中行', () => {
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：部署计划由清单推导').replace(/\n$/, '') + '\n\n具体：install.ps1 要保 BOM。\n',
    '.agents/knowledge/b.md': doc('deploy', '**结论**：提示词段的次序是跨包契约'),
    '.agents/knowledge/c.md': doc('deploy', '**结论**：浮窗要用模糊，不是降透明度').replace('sources: 2026-12-25 用户确认', 'sources: docs/design-reminders.md'),
  });
  assert.equal(run(['index'], root).status, 0);
  const q1 = run(['search', '提示词', '次序'], root);
  assert.equal(q1.status, 0, q1.stdout);
  assert.ok(q1.stdout.includes('knowledge/deploy/b.md'), '中文问题要找到 b：' + q1.stdout);
  assert.ok(!q1.stdout.includes('knowledge/deploy/a.md'), '不相干的不该进榜：' + q1.stdout);
  const q2 = run(['search', 'BOM'], root);
  assert.equal(q2.status, 0, q2.stdout);
  assert.ok(q2.stdout.includes('knowledge/deploy/a.md'), '只在正文出现的符号词也要召回：' + q2.stdout);
  assert.match(q2.stdout, /↳ .*BOM/, '要给出命中的那一行：' + q2.stdout);
  assert.match(q2.stdout, /只在字面命中/, 'A 路没排到的要标出来：' + q2.stdout);
  const q3 = run(['search', 'design-reminders.md'], root);
  assert.equal(q3.status, 0, q3.stdout);
  assert.ok(q3.stdout.includes('knowledge/deploy/c.md'), 'sources 里的路径也要搜得到：' + q3.stdout);
  const none = run(['search', 'qqqq'], root);
  assert.equal(none.status, 0, '没命中也是 0');
  assert.match(none.stdout, /无命中/);
  const bare = run(['search'], root);
  assert.equal(bare.status, 1);
  assert.match(bare.stdout, /→ sediment\.mjs help search/);
  rmSync(root, { recursive: true, force: true });
});

test('夹具37：正文把读时检索写成规矩（找已有之前先跑 search）', () => {
  const body = readFileSync(fileURLToPath(new URL('../SKILL.md', import.meta.url)), 'utf8');
  assert.ok(body.includes('`search <词…>`'), '正文要有 search 的入口写法');
  assert.match(body, /找已有[^\n]*先跑它/, '正文要有「找已有之前先跑」这条读时规矩');
});

test('夹具38：search 的边界——空词与非正整数 --limit 走用法错，过半条目都有的词不撑命中数', () => {
  const root = ledger({
    '.agents/knowledge/a.md': doc('deploy', '**结论**：部署计划由清单推导').replace(/\n$/, '') + '\n\n补充：见下。\n',
    '.agents/knowledge/b.md': doc('deploy', '**结论**：提示词段的次序是跨包契约').replace(/\n$/, '') + '\n\n补充：见下。\n',
    '.agents/knowledge/c.md': doc('deploy', '**结论**：浮窗要用模糊，不是降透明度').replace(/\n$/, '') + '\n\n补充：见下。\n',
  });
  assert.equal(run(['index'], root).status, 0);
  const blank = run(['search', '']);
  assert.equal(blank.status, 1, blank.stdout);
  assert.match(blank.stdout, /→ sediment\.mjs help search/, '空词也要说用法：' + blank.stdout);
  const bad = run(['search', '部署', '--limit', '0']);
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stdout, /→ sediment\.mjs help search/);
  const common = run(['search', '见下']);
  assert.equal(common.status, 0, common.stdout);
  assert.match(common.stdout, /无命中/, '三条都有的词不该算命中：' + common.stdout);
  rmSync(root, { recursive: true, force: true });
});
