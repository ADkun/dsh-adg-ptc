#!/usr/bin/env node
// pstack upstream maintenance: check -> plan -> apply -> resolve -> continue -> abort.
// Zero dependencies. The lock records the pinned upstream commit, version, source sha256s
// and the sha256 of every DSH output file. DSH edits live as unified-diff sidecars.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(TOOL_DIR, '..');
export const LOCK_PATH = path.join(TOOL_DIR, 'pstack-upstream.lock.json');
export const ADAPT_DIR = path.join(TOOL_DIR, 'pstack-adaptation');
export const UPGRADE_ROOT = path.join(REPO_ROOT, '_tmp', 'pstack-upgrade');
export const SNAPSHOT_ROOT = path.join(REPO_ROOT, '_tmp');
export const SOURCE_TO_TARGET = {
  'pstack/agents/poteto-agent.md': 'skills/poteto-mode/poteto-agent.md',
  'pstack/agents/comment-sicko.md': 'skills/no-comments/comment-sicko.md',
};

export function normalizeText(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}
export function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
export function readText(file) {
  return normalizeText(fs.readFileSync(file, 'utf8'));
}
export function sha256File(file) {
  return sha256Text(readText(file));
}
export function walkFiles(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walkFiles(p)); else out.push(p);
  }
  return out;
}
export function posixRel(base, file) { return path.relative(base, file).replaceAll('\\', '/'); }

export function targetFromSource(sourcePath) {
  if (sourcePath.startsWith('pstack/skills/')) return 'skills/' + sourcePath.slice('pstack/skills/'.length);
  if (SOURCE_TO_TARGET[sourcePath]) return SOURCE_TO_TARGET[sourcePath];
  return null;
}

export function snapshotSourceMap(snapshotDir) {
  const map = {};
  for (const sub of ['pstack/skills', 'pstack/agents']) {
    const base = path.join(snapshotDir, sub);
    if (!fs.existsSync(base)) continue;
    for (const f of walkFiles(base)) map[sub + '/' + posixRel(base, f)] = sha256File(f);
  }
  return map;
}
export function readPluginVersion(snapshotDir) {
  return JSON.parse(fs.readFileSync(path.join(snapshotDir, 'pstack/plugin.json'), 'utf8')).version;
}

export function compareSourceMaps(from, to) {
  const added = [], changed = [], deleted = [];
  for (const p of Object.keys(to)) if (!(p in from)) added.push(p); else if (from[p] !== to[p]) changed.push(p);
  for (const p of Object.keys(from)) if (!(p in to)) deleted.push(p);
  return { added: added.sort(), changed: changed.sort(), deleted: deleted.sort() };
}
export function loadLock(file = LOCK_PATH) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
export function saveLock(lock, file = LOCK_PATH) { fs.writeFileSync(file, JSON.stringify(lock, null, 2) + '\n', 'utf8'); }

export function localLockErrors(lock, root = REPO_ROOT) {
  const errors = [];
  if (!lock || lock.schemaVersion !== 1) return ['lock schemaVersion must be 1'];
  if (!lock.upstream || !/^[0-9a-f]{40}$/.test(lock.upstream.commit || '')) errors.push('lock upstream.commit is not a 40-char sha');
  for (const [rel, expected] of Object.entries(lock.dshFiles || {})) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f)) { errors.push('missing DSH output: ' + rel); continue; }
    const got = sha256File(f);
    if (got !== expected) errors.push('DSH output differs from lock: ' + rel);
  }
  for (const sourcePath of Object.keys(lock.sourceFiles || {})) {
    const t = targetFromSource(sourcePath);
    if (!t) errors.push('no DSH target for source: ' + sourcePath);
    else if (!(t in (lock.dshFiles || {}))) errors.push('missing DSH output from lock: ' + t);
  }
  return errors;
}

export function readFrontmatter(text) {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return null;
  return text.slice(4, end);
}

export function skillNamesFromLock(lock) {
  return [...new Set(Object.keys(lock.sourceFiles).filter(p => p.startsWith('pstack/skills/') && p.split('/').length === 4 && p.endsWith('/SKILL.md')).map(p => p.split('/')[2]))].sort();
}

// Specific, actionable Cursor leftovers. A line that explains why DSH has no such step is allowed;
// a file whose DSH: 无此步 header disables it (make-bot-ui) is allowed as archived upstream text.
export const CURSOR_ONLY = [/subagent_type\s*:/, /run_in_background/, /~\/\.cursor/, /pstack-models\.mdc/, /claude-(?:opus|fable|sonnet)-[0-9a-z-]+/, /gemini-[0-9]/, /agent-transcripts/, /AskQuestion/, /cursor-team-kit/, /\bCustom Mode\b/, /\bProject worker\b/, /agent mode \(readonly/, /\/deslop\b/, /\/loop\b/, /control-ui\b/, /control-cli\b/, /create-skill\b/];
const ALLOW_WORDS = ['DSH: 无此步', 'DSH has no', 'DSH provides none', 'does not apply to this DSH'];

export function validatePort(lock, root = REPO_ROOT, opts = {}) {
  const errors = [];
  errors.push(...localLockErrors(lock, root));
  const names = skillNamesFromLock(lock);
  const skillRoot = path.join(root, 'skills');
  let dshRefs = 0;
  for (const name of names) {
    const f = path.join(skillRoot, name, 'SKILL.md');
    if (!fs.existsSync(f)) { errors.push('missing skill: ' + name); continue; }
    const text = readText(f); const fm = readFrontmatter(text);
    if (!fm) { errors.push('no frontmatter: ' + name); continue; }
    const fl = fm.split('\n');
    if (!fl.some(x => x.trim() === 'name: ' + name)) errors.push('frontmatter name mismatch: ' + name);
    if (!fl.some(x => x.trim().startsWith('description:'))) errors.push('frontmatter description missing: ' + name);
    if (!fl.some(x => x.trim() === 'disable-model-invocation: true')) errors.push('not hidden from model: ' + name);
  }
  const pstackFiles = [];
  for (const name of names) for (const f of walkFiles(path.join(skillRoot, name))) pstackFiles.push(f);
  for (const f of pstackFiles.filter(x => x.endsWith('.md'))) {
    const text = readText(f);
    // Only this archived upstream reference is exempt as a whole file; everywhere else the
    // DSH explanations are line-level and must never switch off the other checks.
    if (posixRel(skillRoot, f) === 'make-bot-ui/SKILL.md' && text.includes('DSH: 无此步')) continue;
    for (const m of text.matchAll(/\$\{DSH_HOME:-~\/\.dsh\}\/skills\/([^`\s)]+)/g)) {
      const ref = m[1]; if (ref.includes('<')) continue; dshRefs++;
      if (!fs.existsSync(path.join(skillRoot, ref))) errors.push('dangling DSH skill ref in ' + posixRel(skillRoot, f) + ': ' + ref);
    }
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const t = m[1]; if (/^(https?:|#|mailto:)/.test(t)) continue;
      if (t.startsWith('../')) errors.push('relative cross-skill link in ' + posixRel(skillRoot, f) + ': ' + t);
    }
    for (const line of text.split('\n')) if (CURSOR_ONLY.some(r => r.test(line)) && !ALLOW_WORDS.some(w => line.includes(w))) errors.push('unexplained Cursor-only instruction in ' + posixRel(skillRoot, f) + ': ' + line.slice(0, 160));
  }
  const sourceCount = Object.keys(lock.sourceFiles).length;
  const adaptDir = opts.adaptDir || ADAPT_DIR;
  const patchFiles = fs.existsSync(adaptDir) ? fs.readdirSync(adaptDir).filter(x => x.endsWith('.patch')) : [];
  const expectedPatches = adaptedSlugs(lock).map(s => s + '.patch');
  const sourceByTarget = new Map(Object.keys(lock.sourceFiles).map(sp => [targetFromSource(sp), sp]));
  if (root === REPO_ROOT && opts.checkPatches !== false) {
    for (const f of patchFiles) if (!expectedPatches.includes(f)) errors.push('unexpected patch: ' + f);
    for (const f of expectedPatches) {
      const p = path.join(adaptDir, f);
      if (!fs.existsSync(p)) { errors.push('missing patch: ' + f); continue; }
      const t = readText(p);
      if (!t.trim()) { errors.push('empty patch: ' + f); continue; }
      const slug = f.slice(0, -'.patch'.length);
      const pairs = [...t.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map(m => [m[1], m[2]]);
      const hunks = pairs.map(p => p[0]);
      if (!hunks.length) errors.push('malformed patch (no diff header): ' + f);
      for (const [a, b] of pairs) if (a !== b || !a.startsWith('skills/' + slug + '/')) errors.push('patch path mismatch: ' + f + ': ' + a);
      const changed = new Set(Object.entries(lock.sourceFiles).filter(([sp, h]) => { const tt = targetFromSource(sp); return tt && tt.startsWith('skills/' + slug + '/') && lock.dshFiles[tt] !== h; }).map(([sp]) => targetFromSource(sp)));
      for (const c of changed) if (!hunks.includes(c)) errors.push('patch misses changed file: ' + f + ': ' + c);
      const pdir = path.join(SNAPSHOT_ROOT, 'pstack-patch-verify-' + process.pid + '-' + slug);
      fs.rmSync(pdir, { recursive: true, force: true });
      const ir = git(['init', '-q', pdir]); if (ir.status !== 0) errors.push('patch verify git init failed: ' + f + ': ' + (ir.stderr || '').trim());
      fs.cpSync(path.join(root, 'skills', slug), path.join(pdir, 'skills', slug), { recursive: true });
      try {
        const ar = git(['apply', '--reverse', '--whitespace=nowarn', p], { cwd: pdir });
        if (ar.status !== 0) errors.push('patch does not reverse-apply: ' + f + ': ' + (ar.stderr || '').trim().split('\n')[0]);
        else for (const ff of walkFiles(path.join(pdir, 'skills', slug))) {
          const rel = posixRel(pdir, ff); const sp = sourceByTarget.get(rel);
          if (!sp) errors.push('patch adds non-source file: ' + rel);
          else if (sha256File(ff) !== lock.sourceFiles[sp]) errors.push('patch replay differs from source: ' + rel);
        }
      } finally { fs.rmSync(pdir, { recursive: true, force: true }); }
    }
  }
  return { ok: errors.length === 0, errors, stats: { skills: names.length, sourceFiles: sourceCount, dshFiles: Object.keys(lock.dshFiles || {}).length, dshRefs, patches: expectedPatches.length } };
}

export function adaptedSlugs(lock) {
  const slugs = new Set();
  for (const [sp, h] of Object.entries(lock.sourceFiles || {})) {
    const t = targetFromSource(sp);
    if (t && (lock.dshFiles || {})[t] !== h) slugs.add(t.split('/')[1]);
  }
  return [...slugs].sort();
}

export function writeAdaptationPatches(lock = loadLock(), root = REPO_ROOT) {
  const slugs = new Set(adaptedSlugs(lock));
  const expected = new Set([...slugs].map(s => s + '.patch'));
  for (const f of fs.readdirSync(ADAPT_DIR).filter(x => x.endsWith('.patch'))) {
    if (!expected.has(f)) fs.rmSync(path.join(ADAPT_DIR, f), { force: true });
  }
  const tmp = path.join(UPGRADE_ROOT, '_patchgen');
  const snap = snapshotDir(lock.upstream.commit);
  for (const slug of [...slugs].sort()) {
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    const pairs = [];
    for (const sp of Object.keys(lock.sourceFiles)) { const t = targetFromSource(sp); if (t && t.startsWith('skills/' + slug + '/')) pairs.push([sp, t]); }
    if (git(['init', '-q', tmp]).status !== 0) throw new Error('patchgen: git init failed');
    git(['-C', tmp, 'config', 'user.email', 'pstack-upgrade@local']); git(['-C', tmp, 'config', 'user.name', 'pstack-upgrade']);
    for (const [sp, t] of pairs) { const f = path.join(tmp, t); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, readText(path.join(snap, sp)), 'utf8'); }
    let r = git(['-C', tmp, 'add', '-A']); if (r.status !== 0) throw new Error('patchgen add: ' + r.stderr);
    r = git(['-C', tmp, 'commit', '-qm', 'upstream']); if (r.status !== 0) throw new Error('patchgen commit: ' + r.stderr);
    fs.rmSync(path.join(tmp, 'skills', slug), { recursive: true, force: true });
    for (const t of Object.keys(lock.dshFiles).filter(x => x.startsWith('skills/' + slug + '/'))) { const f = path.join(tmp, t); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, readText(path.join(root, t)), 'utf8'); }
    r = git(['-C', tmp, 'add', '-A']); if (r.status !== 0) throw new Error('patchgen add2: ' + r.stderr);
    r = git(['-C', tmp, 'diff', '--cached', '--no-color', '--binary'], { cwd: tmp });
    const out = r.stdout;
    if (r.status !== 0 || !out) throw new Error('patchgen diff: ' + r.stderr);
    fs.writeFileSync(path.join(ADAPT_DIR, slug + '.patch'), out, 'utf8');
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return [...slugs].sort();
}

function git(args, opts = {}) {
  const r = spawnSync('git', args, { cwd: opts.cwd || REPO_ROOT, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: opts.timeout || 300000 });
  if (r.error) throw r.error;
  return r;
}
export function remoteMain(repository) {
  const r = git(['ls-remote', repository, 'refs/heads/main']);
  if (r.status !== 0) throw new Error('git ls-remote failed: ' + r.stderr.trim());
  const line = r.stdout.split(/\r?\n/).find(Boolean);
  if (!line) throw new Error('git ls-remote returned no main ref');
  return line.split(/\s+/)[0];
}
export function snapshotDir(commit) { return path.join(SNAPSHOT_ROOT, 'pstack-upstream-' + commit); }
export function ensureSnapshot(commit, repository = loadLock().upstream.repository) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('not a 40-char commit: ' + commit);
  const d = snapshotDir(commit);
  if (fs.existsSync(path.join(d, 'pstack/skills')) && fs.existsSync(path.join(d, 'pstack/plugin.json'))) {
    const r = git(['-C', d, 'rev-parse', 'HEAD']);
    if (r.status === 0 && r.stdout.trim() === commit) return d;
  }
  if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
  let r = git(['init', '-q', d]); if (r.status !== 0) throw new Error(r.stderr);
  r = git(['-C', d, 'remote', 'add', 'origin', repository]); if (r.status !== 0) throw new Error(r.stderr);
  r = git(['-C', d, 'sparse-checkout', 'init', '--cone']); if (r.status !== 0) throw new Error(r.stderr);
  r = git(['-C', d, 'sparse-checkout', 'set', 'pstack/skills', 'pstack/agents', 'pstack/plugin.json']); if (r.status !== 0) throw new Error(r.stderr);
  r = git(['-C', d, 'fetch', '-q', '--depth', '1', 'origin', commit]); if (r.status !== 0) throw new Error('fetch ' + commit + ': ' + r.stderr);
  r = git(['-C', d, 'checkout', '-q', 'FETCH_HEAD']); if (r.status !== 0) throw new Error(r.stderr);
  r = git(['-C', d, 'rev-parse', 'HEAD']); if (r.status !== 0 || r.stdout.trim() !== commit) throw new Error('snapshot HEAD mismatch for ' + commit);
  return d;
}

export function threeWay(currentText, oldText, newText) {
  const work = path.join(UPGRADE_ROOT, '_merge_work'); fs.mkdirSync(work, { recursive: true });
  const a = path.join(work, 'current'), b = path.join(work, 'old'), c = path.join(work, 'new');
  fs.writeFileSync(a, currentText); fs.writeFileSync(b, oldText); fs.writeFileSync(c, newText);
  const r = git(['merge-file', '-p', '--diff3', '--marker-size=7', a, b, c]);
  if (r.status !== 0 && r.status < 128) return { clean: false, text: r.stdout, blocks: r.status };
  if (r.status !== 0) throw new Error('git merge-file failed: ' + r.stderr);
  return { clean: true, text: r.stdout };
}

export function conflictBlocks(merged) {
  const ls = merged.split('\n'); const out = [];
  for (let i = 0; i < ls.length; i++) {
    if (!ls[i].startsWith('<<<<<<<')) continue;
    const start = i + 1; let j = i + 1; const ours = [];
    while (j < ls.length && !ls[j].startsWith('|||||||')) { ours.push(ls[j]); j++; }
    j++; const base = [];
    while (j < ls.length && !ls[j].startsWith('=======')) { base.push(ls[j]); j++; }
    j++; const theirs = [];
    while (j < ls.length && !ls[j].startsWith('>>>>>>>')) { theirs.push(ls[j]); j++; }
    out.push({ line: start, ours: ours.join('\n'), base: base.join('\n'), theirs: theirs.join('\n') }); i = j;
  }
  return out;
}

function slugFor(path) { return path.split('/')[1] || 'root'; }

export function buildPlan(target, root = REPO_ROOT) {
  const lock = loadLock();
  if (target === lock.upstream.commit) throw new Error('target equals pinned commit');
  const oldSnap = ensureSnapshot(lock.upstream.commit, lock.upstream.repository);
  const newSnap = ensureSnapshot(target, lock.upstream.repository);
  const oldMap = snapshotSourceMap(oldSnap); const newMap = snapshotSourceMap(newSnap);
  const d = compareSourceMaps(oldMap, newMap); const auto = [], conflicts = [];
  for (const sp of [...new Set([...Object.keys(oldMap), ...Object.keys(newMap)])].sort()) {
    const targetRel = targetFromSource(sp); if (!targetRel) throw new Error('no DSH target for ' + sp);
    const oldText = sp in oldMap ? readText(path.join(oldSnap, sp)) : null;
    const newText = sp in newMap ? readText(path.join(newSnap, sp)) : null;
    const curFile = path.join(root, targetRel); const curText = fs.existsSync(curFile) ? readText(curFile) : null;
    const dshSha256 = curText === null ? null : sha256Text(curText);
    if (oldText === newText) continue;
    if (oldText === null && newText !== null) { if (curText === null) auto.push({ target: targetRel, source: sp, action: 'add', text: newText }); else if (curText !== newText) conflicts.push({ target: targetRel, source: sp, reason: 'new-upstream-file-collides', theirs: newText, dshSha256, blocks: [{ line: 1, ours: curText, base: '', theirs: newText }], suggestion: unionText(curText, '', newText), why: '上游新增了这个文件，但 DSH 已有同路径文件；建议把两侧合成一份，保留 DSH 的路径/工具语义。' }); continue; }
    if (oldText !== null && newText === null) { if (curText === null) continue; if (curText === oldText) auto.push({ target: targetRel, source: sp, action: 'delete' }); else conflicts.push({ target: targetRel, source: sp, reason: 'deleted-but-dsh-edited', theirs: '', dshSha256, blocks: [{ line: 1, ours: curText, base: oldText, theirs: '' }], suggestion: curText, why: '上游删了这个文件，但 DSH 有改动。建议先保留当前 DSH 版；确认要跟随删除，选 --take theirs（会删文件）。' }); continue; }
    const r = threeWay(curText ?? '', oldText, newText);
    if (curText !== null && r.clean) auto.push({ target: targetRel, source: sp, action: 'modify', text: r.text });
    else if (curText === null) conflicts.push({ target: targetRel, source: sp, reason: 'missing-dsh-file', theirs: newText, dshSha256, blocks: [{ line: 1, ours: '', base: oldText, theirs: newText }], suggestion: newText, why: '上游这个文件还在，但 DSH 输出缺失；建议先采用上游文本再补回 DSH 适配。' });
    else conflicts.push({ target: targetRel, source: sp, reason: 'both-changed-same-text', theirs: newText, dshSha256, blocks: conflictBlocks(r.text), suggestion: unionText(curText, oldText, newText), why: '上游更新和我们的 DSH 适配都改到了同一段；读三栏后重写一句，别丢 DSH 的路径/工具语义。' });
  }
  return { target, from: lock.upstream.commit, fromVersion: lock.upstream.version, toVersion: readPluginVersion(newSnap), counts: { added: d.added.length, changed: d.changed.length, deleted: d.deleted.length }, auto, conflicts };
}

function unionText(curText, oldText, newText) {
  fs.mkdirSync(path.join(UPGRADE_ROOT, '_merge_work'), { recursive: true });
  const a = path.join(UPGRADE_ROOT, '_merge_work', 'current'), b = path.join(UPGRADE_ROOT, '_merge_work', 'old'), c = path.join(UPGRADE_ROOT, '_merge_work', 'new');
  fs.writeFileSync(a, curText); fs.writeFileSync(b, oldText); fs.writeFileSync(c, newText);
  const u = git(['merge-file', '-p', '--union', a, b, c]);
  return u.status === 0 ? u.stdout : curText;
}

function planPath(sha) { return path.join(UPGRADE_ROOT, sha, 'plan.json'); }
function statePath(sha) { return path.join(UPGRADE_ROOT, sha, 'state.json'); }
export function renderReport(p) {
  const L = ['# pstack-upgrade ' + p.from.slice(0, 12) + ' → ' + p.target.slice(0, 12), '', '- from: ' + p.from + ' (pstack ' + p.fromVersion + ')', '- to: ' + p.target + ' (pstack ' + p.toVersion + ')', '- changed: new ' + p.counts.added + ', changed ' + p.counts.changed + ', deleted ' + p.counts.deleted, '- auto: ' + p.auto.length + ' files; conflicts: ' + p.conflicts.length + ' files', ''];
  if (!p.conflicts.length) L.push('无冲突。可以运行 `node tools/pstack-upstream.mjs apply ' + p.target + '`。', '');
  p.conflicts.forEach((c, i) => {
    L.push('## ' + (i + 1) + '. ' + c.target + ':' + (c.blocks[0]?.line || 1), '', '原因: ' + c.reason, '');
    c.blocks.forEach((b, j) => {
      L.push('### 冲突 ' + (i + 1) + '.' + (j + 1), '', '**原句**', '```text', b.base || '(empty)', '```', '', '**上游改成**', '```text', b.theirs || '(deleted)', '```', '', '**我们改成**', '```text', b.ours || '(missing)', '```', '', '**建议改法**', '```text', (c.suggestion || b.ours || ''), '```', '', '**为什么**: ' + (c.why || ''), '');
    });
  });
  L.push('## 逐条作答', '', '`node tools/pstack-upstream.mjs resolve <sha> <file> --take suggested|ours|theirs|skip|custom`', '', '全部答完后运行 `node tools/pstack-upstream.mjs continue <sha>`。`node tools/pstack-upstream.mjs abort <sha>` 可回到升级前的 `skills/`。');
  return L.join('\n') + '\n';
}

export function cmdCheck(args) {
  const json = args.includes('--json'); const pos = args.find(x => !x.startsWith('--'));
  const lock = loadLock(); const target = pos || remoteMain(lock.upstream.repository);
  if (!/^[0-9a-f]{40}$/.test(target)) throw new Error('not a commit sha: ' + target);
  if (target === lock.upstream.commit) { console.log(json ? JSON.stringify({ upToDate: true, commit: target, version: lock.upstream.version }) : 'up to date: pstack ' + lock.upstream.version + ' @ ' + target); return 0; }
  const snap = ensureSnapshot(target, lock.upstream.repository); const map = snapshotSourceMap(snap); const d = compareSourceMaps(lock.sourceFiles, map);
  if (json) console.log(JSON.stringify({ upToDate: false, from: lock.upstream.commit, to: target, version: readPluginVersion(snap), added: d.added.length, changed: d.changed.length, deleted: d.deleted.length, addedFiles: d.added, changedFiles: d.changed, deletedFiles: d.deleted }));
  else { console.log('update available: pstack ' + readPluginVersion(snap) + ' @ ' + target); console.log('new ' + d.added.length + ', changed ' + d.changed.length + ', deleted ' + d.deleted.length); for (const x of d.added) console.log('new ' + x); for (const x of d.changed) console.log('changed ' + x); for (const x of d.deleted) console.log('deleted ' + x); }
  return 0;
}

export function cmdPlan(args) {
  const target = args.find(x => !x.startsWith('--')); if (!target) throw new Error('usage: plan <sha>');
  const sd = statePath(target); if (fs.existsSync(sd) && JSON.parse(fs.readFileSync(sd, 'utf8')).status === 'in-progress') { console.log('in-progress upgrade exists for ' + target + '; resolve conflicts or abort first'); return 2; }
  const lock = loadLock(); const le = localLockErrors(lock); if (le.length) { console.error(le.join('\n')); return 1; }
  const p = buildPlan(target); p.sourceCount = Object.keys(lock.sourceFiles).length;
  fs.mkdirSync(path.join(UPGRADE_ROOT, target), { recursive: true }); fs.writeFileSync(planPath(target), JSON.stringify(p, null, 2) + '\n');
  fs.writeFileSync(path.join(UPGRADE_ROOT, target, 'conflicts.md'), renderReport(p), 'utf8');
  const stage = path.join(UPGRADE_ROOT, target, 'stage'); fs.rmSync(stage, { recursive: true, force: true });
  for (const a of p.auto) if (a.text !== undefined) { const f = path.join(stage, a.target); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, a.text); }
  console.log('plan ' + target + ': new ' + p.counts.added + ', changed ' + p.counts.changed + ', deleted ' + p.counts.deleted + '; auto ' + p.auto.length + ', conflicts ' + p.conflicts.length);
  console.log('report: ' + path.join('_tmp','pstack-upgrade',target,'conflicts.md'));
  return p.conflicts.length ? 3 : 0;
}

function writeState(target, st) { fs.writeFileSync(statePath(target), JSON.stringify(st, null, 2) + '\n'); }

export function cmdApply(args) {
  const target = args.find(x => !x.startsWith('--')); if (!target) throw new Error('usage: apply <sha>');
  const p = JSON.parse(fs.readFileSync(planPath(target), 'utf8')); const lock = loadLock();
  if (localLockErrors(lock).length) { console.error(localLockErrors(lock).join('\n')); return 1; }
  if (fs.existsSync(statePath(target))) { console.log('state exists: ' + statePath(target)); return 2; }
  const bdir = path.join(UPGRADE_ROOT, target, 'backup'); fs.rmSync(bdir, { recursive: true, force: true }); fs.mkdirSync(bdir, { recursive: true }); fs.cpSync(path.join(REPO_ROOT, 'skills'), path.join(bdir, 'skills'), { recursive: true });
  for (const a of p.auto) { const dst = path.join(REPO_ROOT, a.target); if (a.action === 'delete') { fs.rmSync(dst, { force: true }); let d = path.dirname(dst); while (fs.existsSync(d) && d !== path.join(REPO_ROOT, 'skills') && fs.readdirSync(d).length === 0) { fs.rmdirSync(d); d = path.dirname(d); } } else { const src = path.join(UPGRADE_ROOT, target, 'stage', a.target); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, fs.readFileSync(src, 'utf8')); } }
  const st = { schemaVersion: 1, status: 'in-progress', from: lock.upstream.commit, fromVersion: lock.upstream.version, to: target, toVersion: p.toVersion, startedAt: new Date().toISOString(), autoApplied: p.auto.length, conflicts: p.conflicts.map(c => ({ ...c, resolution: null })) }; writeState(target, st);
  if (st.conflicts.length) { console.log('applied ' + p.auto.length + ' auto files; ' + st.conflicts.length + ' conflict files left untouched. Status: in-progress.'); console.log('Read ' + path.join('_tmp','pstack-upgrade',target,'conflicts.md')); return 2; }
  return finishUpgrade(target);
}

export function cmdResolve(args) {
  const [target, file] = args; const ti = args.indexOf('--take'); const take = ti >= 0 ? args[ti + 1] : null; if (!target || !file || !take) throw new Error('usage: resolve <sha> <file> --take suggested|ours|theirs|skip|custom');
  const st = JSON.parse(fs.readFileSync(statePath(target), 'utf8')); const c = st.conflicts.find(x => x.target === file || x.source === file); if (!c) throw new Error('not a conflict: ' + file);
  const dst = path.join(REPO_ROOT, c.target);
  if (take === 'suggested') fs.writeFileSync(dst, c.suggestion || c.blocks[0].ours);
  else if (take === 'theirs') { if (c.reason === 'deleted-but-dsh-edited') fs.rmSync(dst, { force: true }); else fs.writeFileSync(dst, c.theirs ?? c.blocks?.[0]?.theirs ?? ''); }
  else if (take === 'ours' || take === 'skip') { /* leave the original DSH text */ }
  else if (take === 'custom') { if (!fs.existsSync(dst)) { console.error('file does not exist; create it first'); return 1; } if (c.dshSha256 === undefined) { console.error('state has no dshSha256; re-run plan and apply'); return 1; } if (sha256File(dst) === c.dshSha256) { console.error('file still equals the pre-resolution text; edit it first or use another --take'); return 1; } if (/^(<<<<<<<|=======|>>>>>>>)/m.test(readText(dst))) { console.error('conflict markers remain'); return 1; } }
  else throw new Error('unknown --take: ' + take);
  c.resolution = take; writeState(target, st); console.log('recorded ' + file + ' -> ' + take + '; unresolved ' + st.conflicts.filter(x => !x.resolution).length); return 0;
}

export function cmdStatus(args) {
  const target = args[0]; if (!target) throw new Error('usage: status <sha>');
  if (!fs.existsSync(statePath(target))) { console.log('no state for ' + target); return 1; }
  const st = JSON.parse(fs.readFileSync(statePath(target), 'utf8')); console.log('status: ' + st.status + ' ' + st.from.slice(0,12) + ' → ' + st.to.slice(0,12)); for (const c of st.conflicts || []) console.log((c.resolution ? '[resolved:' + c.resolution + '] ' : '[open] ') + c.target); return 0;
}

function gate(name, args) { const r = spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 32*1024*1024, timeout: 300000 }); console.log((r.status === 0 ? 'PASS ' : 'FAIL ') + name); if (r.status !== 0) console.error((r.stdout || '') + (r.stderr || '')); return r.status === 0; }

function finishUpgrade(target) {
  const st = JSON.parse(fs.readFileSync(statePath(target), 'utf8')); const unresolved = st.conflicts.filter(c => !c.resolution); if (unresolved.length) { console.error('unresolved conflicts: ' + unresolved.map(c => c.target).join(', ')); return 2; }
  const snap = ensureSnapshot(target); const newMap = snapshotSourceMap(snap); const dsh = {};
  for (const sp of Object.keys(newMap)) { const t = targetFromSource(sp); if (!t) throw new Error('no target for ' + sp); const f = path.join(REPO_ROOT, t); if (!fs.existsSync(f)) throw new Error('missing output ' + t); dsh[t] = sha256File(f); }
  const lock = loadLock(); const next = JSON.parse(JSON.stringify(lock)); next.upstream.commit = target; next.upstream.version = readPluginVersion(snap); next.sourceFiles = newMap; next.dshFiles = dsh;
  const pre = validatePort(next, REPO_ROOT, { checkPatches: false }); if (!pre.ok) { console.error(pre.errors.join('\n')); return 1; }
  const gs = ['check-preset.mjs','check-skill-root.mjs','check-subplugin-deploy.mjs'];
  for (const g of gs) if (!gate(g, ['tools/' + g])) return 1;
  if (!gate('deploy-plan --verify', ['tools/deploy-plan.mjs', '--verify'])) return 1;
  if (!gate('check-section-order', ['tools/check-section-order.mjs'])) return 1;
  if (!gate('check-overlay-layers', ['tools/check-overlay-layers.mjs'])) return 1;
  if (!gate('vendored --check', ['tools/vendored.mjs', '--check'])) return 1;
  const savedPatches = new Map(fs.readdirSync(ADAPT_DIR).filter(f => f.endsWith('.patch')).map(f => [f, fs.readFileSync(path.join(ADAPT_DIR, f))]));
  const restorePatches = () => { for (const f of fs.readdirSync(ADAPT_DIR).filter(x => x.endsWith('.patch'))) fs.rmSync(path.join(ADAPT_DIR, f), { force: true }); for (const [f, b] of savedPatches) fs.writeFileSync(path.join(ADAPT_DIR, f), b); };
  try { writeAdaptationPatches(next); } catch (e) { restorePatches(); throw e; }
  const v = validatePort(next); if (!v.ok) { restorePatches(); console.error(v.errors.join('\n')); return 1; }
  saveLock(next); st.status = 'complete'; writeState(target, st); console.log('complete: lock advanced to ' + target + ' (pstack ' + next.upstream.version + ')'); return 0;
}

export function cmdContinue(args) {
  const t = args[0]; if (!t) throw new Error('usage: continue <sha>');
  const st = JSON.parse(fs.readFileSync(statePath(t), 'utf8'));
  for (const c of st.conflicts) if (!c.resolution) {
    if (c.dshSha256 === undefined) { console.error('state has no dshSha256; re-run plan and apply'); return 1; }
    const f = path.join(REPO_ROOT, c.target);
    const stillDsh = c.dshSha256 === null ? !fs.existsSync(f) : fs.existsSync(f) && sha256File(f) === c.dshSha256;
    if (!stillDsh) { if (/^(<<<<<<<|=======|>>>>>>>)/m.test(readText(f))) { console.error('conflict markers remain: ' + c.target); return 2; } c.resolution = 'custom'; }
  }
  writeState(t, st); return finishUpgrade(t);
}

export function cmdAbort(args) {
  const target = args.find(x => !x.startsWith('--')); if (!target) throw new Error('usage: abort <sha>');
  if (fs.existsSync(statePath(target)) && JSON.parse(fs.readFileSync(statePath(target), 'utf8')).status === 'complete') { console.error('upgrade is complete; abort is only for in-progress upgrades'); return 1; }
  const backup = path.join(UPGRADE_ROOT, target, 'backup', 'skills'); if (!fs.existsSync(backup)) throw new Error('no backup for ' + target);
  fs.rmSync(path.join(REPO_ROOT, 'skills'), { recursive: true, force: true }); fs.cpSync(backup, path.join(REPO_ROOT, 'skills'), { recursive: true }); fs.rmSync(path.join(UPGRADE_ROOT, target), { recursive: true, force: true }); console.log('aborted: skills restored; lock unchanged'); return 0;
}

export function cmdVerify() { const lock = loadLock(); const v = validatePort(lock); if (!v.ok) { console.error(v.errors.join('\n')); return 1; } console.log('pstack-upstream verify OK: ' + JSON.stringify(v.stats)); return 0; }

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h') { console.log('usage: node tools/pstack-upstream.mjs check | plan <sha> | apply <sha> | status <sha> | resolve <sha> <file> --take suggested|ours|theirs|skip|custom | continue <sha> | abort <sha> | verify'); return 0; }
  if (cmd === 'check') return cmdCheck(rest); if (cmd === 'plan') return cmdPlan(rest); if (cmd === 'apply') return cmdApply(rest); if (cmd === 'resolve') return cmdResolve(rest); if (cmd === 'status') return cmdStatus(rest); if (cmd === 'continue') return cmdContinue(rest); if (cmd === 'abort') return cmdAbort(rest); if (cmd === 'verify') return cmdVerify();
  console.error('unknown command: ' + cmd); return 2;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(code => process.exitCode = code).catch(err => { console.error(String(err && err.message || err)); process.exitCode = 1; });
}
