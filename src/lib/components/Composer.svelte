<script lang="ts">
	import type { Attachment } from '$lib/types';
	import { MAX_ATTACHMENTS } from '$lib/constants';
	import type { ModelInfo } from '$lib/models';
	import Icon from './Icon.svelte';

	let {
		value = $bindable(''),
		attachments = [],
		busy = false,
		deepthink = $bindable(false),
		search = $bindable(false),
		processing = false,
		models = [],
		model = $bindable(''),
		imagesAllowed = true,
		modelHint = '',
		onModelChange,
		onSend,
		onStop,
		onFiles,
		onRemove,
		onOpenCamera
	}: {
		value?: string;
		attachments?: Attachment[];
		busy?: boolean;
		deepthink?: boolean;
		search?: boolean;
		processing?: boolean;
		/** DSAPI 的模型目录；为空时隐藏选择器，全部走服务端默认模型。 */
		models?: ModelInfo[];
		model?: string;
		/** 当前模型能不能收图片；false 时禁用添加图片 / 拍照。 */
		imagesAllowed?: boolean;
		/** 当前模型不可用时的一句话原因。 */
		modelHint?: string;
		onModelChange?: (id: string) => void;
		onSend: () => void;
		onStop: () => void;
		onFiles: (files: File[]) => void;
		onRemove: (id: string) => void;
		onOpenCamera: () => void;
	} = $props();

	let textarea = $state<HTMLTextAreaElement | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let dragging = $state(false);
	let dragDepth = 0;

	let canSend = $derived(Boolean(value.trim()) || attachments.length > 0);
	let full = $derived(attachments.length >= MAX_ATTACHMENTS);
	let imageBlocked = $derived(!imagesAllowed);
	let imageTitle = $derived(
		imageBlocked
			? '当前模型不支持图片：换一个支持图片的模型（claude-web / claude-http / deepseek-http / deepseek-web）'
			: full
				? `最多 ${MAX_ATTACHMENTS} 张图片`
				: '添加图片（支持拖拽 / 粘贴）'
	);

	$effect(() => {
		// 读取 value 以在内容变化（发送后清空、历史回填）时重新计算高度。
		value;
		if (!textarea) return;
		textarea.style.height = 'auto';
		textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 28), 168)}px`;
	});

	export function focus(): void {
		textarea?.focus();
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || processing || !canSend) return;
		onSend();
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
		const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
		const wantsSend = event.metaKey || event.ctrlKey || (!coarse && !event.shiftKey);
		if (!wantsSend) return;
		event.preventDefault();
		if (!busy && !processing && canSend) onSend();
	}

	function openPicker(): void {
		if (busy || processing || full) return;
		picker?.click();
	}

	function picked(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (files.length) onFiles(files);
	}

	function handlePaste(event: ClipboardEvent): void {
		const items = event.clipboardData?.items;
		if (!items) return;
		const files: File[] = [];
		for (const item of Array.from(items)) {
			if (item.kind === 'file' && item.type.startsWith('image/')) {
				const file = item.getAsFile();
				if (file) files.push(file);
			}
		}
		if (files.length === 0) return;
		event.preventDefault();
		onFiles(files);
	}

	function dragEnter(event: DragEvent): void {
		event.preventDefault();
		dragDepth += 1;
		dragging = true;
	}

	function dragOver(event: DragEvent): void {
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
	}

	function dragLeave(event: DragEvent): void {
		event.preventDefault();
		dragDepth -= 1;
		if (dragDepth <= 0) {
			dragDepth = 0;
			dragging = false;
		}
	}

	function drop(event: DragEvent): void {
		event.preventDefault();
		dragDepth = 0;
		dragging = false;
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length) onFiles(files);
	}

	function changeModel(): void {
		onModelChange?.(model);
	}
</script>

<div class="composer-shell">
	<form
		class="composer"
		class:dragging
		onsubmit={submit}
		ondragenter={dragEnter}
		ondragover={dragOver}
		ondragleave={dragLeave}
		ondrop={drop}
	>
		{#if attachments.length > 0}
			<div class="attachments" aria-label="已添加的图片">
				{#each attachments as attachment (attachment.id)}
					<div class="thumb">
						<img src={attachment.url} alt={attachment.name} />
						<button
							type="button"
							class="remove"
							onclick={() => onRemove(attachment.id)}
							aria-label={`移除图片 ${attachment.name}`}
							title="移除"
						>
							<Icon name="close" size={13} stroke={2.2} />
						</button>
					</div>
				{/each}
				<span class="count">{attachments.length}/{MAX_ATTACHMENTS}</span>
			</div>
		{/if}

		<textarea
			bind:this={textarea}
			bind:value
			rows="1"
			placeholder="问点什么……也可以拖一张图片进来"
			aria-label="输入问题"
			onkeydown={handleKeydown}
			onpaste={handlePaste}
		></textarea>

		<div class="bar">
			<div class="left">
				<button
					type="button"
					class="icon-btn"
					onclick={openPicker}
					disabled={busy || processing || full || imageBlocked}
					title={imageTitle}
					aria-label="添加图片"
				>
					<Icon name="image" size={19} />
				</button>
				<button
					type="button"
					class="camera-btn"
					onclick={onOpenCamera}
					disabled={busy || processing || full || imageBlocked}
					title={imageBlocked ? imageTitle : full ? `最多 ${MAX_ATTACHMENTS} 张图片` : '拍一张（摄像头不可用时自动改用系统相机）'}
				>
					<Icon name="camera" size={18} />
					<span>拍一张</span>
				</button>

				{#if models.length > 0}
					<label
						class="model"
						class:warn={Boolean(modelHint)}
						title={modelHint || '选择用哪个后端回答这次的提问'}
					>
						<Icon name="chip" size={15} />
						<select
							bind:value={model}
							onchange={changeModel}
							disabled={busy || processing}
							aria-label="选择模型"
						>
							{#each models as item (item.id)}
								<option value={item.id}>
									{item.label}{item.available ? '' : '（未就绪）'}
								</option>
							{/each}
						</select>
						<Icon name="chevron-down" size={12} />
					</label>
				{/if}
			</div>

			<div class="modes">
				<button
					type="button"
					class="mode"
					class:on={deepthink}
					aria-pressed={deepthink}
					onclick={() => (deepthink = !deepthink)}
					title="深度思考：让后端使用 DeepSeek 的深度思考模式"
				>
					<Icon name="think" size={14} />
					<span>深度思考</span>
				</button>
				<button
					type="button"
					class="mode"
					class:on={search}
					aria-pressed={search}
					onclick={() => (search = !search)}
					title="联网搜索：让后端使用联网搜索"
				>
					<Icon name="search" size={14} />
					<span>联网搜索</span>
				</button>
			</div>

			<div class="action">
				{#if busy}
					<button type="button" class="round stop" onclick={onStop} aria-label="停止生成" title="停止">
						<Icon name="stop" size={18} stroke={0} />
					</button>
				{:else}
					<button
						type="submit"
						class="round send"
						disabled={!canSend || processing}
						aria-label="发送"
						title="发送"
					>
						<Icon name="send" size={19} stroke={1.9} />
					</button>
				{/if}
			</div>
		</div>

		{#if modelHint}
			<p class="model-warn" role="status">
				<Icon name="alert" size={13} />
				<span>{modelHint}</span>
			</p>
		{/if}

		<input
			bind:this={picker}
			class="sr-only"
			type="file"
			accept="image/*"
			multiple
			onchange={picked}
			aria-hidden="true"
			tabindex="-1"
		/>

		{#if dragging}
			<div class="drop-hint" aria-hidden="true">
				<Icon name="image" size={20} />
				松开以添加图片
			</div>
		{/if}
	</form>

	<div class="hints">
		<span>{processing ? '正在处理图片……' : 'Enter 发送 · Shift + Enter 换行'}</span>
		<span>最多 {MAX_ATTACHMENTS} 张图片</span>
	</div>
</div>

<style>
	.composer-shell {
		width: 100%;
	}

	.composer {
		position: relative;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-md);
		padding: 10px 10px 8px;
		transition:
			border-color 0.16s ease,
			box-shadow 0.16s ease;
	}

	.composer:focus-within {
		border-color: var(--accent-line);
		box-shadow:
			0 0 0 3px rgba(47, 107, 95, 0.08),
			var(--shadow-md);
	}

	.composer.dragging {
		border-color: var(--accent);
		border-style: dashed;
	}

	textarea {
		display: block;
		width: 100%;
		min-height: 28px;
		max-height: 168px;
		border: 0;
		outline: 0;
		background: transparent;
		resize: none;
		padding: 4px 5px 7px;
		font-family: var(--font-hei);
		font-size: 16px;
		line-height: 1.6;
		color: var(--ink);
		overflow-y: auto;
		-webkit-overflow-scrolling: touch;
	}

	textarea::placeholder {
		color: var(--ink-mute);
		font-family: var(--font-ui);
		font-size: 14.5px;
	}

	.attachments {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 7px;
		padding: 3px 4px 9px;
	}

	.thumb {
		position: relative;
		width: 56px;
		height: 56px;
		border-radius: 10px;
		overflow: hidden;
		background: var(--paper-deep);
		border: 1px solid var(--line);
	}

	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.remove {
		position: absolute;
		top: 2px;
		right: 2px;
		width: 20px;
		height: 20px;
		padding: 0;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 50%;
		background: rgba(20, 22, 20, 0.62);
		color: #fff;
		-webkit-tap-highlight-color: transparent;
	}

	.remove:hover {
		background: rgba(178, 69, 47, 0.9);
	}

	.count {
		font-family: var(--font-ui);
		font-size: 11px;
		color: var(--ink-mute);
		padding-left: 2px;
	}

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.left {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.icon-btn,
	.camera-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 34px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: transparent;
		color: var(--ink-soft);
		font-family: var(--font-ui);
		font-size: 12.5px;
		padding: 0 8px;
		-webkit-tap-highlight-color: transparent;
	}

	.icon-btn {
		width: 34px;
		padding: 0;
	}

	.icon-btn:hover:not(:disabled),
	.camera-btn:hover:not(:disabled) {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.icon-btn:disabled,
	.camera-btn:disabled {
		opacity: 0.4;
	}

	.modes {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-left: auto;
	}

	/* 模型选择：原生 select 在 QQ / 微信 WebView 里最稳，不需要自己算浮层位置。 */
	.model {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 30px;
		max-width: 190px;
		padding: 0 6px 0 7px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.6);
		color: var(--ink-soft);
		font-family: var(--font-ui);
		font-size: 11.5px;
		-webkit-tap-highlight-color: transparent;
	}

	.model:hover {
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	.model.warn {
		border-color: rgba(178, 69, 47, 0.45);
		color: var(--cinnabar);
	}

	.model select {
		appearance: none;
		-webkit-appearance: none;
		max-width: 146px;
		padding: 0 2px;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-overflow: ellipsis;
		cursor: pointer;
	}

	.model select:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.model select:focus-visible {
		outline: 2px solid var(--accent-line);
		outline-offset: 2px;
		border-radius: 6px;
	}

	.model :global(svg) {
		flex: none;
		opacity: 0.75;
	}

	.model-warn {
		display: flex;
		align-items: flex-start;
		gap: 5px;
		margin: 7px 2px 0;
		font-family: var(--font-ui);
		font-size: 11.5px;
		line-height: 1.55;
		color: var(--cinnabar);
	}

	.model-warn :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.mode {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 30px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: transparent;
		color: var(--ink-mute);
		font-family: var(--font-ui);
		font-size: 11.5px;
		white-space: nowrap;
		-webkit-tap-highlight-color: transparent;
		transition:
			background 0.15s ease,
			color 0.15s ease,
			border-color 0.15s ease;
	}

	.mode:hover {
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	.mode.on {
		background: var(--accent-soft);
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	.mode.on :global(svg) {
		color: var(--accent);
	}

	.action {
		flex: none;
		margin-left: 2px;
	}

	.round {
		width: 40px;
		height: 40px;
		border-radius: 50%;
		border: 0;
		display: grid;
		place-items: center;
		padding: 0;
		-webkit-tap-highlight-color: transparent;
		transition:
			transform 0.12s ease,
			background 0.16s ease,
			opacity 0.16s ease;
	}

	.round:active:not(:disabled) {
		transform: scale(0.94);
	}

	.send {
		background: var(--accent);
		color: #fbf7ec;
		box-shadow: 0 7px 16px -10px rgba(36, 83, 73, 0.9);
	}

	.send:hover:not(:disabled) {
		background: var(--accent-deep);
	}

	.send:disabled {
		opacity: 0.38;
		box-shadow: none;
	}

	.stop {
		background: var(--cinnabar);
		color: #fff8f4;
	}

	.stop:hover {
		background: #973522;
	}

	.hints {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		padding: 6px 10px 0;
		font-family: var(--font-ui);
		font-size: 10.5px;
		line-height: 1.5;
		color: var(--ink-mute);
	}

	.drop-hint {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		border-radius: var(--radius-lg);
		background: rgba(246, 242, 231, 0.9);
		color: var(--accent-deep);
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 600;
		pointer-events: none;
		backdrop-filter: blur(2px);
	}

	@media (max-width: 560px) {
		.composer {
			padding: 8px 8px 7px;
			border-radius: 18px;
		}

		.camera-btn {
			padding: 0 6px;
			gap: 4px;
			font-size: 12px;
		}

		.mode {
			height: 28px;
			padding: 0 6px;
			font-size: 11px;
		}

		.mode :global(svg) {
			width: 12px;
			height: 12px;
		}

		.round {
			width: 38px;
			height: 38px;
		}

		.model {
			max-width: 132px;
		}

		.model select {
			max-width: 96px;
		}

		.hints {
			display: none;
		}
	}

	@media (max-width: 380px) {
		.mode span {
			display: none;
		}

		.mode {
			width: 30px;
			padding: 0;
			justify-content: center;
		}
	}
</style>
