<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { HistoryEntry } from '$lib/types';
	import type { AuthUser } from '$lib/auth';
	import type { CloudConversationSummary, CloudSyncState } from '$lib/cloud';
	import { MAX_HISTORY } from '$lib/constants';
	import { formatDateTime } from '$lib/utils';
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';

	let {
		entries,
		account = null,
		cloudConversations = [],
		cloudState = 'idle',
		cloudError = null,
		loadingId = null,
		currentId = null,
		onclose,
		onuse,
		ondelete,
		onclear,
		onopencloud,
		ondeletecloud,
		onrenamecloud,
		onrefreshcloud,
		onlogin
	}: {
		entries: HistoryEntry[];
		account?: AuthUser | null;
		cloudConversations?: CloudConversationSummary[];
		cloudState?: CloudSyncState;
		cloudError?: string | null;
		loadingId?: string | null;
		currentId?: string | null;
		onclose: () => void;
		onuse: (entry: HistoryEntry) => void;
		ondelete: (id: string) => void;
		onclear: () => void;
		onopencloud: (conversation: CloudConversationSummary) => void;
		ondeletecloud: (id: string) => void;
		onrenamecloud: (id: string, title: string) => Promise<void> | void;
		onrefreshcloud: () => void;
		onlogin: () => void;
	} = $props();

	let tab = $state<'cloud' | 'local'>('local');
	let expanded = $state<string | null>(null);
	let confirmClear = $state(false);
	let confirmDeleteId = $state<string | null>(null);
	let renameId = $state<string | null>(null);
	let renameValue = $state('');
	let savingRename = $state(false);
	let confirmTimer: ReturnType<typeof setTimeout> | null = null;
	let confirmDeleteTimer: ReturnType<typeof setTimeout> | null = null;

	onDestroy(() => {
		if (confirmTimer) clearTimeout(confirmTimer);
		if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
	});

	onMount(() => {
		if (account) tab = 'cloud';
	});

	let cloudLabel = $derived(
		cloudState === 'live'
			? '实时同步'
			: cloudState === 'polling'
				? '轮询同步（每 15 秒）'
				: cloudState === 'connecting'
					? '正在连接…'
					: cloudState === 'paused'
						? '已暂停（页面在后台）'
						: cloudState === 'error'
							? '同步异常，正在重试'
							: cloudState === 'closed'
								? '同步已断开'
								: '未连接'
	);

	function cloudTime(iso: string | undefined): string {
		if (!iso) return '';
		const at = Date.parse(iso);
		return Number.isFinite(at) ? formatDateTime(at) : iso;
	}

	function toggleCloud(id: string): void {
		expanded = expanded === id ? null : id;
		if (expanded !== id) {
			if (renameId === id) renameId = null;
			if (confirmDeleteId === id) confirmDeleteId = null;
		}
	}

	function toggleLocal(id: string): void {
		expanded = expanded === id ? null : id;
	}

	function clear(): void {
		if (!confirmClear) {
			confirmClear = true;
			if (confirmTimer) clearTimeout(confirmTimer);
			confirmTimer = setTimeout(() => {
				confirmClear = false;
				confirmTimer = null;
			}, 3200);
			return;
		}
		if (confirmTimer) clearTimeout(confirmTimer);
		confirmTimer = null;
		confirmClear = false;
		onclear();
	}

	function startRename(conversation: CloudConversationSummary): void {
		renameId = conversation.id;
		renameValue = conversation.title;
	}

	async function saveRename(): Promise<void> {
		if (!renameId || savingRename) return;
		const title = renameValue.trim();
		if (!title) return;
		savingRename = true;
		try {
			await onrenamecloud(renameId, title);
			renameId = null;
		} finally {
			savingRename = false;
		}
	}

	function askDelete(id: string): void {
		if (confirmDeleteId === id) {
			if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
			confirmDeleteTimer = null;
			confirmDeleteId = null;
			ondeletecloud(id);
			return;
		}
		confirmDeleteId = id;
		if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
		confirmDeleteTimer = setTimeout(() => {
			confirmDeleteId = null;
			confirmDeleteTimer = null;
		}, 3200);
	}

	function canOpen(conversation: CloudConversationSummary): boolean {
		return loadingId === null || loadingId === conversation.id;
	}
</script>

<Sheet
	title="历史记录"
	subtitle={account
		? `云端 ${cloudConversations.length} 条 · 本机 ${entries.length} 条`
		: `最近 ${entries.length}/${MAX_HISTORY} 条 · 只保存在这台设备的 localStorage`}
	{onclose}
>
	{#if cloudError && !account}
		<div class="banner bad" role="alert">
			<Icon name="alert" size={16} />
			<p>{cloudError}</p>
			<button type="button" class="login-link" onclick={onlogin}>登录</button>
		</div>
	{/if}

	<div class="tabs" role="tablist" aria-label="历史记录来源">
		<button
			type="button"
			role="tab"
			aria-selected={tab === 'cloud'}
			class:on={tab === 'cloud'}
			onclick={() => (tab = 'cloud')}
		>
			<Icon name="history" size={14} />
			云端
			<b class="count">{cloudConversations.length}</b>
		</button>
		<button
			type="button"
			role="tab"
			aria-selected={tab === 'local'}
			class:on={tab === 'local'}
			onclick={() => (tab = 'local')}
		>
			本机
			<b class="count">{entries.length}</b>
		</button>
	</div>

	{#if tab === 'cloud'}
		{#if !account}
			<div class="login-cta">
				<div class="empty-icon"><Icon name="user" size={26} /></div>
				<p>登录后查看云端历史</p>
				<span>
					对话会保存到 DSAPI 账号，换一台设备登录同一账号即可继续；本机历史仍保留在浏览器里。
				</span>
				<button type="button" class="primary" onclick={onlogin}>登录 / 注册</button>
			</div>
		{:else}
			<div class="cloud-bar">
				<span class="state" class:bad={cloudState === 'error'} class:warn={cloudState === 'polling'}>
					<i class="dot" class:live={cloudState === 'live'} aria-hidden="true"></i>
					{cloudLabel}
				</span>
				<button type="button" class="refresh" onclick={onrefreshcloud}>
					<Icon name="refresh" size={14} />
					刷新
				</button>
			</div>

			{#if cloudError}
				<div class="banner bad" role="alert">
					<Icon name="alert" size={16} />
					<p>{cloudError}</p>
					<button type="button" class="login-link" onclick={onlogin}>重新登录</button>
				</div>
			{/if}

			{#if cloudConversations.length === 0}
				<div class="empty">
					<div class="empty-icon"><Icon name="history" size={26} /></div>
					<p>还没有云端对话。</p>
					<span>登录后发出的第一条消息会自动创建一个云端对话，并在其他设备上出现。</span>
				</div>
			{:else}
				<ul class="list">
					{#each cloudConversations as conversation (conversation.id)}
						<li class="entry">
							<button
								type="button"
								class="entry-head"
								onclick={() => toggleCloud(conversation.id)}
								aria-expanded={expanded === conversation.id}
							>
								<div class="entry-main">
									<span class="prompt">{conversation.title || '新对话'}</span>
									<span class="snippet">
										{conversation.last_message || '还没有消息'}
									</span>
									<div class="entry-meta">
										<span class="badge cloud">云端</span>
										{#if conversation.model}
											<span class="badge model" title={`这条对话用的后端：${conversation.model}`}>
												<Icon name="chip" size={11} />{conversation.model}
											</span>
										{/if}
										{#if conversation.updated_at}
											<time datetime={conversation.updated_at}>
												{cloudTime(conversation.updated_at)}
											</time>
										{/if}
										<span>{conversation.message_count} 条消息</span>
										{#if currentId === conversation.id}<span class="tag">当前</span>{/if}
									</div>
								</div>
								<Icon name="chevron-down" size={17} />
							</button>

							{#if expanded === conversation.id}
								<div class="detail">
									<p class="preview">
										{conversation.last_message || '这个对话还没有消息。打开它继续提问即可。'}
									</p>

									{#if renameId === conversation.id}
										<form
											class="rename"
											onsubmit={(event) => {
												event.preventDefault();
												void saveRename();
											}}
										>
											<input
												bind:value={renameValue}
												maxlength="120"
												aria-label="新的对话标题"
												placeholder="对话标题"
											/>
											<button
												type="submit"
												class="save"
												disabled={savingRename || !renameValue.trim()}
											>
												{savingRename ? '保存中…' : '保存'}
											</button>
											<button type="button" class="cancel" onclick={() => (renameId = null)}>
												取消
											</button>
										</form>
									{/if}

									<div class="actions">
										<button
											type="button"
											class="use"
											disabled={!canOpen(conversation)}
											onclick={() => onopencloud(conversation)}
										>
											<Icon name="history" size={15} />
											{loadingId === conversation.id ? '正在载入…' : '打开对话'}
										</button>
										<button type="button" class="ghost" onclick={() => startRename(conversation)}>
											重命名
										</button>
										<button
											type="button"
											class="remove"
											class:confirm={confirmDeleteId === conversation.id}
											onclick={() => askDelete(conversation.id)}
										>
											<Icon name="trash" size={15} />
											{confirmDeleteId === conversation.id ? '再点一次删除' : '删除'}
										</button>
									</div>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	{:else if entries.length === 0}
		<div class="empty">
			<div class="empty-icon"><Icon name="history" size={26} /></div>
			<p>还没有历史记录。</p>
			<span>每次回答完成后，问题与回答的纯文本会自动存在本机，最多保留 {MAX_HISTORY} 条。</span>
		</div>
	{:else}
		<div class="toolbar">
			<span>点开一条可以查看回答、回填问题。</span>
			<button type="button" class="clear" class:confirm={confirmClear} onclick={clear}>
				<Icon name="trash" size={14} />
				{confirmClear ? '再点一次清空' : '清空全部'}
			</button>
		</div>

		<ul class="list">
			{#each entries as entry (entry.id)}
				<li class="entry">
					<button
						type="button"
						class="entry-head"
						onclick={() => toggleLocal(entry.id)}
						aria-expanded={expanded === entry.id}
					>
						<div class="entry-main">
							<span class="prompt">{entry.prompt || '（仅图片）'}</span>
							<span class="snippet">{entry.answer.replace(/\s+/g, ' ').slice(0, 78)}</span>
							<div class="entry-meta">
								<span class="badge local">本机</span>
								<time datetime={new Date(entry.at).toISOString()}>{formatDateTime(entry.at)}</time>
								{#if entry.deepthink}<span class="tag">深度</span>{/if}
								{#if entry.search}<span class="tag">联网</span>{/if}
								{#if entry.stopped}<span class="tag warn">已停止</span>{/if}
								{#if entry.truncated}<span class="tag">已截断</span>{/if}
							</div>
						</div>
						<Icon name="chevron-down" size={17} />
					</button>

					{#if expanded === entry.id}
						<div class="detail">
							{#if entry.prompt}
								<div class="question">
									<span>问题</span>
									<p>{entry.prompt}</p>
								</div>
							{/if}
							<pre class="answer">{entry.answer}{entry.truncated
									? '\n\n……（历史记录只保存前 6000 字）'
									: ''}</pre>
							<div class="actions">
								<button type="button" class="use" onclick={() => onuse(entry)} disabled={!entry.prompt}>
									<Icon name="plus" size={15} />
									填入输入框
								</button>
								<button type="button" class="remove" onclick={() => ondelete(entry.id)}>
									<Icon name="trash" size={15} />
									删除
								</button>
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</Sheet>

<style>
	.tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 4px;
		padding: 3px;
		margin-bottom: 12px;
		border-radius: 10px;
		background: var(--card-soft);
		border: 1px solid var(--line);
	}

	.tabs button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 34px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--ink-mute);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 600;
		-webkit-tap-highlight-color: transparent;
	}

	.tabs button.on {
		background: var(--card);
		color: var(--accent-deep);
		box-shadow: var(--shadow-sm);
	}

	.count {
		min-width: 17px;
		padding: 0 4px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--accent-deep);
		font-size: 10px;
		line-height: 16px;
		font-weight: 600;
	}

	.cloud-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 10px;
		font-family: var(--font-ui);
		font-size: 11.5px;
		color: var(--ink-mute);
	}

	.state {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.state.bad {
		color: var(--cinnabar);
	}

	.state.warn {
		color: #735726;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--ink-mute);
		opacity: 0.55;
	}

	.dot.live {
		background: var(--accent);
		opacity: 1;
		box-shadow: 0 0 0 3px rgba(47, 107, 95, 0.13);
	}

	.refresh {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--ink-mute);
		border-radius: 999px;
		padding: 4px 9px;
		font-family: var(--font-ui);
		font-size: 11.5px;
		white-space: nowrap;
	}

	.refresh:hover {
		color: var(--accent-deep);
		border-color: var(--accent-line);
	}

	.banner {
		display: flex;
		align-items: flex-start;
		flex-wrap: wrap;
		gap: 7px;
		margin-bottom: 10px;
		padding: 8px 10px;
		border-radius: 9px;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.6;
	}

	.banner.bad {
		background: var(--cinnabar-soft);
		border: 1px solid rgba(178, 69, 47, 0.22);
		color: #8e3422;
	}

	.banner p {
		flex: 1;
		min-width: 200px;
		margin: 0;
		overflow-wrap: anywhere;
	}

	.banner :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.login-link {
		border: 0;
		background: transparent;
		padding: 0;
		color: inherit;
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.login-cta {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		padding: 28px 18px 26px;
		color: var(--ink-mute);
	}

	.login-cta p {
		margin: 0 0 5px;
		font-family: var(--font-kai);
		font-size: 17px;
		color: var(--ink-soft);
	}

	.login-cta span {
		max-width: 320px;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.7;
	}

	.primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 36px;
		margin-top: 14px;
		padding: 0 14px;
		border: 1px solid transparent;
		border-radius: 9px;
		background: var(--accent);
		color: #fbf7ec;
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 600;
	}

	.primary:hover {
		background: var(--accent-deep);
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		padding: 34px 18px 30px;
		color: var(--ink-mute);
	}

	.empty-icon {
		width: 54px;
		height: 54px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: var(--accent-soft);
		color: var(--accent);
		margin-bottom: 12px;
	}

	.empty p {
		margin: 0 0 5px;
		font-family: var(--font-kai);
		font-size: 17px;
		color: var(--ink-soft);
	}

	.empty span {
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.7;
		max-width: 300px;
	}

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 10px;
		font-family: var(--font-ui);
		font-size: 11.5px;
		color: var(--ink-mute);
	}

	.clear {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--ink-mute);
		border-radius: 999px;
		padding: 4px 9px;
		font-family: var(--font-ui);
		font-size: 11.5px;
		white-space: nowrap;
	}

	.clear:hover {
		color: var(--cinnabar);
		border-color: rgba(178, 69, 47, 0.3);
	}

	.clear.confirm {
		background: var(--cinnabar-soft);
		border-color: rgba(178, 69, 47, 0.35);
		color: var(--cinnabar);
	}

	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.entry {
		border: 1px solid var(--line);
		border-radius: 13px;
		background: var(--card);
		overflow: hidden;
	}

	.entry-head {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 11px 12px;
		border: 0;
		background: transparent;
		text-align: left;
		color: var(--ink);
		-webkit-tap-highlight-color: transparent;
	}

	.entry-head:hover {
		background: var(--card-soft);
	}

	.entry-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.prompt {
		font-family: var(--font-song);
		font-size: 14.5px;
		font-weight: 600;
		line-height: 1.5;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.snippet {
		font-family: var(--font-ui);
		font-size: 11.5px;
		line-height: 1.5;
		color: var(--ink-mute);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.entry-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 5px;
		font-family: var(--font-ui);
		font-size: 10.5px;
		color: var(--ink-mute);
		margin-top: 1px;
	}

	.entry-meta time {
		margin-right: 2px;
	}

	.badge {
		border-radius: 4px;
		padding: 1px 5px;
		font-size: 10px;
		line-height: 1.5;
	}

	.badge.cloud {
		background: rgba(47, 107, 95, 0.12);
		color: var(--accent-deep);
	}

	.badge.model {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		max-width: 132px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		background: rgba(120, 96, 40, 0.1);
		color: var(--ink-soft);
		font-family: var(--font-mono);
	}

	.badge.local {
		background: rgba(60, 50, 35, 0.1);
		color: var(--ink-soft);
	}

	.tag {
		border-radius: 4px;
		background: var(--accent-soft);
		color: var(--accent-deep);
		padding: 1px 5px;
		font-size: 10px;
		line-height: 1.5;
	}

	.tag.warn {
		background: var(--cinnabar-soft);
		color: var(--cinnabar);
	}

	.entry-head :global(svg) {
		flex: none;
		color: var(--ink-mute);
		transition: transform 0.16s ease;
	}

	.entry-head[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}

	.detail {
		padding: 0 12px 12px;
		border-top: 1px solid var(--line);
		margin-top: 0;
	}

	.preview {
		margin: 9px 0;
		padding: 9px 11px;
		max-height: 180px;
		overflow: auto;
		border-radius: 9px;
		background: var(--paper);
		border: 1px solid var(--line);
		font-family: var(--font-song);
		font-size: 13px;
		line-height: 1.7;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		color: var(--ink-soft);
	}

	.rename {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0 0 10px;
	}

	.rename input {
		flex: 1;
		min-width: 150px;
		height: 34px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: var(--card);
		padding: 0 10px;
		font-family: var(--font-ui);
		font-size: 12.5px;
	}

	.rename input:focus {
		outline: none;
		border-color: var(--accent);
	}

	.rename button {
		height: 34px;
		padding: 0 10px;
		border-radius: 8px;
		font-family: var(--font-ui);
		font-size: 12px;
	}

	.rename .save {
		border: 1px solid var(--accent-line);
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.rename .save:disabled {
		opacity: 0.5;
	}

	.rename .cancel {
		border: 1px solid var(--line);
		background: transparent;
		color: var(--ink-mute);
	}

	.question {
		padding: 9px 0 2px;
	}

	.question span {
		font-family: var(--font-ui);
		font-size: 10px;
		letter-spacing: 0.12em;
		color: var(--ink-mute);
	}

	.question p {
		margin: 3px 0 0;
		font-family: var(--font-song);
		font-size: 14px;
		line-height: 1.65;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.answer {
		margin: 8px 0 10px;
		padding: 10px 11px;
		max-height: 260px;
		overflow: auto;
		border-radius: 9px;
		background: var(--paper);
		border: 1px solid var(--line);
		font-family: var(--font-song);
		font-size: 13px;
		line-height: 1.7;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		color: var(--ink-soft);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.actions button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 32px;
		padding: 0 10px;
		border-radius: 8px;
		font-family: var(--font-ui);
		font-size: 12px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--ink-soft);
	}

	.actions .use {
		background: var(--accent-soft);
		border-color: var(--accent-line);
		color: var(--accent-deep);
	}

	.actions .use:disabled {
		opacity: 0.45;
	}

	.actions .ghost:hover {
		color: var(--accent-deep);
		border-color: var(--accent-line);
	}

	.actions .remove:hover,
	.actions .remove.confirm {
		color: var(--cinnabar);
		border-color: rgba(178, 69, 47, 0.3);
	}

	.actions .remove.confirm {
		background: var(--cinnabar-soft);
	}
</style>
