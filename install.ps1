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
# 本脚本到处按内容比对（Get-FileHash），而它属于随附模块 Microsoft.PowerShell.Utility。若这个进程继承来的
# $env:PSModulePath 把 PowerShell 7 的模块目录排在前面（从 pwsh 派生的终端里跑本脚本就是这样），5.1 会先去加载
# 7 的版本、失败后**静默**没有这个 cmdlet：第一次比对就报「无法将 Get-FileHash 识别为 cmdlet」，后面每一步跟着崩。
# 补上 5.1 自己的标准模块路径再试一次；本来就能用的话这段什么都不做。
if (-not (Get-Command Get-FileHash -ErrorAction SilentlyContinue)) {
  $env:PSModulePath = "$env:ProgramFiles\WindowsPowerShell\Modules;$env:WINDIR\system32\WindowsPowerShell\v1.0\Modules;" + $env:PSModulePath
  Import-Module Microsoft.PowerShell.Utility -Force -ErrorAction SilentlyContinue
}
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
#   adg-grill-me          —— 已改名为 grill-me（新目录会拷成 grill-me，旧的 adg- 前缀名要清掉）；
#   retro                 —— 2026-12-25 已并进 reflect（复盘往期会话与七类环境改进搬进 reflect 正文）。
#   adg-browser-use       —— 2026-12-29 已移入 legacy/（待删除目录）；
#   adg-computer-use      —— 2026-12-29 已移入 legacy/（待删除目录）；
#   adg-doc-criterion     —— 2026-12-29 已移入 legacy/（待删除目录）。
foreach ($staleName in @('elegant-framework', 'adg-session-handoff', 'adg-grill-me', 'retro', 'adg-browser-use', 'adg-computer-use', 'adg-doc-criterion')) {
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

# ── 2b. 19 枚子插件：稳定副本（表驱动；文件集只由 tools\deploy-plan.mjs 推导）─────────────────
# 与 preset bundle 的区别（别混成一条，两者是不同的加载路径）：
#   preset bundle 靠 profile 里的 `link:` 依赖 + dsh.profile.bundles 装载；
#   子插件是**普通插件包**，靠 profile 里的 `file:` 依赖 + dsh.profile.bundles 装载。
# 先把源码拷到用户根下的**稳定副本**，再让每个 profile 依赖它：`file:` 若直接指向仓库工作区，
# 仓库一移动 / 删除，那个 profile 就解析不到包了。代价是「改了源码要跑一次本脚本才生效」。
# 拷贝按内容比对：内容没变就不动它，免得 pnpm 在下次 add 时又要重装一遍（dsh 在跑时那一步会 os error 32）。
#
# **这里没有第二份文件清单。** 每枚装哪些文件只有 tools\deploy-plan.mjs 一个推导处：package.json 的
# files（目录递归展开）+ main / exports / bin / dsh.bundle.patch / dsh.client 指向的入口 + 这些文件里
# **相对 import 的闭包** + package.json 自身 + dsh.deploy.extra。手抄清单的代价付过两次：$tbFiles 漏了
# lib\outline.mjs（插件装进 profile 后启动即 ERR_MODULE_NOT_FOUND，整条插件不激活、只打一行 warning），
# 尾部自检表漏了 adg-super-power（那一枚的 profile 副本从此没有任何人核）。推导与验证都在那个脚本里，
# 本脚本只消费它的输出 —— 所以这里既不会有「两份清单漂移」，也不会有「改了清单忘了改另一处」。
#
# 两个方向都查：源里缺文件（$missing）与拷完目标仍缺文件（$absent）。Copy-Item 的失败是**非终止**
# 错误，只查源的话那一次失败会落到「已是最新」那一支里假装成功。
$deployPlan = @()
$planFailed = $false
$planLog = [System.IO.Path]::GetTempFileName()
cmd /c "node `"$here\tools\deploy-plan.mjs`" --list > `"$planLog`" 2>&1"
$planExit = $LASTEXITCODE
$planLines = @()
if (Test-Path -LiteralPath $planLog) {
  $planLines = @(Get-Content -LiteralPath $planLog -Encoding UTF8)
  Remove-Item -LiteralPath $planLog -Force
}
if ($planExit -ne 0) {
  $planFailed = $true
} else {
  foreach ($line in $planLines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    # 行形状（制表符分隔，见 deploy-plan.mjs 头部）：<包名>\t<源目录>\t<文件…>
    $cols = $line -split "`t"
    if ($cols.Count -lt 3) { continue }
    $deployPlan += @{
      Pkg = $cols[0]
      Src = (Join-Path $here ($cols[1] -replace '/', '\'))
      # 稳定副本目录名 = 包名（plugins\<包名>）—— 与 `file:` 依赖的落点同名，重装即原地换指、不产生第二份。
      Dest = (Join-Path $root ("plugins\" + $cols[0]))
      Files = @($cols[2..($cols.Count - 1)])
      Note = ''
      Skipped = $false
    }
  }
  if ($deployPlan.Count -eq 0) { $planFailed = $true }
}
if ($planFailed) {
  Write-Host "部署计划算不出来（node 不在 PATH 上，或 tools\deploy-plan.mjs 报错）：$($planLines -join ' ')" -ForegroundColor Yellow
  Write-Host "  19 枚子插件一枚都不会被部署 —— 先修好 node 再重跑本脚本。" -ForegroundColor Yellow
}
foreach ($row in $deployPlan) {
  if ($SkipPackages) { $row.Note = '跳过（-SkipPackages）'; $row.Skipped = $true; continue }
  if (-not (Test-Path -LiteralPath (Join-Path $row.Src 'package.json'))) {
    $row.Note = "未找到 $($row.Src)，跳过 $($row.Pkg) 插件部署"
    $row.Skipped = $true
    continue
  }
  # 目录要先建出来：Copy-Item 不建中间目录（lib\ / scripts\ / defaults\ 这类多层路径会静默失败）。
  # 不加 -Recurse -Force 的整目录删除：稳定副本里有 node_modules 时那会连带删掉 pnpm 的解析桥（任何进程都在用的 Junction），Windows 会拒绝。
  $copied = 0
  $missing = @()
  foreach ($rel in $row.Files) {
    $relPath = $rel -replace '/', '\'
    $from = Join-Path $row.Src $relPath
    if (-not (Test-Path -LiteralPath $from)) { $missing += $rel; continue }
    $to = Join-Path $row.Dest $relPath
    $toDir = Split-Path -Parent $to
    if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Force -Path $toDir | Out-Null }
    # 先比内容：一样就不碰，省掉一次无谓的重装。
    $same = (Test-Path -LiteralPath $to) -and ((Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash)
    if ($same) { continue }
    Copy-Item -Force -LiteralPath $from -Destination $to
    $copied += 1
  }
  $absent = @($row.Files | Where-Object { -not (Test-Path -LiteralPath (Join-Path $row.Dest ($_ -replace '/', '\'))) })
  if ($missing.Count -gt 0) {
    $row.Note = "$($row.Pkg) 部署不完整：源里缺 $($missing -join ', ')"
    $row.Skipped = $true
  } elseif ($absent.Count -gt 0) {
    $row.Note = "$($row.Pkg) 部署失败：$($row.Dest) 下缺 $($absent.Count) 个文件（$($absent[0])…）"
    $row.Skipped = $true
  } elseif ($copied -gt 0) {
    $row.Note = "$($row.Pkg) -> $($row.Dest)（本次更新 $copied 个文件）"
  } else {
    $row.Note = "$($row.Pkg) -> $($row.Dest)（已是最新，无需拷贝）"
  }
}

# 唯一的特例：super-power 的出厂正文每次安装都用稳定副本里的种子无条件覆盖目标。它必须排在拷贝循环
# **之后** —— 种子读的是稳定副本里的 defaults\adg-super-power.txt，拷贝在这一轮刚把它更新（"第二遍复核"
# 指的就是这件事：先拷，再按拷完的副本覆盖）。每次安装都覆盖，正文不再归用户单独维护。
$seedRow = $deployPlan | Where-Object { $_.Pkg -eq 'adg-super-power' }
if ($null -ne $seedRow -and -not $seedRow.Skipped) {
  $seedSrc = Join-Path $seedRow.Src 'defaults\adg-super-power.txt'
  $seedDest = Join-Path $root 'adg-super-power.md'
  if (Test-Path -LiteralPath $seedSrc) {
    Copy-Item -Force -LiteralPath $seedSrc -Destination $seedDest
    $seedRow.Note += "；已用出厂种子覆盖 $seedDest（每次安装都覆盖）"
  } else {
    $seedRow.Note += "；种子 $seedSrc 不在（稳定副本里缺 defaults\adg-super-power.txt）"
  }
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
# dsh CLI：把每枚子插件装进各 profile（`dsh plugin --profile <n> add file:<稳定副本>`）。找不到就只报告、不安装，
# 其余步骤照跑（与上面 pnpm 缺失的处理同形）。两种取得方式按优先级探测 —— 2026-10-22 的事故：dsh 只经
# `npx @deepseek-ai/dsh` 运行、从未落到持久化 PATH，而当时的探测只有 `Get-Command dsh` 一条路，于是全部
# 插件安装被静默跳过（各分支各打一行「未找到 dsh 命令」就收工，exit 0，看着像跑完了）：
#   ① PATH 上有 dsh.cmd → 直接用 dsh（必须认 .cmd：调用都走 `cmd /c`，它跑不了 .ps1）；
#   ② 没有就退回 `npx.cmd --yes @deepseek-ai/dsh`。npx 只在自己的子进程里注入 PATH，普通终端里
#      `Get-Command dsh` 永远为空，但 npx.cmd 在 npm 全局 bin、持久化 PATH 上就有。
# $dshInvoke 是**可直接拼进 cmd /c 的命令前缀**（二选一），门与调用统一用它；不要另立一个布尔值当门。
$dshInvoke = $null
if (Get-Command dsh.cmd -ErrorAction SilentlyContinue) { $dshInvoke = 'dsh' }
elseif (Get-Command npx.cmd -ErrorAction SilentlyContinue) { $dshInvoke = 'npx.cmd --yes @deepseek-ai/dsh' }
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

  # 4c. 19 枚子插件装进这个 profile：`dsh plugin --profile <n> add file:<稳定副本>`，然后读回来断言。
  # **这是硬依赖，不是可选项**：notify_user / delegate / ask_user 这些名字都在全局层，调度者随时可能
  # 把它们写进某次委派的 `tools` —— 哪个 profile 装了 bundle 却没装这些插件，那次委派当场报
  # `names unknown global tool …`；而 delegate 缺失时整套 PTC 模式静默退回单智能体（不报错，只是没了能力）。
  # 用 `dsh plugin add` 而不是手抄 manifest：它自己会 (1) pnpm add（包以真目录落进该 profile 的
  # node_modules）(2) reconcile 一遍，把声明了 dsh.bundle 的依赖追加进 dsh.profile.bundles。
  # (2) 是它内部做的，所以下面**一律读回来断言**，不拿它的返回码当证据。
  #
  # 每枚的"已装"判据是两个条件：包在 node_modules 里 **且** 依赖串指向本脚本的稳定副本。只有前者不够 ——
  # 并入本仓库维护的 5 枚原先指在各自的原始仓库上，包在位但指错了地方，改了源码重跑也不生效。
  # 依赖串里 dsh / pnpm 写成正斜杠（file:C:/Users/…）而 $Dest 来自 Join-Path 是反斜杠，归一后再比，
  # 免得每次重跑都把"已指向稳定副本"误判成没指向、反复 add（dsh 在跑时就反复报 os error 32）。
  if ($deployPlan.Count -eq 0) {
    $installNotes += "$name : 每枚子插件都未部署 —— 部署计划没算出来（node 缺失或 tools\deploy-plan.mjs 报错）"
  } else {
    $manifestBefore = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($row in $deployPlan) {
      if ($row.Skipped) { $installNotes += "$name : $($row.Pkg) 未部署（$($row.Note)）"; continue }
      $inProfile = Join-Path $profileDir ("node_modules\" + $row.Pkg + "\package.json")
      $spec = ''
      if ($manifestBefore.dependencies -and $manifestBefore.dependencies.PSObject.Properties[$row.Pkg]) {
        $spec = [string]$manifestBefore.dependencies.($row.Pkg)
      }
      $specN = ($spec -replace '\\', '/').ToLower()
      $wantN = (('file:' + $row.Dest) -replace '\\', '/').ToLower()
      $linkN = (('link:' + $row.Dest) -replace '\\', '/').ToLower()
      # 两条判据：精确相等（本机把路径原样记下来了），或**尾巴**是 plugins\<包名>（稳定副本的落点约定）。
      # 后者让同一张表在两种路径口味下都成立（git-bash 那边传进来的是 /d/…）；旧的上游仓库路径尾对不上，照样换指。
      $pointsHere = ($specN -eq $wantN) -or ($specN -eq $linkN) -or $specN.EndsWith(("/plugins/" + $row.Pkg).ToLower())
      if ((Test-Path -LiteralPath $inProfile) -and $pointsHere) {
        $installNotes += "$name : $($row.Pkg) 已经在 node_modules 里（依赖已指向稳定副本）"
        continue
      }
      if (-not $dshInvoke) {
        $installNotes += "$name : 未找到 dsh 命令，跳过 $($row.Pkg) 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add `"file:$($row.Dest)`""
        continue
      }
      Push-Location $profileDir
      try {
        # 走 cmd /c 收流，否则 PS 5.1 下 pnpm 的 stderr 会变成终止错误。
        $rowLog = Join-Path $profileDir ("pnpm-" + $row.Pkg + ".log")
        cmd /c "$dshInvoke plugin --profile $name add `"file:$($row.Dest)`" > `"$rowLog`" 2>&1"
        $rowExit = $LASTEXITCODE
      } finally { Pop-Location }
      if (Test-Path -LiteralPath $inProfile) {
        Remove-Item -LiteralPath $rowLog -Force -ErrorAction SilentlyContinue
        $installNotes += "$name : 已装 $($row.Pkg)（dsh plugin add exit $rowExit）"
      } else {
        # 宿主正在运行时 pnpm 换目录会被 Windows 拒绝（os error 32 / EPERM）。这不是插件的缺陷：
        # 如实报告 + 继续，**不要**为此杀掉 dsh 进程。
        $installNotes += "$name : $($row.Pkg) 没装进 $profileDir（dsh plugin add exit $rowExit）—— 关掉 dsh 后重跑本脚本（日志 $rowLog）"
        if (Test-Path -LiteralPath $rowLog) { Write-Host (Get-Content -LiteralPath $rowLog -Raw -Encoding UTF8) }
      }
    }

    # 读回来断言每一枚的三格：node_modules 真目录（包名对得上）+ dependencies 里有它 + dsh.profile.bundles 里有它。
    # 只满足其中一部分是最坏的情况：bundle 装了、插件没装，那次给子代理 notify_user 的委派在派发时报
    # `names unknown global tool notify_user`；反过来只写了列表而包装不上，这个 profile 启动就先报错。
    # 断言读的是刚落盘的文件，不信任任何上一步的返回值。
    $reread = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($row in $deployPlan) {
      if ($row.Skipped) { continue }
      $pkgFile = Join-Path $profileDir ("node_modules\" + $row.Pkg + "\package.json")
      $depLine = @($reread.dependencies.PSObject.Properties | Where-Object { $_.Name -eq $row.Pkg }).Count -gt 0
      $listedLine = @($reread.dsh.profile.bundles) -contains $row.Pkg
      $nameInPlace = $false
      if (Test-Path -LiteralPath $pkgFile) {
        $nameInPlace = ((Get-Content -LiteralPath $pkgFile -Raw -Encoding UTF8 | ConvertFrom-Json).name -eq $row.Pkg)
      }
      if ($nameInPlace -and $depLine -and $listedLine) {
        $installNotes += "$name : $($row.Pkg) 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）"
      } elseif ($nameInPlace) {
        $installNotes += "$name : $($row.Pkg) 包在位，但 manifest 缺一格（dependencies=$depLine / dsh.profile.bundles=$listedLine）—— 手工补上再重启"
      } else {
        $installNotes += "$name : $($row.Pkg) **没装进 node_modules**（dependencies=$depLine / dsh.profile.bundles=$listedLine）"
      }
    }
  }

  # 4c-10.（迁移）adg-context-tools 已停用 —— 把装过它的 profile 从 dsh.profile.bundles 里摘掉。
  # 原来这一格是「装 adg-context-tools」（那段「派子代理要带上哪些工具名」的系统提示词说明）。那份责任
  # 现在归 `delegate`：派发时自动把上下文工具补进那次委派的工具集合（design.md 的 I19），所以这个插件
  # 连同它的提示词一起退场。摘掉即停用：profile-boot 按 dsh.profile.bundles 的顺序组装 patch 层，不在
  # 列表里的包不加载。磁盘上的东西一分不少：node_modules 与 dependencies 各留一份（把 bundle 行加回去
  # 还能恢复旧行为），$DSH_HOME/plugins/adg-context-tools 的稳定副本也留着。本步写的
  # <profile>/package.json.bak-adg-bundle 是**每次摘除时覆盖写**的整份拷贝（写于摘之前那一刻），不是「首装前的原始文件」。
  $staleCtxTools = 'adg-context-tools'
  $staleJson = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
  if (@($staleJson.dsh.profile.bundles) -contains $staleCtxTools) {
    Copy-Item -LiteralPath $manifest -Destination "$manifest.bak-adg-bundle" -Force
    $staleJson.dsh.profile.bundles = @(@($staleJson.dsh.profile.bundles) | Where-Object { $_ -ne $staleCtxTools })
    [System.IO.File]::WriteAllText($manifest, ($staleJson | ConvertTo-Json -Depth 10), $utf8NoBom)
    $installNotes += "$name : 已停用旧的 adg-context-tools（从 dsh.profile.bundles 摘掉；node_modules 里的残留不动，重启 dsh 后系统提示词里不再有那段说明）"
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
# 判据来自同一张部署计划。此前这里是**第三份**手写清单（拷贝一张、安装一张、自检一张），
# 而它漏了 adg-super-power 整整一枚 —— 那一枚的 profile 副本从此没有任何人核，直到有人手抄补齐。
$stableSpecs = @()
foreach ($row in $deployPlan) {
  if ($row.Skipped) { continue }
  $stableSpecs += @{ Pkg = $row.Pkg; Dest = $row.Dest; Files = $row.Files }
}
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
    # 计划里的路径是 posix（lib/toast.mjs），FullName 的尾巴是反斜杠 —— 归一后再比，否则每个子目录里的文件都会被误报成「清单外」。
    $destExtra = @(Get-ChildItem -LiteralPath $spec.Dest -Recurse -File | ForEach-Object { $_.FullName.Substring($spec.Dest.Length + 1) -replace '\\', '/' } | Where-Object { $_ -notmatch 'node_modules/' -and ($spec.Files -notcontains $_) })
    if ($destExtra.Count -gt 0) {
      $installNotes += "稳定副本 $($spec.Pkg) 有 $($destExtra.Count) 个清单外文件（$($destExtra[0])…）—— 不是本脚本装的，建议删掉（免得误导排查）"
    }
  }
  # 只按清单补（不按目录树）—— 清单外的历史残留不该被复制进任何 profile；源里没有的项已在 $destMissing 报过
  # 不再排除 cli.mjs：它现在进得了计划（dsh.deploy.extra），两处副本就该逐文件一致 —— 少一个就补齐并报出来。
  $expected = @($spec.Files | Where-Object { Test-Path -LiteralPath (Join-Path $spec.Dest $_) })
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
foreach ($row in $deployPlan) { Write-Host "  $($row.Pkg) -> $($row.Note)" }
foreach ($note in $installNotes) { Write-Host "  profile -> $note" }

Write-Host ""
Write-Host "下一步：重启 dsh，然后在新建对话里选择「Adg PTC 模式」。"
Write-Host "（preset 走的是一条独立的 patch 层：`dsh --profile <name> --dump-config` 能确认它被读到，但只有真的新建一个会话才算挂载成功 —— 静态文件与 --dump-config 都证明不了挂载。）"
Write-Host "（browser/ 与 desktop/ 工具链又是另一回事：用户根下的普通文件，重新跑本脚本即生效，不用重启 dsh。）"
Write-Host "  desktop 的自检：node `"$desktopDest\cli.mjs`" profile —— 要真正驱动普通用户窗口，得在完全权限的会话里调它。"
Write-Host "（19 枚子插件都要重启 dsh 才注册 —— loader 按解析路径缓存 ES 模块；带浏览器半边的还要重启后新建会话才看得到界面。两个例外：adg-effort-scrub 的界面半边改完即生效、不用重启也不用刷新；adg-super-power 只改开关不用重启，只改 $root\adg-super-power.md 的正文后下一次 pre-step 会补发新版全文并在消息里说明取代早先版本，也不用重启。每枚的职责、漏装后果与判据见各自稳定副本里的 AGENTS.md / README.md。）"
if ($packageFailed) {
  Write-Host ""
  Write-Host "注意：至少有一步 pnpm 没成功，$bundleName 可能还没装进 profile（上面的 profile 行里写明了）。" -ForegroundColor Yellow
  Write-Host "先关掉正在运行的 dsh（它占着 node_modules 里的文件，pnpm 无法重建目录），再重跑本脚本。" -ForegroundColor Yellow
  exit 2
}