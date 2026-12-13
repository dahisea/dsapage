# EdgeOne Pages 部署 DSAPAGE（CN）

本文是 DSAPAGE 部署到腾讯云 EdgeOne Pages（中国站）的逐步说明，配合仓库根目录的 [`edgeone.json`](../edgeone.json)。

> 官方参考：
> [EdgeOne Pages 文档](https://pages.edgeone.ai/zh/document/edgeone-json) ·
> [Edge Functions](https://pages.edgeone.ai/zh/document/edge-functions) ·
> [用 Pages 做反向代理](https://pages.edgeone.ai/zh/resources/use-pages-as-reverse-proxy)

---

## 0. 先选拓扑

| 拓扑 | 何时用 | `/api` 怎么走 | 鉴权 |
| --- | --- | --- | --- |
| **A. 同源**（推荐） | 自己有服务器/Nginx/Caddy | 同域反代到 DSAPI | 设备 Cookie + 账号会话 Cookie（页面无需填 key） |
| **B. EdgeOne + 独立 API 域名** | 只想用 EdgeOne 托管页面 | `https://api.example.com/api/...` | `/api/ask` 可用 Bearer Token；账号/云端历史需要跨站 Cookie |

EdgeOne Pages **不能**直接反代动态 `/api`：

- `edgeone.json` 的 `rewrites` 只对静态资源生效；
- Edge Functions 有 **1 MB 请求体上限**，图片问答会失败。

所以纯 EdgeOne 场景请用 B；要同源 Cookie 就在 EdgeOne 前面加 Nginx/Caddy（拓扑 A）。

> 账号与云端历史依赖 HttpOnly 会话 Cookie。纯 EdgeOne + 独立 API 域名只有在 API 为 HTTPS、
> DSAPI 下发 `SameSite=None; Secure`、`CORS_ORIGINS` 精确匹配页面域名时才可能工作；
> Safari / Chrome 的第三方 Cookie 限制仍可能拦截。要稳定跨设备同步，优先拓扑 A。

---

## 1. 准备仓库

```bash
cd dsapage
npm ci
npm run build     # 本地先确认能构建
```

把 `dsapage/` 推到 EdgeOne 支持的 Git 源（GitHub / GitLab / Gitee 等）。

## 2. 在 EdgeOne 创建项目

1. EdgeOne 控制台 → **Pages** → 新建项目 → 导入 Git 仓库。
2. 构建配置（仓库里的 `edgeone.json` 已声明；控制台未自动识别时手填）：
   - 安装命令：`npm install`
   - 构建命令：`npm run build`
   - 输出目录：`./build`
   - Node 版本：`22.21.1`（必须是 EdgeOne 支持的版本号，写 `22` 会失败）
3. 环境变量（项目设置 → 环境变量）：
   - `PUBLIC_DSAPI_BASE`：拓扑 A 留空；拓扑 B 填 `https://api.example.com`
   - `PUBLIC_FONT_BASE`：留空用默认宋体/楷体 CDN，或填自己的（思源黑体已随构建产物打包，不受此变量影响）
4. 触发部署。

> 这两个变量是**构建期**内联，改了必须重新部署，不是重启。

账号注册开关 `AUTH_REGISTER_TOKEN` 配在 **DSAPI** 的环境变量里，不是 EdgeOne Pages 的构建变量：
首个账号可直接注册；之后注册时在页面右上角账号面板里填写同一个口令。

## 3. 绑定域名与 HTTPS

1. 项目 → 域名管理 → 添加自定义域名。
2. 按提示配置 CNAME，等待证书签发（EdgeOne 提供免费证书）。
3. 摄像头实时预览要求 HTTPS；用默认的 `*.edgeone.app` 域名也可以。

## 4. 拓扑 A：同源（推荐）

在服务器上（与 DSAPI 同机）：

```bash
# 1) 构建前端
cd dsapage && npm ci && npm run build && cd ..

# 2) DSAPI + Caddy（/ 静态、/admin 设置台、/api 反代、SSE 不缓冲）
cd dsapi
CADDYFILE=./Caddyfile.dsapage DSAPI_DOMAIN=chat.example.com \
  docker compose -f deploy/docker-compose.https.yml \
                 -f deploy/docker-compose.dsapage.yml up -d --build
```

此时页面不需要设置 Token，设备 Cookie 由 DSAPI 自动下发。

账号与云端历史（同源，推荐）：

1. 打开页面 → 右上角「登录」→ 切到「注册」→ 填用户名 / 密码（首个账号不需要注册口令）。
2. 登录后账号按钮显示用户名；发送的消息会写入 `/api/conversations`，换设备登录同一账号即可看到。
3. 云端历史列表通过 `/api/conversations/events` 实时更新；代理需要关闭缓冲（Caddy 默认不缓冲 SSE；Nginx 设 `proxy_buffering off`）。
4. 之后如需再注册账号，在 DSAPI 配置 `AUTH_REGISTER_TOKEN`，页面注册时填写同一个口令。

## 5. 拓扑 B：EdgeOne + 独立 API 域名

### 5.1 DSAPI 侧

```env
CORS_ORIGINS=https://page.example.com      # 精确 Origin，不能是 *
BROWSER_MODE=off                           # 或 auto
GLM_API_KEY=...                            # 或 ANTHROPIC_API_KEY / DEEPSEEK_API_KEY
```

用 `deploy/docker-compose.https.yml` 暴露 `https://api.example.com`。

### 5.2 DSAPAGE 侧

- 环境变量 `PUBLIC_DSAPI_BASE=https://api.example.com`，重新部署；
- 打开页面 → 右上角「设置」→ 填 `API_KEY`（存 localStorage，仅本人设备）。

> 跨域直连时，`/api/ask` 仍可以用 Bearer Token；但 **账号与云端历史** 需要
> `dsapi_session` Cookie 跨站发送。DSAPI 在 HTTPS + `Origin` 与 `Host` 不同时会下发
> `SameSite=None; Secure`，页面所有账号/历史请求也带 `credentials: 'include'`。除此之外：
>
> - `CORS_ORIGINS` 必须精确写页面 Origin（如 `https://page.example.com`），不能用 `*`；
> - 浏览器必须允许第三方 Cookie：Safari/iOS ITP 可能直接拦截，Chrome 的无痕/限制模式也可能拦截；
> - 被拦截时登录面板会提示“没有保存会话 Cookie”，此时只能用同源反代（拓扑 A）才能稳定使用云端历史；
> - DSAPI 的 `Access-Control-Allow-Methods` 目前没有 `PATCH` / `DELETE`，跨域时重命名、删除会失败（同源正常）。
>
> 拓扑 B 仍然只建议自己使用，不要把公开页面和别人的账号体系混在一起。

## 6. 验收清单

| 检查 | 预期 |
| --- | --- |
| 打开首页 | 标题「答问 · DSAPAGE」，无 404 资源 |
| 发一条文字 | 逐段流式出现，最后有完整回答 |
| 右上角设置 | 能检测到后端（拓扑 B 填入 Token 后） |
| 设置 → 打开诊断 | `/healthz`、鉴权、SSE、摄像头四项通过（不通过会直接说明原因） |
| 拍一张 | HTTPS 下弹摄像头预览；拒绝权限时提示「用系统相机」 |
| 历史记录 | 刷新后仍在（localStorage） |
| 注册 / 登录 | 右上角账号按钮 → 注册首个账号 → 显示用户名；刷新后仍保持登录（Cookie） |
| 云端历史 | 登录后发一条消息 → 历史 → 云端出现该对话（标题取草稿前 40 字）；换设备登录同一账号可见 |
| 实时更新 | 另开一个标签发送消息，历史列表无需刷新即可看到新对话/时间变化；状态显示「实时同步」 |
| 思考 / 附件 | 后端返回 thinking 时显示「思考过程」折叠块；图片附件显示缩略图，非图片显示下载链接 |
| 退出登录 | 账号面板退出 → 云端列表清空；新消息只进本机历史 |
| 手机窄屏 | 390px 无横向滚动，输入框贴底 |
| 新问题输入框 | 预置「学习解题及知识梳理」提示词；设置里可关闭 |
| 字体 | Network 里 `_app/immutable/assets/*.woff2` 返回 200 / `font/woff2`，且 `Cache-Control: immutable`；不是 `index.html` |

## 7. 常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 构建失败，提示 Node 版本 | `nodeVersion` 必须是 `22.21.1`（或文档列出的其它版本） |
| 页面空白 / 资源 404 | 输出目录不是 `./build`，或构建命令没跑通 |
| 直接访问子路径 404 | 保留 `edgeone.json` 里的 SPA rewrite（`/* → /index.html`） |
| 请求 401/403 | 拓扑 B 没填 Token，或 DSAPI 的 `CORS_ORIGINS` 与页面域名不一致 |
| 图片问答失败 | 用了 Edge Functions 反代（1 MB 限制），改用拓扑 A/B |
| 摄像头打不开 | 不是 HTTPS；QQ 里会自动降级到系统相机 |
| 跨域报错 | `CORS_ORIGINS` 必须是完整 Origin（含协议，不带路径） |
| 回答里出现 HTML / 设置里连不上 | EdgeOne SPA 重写把 `/api/*` 落回 `index.html`，或 `/api` 没反代到 DSAPI。前端会明确提示「返回的是 HTML 页面」；检查 `edgeone.json` 与反代规则 |
| 登录接口 200，但立刻又要求登录 | 跨站 Cookie 没有保存。必须 HTTPS + `SameSite=None; Secure` + `CORS_ORIGINS` 精确匹配；浏览器禁止第三方 Cookie 时只能改用拓扑 A |
| 云端历史不更新 | 看历史面板状态；SSE 被缓冲时 15 秒轮询兜底。Nginx 需 `proxy_buffering off`，Caddy 默认可用 |
| 跨域重命名 / 删除失败 | DSAPI CORS 的 `Access-Control-Allow-Methods` 缺少 `PATCH` / `DELETE`；同源部署不受影响 |
| 注册提示“注册已关闭” | 首个账号已被注册，且 DSAPI 没配 `AUTH_REGISTER_TOKEN`；在服务端配置后重新注册 |

## 8. 相关

- 字体：
  - 思源黑体（`SourceHanSans`，400/500/700）：来自 `@fontsource/noto-sans-sc` 的 `chinese-simplified` 子集，构建时指纹化到 `build/_app/immutable/assets/*.woff2`，由 EdgeOne 的 immutable 缓存头下发，不依赖第三方字体 CDN。
  - 宋体/楷体：默认 `https://s-chengdu.100tifen.com/app/fonts/` 的 SimSun/SimKai（可用 `PUBLIC_FONT_BASE` 覆盖），只用于标题/引用，并优先使用设备本地字体。
- 重写规则：`edgeone.json` 把 `/_app/immutable/*` 的直通规则放在 SPA 兜底 `/* → /index.html` 之前。官方文档说明 SPA 兜底不会拦截静态资源，这条显式规则是双保险；如果线上仍出现资源被兜底成 HTML，优先删除/调整该条并回归验证。
- DSAPI 部署与三种拓扑：[DEPLOY-V2-CHECKLIST](../../dsapi/docs/DEPLOY-V2-CHECKLIST.md)；
- DSAPAGE 本地开发与 API 协议：[README](../README.md)。
