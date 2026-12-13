# DSAPAGE 发布脚本：构建 -> 校验 -> 打包
#
#  同源部署（Nginx / Caddy 反代 /api，推荐）：
#    powershell -ExecutionPolicy Bypass -File scripts/release.ps1
#
#  CDN + 独立 API 域名（EdgeOne Pages 等）：
#    powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -Mode cdn -ApiBase https://api.example.com
#
#  GitHub Pages（纯静态，没有 /api 反代）：
#    powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -Mode ghpages -ApiBase https://api.example.com
#      项目页 https://user.github.io/dsapage/ 再加 -BasePath /dsapage
#      用户页 https://user.github.io/ 或自定义域名不加 -BasePath
#
#  可选参数：-FontBase https://your-cdn/fonts/   -Clean（先 npm ci）   -OutDir dist
#
# 脚本做三件事：按指定环境变量构建、验证产物没有写死本机地址、打成可上传的 zip。
param(
	[ValidateSet('same-origin', 'cdn', 'ghpages')]
	[string]$Mode = 'same-origin',
	[string]$ApiBase = '',
	[string]$FontBase = '',
	[string]$BasePath = '',
	[switch]$Clean,
	[string]$OutDir = 'dist'
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { }
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step([string]$text) { Write-Host "" ; Write-Host "==> $text" -ForegroundColor Cyan }
function Fail([string]$text) { Write-Host "" ; Write-Host "[失败] $text" -ForegroundColor Red; exit 1 }

# ---- 0) 参数与模式一致性 ----
$ApiBase = $ApiBase.Trim().TrimEnd('/')
if ($Mode -in @('cdn', 'ghpages') -and -not $ApiBase) {
	Fail ($Mode + ' 模式必须给 -ApiBase（例如 https://api.example.com）：纯静态托管没法把 /api 反代回 DSAPI。')
}
if ($Mode -eq 'same-origin' -and $ApiBase) {
	Fail 'same-origin 模式的 PUBLIC_DSAPI_BASE 必须留空（由同域反代处理 /api）；要跨域请用 -Mode cdn。'
}

# GitHub Pages 项目页要把站点挂到 /<repo> 下，否则 /_app/... 会 404。
$BasePath = $BasePath.Trim()
if ($BasePath -and $BasePath -ne '/') {
	if (-not $BasePath.StartsWith('/')) { $BasePath = '/' + $BasePath }
	$BasePath = $BasePath.TrimEnd('/')
} else {
	$BasePath = ''
}
if ($Mode -ne 'ghpages' -and $BasePath) {
	Fail '只有 ghpages 模式需要 -BasePath（EdgeOne / 同源部署都挂在根路径）。'
}

Step '环境检查'
Write-Host ("node: " + (node --version) + " / npm: " + (npm --version))
$apiText = '同源（空）'
if ($ApiBase) { $apiText = $ApiBase }
$fontText = '默认 CDN'
if ($FontBase) { $fontText = $FontBase }
$baseText = '根路径（/）'
if ($BasePath) { $baseText = $BasePath }
Write-Host ("模式: " + $Mode + "    API: " + $apiText + "    站点路径: " + $baseText + "    字体 CDN: " + $fontText)

if ($Clean) {
	Step 'npm ci（按 package-lock 重新安装）'
	npm ci
	if ($LASTEXITCODE -ne 0) { Fail 'npm ci 失败' }
}

# ---- 1) 构建 ----
Step ("构建（PUBLIC_DSAPI_BASE='" + $ApiBase + "'）")
$env:PUBLIC_DSAPI_BASE = $ApiBase
$env:PUBLIC_FONT_BASE = $FontBase
$env:PUBLIC_BASE_PATH = $BasePath
npm run build
if ($LASTEXITCODE -ne 0) { Fail 'npm run build 失败' }
if (-not (Test-Path 'build/index.html')) { Fail '构建产物缺少 build/index.html' }

# ---- 2) 校验产物 ----
Step '校验构建产物'
$jsFiles = Get-ChildItem build -Recurse -File -Include *.js,*.html,*.css
$hits = @()
foreach ($file in $jsFiles) {
	$text = Get-Content $file.FullName -Raw -Encoding UTF8
	if ($text -match '127\.0\.0\.1:\d+' -or $text -match 'localhost:\d+') {
		$hits += $file.FullName.Replace("$root\", '')
	}
}
if ($hits.Count -gt 0) {
	Fail ("产物里写死了本机地址（上传后手机打不开）：" + [Environment]::NewLine + "  " + ($hits -join ([Environment]::NewLine + "  ")))
}

if ($ApiBase) {
	$found = $false
	foreach ($file in (Get-ChildItem build -Recurse -File -Include *.js)) {
		if ((Get-Content $file.FullName -Raw -Encoding UTF8).Contains($ApiBase)) { $found = $true; break }
	}
	if (-not $found) { Fail ("产物里找不到 PUBLIC_DSAPI_BASE=" + $ApiBase + "，构建可能没生效。") }
	Write-Host ("产物已内联 API 地址：" + $ApiBase)
} else {
	$leak = Get-ChildItem build -Recurse -File -Include *.js |
		Where-Object { (Get-Content $_.FullName -Raw -Encoding UTF8) -match 'https?://[^"'' ]+/api/' }
	if ($leak) {
		Fail ("同源模式却出现了绝对 /api 地址：" + [Environment]::NewLine + "  " + (($leak | ForEach-Object { $_.FullName.Replace("$root\", '') }) -join ([Environment]::NewLine + "  ")))
	}
	Write-Host '同源模式：产物里没有任何绝对 API 地址（请求会发到同域 /api）'
}

# GitHub Pages 必须带 .nojekyll，否则 Jekyll 会把 _app/ 目录吞掉（整站白屏）。
if ($Mode -eq 'ghpages') {
	if (-not (Test-Path 'build/.nojekyll')) {
		New-Item -ItemType File -Path 'build/.nojekyll' -Force | Out-Null
	}
	Write-Host '已确认 build/.nojekyll（GitHub Pages 会保留 _app/ 目录）'
}

# 子路径部署：index.html 里的资源地址必须带上前缀，否则 /_app/* 会 404。
$index = Get-Content 'build/index.html' -Raw -Encoding UTF8
$expected = if ($BasePath) { $BasePath + '/_app/' } else { '/_app/' }
if (-not $index.Contains($expected)) {
	Fail ("index.html 里没有 " + $expected + "：站点路径没生效（-BasePath " + $BasePath + "）。")
}
Write-Host ("资源前缀校验通过：" + $expected)

$all = Get-ChildItem build -Recurse -File
$total = ($all | Measure-Object Length -Sum).Sum
Write-Host ("产物大小: {0:N2} MB / {1} 个文件" -f ($total / 1MB), $all.Count)

# ---- 3) 打包 ----
Step '打包'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zip = Join-Path $OutDir ("dsapage-" + $Mode + "-" + $stamp + ".zip")
if (Test-Path $zip) { Remove-Item $zip -Force }

# 不用 Compress-Archive：它在 Windows 上会把条目名写成 "_app\env.js"，
# 到 Linux 解压就变成带反斜杠的坏文件名。这里手工写 zip，条目一律用 '/'。
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$buildRoot = (Join-Path $root 'build')
$zipStream = [IO.File]::Open($zip, [IO.FileMode]::Create)
try {
	$archive = New-Object IO.Compression.ZipArchive($zipStream, [IO.Compression.ZipArchiveMode]::Create)
	try {
		foreach ($file in (Get-ChildItem $buildRoot -Recurse -File)) {
			$rel = $file.FullName.Substring($buildRoot.Length).TrimStart('\', '/').Replace('\', '/')
			$entry = $archive.CreateEntry($rel, [IO.Compression.CompressionLevel]::Optimal)
			$entryStream = $entry.Open()
			$fileStream = [IO.File]::OpenRead($file.FullName)
			try { $fileStream.CopyTo($entryStream) } finally { $fileStream.Dispose(); $entryStream.Dispose() }
		}
	} finally { $archive.Dispose() }
} finally { $zipStream.Dispose() }

# 自检：条目必须用 '/'，且关键文件都在
$check = [IO.Compression.ZipFile]::OpenRead($zip)
try {
	$names = $check.Entries | ForEach-Object { $_.FullName }
	$bad = @($names | Where-Object { $_.Contains('\') })
	if ($bad.Count -gt 0) { Fail ("zip 条目里有反斜杠（Linux 上会解压失败）：" + ($bad[0])) }
	foreach ($required in @('index.html', '_app/env.js', 'robots.txt')) {
		if ($names -notcontains $required) { Fail ("zip 缺少 " + $required) }
	}
	if ($Mode -eq 'ghpages' -and $names -notcontains '.nojekyll') { Fail 'zip 缺少 .nojekyll' }
} finally { $check.Dispose() }

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
Write-Host ("zip: " + $zip)
Write-Host ("压缩后: {0:N2} MB" -f ((Get-Item $zip).Length / 1MB))
Write-Host ("SHA256: " + $hash)

# ---- 4) 下一步 ----
Step '下一步'
if ($Mode -eq 'same-origin') {
	Write-Host '把 zip 解到服务器的静态目录（或仓库同级 dsapage/build），用 Caddy/Nginx 把 /api 反代到 DSAPI。'
	Write-Host '仓库里已有现成配置（dsapi/deploy）：'
	Write-Host '  CADDYFILE=./Caddyfile.dsapage DSAPI_DOMAIN=chat.example.com \'
	Write-Host '    docker compose -f deploy/docker-compose.https.yml -f deploy/docker-compose.dsapage.yml up -d --build'
	Write-Host ''
	Write-Host '上线前务必备好 DSAPI 侧：API_KEY（32+）、AUTH_REGISTER_TOKEN、WEBUI_TRUSTED_NETS（不含公网段）。'
} elseif ($Mode -eq 'ghpages') {
	$originHost = 'your-name.github.io'
	if ($ApiBase -match '^https?://([^/]+)') { $null = $Matches[1] }
	Write-Host '推送到 GitHub 仓库后，三种发布方式任选：'
	Write-Host '  1) GitHub Actions（推荐）：仓库里已有 .github/workflows/pages.yml，push 后自动构建发布；'
	Write-Host '  2) 手动：把解压后的内容 push 到 gh-pages 分支（仓库 Settings → Pages 选 gh-pages）；'
	Write-Host '  3) 本地：把解压后的内容提交到仓库根目录的 docs/ 并选 docs 目录。'
	Write-Host ''
	Write-Host 'DSAPI 侧必须同时（跨域，拿不到同源 Cookie）：'
	Write-Host ('  CORS_ORIGINS=https://' + $originHost + '        # 只填 scheme+host，不能带仓库路径！')
	Write-Host '  对外 HTTPS；跨站会话 Cookie 还要 SameSite=None; Secure'
	Write-Host ''
	Write-Host '注意：github.io 与你的 API 域不是同一站点，Chrome/Safari 可能拦第三方 Cookie（登录态会掉）。'
	Write-Host '更稳的做法：给 Pages 绑自定义域名 page.example.com，API 用 api.example.com（同 site，Cookie 正常）。'
} else {
	Write-Host '把 zip 解压后的内容传到 CDN（EdgeOne Pages：输出目录 build，或直接传解压后的文件）。'
	Write-Host 'DSAPI 侧必须同时：'
	Write-Host '  CORS_ORIGINS=https://page.example.com   # 精确 Origin，不能用 *'
	Write-Host '  对外 HTTPS（跨站会话 Cookie 才会带 Secure）'
	Write-Host ''
	Write-Host '跨域时账号会话 Cookie 受浏览器第三方 Cookie 限制：只给自己设备用，或在「设置」里填 Bearer Token。'
}
Write-Host ''
Write-Host '详细步骤与公网加固清单：dsapage/docs/DEPLOY.md'
