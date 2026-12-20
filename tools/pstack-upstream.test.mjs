import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  ADAPT_DIR, LOCK_PATH, REPO_ROOT, TOOL_DIR, adaptedSlugs, buildPlan, compareSourceMaps, conflictBlocks,
  ensureSnapshot, loadLock, localLockErrors, normalizeText, readText, renderReport, sha256Text,
  skillNamesFromLock, targetFromSource, threeWay, validatePort,
} from './pstack-upstream.mjs';

const lock = loadLock();
const tmpRoot = path.join(REPO_ROOT, '_tmp', 'pstack-upstream-test-' + process.pid);
fs.mkdirSync(tmpRoot, { recursive: true });
test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
function miniHarness(text) {
  const d = path.join(tmpRoot, 'mini-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(path.join(d, 'skills', 'arena'), { recursive: true });
  fs.writeFileSync(path.join(d, 'skills', 'arena', 'SKILL.md'), text);
  const mini = JSON.parse(JSON.stringify(lock));
  mini.sourceFiles = { 'pstack/skills/arena/SKILL.md': lock.sourceFiles['pstack/skills/arena/SKILL.md'] };
  mini.dshFiles = { 'skills/arena/SKILL.md': sha256Text(text) };
  return { d, mini };
}
const goodArena = readText(path.join(REPO_ROOT, 'skills', 'arena', 'SKILL.md'));

test('normalizeText: CRLF and BOM become canonical LF; sha256 is stable', () => {
  assert.equal(normalizeText('\uFEFFa\r\nb\r\n'), 'a\nb\n');
  assert.equal(sha256Text('a\n'), sha256Text('a\n'));
});
test('lock: 607 source hashes = 605 skills + 2 agent personas; 60 skill names; 607 DSH outputs', () => {
  assert.equal(Object.keys(lock.sourceFiles).length, 607);
  assert.equal(Object.keys(lock.dshFiles).length, 607);
  assert.equal(skillNamesFromLock(lock).length, 60);
  assert.equal(lock.upstream.commit.length, 40);
  assert.equal(lock.upstream.version, '0.15.51');
});
test('validatePort passes on the delivered tree and reports the 20 sidecars', () => {
  const v = validatePort(lock);
  assert.deepEqual(v.errors, []);
  assert.equal(v.stats.skills, 60);
  assert.equal(v.stats.patches, 20);
  assert.ok(v.stats.dshRefs > 0);
});
test('localLockErrors catches a tampered dsh file hash or missing output', () => {
  const bad = JSON.parse(JSON.stringify(lock));
  bad.dshFiles['skills/arena/SKILL.md'] = '0'.repeat(64);
  assert.ok(localLockErrors(bad).some(x => x.includes('differs from lock')));
  bad.dshFiles['skills/arena/SKILL.md'] = lock.dshFiles['skills/arena/SKILL.md'];
  delete bad.dshFiles['skills/arena/SKILL.md'];
  assert.ok(localLockErrors(bad).some(x => x.includes('missing DSH output')));
});
test('compareSourceMaps classifies new, changed and deleted', () => {
  const a = { a: '1', b: '2', c: '3' };
  const b = { a: '1', b: 'x', d: '4' };
  assert.deepEqual(compareSourceMaps(a, b), { added: ['d'], changed: ['b'], deleted: ['c'] });
});
test('targetFromSource maps skills and only the two referenced agent personas', () => {
  assert.equal(targetFromSource('pstack/skills/arena/SKILL.md'), 'skills/arena/SKILL.md');
  assert.equal(targetFromSource('pstack/agents/poteto-agent.md'), 'skills/poteto-mode/poteto-agent.md');
  assert.equal(targetFromSource('pstack/agents/comment-sicko.md'), 'skills/no-comments/comment-sicko.md');
  assert.equal(targetFromSource('pstack/agents/nope.md'), null);
});
test('frontmatter validation rejects a skill that is not hidden from the model', () => {
  const text = goodArena.replace('disable-model-invocation: true', 'disable-model-invocation: false');
  const { d, mini } = miniHarness(text);
  assert.ok(validatePort(mini, d).errors.some(x => x.includes('not hidden from model')));
});
test('cross-skill validation finds a dangling DSH absolute-path reference', () => {
  const text = goodArena + '\nRead `${DSH_HOME:-~/.dsh}/skills/no-such/SKILL.md` first.\n';
  const { d, mini } = miniHarness(text);
  assert.ok(validatePort(mini, d).errors.some(x => x.includes('dangling DSH skill ref')));
});
test('Cursor-only validation flags an unexplained subagent_type line', () => {
  const { d, mini } = miniHarness(goodArena + '\nSpawn Task via subagent_type: special.\n');
  assert.ok(validatePort(mini, d).errors.some(x => x.includes('unexplained Cursor-only')));
});
test('threeWay: disjoint edits merge clean; same-line edits conflict and can be parsed', () => {
  const clean = threeWay('our\nbase\n', 'base\n', 'base\ntheir\n');
  assert.equal(clean.clean, true);
  assert.equal(clean.text, 'our\nbase\ntheir\n');
  const bad = threeWay('ours\nbase\n', 'base\n', 'theirs\nbase\n');
  assert.equal(bad.clean, false);
  const blocks = conflictBlocks(bad.text);
  assert.equal(blocks.length, 1);
  assert.match(blocks[0].ours, /ours/);
  assert.match(blocks[0].theirs, /theirs/);
});
test('conflict report exposes all five user-facing fields and file:line', () => {
  const p = { from: 'a'.repeat(40), target: 'b'.repeat(40), fromVersion: '0.15.51', toVersion: '0.15.52', counts: { added: 0, changed: 1, deleted: 0 }, auto: [], conflicts: [{ target: 'skills/arena/SKILL.md', reason: 'both-changed-same-text', blocks: [{ line: 12, base: 'base text', theirs: 'upstream text', ours: 'dsh text' }], suggestion: 'merged text', why: 'why text' }] };
  const md = renderReport(p);
  for (const s of ['**原句**', '**上游改成**', '**我们改成**', '**建议改法**', '**为什么**', 'skills/arena/SKILL.md:12']) assert.ok(md.includes(s), s);
});
test('every adapted slug has exactly one unified-diff sidecar covering its change', () => {
  const names = new Set();
  for (const [sp, h] of Object.entries(lock.sourceFiles)) { const t = targetFromSource(sp); if (t && lock.dshFiles[t] !== h) { if (sp.startsWith('pstack/skills/')) names.add(sp.split('/')[2]); else if (sp.includes('poteto-agent')) names.add('poteto-mode'); else if (sp.includes('comment-sicko')) names.add('no-comments'); } }
  assert.equal(names.size, 20);
  for (const n of names) assert.ok(fs.existsSync(path.join(ADAPT_DIR, n + '.patch')), n);
});
test('all patches replay from upstream (skills + agent personas) and equal the delivered files', () => {
  const snap = ensureSnapshot(lock.upstream.commit, lock.upstream.repository);
  const work = path.join(tmpRoot, 'replay'); fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: work });
  function walk(d) { let a = []; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? a.push(...walk(p)) : a.push(p); } return a; }
  for (const sp of Object.keys(lock.sourceFiles)) { const t = targetFromSource(sp); const d = path.join(work, t); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, readText(path.join(snap, sp))); }
  for (const f of fs.readdirSync(ADAPT_DIR).filter(x => x.endsWith('.patch'))) { const r = spawnSync('git', ['apply', '--whitespace=nowarn', path.join(ADAPT_DIR, f)], { cwd: work, encoding: 'utf8' }); assert.equal(r.status, 0, f + ': ' + r.stderr); }
  for (const f of walk(work + '/skills')) { const rel = path.relative(work + '/skills', f).replaceAll('\\', '/'); assert.equal(normalizeText(fs.readFileSync(f, 'utf8')), readText(path.join(REPO_ROOT, 'skills', rel)), rel); }
});
function fakeCliRepo(tag) {
  const d = path.join(tmpRoot, 'cli-' + tag); fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(path.join(d, 'tools'), { recursive: true }); fs.mkdirSync(path.join(d, 'skills', 'arena'), { recursive: true });
  fs.copyFileSync(path.join(TOOL_DIR, 'pstack-upstream.mjs'), path.join(d, 'tools', 'pstack-upstream.mjs'));
  return d;
}
test('resolve --take theirs writes the full upstream text and deletes a file upstream deleted', () => {
  const sha = 'a'.repeat(40), d = fakeCliRepo('resolve');
  const p1 = path.join(d, 'skills', 'arena', 'SKILL.md'), p2 = path.join(d, 'skills', 'arena', 'gone.md');
  fs.writeFileSync(p1, 'OURS-TEXT\n'); fs.writeFileSync(p2, 'OURS-EDITED\n');
  const st = { schemaVersion: 1, status: 'in-progress', from: 'b'.repeat(40), to: sha, conflicts: [
    { target: 'skills/arena/SKILL.md', reason: 'both-changed-same-text', theirs: 'FULL UPSTREAM\n', blocks: [{ line: 1, ours: 'OURS-TEXT\n', base: 'BASE', theirs: 'BLOCK-ONLY' }], suggestion: 'MERGED\n', why: '', resolution: null },
    { target: 'skills/arena/gone.md', reason: 'deleted-but-dsh-edited', theirs: '', blocks: [{ line: 1, ours: 'OURS-EDITED\n', base: 'BASE', theirs: '' }], suggestion: 'OURS-EDITED\n', why: '', resolution: null },
  ] };
  const sf = path.join(d, '_tmp', 'pstack-upgrade', sha, 'state.json'); fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify(st));
  const cli = path.join(d, 'tools', 'pstack-upstream.mjs');
  let r = spawnSync(process.execPath, [cli, 'resolve', sha, 'skills/arena/SKILL.md', '--take', 'theirs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.readFileSync(p1, 'utf8'), 'FULL UPSTREAM\n');
  r = spawnSync(process.execPath, [cli, 'resolve', sha, 'skills/arena/gone.md', '--take', 'theirs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.existsSync(p2), false);
});
test('abort refuses an upgrade already marked complete', () => {
  const sha = 'c'.repeat(40), d = fakeCliRepo('abort');
  const sf = path.join(d, '_tmp', 'pstack-upgrade', sha, 'state.json'); fs.mkdirSync(path.dirname(sf), { recursive: true });
  fs.writeFileSync(sf, JSON.stringify({ schemaVersion: 1, status: 'complete', conflicts: [] }));
  const r = spawnSync(process.execPath, [path.join(d, 'tools', 'pstack-upstream.mjs'), 'abort', sha], { encoding: 'utf8' });
  assert.equal(r.status, 1); assert.match(r.stderr, /upgrade is complete/);
});
test('buildPlan rejects the pinned commit as its own target', () => {
  assert.throws(() => buildPlan(lock.upstream.commit), /target equals pinned commit/);
});
test('validatePort rejects a header-only sidecar that does not reverse-apply', () => {
  const ad = path.join(tmpRoot, 'patches');
  fs.cpSync(ADAPT_DIR, ad, { recursive: true });
  assert.equal(validatePort(lock, REPO_ROOT, { adaptDir: ad }).ok, true);
  const f = path.join(ad, 'arena.patch');
  const only = fs.readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('diff --git ')).join('\n') + '\n';
  fs.writeFileSync(f, only);
  const v = validatePort(lock, REPO_ROOT, { adaptDir: ad });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some(x => x.includes('patch does not reverse-apply: arena.patch')));
});
test('continue refuses an unresolved conflict whose file is still the full pre-resolution text', () => {
  const sha = 'd'.repeat(40), d = fakeCliRepo('continue-unresolved');
  const file = path.join(d, 'skills', 'arena', 'SKILL.md'), full = 'header\nbody line\nfooter\n';
  fs.writeFileSync(file, full);
  const st = { schemaVersion: 1, status: 'in-progress', from: 'b'.repeat(40), to: sha, conflicts: [{
    target: 'skills/arena/SKILL.md', reason: 'both-changed-same-text', theirs: 'NEW', blocks: [{ line: 2, ours: 'body line', base: 'old body', theirs: 'new body' }],
    suggestion: 'MERGED', why: '', dshSha256: sha256Text(full), resolution: null,
  }] };
  const sf = path.join(d, '_tmp', 'pstack-upgrade', sha, 'state.json'); fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify(st));
  const r = spawnSync(process.execPath, [path.join(d, 'tools', 'pstack-upstream.mjs'), 'continue', sha], { encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stderr, /unresolved conflicts/);
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).conflicts[0].resolution, null);
});
test('resolve --take custom rejects the unchanged pre-resolution file, then accepts a real edit', () => {
  const sha = 'e'.repeat(40), d = fakeCliRepo('resolve-custom');
  const file = path.join(d, 'skills', 'arena', 'SKILL.md'), full = 'header\nbody line\nfooter\n';
  fs.writeFileSync(file, full);
  const st = { schemaVersion: 1, status: 'in-progress', from: 'b'.repeat(40), to: sha, conflicts: [{
    target: 'skills/arena/SKILL.md', reason: 'both-changed-same-text', theirs: 'NEW', blocks: [{ line: 2, ours: 'body line', base: 'old body', theirs: 'new body' }],
    suggestion: 'MERGED', why: '', dshSha256: sha256Text(full), resolution: null,
  }] };
  const sf = path.join(d, '_tmp', 'pstack-upgrade', sha, 'state.json'); fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify(st));
  const cli = path.join(d, 'tools', 'pstack-upstream.mjs');
  let r = spawnSync(process.execPath, [cli, 'resolve', sha, 'skills/arena/SKILL.md', '--take', 'custom'], { encoding: 'utf8' });
  assert.equal(r.status, 1); assert.match(r.stderr, /still equals the pre-resolution text/);
  fs.writeFileSync(file, full.replace('body line', 'body line, edited'));
  r = spawnSync(process.execPath, [cli, 'resolve', sha, 'skills/arena/SKILL.md', '--take', 'custom'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /unresolved 0/);
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).conflicts[0].resolution, 'custom');
});
