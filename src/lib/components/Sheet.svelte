<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Icon from './Icon.svelte';

	let {
		title,
		subtitle = '',
		onclose,
		children,
		footer
	}: {
		title: string;
		subtitle?: string;
		onclose: () => void;
		children: Snippet;
		footer?: Snippet;
	} = $props();

	let panel = $state<HTMLElement | null>(null);

	onMount(() => {
		const handleKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') onclose();
		};
		window.addEventListener('keydown', handleKey);
		panel?.focus();
		return () => window.removeEventListener('keydown', handleKey);
	});
</script>

<div class="layer">
	<button type="button" class="backdrop" onclick={onclose} aria-label="关闭面板" tabindex="-1"></button>
	<div
		class="panel"
		bind:this={panel}
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-label={title}
	>
		<header class="head">
			<div class="titles">
				<h2>{title}</h2>
				{#if subtitle}<p>{subtitle}</p>{/if}
			</div>
			<button type="button" class="close" onclick={onclose} aria-label="关闭">
				<Icon name="close" size={18} stroke={2.1} />
			</button>
		</header>

		<div class="body">
			{@render children()}
		</div>

		{#if footer}
			<div class="foot">
				{@render footer()}
			</div>
		{/if}
	</div>
</div>

<style>
	.layer {
		position: fixed;
		inset: 0;
		z-index: 90;
		display: flex;
		align-items: flex-end;
		justify-content: center;
	}

	.backdrop {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
		padding: 0;
		background: rgba(28, 24, 17, 0.42);
		backdrop-filter: blur(2px);
		-webkit-backdrop-filter: blur(2px);
		cursor: default;
	}

	.panel {
		position: relative;
		display: flex;
		flex-direction: column;
		width: min(100%, 560px);
		max-height: min(88dvh, 760px);
		background: var(--paper);
		border: 1px solid var(--line);
		border-bottom: 0;
		border-radius: 22px 22px 0 0;
		box-shadow: var(--shadow-lg);
		outline: none;
		animation: ds-sheet-in 0.22s ease-out;
		padding-bottom: var(--safe-bottom);
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 16px 18px 12px;
		border-bottom: 1px solid var(--line);
	}

	.titles h2 {
		margin: 0;
		font-family: var(--font-kai);
		font-size: 20px;
		font-weight: 700;
		line-height: 1.35;
		color: var(--ink);
	}

	.titles p {
		margin: 3px 0 0;
		font-family: var(--font-ui);
		font-size: 11.5px;
		line-height: 1.5;
		color: var(--ink-mute);
	}

	.close {
		flex: none;
		width: 32px;
		height: 32px;
		border: 1px solid var(--line);
		border-radius: 50%;
		background: transparent;
		color: var(--ink-soft);
		display: grid;
		place-items: center;
		padding: 0;
		margin-top: -2px;
		-webkit-tap-highlight-color: transparent;
	}

	.close:hover {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		-webkit-overflow-scrolling: touch;
		padding: 14px 18px 18px;
		overscroll-behavior: contain;
	}

	.foot {
		flex: none;
		padding: 12px 18px calc(12px + var(--safe-bottom));
		border-top: 1px solid var(--line);
		background: var(--card-soft);
	}

	@media (min-width: 700px) {
		.layer {
			align-items: center;
			padding: 24px;
		}

		.panel {
			border-radius: 20px;
			border-bottom: 1px solid var(--line);
			max-height: min(82dvh, 720px);
			padding-bottom: 0;
		}

		.head {
			padding: 18px 22px 14px;
		}

		.body {
			padding: 16px 22px 20px;
		}

		.foot {
			padding: 14px 22px;
			border-radius: 0 0 20px 20px;
		}
	}
</style>
