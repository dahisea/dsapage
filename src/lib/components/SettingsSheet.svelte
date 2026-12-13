<script lang="ts">
	import {
		API_BASE,
		fetchConfig,
		getApiBaseOverride,
		getToken,
		setApiBaseOverride,
		setToken
	} from '$lib/api';
	import { saveStudyPromptEnabled } from '$lib/prompt';
	import DiagnosticsSheet from './DiagnosticsSheet.svelte';
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';

	let {
		onclose,
		studyPrompt = true,
		onStudyPromptChange,
		includeThinking = true,
		onIncludeThinkingChange,
		modelCount = 0,
		availableModelCount = 0,
		onRefreshModels,
		onApiBaseChange
	}: {
		onclose: () => void;
		studyPrompt?: boolean;
		onStudyPromptChange?: (enabled: boolean) => void;
		includeThinking?: boolean;
		onIncludeThinkingChange?: (enabled: boolean) => void;
		/** 模型目录里一共有多少个后端、其中多少个当前可用。 */
		modelCount?: number;
		availableModelCount?: number;
		onRefreshModels?: () => void;
		/** 改了 API 地址之后让页面重新读模型目录。 */
		onApiBaseChange?: (base: string) => void;
	} = $props();

	let token = $state(getToken());
	let apiBase = $state(getApiBaseOverride());
	let reveal = $state(false);
	let saved = $state(false);
	let testing = $state(false);
	let testResult = $state<{ ok: boolean; detail: string } | null>(null);
	let showDiagnostics = $state(false);

	/** 实际生效地址：本机覆盖 → 构建期默认 → 同源。 */
	let endpoint = $derived(apiBase || API_BASE || '同源（当前域名下的 /api）');
	let buildBase = $derived(API_BASE || '（构建时留空 = 同源）');

	function save(): void {
		setToken(token);
		const applied = setApiBaseOverride(apiBase);
		apiBase = applied;
		onApiBaseChange?.(applied);
		saved = true;
		setTimeout(() => (saved = false), 1800);
	}

	async function saveAndTest(): Promise<void> {
		setToken(token);
		const applied = setApiBaseOverride(apiBase);
		apiBase = applied;
		onApiBaseChange?.(applied);
		testing = true;
		testResult = null;
		try {
			const result = await fetchConfig();
			testResult = { ok: result.ok, detail: result.detail };
		} finally {
			testing = false;
		}
	}

	function forget(): void {
		token = '';
		setToken('');
		saved = true;
		setTimeout(() => (saved = false), 1800);
	}

	function toggleStudyPrompt(): void {
		const next = !studyPrompt;
		saveStudyPromptEnabled(next);
		onStudyPromptChange?.(next);
	}

	function toggleIncludeThinking(): void {
		onIncludeThinkingChange?.(!includeThinking);
	}
</script>

{#if showDiagnostics}
	<DiagnosticsSheet onclose={() => (showDiagnostics = false)} />
{:else}
	<Sheet
		title="连接设置"
		subtitle="静态托管（GitHub Pages 等）不能反代 /api，在这里填一次 API 地址即可，无需重新部署"
		{onclose}
	>
	<section class="block">
		<h3>接口地址</h3>
		<code class="endpoint">{endpoint}</code>
		<div class="token-row">
			<input
				type="url"
				bind:value={apiBase}
				placeholder={buildBase}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				inputmode="url"
				aria-label="DSAPI 地址（本机覆盖）"
			/>
			{#if apiBase}
				<button type="button" class="reveal" onclick={() => (apiBase = '')}>用默认</button>
			{/if}
		</div>
		<p class="help">
			填 <code>https://api.你的域</code> 这样的绝对地址，保存在本机浏览器（不会写进公开的页面）。
			构建期默认值是 <code>{buildBase}</code>；留空即使用它。
			{#if apiBase}
				当前请求会发到 <code>{apiBase}/api/ask</code>，后端需要允许
				<code>CORS_ORIGINS=https://{typeof location !== 'undefined' ? location.host : '本页域名'}</code>
				并允许携带凭据。
			{:else}
				当前请求发到本站的 <code>/api/ask</code>（同源反代模式）。
			{/if}
		</p>
	</section>

	<section class="block">
		<h3>访问令牌（可选）</h3>
		<p class="help">
			同源反代时通常不用填：后端会给浏览器下发设备 Cookie。跨域访问、或后端关闭了自动配对时，
			可以填 DSAPI 的 <code>API_KEY</code>，请求会带上 <code>Authorization: Bearer</code>。
		</p>
		<div class="token-row">
			<input
				type={reveal ? 'text' : 'password'}
				bind:value={token}
				placeholder="留空表示不使用 Bearer Token"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				aria-label="DSAPI 访问令牌"
			/>
			<button type="button" class="reveal" onclick={() => (reveal = !reveal)}>
				{reveal ? '隐藏' : '显示'}
			</button>
		</div>
		<div class="token-actions">
			<button type="button" class="primary" onclick={saveAndTest} disabled={testing}>
				<Icon name="refresh" size={15} />
				{testing ? '正在测试…' : '保存并测试连接'}
			</button>
			{#if token}
				<button type="button" class="ghost" onclick={forget}>清除令牌</button>
			{/if}
			{#if saved}<span class="saved">已保存到本机</span>{/if}
		</div>

		{#if testResult}
			<div class="test" class:ok={testResult.ok} class:bad={!testResult.ok} role="status">
				<Icon name={testResult.ok ? 'check' : 'alert'} size={16} />
				<p>{testResult.detail}</p>
			</div>
		{/if}
	</section>

	<section class="block">
		<h3>每题预置学习提示词</h3>
		<p class="help">
			新问题会自动在输入框里填入「学习解题及知识梳理」提示词。发送时如果草稿里没有这句话，
			会自动补在最前面；聊天气泡和历史记录保存的仍是你编辑后的原文。
		</p>
		<button
			type="button"
			class="switch-row"
			role="switch"
			aria-checked={studyPrompt}
			onclick={toggleStudyPrompt}
		>
			<span class="switch" class:on={studyPrompt} aria-hidden="true"><span></span></span>
			<span class="switch-label">
				每题预置学习提示词
				<b class="switch-state">{studyPrompt ? '已开启' : '已关闭'}</b>
			</span>
		</button>
	</section>

	<section class="block">
		<h3>模型与思考过程</h3>
		<p class="help">
			输入框左下角可以选择用哪个后端回答（{modelCount > 0
				? `${modelCount} 个后端，当前 ${availableModelCount} 个可用`
				: '还没读到模型目录，正在用后端默认模型'}）。不可用的后端会写明原因，
			例如没有账号、没配密钥、或后端设了 BROWSER_MODE=off。
		</p>
		<button type="button" class="ghost diag-open" onclick={() => onRefreshModels?.()}>
			<Icon name="refresh" size={15} />
			重新读取模型目录
		</button>
		<button
			type="button"
			class="switch-row"
			role="switch"
			aria-checked={includeThinking}
			onclick={toggleIncludeThinking}
		>
			<span class="switch" class:on={includeThinking} aria-hidden="true"><span></span></span>
			<span class="switch-label">
				显示思考过程
				<b class="switch-state">{includeThinking ? '已开启' : '已关闭'}</b>
			</span>
		</button>
		<p class="help">
			开启后请求会带 <code>include_thinking=true</code>，后端能把思考过程单独给出来时，
			回答里会出现可折叠的「思考过程」，正文不受影响。关掉则不再请求，也收起已保存的思考块。
		</p>
	</section>

	<section class="block">
		<h3>连接诊断</h3>
		<p class="help">
			部署到 EdgeOne / 手机上后如果发不出消息，逐层检查：后端是否可达、鉴权是否通过、
			SSE 是否被代理缓冲、摄像头权限是否被拒。
		</p>
		<button type="button" class="ghost diag-open" onclick={() => (showDiagnostics = true)}>
			<Icon name="alert" size={15} />
			打开诊断
		</button>
	</section>

	<section class="block warn-block">
		<h3>安全提醒</h3>
		<p class="help">
			这是纯静态前端，任何写进浏览器里的令牌都能被页面使用者看到。只把自己的 API_KEY
			填在可信设备上；公开部署时请使用同源反代 + 设备 Cookie，或加一层登录保护。
		</p>
	</section>

	{#snippet footer()}
		<div class="foot-row">
			<button type="button" class="ghost" onclick={onclose}>关闭</button>
			<button type="button" class="primary" onclick={save}>保存</button>
		</div>
	{/snippet}
	</Sheet>
{/if}

<style>
	.block {
		padding: 0 0 16px;
		margin-bottom: 16px;
		border-bottom: 1px solid var(--line);
	}

	.block:last-of-type {
		border-bottom: 0;
		margin-bottom: 0;
		padding-bottom: 4px;
	}

	h3 {
		margin: 0 0 7px;
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--ink-soft);
	}

	.help {
		margin: 7px 0 0;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.7;
		color: var(--ink-mute);
	}

	code {
		font-family: var(--font-mono);
		font-size: 0.92em;
		background: rgba(47, 107, 95, 0.07);
		border-radius: 4px;
		padding: 1px 4px;
		overflow-wrap: anywhere;
	}

	.endpoint {
		display: block;
		padding: 9px 11px;
		border-radius: 9px;
		border: 1px solid var(--line);
		background: var(--card);
		font-size: 12px;
		line-height: 1.6;
		color: var(--ink-soft);
	}

	.token-row {
		display: flex;
		gap: 6px;
		margin-top: 8px;
	}

	.token-row input {
		flex: 1;
		min-width: 0;
		height: 40px;
		border: 1px solid var(--line-strong);
		border-radius: 9px;
		background: var(--card);
		padding: 0 11px;
		font-family: var(--font-mono);
		font-size: 13px;
	}

	.token-row input:focus {
		outline: none;
		border-color: var(--accent);
		box-shadow: 0 0 0 3px rgba(47, 107, 95, 0.1);
	}

	.reveal {
		flex: none;
		height: 40px;
		padding: 0 11px;
		border: 1px solid var(--line);
		border-radius: 9px;
		background: transparent;
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--ink-soft);
	}

	.token-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 9px;
	}

	.primary,
	.ghost {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 36px;
		padding: 0 13px;
		border-radius: 9px;
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 600;
		border: 1px solid transparent;
	}

	.primary {
		background: var(--accent);
		color: #fbf7ec;
	}

	.primary:hover:not(:disabled) {
		background: var(--accent-deep);
	}

	.primary:disabled {
		opacity: 0.55;
	}

	.ghost {
		background: transparent;
		border-color: var(--line-strong);
		color: var(--ink-soft);
	}

	.ghost:hover {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.saved {
		font-family: var(--font-ui);
		font-size: 11.5px;
		color: var(--accent-deep);
	}

	.test {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		margin-top: 10px;
		padding: 8px 10px;
		border-radius: 9px;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.6;
	}

	.test.ok {
		background: var(--accent-soft);
		color: var(--accent-deep);
		border: 1px solid var(--accent-line);
	}

	.test.bad {
		background: var(--cinnabar-soft);
		color: #8e3422;
		border: 1px solid rgba(178, 69, 47, 0.22);
	}

	.test p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.test :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.warn-block h3 {
		color: var(--cinnabar);
	}

	.diag-open {
		margin-top: 9px;
	}

	.switch-row {
		display: flex;
		align-items: center;
		gap: 9px;
		margin-top: 10px;
		padding: 0;
		border: 0;
		background: transparent;
		-webkit-tap-highlight-color: transparent;
	}

	.switch {
		position: relative;
		width: 38px;
		height: 22px;
		flex: none;
		border-radius: 999px;
		background: rgba(60, 50, 35, 0.17);
		transition: background 0.16s ease;
	}

	.switch > span {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #fffdf8;
		box-shadow: 0 1px 3px rgba(45, 36, 22, 0.28);
		transition: transform 0.16s ease;
	}

	.switch.on {
		background: var(--accent);
	}

	.switch.on > span {
		transform: translateX(16px);
	}

	.switch-label {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		font-family: var(--font-ui);
		font-size: 12.5px;
		color: var(--ink-soft);
	}

	.switch-state {
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 400;
		color: var(--ink-mute);
	}

	.foot-row {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
