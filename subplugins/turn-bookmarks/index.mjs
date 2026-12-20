/**
 * adg-turn-bookmarks — 宿主半边：一条同源读写路由，把每个会话的书签落在**该会话自己的目录**里。
 *
 * 为什么是会话目录（sidecar）而不是设置文件/用户根：用户明确要求"会话删掉时书签跟着消失、
 * 不留孤儿"。dsh 自己的会话目录正是这样一个"归这个会话所有、可放未来产物"的目录
 * （dsh-session-persistence-jsonl 的 format 里 sessionDir() 就是这么写的），删会话即删目录。
 *
 * 路由（前缀 /api/adg-turn-bookmarks）：
 *   GET    /                    -> { ok, sessions: [{ sessionId, project, updatedAt, turns, status }], counts }
 *                                  （聚合：列出所有有书签的会话并标注 active/archived/deleted，书签管理页用）
 *   GET    /<sessionId>  -> { ok, sessionId, turns, notes }（会话目录不在时也给空列表）
 *   PUT    /<sessionId>  <- { turns: number[], notes?: Record<string,string> }（整份替换）；目录不在 -> 409
 *   DELETE /<sessionId>  -> 删掉 sidecar
 *
 * 不注册任何工具、不写 preset，只挂一个 webServer prefix。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  MAX_TURNS,
  STORE_FILE,
  isSafeSessionId,
  normalizeNotes,
  normalizeTurns,
  parseStore,
  serializeStore,
  sessionDirCandidates,
} from './lib/bookmarks.mjs';
import { foldTurnPreviews, parseEventLines } from './lib/outline.mjs';

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 id。 */
export const name = 'adg-turn-bookmarks';

/** 同源路由前缀；会话 id 拼在它后面。 */
export const ROUTE_PATH = '/api/adg-turn-bookmarks';

const MAX_BODY_BYTES = 64 * 1024;

/** 同机调用方可能用的主机名（与 adg-settings 同一套同源栅栏）。 */
const LOOPBACK_NAMES = new Set(['127.0.0.1', '[::1]', '::1', 'localhost']);

/** 会话数据的根目录：优先问 sessionPersistence 后端的真实 root，拿不到再按 env 兜底。 */
export function sessionsRoot(ctx) {
  const backend = ctx.get?.('sessionPersistence');
  const root = backend === null || backend === undefined ? undefined : backend.root;
  if (typeof root === 'string' && root !== '') return root;
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'sessions');
}

/** DSH 主目录（工作区归档集落在 <home>/storages/workspace.json）。 */
function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/** 归一化会话 id：去掉 'session-' 前缀、统一小写，用来和归档集比对。 */
export function normSessionId(value) {
  return String(value).replace(/^session-/i, '').toLowerCase();
}

/**
 * 读"已归档会话"集合：优先问 workspaceRegistry 服务，拿不到再读
 * <home>/storages/workspace.json 的 global.archivedSessionIds。
 * 都拿不到就当空集（分类退化为"只分活跃/已删除"，不阻塞页面）。
 * @returns {Set<string>} 归一化后的会话 id 集合
 */
export function archivedIdSet(ctx) {
  let raw = [];
  try {
    const registry = ctx.get?.('workspaceRegistry');
    if (registry !== null && registry !== undefined && Array.isArray(registry.archivedSessionIds)) {
      raw = registry.archivedSessionIds;
    }
  } catch {
    // 服务取不到走文件兜底
  }
  if (raw.length === 0) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dshHome(), 'storages', 'workspace.json'), 'utf8'));
      const list = data && data.global && data.global.archivedSessionIds;
      if (Array.isArray(list)) raw = list;
    } catch {
      raw = [];
    }
  }
  const set = new Set();
  for (const value of raw) set.add(normSessionId(value));
  return set;
}

/** 会话目录里是否还有会话日志文件（有=会话还在；只剩书签 sidecar=会话已删）。 */
export function dirHasSessionLog(dir) {
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch {
    return false;
  }
  for (const file of files) {
    if (/\.jsonl(\.zstd)?$/i.test(file)) return true;
  }
  return false;
}

/** 在 <root>/<projectSlug>/<sessionDirName> 里找这个会话的目录；找不到返回 undefined。 */
export function locateSessionDir(root, sessionId) {
  const names = sessionDirCandidates(sessionId);
  if (names.length === 0) return undefined;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    for (const candidateName of names) {
      const candidate = path.join(root, entry.name, candidateName);
      try {
        if (fs.statSync(candidate).isDirectory()) return candidate;
      } catch {
        // 不存在就换下一个候选
      }
    }
  }
  return undefined;
}

const LOG_FILE_RE = /\.jsonl(\.zstd)?$/i;

/** 会话目录里的日志文件（按名排序）；没有则空数组。 */
function sessionLogFiles(dir) {
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return files.filter(name => LOG_FILE_RE.test(name)).sort();
}

/** 读一个会话目录的全部日志并解码为文本（.zstd 解压失败/无 zstd 支持则跳过该文件）；多文件按名拼接。 */
function readSessionLogText(dir) {
  const files = sessionLogFiles(dir);
  if (files.length === 0) return '';
  const parts = [];
  for (const name of files) {
    let buffer;
    try {
      buffer = fs.readFileSync(path.join(dir, name));
    } catch {
      continue;
    }
    try {
      if (/\.zstd$/i.test(name)) {
        if (typeof zlib.zstdDecompressSync !== 'function') continue; // 旧 node 无 zstd：预览留空，不报错
        parts.push(zlib.zstdDecompressSync(buffer).toString('utf8'));
      } else {
        parts.push(buffer.toString('utf8'));
      }
    } catch {
      // 坏 zstd 帧等：跳过这一份，别让整页 500
    }
  }
  return parts.join('\n');
}

/** 日志签名（文件名:大小:mtime），用于折叠缓存失效；日志没动就不重算。 */
function logSignature(dir) {
  return sessionLogFiles(dir)
    .map(name => {
      try {
        const stat = fs.statSync(path.join(dir, name));
        return name + ':' + stat.size + ':' + stat.mtimeMs;
      } catch {
        return name + ':?';
      }
    })
    .join('|');
}

/** 目录 -> {sig, previews} 的折叠缓存（同一日志签名命中即复用）。 */
const previewsCache = new Map();

/**
 * 某会话"全部轮次"的问答预览（带缓存，按日志签名失效）。
 * 供聚合与测试复用；读不到日志、坏帧、无 zstd 支持都退化为空对象，绝不抛。
 * @param {string} dir 会话目录绝对路径
 * @returns {Record<string, {prompt: string, response: string}>}
 */
export function sessionTurnPreviews(dir) {
  const sig = logSignature(dir);
  const cached = previewsCache.get(dir);
  if (cached !== undefined && cached.sig === sig) return cached.previews;
  const text = readSessionLogText(dir);
  const previews = text === '' ? {} : foldTurnPreviews(parseEventLines(text));
  previewsCache.set(dir, { sig, previews });
  return previews;
}

/** 读 sidecar（不存在或损坏都当空书签、空注释）。 */
function readStore(file) {
  try {
    return parseStore(fs.readFileSync(file, 'utf8'));
  } catch {
    return { turns: [], notes: {} };
  }
}

/** 原子写 sidecar（临时文件 + rename、0600、目录不存在先建）。 */
function writeStore(file, turns, notes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, serializeStore(turns, notes), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** 把一个 Host/Origin/Referer 值拆成 {scheme, hostname, port}，缺端口按协议补。 */
function authorityOf(value, defaultScheme) {
  const scheme = defaultScheme === undefined ? 'http' : defaultScheme;
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url;
  try {
    url = new URL(value.includes('://') ? value.trim() : scheme + '://' + value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port;
  return { scheme: url.protocol.replace(':', ''), hostname: url.hostname.toLowerCase(), port };
}

/**
 * 同源栅栏：connection 服务在场时以它的判定为谁，否则结构复刻
 * （Host 必须回环 / 不许 cross-site fetch / Origin 与 Referer 的 authority 必须与 Host 一致）。
 */
function rejectionFor(req, connection) {
  if (connection && typeof connection.admit === 'function') {
    try {
      const admission = connection.admit(req);
      if (admission && typeof admission === 'object' && 'rejection' in admission) return admission.rejection;
      return undefined;
    } catch {
      // 抛错的 connection 服务退回结构复刻，别把每个请求都答成 500
    }
  }
  const host = authorityOf(req.headers.host);
  if (host === null || !LOOPBACK_NAMES.has(host.hostname)) return 403;
  const fetchSite = req.headers['sec-fetch-site'];
  if (String(fetchSite === undefined ? '' : fetchSite).toLowerCase() === 'cross-site') return 403;
  const sameSiteHeaders = ['origin', 'referer'];
  for (const header of sameSiteHeaders) {
    const raw = req.headers[header];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const authority = authorityOf(raw.trim());
    if (authority === null) return 403;
    if (
      authority.scheme !== host.scheme ||
      authority.hostname !== host.hostname ||
      authority.port !== host.port
    ) {
      return 403;
    }
  }
  return undefined;
}

/** 读一个 JSON 请求体，读不出来就答 {}（与 adg-settings 同一套口径）。 */
function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy?.();
        finish({});
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        finish({});
      }
    });
    req.on('error', () => finish({}));
  });
}

/**
 * 列出所有"有书签"的会话（书签管理页用），并给每条标注状态：
 *   active   —— 会话日志还在、未归档 → 主列表
 *   archived —— 会话日志还在、已归档 → 「已归档」页
 *   deleted  —— 会话日志已不在（只剩书签 sidecar）→ 维护时清理
 *
 * 以磁盘为准：sidecar 在 = 有书签；日志在 = 会话还在；archivedSessionIds = 归档集。
 * 不调 sessionPersistence.list()（那要读全库 header，进页面会慢）——本函数只扫 sidecar 并核对状态。
 * 空书签不列。读不到根目录给空列表（页面表现"还没有书签"）。
 * @returns {Promise<{ok: true, sessions: Array<object>, counts: object}>}
 */
export async function listBookmarkedSessions(ctx) {
  const root = sessionsRoot(ctx);
  const archived = archivedIdSet(ctx);
  const records = [];
  let slugEntries = [];
  try {
    slugEntries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    slugEntries = [];
  }
  for (const slug of slugEntries) {
    if (!slug.isDirectory()) continue;
    const slugPath = path.join(root, slug.name);
    let sessionEntries = [];
    try {
      sessionEntries = fs.readdirSync(slugPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessionEntries) {
      if (!session.isDirectory()) continue;
      const dirPath = path.join(slugPath, session.name);
      const file = path.join(dirPath, STORE_FILE);
      let updatedAt;
      let store;
      try {
        updatedAt = fs.statSync(file).mtimeMs;
        store = readStore(file);
      } catch {
        continue; // 没有 sidecar 的会话不是书签会话
      }
      const { turns, notes } = store;
      if (turns.length === 0) continue;
      const hasLog = dirHasSessionLog(dirPath);
      const isArchived =
        hasLog && sessionDirCandidates(session.name).some((candidate) => archived.has(normSessionId(candidate)));
      const allPreviews = hasLog ? sessionTurnPreviews(dirPath) : {};
      const previews = [];
      for (const turn of turns) {
        const entry = allPreviews[String(turn)];
        if (entry !== undefined && (entry.prompt !== '' || entry.response !== '')) {
          previews.push({ turn, prompt: entry.prompt, response: entry.response });
        }
      }
      records.push({
        sessionId: session.name,
        project: slug.name,
        updatedAt,
        turns,
        notes,
        status: hasLog ? (isArchived ? 'archived' : 'active') : 'deleted',
        previews,
      });
    }
  }
  records.sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0));
  const counts = { active: 0, archived: 0, deleted: 0 };
  for (const record of records) counts[record.status] += 1;
  return { ok: true, sessions: records, counts };
}

const ERROR_TEXT = { 401: 'unauthorized', 403: 'forbidden' };

/**
 * cordis 插件入口。
 * @param {{inject?: Function, effect?: Function, get?: Function, logger?: object}} ctx
 */
export function apply(ctx) {
  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(
      () =>
        scoped.webServer.register({
          kind: 'prefix',
          path: ROUTE_PATH,
          handler: async (req, res) => {
            const send = (status, payload) => {
              const body = JSON.stringify(payload);
              res.writeHead(status, {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
                'content-length': Buffer.byteLength(body),
              });
              res.end(body);
            };

            const rejection = rejectionFor(req, ctx.get('connection'));
            if (rejection !== undefined) {
              return send(rejection === 401 ? 401 : 403, { error: ERROR_TEXT[rejection] || 'forbidden' });
            }

            const method = String(req.method === undefined ? 'GET' : req.method).toUpperCase();
            const url = new URL(req.url === undefined ? '/' : req.url, 'http://localhost');

            // 聚合入口：GET <前缀> 或 <前缀>/ 列出所有有书签的会话（书签管理页用）。
            if (url.pathname === ROUTE_PATH || url.pathname === ROUTE_PATH + '/') {
              if (method !== 'GET') return send(405, { error: 'method not allowed' });
              return send(200, await listBookmarkedSessions(ctx));
            }

            const rest = url.pathname
              .slice(ROUTE_PATH.length)
              .replace(/^[/]+/, '')
              .replace(/[/]+$/, '');
            if (rest === '') return send(404, { error: 'session id required in path' });

            let sessionId;
            try {
              sessionId = decodeURIComponent(rest);
            } catch {
              return send(400, { error: 'bad session id' });
            }
            if (!isSafeSessionId(sessionId)) return send(400, { error: 'bad session id' });

            const dir = locateSessionDir(sessionsRoot(ctx), sessionId);
            const file = dir === undefined ? undefined : path.join(dir, STORE_FILE);

            if (method === 'GET') {
              const store = file === undefined ? { turns: [], notes: {} } : readStore(file);
              return send(200, { ok: true, sessionId, turns: store.turns, notes: store.notes });
            }

            if (method === 'DELETE') {
              if (file !== undefined) {
                try {
                  fs.rmSync(file, { force: true });
                } catch (failure) {
                  ctx.logger?.warn?.('adg-turn-bookmarks: could not clear bookmarks (' + String(failure) + ')');
                  return send(500, { error: 'could not clear: ' + String(failure) });
                }
              }
              return send(200, { ok: true, sessionId, turns: [], notes: {} });
            }

            if (method !== 'PUT') return send(405, { error: 'method not allowed' });

            const parsed = await readJson(req);
            const box = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
            if (box === null || !Array.isArray(box.turns)) {
              return send(400, { error: 'body must be { turns: number[], notes?: object }' });
            }
            if (box.turns.length > MAX_TURNS) {
              return send(400, { error: 'too many bookmarks (max ' + MAX_TURNS + ')' });
            }
            if (dir === undefined) {
              return send(409, { error: 'session directory not found', sessionId });
            }
            const turns = normalizeTurns(box.turns);
            const notes = normalizeNotes(box.notes, turns);
            try {
              writeStore(file, turns, notes);
            } catch (failure) {
              ctx.logger?.warn?.('adg-turn-bookmarks: could not save bookmarks (' + String(failure) + ')');
              return send(500, { error: 'could not save: ' + String(failure) });
            }
            return send(200, { ok: true, sessionId, turns, notes });
          },
        }),
      'adg-turn-bookmarks: bookmarks api',
    );
  });
}
