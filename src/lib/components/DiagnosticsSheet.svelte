<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		authMode,
		checkBackend,
		checkCamera,
		checkStreaming,
		endpointLabel,
		type CheckResult
	} from '$lib/diagnostics';
	import { loadSelectedModel } from '$lib/models';
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';

	let { onclose }: { onclose: () => void } = $props();

	let backend = $state<CheckResult[]>([]);
	let backendRunning = $state(false);
	let stream = $state<CheckResult | null>(null);
	let streamRunning = $state(false);
	let camera = $state<CheckResult | null>(null);
	let cameraRunning = $state(false);

	/** 诊断和真实发送用同一个模型，结论才有意义。 */
	const model = loadSelectedModel();

	const rows = $derived([...backend, ...(stream ? [stream] : []), ...(camera ? [camera] : [])]);

	onMount(() => {
		void refreshBackend();
	});

	async function refreshBackend(): Promise<void> {
		backendRunning = true;
		try {
			backend = await checkBackend();
		} finally {
			backendRunning = false;
		}
	}

	async function runStream(): Promise<void> {
		streamRunning = true;
		try {
			stream = await checkStreaming(model);
		} finally {
			streamRunning = false;
		}
		await reveal('diag-stream');
	}

	async function runCamera(): Promise<void> {
		cameraRunning = true;
		try {
			camera = await checkCamera();
		} finally {
			cameraRunning = false;
		}
		await reveal('diag-camera');
	}

	async function reveal(id: string): Promise<void> {
		await tick();
		document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}

	function iconFor(status: CheckResult['status']): 'check' | 'alert' | 'refresh' {
		return status === 'ok' ? 'check' : status === 'warn' ? 'alert' : status === 'bad' ? 'alert' : 'refresh';
	}
</script>

<Sheet title="连接诊断" subtitle="逐层确认：后端 → 鉴权 → 流式 → 摄像头" {onclose}>
	<section class="block">
		<div class="meta">
			<span>接口</span>
			<code>{endpointLabel()}</code>
		</div>
		<div class="meta">
			<span>鉴权</span>
			<code>{authMode()}</code>
		</div>
		<div class="meta">
			<span>模型</span>
			<code>{model || '后端默认（未选择）'}</code>
		</div>
	</section>

	<section class="block">
		<div class="head">
			<h3>基础连通</h3>
			<button type="button" class="ghost" onclick={() => void refreshBackend()} disabled={backendRunning}>
				<Icon name="refresh" size={14} />
				{backendRunning ? '检测中…' : '重新检测'}
			</button>
		</div>

		{#if backend.length === 0}
			<p class="help">{backendRunning ? '正在请求 /healthz 与 /api/models…' : '尚未检测。'}</p>
		{/if}

		{#each backend as check (check.id)}
			<div class="row" class:ok={check.status === 'ok'} class:warn={check.status === 'warn'} class:bad={check.status === 'bad'}>
				<Icon name={iconFor(check.status)} size={16} />
				<div>
					<p class="label">{check.label}</p>
					<p class="detail">{check.detail}</p>
				</div>
			</div>
		{/each}
	</section>

	<section class="block">
		<div class="head">
			<h3>流式输出</h3>
			<button type="button" class="ghost" onclick={() => void runStream()} disabled={streamRunning}>
				<Icon name="refresh" size={14} />
				{streamRunning ? '提问中…' : '测试流式'}
			</button>
		</div>
		<p class="help">会真实提问一次（prompt 以 test 开头，跳过默认前缀），最长等 30 秒。</p>
		{#if stream}
			<div id="diag-stream" class="row" class:ok={stream.status === 'ok'} class:warn={stream.status === 'warn'} class:bad={stream.status === 'bad'}>
				<Icon name={iconFor(stream.status)} size={16} />
				<div>
					<p class="label">{stream.label}</p>
					<p class="detail">{stream.detail}</p>
				</div>
			</div>
		{/if}
	</section>

	<section class="block">
		<div class="head">
			<h3>摄像头</h3>
			<button type="button" class="ghost" onclick={() => void runCamera()} disabled={cameraRunning}>
				<Icon name="camera" size={14} />
				{cameraRunning ? '请求中…' : '测试摄像头'}
			</button>
		</div>
		<p class="help">会请求一次摄像头权限并立即释放；没有权限时会提示改用系统相机。</p>
		{#if camera}
			<div id="diag-camera" class="row" class:ok={camera.status === 'ok'} class:warn={camera.status === 'warn'} class:bad={camera.status === 'bad'}>
				<Icon name={iconFor(camera.status)} size={16} />
				<div>
					<p class="label">{camera.label}</p>
					<p class="detail">{camera.detail}</p>
				</div>
			</div>
		{/if}
	</section>

	<section class="block hint-block">
		<h3>读到结果之后</h3>
		<p class="help">
			401/403 先看设置里的令牌和 DSAPI 的 <code>CORS_ORIGINS</code>；流式被缓冲时检查 Nginx
			<code>proxy_buffering off</code> 或 Caddy <code>flush_interval -1</code>；摄像头必须在 HTTPS 下使用。
		</p>
	</section>

	{#snippet footer()}
		<div class="foot-row">
			{#if rows.length > 0}
				<span class="summary">
					{rows.filter((r) => r.status === 'ok').length}/{rows.length} 通过
				</span>
			{/if}
			<button type="button" class="primary" onclick={onclose}>关闭</button>
		</div>
	{/snippet}
</Sheet>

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

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.head h3 {
		margin: 0;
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

	.meta {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 4px 0;
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--ink-mute);
	}

	.meta code {
		color: var(--ink-soft);
	}

	.row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 10px;
		padding: 9px 11px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: var(--card);
		font-family: var(--font-ui);
	}

	.row :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.row.ok {
		border-color: var(--accent-line);
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.row.warn {
		border-color: rgba(178, 120, 47, 0.28);
		background: rgba(178, 120, 47, 0.09);
		color: #8a5a1c;
	}

	.row.bad {
		border-color: rgba(178, 69, 47, 0.24);
		background: var(--cinnabar-soft);
		color: #8e3422;
	}

	.label {
		margin: 0;
		font-size: 12.5px;
		font-weight: 700;
	}

	.detail {
		margin: 3px 0 0;
		font-size: 12px;
		line-height: 1.6;
		color: inherit;
		opacity: 0.9;
		overflow-wrap: anywhere;
	}

	.hint-block h3 {
		color: var(--ink-soft);
	}

	.ghost,
	.primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 34px;
		padding: 0 12px;
		border-radius: 9px;
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 600;
		border: 1px solid transparent;
	}

	.ghost {
		background: transparent;
		border-color: var(--line-strong);
		color: var(--ink-soft);
	}

	.ghost:hover:not(:disabled) {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.ghost:disabled {
		opacity: 0.55;
	}

	.primary {
		background: var(--accent);
		color: #fbf7ec;
	}

	.foot-row {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 10px;
	}

	.summary {
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--ink-mute);
	}
</style>
