#!/usr/bin/env node
// 一键升级预检：换 dsh 安装前按顺序跑三关，给一句结论。
//   1 check-dsh-compat（包名 + engines，硬门）
//   2 check-dsh-dom（客户端 DOM 契约，硬门）
//   3 check-dsh-upgrade-guide（升级指南选取 + 逐条筛查，软性：命中≠破坏，不判失败）
// 三关各自的判据与输出见其脚本文档；本脚本只做编排与汇总，不重复校验逻辑。
//
// 用法：
//   node tools/precheck-upgrade.mjs [--from <被离开版本>] [--install <树>] [--target <目标版本>]
//   不给 --from 时跳过第三关（标注 skipped）。
// 退出码：0 一、二硬关都通过 / 1 有硬关未通过（含找不到安装树等，被归为失败）。第三关不判失败。
// 零依赖。

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const here = fileURLToPath(new URL('.', import.meta.url))

function runOnce(label, script, extra) {
  console.log('')
  console.log('==== ' + label + ' ====')
  const res = spawnSync(process.execPath, [join(here, script), ...extra], { stdio: 'inherit' })
  if (res.status === 0) return 0
  return res.status === null ? 2 : res.status
}

function main() {
  const argv = process.argv.slice(2)
  const pick = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const installArg = pick('--install')
  const fromArg = pick('--from')
  const targetArg = pick('--target')

  const common = []
  if (installArg !== undefined) common.push('--install', installArg)

  const compatStatus = runOnce('[1/3] check-dsh-compat（包名 + engines）', 'check-dsh-compat.mjs', common)
  const domStatus = runOnce('[2/3] check-dsh-dom（客户端 DOM 契约）', 'check-dsh-dom.mjs', common)

  let guideNote = 'skipped（未给 --from）'
  if (fromArg !== undefined) {
    const extra = [...common, '--from', fromArg]
    if (targetArg !== undefined) extra.push('--target', targetArg)
    runOnce('[3/3] check-dsh-upgrade-guide（筛查，命中≠破坏）', 'check-dsh-upgrade-guide.mjs', extra)
    guideNote = '见上（筛查，不判失败）'
  }

  console.log('')
  console.log('==== 结论 ====')
  console.log('check-dsh-compat：' + (compatStatus === 0 ? '通过' : '未通过(exit ' + compatStatus + ')'))
  console.log('check-dsh-dom   ：' + (domStatus === 0 ? '通过' : '未通过(exit ' + domStatus + ')'))
  console.log('check-dsh-upgrade-guide：' + guideNote)
  if (compatStatus !== 0 || domStatus !== 0) process.exit(1)
  process.exit(0)
}

main()
