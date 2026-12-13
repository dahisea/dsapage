<script lang="ts">
	import type { ChatMessage, StoredAttachment } from '$lib/types';
	import { attachmentHref } from '$lib/cloud';
	import { formatClock, formatElapsed } from '$lib/utils';
	import Icon from './Icon.svelte';
	import MarkdownView from './MarkdownView.svelte';

	let {
		message,
		showThinking = true,
		oncopy,
		onpreview
	}: {
		message: ChatMessage;
		/** 设置里关掉「显示思考过程」时，历史里的思考块也一并收起。 */
		showThinking?: boolean;
		oncopy?: (text: string) => void;
		onpreview?: (url: string, alt: string) => void;
	} = $props();

	function isImageFile(file: StoredAttachment): boolean {
		return (file.mime_type || '').toLowerCase().startsWith('image/');
	}

	function fileHref(file: StoredAttachment): string {
		return attachmentHref(message.conversationId, file);
	}
</script>

<article
	id={`msg-${message.id}`}
	class="msg"
	class:user={message.role === 'user'}
	class:assistant={message.role === 'assistant'}
>
	{#if message.role === 'user'}
		<div class="user-stack">
			<div class="bubble" class:bare={!message.text}>
				{#if message.text}
					<p class="plain">{message.text}</p>
				{/if}
				{#if message.attachments && message.attachments.length > 0}
					<div class="shots" class:only={!message.text}>
						{#each message.attachments as attachment (attachment.id)}
							<button
								type="button"
								class="shot"
								onclick={() => onpreview?.(attachment.url, attachment.name)}
								aria-label={`查看图片 ${attachment.name}`}
							>
								<img src={attachment.url} alt={attachment.name} />
							</button>
						{/each}
					</div>
				{/if}
				{#if message.files && message.files.length > 0}
					<div
						class="files"
						class:only={!message.text && !(message.attachments && message.attachments.length)}
					>
						{#each message.files as file, index (file.name + index)}
							{@const href = fileHref(file)}
							{#if isImageFile(file) && href}
								<a
									class="file image"
									href={href}
									target="_blank"
									rel="noopener noreferrer"
									download={file.name}
									title={`查看或下载 ${file.name}`}
								>
									<img src={href} alt={file.name} loading="lazy" />
									<span>{file.name}</span>
								</a>
							{:else if href}
								<a
									class="file"
									href={href}
									target="_blank"
									rel="noopener noreferrer"
									download={file.name}
									title={`下载 ${file.name}`}
								>
									<Icon name="file" size={15} />
									<span>{file.name}</span>
								</a>
							{:else}
								<span class="file" title={file.name}>
									<Icon name="file" size={15} />
									<span>{file.name}</span>
								</span>
							{/if}
						{/each}
					</div>
				{/if}
			</div>
			<time class="stamp" datetime={new Date(message.at).toISOString()}>{formatClock(message.at)}</time>
		</div>
	{:else}
		<div class="answer">
			<div class="seal" aria-hidden="true">答</div>
			<div class="card">
				<div class="card-top">
					<span class="who">DSAPAGE</span>
					{#if message.model}
						<span class="tag" title={`这一条由 ${message.model} 回答`}>
							<Icon name="chip" size={12} />{message.model}
						</span>
					{/if}
					{#if message.modes?.deepthink}
						<span class="tag"><Icon name="think" size={13} />深度思考</span>
					{/if}
					{#if message.modes?.search}
						<span class="tag"><Icon name="search" size={13} />联网搜索</span>
					{/if}
				</div>

				<div class="content">
					{#if message.thinking && showThinking}
						<details class="thinking">
							<summary>
								<Icon name="think" size={13} />
								<span>思考过程</span>
								<b>{message.thinking.length} 字</b>
							</summary>
							<pre>{message.thinking}</pre>
						</details>
					{/if}

					{#if message.text}
						<MarkdownView text={message.text} />
					{/if}

					{#if message.files && message.files.length > 0}
						<div class="files">
							{#each message.files as file, index (file.name + index)}
								{@const href = fileHref(file)}
								{#if isImageFile(file) && href}
									<a
										class="file image"
										href={href}
										target="_blank"
										rel="noopener noreferrer"
										download={file.name}
										title={`查看或下载 ${file.name}`}
									>
										<img src={href} alt={file.name} loading="lazy" />
										<span>{file.name}</span>
									</a>
								{:else if href}
									<a
										class="file"
										href={href}
										target="_blank"
										rel="noopener noreferrer"
										download={file.name}
										title={`下载 ${file.name}`}
									>
										<Icon name="file" size={15} />
										<span>{file.name}</span>
									</a>
								{:else}
									<span class="file" title={file.name}>
										<Icon name="file" size={15} />
										<span>{file.name}</span>
									</span>
								{/if}
							{/each}
						</div>
					{/if}

					{#if message.images && message.images.length > 0}
						<div class="answer-images">
							{#each message.images as image, index (image.url.slice(0, 40) + index)}
								<button
									type="button"
									class="answer-image"
									onclick={() => onpreview?.(image.url, image.alt)}
									aria-label="查看回答中的图片"
								>
									<img src={image.url} alt={image.alt} loading="lazy" />
								</button>
							{/each}
						</div>
					{/if}

					{#if message.streaming}
						<div class="typing" aria-label="正在生成回答">
							<i></i><i></i><i></i>
						</div>
					{/if}

					{#if message.error}
						<div class="error" role="alert">
							<Icon name="alert" size={18} />
							<p>{message.error}</p>
						</div>
					{/if}

					{#if message.stopped}
						<div class="note">已停止生成，上面的内容是已经收到的部分。</div>
					{/if}
				</div>

				{#if !message.streaming && message.text}
					<div class="card-foot">
						{#if message.elapsed && message.elapsed > 0}
							<span class="elapsed">用时 {formatElapsed(message.elapsed)}</span>
						{/if}
						<button type="button" class="copy" onclick={() => oncopy?.(message.text)}>
							<Icon name="copy" size={14} />
							复制
						</button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</article>

<style>
	.msg {
		display: flex;
		width: 100%;
		animation: ds-fade-up 0.28s ease-out both;
	}

	.msg.user {
		justify-content: flex-end;
	}

	.msg.assistant {
		justify-content: flex-start;
	}

	.user-stack {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 3px;
		max-width: min(82%, 620px);
	}

	.bubble {
		background: linear-gradient(160deg, #33766a, #2a5e54);
		color: #fbf7ec;
		border-radius: 18px 18px 5px 18px;
		padding: 9px 14px 11px;
		box-shadow: 0 6px 18px -14px rgba(36, 83, 73, 0.9);
	}

	.bubble.bare {
		padding: 5px;
		background: var(--card);
		border: 1px solid var(--line);
		box-shadow: var(--shadow-sm);
	}

	.plain {
		margin: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
		font-size: 16px;
		line-height: 1.7;
	}

	.shots {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}

	.shots.only {
		margin-top: 0;
	}

	.shot {
		display: block;
		width: 88px;
		height: 88px;
		padding: 0;
		border: 0;
		border-radius: 10px;
		overflow: hidden;
		background: rgba(255, 255, 255, 0.18);
		-webkit-tap-highlight-color: transparent;
	}

	.shot img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.bubble:not(.bare) .shot {
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.18);
	}

	.files {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 6px;
		margin-top: 8px;
	}

	.files.only {
		margin-top: 0;
	}

	.file {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		max-width: 100%;
		padding: 5px 8px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: rgba(255, 253, 248, 0.7);
		color: var(--ink-soft);
		font-family: var(--font-ui);
		font-size: 11.5px;
		line-height: 1.4;
		text-decoration: none;
		-webkit-tap-highlight-color: transparent;
	}

	.file:hover {
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	.file span {
		max-width: 190px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.file.image {
		flex-direction: column;
		align-items: flex-start;
		gap: 3px;
		width: 96px;
		padding: 4px;
	}

	.file.image img {
		display: block;
		width: 88px;
		height: 88px;
		object-fit: cover;
		border-radius: 6px;
		background: var(--paper-deep);
	}

	.file.image span {
		max-width: 88px;
		font-size: 10px;
	}

	.bubble .file {
		border-color: rgba(255, 255, 255, 0.26);
		background: rgba(255, 255, 255, 0.12);
		color: #fbf7ec;
	}

	.bubble .file:hover {
		border-color: rgba(255, 255, 255, 0.5);
		color: #fffdf8;
	}

	.stamp {
		font-family: var(--font-ui);
		font-size: 11px;
		color: var(--ink-mute);
		padding-right: 5px;
		letter-spacing: 0.02em;
	}

	.answer {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		max-width: min(94%, 760px);
	}

	.seal {
		flex: none;
		width: 30px;
		height: 30px;
		margin-top: 3px;
		border-radius: 9px;
		background: var(--accent-soft);
		border: 1px solid var(--accent-line);
		color: var(--accent-deep);
		font-family: var(--font-kai);
		font-size: 16px;
		font-weight: 700;
		line-height: 28px;
		text-align: center;
		user-select: none;
	}

	.card {
		min-width: 0;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 6px 18px 18px 18px;
		padding: 12px 15px 10px;
		box-shadow: var(--shadow-sm);
	}

	.card-top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 5px;
	}

	.who {
		font-family: var(--font-ui);
		font-size: 10.5px;
		font-weight: 650;
		letter-spacing: 0.14em;
		color: var(--ink-mute);
		margin-right: 2px;
	}

	.tag {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-family: var(--font-ui);
		font-size: 11px;
		line-height: 1;
		color: var(--accent-deep);
		background: var(--accent-soft);
		border-radius: 999px;
		padding: 4px 7px;
	}

	.content {
		min-width: 0;
	}

	.thinking {
		margin: 0 0 9px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--card-soft);
		overflow: hidden;
	}

	.thinking summary {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 7px 10px;
		font-family: var(--font-ui);
		font-size: 11.5px;
		line-height: 1.4;
		color: var(--ink-mute);
		list-style: none;
		cursor: pointer;
		user-select: none;
	}

	.thinking summary::-webkit-details-marker {
		display: none;
	}

	.thinking summary b {
		margin-left: auto;
		font-weight: 400;
		font-size: 10.5px;
	}

	.thinking[open] summary {
		border-bottom: 1px solid var(--line);
	}

	.thinking pre {
		margin: 0;
		padding: 9px 11px;
		max-height: 300px;
		overflow: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: var(--font-ui);
		font-size: 12.5px;
		line-height: 1.7;
		color: var(--ink-soft);
		background: var(--paper);
	}

	.typing {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 3px 0;
	}

	.typing i {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--accent);
		animation: ds-dot 1.15s ease-in-out infinite;
	}

	.typing i:nth-child(2) {
		animation-delay: 0.14s;
	}

	.typing i:nth-child(3) {
		animation-delay: 0.28s;
	}

	.error {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 9px;
		padding: 9px 11px;
		border-radius: 10px;
		background: var(--cinnabar-soft);
		border: 1px solid rgba(178, 69, 47, 0.22);
		color: #8e3422;
		font-family: var(--font-ui);
		font-size: 13.5px;
		line-height: 1.6;
	}

	.error :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.error p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.note {
		margin-top: 8px;
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--ink-mute);
	}

	.answer-images {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 10px;
	}

	.answer-image {
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		overflow: hidden;
		background: var(--paper);
		max-width: 100%;
	}

	.answer-image img {
		display: block;
		max-height: 280px;
		max-width: 100%;
		object-fit: contain;
	}

	.card-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 9px;
		padding-top: 7px;
		border-top: 1px solid var(--line);
		font-family: var(--font-ui);
		font-size: 11.5px;
		color: var(--ink-mute);
	}

	.elapsed {
		letter-spacing: 0.01em;
	}

	.copy {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 0;
		background: transparent;
		color: var(--ink-mute);
		font-family: var(--font-ui);
		font-size: 11.5px;
		padding: 3px 6px;
		margin: -3px -4px -3px 0;
		border-radius: 7px;
	}

	.copy:hover {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	@media (max-width: 560px) {
		.user-stack {
			max-width: 88%;
		}

		.answer {
			max-width: 100%;
			gap: 7px;
		}

		.seal {
			width: 27px;
			height: 27px;
			font-size: 15px;
			line-height: 25px;
			border-radius: 8px;
		}

		.card {
			padding: 10px 12px 8px;
			border-radius: 5px 16px 16px 16px;
		}

		.shot {
			width: 78px;
			height: 78px;
		}

		.file.image {
			width: 86px;
		}

		.file.image img {
			width: 78px;
			height: 78px;
		}

		.stamp {
			font-size: 10.5px;
		}
	}
</style>
