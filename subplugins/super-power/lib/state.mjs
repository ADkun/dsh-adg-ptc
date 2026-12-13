// adg-super-power 的会话状态：**只记「关」**。没有记录 = 开。
//
// 为什么只记「关」：新会话、新装的机器、从别处导入的历史会话，默认都该是开的（用户定稿：
// 不搞装机时扫会话目录的初始 off 表）；记「开」会让表随使用无界增长，而「关」是一次明确
// 动作、量级天然有限，再加一条上限淘汰就干净了。
//
// 文件形状（$DSH_HOME/adg-super-power.json）：
//   { "v": 1, "off": { "<sessionId>": <关闭时刻 ms> } }
// 坏文件一律当空表读（宁可"都开"，也不要因为一个逗号让插件整条失效）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STORE_NAME = 'adg-super-power.json';
export const TEXT_NAME = 'adg-super-power.md';
export const STATE_VERSION = 1;
/** 表长上限：超过就按关闭时刻淘汰最旧的若干个。 */
export const MAX_OFF_ENTRIES = 500;

/** dsh 的用户根：与 settings / skill-inject 同一套解析（profile 目录优先，其次 DSH_HOME，最后 ~/.dsh）。 */
export function homeDir() {
  return process.env.DSH_PROFILE_DIR || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}
/** 技能根：思维框架正文从这里读，**不复制进本包**（避免两份同文漂移）。 */
export function skillsDir() {
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'skills');
}
export function stateFile(home = homeDir()) {
  return path.join(home, STORE_NAME);
}
export function textFile(home = homeDir()) {
  return path.join(home, TEXT_NAME);
}

// 会话 id 只认「一段标识符」：它来自 DOM 属性 / 导航栏，但**会**被写进文件、也会被 URL 带回来，
// 所以在这里挡一次（路径分隔符、空白、控制字符、超长串都进不来）。
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export function isSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value);
}

/** 原始字符串 → { id: 时刻 }。坏 JSON / 坏字段逐项丢掉，绝不抛。 */
export function parseState(raw) {
  const out = {};
  if (typeof raw !== 'string' || raw.trim() === '') return out;
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!data || typeof data !== 'object') return out;
  const table = data.off;
  if (!table || typeof table !== 'object' || Array.isArray(table)) return out;
  for (const id of Object.keys(table)) {
    if (!isSessionId(id)) continue;
    const at = Number(table[id]);
    if (!Number.isFinite(at) || at < 0) continue;
    out[id] = at;
  }
  return out;
}

/** { id: 时刻 } → 文件正文。空表也照写（留一个可读可改的骨架，不静默消失）。 */
export function serializeState(off) {
  const table = {};
  for (const id of Object.keys(off || {})) {
    if (!isSessionId(id)) continue;
    table[id] = Number(off[id]) || 0;
  }
  return JSON.stringify({ v: STATE_VERSION, off: table }, null, 2) + '\n';
}

export function readOff(file) {
  try {
    return parseState(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** 超上限时按时刻淘汰最旧的。副本进、副本出。 */
export function trimOff(off, limit = MAX_OFF_ENTRIES) {
  const ids = Object.keys(off || {});
  if (ids.length <= limit) return { ...(off || {}) };
  ids.sort((a, b) => (Number(off[a]) || 0) - (Number(off[b]) || 0));
  const next = { ...off };
  for (const id of ids.slice(0, ids.length - limit)) delete next[id];
  return next;
}

/** 写入 / 撤掉一个会话的记录：on === false 记「关」，on === true 删掉那条记录。 */
export function toggleOff(off, id, on, now = Date.now()) {
  const next = { ...(off || {}) };
  if (!isSessionId(id)) return next;
  if (on) delete next[id];
  else next[id] = Number(now) || 0;
  return trimOff(next);
}

/** 原子写：先写同目录临时文件再 rename —— 半截文件不会被下一次读取撞上。 */
export function writeState(file, off) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, serializeState(off), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* 临时文件清不掉也不值得掩盖原错 */
    }
    throw error;
  }
  return off;
}

/** 磁盘上一次完整的「读 → 改 → 写」；写盘失败时抛给调用方（路由据此答 500）。 */
export function setOff(file, id, on, now = Date.now()) {
  const next = toggleOff(readOff(file), id, on, now);
  writeState(file, next);
  return next;
}

/**
 * 这个会话此刻是开还是关。
 *
 * 判据（一次一层）：
 *   1. 自己有关闭记录 → 关（source 'self'）。
 *   2. 自己是子代理（origin === 'subagent'）且父会话有关闭记录 → 关（source 'parent'）。
 *      **实时**取父会话当前值（用户定稿：子代理跟着父会话走，不是出生快照）。
 *   3. 其余 → 开（source 'self'）。
 *
 * 只走一层：本 preset 的 BUILTIN_DENY 禁止子代理再委派，所以孙代理不存在；真出现深度 ≥ 2
 * 的会话时按"直接父会话"判 —— 这一点写在 design.md 的「已知边界」里，不假装能穿透。
 */
export function effectiveFor(header, off) {
  const id = header && header.id;
  if (!isSessionId(id)) return { on: true, source: 'self' };
  if (isOff(off, id)) return { on: false, source: 'self' };
  const parent = header.parentSession;
  if (header.origin === 'subagent' && isSessionId(parent)) {
    if (isOff(off, parent)) return { on: false, source: 'parent' };
    return { on: true, source: 'parent' };
  }
  return { on: true, source: 'self' };
}

export function isOff(off, id) {
  return isSessionId(id) && Object.prototype.hasOwnProperty.call(off || {}, id);
}
