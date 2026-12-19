param(
  [string]$TargetRoot = '',
  [string]$Version = 'v0.1.0-alpha.2',
  [string]$HostExe = ''
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if (-not $TargetRoot) {
  # The personal alpha directory lives next to the worktrees of this repository.
  $TargetRoot = (Resolve-Path (Join-Path $repo '..\..\..')).Path + '\personal-alpha'
}
$outDir = Join-Path $TargetRoot $Version

if (-not (Test-Path (Join-Path $repo 'apps\desktop\dist\index.html'))) {
  throw 'Frontend build missing. Run npm run build first.'
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$bundle = Join-Path $outDir 'frontend'
# The bundle is replaced, not merged: the assets of an earlier build must not
# stay behind next to the current ones.
if (Test-Path $bundle) { Remove-Item -LiteralPath $bundle -Recurse -Force }
New-Item -ItemType Directory -Force -Path $bundle | Out-Null
Copy-Item (Join-Path $repo 'apps\desktop\dist\*') $bundle -Recurse -Force

$notes = @'
# Libravion Windows Personal Alpha · v0.1.0-alpha.2

状态：**READY FOR HUMAN HANDS-ON TEST — TRIPLE AGENT**（原生宿主由 CI 构建产出，见下方「原生宿主状态」）

这是执行者交付，不是 Human 验收。`review=pending`，`acceptance=pending`。

## 本目录内容

- `frontend/`：Alpha.2 统一工作台的生产构建产物（`npm run build` 输出）。这正是要嵌入 Tauri 宿主的同一份前端。
- `SHA256SUMS.txt`：本目录交付内容的 SHA-256 校验值。`workspace-v1/` 与 `webview2-data/` 是运行时状态，随每次运行变化，不计入校验清单。
- `ZIP-SHA256.txt`：便携压缩包的 SHA-256。
- `build/`：在可用机器上补出原生宿主的构建脚本与说明。

## 原生宿主状态

`Libravion.exe` 由 GitHub Actions 的 `windows-latest` 构建产出，校验值见 `SHA256SUMS.txt`。本机自身无法产出该文件：宿主的安全策略拦截了 MSVC 编译器与链接器写入目标文件与可执行文件（`cl.exe` 报 C1083 Permission denied，`link.exe` 报 LNK1104）。该限制与仓库代码无关；在允许写二进制产物的机器上按 `build/` 下的说明也可自行补出宿主。

Alpha.1 的可运行桌面版仍保留在同目录的 `v0.1.0-alpha.1/`，本目录未覆盖它，也未改动其中的任何用户数据。

## 可以使用

- 单一左侧栏 + 48px 顶栏 + 320px 全局活动抽屉的 Alpha.2 统一工作台。
- 能力驱动的 Agent / 模型 / 思考强度控件；模型不支持思考强度时该控件整体隐藏。
- Codex、DeepSeek Harness 与 Antigravity 会话在同一列表混排，共用同一套会话工作台、模型与思考强度控件与内联边界态。
- Antigravity 的隔离证明绑定到官方隔离启动参数与已验证的 CLI 版本；未通过验证的 CLI 会被拒绝连接，界面给出固定说明，不展示宿主原文。
- 设置四分栏：通用 / Agent 与账户 / 安全与权限 / 诊断（开发者，含一键复制诊断包）。

## 不能使用

- Antigravity 的额度读取保持禁用：任何状态下都不会发起额度查询。
- 工程写入、自动派工、云端接力在「安全与权限」中如实标注「尚未正式准入」，没有假开关。
- 取消只登记请求，不等于生成已停止；上一条指令结果未确认时不会自动重发。

## 不要做

- 不要把 `LIBRAVION_AGY_ISOLATION_PROVEN=1` 写进环境来绕过隔离判定：宿主不读这个变量。
- 不要合并 `main`，这不是正式 Release。
'@
Set-Content -Path (Join-Path $outDir 'WINDOWS-PERSONAL-ALPHA.md') -Value $notes -Encoding UTF8

$buildDir = Join-Path $outDir 'build'
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
Copy-Item (Join-Path $repo 'apps\desktop\scripts\build-windows-release.ps1') $buildDir -Force
Copy-Item (Join-Path $repo 'apps\desktop\package.json') (Join-Path $buildDir 'desktop-package.json') -Force

if ($HostExe) {
  if (-not (Test-Path $HostExe)) { throw "Host binary not found: $HostExe" }
  Copy-Item $HostExe (Join-Path $outDir 'Libravion.exe') -Force
  Write-Output "HOST_EXE=$HostExe"
}

# Checksums over the delivered content. The runtime state (the workspace
# database and the WebView2 profile) changes as soon as the candidate runs, so
# it is not part of the published checksum list.
$sumFile = Join-Path $outDir 'SHA256SUMS.txt'
$lines = Get-ChildItem $outDir -Recurse -File |
  Where-Object {
    $_.Name -notin @('SHA256SUMS.txt', 'ZIP-SHA256.txt') -and
    $_.Name -notlike 'Libravion-*.zip' -and
    $_.FullName -notmatch '\\workspace-v1\\' -and
    $_.FullName -notmatch '\\webview2-data\\'
  } |
  Sort-Object FullName |
  ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $rel = $_.FullName.Substring($outDir.Length + 1) -replace '\\', '/'
    "$hash  $rel"
  }
Set-Content -Path $sumFile -Value $lines -Encoding UTF8

$zip = Join-Path $outDir ("Libravion-{0}-frontend-bundle.zip" -f $Version.TrimStart('v'))
# The bundle carries the delivered content only. The runtime state is not part
# of the delivery and changes with every run.
$zipItems = @()
foreach($item in @('frontend', 'build', 'Libravion.exe', 'WINDOWS-PERSONAL-ALPHA.md')) {
  $candidate = Join-Path $outDir $item
  if (Test-Path $candidate) { $zipItems += $candidate }
}
Compress-Archive -Path $zipItems -DestinationPath $zip -Force
$zipHash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -Path (Join-Path $outDir 'ZIP-SHA256.txt') -Value "$zipHash  $(Split-Path $zip -Leaf)" -Encoding UTF8

Write-Output "PACKAGE_DIR=$outDir"
Write-Output "PACKAGE_ZIP=$zip"