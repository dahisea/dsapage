# DSAPAGE

DSAPI 的聊天前端：SvelteKit 2 + Svelte 5（runes）+ TypeScript + `adapter-static`，纯静态输出，面向手机浏览器（QQ / 微信内置浏览器优先）和腾讯云 EdgeOne Pages（中国站）部署。

- 对话、停止、Markdown 渲染（marked + DOMPurify 全量清洗）
- 图片附件：点选 / 拖拽 / 粘贴，最多 5 张
- SSE 流式输出，后端不支持流时自动回退普通 JSON
- 「深度思考」「联网搜索」开关，字段与 DSAPI 对齐
- 模型选择：读 `GET /api/models`，在输入框里切换 8 个后端（网页版 / 纯 HTTP / API / harness），标出未就绪的原因，并按模型能力禁用图片
- 「显示思考过程」开关（`include_thinking`）：关掉后不再请求思考，也收起已保存的思考块
- 任务侧栏：每次提交都在侧栏留一条（题目摘要 / 模型 / 状态 / 用时），状态由流事件推进，可点回定位、失败或停止后可重试
- 摄像头实时预览 + 快门；不可用时自动降级到 `<input capture="environment">` 调起系统相机
- 拍照后自动压缩（长边 ≤1920，JPEG 0.92）并作为附件自动发送
- 账号：右上角登录 / 注册（DSAPI HttpOnly Cookie），显示当前用户名并可退出
- 注册开关跟随 `/api/auth/me` 的 `registration_open`：后端关闭注册时直接禁用「注册」并说明原因
- 云端历史：登录后对话（含思考过程、附件）保存到 DSAPI，实时列表更新（SSE + 15 秒轮询兜底），支持打开、重命名、删除
- 本机历史：localStorage 最近 20 条纯文本；未登录或云端保存失败时作为兜底
- 思考过程折叠展示；服务端附件以图片缩略图 / 下载链接呈现
- 连接诊断：设置里一键检查 `/healthz`、鉴权/模型、SSE 流式与摄像头权限（截图见 DSAPI 仓库 `samples/dsapage-diagnostics.png`）
- 思源黑体正文（`@fontsource/noto-sans-sc` 中文子集，构建时指纹化，由 EdgeOne 缓存）；宋体 / 楷体标题引用辅立靶向同款 CDN，附 `local()` 与系统字体回退
- 每题预置「学习解题及知识梳理」提示词：设置里可关闭，气泡和历史保留草稿原文

---

## 1. 本地开发

要求：Node.js 22+、npm 10+（**不需要 pnpm**）。
账号与云端历史需要 DSAPI 包含 `/api/auth/*` 与 `/api/conversations*` 接口（2026-12 之后的版本）。

```bash
cd C:\Users\dahi\Documents\dsapage
npm install

# 可选：配置后端地址
copy .env.example .env
# 编辑 .env，例如：
# PUBLIC_DSAPI_BASE=http://127.0.0.1:8000

npm run dev
# http://localhost:5173
```

`npm run dev` 默认监听所有网卡，手机和电脑在同一局域网时可以用 `http://电脑IP:5173` 打开。
注意：非 HTTPS 的局域网地址不会开放 `getUserMedia`，页面会自动走系统相机降级。

常用命令：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发服务器（Vite，热更新） |
| `npm run build` | 静态构建，输出到 `build/` |
| `npm run preview` | 本地预览构建产物（Vite preview） |
| `npm run check` | `svelte-check` 类型检查 |
| `npm test` | Vitest 单元测试（提示词组合、HTML/SPA 防护、诊断逻辑、SSE 缓冲、账号、云端历史、SSE 订阅、摄像头权限） |

### 后端地址怎么填

`PUBLIC_DSAPI_BASE` 是**构建期**变量（会被内联进 JS）：

- 留空（推荐）：请求发到同源 `/api/ask`，由反向代理转发给 DSAPI。设备 Cookie 可以正常工作。
- `https://api.example.com`：请求发到 `https://api.example.com/api/ask`。跨域需要后端/网关支持 CORS + `credentials`，否则会失败。
- `/dsapi`：同源路径前缀，请求发到 `/dsapi/api/ask`。

不要在末尾带 `/api` 或 `/api/ask`。

代码里通过 `import.meta.env.PUBLIC_DSAPI_BASE` 读取；`vite.config.ts` 已设置 `envPrefix: ['VITE_', 'PUBLIC_']`，所以**没有 `.env`、也没有设置环境变量时构建同样能通过**，默认就是同源。`.env` 只是本地开发方便，不是必需品。

改完 `.env` 需要重启 `npm run dev`；部署时改环境变量后需要**重新构建**。

---

## 2. 构建

```bash
npm run build
```

正式发布用发布脚本（构建 + 校验产物 + 打包，避免把 `127.0.0.1` 之类的开发地址带上线）：

```powershell
# 同源部署（/api 由反代处理）
npm run release

# CDN + 独立 API 域
npm run release -- -Mode cdn -ApiBase https://api.example.com

# GitHub Pages（项目页再加 -BasePath /<仓库名>）
npm run release -- -Mode ghpages -ApiBase https://api.example.com -BasePath /dsapage
```

产物落在 `dist/dsapage-<mode>-<时间戳>.zip`，脚本会打印 SHA256 并校验产物里没有写死本机地址。
完整部署步骤（两套拓扑、公网加固清单、验收、回滚）见 **[docs/DEPLOY.md](docs/DEPLOY.md)**。
GitHub Pages 一条命令发布：`npm run deploy`（构建 → 同步到 `gh-pages` → 用 Neko 推送）。
想改成 push 即部署，把 [docs/pages-workflow.yml](docs/pages-workflow.yml) 复制成
`.github/workflows/pages.yml`（需要 token 有 `workflow` 权限）。
API 域名还没就绪时也能先上线：页面「设置 → 接口地址」可以现场填（存本机，按设备生效）；
但 HTTPS 页面不能调 `http://内网IP`（混合内容），内网联调请用同源构建 + 局域网托管。

构建会先自动执行 `svelte-kit sync`（`prebuild` 脚本）再跑 `vite build`；从全新检出的仓库、没有 `.env` 的环境直接构建也能通过。

产物：

```
build/
├── index.html          # SPA 入口（adapter-static fallback，空壳 + JS 挂载）
├── favicon.svg
├── robots.txt
└── _app/
    ├── env.js
    ├── version.json
    └── immutable/
        ├── assets/*.css
        ├── chunks/*.js
        ├── entry/*.js
        └── nodes/*.js
```

全部是静态文件，没有 Node SSR 依赖。`build/index.html` 也可以直接用任意静态服务器托管。

本地检查：

```bash
npm run preview
# http://localhost:4173
```

---

## 3. EdgeOne Pages（CN）部署

> 逐步清单见 **[docs/EDGEONE.md](docs/EDGEONE.md)**（导入、构建配置、域名、两种 `/api` 拓扑、验收与排障）。
> 只要一份“照着做就能上线”的总表，看 **[docs/DEPLOY.md](docs/DEPLOY.md)**。

### 3.1 导入

1. 把本项目推到 Git 仓库（GitHub / Gitee / Coding 等 EdgeOne Pages 支持的源）。
2. EdgeOne 控制台 → **Pages** → 新建项目 → 导入仓库。
3. 构建配置与仓库根目录的 [`edgeone.json`](./edgeone.json) 保持一致：
   - 安装命令：`npm install`
   - 构建命令：`npm run build`
   - 输出目录：`./build`
   - Node 版本：`22.21.1`（EdgeOne 支持的版本号；写 `22` 这类简写可能部署失败）
4. 在项目的**环境变量**里按需设置：
   - `PUBLIC_DSAPI_BASE`（留空 = 同源；跨域直连时填 `https://api.example.com`）
   - `PUBLIC_FONT_BASE`（留空 = 默认宋体/楷体 CDN；思源黑体已打包）
5. 部署完成后绑定自定义域名。EdgeOne Pages 默认提供 HTTPS，摄像头实时预览需要 HTTPS。

> `edgeone.json` 同时声明了 SPA fallback、静态资源缓存与安全响应头（`nosniff`、`Referrer-Policy`、`Permissions-Policy: camera=(self)`）。
> 不同套餐/控制台版本对构建字段的读取方式可能不同；如果导入界面没有自动识别，手动按上面的值填写即可，效果一样。

### 3.2 让 `/api` 可用（先读这段）

EdgeOne Pages 只托管静态文件，**不会自动把 `/api` 转发到 DSAPI**。官方文档明确：`edgeone.json` 的 `rewrites` 只对**静态资源**生效，不能拿来做动态 API 反代；Edge Functions 虽然能 `fetch`，但有 **1 MB 请求体上限**，图片问答会直接被拒。

所以只有两条可行路线：

**A. 前后端同源（最稳，推荐给有服务器的场景）**

用 Nginx / Caddy 把静态页和 `/api` 放在同一个域名下（本仓库配套的 `deploy/Caddyfile.dsapage` 就是），`PUBLIC_DSAPI_BASE` 留空，浏览器自动带设备 Cookie。

> 反代规则要覆盖 **整个 `/api/*`**，不能只写 `/api/ask`：现在还要用到 `/api/models`（模型下拉框）、
> `/api/auth/*`、`/api/conversations*`（云端历史与 SSE）。漏了 `/api/models` 时页面不会报错，
> 只是没有模型下拉框、全部走后端 `DEFAULT_MODEL`。

**B. EdgeOne 托管页面 + 独立 API 域名（纯 EdgeOne 场景，已验证）**

- DSAPAGE 构建时设 `PUBLIC_DSAPI_BASE=https://api.example.com`；
- DSAPI 设 `CORS_ORIGINS=https://page.example.com`（精确 Origin，不能用 `*` 配凭据）；
- 在 DSAPAGE 右上角「设置」里填一次 `API_KEY`（存 localStorage，浏览器 Bearer 调用）；
- 注意：`/api/ask` 用 Bearer Token 最稳；账号与云端历史需要跨站会话 Cookie，
  必须 HTTPS + `SameSite=None; Secure` + 精确的 `CORS_ORIGINS`，且浏览器要允许第三方 Cookie
  （Safari/Chrome 的限制可能直接拦截，详见 4.4）。这条拓扑不建议公开给不信任的人使用。

> 已在本地用「页面域 5177 + API 域 8094」实测通过 CORS 预检、Bearer 鉴权与流式回答。

### 3.3 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PUBLIC_DSAPI_BASE` | 空 | DSAPI 基地址；空 = 同源。构建期内联，改动需重新构建。 |
| `PUBLIC_FONT_BASE` | `https://s-chengdu.100tifen.com/app/fonts/` | 宋体/楷体 CDN 前缀，末尾斜杠可选；思源黑体已打包，不受影响。 |

两者都只暴露在浏览器端，不要放任何密钥。没有 `.env` 或环境变量时构建也能通过（默认同源 / 默认宋体楷体 CDN）。

> 注册开关 `AUTH_REGISTER_TOKEN` 是 **DSAPI 服务端** 的环境变量（不是 DSAPAGE 的构建变量）：
> 首个账号注册不需要它；之后注册时前端会在账号面板里让你填同一个口令。详见 4.4。

---

## 3.5 局域网自托管（uhttpd / nginx 静态托管）

不想上 CDN 时，把 `build/` 直接丢到内网机器上托管即可（静态导出，无需 Node 进程）。

```bash
# 1) 构建时把后端地址写死（构建期注入，改地址要重建）
PUBLIC_DSAPI_BASE=http://192.168.100.1:8000 npm run build

# 2) 传上去（保留 _app/ 目录结构）
scp -r build/* root@192.168.100.1:/root/dsapage/
```

OpenWrt / iStoreOS 用 uhttpd 加一个实例（与 LuCI 的 9980 并存）：

```uci
config uhttpd 'dsapage'
	option home '/root/dsapage'
	option index_page 'index.html'
	option error_page '/index.html'      # SPA 兜底：深链接也能刷新
	option rfc1918_filter '0'
	list listen_http '0.0.0.0:8080'
```

```bash
/etc/init.d/uhttpd restart
```

nginx 同理，关键是 `try_files $uri $uri/ /index.html;`。

后端要放行这个来源，否则浏览器跨域会被拦：

```env
# DSAPI 的 .env
CORS_ORIGINS=http://192.168.100.1:8080
```

自检：

```bash
curl -s http://192.168.100.1:8080/_app/env.js
# => export const env={"PUBLIC_DSAPI_BASE":"http://192.168.100.1:8000"}
```

这一行就是构建期注入的证据——如果里面是空值，说明构建时没带 `PUBLIC_DSAPI_BASE`，页面会去同源 `/api` 找后端。

> 换 IP / 换域名 / 上 HTTPS 都要**重新构建**，因为地址是写进 JS 的；不想重建就用同源反代（把 `/api` 转到 DSAPI）。

## 4. 与 DSAPI 的接口约定

前端向 `${PUBLIC_DSAPI_BASE}/api/ask?stream=1` 发 `POST multipart/form-data`：

| 字段 | 值 |
| --- | --- |
| `prompt` | 实际发送文本。开关开启时自动补「学习解题及知识梳理」提示词；仅有图片且开关关闭时为空（DSAPI 不再补默认提示词） |
| `images` | 0–5 个图片文件（字段名 `images`） |
| `output` | 固定 `text` |
| `deepthink` | `true` / `false` |
| `search` | `true` / `false` |
| `model` | 选中的后端 id（`deepseek-web` / `claude-http` …）。目录没读到时不发这个字段，由后端用自己的 `DEFAULT_MODEL` |
| `include_thinking` | `true` / `false`，来自设置里的「显示思考过程」；不发时由后端 `INCLUDE_THINKING` 决定 |

请求头：

```
Accept: text/event-stream
Authorization: Bearer <可选，仅在设置里填了令牌时>
```

并且始终带 `credentials: 'include'`（同源设备 Cookie）。

### 4.1 流式响应（SSE）

`Content-Type: text/event-stream` 时按标准 SSE 解析：

```
event: delta
data: {"text":"你"}

event: thinking
data: {"text":"先分析题目…"}

event: done
data: {"text":"完整文本（可选）","thinking":"完整思考过程","model":"deepseek-reasoner","images":["base64…"],"attachments":[{"name":"a.png","mime_type":"image/png","size":123,"data":"base64…"}]}

event: error
data: {"error":"错误信息"}
```

- `delta` 会增量追加；约 60ms 合并一次渲染，避免每个 token 都跑一遍 Markdown。
- `thinking` 会增量累积，在回答卡片的「思考过程」折叠块里显示；`done.thinking` 是权威全文。
- `done` 里的 `text` 是**权威全文**：只要非空就以它为准，修正网页后端公式/表格重渲染造成的流式截断。
- `done` 里的 `thinking` / `model` / `attachments` 会用于云端历史；没有这些字段时按空处理。
- 流提前断开但没有 `done` 时，保留已经收到的文字并正常收尾。
- 未命名的 `message` 事件也会当作 delta 处理；数据不是 JSON 时直接当纯文本。

### 4.1.1 模型选择（`GET /api/models`）

现在的 DSAPI 有 8 个后端，是否可用取决于服务端配置（有没有登录态、密钥、浏览器）：

| 后端 id | 需要 |
| --- | --- |
| `deepseek-web` | Chromium + DeepSeek 登录态 |
| `claude-web` | Chromium + claude.ai sessionKey |
| `claude-http` | 只要 claude.ai sessionKey（纯 HTTP） |
| `deepseek-http` | 只要 DeepSeek 网页版 token（纯 HTTP，自带 PoW） |
| `claude-expert` | `ANTHROPIC_API_KEY` |
| `glm-guest` | `GLM_API_KEY` |
| `deepseek-api` | `DEEPSEEK_API_KEY` |
| `harness` | `HARNESS_ENABLED` + dsh |

- 输入框左下角的下拉框来自 `GET /api/models`（`src/lib/models.ts`）：列出全部后端，
  不可用的会标「（未就绪）」，并在下方写明原因（例如 `BROWSER_MODE=off`、账号池为空）。
- 选择的模型存在 localStorage（`dsapage.model.v1`）。用户没选过时优先落到**当前可用**的后端，
  而不是盲从后端的 `default_model`（默认模型可能正好没配置）。
- 该接口需要鉴权（设备 Cookie / Bearer / 账号会话）。读不到时选择器自动隐藏，
  请求也不带 `model`，行为和旧版完全一致。
- 选中模型 `supports_images=false` 时，「添加图片」「拍一张」与拖拽/粘贴都会被拦下并说明原因；
  模型不支持图片时 DSAPI 也会返回 400，前端只多做一层预防。
- 后端的英文/技术性错误（如 `claude-http has no usable account`、`BROWSER_MODE=off`）
  会被 `describeAskError()` 翻成「下一步做什么」，同时保留原文尾部便于排查。
- 选中的模型不可用时**仍然放行**（可能刚在控制台配好账号）：发送前提示原因，失败时再显示后端的具体错误。
- 云端对话会存 `model`：历史列表显示模型徽章，打开旧对话时自动切回它当时用的后端继续问。
- 连接诊断复用同一份目录（`modelChecks()`）：汇总「几个后端 / 几个可用」，并把每个未就绪后端的原因
  逐条列出；「测试流式」用当前选中的模型真发一次，结论与真实发送一致（截图见 DSAPI 仓库
  `samples/dsapage-diagnostics-models.png`）。

### 4.1.2 任务侧栏与查题链路

每个问题在页面上就是一个「任务」，数据在 `src/lib/tasks.ts`（纯函数，带单测）：

| 状态 | 含义 |
| --- | --- |
| `queued` | 已提交，还没收到第一段内容（云端落库也在这段时间里并行进行） |
| `streaming` | 收到第一段 `delta` / `thinking` / `replace`，侧栏开始走秒 |
| `done` | 收到 `done` 且没有中断 |
| `failed` | 收到 `error`，或 HTTP / 网络失败（卡片上可直接重试） |
| `stopped` | 用户点了「停止生成」，已收到的内容保留 |

- **只在内存里**：刷新页面后流已经断了，把“生成中”持久化只会得到假状态；真正的历史仍由云端对话负责。
- 任务是「一次请求」，不是「一个对话」——一个对话里可以有多条任务，所以任务只记 `conversationId` + 消息 id 做索引。
- 点卡片：把对应的回答滚到视野中间（`stick` 置 false，不会被自动滚底打断）；任务属于别的云端对话时提示去「历史」打开。
- 重试：复用原模型（若目录里还有）+ 原文重发一次，生成新任务；图片无法复用，会明确提示重新添加。
- 布局：≥1040px 常驻左侧 268px 栏；窄屏变成右侧抽屉，由顶栏「任务 N」按钮打开，带遮罩，选中后自动收起。

**查题链路效率**：原先「创建对话 → 写用户消息（含图片 base64）→ 才开始提问」串行，多等 1~2 个 RTT。
现在提问先发出，云端落库在后台跑，收尾写回答前才 `await` 落库结果。实测同一次提问（本机临时 DSAPI）：

```
POST /api/conversations                  start 51482ms  dur 15ms
POST /api/ask?stream=1                   start 51483ms  dur 1836ms   ← 1ms 后就开始提问
POST /api/conversations/{id}/messages    start 51558ms              ← 用户消息并行落库
```

“用户消息不丢”的保证仍然成立：落库失败照样回退本机历史；回答要写云端必须先等用户消息落地
（`userStored` + `conversationId`），不会写出孤儿回答；中止时已收到的内容照常保存。

### 4.2 非流式回退

如果后端（或网关）返回 `application/json`，读取 `{ "text": "...", "images": ["base64…"], "thinking": "...", "attachments": [...] }`，一次性渲染。
`text/plain` 等其他文本类型会把整个响应体当作回答；但如果响应是 `text/html`（或正文以 `<!doctype html>` / `<html>` 开头），前端会判定为 SPA 重写/反代错误并给出明确提示，不会把 `index.html` 当回答显示。

### 4.3 鉴权

- 同源 + 设备 Cookie：浏览器自动携带，前端无需配置。
- Bearer Token：右上角「设置」→ 填 `API_KEY` → 保存。
  Token 存在 localStorage（`dsapage.token.v1`），请求时加 `Authorization` 头。
- 401 时回答区会给出可操作提示，并引导打开设置。
- 账号会话：登录成功后 DSAPI 下发 **HttpOnly** Cookie `dsapi_session`；前端只带
  `credentials: 'include'`，**读不到、也不保存** 会话 token。账号接口与云端历史见下一节。

### 4.4 账号与云端历史

#### 账号

- 右上角「登录 / 注册」打开账号面板；登录后按钮显示用户名，副标题会显示云端同步状态。
- `src/lib/auth.ts` 封装 `me() / login() / register() / logout()`，全部 `credentials: 'include'`。
- 注册规则由 DSAPI 决定：
  - `GET /api/auth/me` 现在**未登录也会返回 `registration_open`**：`false` 时账号面板的「注册」
    直接禁用并说明原因，不会让用户白填一遍再吃 403；
  - **第一个账号**可以直接注册；之后注册需要在 DSAPI 配置 `AUTH_REGISTER_TOKEN`，
    并在账号面板「有注册口令？」里填写同一个值；
  - 旧版后端不返回这个字段（`null`）时照旧允许尝试注册。
- 登录成功后前端会再调用一次 `me()` 验证浏览器确实保存了 Cookie；如果跨站 Cookie 被拦截，会直接提示 SameSite / Secure / CORS 配置问题，而不是假装登录成功。
- 退出登录调用 `POST /api/auth/logout`，服务器会话和本机云端同步状态都会结束；本机 localStorage 历史不动。

#### 云端对话接口

登录后（`me().authenticated === true`）前端使用以下接口，全部要求账号会话：

| 接口 | 用途 |
| --- | --- |
| `GET /api/conversations?limit=100` | 云端列表（标题、时间、消息数、最后一条预览） |
| `POST /api/conversations` | 第一条消息前按用户草稿创建对话（标题取原文前 40 字） |
| `GET /api/conversations/{id}` | 打开对话，取回消息、`thinking`、附件元数据 |
| `POST /api/conversations/{id}/messages` | 立即保存用户消息；回答结束后保存 assistant 消息 |
| `PATCH /api/conversations/{id}` | 重命名 |
| `DELETE /api/conversations/{id}` | 删除 |
| `GET /api/conversations/events` | SSE：`ready` + `conversation`（或 `{deleted:true}`） |
| `GET /api/conversations/{id}/attachments/{name}` | 附件下载 / 图片缩略图 |

发送流程（登录时）：

1. 首条消息用**用户草稿原文**创建对话，标题取原文前 40 字；学习提示词只拼给模型，**不写进云端消息**。
2. 用户消息（原文 + 图片 base64）先 POST，成功后才开始流式提问。
3. 流结束后 POST assistant 消息：`text` + `thinking` + `model` + 可保存的附件（base64）。
4. 若发送/流式失败但已经收到非空文字，会把已收到的部分连同 `（生成中断：…）` 标记一起保存；空 assistant 消息不会写入。
5. 云端任一步失败都会回退到本机 localStorage 历史，避免内容丢失。

#### 实时列表与轮询

`src/lib/cloud.ts` 用 `fetch` + `ReadableStream` 手工解析 SSE（`EventSource` 无法跨域携带 Cookie）：

- 连接成功：`event: ready`，之后每次列表变化收到 `event: conversation` 摘要；当前页面据此增量更新列表。
- 断开 / 5xx：指数退避重连（1s → 2s → … 上限 30s），同时每 **15 秒** 调一次完整列表兜底。
- 页面 `visibilityState === 'hidden'`：主动断开并停止轮询；回到前台立即重连，并在 `ready` 后补一次完整列表，追平后台期间的增删改。
- 401/403：停止重连，页面提示重新登录。

未登录时不会创建任何云端请求，历史面板仍然只显示本机 localStorage 记录；不会自动迁移旧历史。

#### 跨域 Cookie / CORS 要求

拓扑 B（页面在 EdgeOne，API 在另一个域名）想使用账号与云端历史，必须同时满足：

| 要求 | 说明 |
| --- | --- |
| HTTPS | 跨站 Cookie 必须是 `Secure`；DSAPI 只在 TLS 或 `X-Forwarded-Proto: https` 时下发 `Secure`。 |
| `SameSite=None` | DSAPI 检测到 `Origin` 与 `Host` 不同且连接安全时，会把 `dsapi_session` 设为 `SameSite=None; Secure`。 |
| `CORS_ORIGINS` | 必须精确等于页面 Origin（含协议，无路径），不能用 `*`。 |
| `Access-Control-Allow-Credentials` | DSAPI 已返回 `true`；前端所有账号/历史请求都带 `credentials: 'include'`。 |
| 浏览器允许第三方 Cookie | Safari/iOS 的 ITP、Chrome 的第三方 Cookie 限制可能直接拦截跨站 Cookie。被拦截时前端会提示，最稳妥仍是拓扑 A（同源反代）。 |

> 新版 DSAPI 的 `Access-Control-Allow-Methods` 已包含 `GET, POST, PUT, PATCH, DELETE, OPTIONS`；
> 若跨域重命名/删除仍被预检拒绝，先确认 API 版本与 `CORS_ORIGINS` 是否精确，再检查反代是否吞掉了 `OPTIONS`。

### 4.5 后端注意

- SSE 场景请关闭反向代理缓冲（Nginx `proxy_buffering off`）。
- `images` 最多 5 张；前端已压缩，但后端仍会按 `IMAGES_MAX` / `MAX_UPLOAD_MB` 校验。
- DSAPI 支持 `/api/ask?stream=1` 的 SSE；若网关缓冲或后端版本较旧返回 JSON，前端会自动回退，无需改代码。

### 4.6 学习提示词

- 文案常量：`STUDY_PROMPT`（`src/lib/constants.ts`），设置键：`dsapage.studyprompt.v1`，默认开启。
- 设置面板「每题预置学习提示词」可关闭；初始加载和每次发送后，输入框都会预填提示词。
- 发送时由纯函数 `composePrompt()`（`src/lib/prompt.ts`）组合：
  - 开关关闭：原样发送草稿；
  - 开关开启且草稿已以提示词开头：不重复添加；
  - 开关开启且草稿为空（纯图片）：只发送提示词；
  - 其余情况：`STUDY_PROMPT + "\n\n" + 草稿`。
- 聊天气泡和历史记录只保存用户草稿原文，不显示发送时注入的前缀。

---

## 5. 摄像头 / QQ 内置浏览器

### 5.1 两条路径

1. **实时预览**：`window.isSecureContext` 为真且存在 `navigator.mediaDevices.getUserMedia` 时，点「拍一张」打开全屏取景框，按快门抓帧。支持前后摄像头切换。
2. **自动降级**：以下情况不打开预览，直接触发 `<input type="file" accept="image/*" capture="environment">`：
   - 非 HTTPS（非 localhost）；
   - 浏览器没有 `mediaDevices`；
   - `getUserMedia` 被拒绝 / 没有摄像头 / 被占用 / 超时。
     这种情况下摄像头面板会显示具体原因，并自动尝试打开系统相机；若浏览器拦截了自动触发，面板上还有「用系统相机」「重试」按钮。

在 QQ / 微信 WebView 里，`capture="environment"` 会直接调起系统相机；拍完回到页面后，图片会压缩、加入附件并**自动发送**（输入框里已有的文字会一起发送）。

### 5.2 压缩

- 摄像头抓帧：Canvas 缩放，长边 ≤1920，`image/jpeg` 质量 0.92；前置摄像头会水平翻转，和预览一致。
- 相册选择的图片：jpg/png/webp/gif 且 ≤2.5MB、≤2048px 时原样上传；否则按同样参数重编码为 JPEG（GIF 会变成静态 JPEG）。
- HEIC / BMP / AVIF 等会尝试解码后转 JPEG；浏览器解不了时会提示换图。

### 5.3 测试清单

- [ ] 手机浏览器用 **HTTPS** 打开 → 点「拍一张」→ 允许摄像头 → 有预览 → 快门 → 使用照片 → 自动发送。
- [ ] 用 `http://局域网IP:5173` 打开 → 点「拍一张」→ 直接弹系统相机 / 文件选择。
- [ ] QQ 内置浏览器：同样的降级路径；若系统相机也打不开，用输入框左侧的「图片」按钮从相册选。
- [ ] 拒绝摄像头权限 → 面板有原因和「用系统相机」按钮。
- [ ] 拍完的照片在回答里作为用户附件显示，后端能收到 `images`。

> 摄像头 API 只在**安全上下文**可用：`https://` 或 `http://localhost`。
> EdgeOne Pages 默认 HTTPS；本地调试请用 localhost，或用手机 HTTPS 隧道。

---

## 6. 字体

### 6.1 正文：思源黑体（SourceHanSans）

- 依赖 `@fontsource/noto-sans-sc`，只引用 `chinese-simplified` 子集的 woff2（400/500/700），不引用全量 subset，也不 `@import` 包内 CSS（包内 CSS 还会带一份 woff，体积更大）。
- `src/lib/fonts.css` 里的 `@font-face` 族名为 `SourceHanSans`，先尝试 `local("Source Han Sans SC")` / `local("Noto Sans SC")` 等本地字体，再使用打包文件；`font-display: swap`。
- Vite 把 woff2 指纹化到 `build/_app/immutable/assets/`，和 JS/CSS 一样由 EdgeOne Pages 的 `/_app/immutable/*` immutable 缓存头缓存，不经过第三方字体 CDN。
- `src/app.css` 的 `--font-hei` 应用到 `body`、Markdown 回答和输入框；标题/引用仍用 `--font-kai`（楷体），`--font-song` 保留给宋体场景。
- 构建产物中三个字重合计约 3.3 MB；浏览器只会为实际用到的字重下载，缓存命中后不再请求。

### 6.2 标题 / 引用：宋体、楷体

与「辅立靶向」App 同款，`src/lib/fonts.css` 里 `@font-face` 引用：

- `${PUBLIC_FONT_BASE}SimSun.ttc`
- `${PUBLIC_FONT_BASE}SimKai.ttf`

每个 `@font-face` 都先尝试 `local("SimSun")` / `local("宋体")` / `local("KaiTi")` / `local("楷体")` 等本地字体，再回退 CDN；CDN 不可用时使用系统字体栈。
`PUBLIC_FONT_BASE` 在构建时由 Vite 插件替换进 CSS，默认 `https://s-chengdu.100tifen.com/app/fonts/`，换 CDN 只需改环境变量并重新构建。
字体请求跨域，CDN 需要允许 `Access-Control-Allow-Origin`，否则浏览器会回退到本地/系统字体（不影响功能）。

---

## 7. 安全说明

- **XSS**：Markdown 由 `marked` 解析后，整段 HTML 交给 DOMPurify 按白名单清洗，再在清洗后的 DOM 上补 `target` / `rel` / `loading`。
  没有「先拼 HTML 再转义」的路径。脚本、事件属性、`javascript:` 链接、`<iframe>`、`<form>`、内联样式都会被移除。
- **链接**：外链强制 `target="_blank"` + `rel="noopener noreferrer nofollow"`。
- **令牌**：静态站点里的 Token 对所有访问者可见。仅在自己的可信设备上使用；公开部署请用同源反代 + 设备 Cookie，或加登录层。
- **账号**：登录密码只在提交时发给 DSAPI，前端不写入 localStorage / sessionStorage，也不打日志；会话是 HttpOnly Cookie，页面 JS 读不到。退出登录会调用后端删除会话。
- **云端内容**：登录后问题和回答（含思考过程、图片 base64）会保存到 DSAPI 的账号目录，跨设备可见。共用设备请及时退出登录。
- **图片**：只接受图片 MIME / 扩展名，客户端会重新编码大图；渲染附件使用本地 `blob:` URL。
- **边缘响应头**：见 `edgeone.json`（`nosniff`、`Referrer-Policy`、`Permissions-Policy`）。
  如需更严格的 CSP，可自行加 `font-src` / `img-src` / `connect-src`：思源黑体是同源资源，宋体/楷体 CDN 和 API 域名需要额外放行。

---

## 8. 目录结构

```
dsapage/
├── edgeone.json              # EdgeOne Pages 构建配置 + 缓存/安全响应头
├── package.json
├── svelte.config.js          # adapter-static，SPA fallback
├── vite.config.js            # 字体基地址注入（PUBLIC_FONT_BASE）
├── tsconfig.json
├── .env.example
├── README.md
├── static/
│   ├── favicon.svg
│   └── robots.txt
└── src/
    ├── app.html              # viewport / theme-color / 移动端 meta
    ├── app.css               # 设计变量、Markdown 样式、全局重置
    ├── lib/
    │   ├── api.ts            # fetch + SSE 解析 + JSON 回退 + 错误映射 + requestJson
    │   ├── auth.ts           # 账号 me/login/register/logout（Cookie）
    │   ├── cloud.ts          # 云端对话 API + SSE 订阅（退避/轮询/可见性）
    │   ├── camera.ts         # 能力检测、错误翻译、抓帧
    │   ├── image.ts          # 解码 / 压缩 / 附件
    │   ├── markdown.ts       # marked + DOMPurify
    │   ├── history.ts        # localStorage 最近 20 条
    │   ├── constants.ts
    │   ├── types.ts
    │   ├── utils.ts          # 复制、时间格式化
    │   ├── fonts.css         # 思源黑体（打包）+ 宋体/楷体（CDN）
    │   ├── prompt.ts         # 学习提示词组合 + 开关读写
    │   ├── models.ts         # GET /api/models 目录、选择/记忆、能力与错误翻译
    │   ├── tasks.ts          # 任务状态机（queued/streaming/done/failed/stopped）+ 展示辅助
    │   ├── api.test.ts / auth.test.ts / cloud.test.ts / diagnostics.test.ts / models.test.ts / prompt.test.ts / tasks.test.ts
    │   └── components/
    │       ├── AccountSheet.svelte
    │       ├── Composer.svelte
    │       ├── CameraSheet.svelte
    │       ├── Message.svelte
    │       ├── MarkdownView.svelte
    │       ├── HistorySheet.svelte
    │       ├── SettingsSheet.svelte
    │       ├── TaskSidebar.svelte   # 任务侧栏（桌面常驻 / 窄屏抽屉）
    │       ├── Sheet.svelte
    │       └── Icon.svelte
    └── routes/
        ├── +layout.ts        # prerender = true, ssr = false
        ├── +layout.svelte
        └── +page.svelte      # 聊天主页面
```

---

## 9. 排错

| 现象 | 检查 |
| --- | --- |
| 发送后提示「连不上后端」 | `PUBLIC_DSAPI_BASE` 是否正确、构建后是否生效；反向代理是否可达；跨域是否被浏览器拦截（看 Console）。 |
| 401 | 同源：后端是否下发了设备 Cookie（`WEBUI_AUTO_KEY` / 配对流程）；跨域：在「设置」填 Bearer Token。 |
| 登录后仍提示未登录 / 反复要求登录 | 浏览器拦截了会话 Cookie。跨域必须是 HTTPS + `SameSite=None; Secure`，`CORS_ORIGINS` 精确匹配页面 Origin；Safari/Chrome 的第三方 Cookie 限制也可能直接拦截，改用同源反代最稳。 |
| 云端历史列表不自动更新 | 打开「历史 → 云端」看状态：实时同步 / 轮询 / 异常。SSE 被代理缓冲时会在 15 秒内轮询兜底；检查 Nginx `proxy_buffering off`。 |
| 跨域时重命名 / 删除失败 | 当前 DSAPI 的 `Access-Control-Allow-Methods` 已含 `PATCH, DELETE`；仍失败就查 API 版本、`CORS_ORIGINS` 是否精确匹配、反代是否吞掉 `OPTIONS`。 |
| 云端历史是空的，但本机历史有内容 | 旧的本机记录不会自动上传；从登录后的第一条消息开始写入云端。 |
| 思考过程不显示 | 设置里「显示思考过程」是否关着；后端是否发送 `event: thinking` / `done.thinking`（网页后端还需要 `include_thinking=true`）。 |
| 左下角没有模型下拉框 | `GET /api/models` 需要鉴权：未登录或未配设备 Cookie / Bearer 时读不到，选择器会隐藏，请求走后端 `DEFAULT_MODEL`。 |
| 模型标「（未就绪）」 | 看下拉框下方的原因：`BROWSER_MODE=off`、账号池为空、缺密钥等，在 DSAPI 控制台补齐后再点设置里的「重新读取模型目录」。 |
| 提示「该模型当前没有可用账号」 | 该后端没有可用的上游账号（如 `claude-http` 的 sessionKey）。换模型，或在 DSAPI 控制台加账号。 |
| 侧栏里没有任务 | 任务只在内存里：刷新页面后会清空，历史请看「历史」；未登录时同样不写云端。 |
| 侧栏任务一直是「生成中」 | 流被代理缓冲或后端卡住；点「停止生成」收尾，任务会转成「已停止」并可重试。 |
| 429 / 503 | DSAPI 队列已满或正在清空；等前一个任务结束再发。 |
| 图片发送失败 413 | 后端 `MAX_UPLOAD_MB` 太小，或一次选了太多大图（最多 5 张）。 |
| 没有流式效果 | 检查反向代理是否关闭缓冲；若后端仍返回 JSON，前端会自动回退成一次性渲染（功能不受影响）。 |
| 摄像头没有预览 | 页面不是 HTTPS；或 QQ/微信 WebView 限制。会自动降级到系统相机。 |
| 回答里出现 HTML / 设置显示「已连通」但发不出消息 | EdgeOne SPA 重写把 `/api/*` 落回 `index.html`，或 `/api` 未反代。前端现在会报「返回的是 HTML 页面」；检查 `edgeone.json` 与反代规则。 |
| 字体没变 | 正文先检查 `build/_app/immutable/assets/*.woff2` 是否部署成功；标题/宋体检查字体 CDN 是否可达、是否允许跨域。本地已安装思源黑体/宋体/楷体时优先用本地的。 |
| 部署后还是旧页面 | `index.html` 设了 `no-cache`；确认 CDN 已刷新，或重新部署。 |

---

## 10. 还需要提供

- 腾讯云 EdgeOne Pages 账号 / 项目空间，以及要绑定的域名；
- DSAPI 的对外域名（或同源 `/api` 的反代方案）；
- 如果跨域直连：DSAPI 网关的 CORS 配置，或一个可用的 Bearer Token；
- `PUBLIC_FONT_BASE` 是否需要换成自己的字体 CDN。
