// adg-health 的 cordis 插件入口：在宿主里自查一遍，有问题就把一句提示塞进系统提示词。
//
// 它做的三件事（判据见 AGENTS.md / design.md）：
//   1. 每次有新 agent（不含子代理）创建时，注册一段 systemPrompt section（order 50，落在
//      身份段之后、思考框架之前），正文只在**有坏项**时非空 —— 平时一个字都不占。
//   2. 跑一次体检：装配层（profile 的 dependencies / dsh.profile.bundles / node_modules）、
//      静态层（每个子插件 health.mjs 声明的外部名字，拿去装好的 DSH 包里找）、运行期层
//      （宿主的 pluginInventory：这个插件此刻是 active 还是 pending / failed）。
//   3. 有坏项（或 DSH 版本变了）就把证据追加进 <DSH_HOME>/adg-health.log，并写一份
//      adg-health.json 快照给命令行看。
//
// 契约三件套：name 必须等于 cordis.patch.yml 里 insert 行的 id；inject 只声明 systemPrompt。

import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContracts } from './lib/contracts.mjs';
import { createPackageIndex } from './lib/scan.mjs';
import { readProfile } from './lib/profile.mjs';
import { evaluate, summarize } from './lib/checks.mjs';
import { renderLog, renderSection, stamp } from './lib/report.mjs';
import { appendBlock, writeJsonAtomic } from './lib/log.mjs';
import { installedVersion, readVerified } from './lib/version.mjs';
import { hostPackageDirs } from './lib/locate.mjs';
import { readRuntimeStates } from './lib/runtime.mjs';
import { homeDir, logPath, statePath } from './lib/paths.mjs';

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 id。 */
export const name = 'adg-health';

/** 只依赖 systemPrompt 服务；别的（pluginInventory / loader）都用 ctx.get 软取。 */
export const inject = ['systemPrompt'];

/** section 名与位置：order 50 —— 身份段（-1000）之后、超能预算（99）与思考框架（100）之前。 */
export const SECTION_NAME = 'adg:health';
export const SECTION_ORDER = 50;

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGINS_ROOT = dirname(HERE);

/**
 * 插件入口。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  let text = '';
  let lastSignature = null;
  let inFlight = null;

  // 每次新 agent（不含子代理）创建时重算一遍：静态那层是进程内缓存（DSH 升级必须重启），
  // 运行期那层每次都问宿主（读的是内存表，便宜）。并发调用共用同一次来算。
  const refresh = () => {
    if (inFlight !== null) return inFlight;
    inFlight = check(ctx, lastSignature)
      .then((next) => {
        text = next.text;
        lastSignature = next.signature;
      })
      .catch(() => {})
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      const agent = payload?.agent;
      const agentCtx = agent?.ctx;
      if (agentCtx === undefined || agentCtx === null) return;
      // 子代理的回复用户看不到，别往它那儿塞这段。
      if (agent?.session?.header?.origin === 'subagent') return;
      try {
        agentCtx.systemPrompt.section({
          name: SECTION_NAME,
          order: SECTION_ORDER,
          complete: false,
          text: () => text,
        });
      } catch {
        // 单个 agent 注册失败不拖垮其它 agent —— 体检缺席的最坏后果就是"没人提醒"。
      }
      void refresh();
    });
    // 挂载时只预热"不变的那几样"（装好的 DSH 版本、装配、清单）：静态层要读几百个文件，
    // 先算好能让首轮回复就用上结果。这里**不算**运行期层 —— 刚启动时插件还在装载，
    // 那时读到的 loading / pending 是过渡态，不该用来判坏。
    void facts(ctx).catch(() => {});
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-health.check()');
}

/** 静态层 + 装配层 + 版本，进程内只算一次（DSH 升级必然要重启，进程活着这些就不变）。 */
let factsPromise = null;

function facts(ctx) {
  if (factsPromise === null) {
    factsPromise = buildFacts({ profileDir: profileDirOf(ctx) }).catch((error) => {
      // 失败不缓存：下一轮 agent/created 还能再试（只吞这一次，别让一个坏清单把整进程的体检废掉）。
      factsPromise = null;
      throw error;
    });
  }
  return factsPromise;
}

/**
 * 这个 profile 的目录在哪：宿主进程里 DSH_PROFILE_DIR 只是给模型 shell 的（宿主自己的 env 里没有），
 * 真正可靠的是宿主提供的 profileContext 服务（{ name, dir, home }）。两条都试，都没有就返回空串
 * （此时装配层整层跳过 —— 「查不到」不判坏）。
 * @param {any} ctx
 */
export function profileDirOf(ctx) {
  try {
    const context = typeof ctx?.get === 'function' ? ctx.get('profileContext') : undefined;
    if (typeof context?.dir === 'string' && context.dir !== '') return context.dir;
    if (typeof context?.name === 'string' && context.name !== '') {
      const home = typeof context.home === 'string' && context.home !== '' ? context.home : homeDir();
      return join(home, 'profiles', context.name);
    }
  } catch {
    // 服务不在或形状变了 —— 当作没有
  }
  // profileContext 优先：宿主进程的 env 里可能带着上一个 profile 的 DSH_PROFILE_DIR（从模型 shell 里再起一个 dsh 时）
  const fromEnv = process.env.DSH_PROFILE_DIR;
  return typeof fromEnv === 'string' ? fromEnv : '';
}

/**
 * 算一遍"不变的那几样"：装好的 DSH 在哪个版本、adg 验过哪个版本、这个 profile 的装配、
 * 以及全部清单。测试可以逐项传 overrides（不传就按真实环境取）。
 * @param {{packageDirs?: string[], profileDir?: string, contractsRoot?: string, contracts?: object[], verifiedFile?: string|null}} [overrides]
 */
export async function buildFacts(overrides = {}) {
  const dirs = overrides.packageDirs ?? (await hostPackageDirs());
  const profileDir = overrides.profileDir !== undefined
    ? overrides.profileDir
    : (typeof process.env.DSH_PROFILE_DIR === 'string' ? process.env.DSH_PROFILE_DIR : '');
  const verifiedFile = overrides.verifiedFile !== undefined ? overrides.verifiedFile : join(HERE, 'verified.json');
  const verified = verifiedFile === null ? null : await readVerified(verifiedFile);
  return {
    packages: createPackageIndex(dirs),
    version: await installedVersion(dirs),
    verified: verified === null ? null : verified.dsh,
    profileName: profileDir === '' ? null : basename(profileDir),
    profile: profileDir === '' ? null : await readProfile(profileDir),
    contracts: overrides.contracts ?? (await loadContracts(overrides.contractsRoot ?? PLUGINS_ROOT)),
  };
}

/**
 * 把 facts 判一遍，算出结果与会话里那段正文（不写盘 —— 写盘在 check()）。
 * @param {object} factsNow
 * @param {object|null} runtime
 * @returns {Promise<{results: object[], broken: object[], text: string, signature: string}>}
 */
export async function evaluateOnce(factsNow, runtime) {
  const results = await evaluate({
    contracts: factsNow.contracts,
    packages: factsNow.packages,
    profile: factsNow.profile,
    runtime,
  });
  const broken = summarize(results).broken;
  const text = broken.length === 0
    ? ''
    : renderSection({ version: factsNow.version, verified: factsNow.verified, results, logPath: logPath() });
  return { results, broken, text, signature: signatureOf(factsNow.version, broken) };
}

/**
 * 跑一次体检。
 * @param {any} ctx
 * @param {string|null} previousSignature 上一次写日志时的签名（相同就不重复写）
 * @returns {Promise<{text: string, signature: string}>}
 */
async function check(ctx, previousSignature) {
  const factsNow = await facts(ctx);
  const runtime = await readRuntimeStates(ctx);
  const { results, broken, text, signature } = await evaluateOnce(factsNow, runtime);
  const versionMoved = factsNow.version !== null && factsNow.verified !== null && factsNow.version !== factsNow.verified;
  if (broken.length > 0 || versionMoved) {
    if (signature !== previousSignature) {
      const at = stamp();
      await appendBlock(logPath(), renderLog({
        at,
        version: factsNow.version,
        verified: factsNow.verified,
        profileName: factsNow.profileName,
        results,
      }));
      await writeJsonAtomic(statePath(), {
        at: new Date().toISOString(),
        version: factsNow.version,
        verified: factsNow.verified,
        profile: factsNow.profileName,
        results: results.map((item) => ({
          plugin: item.plugin,
          feature: item.feature,
          state: item.state,
          phase: item.phase ?? null,
          problems: item.problems,
        })),
      });
    }
  }
  return { text, signature };
}

function signatureOf(version, broken) {
  return JSON.stringify([version, broken.map((item) => [item.plugin, item.problems])]);
}
