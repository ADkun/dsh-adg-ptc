#!/usr/bin/env node
// adg 子插件体检（命令行那半边）。
//
// 做的事：把每个子插件 health.mjs 里声明的外部名字，拿装好的 DSH 包与各 profile 的装配
// 状态对着查一遍，打印一张表；有坏项就把证据写进 <DSH_HOME>/adg-health.log 并退出码 1。
//
// 用法：
//   node tools/check-plugins-health.mjs
//   node tools/check-plugins-health.mjs --dsh-package "C:/Users/me/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh"
//   node tools/check-plugins-health.mjs --profile web --no-log
//
// 退出码：0 全过 / 1 有坏项 / 2 用法错或找不到装好的 DSH（仓库约定：2 = 读不到目标）。

import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContracts } from '../subplugins/health/lib/contracts.mjs';
import { createPackageIndex } from '../subplugins/health/lib/scan.mjs';
import { listProfiles, readProfile } from '../subplugins/health/lib/profile.mjs';
import { evaluate, summarize } from '../subplugins/health/lib/checks.mjs';
import { renderLog, renderTable, stamp } from '../subplugins/health/lib/report.mjs';
import { appendBlock, readJson } from '../subplugins/health/lib/log.mjs';
import { readFile } from 'node:fs/promises';
import { installedVersion, readVerified } from '../subplugins/health/lib/version.mjs';
import { globalDshPackageDir, packageDirsOf } from '../subplugins/health/lib/locate.mjs';
import { FIX_HINT, homeDir, logPath, statePath } from '../subplugins/health/lib/paths.mjs';

const USAGE = [
  'adg 子插件体检',
  '',
  '  node tools/check-plugins-health.mjs [--dsh-package <dir>] [--profile <name>] [--no-log]',
  '',
  '  --dsh-package <dir>  指定装好的 DSH 包目录（缺省按 npm root -g 找）',
  '  --profile <name>     只查某一个 profile（缺省查 <DSH_HOME>/profiles 下全部）',
  '  --no-log             只打印，不往 <DSH_HOME>/adg-health.log 追加',
  '  --verbose            连通过的检查项也打出证据文件（调清单时用）',
  '  --help               显示这段说明',
].join('\n');

function parseArgs(argv) {
  const args = { dshPackage: null, profile: null, log: true, verbose: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--no-log') args.log = false;
    else if (token === '--verbose') args.verbose = true;
    else if (token === '--dsh-package') args.dshPackage = argv[(index += 1)] ?? null;
    else if (token === '--profile') args.profile = argv[(index += 1)] ?? null;
    else throw new Error('认不得的参数：' + token);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const home = homeDir();
  const dshPackage = args.dshPackage === null ? await globalDshPackageDir() : resolve(args.dshPackage);
  if (dshPackage === null) {
    console.error('找不到装好的 DSH 包目录：用 --dsh-package <dir> 指定 @deepseek-ai/dsh 的位置。');
    return 2;
  }
  if (!existsSync(join(dshPackage, 'package.json'))) {
    console.error('--dsh-package 指的不是一个 DSH 包目录（里面没有 package.json）：' + dshPackage);
    return 2;
  }
  const packageDirs = packageDirsOf(dshPackage);
  const version = await installedVersion(packageDirs);
  const verified = await readVerified(join(repo, 'subplugins', 'health', 'verified.json'));
  const contracts = await loadContracts(join(repo, 'subplugins'));
  if (contracts.length === 0) {
    console.error('一个契约清单都没读到：' + join(repo, 'subplugins', '*', 'health.mjs'));
    return 2;
  }
  const packages = createPackageIndex(packageDirs);
  const profileDirs = args.profile === null
    ? await listProfiles(join(home, 'profiles'))
    : [join(home, 'profiles', args.profile)];
  if (args.profile !== null && !existsSync(join(profileDirs[0], 'package.json'))) {
    console.error('--profile 指的 profile 不存在或没有 package.json：' + profileDirs[0]);
    return 2;
  }
  if (profileDirs.length === 0) {
    console.error('在 ' + join(home, 'profiles') + ' 下一个 profile 都没找到：没什么可查的（用 --profile <name> 指定）。');
    return 2;
  }

  const verifiedVersion = verified === null ? null : verified.dsh;
  console.log('');
  console.log('adg 子插件体检 · DSH ' + (version ?? '查不到') + '（adg 验过 ' + (verifiedVersion ?? '未登记') + '）· ' +
    contracts.length + ' 个插件 · ' + profileDirs.length + ' 个 profile');
  if (version !== null && verifiedVersion !== null && version !== verifiedVersion) {
    console.log('注意：装着的 DSH 已经和 adg 验过的版本不一样了 —— 下面每一条都要看一眼。');
  }
  console.log('');

  let anyBroken = 0;
  const logged = [];
  for (const dir of profileDirs) {
    const profile = await readProfile(dir);
    if (profile === null) {
      console.log('profile ' + basename(dir) + '：没有 package.json，跳过');
      continue;
    }
    const results = await evaluate({ contracts, packages, profile, runtime: null });
    const { broken } = summarize(results);
    if (results.every((item) => item.state === 'absent')) {
      console.log('profile ' + basename(dir) + '：' + results.length + ' 个插件一个都没装（跳过）');
      console.log('');
      continue;
    }
    console.log(renderTable(basename(dir), results, { verbose: args.verbose }));
    const snapshot = await readJson(statePath(home));
    if (snapshot !== null && snapshot.profile === basename(dir) && Array.isArray(snapshot.results)) {
      const phases = snapshot.results
        .filter((item) => item.phase !== null && item.phase !== undefined)
        .map((item) => item.plugin + '=' + item.phase);
      if (phases.length > 0) {
        console.log('    上次宿主体检（' + (snapshot.at ?? '时间未知') + '）看到的状态：' + phases.join(' '));
      }
    }
    console.log('');
    if (broken.length > 0) {
      anyBroken += broken.length;
      if (args.log) {
        const block = renderLog({
          at: stamp(),
          version,
          verified: verifiedVersion,
          profileName: basename(dir),
          results,
        });
        if (await appendIfChanged(logPath(home), block)) logged.push(basename(dir));
      }
    }
  }

  if (anyBroken === 0) {
    console.log('全部通过：' + contracts.length + ' 个插件声明的外部名字都还在，装配也对得上。');
    return 0;
  }
  console.log('共 ' + anyBroken + ' 项失效。');
  if (logged.length > 0) console.log('明细已写入：' + logPath(home) + '（profile ' + logged.join('、') + '）');
  console.log('修法：' + FIX_HINT);
  return 1;
}

/**
 * 只在内容变了时追加（段头的时间戳不算）：反复跑同一条命令不该把日志刷满。
 * @param {string} file
 * @param {string} block
 * @returns {Promise<boolean>} 真写了返回 true
 */
async function appendIfChanged(file, block) {
  const body = (text) => text.split('\n').slice(1).join('\n').trim();
  let previous = '';
  try {
    previous = await readFile(file, 'utf8');
  } catch {
    previous = '';
  }
  const blocks = previous.split(/\n(?=\[)/);
  const last = blocks[blocks.length - 1] ?? '';
  if (previous !== '' && body(last) === body(block)) return false;
  await appendBlock(file, block);
  return true;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error('体检本身出错了：' + (error && error.message));
  process.exitCode = 2;
}
