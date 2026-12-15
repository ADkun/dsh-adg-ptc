# 安装 Adg PTC 模式 preset + 配套技能到本机 dsh 用户根。
# 用法： powershell -ExecutionPolicy Bypass -File .\install.ps1
#        powershell -ExecutionPolicy Bypass -File .\install.ps1 -Profiles web,desktop
#        powershell -ExecutionPolicy Bypass -File .\install.ps1 -BillionContext on -SaveToken on -Profiles web
# 注意：本文件必须保留 UTF-8 BOM —— Windows PowerShell 5.1 在没有 BOM 时会按系统 ANSI
# 代码页读取脚本，中文变成乱码并直接解析失败（去掉 BOM 后本机复现过）。载体：改完手动核
# 前三个字节仍是 EF BB BF（见根 AGENTS.md 的红线）。
#
# preset 现在的形状是一个 bundle：包清单声明 dsh.bundle.patch，patch 里 insert 一行
# @deepseek-ai/dsh-agent-preset 声明（id/name/description/order/plugins）。
# `$DSH_HOME\.agent-presets\<id>\` 那套目录发现机制已不存在，拷 preset.yml + agent.cordis.yml
# 装出来的东西没有任何组件会去读。本脚本：生成 bundle → 放到 $DSH_HOME\bundles\ →
# 装进目标 profile 的 node_modules 并写进该 profile 的 dsh.profile.bundles。
#
# preset 的生成物有**八种味道**（三个注入组的所有组合），每种占一个稳定目录 ——
#   $DSH_HOME\bundles\dsh-adg-ptc                 plain（generate 不带旗标）
#   $DSH_HOME\bundles\dsh-adg-ptc-bili            bili（调度 persona 里带 compress 那四个）
#   $DSH_HOME\bundles\dsh-adg-ptc-save-token      save-token（带 save_token_expand）
#   $DSH_HOME\bundles\dsh-adg-ptc-weave           compaction-weave（带 context_compact / history_*）
#   …（其余是上述三组的组合，例如 …-bili-save-token-weave）
# 八种味道的**包名都是 `dsh-adg-ptc`**，所以 profile 的 `dsh.profile.bundles` 那一行八种味道通用，
# 差别只在它 node_modules 里的那个 link 指向哪一个目录。每个 profile 按**自己的**探测结果选，
# 于是混装（一个 profile 挂 bili、另一个没挂）也能各拿对的形状。味道表不在本脚本里手抄：第 0 节按组
# 探测、第 3 节让 `node tools\resolve-flavor.mjs --list` 把"全部味道 / 稳定目录名 / gen 旗标"一次给齐
# （拼法只写在 tools\flavors.mjs）。
# **不要再退回"生成物全机共用一份 + 每个目标 profile 都挂着才注入"那套口径**：那种做法在混装机器上
# 必然给挂着 bili 的那个 profile 装 plain —— 子代理收到 bili 的压缩指令却没有工具可调（本机复现过：
# web 挂 bili、desktop 没挂 ⇒ auto 选中 plain ⇒ web 的子代理报 `unknown tool compress`）。
param(
  [string[]]$Profiles,
  [switch]$SkipPackages,
  # billion-context 协同开关，语义见下面第 0 节「注入组探测」：
  #   auto（默认）= **按每个 profile 自己的探测结果**决定它装哪一份生成物：装了对应插件的装带该组的味道，
  #                 没装的装 plain。混装机器上各归各家：每个 profile 拿它自己该拿的那一份。
  #   on  = 给**所有目标 profile** 都用带 bili 那一组的味道（自己保证它们都挂上了 billion-context，
  #         否则调度者照说明把 compress 那一组写进委派时一个都不生效）
  #   off = 给所有目标 profile 都用不带 bili 那一组的味道
  [ValidateSet('auto', 'on', 'off')] [string]$BillionContext = 'auto',
  # save-token 协同开关，与 $BillionContext **完全并列、语义相同**（同一套 auto/on/off）：
  #   auto（默认）= 按每个 profile 自己的探测结果决定它装哪一份生成物：装了 dsh-plugin-save-token 的
  #                 才往调度 persona 注入 `save_token_expand` 的说明；on / off 是整体覆盖。
  #   给没装的 profile 注入 = 调度者照说明把 `save_token_expand` 写进某次委派，而那个名字在本次会话里
  #   根本不存在 —— `delegate` 会把它剔掉并逐条写进 `tools_note`（那次委派不会失败，但名字等于白给）；
  #   给装了的不注入 = 子代理收到 `[save-token #id] … Call the save_token_expand tool` 的通知却没有工具可调。
  [ValidateSet('auto', 'on', 'off')] [string]$SaveToken = 'auto',
  # compaction-weave 协同开关，与上两项**完全并列、语义相同**（同一套 auto/on/off）：
  #   auto（默认）= 按每个 profile 自己的探测结果决定它装哪一份生成物：装了 dsh-compaction-weave 的
  #                 才把 context_compact / history_list / history_search / history_read 写进那段说明；
  #   on / off 是整体覆盖。给没装的 profile 注入 = 调度者照说明写进委派时被 delegate 逐条剔掉
  #   （tools_note 里点明"这次没有这个工具名"）；给装了的不注入 = 子代理只剩压缩摘要，回不到逐字原文。
  [ValidateSet('auto', 'on', 'off')] [string]$CompactionWeave = 'auto'
)
$ErrorActionPreference = 'Stop'

$root = $env:DSH_HOME
if (-not $root) { $root = Join-Path $HOME '.dsh' }
# 先把 DSH_HOME 归一成绝对路径：稳定落点、探测与生成日志都按绝对路径用。
if (-not [System.IO.Path]::IsPathRooted($root)) { $root = Join-Path (Get-Location).Path $root }
$root = [System.IO.Path]::GetFullPath($root)

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$skillsRoot = Join-Path $root 'skills'
$bundleName = 'dsh-adg-ptc'
# 各味道的稳定落点（包名都是 $bundleName，见文件头）：名字不在本脚本里拼 —— 第 3 节问
# `node tools\resolve-flavor.mjs` 拿（拼法只写在 tools\flavors.mjs）。每个 profile 的 node_modules 里只 link 其中一个。

# ── 目标 profile ────────────────────────────────────────────────────────────────
# 默认：能装 preset 的所有 profile —— 判据是它的 bundle 列表里有 @deepseek-ai/dsh-web-app，
# 因为 agent-preset-registry（agentPresets 服务）正是这个 bundle 声明的（实测：dsh-base 和
# dsh-headless 都不声明它）。往缺 registry 的 profile 里塞声明行会让该 profile 启动失败。
$profilesDir = Join-Path $root 'profiles'
if (-not $Profiles -or $Profiles.Count -eq 0) {
  $Profiles = @()
  foreach ($dir in Get-ChildItem -LiteralPath $profilesDir -Directory -ErrorAction SilentlyContinue) {
    if ($dir.Name -eq 'node_modules') { continue }
    $manifest = Join-Path $dir.FullName 'package.json'
    if (-not (Test-Path -LiteralPath $manifest)) { continue }
    # 防御式读取：profile 目录里可能有 dsh.profile 缺字段的 package.json（或根本不是 profile），
    # 那样的目录不该让整个安装脚本崩掉，跳过即可（判据本身只认 bundles 列表里有 web-app 的）。
    $json = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $bundles = @()
    if ($json.dsh -and $json.dsh.profile -and $json.dsh.profile.bundles) { $bundles = @($json.dsh.profile.bundles) }
    if ($bundles -contains '@deepseek-ai/dsh-web-app') { $Profiles += $dir.Name }
  }
}
if ($Profiles.Count -eq 0) { throw "在 $profilesDir 下没找到可装 preset 的 profile（判据：dsh.profile.bundles 含 @deepseek-ai/dsh-web-app）" }

# ── 0. 注入组探测（billion-context / save-token / compaction-weave；三组各探一次）────
# 口径：**先探测这个 profile 装了哪几个 bundle，据此挑味道目录、决定要不要关 preset realm 的自动压缩。**
# 工具名一个都不由这里决定 —— 补哪些上下文工具是 `delegate` 派发时按本进程实际注册的名字算的
# （目录表 `subplugins/delegate/lib/context-tools.mjs`），**与味道无关**。
# 判据只有一条，决定这个 profile 链接哪一种味道的生成物（八种味道、各一个稳定目录，见文件头）：
#   挂了 billion-context 的 profile 必须关掉 preset realm 里 compaction-basic 的自动压缩（否则两边抢着
#   折叠同一段历史），没挂的 profile 里它是唯一的压缩手段、绝不能关 —— 这个键只能二选一，所以按 profile 选。
#   探错一组的后果只有这一条：挑错目录、`auto` 写错；子代理该拿到哪些工具名不受影响。
#      `-BillionContext on|off` / `-SaveToken on|off` / `-CompactionWeave on|off` 是**整体覆盖**
#      （所有目标 profile 同一味道），auto 才是按 profile 选；三组彼此独立，各探各的 —— 探的是"装没装"，不是"注不注入"。
# 判据在 tools\has-bundle.mjs（bili 用缺省包名，save-token 加 --package=dsh-plugin-save-token，
# compaction-weave 加 --package=dsh-compaction-weave）：
# 每个组两条判据都要成立才算"装着"，两处安装脚本共用一份实现，不要在这里重写。
# 探测结果不能靠 `@(& node ...)` 收（见下面 4b-1 里同一条实测）：把原生命令的 stdout 收进变量时，
# 拿不到输出、$LASTEXITCODE 还是上一条命令留下的值 —— 判据会静默变成"全都没装"，于是装着的 profile 也被
# 当成没装。走 cmd 重定向写文件再读（与 4a 的 pnpm 同一套做法），并且**显式检查探测自己的退出码、
# 也检查结果文件在不在**：探测没跑成（≠"没装"）必须当场停，否则整个安装会按错误的味道装下去。
function Get-BundleMounts {
  param([string]$PackageArg, [string]$LogName)
  $log = Join-Path $root $LogName
  $names = (@($Profiles) | ForEach-Object { '"' + [string]$_ + '"' }) -join ' '
  cmd /c "node `"$here\tools\has-bundle.mjs`" `"$profilesDir`" $names $PackageArg > `"$log`" 2>&1"
  $probeExit = $LASTEXITCODE
  if ($probeExit -ne 0 -or -not (Test-Path -LiteralPath $log)) {
    throw "tools\has-bundle.mjs $PackageArg 探测没跑成（exit $probeExit，结果文件 $(if (Test-Path -LiteralPath $log) { '在' } else { '不在' })）—— 安装停在这里，不要按未探测的状态继续装"
  }
  $mounts = [ordered]@{}
  foreach ($line in @(Get-Content -LiteralPath $log -Encoding UTF8)) {
    $parts = "$line".Split("`t")
    if ($parts.Length -ge 2) { $mounts[[string]$parts[0]] = ($parts[1].Trim() -eq '1') }
  }
  Remove-Item -LiteralPath $log -Force
  foreach ($name in @($Profiles)) {
    if ($mounts[[string]$name] -eq $null) { $mounts[[string]$name] = $false }
  }
  return $mounts
}
$biliMounts = Get-BundleMounts -PackageArg '' -LogName 'adg-bili-probe.log'
$saveTokenMounts = Get-BundleMounts -PackageArg '--package=dsh-plugin-save-token' -LogName 'adg-save-token-probe.log'
$weaveMounts = Get-BundleMounts -PackageArg '--package=dsh-compaction-weave' -LogName 'adg-weave-probe.log'

# 一组按 auto/on/off 解析：auto = 这个 profile 自己的探测值；on / off = 强制。
function Resolve-GroupWanted {
  param([string]$Mode, [bool]$Probed)
  switch ($Mode) {
    'on' { return $true }
    'off' { return $false }
    default { return $Probed }
  }
}
# 每个目标 profile 最终注入哪几组，以及由 tools\resolve-flavor.mjs 给的三列
# （味道键 / 稳定目录名 / gen 旗标）。探测与 auto/on/off 的判定在上面，resolve-flavor 只做映射。
$biliWanted = [ordered]@{}
$saveTokenWanted = [ordered]@{}
$weaveWanted = [ordered]@{}
$flavorOf = [ordered]@{}
$bundleDirOf = [ordered]@{}
$flavorResolveLog = Join-Path $root 'adg-resolve-flavor.log'
foreach ($name in @($Profiles)) {
  $wantBili = Resolve-GroupWanted -Mode $BillionContext -Probed ([bool]$biliMounts[[string]$name])
  $wantSaveToken = Resolve-GroupWanted -Mode $SaveToken -Probed ([bool]$saveTokenMounts[[string]$name])
  $wantWeave = Resolve-GroupWanted -Mode $CompactionWeave -Probed ([bool]$weaveMounts[[string]$name])
  $biliWanted[[string]$name] = $wantBili
  $saveTokenWanted[[string]$name] = $wantSaveToken
  $weaveWanted[[string]$name] = $wantWeave
  $groupFlags = @()
  if ($wantBili) { $groupFlags += '--billion-context' }
  if ($wantSaveToken) { $groupFlags += '--save-token' }
  if ($wantWeave) { $groupFlags += '--compaction-weave' }
  cmd /c "node `"$here\tools\resolve-flavor.mjs`" $($groupFlags -join ' ') > `"$flavorResolveLog`" 2>&1"
  if ($LASTEXITCODE -ne 0) { throw "tools\resolve-flavor.mjs $($groupFlags -join ' ') 失败（exit $LASTEXITCODE）" }
  $resolvedLines = @(Get-Content -LiteralPath $flavorResolveLog -Encoding UTF8)
  Remove-Item -LiteralPath $flavorResolveLog -Force -ErrorAction SilentlyContinue
  if ($resolvedLines.Count -eq 0) { throw "tools\resolve-flavor.mjs 没写出结果（$flavorResolveLog 是空的）" }
  $resolvedParts = "$($resolvedLines[0])".Split("`t")
  if ($resolvedParts.Length -lt 3) { throw "tools\resolve-flavor.mjs 的输出不是三列 TSV：$($resolvedLines[0])" }
  $flavorOf[[string]$name] = [string]$resolvedParts[0]
  $bundleDirOf[[string]$name] = [string]$resolvedParts[1]
}

# 探测名单（供日志与覆盖提醒用）。
$biliOnProfiles = @($Profiles | Where-Object { $biliMounts[[string]$_] })
$biliOffProfiles = @($Profiles | Where-Object { -not $biliMounts[[string]$_] })
$saveTokenOnProfiles = @($Profiles | Where-Object { $saveTokenMounts[[string]$_] })
$saveTokenOffProfiles = @($Profiles | Where-Object { -not $saveTokenMounts[[string]$_] })
$weaveOnProfiles = @($Profiles | Where-Object { $weaveMounts[[string]$_] })
$weaveOffProfiles = @($Profiles | Where-Object { -not $weaveMounts[[string]$_] })
$biliOnText = $(if ($biliOnProfiles.Count -gt 0) { "已挂载 [$($biliOnProfiles -join ', ')]" } else { '没有任何目标 profile 挂载' })
$biliOffText = $(if ($biliOffProfiles.Count -gt 0) { "[$($biliOffProfiles -join ', ')]" } else { '无' })
$saveTokenOnText = $(if ($saveTokenOnProfiles.Count -gt 0) { "已挂载 [$($saveTokenOnProfiles -join ', ')]" } else { '没有任何目标 profile 挂载' })
$saveTokenOffText = $(if ($saveTokenOffProfiles.Count -gt 0) { "[$($saveTokenOffProfiles -join ', ')]" } else { '无' })
$weaveOnText = $(if ($weaveOnProfiles.Count -gt 0) { "已挂载 [$($weaveOnProfiles -join ', ')]" } else { '没有任何目标 profile 挂载' })
$weaveOffText = $(if ($weaveOffProfiles.Count -gt 0) { "[$($weaveOffProfiles -join ', ')]" } else { '无' })
Write-Host "billion-context 探测：$biliOnText / 未挂载 $biliOffText"
Write-Host "save-token 探测：$saveTokenOnText / 未挂载 $saveTokenOffText"
Write-Host "compaction-weave 探测：$weaveOnText / 未挂载 $weaveOffText"
foreach ($name in @($Profiles)) {
  $flavor = [string]$flavorOf[[string]$name]
  $flavorNoteParts = @()
  if ($biliWanted[[string]$name]) { $flavorNoteParts += 'bili：关掉 preset realm 的 compaction-basic auto' }
  if ($saveTokenWanted[[string]$name]) { $flavorNoteParts += 'save-token（兼容目录，无构建期差异）' }
  if ($weaveWanted[[string]$name]) { $flavorNoteParts += 'compaction-weave（兼容目录，无构建期差异）' }
  $flavorNote = $(if ($flavorNoteParts.Count -gt 0) { "构建期差异：$($flavorNoteParts -join ' + ')；工具名与味道无关（由 delegate 派发时补入）" } else { '无构建期差异（工具名与味道无关，由 delegate 派发时补入）' })
  Write-Host "  味道 -> $name : $flavor（$flavorNote）"
}
# 覆盖开关与探测结果对不上时必须明说：判断错的那一方不是少个能力就是每次委派都挂（红线 7）。
# 每组三档的错配都要报出来：on 但一个都没装 / on 被强制套到没装的 profile / off 把装着的关掉。
$biliWantedProfiles = @($Profiles | Where-Object { $biliWanted[[string]$_] })
$biliUnwantedProfiles = @($Profiles | Where-Object { -not $biliWanted[[string]$_] })
$biliForcedOntoOff = @($biliWantedProfiles | Where-Object { -not $biliMounts[[string]$_] })
$biliForcedOffOfOn = @($biliUnwantedProfiles | Where-Object { $biliMounts[[string]$_] })
if ($BillionContext -eq 'on' -and $biliWantedProfiles.Count -eq 0) {
  Write-Host "billion-context：-BillionContext on 但没有任何目标 profile 挂着它 —— 仍按 on 装带 bili 那一组的味道，请确认这些 profile 之后会装上 billion-context（否则调度者照说明点名时会被 delegate 逐条剔掉，子代理拿不到 compress 那一组）" -ForegroundColor Yellow
} elseif ($biliForcedOntoOff.Count -gt 0) {
  Write-Host "billion-context：-BillionContext on 强制注入，但这些目标 profile 没挂 bili：$($biliForcedOntoOff -join ', ') —— 那四个名字会一直出现在 tools_note 的「忽略」清单里（要么给它们装上 bili，要么改回 auto）" -ForegroundColor Yellow
}
if ($BillionContext -eq 'off' -and $biliForcedOffOfOn.Count -gt 0) {
  Write-Host "billion-context：-BillionContext off 强制不注入，但这些目标 profile 挂着 bili：$($biliForcedOffOfOn -join ', ') —— 它们的子代理会收到 bili 的压缩指令却没有工具可调（改回 auto 才会按 profile 选味道）" -ForegroundColor Yellow
}
$saveTokenWantedProfiles = @($Profiles | Where-Object { $saveTokenWanted[[string]$_] })
$saveTokenUnwantedProfiles = @($Profiles | Where-Object { -not $saveTokenWanted[[string]$_] })
$saveTokenForcedOntoOff = @($saveTokenWantedProfiles | Where-Object { -not $saveTokenMounts[[string]$_] })
$saveTokenForcedOffOfOn = @($saveTokenUnwantedProfiles | Where-Object { $saveTokenMounts[[string]$_] })
if ($SaveToken -eq 'on' -and $saveTokenWantedProfiles.Count -eq 0) {
  Write-Host "save-token：-SaveToken on 但没有任何目标 profile 装着它 —— 仍按 on 装带 save-token 那一组的味道，请确认这些 profile 之后会装上 dsh-plugin-save-token（否则调度者照说明点名 save_token_expand 时会被剔掉）" -ForegroundColor Yellow
} elseif ($saveTokenForcedOntoOff.Count -gt 0) {
  Write-Host "save-token：-SaveToken on 强制注入，但这些目标 profile 没装 dsh-plugin-save-token：$($saveTokenForcedOntoOff -join ', ') —— save_token_expand 会一直出现在 tools_note 的「忽略」清单里（要么给它们装上那个插件，要么改回 auto）" -ForegroundColor Yellow
}
if ($SaveToken -eq 'off' -and $saveTokenForcedOffOfOn.Count -gt 0) {
  Write-Host "save-token：-SaveToken off 强制不注入，但这些目标 profile 装着 dsh-plugin-save-token：$($saveTokenForcedOffOfOn -join ', ') —— 它们的子代理会收到 `"[save-token #id] … Call the save_token_expand tool`" 的通知却没有工具可调（改回 auto 才会按 profile 选味道）" -ForegroundColor Yellow
}
$weaveWantedProfiles = @($Profiles | Where-Object { $weaveWanted[[string]$_] })
$weaveUnwantedProfiles = @($Profiles | Where-Object { -not $weaveWanted[[string]$_] })
$weaveForcedOntoOff = @($weaveWantedProfiles | Where-Object { -not $weaveMounts[[string]$_] })
$weaveForcedOffOfOn = @($weaveUnwantedProfiles | Where-Object { $weaveMounts[[string]$_] })
if ($CompactionWeave -eq 'on' -and $weaveWantedProfiles.Count -eq 0) {
  Write-Host "compaction-weave：-CompactionWeave on 但没有任何目标 profile 装着它 —— 仍按 on 装带 weave 那一组的味道，请确认这些 profile 之后会装上 dsh-compaction-weave（否则调度者照说明点名那四个名字时会被剔掉）" -ForegroundColor Yellow
} elseif ($weaveForcedOntoOff.Count -gt 0) {
  Write-Host "compaction-weave：-CompactionWeave on 强制注入，但这些目标 profile 没装 dsh-compaction-weave：$($weaveForcedOntoOff -join ', ') —— context_compact / history_* 会一直出现在 tools_note 的「忽略」清单里（要么给它们装上那个插件，要么改回 auto）" -ForegroundColor Yellow
}
if ($CompactionWeave -eq 'off' -and $weaveForcedOffOfOn.Count -gt 0) {
  Write-Host "compaction-weave：-CompactionWeave off 强制不注入，但这些目标 profile 装着 dsh-compaction-weave：$($weaveForcedOffOfOn -join ', ') —— 它们的子代理会收到压缩回执与归档提示里点名的 history_* 却没有工具可查（改回 auto 才会按 profile 选味道）" -ForegroundColor Yellow
}

# ── 1. 用户技能 ────────────────────────────────────────────────────────────────
# 拷 skills/ 下的**所有**目录（技能目录 + 资源目录）：技能是渐进式披露的载体，调度者按绝对路径让子代理先 read 它 ——
# 少拷一份，那条「先 read 该文件再动手」的委派就读不到东西。
$skillsSrc = Join-Path $here 'skills'
$skillCopied = 0
foreach ($skillDir in Get-ChildItem -LiteralPath $skillsSrc -Directory -ErrorAction SilentlyContinue) {
  $dest = Join-Path $skillsRoot $skillDir.Name
  if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }   # 先删后拷，清掉上一版本残留
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  # 整目录拷贝（不只是 SKILL.md）：技能可带附属文件（scripts/ 检查器、review-prompt.md 等）
  Copy-Item -Path (Join-Path $skillDir.FullName '*') -Destination $dest -Recurse -Force
  # 含 SKILL.md 的才算技能、计入技能数；不含的（如 no-prose 依赖的资源目录 poteto-mode/playbooks/eval.md）也整目录照拷，只是不计入技能数
  if (Test-Path -LiteralPath (Join-Path $skillDir.FullName 'SKILL.md')) { $skillCopied++ }
}
# 清掉已从仓库移除 / 改名的旧技能，免得旧安装里残留同名目录：
#   elegant-framework     —— 不再随包分发（技能注入改由设置页从可用技能里选）；
#   adg-session-handoff   —— 已从仓库删除；
#   adg-grill-me          —— 已改名为 grill-me（新目录会拷成 grill-me，旧的 adg- 前缀名要清掉）。
foreach ($staleName in @('elegant-framework', 'adg-session-handoff', 'adg-grill-me')) {
  $staleDir = Join-Path $skillsRoot $staleName
  if (Test-Path -LiteralPath $staleDir) { Remove-Item -LiteralPath $staleDir -Recurse -Force }
}
$skillNote = "用户技能 -> $skillsRoot（$skillCopied 个技能目录，整目录拷贝）"

# ── 2. browser/ 工具链 ─────────────────────────────────────────────────────────
# 它是普通文件、不是插件也不是 preset：重新跑一次本脚本就生效，**不需要重启 dsh**。
# 先删后拷，避免上一层版本的残留。
$browserSrc = Join-Path $here 'browser'
$browserDest = Join-Path $root 'browser'
if (Test-Path -LiteralPath $browserSrc) {
  if (Test-Path -LiteralPath $browserDest) { Remove-Item -LiteralPath $browserDest -Recurse -Force }
  Copy-Item -LiteralPath $browserSrc -Destination $browserDest -Recurse -Force
  $browserNote = "browser/ 工具链 -> $browserDest"
} else {
  $browserNote = "未找到 $browserSrc，跳过 browser/ 工具链部署"
}

# ── 2c. desktop/ 工具链 ────────────────────────────────────────────────────────
# 与 2. browser/ 同口径：普通文件、不是插件也不是 preset，重新跑一次本脚本就生效，
# **不需要重启 dsh**。先删后拷，避免上一层版本的残留。
# 注意：它只是把 CLI 与随附的 PowerShell 桥拷过去；真正驱动普通用户窗口需要在
# **完全权限**（danger-full-access）的会话里调用，受限令牌的 Low 完整性级别会被 UIPI 拦下。
$desktopSrc = Join-Path $here 'desktop'
$desktopDest = Join-Path $root 'desktop'
if (Test-Path -LiteralPath $desktopSrc) {
  if (Test-Path -LiteralPath $desktopDest) { Remove-Item -LiteralPath $desktopDest -Recurse -Force }
  Copy-Item -LiteralPath $desktopSrc -Destination $desktopDest -Recurse -Force
  $desktopNote = "desktop/ 工具链 -> $desktopDest"
} else {
  $desktopNote = "未找到 $desktopSrc，跳过 desktop/ 工具链部署"
}

# ── 2b. subplugins/notify/ 插件（notify_user 工具）────────────────────────────────────────
# 与 preset bundle 的区别（别混成一条，两者是不同的加载路径）：
#   preset bundle 靠 profile 里的 `link:` 依赖 + dsh.profile.bundles 装载；
#   本插件是**普通插件包**，靠 profile 里的 `file:` 依赖 + dsh.profile.bundles 装载。
#   本机的 anysearch-dsh 与 dsh-windows-notifier 都是 `file:` 形状（装成 profile
#   node_modules 下的真目录），本插件与它们同形。preset bundle 用 `link:`、普通插件包用 `file:`，
#   两条装载路径都可用 —— 本插件用 `file:`（与两个在跑的插件一致；插件的
#   `@deepseek-ai/dsh-tools` 裸 import 由 dsh 自己的解析拦截层满足）。
#
# 先把源码拷到用户根下的**稳定副本**，再让每个 profile 依赖它。理由：profile 里的 `file:`
# 指向仓库工作区的话，仓库一移动/删除，那个 profile 就解析不到包了（preset bundle 特意不这么做）。
# 代价是"改了源码要跑一次本脚本才生效"（note 里写明）。而且稳定副本按内容比对——
# 内容没变就不动它，免得 pnpm 在下次 `add` 时又要重装一遍（dsh 在跑时那一步会 os error 32）。
$notifySrc = Join-Path $here 'subplugins\notify'
$notifyDest = Join-Path $root 'plugins\adg-notify'
$notifyManifest = Join-Path $notifyDest 'package.json'
# 这里的拷贝清单与 subplugins\notify\package.json 的 `files` 字段**故意不同**：本清单比它多 `cli.mjs`（仓库内自测 / 手工发通知用）与 `package.json`（稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。`files` 那 8 条是给 npm pack 用的，所以 profiles 里那份副本是 9 个文件、没有 `cli.mjs` 是预期。差异是刻意的，见 subplugins\notify\testing-guide.md 的漂移检测一节。
# 注意：稳定副本 ↔ profile 副本是**逐文件**硬链接，所以往这里加一个新文件（比如 lib\user-settings.mjs）
# **不会**自己传播到已经装好的 profile —— pnpm 只在 `add` 时拷文件。加了新文件就要重跑本脚本
# （脚本尾部的「profile 副本缺文件」核对会把这种情况报出来）。
$notifyFiles = @('index.mjs', 'cli.mjs', 'lib\toast.mjs', 'lib\user-settings.mjs', 'scripts\toast.ps1', 'cordis.patch.yml',
  'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
$notifyNote = ''
$notifySkipped = $false
# dsh CLI：用来把插件装进各 profile（`dsh plugin --profile <n> add file:<dir>`）。
# 找不到就只报告、不安装，其余步骤照跑（与 4a 对 pnpm 缺失的处理同形）。
# 两种取得方式，按优先级探测（2026-10-22 事故：dsh 只经 `npx @deepseek-ai/dsh` 运行，从未落到
# 持久化 PATH；这一行原来只有 `Get-Command dsh` 一条路，于是全部插件安装被静默跳过 —— 7 个
# `elseif (-not $dshCmd)` 各打一行「未找到 dsh 命令」就收工，exit 0，看着像跑完了）：
#   ① PATH 上有 dsh.cmd → 直接用 dsh（必须认 .cmd：7 处调用都走 `cmd /c`，它跑不了 .ps1）；
#   ② 没有就退回 `npx.cmd --yes @deepseek-ai/dsh`。npx 只在它自己的子进程里注入 PATH，
#      普通终端里 `Get-Command dsh` 永远为空，但 npx.cmd 在 npm 全局 bin、持久化 PATH 上就有。
# $dshInvoke 是**可直接拼进 cmd /c 的命令前缀**（'dsh' 或 'npx.cmd --yes @deepseek-ai/dsh'），
# 门与调用统一用它；不要再单独拿一个布尔值当门。
# 注意：npx 那条路每次按 registry 的 latest 解析，可能与正在运行的 dsh 版本不同 —— 对
# `plugin add`（只是往 profile 里 pnpm add 一个 file: 包）没有影响，不要在别处依赖这个版本。
$dshInvoke = $null
if (Get-Command dsh.cmd -ErrorAction SilentlyContinue) {
  $dshInvoke = 'dsh'
} elseif (Get-Command npx.cmd -ErrorAction SilentlyContinue) {
  $dshInvoke = 'npx.cmd --yes @deepseek-ai/dsh'
}
# $notifyNeedInstall：这个 profile 还欠一次 `dsh plugin add`（只在"这个 profile 里没有这个包"时为真）。
$notifyNeedInstall = $false
if ($SkipPackages) {
  $notifyNote = '跳过（-SkipPackages）'
  $notifySkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $notifySrc 'package.json'))) {
  $notifyNote = "未找到 $notifySrc，跳过 subplugins/notify/ 插件部署"
  $notifySkipped = $true
} else {
  # 目录要先建出来：Copy-Item 不会自己创建中间层。
  # 不加 -Recurse -Force 的全目录删除：稳定副本里有 node_modules 时那会连带删掉
  # pnpm 的解析桥（任何进程都在用的 Junction），Windows 会拒绝。
  New-Item -ItemType Directory -Force -Path (Join-Path $notifyDest 'lib') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $notifyDest 'scripts') | Out-Null
  $copied = 0
  $missing = @()
  foreach ($rel in $notifyFiles) {
    $from = Join-Path $notifySrc $rel
    $to = Join-Path $notifyDest $rel
    if (-not (Test-Path -LiteralPath $from)) { $missing += $rel; continue }
    # 先比内容：一样就不碰，省掉一次无谓的重装。
    $same = $false
    if (Test-Path -LiteralPath $to) {
      $a = (Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash
      $b = (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash
      $same = ($a -eq $b)
    }
    if ($same) { continue }
    Copy-Item -LiteralPath $from -Destination $to -Force
    $copied += 1
  }
  if ($missing.Count -gt 0) {
    $notifyNote = "subplugins/notify/ 部署不完整：源里缺 $($missing -join ', ')"
  } elseif ($copied -gt 0) {
    $notifyNote = "subplugins/notify/ 插件 -> $notifyDest（本次更新 $copied 个文件）"
  } else {
    $notifyNote = "subplugins/notify/ 插件 -> $notifyDest（已是最新，无需拷贝）"
  }
}

# ── 2b-2. subplugins/delegate/ 插件（delegate 工具）─────────────────────────────────────
# 与前一段同形（普通插件包、file: 依赖、用户根下的稳定副本），但**它现在是唯一的委派入口**：
# preset 的 delegation 组里只有一行 `agent`，子代理干什么 / 能用哪些工具 / 带不带 persona
# 全由调度智能体在每次委派时通过 `delegate` 现定。漏装的后果不是"某个子代理少个工具"，
# 而是**整套委派机制不存在** —— 调度者手上没有任何能开子代理的工具。
# 它不进任何 allow（子代理的永禁名单里有 delegate / ask_user_question /
# agent），所以"装着 preset bundle 的 profile 必须同时装着 adg-delegate"这条不变量只有本脚本在守。
$delegateSrc = Join-Path $here 'subplugins\delegate'
$delegateDest = Join-Path $root 'plugins\adg-delegate'
$delegateNote = ''
$delegateSkipped = $false
# 4c-5 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$delegateInProfile = ''
if ($SkipPackages) {
  $delegateNote = '跳过（-SkipPackages）'
  $delegateSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $delegateSrc 'package.json'))) {
  $delegateNote = "未找到 $delegateSrc，跳过 subplugins/delegate/ 插件部署"
  $delegateSkipped = $true
} else {
  # 本清单与 subplugins/delegate/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。本插件没有 cli.mjs。
  New-Item -ItemType Directory -Force -Path (Join-Path $delegateDest 'lib') | Out-Null
  $delegateFiles = @('index.mjs', 'lib\delegate.mjs', 'lib\context-tools.mjs', 'cordis.patch.yml',
  'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
  $delegateCopied = 0
  $delegateMissing = @()
  foreach ($rel in $delegateFiles) {
    $from = Join-Path $delegateSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $delegateMissing += $rel; continue }
    $to = Join-Path $delegateDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $delegateCopied += 1
  }
  if ($delegateMissing.Count -gt 0) {
    $delegateNote = "subplugins/delegate/ 部署不完整：源里缺 $($delegateMissing -join ', ')"
    $delegateSkipped = $true
  } elseif ($delegateCopied -gt 0) {
    $delegateNote = "subplugins/delegate/ 插件 -> $delegateDest（本次更新 $delegateCopied 个文件）"
  } else {
    $delegateNote = "subplugins/delegate/ 插件 -> $delegateDest（已是最新，无需拷贝）"
  }
}

# ── 2b-3. subplugins/settings/ 插件（设置页「Adg 设置」）─────────────────────────────────
# 与前三段同形（普通插件包、file: 依赖、用户根下的稳定副本）。这是**唯一带前端的那枚**：
# 宿主半边 index.js 注册同源路由 /api/adg-settings，客户端半边 client.js 往 settings.section
# 上挂一页（order 38），两半由同一份登记表 lib/schema.mjs 驱动 —— 加一项配置只需要动登记表
# 与客户端的文案，不动这一半的逻辑。
# 漏装的症状是"设置页里少一页"，而不是某次委派报 names unknown global tool；
# 它也**不影响 notify 的默认值**：adg-notify 只按文件契约读 adg-settings.json，文件不存在时
# 回落到出厂默认（见 subplugins/notify/lib/user-settings.mjs 的文件头）。
$settingsSrc = Join-Path $here 'subplugins\settings'
$settingsDest = Join-Path $root 'plugins\adg-settings'
$settingsNote = ''
$settingsSkipped = $false
# 4c-7 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$settingsInProfile = ''
if ($SkipPackages) {
  $settingsNote = '跳过（-SkipPackages）'
  $settingsSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $settingsSrc 'package.json'))) {
  $settingsNote = "未找到 $settingsSrc，跳过 subplugins/settings/ 插件部署"
  $settingsSkipped = $true
} else {
  # 本清单与 subplugins/settings/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。目录结构是 index.js + client.js +
  # lib/schema.mjs（有子目录，所以要先建出 lib\）。
  New-Item -ItemType Directory -Force -Path (Join-Path $settingsDest 'lib') | Out-Null
  $settingsFiles = @('index.js', 'client.js', 'lib\schema.mjs', 'lib\skills.mjs', 'lib\presets.mjs',
  'lib\sections.mjs', 'cordis.patch.yml', 'package.json', 'AGENTS.md', 'design.md',
  'testing-guide.md')
  $settingsCopied = 0
  $settingsMissing = @()
  foreach ($rel in $settingsFiles) {
    $from = Join-Path $settingsSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $settingsMissing += $rel; continue }
    $to = Join-Path $settingsDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $settingsCopied += 1
  }
  if ($settingsMissing.Count -gt 0) {
    $settingsNote = "subplugins/settings/ 部署不完整：源里缺 $($settingsMissing -join ', ')"
    $settingsSkipped = $true
  } elseif ($settingsCopied -gt 0) {
    $settingsNote = "subplugins/settings/ 插件 -> $settingsDest（本次更新 $settingsCopied 个文件）"
  } else {
    $settingsNote = "subplugins/settings/ 插件 -> $settingsDest（已是最新，无需拷贝）"
  }
}

# ── 2b-4. subplugins/skill-inject/ 插件（双通道技能注入）──────────────────────────────────
# 与 2b / 2b-1 / 2b-2 / 2b-3 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：全局层监听 agent/created，按 preset 是否在白名单决定是否在 agent.ctx
# 注册系统提示词 section（出厂白名单只见 adg-ptc，调度者与子代理都注册）。每次组装现读设置：
# 总开关开时，调度者先取统一组 skillInjectSkillsShared（出厂为空），再接仅调度者组 skillInjectSkillsMainOnly
# 同名统一组优先，只收一次，最后接非空自定义正文。子代理只取统一组（出厂为空，默认不收技能），
# 自定义正文仅在
# skillInjectTextSubagent 为 true 时追加。两组有序清单逐个读用户技能根 skills\<名>\SKILL.md，
# 出厂仅调度者组依次为 agsi-elegance、agent-sediment，统一组为空（thinking-framework 文件保留但不在出厂清单）。
# 旧键 skillInjectSkills / skillInjectSkillsSubagent 已退役硬切、不迁移。
# 技能文件都是本脚本第 1 节拷的 —— 注入正文与技能文件来自同一次安装。漏装会缺注入段。
$injectSrc = Join-Path $here 'subplugins\skill-inject'
$injectDest = Join-Path $root 'plugins\adg-skill-inject'
$injectNote = ''
$injectSkipped = $false
# 4c-9 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$injectInProfile = ''
if ($SkipPackages) {
  $injectNote = '跳过（-SkipPackages）'
  $injectSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $injectSrc 'package.json'))) {
  $injectNote = "未找到 $injectSrc，跳过 subplugins/skill-inject/ 插件部署"
  $injectSkipped = $true
} else {
  # 本清单与 subplugins/skill-inject/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。有子目录 lib\，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $injectDest 'lib') | Out-Null
  $injectFiles = @('index.mjs', 'lib\section.mjs', 'lib\user-settings.mjs', 'cordis.patch.yml',
  'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
  $injectCopied = 0
  $injectMissing = @()
  foreach ($rel in $injectFiles) {
    $from = Join-Path $injectSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $injectMissing += $rel; continue }
    $to = Join-Path $injectDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $injectCopied += 1
  }
  if ($injectMissing.Count -gt 0) {
    $injectNote = "subplugins/skill-inject/ 部署不完整：源里缺 $($injectMissing -join ', ')"
    $injectSkipped = $true
  } elseif ($injectCopied -gt 0) {
    $injectNote = "subplugins/skill-inject/ 插件 -> $injectDest（本次更新 $injectCopied 个文件）"
  } else {
    $injectNote = "subplugins/skill-inject/ 插件 -> $injectDest（已是最新，无需拷贝）"
  }
}

# ── 2b-5.（已退场）subplugins/context-tools/ 插件 ───────────────────────────────────────
# 2026-12-14 起不再有这一格：该插件只干一件事 —— 往系统提示词里塞「派子代理时要把这些上下文工具名
# 一并写进 tools」。那句话改由 `delegate` 派发时自己承担（见 subplugins/delegate/lib/context-tools.mjs
# 的目录表与 lib/delegate.mjs 的 planToolFilter）：自动补进那次委派的工具集合，系统提示词里不再有它。
# 编号不重排（旧说明里的 2b-5 仍指这一格）；装过它的 profile 由 4c-10 的迁移摘除。

# ── 2b-6. subplugins/tool-parallel/ 插件（并行执行提示）────────────────────────────
# 与 2b / 2b-1 / 2b-2 / 2b-3 / 2b-4 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：在 agent/created 时给**每个** agent（调度者与子代理都算，不按 preset、
# 不按呈现模式设门槛）在**那个 agent 自己的 agent.ctx** 上注册一段系统提示词 section。
# 呈现模式只决定正文变体：ctx.get('tools').selectExecutor(agent).describe(tools.definitions(agent))
# 的 knownNames/schemas 里含 run_code ⇒ 正文多一句 PTC 特例（"就是在同一次 run_code 程序里并发
# await tools.x()"）；不含 ⇒ 只有通用主体。判定抛错一律当"不是 PTC"走通用正文。
# 正文里**不写死任何工具名**：末尾那份"可并发 / 独占"清单是每次组装提示词时从
# tools.view(scope).visible 现算的（写死即过期，模型会拿过期清单下结论）。
# 漏装的症状是任何会话的系统提示词里都没有「## 并行执行（一次输出里多做）」段
# （退回"模型不知道一次能发多个调用"的旧状态），不报错。
$parallelSrc = Join-Path $here 'subplugins\tool-parallel'
$parallelDest = Join-Path $root 'plugins\adg-tool-parallel'
$parallelNote = ''
$parallelSkipped = $false
# 4c-12 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$parallelInProfile = ''
if ($SkipPackages) {
  $parallelNote = '跳过（-SkipPackages）'
  $parallelSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $parallelSrc 'package.json'))) {
  $parallelNote = "未找到 $parallelSrc，跳过 subplugins/tool-parallel/ 插件部署"
  $parallelSkipped = $true
} else {
  # 本清单与 subplugins/tool-parallel/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。有子目录 lib\，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $parallelDest 'lib') | Out-Null
  $parallelFiles = @('index.mjs', 'lib\guide.mjs', 'cordis.patch.yml', 'package.json', 'AGENTS.md',
  'design.md', 'testing-guide.md')
  $parallelCopied = 0
  $parallelMissing = @()
  foreach ($rel in $parallelFiles) {
    $from = Join-Path $parallelSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $parallelMissing += $rel; continue }
    $to = Join-Path $parallelDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $parallelCopied += 1
  }
  if ($parallelMissing.Count -gt 0) {
    $parallelNote = "subplugins/tool-parallel/ 部署不完整：源里缺 $($parallelMissing -join ', ')"
    $parallelSkipped = $true
  } elseif ($parallelCopied -gt 0) {
    $parallelNote = "subplugins/tool-parallel/ 插件 -> $parallelDest（本次更新 $parallelCopied 个文件）"
  } else {
    $parallelNote = "subplugins/tool-parallel/ 插件 -> $parallelDest（已是最新，无需拷贝）"
  }
}

# ── 2b-7. subplugins/turn-bookmarks/ 插件（轮次书签）────────────────────────────
# 与 2b / 2b-1..2b-6 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：浏览器半边在每轮回答末尾放一颗星标、把收藏的轮次在右侧目录栏
# 轨道条上染成粉色并在正文提问行左侧加粉线（跳转仍走 dsh 原生轨道按钮）；宿主半边
# 把书签存进该会话自己目录下的 sidecar adg-turn-bookmarks.json（删会话即一起删）。
# 漏装的症状是每轮末尾没有星标、目录栏不会染色（退回旧样子），不报错。
$tbSrc = Join-Path $here 'subplugins\turn-bookmarks'
$tbDest = Join-Path $root 'plugins\adg-turn-bookmarks'
$tbNote = ''
$tbSkipped = $false
# 4c-14 / 4c-15 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$tbInProfile = ''
if ($SkipPackages) {
  $tbNote = '跳过（-SkipPackages）'
  $tbSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $tbSrc 'package.json'))) {
  $tbNote = "未找到 $tbSrc，跳过 subplugins/turn-bookmarks/ 插件部署"
  $tbSkipped = $true
} else {
  # 本清单与 subplugins/turn-bookmarks/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。有子目录 lib\，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $tbDest 'lib') | Out-Null
  $tbFiles = @('index.mjs', 'client.js', 'lib\bookmarks.mjs', 'lib\outline.mjs',
  'cordis.patch.yml', 'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
  $tbCopied = 0
  $tbMissing = @()
  foreach ($rel in $tbFiles) {
    $from = Join-Path $tbSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $tbMissing += $rel; continue }
    $to = Join-Path $tbDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $tbCopied += 1
  }
  if ($tbMissing.Count -gt 0) {
    $tbNote = "subplugins/turn-bookmarks/ 部署不完整：源里缺 $($tbMissing -join ', ')"
    $tbSkipped = $true
  } elseif ($tbCopied -gt 0) {
    $tbNote = "subplugins/turn-bookmarks/ 插件 -> $tbDest（本次更新 $tbCopied 个文件）"
  } else {
    $tbNote = "subplugins/turn-bookmarks/ 插件 -> $tbDest（已是最新，无需拷贝）"
  }
}

# ── 2b-8. subplugins/harness-identity/ 插件（去除系统提示词固定段）────────────────────────────
# 与 2b / 2b-1..2b-7 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：在 agent/created 时判定"这个 agent 是不是 adg-ptc preset"，是就在那个
# agent 自己的 agent.ctx 上注册三段**与平台固定 section 同名、正文为空**的系统提示词 section
# —— harness:identity / harness:source / app:web-surface —— scoped 同名 section 覆盖 global
# 同名那条，空文本在渲染时被丢弃，于是开头那行 'You are an AI agent...'、checkout 说明段、
# Web GUI 说明段三段都被完全去掉（不替换成别的话、不留空行；调度者与子代理都算）。
# 漏装的症状是：这三段仍以平台默认文本出现在系统提示词里，不报错。
$harnessSrc = Join-Path $here 'subplugins\harness-identity'
$harnessDest = Join-Path $root 'plugins\adg-harness-identity'
$harnessNote = ''
$harnessSkipped = $false
# 4c-16 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$harnessInProfile = ''
if ($SkipPackages) {
  $harnessNote = '跳过（-SkipPackages）'
  $harnessSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $harnessSrc 'package.json'))) {
  $harnessNote = "未找到 $harnessSrc，跳过 subplugins/harness-identity/ 插件部署"
  $harnessSkipped = $true
} else {
  # 本清单与 subplugins/harness-identity/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。有子目录 lib\，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $harnessDest 'lib') | Out-Null
  $harnessFiles = @('index.mjs', 'lib\section.mjs', 'lib\user-settings.mjs', 'lib\brand-scrub.mjs', 'cordis.patch.yml',
  'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
  $harnessCopied = 0
  $harnessMissing = @()
  foreach ($rel in $harnessFiles) {
    $from = Join-Path $harnessSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $harnessMissing += $rel; continue }
    $to = Join-Path $harnessDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $harnessCopied += 1
  }
  if ($harnessMissing.Count -gt 0) {
    $harnessNote = "subplugins/harness-identity/ 部署不完整：源里缺 $($harnessMissing -join ', ')"
    $harnessSkipped = $true
  } elseif ($harnessCopied -gt 0) {
    $harnessNote = "subplugins/harness-identity/ 插件 -> $harnessDest（本次更新 $harnessCopied 个文件）"
  } else {
    $harnessNote = "subplugins/harness-identity/ 插件 -> $harnessDest（已是最新，无需拷贝）"
  }
}

# ── 2b-9. subplugins/sandbox-notice/ 插件（去除 run_code 沙箱提示噪声）──────────────────────────
# 与 2b / 2b-1..2b-8 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：在全局层监听 tools/post-execute，把 run_code 结果末尾由 PTC 渲染层追加的
# 'File sandbox enforcement is partial on this host.' 一行剥掉（只剥末尾整行、其它一概不动）。
# 漏装的症状是：run_code 结果末尾仍有那句状态声明（退回平台默认），不报错。
$sandboxSrc = Join-Path $here 'subplugins\sandbox-notice'
$sandboxDest = Join-Path $root 'plugins\adg-sandbox-notice'
$sandboxNote = ''
$sandboxSkipped = $false
# 4c-19 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$sandboxInProfile = ''
if ($SkipPackages) {
  $sandboxNote = '跳过（-SkipPackages）'
  $sandboxSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $sandboxSrc 'package.json'))) {
  $sandboxNote = "未找到 $sandboxSrc，跳过 subplugins/sandbox-notice/ 插件部署"
  $sandboxSkipped = $true
} else {
  # 本清单与 subplugins/sandbox-notice/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。有子目录 lib，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $sandboxDest 'lib') | Out-Null
  $sandboxFiles = @('index.mjs', 'lib\strip.mjs', 'cordis.patch.yml', 'package.json', 'AGENTS.md',
  'design.md', 'testing-guide.md')
  $sandboxCopied = 0
  $sandboxMissing = @()
  foreach ($rel in $sandboxFiles) {
    $from = Join-Path $sandboxSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $sandboxMissing += $rel; continue }
    $to = Join-Path $sandboxDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $sandboxCopied += 1
  }
  if ($sandboxMissing.Count -gt 0) {
    $sandboxNote = "subplugins/sandbox-notice/ 部署不完整：源里缺 $($sandboxMissing -join ', ')"
    $sandboxSkipped = $true
  } elseif ($sandboxCopied -gt 0) {
    $sandboxNote = "subplugins/sandbox-notice/ 插件 -> $sandboxDest（本次更新 $sandboxCopied 个文件）"
  } else {
    $sandboxNote = "subplugins/sandbox-notice/ 插件 -> $sandboxDest（已是最新，无需拷贝）"
  }
}

# ── 2b-10. subplugins/tool-timeout-mgm/ 插件（调节 run_code 默认超时）──────────────────────────
# 与 2b / 2b-1..2b-9 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：在全局层监听 tools/execute，在 run_code 出队前把设置页里的
# runCodeTimeoutSeconds（默认 300 秒、1..3600）同步进 PTC 运行时的 config.timeoutMs。
# 漏装的症状是：run_code 仍用运行时默认预算（省略 timeoutMs 时按平台默认），不报错。
$ttmSrc = Join-Path $here 'subplugins\tool-timeout-mgm'
$ttmDest = Join-Path $root 'plugins\adg-tool-timeout-mgm'
$ttmNote = ''
$ttmSkipped = $false
# 4c-21 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$ttmInProfile = ''
if ($SkipPackages) {
  $ttmNote = '跳过（-SkipPackages）'
  $ttmSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $ttmSrc 'package.json'))) {
  $ttmNote = "未找到 $ttmSrc，跳过 subplugins/tool-timeout-mgm/ 插件部署"
  $ttmSkipped = $true
} else {
  # 本清单与 subplugins/tool-timeout-mgm/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。有子目录 lib，先建出来。
  New-Item -ItemType Directory -Force -Path (Join-Path $ttmDest 'lib') | Out-Null
  $ttmFiles = @('index.mjs', 'lib\user-settings.mjs', 'cordis.patch.yml', 'package.json',
  'AGENTS.md', 'design.md', 'testing-guide.md')
  $ttmCopied = 0
  $ttmMissing = @()
  foreach ($rel in $ttmFiles) {
    $from = Join-Path $ttmSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $ttmMissing += $rel; continue }
    $to = Join-Path $ttmDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $ttmCopied += 1
  }
  if ($ttmMissing.Count -gt 0) {
    $ttmNote = "subplugins/tool-timeout-mgm/ 部署不完整：源里缺 $($ttmMissing -join ', ')"
    $ttmSkipped = $true
  } elseif ($ttmCopied -gt 0) {
    $ttmNote = "subplugins/tool-timeout-mgm/ 插件 -> $ttmDest（本次更新 $ttmCopied 个文件）"
  } else {
    $ttmNote = "subplugins/tool-timeout-mgm/ 插件 -> $ttmDest（已是最新，无需拷贝）"
  }
}

# ── 2b-11. subplugins/pinned-sessions/ 插件（侧边栏「关注」目录）──────────────────────────
# 与 2b / 2b-1..2b-10 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：浏览器半边在侧边栏会话树的最上方插一个「关注」目录，把**所有工作区**里
# 被置顶的会话聚到一起（组头可折叠、行点一下就打开那个会话、不能删除）；宿主半边是空的 ——
# 置顶集合本来就在宿主的工作区注册表里（workspaces.list 的 pinnedSessionIds），客户端直接读。
# 漏装的症状是这个目录整块不出现（退回旧样子），不报错。
$pinSrc = Join-Path $here 'subplugins\pinned-sessions'
$pinDest = Join-Path $root 'plugins\adg-pinned-sessions'
$pinNote = ''
$pinSkipped = $false
# 4c-23 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$pinInProfile = ''
if ($SkipPackages) {
  $pinNote = '跳过（-SkipPackages）'
  $pinSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $pinSrc 'package.json'))) {
  $pinNote = "未找到 $pinSrc，跳过 subplugins/pinned-sessions/ 插件部署"
  $pinSkipped = $true
} else {
  # 本清单与 subplugins/pinned-sessions/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。本包没有子目录，所以目标目录得自己建
  # —— 其余 2b-* 块是靠建 lib\ 顺带建出父目录的，本包没有 lib\，漏了这一步就是首次安装直接报
  # DirectoryNotFoundException（2026-12-08 真发生过）。
  New-Item -ItemType Directory -Force -Path $pinDest | Out-Null
  $pinFiles = @('index.mjs', 'client.js', 'cordis.patch.yml', 'package.json', 'AGENTS.md',
  'design.md', 'testing-guide.md')
  $pinCopied = 0
  $pinMissing = @()
  foreach ($rel in $pinFiles) {
    $from = Join-Path $pinSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $pinMissing += $rel; continue }
    $to = Join-Path $pinDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $pinCopied += 1
  }
  # 再按目标目录核一遍：Copy-Item 的失败是**非终止**错误，不核就会落到下面"已是最新"那一支里假装成功。
  $pinAbsent = @($pinFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $pinDest $_)) })
  if ($pinMissing.Count -gt 0) {
    $pinNote = "subplugins/pinned-sessions/ 部署不完整：源里缺 $($pinMissing -join ', ')"
    $pinSkipped = $true
  } elseif ($pinAbsent.Count -gt 0) {
    $pinNote = "subplugins/pinned-sessions/ 部署失败：$pinDest 下缺 $($pinAbsent.Count) 个文件（$($pinAbsent[0])…）"
    $pinSkipped = $true
  } elseif ($pinCopied -gt 0) {
    $pinNote = "subplugins/pinned-sessions/ 插件 -> $pinDest（本次更新 $pinCopied 个文件）"
  } else {
    $pinNote = "subplugins/pinned-sessions/ 插件 -> $pinDest（已是最新，无需拷贝）"
  }
}
# ── 2b-12. subplugins/scroll-memory/ 插件（会话阅读位置记忆）──────────────────────────
# 与 2b / 2b-1..2b-11 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：浏览器半边按每个会话记忆最后的阅读位置（最上面那张锚点行 + 行内偏移 +
# 原始 scrollTop 三元组），写进浏览器 localStorage；重开该会话时 dsh 先把视图拉到底（它内存里
# 没有跨重启的记忆），本插件随即起一个有限帧循环把 scrollTop 对回保存的位置，用户一动就收手。
# 宿主半边是空的 —— 位置只活在浏览器本地，不需要路由、不落盘、不新增任何持久化。
# 漏装的症状是每个会话重开都从底部开始（退回 dsh 默认行为），不报错。
$scrSrc = Join-Path $here 'subplugins\scroll-memory'
$scrDest = Join-Path $root 'plugins\adg-scroll-memory'
$scrNote = ''
$scrSkipped = $false
# 4c-25 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$scrInProfile = ''
if ($SkipPackages) {
  $scrNote = '跳过（-SkipPackages）'
  $scrSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $scrSrc 'package.json'))) {
  $scrNote = "未找到 $scrSrc，跳过 subplugins/scroll-memory/ 插件部署"
  $scrSkipped = $true
} else {
  # 本清单与 subplugins/scroll-memory/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。本包没有子目录，所以目标目录得自己建
  # —— 其余 2b-* 块是靠建 lib\ 顺带建出父目录的，本包没有 lib\，漏了这一步就是首次安装直接报
  # DirectoryNotFoundException。
  New-Item -ItemType Directory -Force -Path $scrDest | Out-Null
  $scrFiles = @('index.mjs', 'client.js', 'cordis.patch.yml', 'package.json', 'AGENTS.md',
  'design.md', 'testing-guide.md')
  $scrCopied = 0
  $scrMissing = @()
  foreach ($rel in $scrFiles) {
    $from = Join-Path $scrSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $scrMissing += $rel; continue }
    $to = Join-Path $scrDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $scrCopied += 1
  }
  # 再按目标目录核一遍：Copy-Item 的失败是**非终止**错误，不核就会落到下面"已是最新"那一支里假装成功。
  $scrAbsent = @($scrFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $scrDest $_)) })
  if ($scrMissing.Count -gt 0) {
    $scrNote = "subplugins/scroll-memory/ 部署不完整：源里缺 $($scrMissing -join ', ')"
    $scrSkipped = $true
  } elseif ($scrAbsent.Count -gt 0) {
    $scrNote = "subplugins/scroll-memory/ 部署失败：$scrDest 下缺 $($scrAbsent.Count) 个文件（$($scrAbsent[0])…）"
    $scrSkipped = $true
  } elseif ($scrCopied -gt 0) {
    $scrNote = "subplugins/scroll-memory/ 插件 -> $scrDest（本次更新 $scrCopied 个文件）"
  } else {
    $scrNote = "subplugins/scroll-memory/ 插件 -> $scrDest（已是最新，无需拷贝）"
  }
}

# ── 2b-13. subplugins/super-power/ 插件（「超能」开关：按会话注入两段提示词 + 绿光晕）──────
# 与 2b / 2b-1..2b-12 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：宿主半边给每个 agent 挂两段 systemPrompt section（order 99 = 预算、
# order 101 = 思维框架），每次组装现读 $root\adg-super-power.json 决定发不发；浏览器半边按会话
# 在输入框（composer 卡片）四周画一圈绿色光晕，点它即关、关掉后换成同形同宽的灰色光晕（可点回）。
# 它比别多一步：首次安装要把出厂正文种到 $root\adg-super-power.md。那个文件**归用户**，
# 之后本脚本一个字都不覆盖它（用户可能已经把里面的正文改成了自己的话）。
# 漏装的症状是两段提示词都不出现、也没有那圈光晕（退回 dsh 默认行为），不报错。
$supSrc = Join-Path $here 'subplugins\super-power'
$supDest = Join-Path $root 'plugins\adg-super-power'
$supNote = ''
$supSkipped = $false
# 4c-27 的断言要用它；在这里初始化，免得某个分支没赋值就被读。
$supInProfile = ''
if ($SkipPackages) {
  $supNote = '跳过（-SkipPackages）'
  $supSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $supSrc 'package.json'))) {
  $supNote = "未找到 $supSrc，跳过 subplugins/super-power/ 插件部署"
  $supSkipped = $true
} else {
  # 本清单与 subplugins/super-power/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。本包有 lib\ 与 defaults\ 两个子目录，
  # 得逐个建出来 —— 别指望 Copy-Item 替你建父目录（首次安装会直接报 DirectoryNotFoundException）。
  New-Item -ItemType Directory -Force -Path $supDest | Out-Null
  $supFiles = @('index.mjs', 'client.js', 'cordis.patch.yml', 'package.json', 'lib\state.mjs',
  'lib\text.mjs', 'lib\hotkey.mjs', 'lib\user-settings.mjs', 'defaults\adg-super-power.txt',
  'AGENTS.md', 'design.md', 'testing-guide.md')
  $supCopied = 0
  $supMissing = @()
  foreach ($rel in $supFiles) {
    $from = Join-Path $supSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $supMissing += $rel; continue }
    $to = Join-Path $supDest $rel
    $toDir = Split-Path -Parent $to
    if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Force -Path $toDir | Out-Null }
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $supCopied += 1
  }
  # 再按目标目录核一遍：Copy-Item 的失败是**非终止**错误，不核就会落到下面"已是最新"那一支里假装成功。
  $supAbsent = @($supFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $supDest $_)) })
  if ($supMissing.Count -gt 0) {
    $supNote = "subplugins/super-power/ 部署不完整：源里缺 $($supMissing -join ', ')"
    $supSkipped = $true
  } elseif ($supAbsent.Count -gt 0) {
    $supNote = "subplugins/super-power/ 部署失败：$supDest 下缺 $($supAbsent.Count) 个文件（$($supAbsent[0])…）"
    $supSkipped = $true
  } elseif ($supCopied -gt 0) {
    $supNote = "subplugins/super-power/ 插件 -> $supDest（本次更新 $supCopied 个文件）"
  } else {
    $supNote = "subplugins/super-power/ 插件 -> $supDest（已是最新，无需拷贝）"
  }

  # 出厂正文只种一次：文件已在就一个字都不动，缺了才从包里拷一份种子。
  if (-not $supSkipped) {
    $supTextDest = Join-Path $root 'adg-super-power.md'
    if (Test-Path -LiteralPath $supTextDest) {
      $supNote += "；$supTextDest 已在（未覆盖）"
    } else {
      Copy-Item -Force -LiteralPath (Join-Path $supSrc 'defaults\adg-super-power.txt') -Destination $supTextDest
      $supNote += "；已种 $supTextDest（此后整个文件归你改，本脚本不再覆盖）"
    }
  }
}

# ── 2b-14. subplugins/effort-scrub/ 插件（模型位拖动改推理等级 + 星云滑块）────────────
# 与 2b / 2b-1..2b-13 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具、不开路由、不落盘：宿主半边是空壳，浏览器半边在 composer 的模型位上接住指针手势，
# 按住左右拖即连续改当前会话的推理等级，松手才提交一次；档位与当前值来自公开客户端服务
# ctx.modelDirectories（与 /model 弹窗同一份数据），提交走同一个 ModelDirectory.select。
# 漏装的症状是模型位上没有这个手势（点开菜单照旧），不报错、也不影响别的插件。
$esSrc = Join-Path $here 'subplugins\effort-scrub'
$esDest = Join-Path $root 'plugins\adg-effort-scrub'
$esNote = ''
$esSkipped = $false
$esInProfile = ''
$esFiles = @('index.mjs', 'client.js', 'cordis.patch.yml', 'package.json', 'AGENTS.md', 'design.md', 'testing-guide.md')
if ($SkipPackages) {
  $esNote = '跳过（-SkipPackages）'
  $esSkipped = $true
} elseif (-not (Test-Path -LiteralPath (Join-Path $esSrc 'package.json'))) {
  $esNote = "未找到 $esSrc，跳过 subplugins/effort-scrub/ 插件部署"
  $esSkipped = $true
} else {
  # 本清单与 subplugins/effort-scrub/package.json 的 files 字段故意不同：多一个 package.json
  # （稳定副本要能被 dsh plugin add 以 file: 解析）。本包没有子目录，不需要预先建中间目录。
  New-Item -ItemType Directory -Force -Path $esDest | Out-Null
  $esCopied = 0
  $esMissing = @()
  foreach ($rel in $esFiles) {
    $from = Join-Path $esSrc $rel
    if (-not (Test-Path -LiteralPath $from)) { $esMissing += $rel; continue }
    $to = Join-Path $esDest $rel
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $esCopied += 1
  }
  # 再按目标目录核一遍：Copy-Item 的失败是**非终止**错误，不核就会落到下面"已是最新"那一支里假装成功。
  $esAbsent = @($esFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $esDest $_)) })
  if ($esMissing.Count -gt 0) {
    $esNote = "subplugins/effort-scrub/ 部署不完整：源里缺 $($esMissing -join ', ')"
    $esSkipped = $true
  } elseif ($esAbsent.Count -gt 0) {
    $esNote = "subplugins/effort-scrub/ 部署失败：$esDest 下缺 $($esAbsent.Count) 个文件（$($esAbsent[0])…）"
    $esSkipped = $true
  } elseif ($esCopied -gt 0) {
    $esNote = "subplugins/effort-scrub/ 插件 -> $esDest（本次更新 $esCopied 个文件）"
  } else {
    $esNote = "subplugins/effort-scrub/ 插件 -> $esDest（已是最新，无需拷贝）"
  }
}
# ── 2b-15..19. 并入本仓库维护的 5 枚上游插件 ────────────────────────────────────────────
# windows-notifier / subagent-mgm / bigger-choice / git-bash / maximize 原先各自是独立仓库、
# 以独立 `file:` 依赖装进 profile；现在并入本仓库维护，与上面 13 枚同形（普通插件包、用户根
# 稳定副本、file: 依赖、重启 dsh 才注册）。与上面逐块写法等价，只是改用「一张表 + 两个通用
# 循环」部署：每枚只声明源目录与拷贝清单两行，省掉 5 份近乎相同的复制 / 安装 / 读回样板。
# 判据仍由 tools\check-subplugin-deploy.mjs 钉住 —— 它按下面 $<key>Src / $<key>Files 两个字面量解析。
$wpnSrc = Join-Path $here 'subplugins\windows-notifier'
$wpnFiles = @('src\plugin.js', 'src\client.js', 'src\config.js', 'src\lineage.js', 'src\messages.js', 'src\notify.js', 'src\settings.js', 'scripts\toast.ps1', 'scripts\send-test-toast.mjs', 'scripts\sync-to-profile.ps1', 'examples\cordis.patch.yml', 'cordis.patch.yml', 'package.json', 'README.md', 'LICENSE')
$samSrc = Join-Path $here 'subplugins\subagent-mgm'
$samFiles = @('index.js', 'client.js', 'cordis.patch.yml', 'package.json', 'README.md')
$bigSrc = Join-Path $here 'subplugins\bigger-choice'
$bigFiles = @('index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'package.json', 'README.md')
$gbsSrc = Join-Path $here 'subplugins\git-bash'
$gbsFiles = @('index.js', 'lib\client.js', 'locale\en.json', 'locale\zh.json', 'cordis.patch.yml', 'icon.svg', 'package.json', 'README.md')
$mzxSrc = Join-Path $here 'subplugins\maximize'
$mzxFiles = @('index.js', 'client.js', 'cordis.patch.yml', 'package.json')

# 每枚：包名 / 源 / 拷贝清单 / 稳定副本落点 / 备注。拷贝循环改写 Note 与 Skipped，profile 循环与末尾自检读它们。
# 稳定副本目录名沿用包名（plugins\<包名>），与上游 file: 落点同名 —— 重装即原地换指，不产生第二份。
$extraPlugins = @(
  @{ Pkg = 'dsh-windows-notifier'; Src = $wpnSrc; Files = $wpnFiles; Dest = (Join-Path $root 'plugins\dsh-windows-notifier'); Note = ''; Skipped = $false },
  @{ Pkg = 'dsh-subagent-mgm'; Src = $samSrc; Files = $samFiles; Dest = (Join-Path $root 'plugins\dsh-subagent-mgm'); Note = ''; Skipped = $false },
  @{ Pkg = 'dsh-bigger-choice'; Src = $bigSrc; Files = $bigFiles; Dest = (Join-Path $root 'plugins\dsh-bigger-choice'); Note = ''; Skipped = $false },
  @{ Pkg = 'dsh-git-bash'; Src = $gbsSrc; Files = $gbsFiles; Dest = (Join-Path $root 'plugins\dsh-git-bash'); Note = ''; Skipped = $false },
  @{ Pkg = 'dsh-maximize'; Src = $mzxSrc; Files = $mzxFiles; Dest = (Join-Path $root 'plugins\dsh-maximize'); Note = ''; Skipped = $false }
)
foreach ($ep in $extraPlugins) {
  if ($SkipPackages) { $ep.Note = '跳过（-SkipPackages）'; $ep.Skipped = $true; continue }
  if (-not (Test-Path -LiteralPath (Join-Path $ep.Src 'package.json'))) {
    $ep.Note = "未找到 $($ep.Src)，跳过 $($ep.Pkg) 插件部署"; $ep.Skipped = $true; continue
  }
  $epCopied = 0
  $epMissing = @()
  foreach ($rel in $ep.Files) {
    $from = Join-Path $ep.Src $rel
    if (-not (Test-Path -LiteralPath $from)) { $epMissing += $rel; continue }
    $to = Join-Path $ep.Dest $rel
    $toDir = Split-Path -Parent $to
    if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Force -Path $toDir | Out-Null }
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $epCopied += 1
  }
  if ($epMissing.Count -gt 0) { $ep.Note = "$($ep.Pkg) 部署不完整：源里缺 $($epMissing -join ', ')"; $ep.Skipped = $true }
  elseif ($epCopied -gt 0) { $ep.Note = "$($ep.Pkg) -> $($ep.Dest)（本次更新 $epCopied 个文件）" }
  else { $ep.Note = "$($ep.Pkg) -> $($ep.Dest)（已是最新，无需拷贝）" }
}



# ── 3. preset bundle：每种味道都生成 → 各自落到自己的稳定位置（每 profile 只 link 一份）──
# preset 是一个 **bundle**：仓库里的 preset\ 是唯一文本真相源，本脚本每次安装都重跑生成器
# 把它编译成 bundle\adg-*\cordis.patch.yml，再拷进 $DSH_HOME\bundles\ 下各味道自己的稳定目录。
# 源文件永远只有 preset\preset.yml + preset\agent.cordis.yml；bundle\adg-*\ 是构建产物
# （在 .gitignore 里），每次安装都重新生成，所以没有人需要手改 patch。
# 各注入组的工具名**既不进源文件、也不进生成物**：由 `delegate` 派发时按本进程实际注册的名字补入
# （见 subplugins\delegate\lib\context-tools.mjs 的目录表与 lib\delegate.mjs 的 planToolFilter）。
# 味道仍要各生成一份，但差异只剩 bili 那一行 `compaction-basic.auto`。
# **每种味道都无条件生成**：省掉"这一跑要不要重建那一份"的判断，稳定目录里的形状永远等于它该有的形状。
# 味道表**不在本脚本里手抄**：`node tools\resolve-flavor.mjs --list` 一次给出全部味道的
# "味道键 / 稳定目录名 / gen 旗标"（拼法只写在 tools\flavors.mjs），以后再加入注入组不用改这里。
# outDir 传绝对路径：gen 脚本用的是 process.cwd()，不能跟着"用户从哪个目录调用本脚本"漂。
$flavorListLog = Join-Path $root 'adg-flavor-list.log'
cmd /c "node `"$here\tools\resolve-flavor.mjs`" --list > `"$flavorListLog`" 2>&1"
if ($LASTEXITCODE -ne 0) { throw "tools\resolve-flavor.mjs --list 失败（exit $LASTEXITCODE）" }
$genFlavors = @()
foreach ($line in @(Get-Content -LiteralPath $flavorListLog -Encoding UTF8)) {
  if ("$line".Trim() -eq '') { continue }
  $genParts = "$line".Split("`t")
  if ($genParts.Length -lt 3) { throw "tools\resolve-flavor.mjs --list 的输出不是三列 TSV：$line" }
  $key = [string]$genParts[0]
  $flags = @(([string]$genParts[2] -split ' ') | Where-Object { $_ -ne '' })
  $autoNote = $(if ($flags -contains '--with-billion-context') { ' + compaction-basic auto: false' } else { '' })
  $note = $(if ($flags.Count -eq 0) { '无构建期差异（工具名与味道无关，由 delegate 派发时补入）' } else { "构建期旗标 $($flags -join ' ')$autoNote；工具名与味道无关（由 delegate 派发时补入）" })
  $genFlavors += [ordered]@{
    flavor = $key
    out = (Join-Path $here ("bundle\adg-" + ($key -replace '\+', '-')))
    flags = $flags
    dest = (Join-Path $root "bundles\$([string]$genParts[1])")
    note = $note
  }
}
Remove-Item -LiteralPath $flavorListLog -Force -ErrorAction SilentlyContinue
if ($genFlavors.Count -eq 0) { throw "tools\resolve-flavor.mjs --list 什么也没给出" }
foreach ($gen in $genFlavors) {
  & node (Join-Path $here 'tools\gen-preset-bundle.mjs') $gen.out @($gen.flags)
  if ($LASTEXITCODE -ne 0) { throw "tools\gen-preset-bundle.mjs $($gen.flags -join ' ') 失败（exit $LASTEXITCODE）" }
}

# $DSH_HOME\bundles\ 是稳定位置：profile 只引用这里，仓库可以随便挪/删。
# 每种味道的 package.json 必须**逐字节相同、包名都叫 $bundleName**（profile 的 dsh.profile.bundles 那一行
# 各味道通用，差别只在 link 指向哪个目录），所以拷完当场用哈希验一遍。
$bundlePkgHashes = [ordered]@{}
foreach ($gen in $genFlavors) {
  $dest = $gen.dest
  if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Copy-Item -LiteralPath (Join-Path $gen.out 'cordis.patch.yml') -Destination $dest -Force
  Copy-Item -LiteralPath (Join-Path $gen.out 'package.json') -Destination $dest -Force
  $bundlePkgHashes[[string]$gen.flavor] = (Get-FileHash -LiteralPath (Join-Path $dest 'package.json') -Algorithm SHA256).Hash
}
if (@($bundlePkgHashes.Values | Select-Object -Unique).Count -ne 1) {
  throw "各味道的 package.json 不是逐字节相同（$(($bundlePkgHashes.Keys | ForEach-Object { "$_=$($bundlePkgHashes[$_])" }) -join ' / ')）—— 包名与清单必须一致，profile 的 dsh.profile.bundles 才能各味道通用"
}
$plainDest = ($genFlavors | Where-Object { $_.flavor -eq 'plain' } | Select-Object -First 1).dest
if (-not $plainDest) { throw "tools\resolve-flavor.mjs --list 没给出 plain 味道（稳定目录里那份是基准，必须有）" }
$plainPkgName = "$((Get-Content -LiteralPath (Join-Path $plainDest 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).name)"
if ($plainPkgName -ne $bundleName) {
  throw "稳定目录里的包名是 $plainPkgName，期望 $bundleName（profile 的 dsh.profile.bundles 那一行按这个包名写）"
}

# ── 4. 装进目标 profile（依赖 link + 写进该 profile 的 dsh.profile.bundles）────────
$pnpm = (Get-Command pnpm -ErrorAction SilentlyContinue)
$installNotes = @()
$packageFailed = $false
foreach ($name in $Profiles) {
  $profileDir = Join-Path $profilesDir $name
  $manifest = Join-Path $profileDir 'package.json'
  if (-not (Test-Path -LiteralPath $manifest)) { throw "profile 不存在：$profileDir" }

  # 4a. 依赖（等价于 `dsh plugin --profile <name> add link:<dir>`，那是一条 pnpm 直通命令）。
  # 用 link: 而不是把文件真拷进 node_modules：目标目录在 $DSH_HOME 下的稳定位置，
  # 重新生成 preset 之后不用重装就生效。
  # 这个 profile 该拿哪一种味道的稳定目录（见上面第 0 节的 $flavorOf / $bundleDirOf）。换味道也只在这一步发生：
  # 同一个包名 `link:` 到另一个目录，profile 的 `dsh.profile.bundles` 一行都不用改（各味道包名相同）。
  $flavor = [string]$flavorOf[[string]$name]
  $wantBundle = Join-Path $root "bundles\$($bundleDirOf[[string]$name])"
  $pnpmFailed = $false
  if ($SkipPackages) {
    $installNotes += "$name : 跳过依赖安装（-SkipPackages）—— 这个 profile 期望的味道是 $flavor（$wantBundle）"
  } elseif (-not $pnpm) {
    $pnpmFailed = $true
    $installNotes += "$name : 未找到 pnpm，跳过依赖安装 —— 请在该 profile 里执行 pnpm add link:`"$wantBundle`""
  } else {
    Push-Location $profileDir
    try {
      # 走 cmd /c 而不是直接 `& pnpm`：Windows PowerShell 5.1 里原生命令写 stderr 会生成
      # ErrorRecord，在 $ErrorActionPreference='Stop' 下直接变成终止错误（实测：脚本在 web
      # 这一步整个退出、exit 1，后面的 profile 根本没跑到）。cmd 自己把两个流重定向进日志，
      # PowerShell 就看不到 stderr 了。
      # pnpm 失败本身有个很常见的原因：**dsh 正在运行时**它发现 node_modules 不是自己管的
      # （.modules.yaml 缺失）就想整目录重建，而文件被运行中的 dsh 占着
      # （实测：ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR / os error 32）。那要先关掉 dsh。
      $pnpmLog = Join-Path $profileDir 'pnpm-adg-install.log'
      cmd /c "pnpm add `"link:$wantBundle`" > `"$pnpmLog`" 2>&1"
      if ($LASTEXITCODE -ne 0) {
        $pnpmFailed = $true
        $installNotes += "$name : pnpm add 失败（exit $LASTEXITCODE）—— 常见原因是 dsh 正在运行、node_modules 被占用；关掉 dsh 后重跑本脚本（日志 $pnpmLog）"
        Write-Host (Get-Content -LiteralPath $pnpmLog -Raw -Encoding UTF8)
      } else {
        Remove-Item -LiteralPath $pnpmLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已 link $bundleName（$flavor 味道）"
      }
    } finally { Pop-Location }
  }

  # 4b. bundle 必须被选进 dsh.profile.bundles，否则它的 patch 层根本不会被读。
  # 但"选进列表"和"包装上了"必须同时成立：只写列表而包装不上，会让这个 profile 启动时报
  # 未安装的 bundle。所以先确认包真的解析得到，包不在就只报告、不写列表。
  if (-not (Test-Path -LiteralPath (Join-Path $profileDir "node_modules\$bundleName\package.json"))) {
    $packageFailed = $true
    $installNotes += "$name : $bundleName 还没装进这个 profile 的 node_modules —— 未写入 dsh.profile.bundles（先解决上一条的 pnpm 失败）"
    continue
  }
  # pnpm 那一步失败、但包其实早就在位（例如上一次安装留下的）时不算失败，只说明本次没重装依赖。
  if ($pnpmFailed) {
    $installNotes += "$name : pnpm 那一步没成功，但 $bundleName 已在 node_modules 里 —— 本次安装不受影响"
  }
  # 4b-1. 断言**已经链接进去的那一份**的味道，正是这个 profile 该拿的味道。
  # 判据不能是"包在不在"：各味道的 package.json 逐字节相同、包名也一样，只有产物本体不同 ——
  # 所以让 tools\check-bundle-flavor.mjs 逐行验调度 persona 里那段注入说明与 compaction-basic 的 auto
  # （每种味道各按自己的注入组断言：该有的全有、不该有的一个都不能出现）。
  # 这一格是本缺陷的"静默失效"出口：味道换错时一切看起来都正常，只有调度 persona 少了那段说明（子代理的工具面少那四个名字）
  # （本机复现过：web 链接的是 plain，子代理报 unknown tool compress）。
  $linkedPatch = Join-Path $profileDir "node_modules\$bundleName\cordis.patch.yml"
  $flavorLog = Join-Path $profileDir 'adg-flavor-check.log'
  $flavorReport = @()
  $flavorOk = $false
  if (Test-Path -LiteralPath $linkedPatch) {
    # 同第 0 节：不收原生命令的 stdout，走 cmd 重定向写文件再读 —— 否则拿不到报告、$LASTEXITCODE 还是
    # 上一条命令留下的 0，这一格会**假装通过**（比不做断言更糟：它把"味道错了"报成"味道对"）。
    cmd /c "node `"$here\tools\check-bundle-flavor.mjs`" `"$linkedPatch`" $flavor > `"$flavorLog`" 2>&1"
    $flavorOk = ($LASTEXITCODE -eq 0)
    if (Test-Path -LiteralPath $flavorLog) {
      $flavorReport = @(Get-Content -LiteralPath $flavorLog -Encoding UTF8)
      Remove-Item -LiteralPath $flavorLog -Force
    } else {
      $flavorOk = $false
      $flavorReport = @("tools\check-bundle-flavor.mjs 没写出报告（$flavorLog 不在）")
    }
  } else {
    $flavorReport = @("$linkedPatch 不存在")
  }
  if ($flavorOk) {
    $installNotes += "$name : 落点味道 = $flavor（tools\check-bundle-flavor.mjs 通过）"
  } else {
    $installNotes += "$name : 落点味道 ≠ $flavor —— 链接到的还是另一种味道（换味道那一步没成功；调度 persona 会少/多一段「委派时要带上哪些上下文工具」的说明）"
    foreach ($flavorLine in $flavorReport) { Write-Host "      $flavorLine" }
    $packageFailed = $true
  }

  # 4c. adg-notify 插件（notify_user）也装进这个 profile，并写进同一个 dsh.profile.bundles。
  # **这是硬依赖，不是可选项**：notify_user 是全局层的工具名，调度智能体随时可能在 `delegate` 的
  # `tools` 里把它给某个子代理（"撞上登录墙就推一条通知给用户"）—— 哪个 profile 装了 bundle
  # 却没装本插件，那次委派就抛 `names unknown global tool notify_user`（dsh-tools 的 restrict）。
  # 所以"装着 bundle 的 profile 必须同时装着 adg-notify"这条不变量只有本脚本在守。
  # 用 `dsh plugin --profile <n> add file:<dir>` 而不是手抄 manifest：这条命令自己会
  #   (1) 跑 pnpm add（包以真目录落进该 profile 的 node_modules）
  #   (2) reconcile 一遍，把声明了 dsh.bundle 的依赖追加进 dsh.profile.bundles
  # （2 是它内部做的，所以下面还要**读回来断言**，不拿它的返回码当证据。）
  # 它的输出等价于一条 pnpm 直通命令（实测 `dsh plugin --help` 打印的是 pnpm 的 help）。
  if ($notifySkipped) {
    $installNotes += "$name : adg-notify 未部署（$notifyNote）—— 委派里写 notify_user 会拿到「未生效」"
  } else {
    $notifyInProfile = Join-Path $profileDir "node_modules\adg-notify\package.json"
    $notifyNeedInstall = -not (Test-Path -LiteralPath $notifyInProfile)
    if (-not $notifyNeedInstall) {
      $installNotes += "$name : adg-notify 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-notify 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$notifyDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $notifyLog = Join-Path $profileDir 'pnpm-adg-notify.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$notifyDest`" > `"$notifyLog`" 2>&1"
        $notifyExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $notifyInProfile) {
        Remove-Item -LiteralPath $notifyLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-notify（dsh plugin add exit $notifyExit）"
      } else {
        # 宿主正在运行时 pnpm 换目录会被 Windows 拒绝（os error 32 / EPERM）。这不是本插件的缺陷，
        # 按 preset\AGENTS.md「已知限制」的口径：如实报告 + 继续，**不要**为此杀掉 dsh 进程。
        $installNotes += "$name : adg-notify 没装进 $profileDir（dsh plugin add exit $notifyExit）—— 关掉 dsh 后重跑本脚本（日志 $notifyLog）"
        if (Test-Path -LiteralPath $notifyLog) { Write-Host (Get-Content -LiteralPath $notifyLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-4. adg-delegate 插件（delegate）—— 本 profile 的**唯一委派入口**。
  # 与 4c 同形（file: 依赖 + reconcile）。漏装的后果最重：preset 的 delegation 组里
  # 只有一行 `agent`，而开子代理的工具（delegate）根本不在 preset 里 —— 它在全局层。所以
  # "装了 bundle 却没装 adg-delegate"的 profile 里，调度者手上没有任何能委派的工具，整套
  # Adg PTC 模式退回成单智能体（不报错，只是静默失去能力）—— 必须在这里如实报告。
  if ($delegateSkipped) {
    $installNotes += "$name : adg-delegate 未部署（$delegateNote）—— 调度者手上没有任何委派工具（delegate 不在 preset 里，它在全局层）"
  } else {
    $delegateInProfile = Join-Path $profileDir "node_modules\adg-delegate\package.json"
    $delegateNeedInstall = -not (Test-Path -LiteralPath $delegateInProfile)
    if (-not $delegateNeedInstall) {
      $installNotes += "$name : adg-delegate 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-delegate 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$delegateDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $delegateLog = Join-Path $profileDir 'pnpm-adg-delegate.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$delegateDest`" > `"$delegateLog`" 2>&1"
        $delegateExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $delegateInProfile) {
        Remove-Item -LiteralPath $delegateLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-delegate（dsh plugin add exit $delegateExit）"
      } else {
        $installNotes += "$name : adg-delegate 没装进 $profileDir（dsh plugin add exit $delegateExit）—— 关掉 dsh 后重跑本脚本（日志 $delegateLog）"
        if (Test-Path -LiteralPath $delegateLog) { Write-Host (Get-Content -LiteralPath $delegateLog -Raw -Encoding UTF8) }
      }
    }
  }

  $json = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
  $bundles = @($json.dsh.profile.bundles)
  if ($bundles -contains $bundleName) {
    $installNotes += "$name : $bundleName 已在 dsh.profile.bundles 里"
  } else {
    Copy-Item -LiteralPath $manifest -Destination "$manifest.bak-adg-bundle" -Force
    $json.dsh.profile.bundles = @($bundles + $bundleName)
    [System.IO.File]::WriteAllText($manifest, ($json | ConvertTo-Json -Depth 10), $utf8NoBom)
    $installNotes += "$name : 已把 $bundleName 加进 dsh.profile.bundles（原文件备份 $manifest.bak-adg-bundle）"
  }

  # 4c-1. 写完之后**读回来断言** adg-notify 的三件事，缺一就不算装好：
  #   ① 包真在 node_modules 里（解析得到）；② dependencies 里有它；③ dsh.profile.bundles 里有它。
  # 只满足其中一部分是最坏的情况：bundle 装了、插件没装时，那次给子代理 `notify_user` 的委派
  # 会在派发时报 `names unknown global tool notify_user`；反过来只写列表而包装不上，这个 profile 启动就先报错。
  # 断言读的是刚落盘的文件，不信任任何上一步的返回值。
  if (-not $notifySkipped) {
    $reread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $depLine = @($reread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-notify' }).Count -gt 0
    $listedLine = @($reread.dsh.profile.bundles) -contains 'adg-notify'
    $pkgName = ''
    if (Test-Path -LiteralPath $notifyInProfile) {
      $pkgName = (Get-Content -LiteralPath $notifyInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($pkgName -ne 'adg-notify') { $notifyNeedInstall = $true }
    if ($depLine -and $listedLine -and ($pkgName -eq 'adg-notify')) {
      $installNotes += "$name : adg-notify 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($pkgName -eq 'adg-notify') {
      $installNotes += "$name : adg-notify 包在位，但 manifest 缺一格（dependencies=$depLine / dsh.profile.bundles=$listedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-notify **没装进 node_modules**（dependencies=$depLine / dsh.profile.bundles=$listedLine）—— 委派里写 notify_user 会拿到「未生效」"
    }
  }

  # 4c-5. 同样读回来断言 adg-delegate 的三格（判据与 4c-1 一样）。
  # 它是**整套委派机制**的载体，症状最隐蔽：装漏了不报错，只是调度者开不了子代理。
  if (-not $delegateSkipped) {
    $delegateReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $delegateDepLine = @($delegateReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-delegate' }).Count -gt 0
    $delegateListedLine = @($delegateReread.dsh.profile.bundles) -contains 'adg-delegate'
    $delegatePkgName = ''
    if (Test-Path -LiteralPath $delegateInProfile) {
      $delegatePkgName = (Get-Content -LiteralPath $delegateInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($delegatePkgName -ne 'adg-delegate') { $delegateNeedInstall = $true }
    if ($delegateDepLine -and $delegateListedLine -and ($delegatePkgName -eq 'adg-delegate')) {
      $installNotes += "$name : adg-delegate 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($delegatePkgName -eq 'adg-delegate') {
      $installNotes += "$name : adg-delegate 包在位，但 manifest 缺一格（dependencies=$delegateDepLine / dsh.profile.bundles=$delegateListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-delegate **没装进 node_modules**（dependencies=$delegateDepLine / dsh.profile.bundles=$delegateListedLine）—— 调度者手上没有任何委派工具，整套 Adg PTC 模式退回单智能体"
    }
  }

  # 4c-6. adg-settings 插件（设置页框架）也装进这个 profile。
  # 与 4c / 4c-2 / 4c-4 同形（file: 依赖 + reconcile）。漏装的后果最轻 —— 只是设置里少一页
  # 「Adg 设置」：通知三项读不到设置文件就回落内置默认，委派、权限都不受影响。但仍要如实报告，
  # 因为少了它，那三项就没法在界面上改。
  if ($settingsSkipped) {
    $installNotes += "$name : adg-settings 未部署（$settingsNote）—— 设置里不会出现「Adg 设置」那一页"
  } else {
    $settingsInProfile = Join-Path $profileDir "node_modules\adg-settings\package.json"
    $settingsNeedInstall = -not (Test-Path -LiteralPath $settingsInProfile)
    if (-not $settingsNeedInstall) {
      $installNotes += "$name : adg-settings 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-settings 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$settingsDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $settingsLog = Join-Path $profileDir 'pnpm-adg-settings.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$settingsDest`" > `"$settingsLog`" 2>&1"
        $settingsExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $settingsInProfile) {
        Remove-Item -LiteralPath $settingsLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-settings（dsh plugin add exit $settingsExit）"
      } else {
        $installNotes += "$name : adg-settings 没装进 $profileDir（dsh plugin add exit $settingsExit）—— 关掉 dsh 后重跑本脚本（日志 $settingsLog）"
        if (Test-Path -LiteralPath $settingsLog) { Write-Host (Get-Content -LiteralPath $settingsLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-7. 读回来断言 adg-settings 的三格（判据与 4c-1 / 4c-3 / 4c-5 一样）。
  # 症状最轻（少一页设置、不报错），但"包在位而 manifest 缺一格"仍会让人以为装好了却在设置里找不到它。
  if (-not $settingsSkipped) {
    $settingsReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $settingsDepLine = @($settingsReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-settings' }).Count -gt 0
    $settingsListedLine = @($settingsReread.dsh.profile.bundles) -contains 'adg-settings'
    $settingsPkgName = ''
    if (Test-Path -LiteralPath $settingsInProfile) {
      $settingsPkgName = (Get-Content -LiteralPath $settingsInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($settingsPkgName -ne 'adg-settings') { $settingsNeedInstall = $true }
    if ($settingsDepLine -and $settingsListedLine -and ($settingsPkgName -eq 'adg-settings')) {
      $installNotes += "$name : adg-settings 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($settingsPkgName -eq 'adg-settings') {
      $installNotes += "$name : adg-settings 包在位，但 manifest 缺一格（dependencies=$settingsDepLine / dsh.profile.bundles=$settingsListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-settings **没装进 node_modules**（dependencies=$settingsDepLine / dsh.profile.bundles=$settingsListedLine）—— 设置里不会出现「Adg 设置」那一页"
    }
  }

  # 4c-8. adg-skill-inject 插件（双通道技能注入）也装进这个 profile。
  # 与 4c-6 同形（file: 依赖 + reconcile）。漏装的后果：白名单会话（调度者与子代理）的系统提示词里缺少技能注入段
  # （不报错、不崩 —— 静默退回"靠模型自觉 read"的旧状态），所以同样要如实报告。
  if ($injectSkipped) {
    $installNotes += "$name : adg-skill-inject 未部署（$injectNote）—— 白名单会话的系统提示词里不会有技能注入段"
  } else {
    $injectInProfile = Join-Path $profileDir "node_modules\adg-skill-inject\package.json"
    $injectNeedInstall = -not (Test-Path -LiteralPath $injectInProfile)
    if (-not $injectNeedInstall) {
      $installNotes += "$name : adg-skill-inject 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-skill-inject 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$injectDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $injectLog = Join-Path $profileDir 'pnpm-adg-skill-inject.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$injectDest`" > `"$injectLog`" 2>&1"
        $injectExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $injectInProfile) {
        Remove-Item -LiteralPath $injectLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-skill-inject（dsh plugin add exit $injectExit）"
      } else {
        $installNotes += "$name : adg-skill-inject 没装进 $profileDir（dsh plugin add exit $injectExit）—— 关掉 dsh 后重跑本脚本（日志 $injectLog）"
        if (Test-Path -LiteralPath $injectLog) { Write-Host (Get-Content -LiteralPath $injectLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-9. 读回来断言 adg-skill-inject 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 一样）。
  # 2026-10-22 补：这一段原来只把三个变量算完就结束，**没有** 承接的 if/else 报告块（其余
  # 4c-1/3/5/7/11/13 都有）—— 于是它从写下来那天起就是死代码，skill-inject 装歪了永远不出声。
  if (-not $injectSkipped) {
    $injectReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $injectDepLine = @($injectReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-skill-inject' }).Count -gt 0
    $injectListedLine = @($injectReread.dsh.profile.bundles) -contains 'adg-skill-inject'
    $injectPkgName = ''
    if (Test-Path -LiteralPath $injectInProfile) {
      $injectPkgName = (Get-Content -LiteralPath $injectInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($injectPkgName -ne 'adg-skill-inject') { $injectNeedInstall = $true }
    if ($injectDepLine -and $injectListedLine -and ($injectPkgName -eq 'adg-skill-inject')) {
      $installNotes += "$name : adg-skill-inject 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($injectPkgName -eq 'adg-skill-inject') {
      $installNotes += "$name : adg-skill-inject 包在位，但 manifest 缺一格（dependencies=$injectDepLine / dsh.profile.bundles=$injectListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-skill-inject **没装进 node_modules**（dependencies=$injectDepLine / dsh.profile.bundles=$injectListedLine）—— 白名单会话的系统提示词里不会有技能注入段"
    }
  }

  # 4c-10.（改任）adg-context-tools 已停用 —— 把装过它的 profile 从 dsh.profile.bundles 里摘掉。
  # 原来这一格是「装 adg-context-tools」（那段「派子代理要带上哪些工具名」的系统提示词说明）。
  # 那份责任现在归 `delegate`：派发时自动把上下文工具补进那次委派的工具集合（design.md 的 I19），
  # 所以这个插件连同它的提示词一起退场。
  # 摘掉即停用：dsh 的 profile-boot 按 dsh.profile.bundles 的顺序组装 patch 层，不在列表里的包不加载。
  # 磁盘上的东西一分不少：profile 的 node_modules 与 package.json 的 dependencies 各留一份（删包要走
  # pnpm；把 bundle 行加回去也还能恢复旧行为），用户根下 $DSH_HOME/plugins/adg-context-tools 的稳定副本
  # 也留着 —— 它已不在任何 bundles 里，不会被加载。本步写的 <profile>/package.json.bak-adg-bundle 是
  # **每次摘除时覆盖写**的整份拷贝（写于摘之前那一刻），不是"首装前的原始文件"。
  $staleCtxTools = 'adg-context-tools'
  $staleJson = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
  if (@($staleJson.dsh.profile.bundles) -contains $staleCtxTools) {
    Copy-Item -LiteralPath $manifest -Destination "$manifest.bak-adg-bundle" -Force
    $staleJson.dsh.profile.bundles = @(@($staleJson.dsh.profile.bundles) | Where-Object { $_ -ne $staleCtxTools })
    [System.IO.File]::WriteAllText($manifest, ($staleJson | ConvertTo-Json -Depth 10), $utf8NoBom)
    $installNotes += "$name : 已停用旧的 adg-context-tools（从 dsh.profile.bundles 摘掉；node_modules 里的残留不动，重启 dsh 后系统提示词里不再有那段说明）"
  }

  # 4c-11.（已退场）adg-context-tools 的三格断言 —— 该插件已删除，这一格没有断言可做。
  # 编号不重排（旧说明里的 4c-11 仍指这一格）：摘除结果在 4c-10 的迁移里报。

  # 4c-12. adg-tool-parallel 插件（并行执行提示）也装进这个 profile。
  # 与 4c-8 同形（file: 依赖 + reconcile）。漏装的后果：任何会话的系统提示词里
  # 没有「## 并行执行（一次输出里多做）」段（模型回到"不知道一次能发多个调用"的旧状态），
  # 不报错、不崩 —— 所以同样要如实报告。装了之后还要**重启 dsh**（插件在 agent/created 时才注册）。
  if ($parallelSkipped) {
    $installNotes += "$name : adg-tool-parallel 未部署（$parallelNote）—— 任何会话的系统提示词里都不会有那段并行指引"
  } else {
    $parallelInProfile = Join-Path $profileDir "node_modules\adg-tool-parallel\package.json"
    $parallelNeedInstall = -not (Test-Path -LiteralPath $parallelInProfile)
    if (-not $parallelNeedInstall) {
      $installNotes += "$name : adg-tool-parallel 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-tool-parallel 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$parallelDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6 / 4c-8：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $parallelLog = Join-Path $profileDir 'pnpm-adg-tool-parallel.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$parallelDest`" > `"$parallelLog`" 2>&1"
        $parallelExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $parallelInProfile) {
        Remove-Item -LiteralPath $parallelLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-tool-parallel（dsh plugin add exit $parallelExit）"
      } else {
        $installNotes += "$name : adg-tool-parallel 没装进 $profileDir（dsh plugin add exit $parallelExit）—— 关掉 dsh 后重跑本脚本（日志 $parallelLog）"
        if (Test-Path -LiteralPath $parallelLog) { Write-Host (Get-Content -LiteralPath $parallelLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-13. 读回来断言 adg-tool-parallel 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 一样）。
  if (-not $parallelSkipped) {
    $parallelReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $parallelDepLine = @($parallelReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-tool-parallel' }).Count -gt 0
    $parallelListedLine = @($parallelReread.dsh.profile.bundles) -contains 'adg-tool-parallel'
    $parallelPkgName = ''
    if (Test-Path -LiteralPath $parallelInProfile) {
      $parallelPkgName = (Get-Content -LiteralPath $parallelInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($parallelPkgName -ne 'adg-tool-parallel') { $parallelNeedInstall = $true }
    if ($parallelDepLine -and $parallelListedLine -and ($parallelPkgName -eq 'adg-tool-parallel')) {
      $installNotes += "$name : adg-tool-parallel 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($parallelPkgName -eq 'adg-tool-parallel') {
      $installNotes += "$name : adg-tool-parallel 包在位，但 manifest 缺一格（dependencies=$parallelDepLine / dsh.profile.bundles=$parallelListedLine）—— 手工补上再重启"
    } else {
      # 2026-10-22 补：原来只有上面两支，包**根本没进 node_modules** 时两支都不进 —— 整段安静跳过。
      # 那次 adg-tool-parallel 缺失就是这样被藏住的：4c-12 打了一行「未找到 dsh 命令，跳过」，
      # 这里本该补一刀却什么都没说，于是"脚本跑完了"和"插件装好了"看起来是同一件事。
      $installNotes += "$name : adg-tool-parallel **没装进 node_modules**（dependencies=$parallelDepLine / dsh.profile.bundles=$parallelListedLine）—— 并行执行 section 不生效"
    }
  }

  # 4c-14. adg-turn-bookmarks 插件（轮次书签）也装进这个 profile。
  # 与 4c-8 / 4c-12 同形（file: 依赖 + reconcile）。漏装的后果：每轮末尾没有星标、
  # 右侧目录栏不会被染色，不报错 —— 所以同样要如实报告。装了之后还要**重启 dsh**（客户端半边随 web 包加载）。
  if ($tbSkipped) {
    $installNotes += "$name : adg-turn-bookmarks 未部署（$tbNote）—— 每轮末尾不会有星标、目录栏不会染色"
  } else {
    $tbInProfile = Join-Path $profileDir "node_modules\adg-turn-bookmarks\package.json"
    $tbNeedInstall = -not (Test-Path -LiteralPath $tbInProfile)
    if (-not $tbNeedInstall) {
      $installNotes += "$name : adg-turn-bookmarks 已经在 node_modules 里（副本缺文件会在本脚本尾部依据稳定副本自动补齐）"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-turn-bookmarks 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$tbDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6 / 4c-8 / 4c-12：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $tbLog = Join-Path $profileDir 'pnpm-adg-turn-bookmarks.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$tbDest`" > `"$tbLog`" 2>&1"
        $tbExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $tbInProfile) {
        Remove-Item -LiteralPath $tbLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-turn-bookmarks（dsh plugin add exit $tbExit）"
      } else {
        $installNotes += "$name : adg-turn-bookmarks 没装进 $profileDir（dsh plugin add exit $tbExit）—— 关掉 dsh 后重跑本脚本（日志 $tbLog）"
        if (Test-Path -LiteralPath $tbLog) { Write-Host (Get-Content -LiteralPath $tbLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-15. 读回来断言 adg-turn-bookmarks 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 一样）。
  if (-not $tbSkipped) {
    $tbReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $tbDepLine = @($tbReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-turn-bookmarks' }).Count -gt 0
    $tbListedLine = @($tbReread.dsh.profile.bundles) -contains 'adg-turn-bookmarks'
    $tbPkgName = ''
    if (Test-Path -LiteralPath $tbInProfile) {
      $tbPkgName = (Get-Content -LiteralPath $tbInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($tbPkgName -ne 'adg-turn-bookmarks') { $tbNeedInstall = $true }
    if ($tbDepLine -and $tbListedLine -and ($tbPkgName -eq 'adg-turn-bookmarks')) {
      $installNotes += "$name : adg-turn-bookmarks 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($tbPkgName -eq 'adg-turn-bookmarks') {
      $installNotes += "$name : adg-turn-bookmarks 包在位，但 manifest 缺一格（dependencies=$tbDepLine / dsh.profile.bundles=$tbListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-turn-bookmarks **没装进 node_modules**（dependencies=$tbDepLine / dsh.profile.bundles=$tbListedLine）—— 星标与目录栏染色都不生效"
    }
  }

  # 4c-16. adg-harness-identity 插件（去除系统提示词固定段）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 同形（file: 依赖 + reconcile）。漏装的后果：开头那行、checkout 段、
  # Web GUI 段这三段平台默认文本仍会出现在系统提示词里（退回平台默认），不报错 ——
  # 所以同样要如实报告。装了之后还要**重启 dsh**（插件在 agent/created 时才注册）。
  if ($harnessSkipped) {
    $installNotes += "$name : adg-harness-identity 未部署（$harnessNote）—— 系统提示词里那三段平台默认文本仍在（开头行 / checkout 段 / Web GUI 段）"
  } else {
    $harnessInProfile = Join-Path $profileDir "node_modules\adg-harness-identity\package.json"
    $harnessNeedInstall = -not (Test-Path -LiteralPath $harnessInProfile)
    if (-not $harnessNeedInstall) {
      $installNotes += "$name : adg-harness-identity 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-harness-identity 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$harnessDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6 / 4c-8 / 4c-12 / 4c-14：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $harnessLog = Join-Path $profileDir 'pnpm-adg-harness-identity.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$harnessDest`" > `"$harnessLog`" 2>&1"
        $harnessExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $harnessInProfile) {
        Remove-Item -LiteralPath $harnessLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-harness-identity（dsh plugin add exit $harnessExit）"
      } else {
        $installNotes += "$name : adg-harness-identity 没装进 $profileDir（dsh plugin add exit $harnessExit）—— 关掉 dsh 后重跑本脚本（日志 $harnessLog）"
        if (Test-Path -LiteralPath $harnessLog) { Write-Host (Get-Content -LiteralPath $harnessLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-17. 读回来断言 adg-harness-identity 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 / 4c-15 一样）。
  if (-not $harnessSkipped) {
    $harnessReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $harnessDepLine = @($harnessReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-harness-identity' }).Count -gt 0
    $harnessListedLine = @($harnessReread.dsh.profile.bundles) -contains 'adg-harness-identity'
    $harnessPkgName = ''
    if (Test-Path -LiteralPath $harnessInProfile) {
      $harnessPkgName = (Get-Content -LiteralPath $harnessInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($harnessPkgName -ne 'adg-harness-identity') { $harnessNeedInstall = $true }
    if ($harnessDepLine -and $harnessListedLine -and ($harnessPkgName -eq 'adg-harness-identity')) {
      $installNotes += "$name : adg-harness-identity 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($harnessPkgName -eq 'adg-harness-identity') {
      $installNotes += "$name : adg-harness-identity 包在位，但 manifest 缺一格（dependencies=$harnessDepLine / dsh.profile.bundles=$harnessListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-harness-identity **没装进 node_modules**（dependencies=$harnessDepLine / dsh.profile.bundles=$harnessListedLine）—— 系统提示词里那三段平台默认文本不会被去掉"
    }
  }

  # 4c-18. adg-sandbox-notice 插件（去除 run_code 沙箱提示噪声）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 / 4c-16 同形（file: 依赖 + reconcile）。漏装的后果：run_code 结果末尾
  # 仍有那句 'File sandbox enforcement is partial on this host.'（退回平台默认），不报错 ——
  # 所以同样要如实报告。装了之后还要**重启 dsh**（插件在 tools/post-execute 时才起作用）。
  if ($sandboxSkipped) {
    $installNotes += "$name : adg-sandbox-notice 未部署（$sandboxNote）—— run_code 结果末尾仍会有那句沙箱噪声"
  } else {
    $sandboxInProfile = Join-Path $profileDir "node_modules\adg-sandbox-notice\package.json"
    $sandboxNeedInstall = -not (Test-Path -LiteralPath $sandboxInProfile)
    if (-not $sandboxNeedInstall) {
      $installNotes += "$name : adg-sandbox-notice 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-sandbox-notice 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$sandboxDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6 / 4c-8 / 4c-12 / 4c-14 / 4c-16：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $sandboxLog = Join-Path $profileDir 'pnpm-adg-sandbox-notice.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$sandboxDest`" > `"$sandboxLog`" 2>&1"
        $sandboxExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $sandboxInProfile) {
        Remove-Item -LiteralPath $sandboxLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-sandbox-notice（dsh plugin add exit $sandboxExit）"
      } else {
        $installNotes += "$name : adg-sandbox-notice 没装进 $profileDir（dsh plugin add exit $sandboxExit）—— 关掉 dsh 后重跑本脚本（日志 $sandboxLog）"
        if (Test-Path -LiteralPath $sandboxLog) { Write-Host (Get-Content -LiteralPath $sandboxLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-19. 读回来断言 adg-sandbox-notice 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 / 4c-15 / 4c-17 一样）。
  if (-not $sandboxSkipped) {
    $sandboxReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $sandboxDepLine = @($sandboxReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-sandbox-notice' }).Count -gt 0
    $sandboxListedLine = @($sandboxReread.dsh.profile.bundles) -contains 'adg-sandbox-notice'
    $sandboxPkgName = ''
    if (Test-Path -LiteralPath $sandboxInProfile) {
      $sandboxPkgName = (Get-Content -LiteralPath $sandboxInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($sandboxPkgName -ne 'adg-sandbox-notice') { $sandboxNeedInstall = $true }
    if ($sandboxDepLine -and $sandboxListedLine -and ($sandboxPkgName -eq 'adg-sandbox-notice')) {
      $installNotes += "$name : adg-sandbox-notice 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($sandboxPkgName -eq 'adg-sandbox-notice') {
      $installNotes += "$name : adg-sandbox-notice 包在位，但 manifest 缺一格（dependencies=$sandboxDepLine / dsh.profile.bundles=$sandboxListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-sandbox-notice **没装进 node_modules**（dependencies=$sandboxDepLine / dsh.profile.bundles=$sandboxListedLine）—— run_code 结果末尾那句不会被剥掉"
    }
  }

  # 4c-20. adg-tool-timeout-mgm 插件（调节 run_code 默认超时）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 / 4c-16 / 4c-18 同形（file: 依赖 + reconcile）。漏装的后果：run_code
  # 仍按运行时默认预算执行（省略 timeoutMs 时），不报错 —— 所以同样要如实报告。装了之后还要
  # **重启 dsh**（插件在 tools/execute 时才起作用）。
  if ($ttmSkipped) {
    $installNotes += "$name : adg-tool-timeout-mgm 未部署（$ttmNote）—— run_code 超时仍用运行时默认"
  } else {
    $ttmInProfile = Join-Path $profileDir "node_modules\adg-tool-timeout-mgm\package.json"
    $ttmNeedInstall = -not (Test-Path -LiteralPath $ttmInProfile)
    if (-not $ttmNeedInstall) {
      $installNotes += "$name : adg-tool-timeout-mgm 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-tool-timeout-mgm 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$ttmDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4c-18：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $ttmLog = Join-Path $profileDir 'pnpm-adg-tool-timeout-mgm.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$ttmDest`" > `"$ttmLog`" 2>&1"
        $ttmExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $ttmInProfile) {
        Remove-Item -LiteralPath $ttmLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-tool-timeout-mgm（dsh plugin add exit $ttmExit）"
      } else {
        $installNotes += "$name : adg-tool-timeout-mgm 没装进 $profileDir（dsh plugin add exit $ttmExit）—— 关掉 dsh 后重跑本脚本（日志 $ttmLog）"
        if (Test-Path -LiteralPath $ttmLog) { Write-Host (Get-Content -LiteralPath $ttmLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-21. 读回来断言 adg-tool-timeout-mgm 的三格（判据与 4c-19 一样）。
  if (-not $ttmSkipped) {
    $ttmReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $ttmDepLine = @($ttmReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-tool-timeout-mgm' }).Count -gt 0
    $ttmListedLine = @($ttmReread.dsh.profile.bundles) -contains 'adg-tool-timeout-mgm'
    $ttmPkgName = ''
    if (Test-Path -LiteralPath $ttmInProfile) {
      $ttmPkgName = (Get-Content -LiteralPath $ttmInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($ttmPkgName -ne 'adg-tool-timeout-mgm') { $ttmNeedInstall = $true }
    if ($ttmDepLine -and $ttmListedLine -and ($ttmPkgName -eq 'adg-tool-timeout-mgm')) {
      $installNotes += "$name : adg-tool-timeout-mgm 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($ttmPkgName -eq 'adg-tool-timeout-mgm') {
      $installNotes += "$name : adg-tool-timeout-mgm 包在位，但 manifest 缺一格（dependencies=$ttmDepLine / dsh.profile.bundles=$ttmListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-tool-timeout-mgm **没装进 node_modules**（dependencies=$ttmDepLine / dsh.profile.bundles=$ttmListedLine）—— run_code 超时调节不生效"
    }
  }

  # 4c-22. adg-pinned-sessions 插件（侧边栏「关注」目录）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 同形（file: 依赖 + reconcile）。漏装的后果：侧边栏最上方不会
  # 出现那个「关注」目录（退回旧样子），不报错 —— 所以同样要如实报告。装了之后还要
  # **重启 dsh**（客户端半边随 web 包加载）。
  if ($pinSkipped) {
    $installNotes += "$name : adg-pinned-sessions 未部署（$pinNote）—— 侧边栏最上方不会有「关注」目录"
  } else {
    $pinInProfile = Join-Path $profileDir "node_modules\adg-pinned-sessions\package.json"
    $pinNeedInstall = -not (Test-Path -LiteralPath $pinInProfile)
    if (-not $pinNeedInstall) {
      $installNotes += "$name : adg-pinned-sessions 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-pinned-sessions 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$pinDest`""
    } else {
      Push-Location $profileDir
      try {
        # 同 4a / 4c / 4c-2 / 4c-4 / 4c-6 / 4c-8 / 4c-12：走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $pinLog = Join-Path $profileDir 'pnpm-adg-pinned-sessions.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$pinDest`" > `"$pinLog`" 2>&1"
        $pinExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $pinInProfile) {
        Remove-Item -LiteralPath $pinLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-pinned-sessions（dsh plugin add exit $pinExit）"
      } else {
        $installNotes += "$name : adg-pinned-sessions 没装进 $profileDir（dsh plugin add exit $pinExit）—— 关掉 dsh 后重跑本脚本（日志 $pinLog）"
        if (Test-Path -LiteralPath $pinLog) { Write-Host (Get-Content -LiteralPath $pinLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-23. 读回来断言 adg-pinned-sessions 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 一样）。
  if (-not $pinSkipped) {
    $pinReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $pinDepLine = @($pinReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-pinned-sessions' }).Count -gt 0
    $pinListedLine = @($pinReread.dsh.profile.bundles) -contains 'adg-pinned-sessions'
    $pinPkgName = ''
    if (Test-Path -LiteralPath $pinInProfile) {
      $pinPkgName = (Get-Content -LiteralPath $pinInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($pinPkgName -ne 'adg-pinned-sessions') { $pinNeedInstall = $true }
    if ($pinDepLine -and $pinListedLine -and ($pinPkgName -eq 'adg-pinned-sessions')) {
      $installNotes += "$name : adg-pinned-sessions 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($pinPkgName -eq 'adg-pinned-sessions') {
      $installNotes += "$name : adg-pinned-sessions 包在位，但 manifest 缺一格（dependencies=$pinDepLine / dsh.profile.bundles=$pinListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-pinned-sessions **没装进 node_modules**（dependencies=$pinDepLine / dsh.profile.bundles=$pinListedLine）—— 「关注」目录不出现"
    }
  }
  # 4c-24. adg-scroll-memory 插件（会话阅读位置记忆）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 / 4c-22 同形（file: 依赖 + reconcile）。漏装的后果：每个会话重开
  # 都从底部开始（退回 dsh 默认行为），不报错 —— 所以同样要如实报告。装了之后还要
  # **重启 dsh**（客户端半边随 web 包加载）。
  if ($scrSkipped) {
    $installNotes += "$name : adg-scroll-memory 未部署（$scrNote）—— 会话重开不会回到上次阅读位置"
  } else {
    $scrInProfile = Join-Path $profileDir "node_modules\adg-scroll-memory\package.json"
    $scrNeedInstall = -not (Test-Path -LiteralPath $scrInProfile)
    if (-not $scrNeedInstall) {
      $installNotes += "$name : adg-scroll-memory 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-scroll-memory 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$scrDest`""
    } else {
      Push-Location $profileDir
      try {
        $scrLog = Join-Path $profileDir 'pnpm-adg-scroll-memory.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$scrDest`" > `"$scrLog`" 2>&1"
        $scrExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $scrInProfile) {
        Remove-Item -LiteralPath $scrLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-scroll-memory（dsh plugin add exit $scrExit）"
      } else {
        $installNotes += "$name : adg-scroll-memory 没装进 $profileDir（dsh plugin add exit $scrExit）—— 关掉 dsh 后重跑本脚本（日志 $scrLog）"
        if (Test-Path -LiteralPath $scrLog) { Write-Host (Get-Content -LiteralPath $scrLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-25. 读回来断言 adg-scroll-memory 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 / 4c-23 一样）。
  if (-not $scrSkipped) {
    $scrReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $scrDepLine = @($scrReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-scroll-memory' }).Count -gt 0
    $scrListedLine = @($scrReread.dsh.profile.bundles) -contains 'adg-scroll-memory'
    $scrPkgName = ''
    if (Test-Path -LiteralPath $scrInProfile) {
      $scrPkgName = (Get-Content -LiteralPath $scrInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($scrPkgName -ne 'adg-scroll-memory') { $scrNeedInstall = $true }
    if ($scrDepLine -and $scrListedLine -and ($scrPkgName -eq 'adg-scroll-memory')) {
      $installNotes += "$name : adg-scroll-memory 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($scrPkgName -eq 'adg-scroll-memory') {
      $installNotes += "$name : adg-scroll-memory 包在位，但 manifest 缺一格（dependencies=$scrDepLine / dsh.profile.bundles=$scrListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-scroll-memory **没装进 node_modules**（dependencies=$scrDepLine / dsh.profile.bundles=$scrListedLine）—— 会话重开不会回到上次阅读位置"
    }
  }

  # 4c-26. adg-super-power 插件（「超能」开关）也装进这个 profile。
  # 与 4c-8 / 4c-12 / 4c-14 / 4c-22 / 4c-24 同形（file: 依赖 + reconcile）。漏装的后果：两段
  # 提示词都不出现、也没有那圈光晕（退回 dsh 默认行为），不报错 —— 所以同样要如实报告。
  # 装了之后还要 **重启 dsh**（客户端半边随 web 包加载）。
  if ($supSkipped) {
    $installNotes += "$name : adg-super-power 未部署（$supNote）—— 没有超能提示词、也没有光晕"
  } else {
    $supInProfile = Join-Path $profileDir "node_modules\adg-super-power\package.json"
    $supNeedInstall = -not (Test-Path -LiteralPath $supInProfile)
    if (-not $supNeedInstall) {
      $installNotes += "$name : adg-super-power 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-super-power 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$supDest`""
    } else {
      Push-Location $profileDir
      try {
        $supLog = Join-Path $profileDir 'pnpm-adg-super-power.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$supDest`" > `"$supLog`" 2>&1"
        $supExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $supInProfile) {
        Remove-Item -LiteralPath $supLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-super-power（dsh plugin add exit $supExit）"
      } else {
        $installNotes += "$name : adg-super-power 没装进 $profileDir（dsh plugin add exit $supExit）—— 关掉 dsh 后重跑本脚本（日志 $supLog）"
        if (Test-Path -LiteralPath $supLog) { Write-Host (Get-Content -LiteralPath $supLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-27. 读回来断言 adg-super-power 的三格（判据与 4c-1 / 4c-3 / 4c-5 / 4c-7 / 4c-9 / 4c-13 / 4c-23 / 4c-25 一样）。
  if (-not $supSkipped) {
    $supReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $supDepLine = @($supReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-super-power' }).Count -gt 0
    $supListedLine = @($supReread.dsh.profile.bundles) -contains 'adg-super-power'
    $supPkgName = ''
    if (Test-Path -LiteralPath $supInProfile) {
      $supPkgName = (Get-Content -LiteralPath $supInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($supPkgName -ne 'adg-super-power') { $supNeedInstall = $true }
    if ($supDepLine -and $supListedLine -and ($supPkgName -eq 'adg-super-power')) {
      $installNotes += "$name : adg-super-power 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($supPkgName -eq 'adg-super-power') {
      $installNotes += "$name : adg-super-power 包在位，但 manifest 缺一格（dependencies=$supDepLine / dsh.profile.bundles=$supListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-super-power **没装进 node_modules**（dependencies=$supDepLine / dsh.profile.bundles=$supListedLine）—— 没有超能提示词、也没有光晕"
    }
  }
  # 4c-28. adg-effort-scrub 插件（模型位拖动改推理等级）也装进这个 profile。
  # 与 4c-26 同形（file: 依赖 + reconcile）。漏装的后果：模型位上没有拖动手势（点开菜单照旧），
  # 不报错 —— 所以同样要如实报告。装完重启一次 dsh（让服务端加载这个包、挂上客户端半边）；
  # 此后只改 client.js 就**不用重启、也不用刷新页面** —— 模型位上直接就是新行为（2026-12-14 真机验收）。
  if ($esSkipped) {
    $installNotes += "$name : adg-effort-scrub 未部署（$esNote）—— 模型位上没有拖动手势，其余行为照旧"
  } else {
    $esInProfile = Join-Path $profileDir "node_modules\adg-effort-scrub\package.json"
    $esNeedInstall = -not (Test-Path -LiteralPath $esInProfile)
    if (-not $esNeedInstall) {
      $installNotes += "$name : adg-effort-scrub 已经在 node_modules 里"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 adg-effort-scrub 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$esDest`""
    } else {
      Push-Location $profileDir
      try {
        $esLog = Join-Path $profileDir 'pnpm-adg-effort-scrub.log'
        cmd /c "$dshInvoke plugin --profile $name add `"file:$esDest`" > `"$esLog`" 2>&1"
        $esExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $esInProfile) {
        Remove-Item -LiteralPath $esLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 adg-effort-scrub（dsh plugin add exit $esExit）"
      } else {
        $installNotes += "$name : adg-effort-scrub 没装进 $profileDir（dsh plugin add exit $esExit）—— 关掉 dsh 后重跑本脚本（日志 $esLog）"
        if (Test-Path -LiteralPath $esLog) { Write-Host (Get-Content -LiteralPath $esLog -Raw -Encoding UTF8) }
      }
    }
  }

  # 4c-29. 读回来断言 adg-effort-scrub 的三格（判据同 4c-25 / 4c-27）。
  if (-not $esSkipped) {
    $esReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $esDepLine = @($esReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq 'adg-effort-scrub' }).Count -gt 0
    $esListedLine = @($esReread.dsh.profile.bundles) -contains 'adg-effort-scrub'
    $esPkgName = ''
    if (Test-Path -LiteralPath $esInProfile) {
      $esPkgName = (Get-Content -LiteralPath $esInProfile -Raw -Encoding UTF8 | ConvertFrom-Json).name
    }
    if ($esPkgName -ne 'adg-effort-scrub') { $esNeedInstall = $true }
    if ($esDepLine -and $esListedLine -and ($esPkgName -eq 'adg-effort-scrub')) {
      $installNotes += "$name : adg-effort-scrub 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
    } elseif ($esPkgName -eq 'adg-effort-scrub') {
      $installNotes += "$name : adg-effort-scrub 包在位，但 manifest 缺一格（dependencies=$esDepLine / dsh.profile.bundles=$esListedLine）—— 手工补上再重启"
    } else {
      $installNotes += "$name : adg-effort-scrub **没装进 node_modules**（dependencies=$esDepLine / dsh.profile.bundles=$esListedLine）—— 模型位上没有拖动手势"
    }
  }

  # 4c-30. adg-health 已退场 —— 把装过它的 profile 从 dsh.profile.bundles 里摘掉（同 4c-10 的迁移口径）。
  # 这个插件（DSH 升级后的子插件体检）已从本仓库删除；装过它的 profile 仍会留一份旧副本，需从 bundles 摘掉才不再加载。
  # 磁盘上的东西一分不少：node_modules 与 dependencies 各留一份，$DSH_HOME/plugins/adg-health 的稳定副本也留着 —— 不在 bundles 里就不加载。
  $staleHealth = 'adg-health'
  $staleJson = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
  if (@($staleJson.dsh.profile.bundles) -contains $staleHealth) {
    Copy-Item -LiteralPath $manifest -Destination "$manifest.bak-adg-bundle" -Force
    $staleJson.dsh.profile.bundles = @(@($staleJson.dsh.profile.bundles) | Where-Object { $_ -ne $staleHealth })
    [System.IO.File]::WriteAllText($manifest, ($staleJson | ConvertTo-Json -Depth 10), $utf8NoBom)
    $installNotes += "$name : 已停用旧的 adg-health（从 dsh.profile.bundles 摘掉；node_modules 里的残留不动，重启 dsh 后不再加载该插件）"
  }

  # 4c-31. 并入的 5 枚上游插件：逐个 `dsh plugin add file:<稳定副本>` 并读回三格（判据同 4c-1 / 4c-3）。
  # 它们原先装在各自的原始仓库路径上；这里把依赖指到本仓库的稳定副本 —— 只有当依赖已指向稳定副本时才跳过，
  # 否则重跑一次 add 换指（装好后再跑就是空操作）。dsh 在跑时 pnpm 可能 os error 32，按既有口径如实报告、继续。
  foreach ($ep in $extraPlugins) {
    if ($ep.Skipped) { $installNotes += "$name : $($ep.Pkg) 未部署（$($ep.Note)）"; continue }
    $epInProfile = Join-Path $profileDir ("node_modules\" + $ep.Pkg + "\package.json")
    $epManifest = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $epHavePkg = Test-Path -LiteralPath $epInProfile
    $epSpec = ''
    if ($epManifest.dependencies -and $epManifest.dependencies.PSObject.Properties[$ep.Pkg]) { $epSpec = [string]$epManifest.dependencies.($ep.Pkg) }
    $epWant = "file:$($ep.Dest)"
    # 依赖串里 dsh/pnpm 写成正斜杠形式（file:C:/Users/...），而 $ep.Dest 来自 Join-Path 是反斜杠 —— 归一后再比，
    # 免得每次重跑都把"已指向稳定副本"误判成没指向、反复 add（dsh 在跑时就会反复报 os error 32）。
    $epSpecN = ($epSpec -replace '\\', '/').ToLower()
    $epWantN = ($epWant -replace '\\', '/').ToLower()
    $epLinkN = (('link:' + $ep.Dest) -replace '\\', '/').ToLower()
    $epPointsHere = ($epSpecN -eq $epWantN) -or ($epSpecN -eq $epLinkN)
    if ($epHavePkg -and $epPointsHere) {
      $installNotes += "$name : $($ep.Pkg) 已经在 node_modules 里（依赖已指向稳定副本）"
    } elseif (-not $dshInvoke) {
      $installNotes += "$name : 未找到 dsh 命令，跳过 $($ep.Pkg) 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$($ep.Dest)`""
    } else {
      Push-Location $profileDir
      try {
        $epLog = Join-Path $profileDir ("pnpm-" + $ep.Pkg + ".log")
        cmd /c "$dshInvoke plugin --profile $name add `"file:$($ep.Dest)`" > `"$epLog`" 2>&1"
        $epExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $epInProfile) {
        Remove-Item -LiteralPath $epLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 $($ep.Pkg)（dsh plugin add exit $epExit）"
      } else {
        $installNotes += "$name : $($ep.Pkg) 没装进 $profileDir（dsh plugin add exit $epExit）—— 关掉 dsh 后重跑本脚本（日志 $epLog）"
        if (Test-Path -LiteralPath $epLog) { Write-Host (Get-Content -LiteralPath $epLog -Raw -Encoding UTF8) }
      }
    }
    # 读回三格：node_modules 真目录 + dependencies + dsh.profile.bundles，缺一格就手工补上再重启。
    $epReread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    $epDep = @($epReread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq $ep.Pkg }).Count -gt 0
    $epListed = @($epReread.dsh.profile.bundles) -contains $ep.Pkg
    if (-not ($epDep -and $epListed)) {
      $installNotes += "$name : $($ep.Pkg) 三格不全（dependencies=$epDep / dsh.profile.bundles=$epListed）—— 手工补上再重启"
    }
  }

}

# 第 6 步：把脚本拷到用户根下的稳定副本。
$installSrc = Join-Path $here 'install.ps1'
$installDest = Join-Path $root 'install.ps1'
$installNote = ''
if (Test-Path -LiteralPath $installSrc) {
  $same = (Test-Path -LiteralPath $installDest) -and ((Get-FileHash -LiteralPath $installSrc -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $installDest -Algorithm SHA256).Hash)
  if ($same) {
    $installNote = "install.ps1 -> $installDest（已是最新，无需拷贝）"
  } else {
    Copy-Item -Force -LiteralPath $installSrc -Destination $installDest
    $installNote = "install.ps1 -> $installDest（本次更新）"
  }
}

# ── 稳定副本 ↔ profile 副本：逐文件核一遍，别让"新加的文件没传播"静默发生 ─────────────
# 两个副本是**逐文件**硬链接，pnpm 只在 `dsh plugin add` 时拷文件 ⇒ 往某个包里加一个新文件后，
# 重跑本脚本只更新稳定副本，已经装好的 profile 副本仍然缺那个文件 —— 表现是装载时 import 找不到
# 模块（工具整条消失 / 设置页不出现），而且没有任何提示（2026-10-08 真发生过一次：
# lib\user-settings.mjs 漏进了 notify 的拷贝清单）。这里统一**补齐并报出来**：直接从稳定副本逐文件复制到
# 该 profile 副本，不走 dsh / pnpm（dsh plugin add 对 manifest 里已有的依赖是空操作，补不了缺文件）；dsh 在跑时改动要重启后才被加载。
$stableSpecs = @(
    @{ Pkg = 'adg-notify'; Dest = $notifyDest; Files = $notifyFiles },
    @{ Pkg = 'adg-delegate'; Dest = $delegateDest; Files = $delegateFiles },
    @{ Pkg = 'adg-settings'; Dest = $settingsDest; Files = $settingsFiles },
    @{ Pkg = 'adg-skill-inject'; Dest = $injectDest; Files = $injectFiles },
    @{ Pkg = 'adg-tool-parallel'; Dest = $parallelDest; Files = $parallelFiles },
    @{ Pkg = 'adg-turn-bookmarks'; Dest = $tbDest; Files = $tbFiles },
    @{ Pkg = 'adg-harness-identity'; Dest = $harnessDest; Files = $harnessFiles },
    @{ Pkg = 'adg-sandbox-notice'; Dest = $sandboxDest; Files = $sandboxFiles },
    @{ Pkg = 'adg-tool-timeout-mgm'; Dest = $ttmDest; Files = $ttmFiles },
    @{ Pkg = 'adg-pinned-sessions'; Dest = $pinDest; Files = $pinFiles },
    @{ Pkg = 'adg-scroll-memory'; Dest = $scrDest; Files = $scrFiles },
    @{ Pkg = 'adg-effort-scrub'; Dest = $esDest; Files = $esFiles })
# 并入的 5 枚上游插件也纳进同一张自检表（稳定副本 ↔ profile 副本逐文件对齐）。
foreach ($ep in $extraPlugins) { $stableSpecs += @{ Pkg = $ep.Pkg; Dest = $ep.Dest; Files = $ep.Files } }
foreach ($spec in $stableSpecs) {
  if ($SkipPackages) { break }
  if (-not (Test-Path -LiteralPath $spec.Dest)) { continue }
  # 稳定副本自检：清单里每个文件都必须真的拷进来了（Copy-Item 不建中间目录，多层路径会静默失败），
  # 清单外的文件必须报出来（它们会被当成 expected 复制进各 profile —— 2026-12 已发现 test/ 与 client.js 两类残留）。
  $destMissing = @($spec.Files | Where-Object { -not (Test-Path -LiteralPath (Join-Path $spec.Dest $_)) })
  if ($destMissing.Count -gt 0) {
    $installNotes += "稳定副本 $($spec.Pkg) 缺 $($destMissing.Count) 个清单内文件（$($destMissing[0])…）—— 拷贝没落地（目录建不出来？），该插件会装不完整"
  }
  if ($spec.Files) {
    $destExtra = @(Get-ChildItem -LiteralPath $spec.Dest -Recurse -File | ForEach-Object { $_.FullName.Substring($spec.Dest.Length + 1) } | Where-Object { $_ -notmatch '\\node_modules\\' -and ($spec.Files -notcontains $_) })
    if ($destExtra.Count -gt 0) {
      $installNotes += "稳定副本 $($spec.Pkg) 有 $($destExtra.Count) 个清单外文件（$($destExtra[0])…）—— 不是本脚本装的，建议删掉（免得误导排查）"
    }
  }
  # 只按清单补（不按目录树）—— 清单外的历史残留不该被复制进任何 profile；源里没有的项已在 $destMissing 报过
  $expected = @($spec.Files | Where-Object { $_ -ne 'cli.mjs' -and (Test-Path -LiteralPath (Join-Path $spec.Dest $_)) })
  foreach ($copyDir in (Get-ChildItem -Path (Join-Path $root "profiles\*\node_modules\$($spec.Pkg)") -Directory -ErrorAction SilentlyContinue)) {
    # 缺文件 / 不是硬链接 / 与稳定副本内容不同，都算要对齐（否则稳定副本改了这个 profile 会静默跑旧副本）
    $stale = @($expected | Where-Object {
      $to = Join-Path $copyDir.FullName $_
      if (-not (Test-Path -LiteralPath $to)) { $true }
      elseif ((Get-Item -LiteralPath $to).LinkType -ne 'HardLink') { $true }
      else { try { (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath (Join-Path $spec.Dest $_) -Algorithm SHA256).Hash } catch { $false } }
    })
    if ($stale.Count -gt 0) {
      foreach ($m in $stale) {
        $to = Join-Path $copyDir.FullName $m
        $toDir = Split-Path -Parent $to
        if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Force -Path $toDir | Out-Null }
        if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Force }
        try { New-Item -ItemType HardLink -Path $to -Target (Join-Path $spec.Dest $m) -Force | Out-Null }
        catch { Copy-Item -Force -LiteralPath (Join-Path $spec.Dest $m) -Destination $to }
      }
      $installNotes += "$($copyDir.Parent.Parent.Name) : $($spec.Pkg) 的 profile 副本 $($stale.Count) 个文件缺失或未与稳定副本同步 —— 已重建硬链接，重启 dsh 后生效"
    }
  }
}

Write-Host "已安装到 dsh 用户根：$root"
Write-Host "  skill   -> $skillNote"
foreach ($gen in $genFlavors) {
  Write-Host "  bundle  -> $($gen.dest)（$($gen.flavor) 味道：$($gen.note)；生成物来自 preset\preset.yml + preset\agent.cordis.yml）"
}
Write-Host "  browser -> $browserNote"
Write-Host "  desktop -> $desktopNote"
Write-Host "  install -> $installNote（安装脚本自己的稳定副本；repo 里改完 install.ps1 记得一起带过去）"
Write-Host "  notify  -> $notifyNote（notify_user 工具；每个 profile 的安装结果见下面 profile 行）"
Write-Host "  delegate -> $delegateNote（delegate 工具 —— 现有的**唯一委派入口**；只有调度智能体拿得到，子代理的永禁名单里有 delegate / ask_user_question / agent。同一枚插件还提供 ask_user —— 子代理的提问通道，可给子代理）"
Write-Host "  settings -> $settingsNote（设置页「Adg 设置」；通知三项——默认标题 / 响提示音 / 通知常驻——在这里改，改完立即生效）"
Write-Host "  skill-inject -> $injectNote（双通道技能注入：统一组出厂为空，仅调度者组出厂依次为 agsi-elegance、agent-sediment，所以出厂调度者依次收这两项、子代理不收技能；两组有序清单由设置页 skillInjectSkillsShared / skillInjectSkillsMainOnly 配置，跨组同名统一组优先只收一次；非空自定义正文永远排在所有技能之后，子代理是否也收自定义正文由 skillInjectTextSubagent 决定，默认关；总开关默认开，旧 skillInjectSkills / skillInjectSkillsSubagent 已退役）"
Write-Host "  turn-bookmarks -> $tbNote（轮次书签：每轮末尾一颗星标，收藏的轮次在右侧目录栏轨道条上染成粉色、正文提问行左侧加粉线；跳转仍走 dsh 原生轨道按钮；书签存会话目录 sidecar，不注册工具）"
Write-Host "  tool-parallel -> $parallelNote（并行执行提示：给**每个** agent（调度者与子代理都算，不按 preset、不按呈现模式设门槛）在自己的 scope 上注册一段系统提示词，讲清无依赖的调用该一次全发、有依赖的串行接、平台按每个工具自己的并发安全声明调度（没声明的一律独占形成 barrier）；PTC 呈现的会话正文多一句 run_code 特例；末尾那份可并发/独占清单每次组装时现算，不写死工具名；不注册工具）"
Write-Host "  harness-identity -> $harnessNote（去除系统提示词固定段：给每个 adg-ptc 的 agent 在自己的 scope 上注册三段同名（harness:identity / harness:source / app:web-surface）空文本 section，覆盖掉平台开头那行 'You are an AI agent, powered by DeepSeek Harness.' 与 checkout 段、Web GUI 段；不注册工具）"
Write-Host "  sandbox-notice -> $sandboxNote（去除 run_code 沙箱提示噪声：在全局层监听 tools/post-execute，把 run_code 结果末尾由 PTC 渲染层追加的 'File sandbox enforcement is partial on this host.' 一行剥掉；只剥末尾整行、其它不动；不注册工具）"
Write-Host "  tool-timeout-mgm -> $ttmNote（调节 run_code 默认超时：在全局层监听 tools/execute，在 run_code 出队前把设置页里的 runCodeTimeoutSeconds（默认 300 秒、1..3600）同步进 PTC 运行时的 config.timeoutMs；不注册工具）"
Write-Host "  pinned-sessions -> $pinNote（侧边栏「关注」目录：在会话树最上方插一个聚合目录 = 所有工作区里被置顶的会话 + 没置顶但正在跑 / 子代理在跑 / 等你答复 / 未读完成的会话；组头可折叠（折叠状态记在浏览器本地），行点一下打开那个会话（打开后暂留到切走别的会话才离场），不能删除；行右侧有与原生同款的图钉，可在置顶与取消置顶之间切换；不注册工具、不落盘、不新增路由）"
Write-Host "  scroll-memory -> $scrNote（会话阅读位置记忆：按每个会话记住最后的阅读位置（最上面那张锚点行 + 行内偏移 + 原始 scrollTop），存浏览器 localStorage；重开该会话时 dsh 先把视图拉到底，本插件随即起有限帧循环把 scrollTop 对回锚点，用户一动就收手；贴底不记忆；不注册工具、不落盘、不新增路由）"
Write-Host "  super-power -> $supNote（「超能」开关：按会话决定要不要注入两段 —— 预算（order 99，正文在 $root\adg-super-power.md，可手改）与思维框架（order 101，读 skills/thinking-framework/SKILL.md，不复制）；开着的会话在输入框四周画一圈绿色光晕，点光晕即关、关掉后换成同形同宽的灰色光晕（可点回）；状态只记「关」的会话（上限 500 条按时间淘汰），跨 dsh 重启保留，开着的会话其子代理实时跟着开；不注册工具）"
foreach ($ep in $extraPlugins) {
  Write-Host ("  " + $ep.Pkg + " -> " + $ep.Note + "（并入本仓库维护的上游插件；重启 dsh 后才注册，界面类随 web 客户端加载）")
}
foreach ($note in $installNotes) { Write-Host "  profile -> $note" }

Write-Host ""
Write-Host "下一步：重启 dsh，然后在新建对话里选择「Adg PTC 模式」。"
Write-Host "（preset 走的是一条独立的 patch 层：`dsh --profile <name> --dump-config` 能确认它被读到，但只有真的新建一个会话才算挂载成功 —— 静态文件与 --dump-config 都证明不了挂载。）"
Write-Host "（browser/ 与 desktop/ 工具链又是另一回事：用户根下的普通文件，重新跑本脚本即生效，不用重启 dsh。）"
Write-Host "  desktop 的自检：node `"$desktopDest\cli.mjs`" profile —— 要真正驱动普通用户窗口，得在完全权限的会话里调它。"
Write-Host "（adg-notify 插件：装了之后必须重启 dsh 才注册 —— loader 会按解析路径缓存 ES 模块。）"
Write-Host "（adg-delegate 插件：同样要重启 dsh 才注册；它是唯一的委派入口 —— 没它调度者开不了子代理。）"
Write-Host "（adg-settings 插件：同样要重启 dsh 才注册 —— 重启后设置里才会出现「Adg 设置」；没装它只是少一页设置，通知的出厂默认照旧。）"
Write-Host "（adg-skill-inject 插件：同样要重启 dsh 才注册 —— 重启后新建的 Adg 会话系统提示词里才有技能注入段（默认调度者依次收仅调度者组的 agsi-elegance 与 agent-sediment；统一组出厂为空，子代理默认没有注入正文）；运行中的旧会话不补挂。它随第 1 节的技能拷贝一起工作：技能正文更新后重跑本脚本 + 重启即换。）"
Write-Host "（adg-tool-parallel 插件：同样要重启 dsh 才注册 —— 而且 section 是在 agent 创建那一刻挂上的，所以运行中的旧会话不补挂：重启 dsh + 新建对话才看得到。它对**每个** agent 都挂（标准呈现与 PTC 呈现都算），呈现模式只决定正文里要不要多那句 run_code 特例；工具清单按每个 agent 当前可见的工具现算。）"
Write-Host "（adg-turn-bookmarks 插件：同样要重启 dsh 才注册；浏览器那半随 web 客户端加载，重启后新建会话才看得到星标。收藏状态存在会话自己目录下的 adg-turn-bookmarks.json，删会话即一起删。）"
Write-Host "（adg-harness-identity 插件：同样要重启 dsh 才注册 —— section 是在 agent 创建那一刻挂上的，运行中的旧会话不补挂：重启 dsh + 新建对话后系统提示词里开头那行 'You are an AI agent, powered by DeepSeek Harness.' 与 checkout 段、Web GUI 段三段才都不出现。子代理的 scope 同样会被判定。）"
Write-Host "（adg-sandbox-notice 插件：同样要重启 dsh 才注册 —— 它监听 tools/post-execute，重启 dsh + 新建对话后跑 run_code 才看得到结果末尾那句被剥掉；运行中的旧会话不补挂。）"
Write-Host "（adg-tool-timeout-mgm 插件：同样要重启 dsh 才注册 —— 它监听 tools/execute，重启 dsh + 新建对话后，省略 timeoutMs 的 run_code 才按设置页里的秒数执行；运行中的旧会话不补挂。设置页改完即时生效，不需要再重启。）"
Write-Host "（adg-pinned-sessions 插件：同样要重启 dsh 才注册；浏览器那半随 web 客户端加载，重启之后侧边栏会话树的最上方才会出现「关注」目录。它只写置顶这一对（pinSession / unpinSession，权限与原生走同一个 whenAccess 入口），不删除、不落盘、不新增路由。）"
Write-Host "（adg-scroll-memory 插件：同样要重启 dsh 才注册；浏览器那半随 web 客户端加载，重启之后每个会话重开都会回到上次阅读位置。位置只写浏览器 localStorage、只认公开 DOM 契约读写 scrollTop，不落盘、不新增路由、不注册工具。）"
if ($packageFailed) {
  Write-Host ""
  Write-Host "注意：至少有一步 pnpm 没成功，$bundleName 可能还没装进 profile（上面的 profile 行里写明了）。" -ForegroundColor Yellow
  Write-Host "先关掉正在运行的 dsh（它占着 node_modules 里的文件，pnpm 无法重建目录），再重跑本脚本。" -ForegroundColor Yellow
  exit 2
}