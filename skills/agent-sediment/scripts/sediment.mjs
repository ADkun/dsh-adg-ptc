#!/usr/bin/env node
// sediment.mjs — .agents 账本的机器判定：形状、索引、查重、迁移。
// 零依赖、确定性。分词口径同源于 dk（crates/dk-core/src/tokenize.rs 的三条轨）：
// 不设停用词、不做词干化、无空格文字走相邻二元组；IDF 自然压低高频词。
// 与 dk 的关系只在「口径同源」：dk 索引代码，本脚本索引账本，两者永不互调。

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const BOOKS = ['knowledge', 'findings'];
// 正文写着这五个字段（夹具 29 断言两边逐项一致）；topic 另有自己的一道闸（旧结构走 ERROR、部分缺走 WARN）。
export const FIELDS = ['kind', 'status', 'topic', 'sources', 'updated'];
export const KINDS = ['knowledge', 'finding', 'decision', 'question'];
const NEAR = 0.45;     // 拼写近义阈值：假阳性便宜（多看一眼），假阴性贵（分桶碎掉）
const K1 = 1.2;
const B = 0.75;
const WEAK_DF = 0.5;   // 出现在过半条目里的词没有信息量
const CJK_COVER = 0.6; // 二元组零命中时的字面兜底门槛

/* ---------------- 分词 ---------------- */

export function isUnspaced(c) {
  const u = c.codePointAt(0);
  return (u >= 0x0e00 && u <= 0x0e7f) || (u >= 0x0e80 && u <= 0x0eff) || (u >= 0x1000 && u <= 0x109f)
    || (u >= 0x1780 && u <= 0x17ff) || (u >= 0x1100 && u <= 0x11ff) || (u >= 0x2e80 && u <= 0x2eff)
    || (u >= 0x3040 && u <= 0x30ff) || (u >= 0x3400 && u <= 0x4dbf) || (u >= 0x4e00 && u <= 0x9fff)
    || (u >= 0xac00 && u <= 0xd7af) || (u >= 0xf900 && u <= 0xfaff) || (u >= 0x20000 && u <= 0x2fa1f);
}

const isIdent = (c) => /[A-Za-z0-9_]/.test(c);
const isUpper = (c) => c !== c.toLowerCase();
const isLower = (c) => c !== c.toUpperCase();

function splitIdent(w) {
  const out = [];
  const chars = [...w];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (i > 0 && isUpper(c) && cur) {
      const prevLower = isLower(chars[i - 1]);
      const prevUpper = isUpper(chars[i - 1]);
      const nextLower = i + 1 < chars.length && isLower(chars[i + 1]);
      if (prevLower || (prevUpper && nextLower)) { out.push(cur.toLowerCase()); cur = ''; }
    }
    cur += c;
  }
  if ([...cur].length >= 2) out.push(cur.toLowerCase());
  return out;
}

export function tokenize(text) {
  const norm = text.normalize('NFKC');
  const out = [];
  let buf = '';
  let run = '';
  const flushBuf = () => {
    if (!buf) return;
    const whole = buf.toLowerCase();
    if ([...whole].length >= 2) out.push(whole);
    for (const part of buf.split(/[^A-Za-z0-9]+/)) {
      if ([...part].length < 2) continue;
      for (const w of splitIdent(part)) if (w !== whole) out.push(w);
    }
    buf = '';
  };
  const flushRun = () => {
    const chars = [...run];
    if (chars.length === 1) out.push(chars[0].toLowerCase());
    else for (let i = 0; i + 1 < chars.length; i++) out.push((chars[i] + chars[i + 1]).toLowerCase());
    run = '';
  };
  for (const c of norm) {
    if (isUnspaced(c)) { flushBuf(); run += c; }
    else if (isIdent(c)) { flushRun(); buf += c; }
    else { flushBuf(); flushRun(); }
  }
  flushBuf(); flushRun();
  return out;
}

/* ---------------- 拼写近义（对称） ---------------- */

export function normSlug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

// topic 是受控枚举，非法值必须报错——静默清空会让「主题必须在表里」这道闸整个失效。
export function topicProblem(raw) {
  const t = String(raw).trim();
  if (!t) return '';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t)) return 'topic 必须是 ASCII kebab-case（小写字母 / 数字 / 连字符）：' + t;
  return '';
}

export function singular(t) {
  if (t.length <= 3) return t;
  if (/ies$/.test(t)) return t.slice(0, -3) + 'y';
  if (/(ss|us|is)$/.test(t)) return t;
  if (/s$/.test(t)) return t.slice(0, -1);
  return t;
}

export function tokensOf(s) { return normSlug(s).split('-').filter(Boolean).map(singular); }

export function lev(a, b) {
  const A = [...a];
  const Bx = [...b];
  let prev = Array.from({ length: Bx.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= Bx.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === Bx[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[Bx.length];
}

export function slugNear(a, b) {
  const A = tokensOf(a);
  const Bx = tokensOf(b);
  if (!A.length || !Bx.length) return { score: 0, reason: 'empty' };
  const sa = new Set(A);
  const sb = new Set(Bx);
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const J = inter / new Set([...A, ...Bx]).size;
  const na = A.join('-');
  const nb = Bx.join('-');
  const E = 1 - lev(na, nb) / Math.max(na.length, nb.length, 1);
  const short = A.length <= Bx.length ? A : Bx;
  const long = A.length <= Bx.length ? Bx : A;
  const prefix = short.length < long.length && short.every((t, i) => t === long[i]);
  const score = Math.min(1, Math.max(J, E) + (prefix ? 0.1 : 0));
  const reason = J >= E ? (J >= 0.999 ? 'same-tokens' : 'shared-token') : (prefix ? 'prefix' : 'near-spelling');
  return { score: Math.round(score * 1000) / 1000, reason };
}

/* ---------------- 内容近义（BM25 + 字面兜底） ---------------- */

export function contentHit(query, entries, limit = 3) {
  const q = [...new Set(tokenize(query))];
  if (!q.length || !entries.length) return [];
  const docs = entries.map((e) => {
    const toks = tokenize(e.slug + ' ' + (e.conclusion || ''));
    const m = new Map();
    for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
    return { tf: m, dl: Math.max(toks.length, 1) };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length;
  const avgdl = docs.reduce((s, d) => s + d.dl, 0) / N;
  const idfOf = (t) => {
    const d = df.get(t) || 0;
    return Math.log((N - d + 0.5) / (d + 0.5) + 1);
  };
  // 覆盖率分母：索引里没有的词按最高 idf 计（「你的词根本不在库里」要压低覆盖率，不能免费）。
  const qmass = q.reduce((acc, t) => acc + (df.get(t) ? idfOf(t) : Math.log(2 * N + 1)), 0) || 1;
  const scored = [];
  for (let i = 0; i < entries.length; i++) {
    let s = 0;
    const hits = [];
    for (const t of q) {
      const d = df.get(t);
      if (!d) continue;
      if (N > 1 && d > N * WEAK_DF) continue;
      const f = docs[i].tf.get(t) || 0;
      if (!f) continue;
      const idf = Math.log((N - d + 0.5) / (d + 0.5) + 1);
      s += idf * f * (K1 + 1) / (f + K1 * (1 - B + B * docs[i].dl / avgdl));
      hits.push(t);
    }
    if (s > 0) {
      const hitMass = hits.reduce((acc, t) => acc + (df.get(t) ? idfOf(t) : 0), 0);
      scored.push({ entry: entries[i], score: Math.round(s * 1000) / 1000, hits, why: 'bm25', coverage: Math.round((hitMass / qmass) * 1000) / 1000 });
    }
  }
  if (scored.length) {
    scored.sort((x, y) => y.score - x.score);
    return scored.slice(0, limit);
  }
  const want = [...new Set([...query].filter(isUnspaced))];
  if (!want.length) return [];
  const fb = [];
  for (const e of entries) {
    const text = e.slug + ' ' + (e.conclusion || '');
    const cover = want.filter((ch) => text.includes(ch)).length / want.length;
    if (cover >= CJK_COVER) fb.push({ entry: e, score: Math.round(cover * 1000) / 1000, hits: ['cjk'], why: 'cjk', coverage: Math.round(cover * 1000) / 1000 });
  }
  fb.sort((x, y) => y.score - x.score);
  return fb.slice(0, limit);
}

/* ---------------- 文档解析（只改 topic 一行，其余逐字节不动） ---------------- */

export function parseDoc(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { front: '', body: text, fields: {} };
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):(.*)$/);
    if (mm) fields[mm[1]] = mm[2].trim().replace(/^"|"$/g, '');
  }
  return { front: m[1], body: m[2], fields };
}

export function withTopic(text, topics) {
  const m = text.match(/^---(\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!m) return null;
  const value = 'topic: ' + topics;
  const fm = /^topic:[ \t].*$/m.test(m[2]) ? m[2].replace(/^topic:[ \t].*$/m, value) : m[2] + '\n' + value;
  return '---' + m[1] + fm + m[3] + text.slice(m[0].length);
}

export function conclusionOf(body) {
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { text: '', shape: 'none' };
  for (const line of lines.slice(0, 6)) {
    let mm;
    if ((mm = line.match(/^\*\*结论\*\*\s*(?:（[^）]*）|\([^)]*\))?\s*[：:]\s*(.*)$/))) return { text: mm[1].trim(), shape: 'marker' };
    if ((mm = line.match(/^(?:一句话|结论)\s*[：:]\s*(.*)$/))) return { text: mm[1].trim(), shape: 'prefix' };
  }
  const h = lines[0].match(/^#{1,6}\s+(.*)$/);
  if (h) return { text: h[1].trim(), shape: 'heading' };
  return { text: lines[0], shape: 'plain' };
}

/* ---------------- 装载与分组 ---------------- */

function walkMd(dir, acc) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkMd(p, acc);
    else if (e.name.endsWith('.md') && e.name !== 'AGENTS.md') acc.push(p);
  }
  return acc;
}

export function load(root) {
  const agDir = join(root, '.agents');
  const out = [];
  for (const abs of walkMd(agDir, [])) {
    const rel = relative(agDir, abs).split(sep).join('/');
    const segs = rel.split('/');
    if (segs.length < 2 || !BOOKS.includes(segs[0])) continue;
    const text = readFileSync(abs, 'utf8');
    const doc = parseDoc(text);
    const rawTopics = (doc.fields.topic || '').split(',').map((s) => s.trim()).filter(Boolean);
    const topics = [];
    for (const t of rawTopics) { const n = normSlug(t); if (n) topics.push(n); }
    const topicProblemText = rawTopics.map(topicProblem).find(Boolean) || '';
    const c = conclusionOf(doc.body);
    out.push({
      abs, rel, text, body: doc.body,
      book: segs[0],
      slug: segs[segs.length - 1].replace(/\.md$/, ''),
      kind: doc.fields.kind || '',
      fields: doc.fields,
      status: doc.fields.status || '',
      updated: doc.fields.updated || '',
      topics,
      topic: topics[0] || '',
      topicRaw: rawTopics.join(', '),
      topicProblem: topicProblemText,
      conclusion: c.text,
      shape: c.shape,
    });
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

export function group(entries) {
  const map = new Map();
  for (const e of entries) {
    const key = e.book + '::' + (e.topic || '');
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  const groups = [];
  for (const [key, items] of map) {
    const cut = key.indexOf('::');
    const book = key.slice(0, cut);
    const topic = key.slice(cut + 2);
    groups.push({ book, topic, items, bucket: topic !== '' && items.length >= 2 });
  }
  groups.sort((a, b) => (a.book + '/' + a.topic).localeCompare(b.book + '/' + b.topic));
  return groups;
}

// 表格单元格：竖线会把一格切成两格；结论与状态都是自由文本，生成时转义。
const cell = (s) => String(s).replace(/\|/g, '\\|');

export function renderTop(groups) {
  const lines = ['# .agents — 工作记录索引', ''];
  lines.push('工作记录（认知 / 发现 / 开放问题）的入口，不是交付物，不参与 \u0060.dk\u0060 索引（已在 \u0060.dkignore\u0060 排除）。');
  lines.push('一行一主题：条目细节在主题目录里；该主题只有一条时，去处就是那份文件本身。由 \u0060sediment.mjs index\u0060 生成，别手改。');
  for (const book of BOOKS) {
    const gs = groups.filter((g) => g.book === book);
    if (!gs.length) continue;
    lines.push('', '## ' + book, '', '| 主题 | 条目 | 更新 | 去处 |', '|---|---|---|---|');
    for (const g of gs) {
      const upd = g.items.map((i) => i.updated).filter(Boolean).sort().pop() || '—';
      const where = g.bucket ? book + '/' + g.topic + '/' : g.items[0].rel;
      lines.push('| \u0060' + (g.topic || '—') + '\u0060 | ' + g.items.length + ' | ' + upd + ' | \u0060' + where + '\u0060 |');
    }
  }
  return lines.join('\n') + '\n';
}

export function renderTopic(g, extra) {
  const upd = g.items.map((i) => i.updated).filter(Boolean).sort().pop() || '—';
  const lines = ['# ' + g.book + ' / ' + g.topic, ''];
  lines.push(g.items.length + ' 条 · ' + upd + ' · 由 \u0060sediment.mjs index\u0060 生成，别手改。');
  lines.push('', '| 状态 | 结论 | 文件 |', '|---|---|---|');
  const items = [...g.items].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const i of items) {
    lines.push('| ' + cell(i.status || '—') + ' | ' + cell(i.conclusion || '缺结论行') + ' | \u0060' + i.slug + '.md\u0060 |');
  }
  if (extra && extra.length) {
    lines.push('', '## 另见', '');
    for (const e of extra) lines.push('- ' + e.conclusion + ' → \u0060' + e.rel + '\u0060');
  }
  return lines.join('\n') + '\n';
}

export function crossRefs(entries, book, topic) {
  return entries.filter((e) => e.book === book && e.topics.length > 1 && e.topics.slice(1).includes(topic));
}

export function applyIndexes(root, entries, opts) {
  const dryRun = !!(opts && opts.dryRun);
  const agDir = join(root, '.agents');
  const groups = group(entries);
  const writes = new Map();
  writes.set(join(agDir, 'AGENTS.md'), renderTop(groups));
  for (const g of groups) {
    if (!g.bucket) continue;
    writes.set(join(agDir, g.book, g.topic, 'AGENTS.md'), renderTopic(g, crossRefs(entries, g.book, g.topic)));
  }
  // 不再是桶的目录：摘掉它的 AGENTS.md，空目录一并删。
  for (const book of BOOKS) {
    const bd = join(agDir, book);
    if (!existsSync(bd)) continue;
    for (const e of readdirSync(bd, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const idx = join(bd, e.name, 'AGENTS.md');
      if (existsSync(idx) && !writes.has(idx)) {
        if (!dryRun) {
          rmSync(idx);
          try { rmSync(join(bd, e.name), { recursive: false }); } catch { /* 目录里还有文件，留着 */ }
        }
      }
    }
  }
  if (!dryRun) {
    for (const [p, text] of writes) {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text, 'utf8');
    }
  }
  // 旧的三层索引（<账本>/AGENTS.md）内容已被顶层索引与主题索引覆盖，留着就会与新索引打架。
  const pruned = [];
  for (const book of BOOKS) {
    const p = join(agDir, book, 'AGENTS.md');
    if (!existsSync(p)) continue;
    if (!dryRun) rmSync(p);
    pruned.push(relative(root, p).split(sep).join('/'));
  }
  return { written: [...writes.keys()].map((p) => relative(root, p).split(sep).join('/')), pruned };
}

export function rehome(root, opts) {
  const dryRun = !!(opts && opts.dryRun);
  const entries = load(root);
  const groups = group(entries);
  const moves = [];
  for (const e of entries) {
    const g = groups.find((x) => x.book === e.book && x.topic === e.topic);
    const dir = g && g.bucket ? e.book + '/' + e.topic : e.book;
    const target = join(root, '.agents', ...(dir + '/' + e.slug + '.md').split('/'));
    if (target !== e.abs) moves.push([e.abs, target]);
  }
  // 冲突只有两种：本计划里两个来源要搬到同一个目标；目标已有内容不同的文件。
  // 目标内容与来源相同 ⇒ 那是并发进程刚搬过去的同一份（同一 slug 同一 topic），跳过即可。
  const rel = (p) => relative(root, p).split(sep).join('/');
  const count = new Map();
  for (const [, to] of moves) count.set(to, (count.get(to) || 0) + 1);
  const conflicts = [];
  const done = [];
  for (const [from, to] of moves) {
    if (count.get(to) > 1) {
      const line = rel(to) + '（' + count.get(to) + ' 个来源同名）';
      if (!conflicts.includes(line)) conflicts.push(line);
      continue;
    }
    if (!existsSync(from)) continue;
    if (existsSync(to)) {
      if (readFileSync(from, 'utf8') === readFileSync(to, 'utf8')) continue;
      conflicts.push(rel(to) + '（目标已存在且内容不同）');
      continue;
    }
    if (!dryRun) {
      mkdirSync(dirname(to), { recursive: true });
      try { renameSync(from, to); } catch (err) { if (err.code === 'ENOENT') continue; throw err; }
    }
    done.push(rel(from) + ' → ' + rel(to));
  }
  // 有冲突就不动索引：宁可让 check 红着等人来改名，也不留「索引说搬好、磁盘没搬」的假象。
  if (conflicts.length) return { moved: done.length, moves: done, conflicts, written: [], pruned: [] };
  const res = applyIndexes(root, dryRun ? entries : load(root), { dryRun });
  return { moved: done.length, moves: done, conflicts, written: res.written, pruned: res.pruned };
}

/* 写操作互斥：多 agent 共用同一工作区时，index 必须串行。超出等待时间就明确报错，而不是让两个进程互相踩。 */
function withLock(root, fn) {
  // 没有 `.agents` 就没什么可保护的：不为加锁而新建目录（首次有内容才搭骨架）。
  if (!existsSync(join(root, '.agents'))) return fn();
  const lock = join(root, '.agents', '.index.lock');
  let held = false;
  for (let i = 0; i < 200 && !held; i++) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); held = true; break; }
    catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // 持锁进程已经死了（或锁已超龄）就立刻摘掉：不让一个被 kill 的进程挡住后来的每一次写。
      let stale = false;
      try {
        const pid = Number(readFileSync(lock, 'utf8').trim());
        if (pid && pid !== process.pid) { try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') stale = true; } }
        if (Date.now() - statSync(lock).mtimeMs > 30000) stale = true;
      } catch { stale = true; }
      if (stale) { try { rmSync(lock); } catch { /* 已不在 */ } continue; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  if (!held) throw new Error('另一个 sediment 正在这个工作区写（锁 ' + lock + '）：稍后重试');
  try { return fn(); } finally { try { rmSync(lock); } catch { /* 已不在 */ } }
}

/* 根 AGENTS.md 的指针三态：ok / noptr（有文件没指针，index 会补）/ absent（压根没有根文件，绝不新建） */
export function rootPointerState(root) {
  const p = join(root, 'AGENTS.md');
  if (!existsSync(p)) return 'absent';
  return readFileSync(p, 'utf8').includes('.agents/AGENTS.md') ? 'ok' : 'noptr';
}

export function ensureRootPointer(root, dryRun) {
  if (rootPointerState(root) !== 'noptr') return rootPointerState(root);
  const p = join(root, 'AGENTS.md');
  if (!dryRun) {
    const text = readFileSync(p, 'utf8').replace(/\s*$/, '') + '\n\n> 工作记录（认知 / 发现 / 开放问题）在 `.agents/AGENTS.md`，一行一主题。\n';
    writeFileSync(p, text, 'utf8');
  }
  return 'appended';
}

/* ---------------- check ---------------- */

export function check(root) {
  const agDir = join(root, '.agents');
  if (!existsSync(agDir)) return { fatal: '没有 .agents 目录：' + agDir };
  const entries = load(root);
  const groups = group(entries);
  const expected = new Map();
  expected.set(join(agDir, 'AGENTS.md'), renderTop(groups));
  for (const g of groups) if (g.bucket) expected.set(join(agDir, g.book, g.topic, 'AGENTS.md'), renderTopic(g, crossRefs(entries, g.book, g.topic)));
  const rel = (p) => relative(root, p).split(sep).join('/');
  // 索引必须与磁盘一致：缺、过期、多余（主题已不是桶还留着索引）都算缺陷。
  // 空账本是合法态（首次有内容才搭骨架），此时不判索引——否则 check 永远红且 index 拒绝修复。
  const staleIndex = [];
  for (const [p, text] of expected) {
    if (!entries.length) break;
    if (!existsSync(p)) staleIndex.push(rel(p) + '（缺）');
    else if (readFileSync(p, 'utf8') !== text) staleIndex.push(rel(p) + '（过期）');
  }
  for (const book of BOOKS) {
    const bd = join(agDir, book);
    if (!existsSync(bd)) continue;
    for (const d of readdirSync(bd, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const idx = join(bd, d.name, 'AGENTS.md');
      if (existsSync(idx) && !expected.has(idx)) staleIndex.push(rel(idx) + '（多余：该主题已不是桶）');
    }
  }
  const misplaced = entries.filter((e) => {
    const g = groups.find((x) => x.book === e.book && x.topic === e.topic);
    const dir = g && g.bucket ? e.book + '/' + e.topic : e.book;
    return e.rel !== dir + '/' + e.slug + '.md';
  }).map((e) => e.rel);
  const seen = new Map();
  const dupSlug = [];
  for (const e of entries) {
    const k = e.book + '::' + e.slug;
    if (seen.has(k)) dupSlug.push(e.rel + '（与 ' + seen.get(k) + ' 同名）');
    else seen.set(k, e.rel);
  }
  const legacyBookIndex = [];
  for (const book of BOOKS) {
    const p = join(agDir, book, 'AGENTS.md');
    if (existsSync(p)) legacyBookIndex.push(rel(p));
  }
  // 字段在场：单值字段要有值；sources 可为块列表（键在即算在）。没 frontmatter 的只归 noFront，不重复报。
  const withFront = entries.filter((e) => e.text.startsWith('---'));
  const missingFields = withFront.map((e) => {
    const lack = FIELDS.filter((f) => f !== 'topic').filter((f) => !(f in e.fields) || (f !== 'sources' && !e.fields[f]));
    return lack.length ? e.rel + '（缺 ' + lack.join(' / ') + '）' : '';
  }).filter(Boolean);
  // finding 只住 findings/，其余住 knowledge/：kind 与账本目录是一对重复分类，打架时必须有人报错。
  const badKind = entries.filter((e) => e.kind && (!KINDS.includes(e.kind) || (e.kind === 'finding') !== (e.book === 'findings')))
    .map((e) => e.rel + '（kind: ' + e.kind + ' 住在 ' + e.book + '/）');
  const topFile = join(agDir, 'AGENTS.md');
  return {
    entries,
    groups,
    topicsUsed: groups.filter((g) => g.topic).length,
    legacyBookIndex,
    topChars: existsSync(topFile) ? readFileSync(topFile, 'utf8').length : 0,
    staleIndex,
    misplaced,
    dupSlug,
    badTopic: entries.filter((e) => e.topicProblem).map((e) => e.rel + '（' + e.topicProblem + '）'),
    noConclusion: entries.filter((e) => e.shape === 'none').map((e) => e.rel),
    noFront: entries.filter((e) => !e.text.startsWith('---')).map((e) => e.rel),
    missingFields,
    badKind,
    heading: entries.filter((e) => e.shape === 'heading'),
    noTopic: entries.filter((e) => !e.topic),
    singles: groups.filter((g) => g.topic && !g.bucket).length,
    rootPointer: rootPointerState(root),
  };
}

/* ---------------- 命令 ---------------- */

const say = (s) => process.stdout.write(s + '\n');
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - [...String(s)].length));

function cmdTopics(root) {
  const entries = load(root);
  const groups = group(entries);
  if (!groups.length) { say('（空账本）'); return 0; }
  for (const g of groups) {
    say(pad('\u0060' + (g.topic || '（无 topic）') + '\u0060', 42) + String(g.items.length).padStart(3) + ' 条   ' + g.book + (g.bucket ? '  [桶]' : ''));
  }
  return 0;
}

/* 读时检索两路：A 路（slug＋结论）排序——问题与条目都是那一句结论，实测榜首 7/7；
   B 路（字面扫正文与 sources）补符号词（BOM / backdrop-filter 只在正文出现）、按文件名找
   （sources 里常写着路径）并给出「命中行」。正文不参与 BM25 打分：实测把正文并进来会把榜首拉歪。 */
function sourceLines(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return [];
  const out = [];
  let inSrc = false;
  for (const l of m[1].split(/\r?\n/)) {
    if (/^sources:/.test(l)) { inSrc = true; const v = l.slice(8).trim(); if (v) out.push(v); continue; }
    if (inSrc && /^\s+\S/.test(l)) { out.push(l.trim()); continue; }
    inSrc = false;
  }
  return out;
}

export function literalHits(query, entries) {
  const terms = String(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hay = entries.map((e) => ({
    e,
    slug: e.slug.toLowerCase(),
    lines: String(e.body || '').split(/\r?\n/).concat(sourceLines(e.text)),
  }));
  const has = (h, low) => h.slug.includes(low) || h.lines.some((l) => l.toLowerCase().includes(low));
  // 出现在过半条目里的词没有辨识力（「的」「一次」这种）只会有噪声，不计数——同 contentHit 的 WEAK_DF 口径。
  const useful = terms.filter((t) => { const n = hay.filter((h) => has(h, t.toLowerCase())).length; return n > 0 && !(entries.length > 1 && n > entries.length * WEAK_DF); });
  const out = [];
  for (const h of hay) {
    let count = 0;
    let line = '';
    for (const t of useful) {
      const low = t.toLowerCase();
      const hit = h.lines.find((l) => l.toLowerCase().includes(low));
      if (!hit && !h.slug.includes(low)) continue;
      count++;
      if (!line && hit) line = hit.trim();
    }
    if (count) out.push({ e: h.e, count, line });
  }
  out.sort((a, b) => b.count - a.count || a.e.rel.localeCompare(b.e.rel));
  return out;
}

const clip = (s, n) => { const a = [...String(s)]; return a.length <= n ? String(s) : a.slice(0, n - 1).join('') + '…'; };

function cmdSearch(root, query, opts) {
  const words = String(query || '').trim();
  const syntax = '用法：search <词…> [--limit N]';
  if (!words) return usage('search', syntax);
  const rawLimit = opts.limit === undefined ? 10 : Number(opts.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1) return usage('search', syntax);
  const entries = load(root);
  const limit = rawLimit;
  const lit = literalHits(words, entries);
  const litOf = new Map(lit.map((x) => [x.e.rel, x]));
  const rows = [];
  const seen = new Set();
  for (const s of contentHit(words, entries, limit)) {
    seen.add(s.entry.rel);
    rows.push({ e: s.entry, line: (litOf.get(s.entry.rel) || {}).line || '', literal: false });
  }
  for (const x of lit) if (!seen.has(x.e.rel)) rows.push({ e: x.e, line: x.line, literal: true });
  if (!rows.length) {
    say('无命中：「' + words + '」（账本 ' + entries.length + ' 条）。换词，或看 sediment.mjs topics 的主题表。');
    return 0;
  }
  const shown = rows.slice(0, limit);
  say('查询「' + words + '」→ 命中 ' + rows.length + ' 条' + (rows.length > shown.length ? '（只列前 ' + shown.length + ' 条，--limit 调大）' : ''));
  for (const r of shown) {
    say('  ' + r.e.rel + (r.e.status ? '  [' + r.e.status + ']' : '') + (r.literal ? '  （只在字面命中）' : ''));
    if (r.e.conclusion) say('    ' + clip(r.e.conclusion, 160));
    if (r.line) say('    ↳ ' + clip(r.line, 140));
  }
  return 0;
}

function cmdDedupe(root, slug, opts) {
  const entries = load(root);
  const groups = group(entries);
  const topics = [...new Set(groups.map((g) => g.topic).filter(Boolean))];
  say('主题表（' + topics.length + '）：' + topics.map((t) => '\u0060' + t + '\u0060').join(' ') || '（空）');
  let code = 0;
  const rawTopic = (opts.topic || '').trim();
  if (rawTopic && topicProblem(rawTopic)) { say('ERROR ' + topicProblem(rawTopic)); return 1; }
  const asked = normSlug(rawTopic);
  if (asked && topics.length === 0) {
    if (!entries.length) {
      say('空账本：\u0060' + asked + '\u0060 作为首个主题建表（bootstrap，不需要 --new-topic）。');
      return 0;
    }
    say('账本有 ' + entries.length + ' 条，但没有一条带 topic（旧结构）：这次先按 \u0060' + asked + '\u0060 落，分桶与查重都还没生效。');
    say('迁到新结构：migrate --dry-run 出主题表 → 确认 → migrate --apply --map <json> → index。');
    return 0;
  }
  if (asked && !topics.includes(asked)) {
    const near = topics.map((t) => ({ t, ...slugNear(asked, t) })).sort((a, b) => b.score - a.score).slice(0, 3);
    if (!opts.newTopic) {
      say('主题 \u0060' + asked + '\u0060 不在表里。近邻：' + near.map((n) => '\u0060' + n.t + '\u0060(' + n.score + ',' + n.reason + ')').join(' ') );
      say('确实要新开主题就加 --new-topic（新建是例外，合并才是常态）。');
      return 1;
    }
    say('新建主题 \u0060' + asked + '\u0060（--new-topic）。近邻曾是：' + near.map((n) => n.t).join(' '));
  }
  if (asked) {
    const same = entries.filter((e) => e.topic === asked);
    say('该主题已有 ' + same.length + ' 条：' + (same.length ? same.map((e) => e.slug).join(' ') : '（首条）'));
  }
  const nearSlug = entries.map((e) => ({ e, ...slugNear(slug, e.slug) }))
    .filter((x) => x.score >= NEAR).sort((a, b) => b.score - a.score).slice(0, 3);
  if (nearSlug.length) {
    code = 3;
    say('近义（拼写）：');
    for (const n of nearSlug) say('  ' + n.score + ' ' + n.reason + '  ' + n.e.rel);
  }
  const probe = (slug + ' ' + (opts.conclusion || '')).trim();
  const nearText = contentHit(probe, entries, 3);
  // 强命中：字面兜底（覆盖率 ≥0.6），或内容路覆盖率 ≥0.30 且至少两个词命中。
  // 只共享一个词一律算弱：小账本里缺词的权重小，一个通用词（plan）也能凑过 0.30，那是狼来了。
  const strong = nearText.filter((n) => n.why === 'cjk' || (n.coverage >= 0.30 && n.hits.length >= 2));
  const weak = nearText.filter((n) => !strong.includes(n));
  if (strong.length) {
    code = 3;
    say('近义（内容，' + strong[0].why + '）：');
    for (const n of strong) say('  ' + n.score + ' 覆盖 ' + n.coverage + ' [' + n.hits.join(',') + ']  ' + n.entry.rel);
  }
  if (weak.length) {
    say('弱重合（未达强命中，只作提示、不算命中）：');
    for (const n of weak) say('  ' + n.score + ' 覆盖 ' + n.coverage + ' [' + n.hits.join(',') + ']  ' + n.entry.rel);
  }
  say(code === 3 ? '→ 有近似候选：先合并，别新建。' : '→ 无近似：可以落盘。');
  return code;
}

function cmdCheck(root) {
  const r = check(root);
  if (r.fatal) { say(r.fatal); return 2; }
  say('条目 ' + r.entries.length + '（knowledge ' + r.entries.filter((e) => e.book === 'knowledge').length + ' / findings ' + r.entries.filter((e) => e.book === 'findings').length + '）');
  say('顶层索引 ' + r.topChars + ' 字符 · 主题 ' + r.groups.filter((g) => g.topic).length + ' 个（其中单条 ' + r.singles + ' 个、成桶 ' + r.groups.filter((g) => g.bucket).length + ' 个）');
  let bad = 0;
  const err = (label, arr) => { if (arr.length) { bad++; say('ERROR ' + label + '：' + arr.join(' ')); } };
  err('索引与磁盘不一致（跑 index）', r.staleIndex);
  err('落位不对（该进桶没进 / 该回顶层没回）', r.misplaced);
  err('同书内 slug 重复（会互相覆盖）', r.dupSlug);
  err('topic 非法', r.badTopic);
  const allUntopiced = r.entries.length > 0 && r.topicsUsed === 0;
  if (allUntopiced) { bad++; say('ERROR 存量 ' + r.entries.length + ' 条都没有 topic（旧结构）：按主题补齐（migrate --dry-run → --apply --map）后跑 index。'); }
  err('旧的三层索引（跑 index 会删掉）', r.legacyBookIndex);
  err('缺正文/结论行', r.noConclusion);
  err('缺 frontmatter', r.noFront);
  err('缺 frontmatter 字段', r.missingFields);
  err('kind 与账本不符', r.badKind);
  if (!allUntopiced && r.noTopic.length) say('WARN 部分条目缺 topic（写前闸会拦新写）：' + r.noTopic.length + ' 条');
  if (r.heading.length) say('WARN 结论行是标题形态（建议写成 \u0060**结论**：\u0060 一句）：' + r.heading.length + ' 条');
  if (r.rootPointer === 'noptr') say('WARN 根 AGENTS.md 缺 \u0060.agents/AGENTS.md\u0060 指针（跑 index 会追加一行）');
  if (r.rootPointer === 'absent' && r.entries.length) say('WARN 这个工作区没有根 AGENTS.md：账本只有进入 \u0060.agents/\u0060 才会被注入（不替你建根文件）');
  return bad ? 1 : 0;
}

function cmdMigrate(root, opts) {
  const entries = load(root);
  if (opts.dryRun || !opts.apply) {
    const without = entries.filter((e) => !e.topic);
    say('还没有 topic 的文件（' + without.length + ' / ' + entries.length + '）：');
    for (const e of without) say('  ' + e.rel);
    say('人工定主题，写成 {"<路径>": "<topic>"} JSON，再 --apply --map <file>。');
    return 0;
  }
  if (!opts.map) { say('--apply 需要 --map <json>：形如 {"findings/x.md": "install"}'); return 1; }
  const map = JSON.parse(readFileSync(resolve(opts.map), 'utf8'));
  const missing = entries.filter((e) => !map[e.rel]);
  if (missing.length) { say('映射缺这些文件：' + missing.map((e) => e.rel).join(' ')); return 1; }
  for (const e of entries) {
    const next = String(map[e.rel]).split(',').map((s) => normSlug(s.trim())).filter(Boolean).join(', ');
    const text = withTopic(e.text, next);
    if (text === null) { say('无 frontmatter，跳过：' + e.rel); continue; }
    if (text !== e.text) writeFileSync(e.abs, text, 'utf8');
  }
  const r = rehome(root, {});
  ensureRootPointer(root, false);
  say('移动 ' + r.moved + ' 个文件，写 ' + r.written.length + ' 份索引。');
  for (const m of r.moves) say('  ' + m);
  if (r.conflicts.length) { say('ERROR 拒绝覆盖同名文件：' + r.conflicts.join(' ')); return 1; }
  return 0;
}

function cmdRetopic(root, oldTopic, newTopic, opts) {
  const oldT = normSlug(oldTopic);
  const newT = normSlug(newTopic);
  const entries = load(root);
  const hit = entries.filter((e) => e.topics.includes(oldT));
  if (!hit.length) {
    const all = [...new Set(entries.map((e) => e.topic).filter(Boolean))].join(' ');
    say('没有主题 \u0060' + oldT + '\u0060。（参数是主题名，不是文件名；现有主题：' + all + '）');
    return 1;
  }
  if (opts.dryRun) { say('将改 ' + hit.length + ' 条：' + hit.map((e) => e.rel).join(' ')); return 0; }
  for (const e of hit) {
    const next = e.topics.map((t) => (t === oldT ? newT : t));
    const text = withTopic(e.text, [...new Set(next)].join(', '));
    if (text && text !== e.text) writeFileSync(e.abs, text, 'utf8');
  }
  const r = rehome(root, {});
  say('合并 ' + hit.length + ' 条：' + oldT + ' → ' + newT + '；移动 ' + r.moved + ' 个文件。');
  if (r.conflicts.length) { say('ERROR 拒绝覆盖同名文件：' + r.conflicts.join(' ')); return 1; }
  return 0;
}

/* ---------------- help ---------------- */

const HELP = `sediment.mjs — .agents 账本（工作记录）的机器判定

用法：sediment.mjs <命令> [选项]   --root <dir> 工作区根，默认当前目录

落盘链：dedupe → 写 → index && check（后两步一行连写）

命令：
  topics                                列主题表：主题 / 条目数 / 账本（[桶] = 该主题成桶）
  dedupe <slug> --topic <主题> [--conclusion "<一句话>"] [--new-topic]
                                        写前查重（只报候选，不判合并）
  search <词…> [--limit N]              读时检索：先按 slug＋结论排序，再按字面扫正文与 sources 找命中行
  index [--dry-run]                     对齐形状：按 topic 搬文件、重写两层索引、补根指针
  check                                 只判结构，不判内容
  migrate --dry-run                     列还没有 topic 的文件（人工定主题）
  migrate --apply --map <json>          按 {"<路径>": "<topic>"} 写 topic，再 index
  retopic <旧主题> <新主题> [--dry-run] 合并主题：改 topic，再 index
  help [<命令>]                         本页，或只打这一条

退出码：0 成功 · 1 发现问题或用法错 · 2 check 没有 .agents 目录 · 3 dedupe 有近似候选

关键规则：
  topic 是受控枚举：只能取主题表已有值；新开主题须 --new-topic，空账本首条免门。
  topic 必须 ASCII kebab-case（小写字母 / 数字 / 连字符）。
  同一 topic ≥2 条住 <账本>/<topic>/，单条留 <账本>/ 上层，永远两层。
  正文首行写 **结论**：…；索引行由它生成。frontmatter：kind / status / topic / sources / updated。
  kind 定账本：finding 只住 findings/，其余住 knowledge/；缺 kind/status/sources/updated 报 ERROR。
  index 会搬文件、撞同名不覆盖（exit 1）；dedupe 有近似就合并，别新建。`

const HELP_BY_CMD = {
  topics: `topics — 列主题表

用法：sediment.mjs topics [--root <dir>]
输出：主题 / 条目数 / 账本；[桶] = 该主题已成桶。空账本打「（空账本）」，exit 0。`,
  dedupe: `dedupe <slug> --topic <主题> [--conclusion "<一句话>"] [--new-topic]

写前查重：打印主题表、该主题已有条目、拼写 / 内容两路近似候选。
exit 0 = 无近似，可落盘；1 = 主题不在表里（看近邻；确要新开加 --new-topic）或 topic 非法；3 = 有近似候选 → 先合并。
- --conclusion 只写一句（塞长会摊薄覆盖率）。弱重合（未达强命中）只作提示，不算命中。`,
  search: `search <词…> [--limit N]

读时检索（只读）：先按 slug＋结论排序（BM25），再按字面扫正文与 sources 找符号词与「命中行」
（过半条目都有的词不计数）。输出：路径 / 状态 / 结论 / 命中行；--limit 默认 10，须正整数。
exit 0 = 跑完（有没有命中都 0）；1 = 没给词或 --limit 非法。`,
  index: `index [--dry-run]

对齐形状：按 topic 搬文件、重写两层索引、补根 AGENTS.md 指针。
写操作有 .agents/.index.lock 互斥；撞同名不覆盖（exit 1）。空账本不搭骨架。
写完接着 check；两条连写成一条命令：index && check。`,
  check: `check

只判结构：索引与磁盘一致 / 落位 / 同书内 slug 同名 / topic 合法 / 结论行 / kind 与账本。
frontmatter：缺 kind / status / sources / updated 报 ERROR；缺 topic 全缺 ERROR、个别缺 WARN。
有 ERROR 时 exit 1；没有 .agents 目录 exit 2；其余只报数，exit 0。`,
  migrate: `migrate --dry-run | migrate --apply --map <json>

旧账本迁移：--dry-run 只列还没有 topic 的文件；人工定主题，把映射写成
{"<路径>": "<topic>"} JSON 后 --apply --map；会顺带 index。`,
  retopic: `retopic <旧主题> <新主题> [--dry-run]

合并主题：把旧主题的条目改成新主题（只改 topic 行），再 index。
--dry-run 只列出要改的条目。`,
  help: `help [<命令>]

不带参数打总览；带命令名只打那一条。sediment.mjs -h / --help 同总览。`,
}

const usage = (cmd, text) => { say(text); say('→ sediment.mjs help ' + cmd); return 1; };

/* ---------------- 入口 ---------------- */

const guarded = (root, fn) => {
  try { return withLock(root, fn); } catch (err) { say('ERROR ' + err.message); return 1; }
};

export function main(argv) {
  const cmd = argv[0] || '';
  const opts = {};
  const rest = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--new-topic') opts.newTopic = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--root' || a === '--topic' || a === '--map' || a === '--conclusion' || a === '--limit') opts[a.slice(2)] = argv[++i];
    else rest.push(a);
  }
  const root = resolve(opts.root || process.cwd());
  if (opts.help || cmd === '-h' || cmd === '--help') { say(HELP_BY_CMD[cmd] || HELP); return 0; }
  switch (cmd) {
    case '':
    case 'help': {
      const subject = rest[0] || '';
      if (!subject) { say(HELP); return 0; }
      if (!HELP_BY_CMD[subject]) { say('未知命令：' + subject + '。 sediment.mjs help 看全部'); return 1; }
      say(HELP_BY_CMD[subject]);
      return 0;
    }
    case 'topics': return cmdTopics(root);
    case 'dedupe': return rest[0] ? cmdDedupe(root, rest[0], opts) : usage('dedupe', '用法：dedupe <slug> --topic <主题> [--conclusion "<一句话>"] [--new-topic]');
    case 'search': return rest.length ? cmdSearch(root, rest.join(' '), opts) : usage('search', '用法：search <词…> [--limit N]');
    case 'check': return cmdCheck(root);
    case 'index': return guarded(root, () => {
      const entries = load(root);
      const hadIndex = existsSync(join(root, '.agents', 'AGENTS.md'));
      if (!entries.length) {
        if (hadIndex && !opts.dryRun) rmSync(join(root, '.agents', 'AGENTS.md'));
        say('空账本：不搭骨架、不写索引' + (hadIndex && !opts.dryRun ? '（已摘掉旧的空索引）' : '') + '。');
        return 0;
      }
      const r = rehome(root, { dryRun: opts.dryRun });
      say((opts.dryRun ? '[dry-run] ' : '') + '对齐形状：移动 ' + r.moved + ' 个文件，写 ' + r.written.length + ' 份索引。');
      for (const m of r.moves) say('  ' + m);
      if (r.pruned.length) say('删掉旧的三层索引：' + r.pruned.join(' ') + '（内容已由顶层索引与主题索引覆盖）');
      if (entries.length && !entries.some((e) => e.topic)) {
        say('注意：' + entries.length + ' 条都没有 topic（旧结构），本次索引只能按文件逐条列；按主题补 topic 后再跑 index 才会成桶。');
      }
      const ptr = ensureRootPointer(root, opts.dryRun);
      if (ptr === 'appended') say('根 AGENTS.md：补了一行指针。');
      if (r.conflicts.length) {
        say('ERROR 拒绝覆盖同名文件：' + r.conflicts.join(' '));
        say('先把其中一条改名或换 topic，再跑 index。');
        return 1;
      }
      return 0;
    });
    case 'migrate': return guarded(root, () => cmdMigrate(root, opts));
    case 'retopic': return rest.length === 2 ? guarded(root, () => cmdRetopic(root, rest[0], rest[1], opts)) : usage('retopic', '用法：retopic <旧主题> <新主题> [--dry-run]');
    default:
      say('未知命令：' + cmd + '。 sediment.mjs help 看全部');
      return 1;
  }
}

const self = process.argv[1] ? resolve(process.argv[1]) : '';
if (self && self === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
