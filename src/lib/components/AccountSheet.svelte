<script lang="ts">
	import { ApiError } from '$lib/api';
	import { login, logout, me, register, type AuthUser } from '$lib/auth';
	import type { CloudSyncState } from '$lib/cloud';
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';

	let {
		user,
		syncState = 'idle',
		registrationOpen = null,
		onclose,
		onauthenticated,
		onlogout
	}: {
		user: AuthUser | null;
		syncState?: CloudSyncState;
		/**
		 * 后端 /api/auth/me 的 registration_open：false 表示注册已关闭
		 * （已有账号且没配 AUTH_REGISTER_TOKEN）；null 表示未知（旧版后端）。
		 */
		registrationOpen?: boolean | null;
		onclose: () => void;
		onauthenticated: (user: AuthUser) => void;
		onlogout: () => void;
	} = $props();

	let mode = $state<'login' | 'register'>('login');
	let username = $state('');
	let password = $state('');
	let registerToken = $state('');
	let showToken = $state(false);
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');

	const syncLabels: Record<CloudSyncState, string> = {
		idle: '云端同步未启用',
		connecting: '正在连接云端…',
		live: '云端同步已连接（实时）',
		polling: '实时连接不可用，正在定时轮询',
		paused: '页面在后台，同步已暂停',
		error: '云端同步暂时异常，正在重试',
		closed: '云端同步已断开'
	};

	let syncLabel = $derived(syncLabels[syncState] ?? '云端同步未启用');
	let registerBlocked = $derived(registrationOpen === false);

	// 后端说注册关了就别让用户白填一遍再吃 403。
	$effect(() => {
		if (registerBlocked && mode === 'register') mode = 'login';
	});

	function switchMode(next: 'login' | 'register'): void {
		if (busy) return;
		if (next === 'register' && registerBlocked) {
			error = '后端已关闭注册（已有账号且未配置 AUTH_REGISTER_TOKEN），请用已有账号登录。';
			return;
		}
		mode = next;
		error = '';
		notice = '';
	}

	function describe(err: unknown): string {
		if (err instanceof ApiError || err instanceof Error) return err.message;
		return String(err);
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		const name = username.trim();
		if (!name || !password) {
			error = '请填写用户名和密码。';
			return;
		}
		if (mode === 'register' && password.length < 8) {
			error = 'DSAPI 要求密码至少 8 位。';
			return;
		}

		busy = true;
		error = '';
		notice = '';
		try {
			if (mode === 'login') await login(name, password);
			else await register(name, password, registerToken);

			// 登录接口 200 不代表浏览器真的存下了 HttpOnly Cookie：
			// 跨站部署时 SameSite / Secure 配错会被静默丢弃，这里主动确认一次。
			const check = await me();
			if (!check.authenticated || !check.user) {
				throw new ApiError(
					'登录接口返回成功，但浏览器没有保存会话 Cookie。跨域部署时 DSAPI 必须使用 HTTPS，并下发 SameSite=None; Secure 的 Cookie；CORS 也要允许凭据（Access-Control-Allow-Credentials）。',
					{ kind: 'auth' }
				);
			}
			onauthenticated(check.user);
			onclose();
		} catch (err) {
			error = describe(err);
			if (mode === 'register' && error.includes('口令')) showToken = true;
		} finally {
			busy = false;
		}
	}

	async function signOut(): Promise<void> {
		if (busy) return;
		busy = true;
		error = '';
		notice = '';
		try {
			await logout();
			onlogout();
			onclose();
		} catch (err) {
			error = `退出登录失败：${describe(err)}`;
		} finally {
			busy = false;
		}
	}
</script>

<Sheet
	title="账号"
	subtitle={user ? '云端历史会保存到 DSAPI 账号' : '登录后可在多台设备之间同步对话历史'}
	{onclose}
>
	{#if user}
		<section class="block">
			<div class="profile">
				<div class="avatar" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</div>
				<div class="profile-text">
					<strong>{user.username}</strong>
					<span>{syncLabel}</span>
				</div>
			</div>

			<p class="help">
				发送的消息与回答会保存到 DSAPI 的账号目录，换一台设备登录同一账号即可继续。
				本机 localStorage 里的旧历史不会被自动上传；退出登录后，新对话回到只保存在本机的模式。
			</p>

			<div class="sync-note" class:bad={syncState === 'error'}>
				<Icon name={syncState === 'error' ? 'alert' : 'check'} size={15} />
				<span>{syncLabel}</span>
			</div>

			{#if error}
				<div class="alert" role="alert">
					<Icon name="alert" size={16} />
					<p>{error}</p>
				</div>
			{/if}

			<button type="button" class="ghost logout" onclick={signOut} disabled={busy}>
				<Icon name="user" size={15} />
				{busy ? '正在退出…' : '退出登录'}
			</button>
		</section>
	{:else}
		<div class="tabs" role="tablist" aria-label="登录或注册">
			<button
				type="button"
				role="tab"
				aria-selected={mode === 'login'}
				class:on={mode === 'login'}
				onclick={() => switchMode('login')}
			>
				登录
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={mode === 'register'}
				class:on={mode === 'register'}
				class:off={registerBlocked}
				disabled={registerBlocked}
				title={registerBlocked ? '后端已关闭注册（已有账号且未配置 AUTH_REGISTER_TOKEN）' : '注册新账号'}
				onclick={() => switchMode('register')}
			>
				注册
			</button>
		</div>
		{#if registerBlocked}
			<p class="register-closed" role="status">
				<Icon name="alert" size={14} />
				<span>后端已关闭注册：请用已有账号登录；要让别人注册，需要在 DSAPI 配置 <code>AUTH_REGISTER_TOKEN</code>。</span>
			</p>
		{/if}

		<form onsubmit={submit}>
			<label class="field">
				<span>用户名</span>
				<input
					bind:value={username}
					autocomplete="username"
					autocapitalize="off"
					spellcheck="false"
					placeholder="2-40 个字符"
					maxlength="40"
				/>
			</label>

			<label class="field">
				<span>密码</span>
				<input
					type="password"
					bind:value={password}
					autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
					placeholder={mode === 'register' ? '至少 8 位' : '输入密码'}
				/>
			</label>

			{#if mode === 'register'}
				<button type="button" class="token-toggle" onclick={() => (showToken = !showToken)}>
					{showToken ? '收起注册口令' : '有注册口令？（可选）'}
				</button>
				{#if showToken}
					<label class="field">
						<span>注册口令</span>
						<input
							bind:value={registerToken}
							autocomplete="off"
							autocapitalize="off"
							spellcheck="false"
							placeholder="DSAPI 的 AUTH_REGISTER_TOKEN，首个账号不需要"
						/>
					</label>
				{/if}
			{/if}

			{#if error}
				<div class="alert" role="alert">
					<Icon name="alert" size={16} />
					<p>{error}</p>
				</div>
			{/if}
			{#if notice}<p class="notice">{notice}</p>{/if}

			<button
				type="submit"
				class="primary submit"
				disabled={busy || !username.trim() || !password}
			>
				{busy ? '正在提交…' : mode === 'login' ? '登录' : '注册并登录'}
			</button>
		</form>

		<p class="help">
			DSAPI 的第一个账号可以直接注册；之后需要服务端配置 <code>AUTH_REGISTER_TOKEN</code>，
			并在这里填写同一个口令。登录状态由 HttpOnly Cookie 保存，页面不会读取、记录或长期保存密码。
		</p>
	{/if}

	{#snippet footer()}
		<div class="foot-row">
			<button type="button" class="ghost" onclick={onclose}>关闭</button>
		</div>
	{/snippet}
</Sheet>

<style>
	.block {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.profile {
		display: flex;
		align-items: center;
		gap: 11px;
		padding: 2px 0 6px;
	}

	.avatar {
		width: 42px;
		height: 42px;
		flex: none;
		border-radius: 12px;
		display: grid;
		place-items: center;
		background: var(--accent-soft);
		border: 1px solid var(--accent-line);
		color: var(--accent-deep);
		font-family: var(--font-kai);
		font-size: 20px;
		font-weight: 700;
	}

	.profile-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.profile-text strong {
		font-family: var(--font-song);
		font-size: 16px;
		line-height: 1.4;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.profile-text span {
		font-family: var(--font-ui);
		font-size: 11.5px;
		color: var(--ink-mute);
	}

	.help {
		margin: 8px 0 0;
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

	.tabs button.off,
	.tabs button:disabled {
		opacity: 0.42;
		cursor: not-allowed;
	}

	.register-closed {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin: 9px 2px 2px;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.6;
		color: var(--ink-mute);
	}

	.register-closed :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--cinnabar);
	}

	.register-closed code {
		font-family: var(--font-mono);
		font-size: 0.92em;
		background: rgba(47, 107, 95, 0.07);
		border-radius: 4px;
		padding: 1px 4px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin-bottom: 10px;
	}

	.field > span {
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 600;
		color: var(--ink-soft);
	}

	.field input {
		height: 40px;
		width: 100%;
		border: 1px solid var(--line-strong);
		border-radius: 9px;
		background: var(--card);
		padding: 0 11px;
		font-family: var(--font-ui);
		font-size: 14px;
	}

	.field input:focus {
		outline: none;
		border-color: var(--accent);
		box-shadow: 0 0 0 3px rgba(47, 107, 95, 0.1);
	}

	.token-toggle {
		border: 0;
		background: transparent;
		padding: 2px 0;
		margin: 0 0 8px;
		color: var(--accent-deep);
		font-family: var(--font-ui);
		font-size: 11.5px;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.alert {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		margin: 4px 0 10px;
		padding: 8px 10px;
		border-radius: 9px;
		background: var(--cinnabar-soft);
		border: 1px solid rgba(178, 69, 47, 0.22);
		color: #8e3422;
		font-family: var(--font-ui);
		font-size: 12px;
		line-height: 1.6;
	}

	.alert p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.alert :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.notice {
		margin: 0 0 10px;
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--accent-deep);
	}

	.primary,
	.ghost {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 38px;
		padding: 0 14px;
		border-radius: 9px;
		font-family: var(--font-ui);
		font-size: 13px;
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

	.ghost:hover:not(:disabled) {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.submit {
		width: 100%;
		height: 42px;
		margin-top: 2px;
	}

	.sync-note {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 12px;
		padding: 7px 10px;
		border-radius: 9px;
		background: var(--accent-soft);
		color: var(--accent-deep);
		font-family: var(--font-ui);
		font-size: 11.5px;
	}

	.sync-note.bad {
		background: var(--cinnabar-soft);
		color: #8e3422;
	}

	.logout {
		align-self: flex-start;
		margin-top: 14px;
	}

	.foot-row {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
