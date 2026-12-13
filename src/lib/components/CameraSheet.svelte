<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		describeCameraError,
		getCameraSupport,
		grabVideoFrame,
		stopStream,
		type CameraErrorInfo
	} from '$lib/camera';
	import Icon from './Icon.svelte';

	let {
		onclose,
		oncapture,
		onfallback
	}: {
		onclose: () => void;
		oncapture: (blob: Blob) => void;
		/** 实时摄像头不可用时，请求页面打开系统相机 <input capture>。 */
		onfallback: () => void;
	} = $props();

	type Phase = 'starting' | 'live' | 'error' | 'preview';

	let phase = $state<Phase>('starting');
	let errorInfo = $state<CameraErrorInfo | null>(null);
	let facing = $state<'environment' | 'user'>('environment');
	let ready = $state(false);
	let capturing = $state(false);
	let video = $state<HTMLVideoElement | null>(null);
	let shotUrl = $state<string | null>(null);

	let stream: MediaStream | null = null;
	let shotBlob: Blob | null = null;
	let mounted = true;
	let closed = false;
	let fallbackTried = false;
	let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
	let generation = 0;

	onMount(() => {
		mounted = true;
		void start();
		return () => {
			mounted = false;
			if (fallbackTimer) {
				clearTimeout(fallbackTimer);
				fallbackTimer = null;
			}
			stopStream(stream);
			stream = null;
			if (video) video.srcObject = null;
			revokeShot();
		};
	});

	function revokeShot(): void {
		if (shotUrl) {
			URL.revokeObjectURL(shotUrl);
			shotUrl = null;
		}
		shotBlob = null;
	}

	function scheduleFallback(): void {
		if (fallbackTried || !mounted) return;
		fallbackTried = true;
		// 先让错误提示渲染出来，再尝试自动降级；即使被浏览器拦截，
		// 用户也能在面板上手动点「系统相机」。
		fallbackTimer = setTimeout(() => {
			fallbackTimer = null;
			if (mounted && !closed) onfallback();
		}, 550);
	}

	function fail(info: CameraErrorInfo): void {
		phase = 'error';
		errorInfo = info;
		stopStream(stream);
		stream = null;
		if (video) video.srcObject = null;
		scheduleFallback();
	}

	async function start(nextFacing: 'environment' | 'user' = facing): Promise<void> {
		if (!mounted || closed) return;
		const gen = ++generation;
		revokeShot();
		ready = false;
		errorInfo = null;
		phase = 'starting';
		stopStream(stream);
		stream = null;

		const support = getCameraSupport();
		if (!support.live) {
			fail({
				title: '当前环境不能实时预览',
				message: support.reason,
				hint: '可以直接用系统相机拍；EdgeOne Pages 默认提供 HTTPS，部署后就能实时预览。'
			});
			return;
		}

		let timer: ReturnType<typeof setTimeout> | null = null;
		try {
			const mediaPromise = navigator.mediaDevices.getUserMedia({
				audio: false,
				video: {
					facingMode: { ideal: nextFacing },
					width: { ideal: 1920 },
					height: { ideal: 1440 }
				}
			});
			const timeoutPromise = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					reject(Object.assign(new Error('摄像头启动超时'), { name: 'TimeoutError' }));
				}, 12000);
			});

			const media = await Promise.race([mediaPromise, timeoutPromise]);

			// 超时后 getUserMedia 才返回的情况：把迟到的流关掉，避免摄像头一直亮着。
			mediaPromise
				.then((late) => {
					if (!mounted || closed || stream !== late) stopStream(late);
				})
				.catch(() => undefined);

			if (!mounted || closed || gen !== generation) {
				stopStream(media);
				return;
			}
			stream = media;
			phase = 'live';
			await tick();
			if (!mounted || closed || gen !== generation) {
				stopStream(stream);
				stream = null;
				return;
			}
			if (video) {
				video.srcObject = stream;
				await video.play().catch(() => undefined);
			}
			ready = true;
		} catch (err) {
			if (!mounted || closed || gen !== generation) return;
			fail(describeCameraError(err));
		} finally {
			if (timer) clearTimeout(timer);
		}
	}

	async function capture(): Promise<void> {
		if (!video || phase !== 'live' || capturing) return;
		capturing = true;
		try {
			const blob = await grabVideoFrame(video, {
				mirror: facing === 'user'
			});
			shotBlob = blob;
			shotUrl = URL.createObjectURL(blob);
			stopStream(stream);
			stream = null;
			if (video) video.srcObject = null;
			phase = 'preview';
		} catch (err) {
			fail({
				title: '拍照失败',
				message: err instanceof Error ? err.message : String(err),
				hint: '再试一次；如果仍然失败，请改用系统相机。'
			});
		} finally {
			capturing = false;
		}
	}

	function retake(): void {
		if (closed) return;
		revokeShot();
		void start();
	}

	function useShot(): void {
		if (!shotBlob) return;
		const blob = shotBlob;
		shotBlob = null;
		oncapture(blob);
	}

	function flip(): void {
		if (closed) return;
		facing = facing === 'environment' ? 'user' : 'environment';
		void start(facing);
	}

	function manualFallback(): void {
		if (fallbackTimer) {
			clearTimeout(fallbackTimer);
			fallbackTimer = null;
		}
		fallbackTried = true;
		onfallback();
	}

	function close(): void {
		if (closed) return;
		closed = true;
		onclose();
	}
</script>

<div class="camera" role="dialog" aria-modal="true" aria-label="拍照">
	<div class="stage">
		{#if phase === 'live' || phase === 'starting'}
			<video
				bind:this={video}
				class:mirror={facing === 'user'}
				autoplay
				playsinline
				muted
				onloadedmetadata={() => (ready = true)}
			></video>
		{:else if phase === 'preview' && shotUrl}
			<img class="shot-preview" src={shotUrl} alt="刚刚拍下的照片" />
		{/if}

		<div class="topbar">
			<button type="button" class="round-dark" onclick={close} aria-label="关闭拍照">
				<Icon name="close" size={20} stroke={2.1} />
			</button>
			{#if phase === 'live' || phase === 'starting'}
				<button
					type="button"
					class="round-dark"
					onclick={flip}
					disabled={phase === 'starting'}
					aria-label="切换前后摄像头"
					title="切换前后摄像头"
				>
					<Icon name="flip" size={20} />
				</button>
			{/if}
		</div>

		{#if phase === 'starting'}
			<div class="starting" aria-live="polite">
				<span class="spinner"></span>
				正在打开摄像头…
			</div>
			<p class="tiny">首次使用会弹出摄像头权限，请选择“允许”。</p>
		{:else if phase === 'live'}
			<p class="tiny">{ready ? '把想拍的内容放进取景框，然后按下面的快门。' : '正在获取画面…'}</p>
		{:else if phase === 'error' && errorInfo}
			<div class="error-panel" role="alert">
				<div class="error-icon"><Icon name="alert" size={22} /></div>
				<h2>{errorInfo.title}</h2>
				<p class="reason">{errorInfo.message}</p>
				<p class="hint">{errorInfo.hint}</p>
				<div class="error-actions">
					<button type="button" class="primary" onclick={manualFallback}>
						<Icon name="camera" size={17} />
						用系统相机
					</button>
					<button type="button" class="ghost" onclick={() => void start()}>
						<Icon name="refresh" size={16} />
						重试
					</button>
				</div>
			</div>
		{:else if phase === 'preview'}
			<div class="preview-actions">
				<button type="button" class="ghost-light" onclick={retake}>
					<Icon name="refresh" size={17} />
					重拍
				</button>
				<button type="button" class="primary" onclick={useShot}>
					<Icon name="check" size={18} />
					使用照片
				</button>
			</div>
		{/if}
	</div>

	<div class="footer">
		{#if phase === 'live'}
			<button
				type="button"
				class="shutter"
				onclick={() => void capture()}
				disabled={!ready || capturing}
				aria-label="拍照"
			>
				<span></span>
			</button>
			<p class="note">拍照后会压缩（长边 ≤1920 · JPEG 0.92）并自动作为附件发送</p>
		{:else if phase === 'preview'}
			<p class="note">照片会压缩（长边 ≤1920 · JPEG 0.92），确认后立即发送</p>
		{:else if phase === 'error'}
			<p class="note">也可以关闭相机，用输入框旁的「图片」按钮从相册选择</p>
		{:else}
			<p class="note">正在准备摄像头…</p>
		{/if}
	</div>
</div>

<style>
	.camera {
		position: fixed;
		inset: 0;
		z-index: 100;
		display: flex;
		flex-direction: column;
		background: #0b0e0c;
		color: #f4f0e6;
		animation: ds-fade-up 0.18s ease-out;
	}

	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
	}

	video {
		width: 100%;
		height: 100%;
		object-fit: cover;
		background: #000;
	}

	video.mirror {
		transform: scaleX(-1);
	}

	.shot-preview {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}

	.topbar {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		display: flex;
		justify-content: space-between;
		padding: calc(10px + var(--safe-top)) 12px 24px;
		background: linear-gradient(rgba(0, 0, 0, 0.55), transparent);
	}

	.round-dark {
		width: 40px;
		height: 40px;
		border: 1px solid rgba(255, 255, 255, 0.18);
		border-radius: 50%;
		background: rgba(18, 22, 19, 0.55);
		color: #f6f2e7;
		display: grid;
		place-items: center;
		padding: 0;
		backdrop-filter: blur(6px);
		-webkit-tap-highlight-color: transparent;
	}

	.round-dark:hover {
		background: rgba(47, 107, 95, 0.75);
	}

	.starting {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		font-family: var(--font-ui);
		font-size: 14px;
		color: #d9d4c6;
		background: rgba(8, 10, 9, 0.35);
		pointer-events: none;
	}

	.spinner {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 2px solid rgba(255, 255, 255, 0.25);
		border-top-color: #f6f2e7;
		animation: ds-spin 0.8s linear infinite;
	}

	.tiny {
		position: absolute;
		left: 16px;
		right: 16px;
		bottom: 14px;
		margin: 0;
		text-align: center;
		font-family: var(--font-ui);
		font-size: 12px;
		color: rgba(246, 242, 231, 0.72);
		text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
		pointer-events: none;
	}

	.error-panel {
		margin: 0 22px;
		padding: 22px 20px 18px;
		max-width: 420px;
		width: calc(100% - 44px);
		background: var(--card);
		color: var(--ink);
		border-radius: 18px;
		box-shadow: var(--shadow-lg);
		text-align: center;
	}

	.error-icon {
		width: 42px;
		height: 42px;
		margin: 0 auto 10px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		background: var(--cinnabar-soft);
		color: var(--cinnabar);
	}

	.error-panel h2 {
		margin: 0 0 6px;
		font-family: var(--font-kai);
		font-size: 19px;
		font-weight: 700;
	}

	.reason {
		margin: 0 0 8px;
		font-size: 14px;
		line-height: 1.65;
		color: var(--ink-soft);
	}

	.hint {
		margin: 0 0 16px;
		font-family: var(--font-ui);
		font-size: 12.5px;
		line-height: 1.65;
		color: var(--ink-mute);
	}

	.error-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: center;
	}

	.primary,
	.ghost,
	.ghost-light {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: 42px;
		padding: 0 16px;
		border-radius: 999px;
		font-family: var(--font-ui);
		font-size: 13px;
		font-weight: 600;
		border: 1px solid transparent;
		-webkit-tap-highlight-color: transparent;
	}

	.primary {
		background: var(--accent);
		color: #fbf7ec;
	}

	.primary:hover {
		background: var(--accent-deep);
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

	.ghost-light {
		background: rgba(255, 255, 255, 0.1);
		border-color: rgba(255, 255, 255, 0.28);
		color: #f6f2e7;
	}

	.ghost-light:hover {
		background: rgba(255, 255, 255, 0.18);
	}

	.preview-actions {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(82px + var(--safe-bottom));
		display: flex;
		justify-content: center;
		gap: 10px;
		padding: 0 16px;
	}

	.footer {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		padding: 16px 20px calc(18px + var(--safe-bottom));
		background: #0b0e0c;
	}

	.shutter {
		width: 72px;
		height: 72px;
		border-radius: 50%;
		border: 3px solid rgba(246, 242, 231, 0.85);
		background: transparent;
		padding: 5px;
		-webkit-tap-highlight-color: transparent;
	}

	.shutter span {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 50%;
		background: #f6f2e7;
		transition: transform 0.12s ease;
	}

	.shutter:active:not(:disabled) span {
		transform: scale(0.9);
	}

	.shutter:disabled {
		opacity: 0.4;
	}

	.note {
		margin: 0;
		font-family: var(--font-ui);
		font-size: 11px;
		line-height: 1.5;
		color: rgba(246, 242, 231, 0.55);
		text-align: center;
	}

	@media (min-width: 900px) {
		.camera {
			background: rgba(8, 10, 9, 0.94);
		}

		.stage {
			max-width: 880px;
			width: 100%;
			margin: 0 auto;
			max-height: 70vh;
			border-radius: 16px;
			overflow: hidden;
			margin-top: calc(28px + var(--safe-top));
		}

		.footer {
			background: transparent;
		}

		.shot-preview {
			border-radius: 12px;
		}
	}
</style>
