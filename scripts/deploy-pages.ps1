# DSAPAGE 自动部署：构建 -> 同步产物 -> 提交推送（源码 + gh-pages）
#
#   npm run deploy
#   npm run deploy -- -ApiBase https://ds.e.yu.ac.cn:2053
#   npm run deploy -- -NoSource          # 只发页面，不动源码提交
#
# 依赖：Node（构建）、Neko CLI（带 dahisea 账号的 token 推送）。
# 说明：Neko 的 token 缺 workflow 权限，推不了 .github/workflows/，
#       所以这里走「gh-pages 分支 + Pages 从分支部署」，不需要 Actions。
param(
	[string]$ApiBase = 'https://ds.e.yu.ac.cn:2053',
	[string]$PagesRepo = '',
	[string]$NekoCli = '',
	[string]$PagesProject = 'dsapage-pages',
	[string]$SourceProject = 'dsapage',
	[switch]$NoSource
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { }

function Step([string]$t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Fail([string]$t) { Write-Host ""; Write-Host "[失败] $t" -ForegroundColor Red; exit 1 }

$root = Split-Path -Parent $PSScriptRoot
if (-not $PagesRepo) { $PagesRepo = Join-Path $env:USERPROFILE 'Documents\dsapage-pages' }
if (-not $NekoCli) {
	$NekoCli = Join-Path $env:LOCALAPPDATA 'Programs\NEKO\tools\neko.exe'
}
if (-not (Test-Path $NekoCli)) { Fail ("找不到 Neko CLI: " + $NekoCli) }
if (-not (Test-Path $PagesRepo)) { Fail ("找不到产物仓库: " + $PagesRepo) }

Set-Location $root

# ---- 1) 构建（Pages 自定义域名 = 根路径） ----
Step ("构建（API=" + $ApiBase + "，根路径）")
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'release.ps1') -Mode ghpages -ApiBase $ApiBase
if ($LASTEXITCODE -ne 0) { Fail '构建/打包失败' }

$build = Join-Path $root 'build'
if (-not (Test-Path (Join-Path $build 'index.html'))) { Fail 'build/index.html 不存在' }

# ---- 2) 同步到产物仓库（保留 .git 与 CNAME） ----
Step '同步产物到 gh-pages 仓库'
$cnameFile = Join-Path $PagesRepo 'CNAME'
$cname = $null
if (Test-Path $cnameFile) { $cname = (Get-Content $cnameFile -Raw).Trim() }

$rc = Start-Process -FilePath 'robocopy.exe' -ArgumentList @(
	'"' + $build + '"', '"' + $PagesRepo + '"', '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
	'/XD', '.git'
) -Wait -PassThru -NoNewWindow
if ($rc.ExitCode -ge 8) { Fail ("robocopy 失败，退出码 " + $rc.ExitCode) }
Write-Host ("同步完成（robocopy 退出码 " + $rc.ExitCode + "）")

# CNAME 是 GitHub Pages 认自定义域名的文件，构建产物里没有，必须留住
if ($cname) {
	if (-not (Test-Path $cnameFile)) { Set-Content -Path $cnameFile -Value $cname -Encoding ascii -NoNewline }
	Write-Host ("保留 CNAME: " + $cname)
} else {
	Write-Host '[提示] 产物仓库里没有 CNAME：用的是 user.github.io 还是自定义域名？自定义域名需要这个文件。' -ForegroundColor Yellow
}

# ---- 3) 提交并推送产物 ----
Step '提交并推送 gh-pages'
Push-Location $PagesRepo
try {
	& git add -A
	$dirty = (& git status --porcelain | Measure-Object).Count
	if ($dirty -gt 0) {
		$msg = 'deploy: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + ' 自动部署'
		& git -c core.autocrlf=false commit -q -m $msg
		Write-Host ("已提交: " + $msg)
	} else {
		Write-Host '产物无变化，跳过提交'
	}
	$out = & $NekoCli push -p $PagesProject --json 2>&1
	if ($LASTEXITCODE -ne 0) { Fail ("neko push 失败: " + (($out | Out-String).Trim())) }
	Write-Host '产物已推送'
} finally { Pop-Location }

# ---- 4) 源码提交（可选） ----
if (-not $NoSource) {
	Step '提交并推送源码'
	Push-Location $root
	try {
		& git add -A
		$dirty = (& git status --porcelain | Measure-Object).Count
		if ($dirty -gt 0) {
			$msg = 'chore: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + ' 发布前同步'
			& git -c core.autocrlf=false commit -q -m $msg
			$out = & $NekoCli push -p $SourceProject --json 2>&1
			if ($LASTEXITCODE -ne 0) { Write-Host ("源码推送失败（不影响页面）: " + (($out | Out-String).Trim())) -ForegroundColor Yellow }
			else { Write-Host '源码已推送' }
		} else {
			Write-Host '源码无变化'
		}
	} finally { Pop-Location }
}

# ---- 5) 结果 ----
Step '完成'
Write-Host '站点：http://dw.yu.ac.cn/    （Pages 缓存 max-age=600，最多等 10 分钟）'
Write-Host '预算：npx serve 之类本地预览请用 npm run preview（那是同源构建，不含 API 地址）'
Write-Host ''
Write-Host '提醒：页面域名变了就要同步 DSAPI 的 CORS_ORIGINS，例如：'
Write-Host ('  CORS_ORIGINS=http://192.168.100.1:8080,https://dw.yu.ac.cn')
