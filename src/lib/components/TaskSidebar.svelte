<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		canRetry,
		countTasks,
		isRunning,
		STATUS_LABEL,
		taskDurationText,
		taskPreview,
		type AskTask
	} from '$lib/tasks';
	import Icon from './Icon.svelte';

	let {
		tasks = [],
		currentId = '',
		open = false,
		onclose,
		onselect,
		onretry
	}: {
		tasks?: AskTask[];
		/** 当前会话里最新的任务，用于高亮。 */
		currentId?: string;
		open?: boolean;
		onclose: () => void;
		onselect: (task: AskTask) => void;
		onretry: (task: AskTask) => void;
	} = $props();

	const counts = $derived(countTasks(tasks));

	// 生成中/排队中的任务“用时”要一直走，所以每 500ms 推一次时钟。
	let now = $state(Date.now());
	let timer: ReturnType<typeof setInterval> | null = null;

	$effect(() => {
		const running = tasks.some((task) => isRunning(task));
		if (running && !timer) {
			timer = setInterval(() => (now = Date.now()), 500);
		} else if (!running && timer) {
			clearInterval(timer);
			timer = null;
		}
	});

	onDestroy(() => {
		if (timer) clearInterval(timer);
	});

	function statusText(task: AskTask): string {
		if (task.status === 'failed' && task.error) return STATUS_LABEL.failed;
		return STATUS_LABEL[task.status];
	}
</script>

<aside class="rail" class:open aria-label="任务列表">
	<header>
		<div class="title">
			<h2>任务</h2>
			<span class="sum">
				{#if counts.running > 0}<b class="run">{counts.running} 个进行中</b>{:else}共 {counts.total} 个{/if}
			</span>
		</div>
		<button type="button" class="close" onclick={onclose} aria-label="收起任务列表" title="收起">
			<Icon name="close" size={16} />
		</button>
	</header>

	{#if tasks.length === 0}
		<div class="empty">
			<Icon name="chip" size={22} />
			<p>还没有提交过问题</p>
			<span>每次提问都会在这里留下一条，能看到状态和用时。</span>
		</div>
	{:else}
		<ul class="list">
			{#each tasks as task (task.id)}
				<li class="item" class:active={task.id === currentId}>
					<button
						type="button"
						class="card"
						class:running={isRunning(task)}
						onclick={() => onselect(task)}
						title={task.error || task.prompt}
					>
						<span class="line">
							<i class="dot {task.status}" aria-hidden="true"></i>
							<span class="preview">{taskPreview(task.prompt, 42)}</span>
						</span>
						<span class="meta">
							<span class="status {task.status}">{statusText(task)}</span>
							{#if task.model}<span class="model">{task.model}</span>{/if}
							<time>{taskDurationText(task, now)}</time>
							{#if task.hasImages}<span class="flag">图</span>{/if}
						</span>
					</button>
					{#if canRetry(task)}
						<button
							type="button"
							class="retry"
							onclick={() => onretry(task)}
							title="用同一段文字、同一个模型再问一次"
						>
							重试
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</aside>

<style>
	.rail {
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--card-soft);
		border-right: 1px solid var(--line);
	}

	header {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: calc(12px + var(--safe-top)) 12px 10px;
		border-bottom: 1px solid var(--line);
	}

	.title {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}

	h2 {
		margin: 0;
		font-family: var(--font-kai);
		font-size: 16px;
		font-weight: 700;
		letter-spacing: 0.06em;
		color: var(--ink);
	}

	.sum {
		font-family: var(--font-ui);
		font-size: 11px;
		color: var(--ink-mute);
	}

	.sum .run {
		color: var(--accent-deep);
		font-weight: 600;
	}

	.close {
		display: none;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: 8px;
		background: transparent;
		color: var(--ink-soft);
		-webkit-tap-highlight-color: transparent;
	}

	.close:hover {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.empty {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 24px 18px;
		text-align: center;
		color: var(--ink-mute);
	}

	.empty p {
		margin: 0;
		font-family: var(--font-ui);
		font-size: 12.5px;
		color: var(--ink-soft);
	}

	.empty span {
		font-family: var(--font-ui);
		font-size: 11px;
		line-height: 1.6;
	}

	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		margin: 0;
		padding: 8px;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.item {
		position: relative;
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 5px;
		width: 100%;
		padding: 8px 9px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: transparent;
		text-align: left;
		-webkit-tap-highlight-color: transparent;
	}

	.card:hover {
		background: var(--card);
		border-color: var(--line);
	}

	.item.active .card {
		background: var(--card);
		border-color: var(--accent-line);
	}

	.line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.preview {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-ui);
		font-size: 12.5px;
		color: var(--ink);
	}

	.dot {
		flex: none;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--ink-mute);
		opacity: 0.5;
	}

	.dot.queued {
		background: var(--ink-mute);
		opacity: 0.8;
	}

	.dot.streaming {
		background: var(--accent);
		opacity: 1;
		box-shadow: 0 0 0 3px rgba(47, 107, 95, 0.14);
		animation: pulse 1.6s ease-in-out infinite;
	}

	.dot.done {
		background: var(--accent);
		opacity: 0.55;
	}

	.dot.failed {
		background: var(--cinnabar);
		opacity: 1;
	}

	.dot.stopped {
		background: var(--ink-mute);
		opacity: 0.9;
	}

	@keyframes pulse {
		0%,
		100% {
			box-shadow: 0 0 0 2px rgba(47, 107, 95, 0.1);
		}
		50% {
			box-shadow: 0 0 0 5px rgba(47, 107, 95, 0.16);
		}
	}

	.meta {
		display: flex;
		align-items: center;
		gap: 7px;
		padding-left: 13px;
		font-family: var(--font-ui);
		font-size: 10.5px;
		color: var(--ink-mute);
	}

	.status {
		color: var(--ink-soft);
	}

	.status.failed {
		color: var(--cinnabar);
	}

	.status.streaming {
		color: var(--accent-deep);
		font-weight: 600;
	}

	.model {
		max-width: 96px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		background: rgba(120, 96, 40, 0.1);
		border-radius: 4px;
		padding: 0 4px;
	}

	.flag {
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		padding: 0 3px;
	}

	.retry {
		position: absolute;
		right: 8px;
		bottom: 6px;
		height: 22px;
		padding: 0 8px;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--card);
		color: var(--ink-soft);
		font-family: var(--font-ui);
		font-size: 10.5px;
		-webkit-tap-highlight-color: transparent;
	}

	.retry:hover {
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	@media (min-width: 1040px) {
		.rail {
			position: sticky;
			top: 0;
			height: 100dvh;
			border-radius: 14px;
			border: 1px solid var(--line);
			overflow: hidden;
		}
	}

	@media (max-width: 1039px) {
		.rail {
			position: fixed;
			top: 0;
			bottom: 0;
			left: 0;
			width: min(86vw, 320px);
			z-index: 60;
			transform: translateX(-102%);
			transition: transform 0.22s ease;
			box-shadow: 0 24px 60px -30px rgba(20, 22, 20, 0.5);
		}

		.rail.open {
			transform: none;
		}

		.close {
			display: inline-flex;
			align-items: center;
			justify-content: center;
		}
	}
</style>
