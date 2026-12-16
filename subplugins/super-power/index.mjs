// adg-super-power —— 「超能」开关：按会话决定要不要往 agent 的 pre-step 里追加一条用户角色提醒，
// 并给浏览器半边一条读写"这个会话关了吗"的同源路由。
//
// 注入源只有一份：$DSH_HOME/adg-super-power.md（整份原样，包在 system-reminder 外壳里）。
// 不再挂 systemPrompt section：agent/created 时为每个 agent 建一份内存投影，pre-step 只问投影，
// 开 / 关与正文改动都在**下一步**以一条新消息体现（见 lib/projection.mjs 的状态机）。
//
// 判据见 lib/state.mjs 的 effectiveFor()：自己关 → 关；子代理跟着父会话实时走；其余 → 开。
// 本插件不注册工具、不写进 preset/agent.cordis.yml（全局层同名注册会拖垮整个 profile）。
import { effectiveFor, isSessionId, isOff, readOff, stateFile, setOff, textFile } from './lib/state.mjs';
import { readInstructionText } from './lib/text.mjs';
import { SuperPowerProjection } from './lib/projection.mjs';
import { DEFAULT_SHORTCUT, formatShortcut, parseShortcut } from './lib/hotkey.mjs';
import { readShortcut } from './lib/user-settings.mjs';

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 `id`。 */
export const name = 'adg-super-power';

/** 宿主半边不依赖任何服务；路由那一半用 ctx.inject 现问 webServer，没有 HTTP 载体就只少一条路由。 */
export const inject = [];

/** 浏览器半边的同源路由（比 /api 长，webServer 按最长前缀优先派发）。 */
export const ROUTE_PATH = '/api/adg-super-power';

/**
 * 浏览器半边要的「当前快捷键」载荷：把设置文件里存着的规范串解析成可匹配的结构
 * （四个修饰键布尔 + event.code + 人读 display）。读不出 / 解析不出就退回出厂默认，
 * 保证界面永远拿到一条**能匹配**的快捷键。
 *
 * @param {{settingsFile?: string}} [options] settingsFile 可覆盖设置文件路径（单测用）
 * @returns {{display: string, ctrl: boolean, alt: boolean, shift: boolean, meta: boolean, code: string}}
 */
export function shortcutPayload(options = {}) {
  const canonical = readShortcut(options.settingsFile);
  const chord = parseShortcut(canonical) ?? parseShortcut(DEFAULT_SHORTCUT);
  return {
    display: chord === null ? '' : formatShortcut(chord),
    ctrl: chord === null ? false : chord.ctrl,
    alt: chord === null ? false : chord.alt,
    shift: chord === null ? false : chord.shift,
    meta: chord === null ? false : chord.meta,
    code: chord === null ? '' : chord.code,
  };
}

const MAX_BODY_BYTES = 8 * 1024;
const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** 一次登录网地址的解析：只要 scheme / hostname / port 三格，用来比 Origin、Referer 与 Host 是否同源。 */
export function authorityOf(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '') return null;
  let url;
  try {
    url = new URL(text.includes('://') ? text : `http://${text}`);
  } catch {
    return null;
  }
  const scheme = url.protocol.replace(':', '');
  if (scheme !== 'http' && scheme !== 'https') return null;
  return { scheme, hostname: url.hostname.toLowerCase(), port: url.port || (scheme === 'https' ? '443' : '80') };
}

/**
 * 本插件 HTTP 面的同源栅栏（与 adg-settings 同一套判据）：composition 挂了 connection 服务就用
 * 它的判定，否则用一份结构等价的复刻 —— Host 必须回环、不许 cross-site fetch、Origin / Referer
 * 的 authority 必须与 Host 一致。放行返回 undefined，拒绝返回状态码。
 */
export function rejectionFor(req, connection) {
  if (connection && typeof connection.admit === 'function') {
    try {
      const admission = connection.admit(req);
      if (admission && typeof admission === 'object' && 'rejection' in admission) return admission.rejection;
      return undefined;
    } catch {
      // 抛错的 connection 服务是 composition 的问题：退回结构复刻，别把每个请求都答成 500。
    }
  }
  const host = authorityOf(req.headers.host);
  if (host === null || !LOOPBACK_NAMES.has(host.hostname)) return 403;
  if (String(req.headers['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return 403;
  for (const header of ['origin', 'referer']) {
    const raw = req.headers[header];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const authority = authorityOf(raw.trim());
    if (authority === null) return 403;
    if (authority.scheme !== host.scheme || authority.hostname !== host.hostname || authority.port !== host.port) return 403;
  }
  return undefined;
}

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
 * 给浏览器半边的答复：这个会话此刻开不开。`source` 说明判据来自自己还是父会话。
 *
 * 会话开了主题（route GET）而服务端还能找到这个 agent 时，就按它的真会话头算 —— 子代理会话
 * 被单独打开时，界面显示的必须是"跟着父会话"的那个值，不能只看自己的记录。
 */
function describe(ctx, id, off) {
  let header;
  try {
    header = ctx.get('agents')?.get?.(id)?.session?.header;
  } catch {
    header = undefined;
  }
  const effective = effectiveFor(header ?? { id }, off);
  return { ok: true, id, on: effective.on, source: effective.source, offCount: Object.keys(off).length };
}

/**
 * 插件入口。
 *
 * 投影与 pre-step 监听挂在 agent.ctx 上 —— agent 注销时随 scope 自动拆除；本插件自己的清理
 * 只负责拆 agent/created。单个 agent 的失败被吞掉，最坏后果只是这一轮没有提醒。
 */
export function apply(ctx) {
  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent;
        const session = agent?.session;
        const agentCtx = agent?.ctx;
        if (session === undefined || typeof agentCtx?.on !== 'function') return;
        const projection = new SuperPowerProjection(agentCtx, session);
        const textCache = {};
        const offStep = agentCtx.on('agent/pre-step', async ({ signal }, next) => {
          const decision = await next();
          if (decision?.kind !== 'enter' || signal?.aborted) return decision;
          try {
            const text = readInstructionText(textFile(), textCache);
            const message = projection.propose({ header: session.header, off: readOff(stateFile()), text });
            if (message === null) return decision;
            return { ...decision, messages: [...decision.messages, message] };
          } catch {
            // 正文读不出来 / 投影出错时保留原 decision：别让一条提示拖垮整轮。
            return decision;
          }
        });
        if (typeof agentCtx.effect === 'function') agentCtx.effect(() => () => offStep?.(), 'adg-super-power.pre-step()');
      } catch {
        // 单个 agent 的注册失败不拖垮其它 agent。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-super-power.injection()');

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
            if (rejection !== undefined) return send(rejection === 401 ? 401 : 403, { error: rejection === 401 ? 'unauthorized' : 'forbidden' });

            const url = new URL(req.url ?? '/', 'http://localhost');
            const route = url.pathname.slice(ROUTE_PATH.length).replace(/\/+$/, '') || '/';
            const method = String(req.method ?? 'GET').toUpperCase();

            // GET /config → 全局快捷键（浏览器半边据此匹配键盘事件；设置页改了它，下一轮重取即生效）。
            if (route === '/config') {
              if (method !== 'GET') return send(405, { error: 'method not allowed' });
              return send(200, { ok: true, shortcut: shortcutPayload() });
            }
            if (route !== '/session') return send(404, { error: 'not found' });

            const file = stateFile();

            if (method === 'GET') {
              const id = url.searchParams.get('id') ?? '';
              if (!isSessionId(id)) return send(400, { error: 'bad session id' });
              return send(200, describe(ctx, id, readOff(file)));
            }

            if (method !== 'POST') return send(405, { error: 'method not allowed' });

            const body = await readJson(req);
            const id = body && typeof body.id === 'string' ? body.id : '';
            if (!isSessionId(id)) return send(400, { error: 'bad session id' });
            if (typeof body.on !== 'boolean') return send(400, { error: 'on must be a boolean' });

            let off;
            try {
              off = setOff(file, id, body.on);
            } catch (error) {
              ctx.logger?.warn?.(`adg-super-power: could not save the switch (${error?.message ?? error})`);
              return send(500, { error: `could not save: ${error?.message ?? error}` });
            }
            ctx.logger?.info?.(`adg-super-power: session ${id} ${body.on ? 'on' : 'off'} (${Object.keys(off).length} off)`);
            // 答复一律报**有效态**（子代理那句可能是「跟着父会话」，与它自己的记录无关）：
            // 界面据此渲染，才不会出现「点了开还是灰的」这种死手势。
            return send(200, describe(ctx, id, off));
          },
        }),
      'adg-super-power: session api',
    );
  });
}
