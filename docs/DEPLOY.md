# DSAPAGE 公网部署手册

本文只讲“把这套东西放到公网”要做的事，动手前先确认一件事：**DSAPAGE 是纯静态站，它自己不会转发 `/api`**。
所以只有两种拓扑，先选一种再开始。

| | A. 同源（推荐） | B. CDN + 独立 API 域 | C. GitHub Pages |
| --- | --- | --- | --- |
| 结构 | `https://chat.你的域` 同时提供静态页与 `/api`（反代到 DSAPI） | `https://page.你的域`（CDN）+ `https://api.你的域`（DSAPI） | `https://<用户>.github.io/<repo>/` + `https://api.你的域` |
| 跨域 | 没有，Cookie/CORS 都不用管 | 要 `CORS_ORIGINS` + HTTPS + 第三方 Cookie | 同 B，另加子路径（项目页） |
| 账号/云端历史 | 正常工作 | 浏览器可能拦第三方 Cookie，登录态会掉 | 同 B；绑自定义域名可变成同 site |
| 适合 | 有自己的服务器 / 想少踩坑 | 只有 CDN、没有服务器，或 API 在内网要打洞 | 零成本、想立刻有个能访问的网址 |
| 限制 | 需要 443 端口与证书 | Safari/Chrome 的 Cookie 限制、EdgeOne 不能反代 `/api` | 纯静态、不能设响应头；`_app` 依赖 `.nojekyll` |

---

## 0. 通用准备

- **域名**：一个就够（A），或两个（B）。
- **DSAPI 版本**：必须包含 `/api/models`、`/api/auth/*`、`/api/conversations*`（2026-12 之后的版本）。
- **本机工具**：Node.js ≥ 20.19、npm ≥ 10；Windows 用 PowerShell 跑发布脚本。
- **构建期变量**（会被内联进 JS，改完必须重新构建）：

| 变量 | 作用 | 备注 |
| --- | --- | --- |
| `PUBLIC_DSAPI_BASE` | DSAPI 基地址 | A 留空；B 填 `https://api.你的域`。**不要**带 `/api` 或 `/api/ask` |
| `PUBLIC_FONT_BASE` | 宋体/楷体 CDN 前缀 | 留空用默认 CDN；正文思源黑体已打包，不受影响 |

---

## 1. A 同源部署（推荐）

### 1.1 构建发布包（在你的 Windows 上）

```powershell
cd C:\Users\dahi\Documents\dsapage
npm run release            # = scripts/release.ps1，构建 + 校验 + 打包
```

产物：`dist/dsapage-same-origin-<时间戳>.zip`，脚本会打出 SHA256 并校验“产物里没有写死 `127.0.0.1`”。

> 只想构建不打包：`npm run build`，产物在 `build/`。
> 从零安装依赖：`npm run release -- -Clean`。

### 1.2 放到服务器

仓库里已经有现成的 Caddy + compose（`dsapi/deploy/`）：

```bash
# 服务器上（仓库根目录）
git pull
# 把 zip 解到仓库同级的 dsapage/build
unzip dsapage-same-origin-<时间戳>.zip -d dsapage/build

CADDYFILE=./Caddyfile.dsapage DSAPI_DOMAIN=chat.example.com \
  docker compose -f deploy/docker-compose.https.yml \
                 -f deploy/docker-compose.dsapage.yml up -d --build
```

`Caddyfile.dsapage` 已经做了这些事：

- `/admin/*`、`/api/*`、`/v1/*`、`/mcp*`、`/healthz` → `relay:8000`（`/api` 关闭缓冲，SSE 才能实时出字）；
- 其余路径 → `/srv/dsapage`，SPA fallback 到 `index.html`；
- 自动申请证书、HSTS、`nosniff`、`Referrer-Policy`、`Permissions-Policy: camera=(self)`。

DNS：`chat.example.com` A/AAAA 指向这台服务器，80/443 可达。

### 1.3 不用 Docker 时（裸 Nginx）

```nginx
server {
  listen 443 ssl http2;
  server_name chat.example.com;
  # ssl_certificate ... （用 certbot 或你自己的证书）

  root /var/www/dsapage;          # 解压后的 build 内容
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }
  location /_app/immutable/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }
  location /api/ {
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;          # SSE 必须
    proxy_read_timeout 300s;
  }
  location = /healthz { proxy_pass http://127.0.0.1:8000; }
  add_header Strict-Transport-Security "max-age=31536000" always;
  add_header X-Content-Type-Options nosniff always;
}
```

---

## 2. B CDN + 独立 API 域

### 2.1 构建

```powershell
npm run release -- -Mode cdn -ApiBase https://api.example.com
```

脚本会检查产物里**确实内联**了这个地址，否则报错。

### 2.2 上传

- **EdgeOne Pages**：仓库里 `edgeone.json` 已配好 `outputDirectory: ./build`、`*` → `/index.html` 的 SPA 重写、`_app/immutable` 长缓存。直接连仓库构建，或把 zip 解压后的内容整体上传。
- 连仓库构建时，记得在平台的环境变量里加 `PUBLIC_DSAPI_BASE=https://api.example.com`（构建期变量，改完要重新构建）。
- 其它静态托管同理：把 `build/` 里的内容放到根目录，SPA 回退到 `index.html`。

### 2.3 DSAPI 侧（缺一不可）

```env
CORS_ORIGINS=https://page.example.com     # 精确 Origin，不能用 *；多个用逗号
```

- 对外必须是 **HTTPS**：DSAPI 只有在 `Secure` 且 `Origin != Host` 时才下发 `SameSite=None` 的会话 Cookie。
- 反代要转发 `X-Forwarded-Proto: https`，否则 DSAPI 认为是 http。
- 仍可能出现：Safari ITP / Chrome 第三方 Cookie 拦截 → 登录态掉。此时：
  - 只给自己在可控设备上用；
  - 或在 DSAPAGE「设置」里填 Bearer `API_KEY`（存在 localStorage，**公开站不要填**）；
  - 或改用 A 同源。

> EdgeOne Pages 不能把 `/api` 反代到你的服务器；Edge Functions 有 1 MB 请求体上限，图片问答会被拒。

---

## 2.5 GitHub Pages

GitHub Pages 是纯静态托管，**不能反代 `/api`**，所以 `PUBLIC_DSAPI_BASE` 必填（拓扑 B 的变体）。
它有两个特有的坑：`_app/` 目录会被 Jekyll 吞掉、项目页必须挂在子路径下。仓库已经处理好了。

### 2.5.1 选仓库形态

| 你想要的网址 | 仓库名 | 站点路径 |
| --- | --- | --- |
| `https://<用户>.github.io/` | `<用户>.github.io` | 根路径 |
| `https://<用户>.github.io/dsapage/` | 任意（如 `dsapage`） | `/dsapage` |
| `https://chat.你的域/`（自定义域名） | 任意 | 根路径 |

后两种不需要改代码：发布脚本 / Actions 会自动把 `PUBLIC_BASE_PATH` 设成 `/<repo>`。

> **自定义域名要按根路径构建**。把 Pages 绑到 `dw.yu.ac.cn` 之后，站点在域名根下，
> 但 `-Mode ghpages -BasePath /dsapage` 生成的产物引用 `/dsapage/_app/...` → 全部 404 → **白屏**。
> 判据：`curl http://你的域/ | grep -o '/[^"]*/_app/'` 应该只看到 `/_app/`。

### 2.5.2 一条命令发布（默认方式：`gh-pages` 分支）

```powershell
npm run deploy
# 等价于：构建 -> 同步 build/ 到 ../dsapage-pages -> git commit -> neko push -p dsapage-pages

npm run deploy -- -ApiBase https://ds.e.yu.ac.cn:2053   # 换后端地址
npm run deploy -- -NoSource                            # 只发页面，不做源码提交
```

要点：

- 产物仓库默认是 `~/Documents/dsapage-pages`，`git remote` 指向同一个 GitHub 仓库、分支 `gh-pages`；
- **`CNAME` 会被保留**（自定义域名就靠它；robocopy `/MIR` 会删掉它，所以脚本单独写回）；
- 推送用 Neko CLI（`neko push -p dsapage-pages`），不读明文 token；
- 自定义域名走**根路径**（`-BasePath` 留空），项目页才需要 `/<repo>`。
- Pages 缓存 `max-age=600`：推完最多等 10 分钟才在浏览器看到新版本。

Pages 那边的设置只需做一次：**Settings → Pages → Source = Deploy from a branch → `gh-pages` /(root)**，
再勾 **Enforce HTTPS**。

### 2.5.3 可选：push 即部署（GitHub Actions）

仓库里没有直接放 `.github/workflows/pages.yml`，因为**推送 workflow 文件需要 token 具备 `workflow` 权限**
（Neko 里的 `dahisea` token 只有 `repo`，GitHub 会拒绝：
`refusing to allow an OAuth App to create or update workflow ... without workflow scope`）。

想启用，两条路：

1. 给账号补权限：`neko account reauth`（浏览器登录时勾上 `workflow`）或 `neko account token` 换一个有
   `workflow` 的新 PAT；然后把 [pages-workflow.yml](pages-workflow.yml) 复制成
   `.github/workflows/pages.yml`，提交推送即可。
2. 直接网页新建：把 [pages-workflow.yml](pages-workflow.yml) 的内容贴进
   `https://github.com/<你>/dsapage/new/main/.github/workflows/pages.yml`。

工作流里已经做到：API 地址默认 `https://ds.e.yu.ac.cn:2053`（仓库变量可覆盖）、子路径按仓库名自动推导、
构建产物自检（写死本机地址 / 缺 `.nojekyll` / 子路径没生效都会直接失败）、自动开启 Pages。

### 2.5.4 DSAPI 侧（和 B 一样的硬要求，但 Origin 容易写错）

```env
CORS_ORIGINS=https://your-name.github.io
```

- **只填 `scheme://host`，不能带仓库路径**。页面在 `/dsapage/` 下，但浏览器发的 `Origin` 永远是 `https://your-name.github.io`。
- 必须 HTTPS；跨站会话 Cookie 还需要 `SameSite=None; Secure`，并且浏览器要允许第三方 Cookie。
- 更稳的做法：给 Pages 绑自定义域名 `page.example.com`，API 用 `api.example.com` —— 同一注册域（same-site），
  Cookie 按 `SameSite=Lax` 也能带，第三方 Cookie 限制直接绕过；此时 `CORS_ORIGINS=https://page.example.com`。

改完用这一条验（必须能看到 `Access-Control-Allow-Origin` 和 `Access-Control-Allow-Credentials: true`）：

```bash
curl -s -o /dev/null -D - -X OPTIONS https://<API域>/api/ask \
  -H 'Origin: https://your-name.github.io' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type' \
  | grep -i 'access-control'
```

> 如果预检回 `204` 但**没有**任何 `Access-Control-*` 头：要么 DSAPI 的 `CORS_ORIGINS` 没加这个源，
> 要么 :443/:2053 前面的反向代理自己回了 OPTIONS 而没带 CORS 头（那种情况要在代理层补，或让它透传）。
> 另外反代要转发 `X-Forwarded-Proto: https`，否则 DSAPI 认为请求是 http，跨站会话 Cookie 不会带 `Secure`。

### 2.5.5 GitHub Pages 做不到的事

- 不能自定义响应头：`_app/immutable` 拿不到 `immutable` 长缓存（Pages 默认 `max-age=600`，够用）；
  `nosniff` / `Referrer-Policy` 之类由 GitHub 统一给，`edgeone.json` 里的头在这里不生效。
- 不能把 `/api` 反代到你的服务器；也不支持 `functions`。
- 私有仓库用 Pages 需要 Pro/Team（公开仓库免费）。

### 2.5.6 域名还没就绪时怎么办（先内网接入）

GitHub Pages 是 HTTPS，浏览器**禁止 HTTPS 页面请求 `http://` 的内网地址**（混合内容）。
所以“后端先走内网 IP”只有在下面两种情况下可行：

| 做法 | 页面地址 | API 地址 | 说明 |
| --- | --- | --- | --- |
| 局域网同源反代 | `http://192.168.x.x:8080/` | 同域 `/api` | **推荐**。用同源构建（`npm run release`），把 `build/` 放到那台机器的 web 目录，`/api` 反代到 `127.0.0.1:8000`。没有 CORS、没有混合内容。 |
| 页面在 Pages + API 已上域名 | `https://user.github.io/dsapage/` | `https://ptt.yu.ac.cn` | 域名 + 反向代理 + 证书就绪后才能用。 |

**不要**试图让 `https://` 的 Pages 直接调 `http://192.168.x.x:8000`：控制台会直接报
`Mixed Content`，请求根本不会发出（填了也只会看到“连不上后端”）。

域名就绪前后都可以用「设置 → 接口地址」在现场改（存在本机 localStorage，按设备生效，不需要重新构建）：

```text
https://dahisea.github.io/dsapage/   ← 页面（HTTPS）
        │  fetch(credentials: 'include')
        ▼
https://ptt.yu.ac.cn/api/ask         ← 必须在 DSAPI 侧配置 CORS_ORIGINS=https://dahisea.github.io
        │  反向代理
        ▼
http://192.168.100.1:8000            ← 内网 DSAPI（只在内网暴露）
```

---

## 3. 公网加固清单（上线前逐项打勾）

DSAPI 侧：

- [ ] `API_KEY` 换成 32 位以上随机串（启动日志会告警长度不足）。
- [ ] `AUTH_REGISTER_TOKEN` 设为随机口令；**先自己注册掉第一个账号**，否则第一个访问的人可以抢注。
- [ ] `WEBUI_TRUSTED_NETS` 只留内网段（默认 `10/8,172.16/12,192.168/16,169.254/16`），不要加公网段。
- [ ] 只暴露 443；`8000` 端口不要直接开在公网（compose 里 relay 只 `expose`，不 `ports`）。
- [ ] 没有 Chromium 或不想跑浏览器时 `BROWSER_MODE=off`（此时 `deepseek-web` / `claude-web` 自动标记未就绪，页面会显示原因）。
- [ ] `data/`（`state/storage_state.json`、`claude_accounts.json`、`users.json`、`conversations/`）权限 600/700，做定期备份。
- [ ] 如果要“只有我能用”：把 `AUTH_REGISTER_TOKEN` 清空并确保账号已建好，注册开关会自动变 false（页面上的「注册」会置灰）。

DSAPAGE 侧：

- [ ] 站点全文 HTTPS，浏览器地址栏无混合内容警告。
- [ ] 不想被搜索引擎收录：把 `static/robots.txt` 改成 `Disallow: /` 后重新发布。
- [ ] 不在公开站填 Bearer Token（静态站的 localStorage 对访问者可见）。
- [ ] 检查 `edgeone.json` 的安全响应头还在（`nosniff`、`Referrer-Policy`、`Permissions-Policy`）。
- [ ] 保留上一个版本的 zip，便于回滚。

---

## 4. 上线验收（5 分钟）

```bash
BASE=https://chat.example.com
curl -fsS $BASE/ | head -3                       # 200 + HTML
curl -fsS $BASE/api/models -o /dev/null -w '%{http_code}\n'   # 401（未带凭据）说明反代通了
curl -fsS $BASE/healthz -o /dev/null -w '%{http_code}\n'      # 401
```

浏览器里逐项确认：

1. 打开站点 → 右上角「登录 / 注册」；注册关闭时「注册」应置灰并说明原因。
2. 登录后：模型下拉框能列出后端，未就绪的带原因。
3. 发一个问题 → 文字逐字出现（不是一次性刷出；一次性说明反代缓冲没关）。
4. 生成中点停止 → 侧栏变「已停止」，出现「重试」。
5. 「历史 → 云端」能看到刚发的对话；在另一台设备登录同一账号也能看到。
6. 重命名、删除各一次（跨域拓扑下重点看这两步的预检是否被拒）。
7. 带图提问：图片能显示、回答里附件能下载。
8. 手机窄屏：侧栏变抽屉，顶栏有「任务 N」；拍照上传走系统相机降级也正常。

---

## 5. 回滚

```bash
# 静态站：覆盖回上一个 zip 即可，Caddy/Nginx 不用重启
unzip dsapage-same-origin-<上一个时间戳>.zip -d dsapage/build
```

构建期变量改了必须重新发布 —— 页面里的 API 地址是**内联**在 JS 里的，改 `.env` 不会影响已经上传的产物。

---

## 6. 常见故障

| 现象 | 原因 / 处理 |
| --- | --- |
| 页面能开，发问报「连不上后端」 | A 模式：反代没配 `/api`；B 模式：`PUBLIC_DSAPI_BASE` 没内联成功（用 `npm run release` 会校验）。 |
| 401 | 同源：设备 Cookie 没下发（`WEBUI_AUTO_KEY`）或跨站 Cookie 被拦；先登录，或在设置里填 Bearer。 |
| 回答一次性刷出 | 反代开了缓冲：Nginx `proxy_buffering off`，Caddy `flush_interval -1`。 |
| 跨域重命名/删除失败 | 当前 DSAPI 已允许 `PATCH, DELETE`；检查 `CORS_ORIGINS` 是否精确、反代是否吞了 `OPTIONS`。 |
| 登录后刷新又变未登录 | 跨站 Cookie 被浏览器拦（B 模式）；换 A 同源，或只在自己设备用。 |
| 手机打不开/一直白屏 | 产物里写死了 `127.0.0.1`（构建时带了 `PUBLIC_DSAPI_BASE=http://127.0.0.1:8000`）；发布脚本会拦这种产物。 |
| 字体是系统默认 | 正文思源黑体已打包；宋体/楷体看 `PUBLIC_FONT_BASE` 的 CDN 是否可达。 |
| EdgeOne 上刷新 404 | SPA 回退没配：`edgeone.json` 里 `/*` → `/index.html`。 |
| GitHub Pages 整站白屏、`_app/*` 404 | 缺 `.nojekyll`（Jekyll 会丢弃下划线开头的目录）。发布脚本/Actions 已强制带上。 |
| GitHub Pages 打开是 404 页面 | Settings → Pages 的 Source 没设（应选 GitHub Actions 或 gh-pages 分支）。 |
| 项目页样式全丢、只有 HTML | 站点路径不对：项目页必须构建带 `PUBLIC_BASE_PATH=/<仓库名>`，否则请求打到 `https://user.github.io/_app/...`。 |
| 页面对 API 的请求被浏览器报 CORS | `CORS_ORIGINS` 写成了 `https://user.github.io/dsapage`（带了路径）。只写 `https://user.github.io`。 |
| 控制台报 Mixed Content | HTTPS 页面去请求 `http://内网IP`。要么让页面也走 http（局域网托管 + 同源反代），要么把 API 上 HTTPS 域名。 |
| 设置里填了地址，换台设备又没了 | 运行时地址存在**本机** localStorage（按 origin 隔离），每台设备各填一次；想全局生效就重新构建并内联 `PUBLIC_DSAPI_BASE`。 |
| 改了端口测试后设置“失效” | localStorage 按 `scheme://host:port` 隔离，换端口等于换站点，旧的覆盖值不会带过来。 |

---

## 7. 发布记录（可选）

每次发布记一行，回滚时很好用：

| 时间 | 模式 | zip | SHA256 | 改动 |
| --- | --- | --- | --- | --- |
| 2026-12-14 02:59 | same-origin | `dist/dsapage-same-origin-20261214-0320.zip` | `2201b2ea…` | 内网同源（`/api` 反代） |
| 2026-12-14 04:24 | ghpages | `dist/dsapage-ghpages-20261214-0424.zip` | `6c13ca66…` | Pages `/dsapage`，API = `https://ds.e.yu.ac.cn:2053` |
| 2026-12-14 04:27 | cdn | `dist/dsapage-cdn-20261214-0427.zip` | `85940139…` | 局域网 `http://192.168.100.1:8080`，API = `http://192.168.100.1:8000` |
