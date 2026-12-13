<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { ApiError, askStream } from '$lib/api';
	import { me, type AuthUser } from '$lib/auth';
	import {
		appendMessage as appendCloudMessage,
		attachmentPayloads,
		createConversation,
		deleteConversation,
		getConversation,
		listConversations,
		renameConversation,
		subscribeConversationEvents,
		type CloudConversationSummary,
		type CloudMessage,
		type CloudSyncState,
		type ConversationEvent,
		type ConversationSubscription
	} from '$lib/cloud';
	import { MAX_ATTACHMENTS, MAX_HISTORY, STUDY_PROMPT } from '$lib/constants';
	import { getCameraSupport } from '$lib/camera';
	import { createAttachment, revokeAttachment } from '$lib/image';
	import {
		describeAskError,
		fetchModels,
		loadIncludeThinking,
		loadSelectedModel,
		modelById,
		modelSupportsImages,
		pickModel,
		saveIncludeThinking,
		saveSelectedModel,
		unavailableHint,
		type ModelCatalog
	} from '$lib/models';
	import {
		clearHistory as clearStoredHistory,
		loadHistory,
		makeHistoryEntry,
		saveHistory
	} from '$lib/history';
	import {
		composePrompt,
		hasStudyPrompt,
		loadStudyPromptEnabled,
		prefillPrompt,
		stripStudyPrompt,
		withStudyPrompt
	} from '$lib/prompt';
	import { copyText } from '$lib/utils';
	import type { Attachment, ChatMessage, HistoryEntry, StoredAttachment } from '$lib/types';
	import {
		canRetry,
		countTasks,
		createTask,
		isRunning,
		markStreaming,
		pushTask,
		settleTask,
		updateTask,
		type AskTask
	} from '$lib/tasks';
	import AccountSheet from '$lib/components/AccountSheet.svelte';
	import CameraSheet from '$lib/components/CameraSheet.svelte';
	import Composer from '$lib/components/Composer.svelte';
	import HistorySheet from '$lib/components/HistorySheet.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Message from '$lib/components/Message.svelte';
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import TaskSidebar from '$lib/components/TaskSidebar.svelte';

	type Toast = { id: string; text: string; tone: 'info' | 'ok' | 'warn' | 'error' };

	const initialStudyPromptEnabled = loadStudyPromptEnabled();
	let studyPromptEnabled = $state(initialStudyPromptEnabled);
	let messages = $state<ChatMessage[]>([]);
	let draft = $state(prefillPrompt(initialStudyPromptEnabled));
	let attachments = $state<Attachment[]>([]);
	let deepthink = $state(false);
	let search = $state(false);
	let busy = $state(false);
	let processing = $state(false);

	// 模型目录（GET /api/models）：拿不到时保持 null，全部走服务端默认模型。
	let modelCatalog = $state<ModelCatalog | null>(null);
	let selectedModel = $state(loadSelectedModel());
	let includeThinking = $state(loadIncludeThinking());
	let modelsLoading = $state(false);

	let modelList = $derived(modelCatalog?.models ?? []);
	let currentModel = $derived(modelById(modelCatalog, selectedModel));
	let modelHint = $derived(unavailableHint(modelCatalog, selectedModel));
	let imagesAllowed = $derived(modelSupportsImages(modelCatalog, selectedModel));

	let history = $state<HistoryEntry[]>([]);
	let historyOpen = $state(false);
	let settingsOpen = $state(false);
	let cameraOpen = $state(false);
	let accountOpen = $state(false);
	let lightbox = $state<{ url: string; alt: string } | null>(null);
	let toasts = $state<Toast[]>([]);

	// 云端账号与跨设备历史。
	let account = $state<AuthUser | null>(null);
	let cloudConversations = $state<CloudConversationSummary[]>([]);
	let cloudState = $state<CloudSyncState>('idle');
	let cloudError = $state<string | null>(null);
	let currentConversationId = $state<string | null>(null);
	let loadingConversationId = $state<string | null>(null);
	/** /api/auth/me 的 registration_open；null = 还不知道（旧版后端）。 */
	let registrationOpen = $state<boolean | null>(null);

	// 已提交任务（侧栏）：只在内存里，刷新后由云端历史接管。
	let tasks = $state<AskTask[]>([]);
	let tasksOpen = $state(false);
	/** 当前会话里最近一次提交的任务 id，用于侧栏高亮。 */
	let lastTaskId = $state('');

	let taskCounts = $derived(countTasks(tasks));

	let cloudSubscription: ConversationSubscription | null = null;
	let cloudRefreshSeq = 0;
	let cloudReadyCount = 0;
	const pendingDeletes = new Set<string>();

	let historyBadge = $derived(account ? cloudConversations.length : history.length);

	let scroller = $state<HTMLElement | null>(null);
	let composer = $state<{ focus: () => void } | null>(null);
	let captureInput = $state<HTMLInputElement | null>(null);

	let controller: AbortController | null = null;
	let stick = $state(true);
	let scrollRaf = 0;
	let toastSeq = 0;
	const toastTimers = new Set<ReturnType<typeof setTimeout>>();

	const suggestions = [
		{
			title: '解释一段代码',
			desc: '逐行讲解，指出可能的坑',
			prompt: '请逐行解释下面这段代码，并指出潜在的问题：\n\n```\n\n```'
		},
		{
			title: '写一段文案',
			desc: '先给初稿，再一起修改',
			prompt: '帮我写一段简洁、自然的中文介绍，主题是：'
		},
		{
			title: '看看这张图',
			desc: '用「图片」或「拍一张」提问',
			prompt: '请仔细看看这张图片，把里面的关键信息讲给我听。'
		}
	];

	const EMPTY_REPLY = '（后端没有返回文字内容）';

	onMount(() => {
		history = loadHistory();
		void tick().then(() => scrollToBottom());
		void restoreSession();
		void refreshModels();
	});

	// ---------------------------------------------------------------- 模型目录

	/**
	 * 读取后端的模型目录。失败时保持静默：旧版 DSAPI 没有 /api/models，
	 * 设备未配对 / 跨域被拦也一样，这时不传 model 反而最稳。
	 */
	async function refreshModels(options: { toast?: boolean } = {}): Promise<void> {
		if (modelsLoading) return;
		modelsLoading = true;
		try {
			const catalog = await fetchModels();
			modelCatalog = catalog;
			const next = pickModel(catalog, selectedModel);
			if (next !== selectedModel) {
				selectedModel = next;
				saveSelectedModel(next);
			}
			if (options.toast) {
				const ready = catalog.models.filter((item) => item.available).length;
				toast(
					`已读取模型目录：${catalog.models.length} 个后端，其中 ${ready} 个可用`,
					ready > 0 ? 'ok' : 'warn'
				);
			}
		} catch {
			modelCatalog = null;
		} finally {
			modelsLoading = false;
		}
	}

	function handleModelChange(id: string): void {
		selectedModel = id;
		saveSelectedModel(id);
		const model = modelById(modelCatalog, id);
		if (model && !model.available) {
			toast(model.hint || `${model.label} 当前不可用`, 'warn');
		}
		if (model && !model.supports_images && attachments.length > 0) {
			toast('这个模型不支持图片：附件会先留着，发送前请换回支持图片的模型或移除附件', 'warn');
		}
	}

	function handleIncludeThinkingChange(enabled: boolean): void {
		includeThinking = enabled;
		saveIncludeThinking(enabled);
	}

	// ---------------------------------------------------------------- 任务侧栏

	/**
	 * 点任务卡片：把对应的回答滚到视野中间。
	 *
	 * 只有“当前对话里的任务”才定位——任务可能属于别的云端对话（用户切过对话），
	 * 那种情况下硬切会丢当前草稿，直接引导去「历史」更稳。
	 */
	function focusTask(task: AskTask): void {
		tasksOpen = false;
		if (task.conversationId && task.conversationId !== currentConversationId) {
			toast('这条任务在另一个云端对话里，请到「历史」打开', 'info');
			return;
		}
		const element =
			typeof document !== 'undefined'
				? document.getElementById(`msg-${task.assistantMessageId}`)
				: null;
		if (!element) {
			toast('这条任务已经不在当前对话里了', 'info');
			return;
		}
		stick = false;
		element.scrollIntoView({ block: 'center', behavior: 'smooth' });
	}

	/** 重试：同一段文字 + 原模型重发一次；图片没法复用，明确告知。 */
	function retryTask(task: AskTask): void {
		if (busy) {
			toast('正在回答，等这次结束再重试', 'warn');
			return;
		}
		if (!canRetry(task)) {
			toast('这条已经完成了，不需要重试', 'info');
			return;
		}
		if (task.model && modelById(modelCatalog, task.model)) {
			selectedModel = task.model;
			saveSelectedModel(task.model);
		}
		draft = task.prompt === '（学习提示词）' ? '' : task.prompt;
		if (task.hasImages) {
			toast('重试只重发文字：需要图片请重新添加', 'warn');
		}
		tasksOpen = false;
		void tick().then(() => composer?.focus());
		void send();
	}

	function handleStudyPromptChange(enabled: boolean): void {
		studyPromptEnabled = enabled;
		if (enabled) {
			if (!hasStudyPrompt(draft)) draft = withStudyPrompt(draft, true);
		} else if (draft.trim() === STUDY_PROMPT) {
			draft = '';
		}
	}

	onDestroy(() => {
		controller?.abort();
		cloudSubscription?.close();
		cloudSubscription = null;
		for (const timer of toastTimers) clearTimeout(timer);
		toastTimers.clear();
		if (scrollRaf) cancelAnimationFrame(scrollRaf);
		for (const attachment of attachments) revokeAttachment(attachment);
		for (const message of messages) {
			for (const attachment of message.attachments ?? []) revokeAttachment(attachment);
		}
	});

	// ---------------------------------------------------------------- 账号 / 云端历史

	async function restoreSession(): Promise<void> {
		try {
			const result = await me();
			registrationOpen = result.registration_open ?? null;
			if (result.authenticated && result.user) enableCloud(result.user, { silent: true });
		} catch {
			// 旧版 DSAPI 没有账号接口，或后端暂时不可达：保持未登录的本地模式。
		}
	}

	/** 打开账号面板前重新确认一次注册开关，避免用户照着旧状态白填。 */
	async function openAccount(): Promise<void> {
		accountOpen = true;
		if (account) return;
		try {
			const result = await me();
			registrationOpen = result.registration_open ?? null;
		} catch {
			/* 后端不可达：保持未知，注册页照旧可用 */
		}
	}

	function enableCloud(user: AuthUser, options: { silent?: boolean } = {}): void {
		cloudRefreshSeq += 1;
		account = user;
		cloudError = null;
		cloudConversations = [];
		currentConversationId = null;
		cloudState = 'connecting';
		cloudReadyCount = 0;
		cloudSubscription?.close();
		cloudSubscription = subscribeConversationEvents({
			onEvent: handleCloudEvent,
			onPoll: () => refreshCloud({ source: 'poll' }),
			pollIntervalMs: 15_000
		});
		void refreshCloud({ source: 'initial' });
		// /api/models 需要鉴权：未登录时挂载阶段的读取会 401，登录后补一次。
		if (!modelCatalog) void refreshModels();
		if (!options.silent) toast(`已登录 ${user.username}，云端历史已启用`, 'ok');
	}

	function disableCloud(message: string | null = null): void {
		cloudRefreshSeq += 1;
		cloudSubscription?.close();
		cloudSubscription = null;
		account = null;
		cloudConversations = [];
		currentConversationId = null;
		cloudState = 'idle';
		cloudError = message;
		// 退出后模型目录可能就读不到了（只有账号会话、没有设备 Cookie 的部署）。
		// 重新读一次：读不到就收起选择器，而不是留一个点了会 401 的控件。
		void refreshModels();
	}

	function handleAuthenticated(user: AuthUser): void {
		enableCloud(user);
	}

	function handleLogout(): void {
		const hadCloudThread = currentConversationId !== null;
		disableCloud();
		if (hadCloudThread) clearThread();
		toast('已退出登录，之后的对话只保存在本机', 'info');
	}

	function expireCloudSession(): void {
		const message = '云端历史的登录已失效，请重新登录。当前聊天仍可继续使用。';
		disableCloud(message);
		toast(message, 'warn');
	}

	function summaryTime(summary: CloudConversationSummary): number {
		const raw = summary.updated_at ?? summary.created_at;
		const at = raw ? Date.parse(raw) : NaN;
		return Number.isFinite(at) ? at : 0;
	}

	function upsertCloudConversation(summary: CloudConversationSummary): void {
		if (!account) return;
		if (summary.deleted) {
			removeCloudConversation(summary.id);
			return;
		}
		const next = cloudConversations.filter((item) => item.id !== summary.id);
		next.push(summary);
		next.sort((a, b) => summaryTime(b) - summaryTime(a));
		cloudConversations = next.slice(0, 200);
	}

	function removeCloudConversation(id: string): void {
		cloudConversations = cloudConversations.filter((item) => item.id !== id);
	}

	function handleCloudEvent(event: ConversationEvent): void {
		switch (event.type) {
			case 'status':
				cloudState = event.state;
				if (
					(event.state === 'live' || event.state === 'polling') &&
					cloudError?.startsWith('云端历史实时连接')
				) {
					cloudError = null;
				}
				break;
			case 'ready':
				// 第一次 ready 紧跟在初始列表之后；之后每次重连都补一次完整列表，
				// 把断开期间的变更（包括删除）追平。
				if (cloudReadyCount > 0) void refreshCloud({ source: 'resync' });
				cloudReadyCount += 1;
				break;
			case 'conversation':
				upsertCloudConversation(event.conversation);
				break;
			case 'deleted':
				removeCloudConversation(event.id);
				if (currentConversationId === event.id) {
					currentConversationId = null;
					if (!busy) clearThread();
					if (!pendingDeletes.has(event.id)) {
						toast(
							event.title
								? `对话「${event.title}」已在其他设备删除`
								: '当前对话已在其他设备删除',
							'warn'
						);
					}
				}
				break;
			case 'error':
				cloudError = event.message;
				if (event.kind === 'auth' && event.fatal) expireCloudSession();
				break;
		}
	}

	async function refreshCloud(options: { source?: 'initial' | 'resync' | 'poll' | 'manual' } = {}): Promise<void> {
		if (!account) return;
		const userId = account.id;
		const seq = ++cloudRefreshSeq;
		const startedAt = Date.now();
		try {
			const result = await listConversations({ limit: 100 });
			if (!account || account.id !== userId || seq !== cloudRefreshSeq) return;
			const remoteIds = new Set(result.conversations.map((item) => item.id));
			// 拉取期间刚创建/刚追加的对话可能还没出现在结果里，保留下来避免闪没。
			const stillLocal = cloudConversations.filter(
				(item) => !remoteIds.has(item.id) && summaryTime(item) >= startedAt - 5000
			);
			cloudConversations = [...result.conversations, ...stillLocal]
				.sort((a, b) => summaryTime(b) - summaryTime(a))
				.slice(0, 200);
			cloudError = null;
		} catch (err) {
			if (!account || account.id !== userId || seq !== cloudRefreshSeq) return;
			if (err instanceof ApiError && err.kind === 'auth') {
				expireCloudSession();
				return;
			}
			cloudError = `读取云端历史失败：${describeError(err)}`;
		}
	}

	function handleCloudFailure(err: unknown, prefix: string): void {
		if (err instanceof ApiError && err.kind === 'auth') {
			expireCloudSession();
			return;
		}
		toast(`${prefix}：${describeError(err)}`, 'warn');
	}

	function cloudTitle(rawPrompt: string): string {
		const title = rawPrompt.replace(/\s+/g, ' ').trim().slice(0, 40);
		return title || '图片对话';
	}

	async function ensureCloudConversation(rawPrompt: string, model = ''): Promise<string> {
		if (currentConversationId) return currentConversationId;
		const created = await createConversation({
			title: cloudTitle(rawPrompt),
			model: model || undefined
		});
		if (!account) throw new ApiError('登录状态已失效', { kind: 'auth' });
		currentConversationId = created.id;
		upsertCloudConversation(created.conversation);
		return created.id;
	}

	function cloudMessageToChat(
		message: CloudMessage,
		conversationId: string,
		index: number
	): ChatMessage {
		const at = message.created_at ? Date.parse(message.created_at) : NaN;
		return {
			id: message.id || `cloud-${conversationId}-${index}`,
			role: message.role === 'user' ? 'user' : 'assistant',
			text: message.text,
			at: Number.isFinite(at) ? at : Date.now(),
			thinking: message.thinking,
			model: message.model,
			files: message.attachments,
			cloud: true,
			conversationId
		};
	}

	function clearThread(): void {
		for (const message of messages) {
			for (const attachment of message.attachments ?? []) revokeAttachment(attachment);
		}
		messages = [];
	}

	async function openCloudConversation(conversation: CloudConversationSummary): Promise<void> {
		if (busy) {
			toast('正在回答，等这次结束再切换对话', 'warn');
			return;
		}
		if (loadingConversationId) return;
		const userId = account?.id;
		loadingConversationId = conversation.id;
		cloudError = null;
		try {
			const loaded = await getConversation(conversation.id);
			if (!account || account.id !== userId) return;
			clearThread();
			messages = loaded.messages.map((message, index) =>
				cloudMessageToChat(message, loaded.id, index)
			);
			currentConversationId = loaded.id;
			// 接着上次的后端继续问：对话记录里存了 model，目录里还有它就切过去。
			if (loaded.model && modelById(modelCatalog, loaded.model)) {
				selectedModel = loaded.model;
				saveSelectedModel(loaded.model);
			}
			historyOpen = false;
			stick = true;
			await tick();
			await scrollToBottom();
			toast(`已打开云端对话：${loaded.title}`, 'ok');
		} catch (err) {
			if (!account) return;
			if (err instanceof ApiError && err.kind === 'auth') {
				expireCloudSession();
			} else {
				cloudError = `载入云端对话失败：${describeError(err)}`;
				toast(cloudError, 'warn');
			}
		} finally {
			loadingConversationId = null;
		}
	}

	function newConversation(): void {
		if (busy || processing) {
			toast(busy ? '正在回答，等这次结束再新建对话' : '图片还在处理中，请稍候', 'warn');
			return;
		}
		clearThread();
		for (const attachment of attachments) revokeAttachment(attachment);
		attachments = [];
		currentConversationId = null;
		draft = prefillPrompt(studyPromptEnabled);
		stick = true;
		void tick().then(() => composer?.focus());
		toast(account ? '已新建对话，下一条消息会写入云端历史' : '已新建对话', 'ok');
	}

	async function deleteCloudConversation(id: string): Promise<void> {
		if (busy && id === currentConversationId) {
			toast('正在回答，等这次结束再删除这个对话', 'warn');
			return;
		}
		pendingDeletes.add(id);
		try {
			await deleteConversation(id);
			removeCloudConversation(id);
			if (currentConversationId === id) {
				clearThread();
				currentConversationId = null;
			}
			toast('云端对话已删除', 'ok');
		} catch (err) {
			handleCloudFailure(err, '删除云端对话失败');
		} finally {
			pendingDeletes.delete(id);
		}
	}

	async function renameCloudConversation(id: string, title: string): Promise<void> {
		try {
			const summary = await renameConversation(id, title);
			upsertCloudConversation(summary);
			toast('云端对话已重命名', 'ok');
		} catch (err) {
			handleCloudFailure(err, '重命名失败');
		}
	}

	// ---------------------------------------------------------------- 提示

	function toast(text: string, tone: Toast['tone'] = 'info'): void {
		const id = `t${++toastSeq}`;
		toasts = [...toasts, { id, text, tone }].slice(-3);
		const timer = setTimeout(() => {
			toasts = toasts.filter((item) => item.id !== id);
			toastTimers.delete(timer);
		}, 4200);
		toastTimers.add(timer);
	}

	// ---------------------------------------------------------------- 滚动

	function nearBottom(): boolean {
		if (!scroller) return true;
		return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
	}

	function onScroll(): void {
		stick = nearBottom();
	}

	function scheduleScroll(): void {
		if (!stick || scrollRaf) return;
		scrollRaf = requestAnimationFrame(() => {
			scrollRaf = 0;
			void tick().then(() => {
				if (stick && scroller && !lightbox && !cameraOpen) {
					scroller.scrollTop = scroller.scrollHeight;
				}
			});
		});
	}

	async function scrollToBottom(smooth = false): Promise<void> {
		await tick();
		if (!scroller) return;
		scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
	}

	function jumpToBottom(): void {
		stick = true;
		void scrollToBottom(true);
	}

	// ---------------------------------------------------------------- 附件

	async function addFiles(files: File[]): Promise<void> {
		if (files.length === 0) return;
		if (!imagesAllowed) {
			toast(
				`${currentModel?.label ?? '当前模型'} 不支持图片输入：请在输入框左下角换成支持图片的模型`,
				'warn'
			);
			return;
		}
		if (processing) {
			toast('图片还在处理中，请稍候', 'warn');
			return;
		}
		const room = MAX_ATTACHMENTS - attachments.length;
		if (room <= 0) {
			toast(`最多只能添加 ${MAX_ATTACHMENTS} 张图片`, 'warn');
			return;
		}
		const picked = files.slice(0, room);
		if (files.length > room) {
			toast(`最多 ${MAX_ATTACHMENTS} 张，已忽略多余的 ${files.length - room} 张`, 'warn');
		}

		processing = true;
		try {
			for (const file of picked) {
				if (file.size > 25 * 1024 * 1024) {
					toast(`「${file.name}」超过 25MB，已跳过`, 'warn');
					continue;
				}
				try {
					const attachment = await createAttachment(file);
					attachments = [...attachments, attachment].slice(0, MAX_ATTACHMENTS);
				} catch (err) {
					toast(err instanceof Error ? err.message : '图片处理失败', 'error');
				}
			}
		} finally {
			processing = false;
		}
	}

	function removeAttachment(id: string): void {
		const found = attachments.find((item) => item.id === id);
		if (!found) return;
		revokeAttachment(found);
		attachments = attachments.filter((item) => item.id !== id);
	}

	// ---------------------------------------------------------------- 发送

	function isAbortError(err: unknown): boolean {
		return (err as { name?: string })?.name === 'AbortError';
	}

	function describeError(err: unknown): string {
		if (err instanceof ApiError) return err.message;
		if (err instanceof Error) return err.message;
		return String(err);
	}

	function applyDoneImages(reply: ChatMessage, images: string[] | undefined): void {
		if (!images || images.length === 0) return;
		reply.images = images.map((url, index) => ({
			url,
			alt: `回答图片 ${index + 1}`
		}));
	}

	async function send(extra: Attachment[] = []): Promise<void> {
		if (busy) {
			if (extra.length > 0) {
				attachments = [...attachments, ...extra].slice(0, MAX_ATTACHMENTS);
				toast('正在回答，照片先放进附件，等这次结束再发送', 'warn');
			}
			return;
		}

		const prompt = draft.trim();
		const outboundPrompt = composePrompt(prompt, { studyPrompt: studyPromptEnabled });
		// 气泡/云端历史只展示用户原文，不把预置的学习提示词写进去。
		const displayPrompt = stripStudyPrompt(prompt);
		const images = [...attachments, ...extra].slice(0, MAX_ATTACHMENTS);
		if (!prompt && images.length === 0) {
			toast('先输入问题，或加一张图片', 'warn');
			composer?.focus();
			return;
		}
		if (images.length > 0 && !imagesAllowed) {
			toast(
				`${currentModel?.label ?? '当前模型'} 不支持图片：请换成支持图片的模型，或去掉附件再发`,
				'warn'
			);
			return;
		}

		const modes = { deepthink, search };
		// 目录里没有这个模型时留空，让后端用自己的 DEFAULT_MODEL（兼容旧版 DSAPI）。
		const requestModel = currentModel ? currentModel.id : '';
		// 不可用也放行：用户可能刚在控制台配好账号，后端会给出确切原因。
		if (currentModel && !currentModel.available) {
			toast(
				`${currentModel.label} 当前不可用${modelHint ? `：${modelHint}` : ''}；仍会尝试，失败会显示原因`,
				'warn'
			);
		}
		const startedAt = performance.now();
		const startedDate = Date.now();
		const requestId = `${startedDate.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		// 登录状态在发送开始时确定：中途会话失效也不会把这条消息写进错误的本地/云端分支。
		const cloudUser = account;
		const cloudMode = cloudUser !== null;

		messages.push({
			id: `${requestId}-u`,
			role: 'user',
			text: displayPrompt || '（学习提示词）',
			attachments: images,
			at: startedDate,
			cloud: cloudMode || undefined
		});
		messages.push({
			id: `${requestId}-a`,
			role: 'assistant',
			text: '',
			at: startedDate,
			streaming: true,
			modes,
			cloud: cloudMode || undefined
		});
		const reply = messages[messages.length - 1];

		// 任务侧栏：提交即登记，之后只由流事件推进状态。
		tasks = pushTask(
			tasks,
			createTask({
				id: requestId,
				prompt: displayPrompt || '（学习提示词）',
				model: requestModel,
				hasImages: images.length > 0
			})
		);
		lastTaskId = requestId;

		draft = prefillPrompt(studyPromptEnabled);
		attachments = [];
		busy = true;
		stick = true;
		controller = new AbortController();
		const signal = controller.signal;

		void scrollToBottom();

		let pending = '';
		let pendingThinking = '';
		let flushTimer: ReturnType<typeof setTimeout> | null = null;

		const flushText = (): void => {
			if (flushTimer) {
				clearTimeout(flushTimer);
				flushTimer = null;
			}
			if (!pending && !pendingThinking) return;
			if (pending) {
				reply.text += pending;
				pending = '';
			}
			if (pendingThinking) {
				reply.thinking = (reply.thinking ?? '') + pendingThinking;
				pendingThinking = '';
			}
			scheduleScroll();
		};

		const queueFlush = (): void => {
			if (flushTimer) return;
			// 不要把每个 token 都渲染一次 Markdown；约 60ms 合并一帧。
			flushTimer = setTimeout(flushText, 60);
		};

		const queueText = (text: string): void => {
			pending += text;
			queueFlush();
		};

		const queueThinking = (text: string): void => {
			pendingThinking += text;
			queueFlush();
		};

		// 网页后端在公式/表格重渲染后可能发整段替换：直接覆盖，丢弃未刷的增量。
		const replaceText = (text: string): void => {
			if (flushTimer) {
				clearTimeout(flushTimer);
				flushTimer = null;
			}
			pending = '';
			if (pendingThinking) {
				reply.thinking = (reply.thinking ?? '') + pendingThinking;
				pendingThinking = '';
			}
			reply.text = text;
			scheduleScroll();
		};

		let conversationId: string | null = null;
		let userStored = false;
		let cloudTrouble = false;

		// 云端落库与提问并行：以前是「创建对话 → 写用户消息 → 才开始提问」，
		// 多等 1~2 个 RTT（图片还要先转 base64）才见到第一个字。
		// 现在先发请求，落库在后台跑；收尾写回答前再 await，顺序与原先一致。
		//
		// “用户消息不丢”的保证仍成立：落库失败照样回退本机历史；回答要写云端
		// 必须先等到用户消息落地（userStored + conversationId），不会写出孤儿回答。
		let persistUser: Promise<void> | null = null;
		if (cloudMode) {
			persistUser = (async () => {
				const owner = cloudUser;
				if (!account || account.id !== owner?.id) {
					throw new ApiError('账号已切换，已取消写入云端', { kind: 'server' });
				}
				const id = await ensureCloudConversation(displayPrompt, requestModel);
				if (!account || account.id !== owner?.id) {
					throw new ApiError('账号已切换，已取消写入云端', { kind: 'server' });
				}
				conversationId = id;
				const payload = await attachmentPayloads(images);
				const stored = await appendCloudMessage(id, {
					role: 'user',
					text: displayPrompt || '（学习提示词）',
					attachments: payload.length > 0 ? payload : undefined
				});
				if (!account || account.id !== owner?.id) {
					throw new ApiError('账号已切换，已取消写入云端', { kind: 'server' });
				}
				userStored = true;
				upsertCloudConversation(stored.conversation);
				tasks = updateTask(tasks, requestId, (task) =>
					task.conversationId ? task : { ...task, conversationId: id }
				);
			})().catch((err: unknown) => {
				cloudTrouble = true;
				handleCloudFailure(err, '云端保存用户消息失败');
			});
		}

		try {
			for await (const event of askStream({
				prompt: outboundPrompt,
				images: images.map((image) => image.file),
				deepthink: modes.deepthink,
				search: modes.search,
				model: requestModel,
				includeThinking,
				signal
			})) {
				if (event.type === 'delta') {
					// 第一段内容到达：任务从“排队中”进入“生成中”，侧栏开始走秒。
					tasks = updateTask(tasks, requestId, (item) =>
						item.status === 'queued' ? markStreaming(item) : item
					);
					queueText(event.text);
				} else if (event.type === 'replace') {
					tasks = updateTask(tasks, requestId, (item) =>
						item.status === 'queued' ? markStreaming(item) : item
					);
					replaceText(event.text);
				} else if (event.type === 'thinking') {
					tasks = updateTask(tasks, requestId, (item) =>
						item.status === 'queued' ? markStreaming(item) : item
					);
					queueThinking(event.text);
				} else if (event.type === 'done') {
					flushText();
					// done 里的全文是权威结果：即使之前有增量，也以它为准，
					// 避免网页后端公式重渲染导致流式内容截断。
					if (typeof event.text === 'string' && event.text && event.text !== reply.text) {
						reply.text = event.text;
					}
					applyDoneImages(reply, event.images);
					if (event.thinking) reply.thinking = event.thinking;
					if (event.model) reply.model = event.model;
					if (event.attachments && event.attachments.length > 0) {
						reply.files = event.attachments;
					}
				} else if (event.type === 'error') {
					flushText();
					// 原文交给下面的 catch 统一翻译，避免同一句话被处理两次。
					throw new ApiError(event.message, { kind: 'server' });
				}
			}

			flushText();
			if (!reply.text.trim() && (!reply.images || reply.images.length === 0)) {
				reply.text = EMPTY_REPLY;
			}
		} catch (err) {
			flushText();
			if (isAbortError(err)) {
				reply.stopped = true;
				tasks = updateTask(tasks, requestId, (item) =>
					isRunning(item)
						? settleTask(item, {
								status: 'stopped',
								textLength: reply.text.length,
								model: reply.model
							})
						: item
				);
			} else {
				// 模型相关错误（没有可用账号、未配 key、BROWSER_MODE=off）换成能照着做的说法。
				reply.error =
					err instanceof ApiError && err.kind === 'server'
						? describeAskError(err.message, modelCatalog, requestModel)
						: describeError(err);
				tasks = updateTask(tasks, requestId, (item) =>
					isRunning(item)
						? settleTask(item, {
								status: 'failed',
								error: reply.error,
								model: reply.model
							})
						: item
				);
				if (err instanceof ApiError && (err.kind === 'auth' || err.kind === 'network')) {
					toast('请求没有成功，可以打开右上角「设置」检查地址和令牌', 'warn');
				}
			}
		} finally {
			flushText();
			reply.streaming = false;
			reply.elapsed = performance.now() - startedAt;
			if (!reply.model && requestModel) reply.model = requestModel;

			// 等并行的云端落库收尾：之后才能拿到 conversationId 写回答。
			if (persistUser) await persistUser;
			tasks = updateTask(tasks, requestId, (item) =>
				isRunning(item)
					? settleTask(item, {
							status: 'done',
							textLength: reply.text.length,
							model: reply.model,
							conversationId: conversationId ?? undefined
						})
					: item
			);

			// 云端回答在“收尾”阶段写入；只有真有文字（或可保存的附件）才写，
			// 失败时带上错误标记，绝不保存空的 assistant 消息。
			if (cloudMode && cloudUser && account?.id !== cloudUser.id) {
				cloudTrouble = true;
			}
			if (cloudMode && cloudUser && account?.id === cloudUser.id && conversationId && userStored) {
				const savedFiles: StoredAttachment[] = (reply.files ?? []).filter((file) =>
					Boolean(file.data)
				);
				const realText = reply.text === EMPTY_REPLY ? '' : reply.text;
				const errorNote =
					reply.error && realText.trim() ? `\n\n（生成中断：${reply.error}）` : '';
				const assistantText = `${realText}${errorNote}`;
				if (assistantText.trim() || savedFiles.length > 0) {
					try {
						const stored = await appendCloudMessage(conversationId, {
							role: 'assistant',
							text: assistantText,
							thinking: reply.thinking,
							model: reply.model,
							attachments:
								savedFiles.length > 0
									? savedFiles.map((file) => ({
											name: file.name,
											mime_type: file.mime_type,
											data: String(file.data)
										}))
									: undefined
						});
						upsertCloudConversation(stored.conversation);
					} catch (err) {
						cloudTrouble = true;
						handleCloudFailure(err, '云端保存回答失败');
					}
				}
			}

			busy = false;
			controller = null;

			// 没登录、或云端任何一步失败时保留原来的 localStorage 历史兜底。
			if ((!cloudMode || cloudTrouble) && reply.text.trim() && !reply.error) {
				const entry = makeHistoryEntry({
					id: reply.id,
					at: startedDate,
					prompt: displayPrompt || '（仅图片）',
					answer: reply.text,
					deepthink: modes.deepthink,
					search: modes.search,
					stopped: reply.stopped
				});
				history = [entry, ...history].slice(0, MAX_HISTORY);
				saveHistory(history);
			}

			scheduleScroll();
		}
	}

	function stop(): void {
		controller?.abort();
	}

	// ---------------------------------------------------------------- 相机

	function openCaptureInput(): void {
		const input = captureInput;
		if (!input) return;
		input.value = '';
		input.click();
	}

	function openCamera(): void {
		if (busy || processing) return;
		if (!imagesAllowed) {
			toast(`${currentModel?.label ?? '当前模型'} 不支持图片输入，先换一个支持图片的模型`, 'warn');
			return;
		}
		if (attachments.length >= MAX_ATTACHMENTS) {
			toast(`最多只能添加 ${MAX_ATTACHMENTS} 张图片`, 'warn');
			return;
		}
		const support = getCameraSupport();
		if (!support.live) {
			// 非 HTTPS / 不支持 getUserMedia：同步触发，保留用户手势，
			// 在 QQ / 微信里可以直接调起系统相机。
			toast(support.reason, 'warn');
			openCaptureInput();
			return;
		}
		cameraOpen = true;
	}

	async function handlePhotoFile(file: File): Promise<void> {
		if (!imagesAllowed) {
			toast(`${currentModel?.label ?? '当前模型'} 不支持图片输入，照片没有发送`, 'warn');
			return;
		}
		if (attachments.length >= MAX_ATTACHMENTS) {
			toast(`最多只能添加 ${MAX_ATTACHMENTS} 张图片`, 'warn');
			return;
		}
		processing = true;
		try {
			const attachment = await createAttachment(file);
			if (busy) {
				attachments = [...attachments, attachment].slice(0, MAX_ATTACHMENTS);
				toast('照片已加入附件，等这次回答结束再发送', 'warn');
				return;
			}
			toast('照片已就绪，正在发送…', 'ok');
			await send([attachment]);
		} catch (err) {
			toast(err instanceof Error ? err.message : '照片处理失败', 'error');
		} finally {
			processing = false;
		}
	}

	function onCapturePicked(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		cameraOpen = false;
		void handlePhotoFile(file);
	}

	function onCameraCapture(blob: Blob): void {
		cameraOpen = false;
		const file = new File([blob], `photo-${Date.now()}.jpg`, {
			type: 'image/jpeg',
			lastModified: Date.now()
		});
		void handlePhotoFile(file);
	}

	// ---------------------------------------------------------------- 历史 / 复制 / 预览

	function useHistory(entry: HistoryEntry): void {
		draft = withStudyPrompt(entry.prompt, studyPromptEnabled);
		historyOpen = false;
		void tick().then(() => composer?.focus());
	}

	function deleteHistory(id: string): void {
		history = history.filter((entry) => entry.id !== id);
		saveHistory(history);
	}

	function clearAllHistory(): void {
		history = [];
		clearStoredHistory();
		toast('历史记录已清空', 'ok');
	}

	async function copyAnswer(text: string): Promise<void> {
		const ok = await copyText(text);
		toast(ok ? '已复制回答' : '复制失败，请长按选择文本复制', ok ? 'ok' : 'warn');
	}

	function openPreview(url: string, alt: string): void {
		lightbox = { url, alt };
	}

	function useSuggestion(prompt: string): void {
		draft = withStudyPrompt(prompt, studyPromptEnabled);
		void tick().then(() => composer?.focus());
	}

	function onWindowKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && lightbox) lightbox = null;
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="shell">
	<TaskSidebar
		tasks={tasks}
		currentId={lastTaskId}
		open={tasksOpen}
		onclose={() => (tasksOpen = false)}
		onselect={focusTask}
		onretry={retryTask}
	/>
	{#if tasksOpen}
		<button
			type="button"
			class="rail-backdrop"
			onclick={() => (tasksOpen = false)}
			aria-label="收起任务列表"
			tabindex="-1"
		></button>
	{/if}

	<div class="app">
	<header class="topbar">
		<div class="brand">
			<div class="brand-seal" aria-hidden="true">答</div>
			<div class="brand-text">
				<h1>答问</h1>
				<span>DSAPAGE</span>
			</div>
		</div>

		<div class="top-actions">
			<button
				type="button"
				class="top-btn tasks"
				onclick={() => (tasksOpen = true)}
				aria-label={`任务列表，共 ${taskCounts.total} 条`}
				title="已提交的任务"
			>
				<Icon name="chip" size={19} />
				<span>任务</span>
				{#if taskCounts.running > 0}
					<b class="badge run">{taskCounts.running}</b>
				{:else if taskCounts.total > 0}
					<b class="badge">{taskCounts.total}</b>
				{/if}
			</button>
			<button
				type="button"
				class="top-btn"
				onclick={newConversation}
				aria-label="新建对话"
				title="新建对话"
			>
				<Icon name="plus" size={19} />
				<span>新对话</span>
			</button>
			<button
				type="button"
				class="top-btn"
				onclick={() => (historyOpen = true)}
				aria-label={`历史记录，共 ${historyBadge} 条`}
				title="历史记录"
			>
				<Icon name="history" size={19} />
				<span>历史</span>
				{#if historyBadge > 0}<b class="badge">{historyBadge}</b>{/if}
			</button>
			<button
				type="button"
				class="top-btn account"
				onclick={() => void openAccount()}
				aria-label={account ? `账号 ${account.username}` : '登录账号'}
				title={account ? `账号 ${account.username}` : '登录 / 注册账号'}
			>
				<Icon name="user" size={19} />
				<span>{account ? account.username : '登录'}</span>
				{#if account}
					<i
						class="sync-dot"
						class:live={cloudState === 'live'}
						class:warn={cloudState === 'polling' || cloudState === 'error'}
						aria-hidden="true"
					></i>
				{/if}
			</button>
			<button
				type="button"
				class="top-btn"
				onclick={() => (settingsOpen = true)}
				aria-label="连接设置"
				title="连接设置"
			>
				<Icon name="settings" size={19} />
				<span>设置</span>
			</button>
		</div>
	</header>

	<main class="chat" bind:this={scroller} onscroll={onScroll}>
		<div class="thread" class:has-messages={messages.length > 0}>
			{#if messages.length === 0}
				<div class="hero">
					<div class="hero-seal" aria-hidden="true">问</div>
					<h2>今日有何疑问？</h2>
					<p class="hero-lead">
						文字、图片都可以。需要更深的推理或更新的资料时，打开下方的「深度思考」「联网搜索」。
					</p>

					<div class="suggestions">
						{#each suggestions as suggestion (suggestion.title)}
							<button type="button" class="suggestion" onclick={() => useSuggestion(suggestion.prompt)}>
								<strong>{suggestion.title}</strong>
								<span>{suggestion.desc}</span>
							</button>
						{/each}
					</div>

					<p class="hero-tip">
						<Icon name="camera" size={14} />
						按「拍一张」可以直接拍照提问；也可以拖拽、粘贴图片进来
					</p>
				</div>
			{:else}
				{#each messages as message (message.id)}
					<Message
						{message}
						showThinking={includeThinking}
						oncopy={copyAnswer}
						onpreview={openPreview}
					/>
				{/each}
				<div class="thread-tail"></div>
			{/if}
		</div>
	</main>

	{#if !stick && messages.length > 0}
		<button type="button" class="jump" onclick={jumpToBottom} aria-label="回到最新消息">
			<Icon name="chevron-down" size={18} />
		</button>
	{/if}

	<div class="dock">
		<div class="dock-inner">
			<Composer
				bind:this={composer}
				bind:value={draft}
				{attachments}
				{busy}
				bind:deepthink
				bind:search
				{processing}
				models={modelList}
				bind:model={selectedModel}
				{imagesAllowed}
				{modelHint}
				onModelChange={handleModelChange}
				onSend={() => void send()}
				onStop={stop}
				onFiles={(files) => void addFiles(files)}
				onRemove={removeAttachment}
				onOpenCamera={openCamera}
			/>
			<p class="disclaimer">
				内容由 AI 生成，请自行核实 ·
				{account
					? `对话会同步到 ${account.username} 的云端历史`
					: '历史记录只保存在本机浏览器'}
			</p>
		</div>
	</div>
</div>
</div>

<input
	bind:this={captureInput}
	class="sr-only"
	type="file"
	accept="image/*"
	capture="environment"
	onchange={onCapturePicked}
	aria-hidden="true"
	tabindex="-1"
/>

{#if cameraOpen}
	<CameraSheet
		onclose={() => (cameraOpen = false)}
		oncapture={onCameraCapture}
		onfallback={openCaptureInput}
	/>
{/if}

{#if historyOpen}
	<HistorySheet
		entries={history}
		{account}
		{cloudConversations}
		cloudState={cloudState}
		{cloudError}
		loadingId={loadingConversationId}
		currentId={currentConversationId}
		onclose={() => (historyOpen = false)}
		onuse={useHistory}
		ondelete={deleteHistory}
		onclear={clearAllHistory}
		onopencloud={(conversation) => void openCloudConversation(conversation)}
		ondeletecloud={(id) => void deleteCloudConversation(id)}
		onrenamecloud={(id, title) => renameCloudConversation(id, title)}
		onrefreshcloud={() => void refreshCloud({ source: 'manual' })}
		onlogin={() => {
			historyOpen = false;
			accountOpen = true;
		}}
	/>
{/if}

	{#if accountOpen}
		<AccountSheet
			user={account}
			syncState={cloudState}
			{registrationOpen}
			onclose={() => (accountOpen = false)}
			onauthenticated={handleAuthenticated}
			onlogout={handleLogout}
		/>
	{/if}

	{#if settingsOpen}
		<SettingsSheet
			onclose={() => (settingsOpen = false)}
			studyPrompt={studyPromptEnabled}
			onStudyPromptChange={handleStudyPromptChange}
			{includeThinking}
			onIncludeThinkingChange={handleIncludeThinkingChange}
			modelCount={modelList.length}
			availableModelCount={modelList.filter((item) => item.available).length}
			onRefreshModels={() => void refreshModels({ toast: true })}
			onApiBaseChange={(base) => {
				modelCatalog = null;
				void refreshModels();
				toast(base ? `API 地址已改为 ${base}` : '已恢复默认 API 地址', 'ok');
			}}
		/>
	{/if}

{#if lightbox}
	<div class="lightbox" role="dialog" aria-modal="true" aria-label="查看图片">
		<button
			type="button"
			class="lightbox-backdrop"
			onclick={() => (lightbox = null)}
			aria-label="关闭图片"
			tabindex="-1"
		></button>
		<figure>
			<img src={lightbox.url} alt={lightbox.alt} />
			<figcaption>{lightbox.alt}</figcaption>
		</figure>
		<button type="button" class="lightbox-close" onclick={() => (lightbox = null)} aria-label="关闭">
			<Icon name="close" size={22} stroke={2.1} />
		</button>
	</div>
{/if}

<div class="toasts" aria-live="polite" aria-atomic="false">
	{#each toasts as item (item.id)}
		<div class="toast" class:ok={item.tone === 'ok'} class:warn={item.tone === 'warn'} class:error={item.tone === 'error'}>
			{#if item.tone === 'ok'}<Icon name="check" size={16} />{:else if item.tone === 'warn' || item.tone === 'error'}<Icon name="alert" size={16} />{/if}
			<span>{item.text}</span>
		</div>
	{/each}
</div>

<style>
	/* 桌面：左侧任务栏 + 聊天列；手机：任务栏变成抽屉，由顶栏按钮打开。 */
	.shell {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		min-height: 100dvh;
	}

	@media (min-width: 1040px) {
		.shell {
			grid-template-columns: 268px minmax(0, 980px);
			justify-content: center;
			gap: 18px;
			padding: 0 14px;
		}
	}

	.rail-backdrop {
		position: fixed;
		inset: 0;
		z-index: 55;
		border: 0;
		padding: 0;
		background: rgba(20, 22, 20, 0.28);
		-webkit-tap-highlight-color: transparent;
	}

	@media (min-width: 1040px) {
		.rail-backdrop {
			display: none;
		}
	}

	.app {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 100dvh;
		max-width: 980px;
		margin: 0 auto;
	}

	.topbar {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: calc(10px + var(--safe-top)) 16px 8px;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
	}

	.brand-seal {
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 10px;
		background: var(--accent);
		color: #fbf7ec;
		font-family: var(--font-kai);
		font-size: 20px;
		font-weight: 700;
		line-height: 34px;
		text-align: center;
		box-shadow: 0 6px 14px -9px rgba(36, 83, 73, 0.9);
		user-select: none;
	}

	.brand-text {
		display: flex;
		align-items: baseline;
		gap: 7px;
		min-width: 0;
	}

	.brand-text h1 {
		margin: 0;
		font-family: var(--font-kai);
		font-size: 21px;
		font-weight: 700;
		letter-spacing: 0.04em;
		line-height: 1.2;
	}

	.brand-text span {
		font-family: var(--font-ui);
		font-size: 9.5px;
		letter-spacing: 0.18em;
		color: var(--ink-mute);
	}

	.top-actions {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.top-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 34px;
		padding: 0 9px;
		border: 1px solid transparent;
		border-radius: 9px;
		background: transparent;
		color: var(--ink-soft);
		font-family: var(--font-ui);
		font-size: 12px;
		-webkit-tap-highlight-color: transparent;
	}

	.top-btn:hover {
		background: var(--accent-soft);
		color: var(--accent-deep);
	}

	.top-btn.account span {
		max-width: 96px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sync-dot {
		position: absolute;
		top: 3px;
		right: 3px;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--ink-mute);
		opacity: 0.6;
	}

	.sync-dot.live {
		background: var(--accent);
		opacity: 1;
	}

	.sync-dot.warn {
		background: var(--cinnabar);
		opacity: 1;
	}

	.badge {
		position: absolute;
		top: -2px;
		right: -3px;
		min-width: 15px;
		height: 15px;
		padding: 0 4px;
		border-radius: 999px;
		background: var(--cinnabar);
		color: #fff8f4;
		font-family: var(--font-ui);
		font-size: 9.5px;
		font-weight: 600;
		line-height: 15px;
		text-align: center;
	}

	/* 顶栏的「任务」按钮只在窄屏出现：宽屏已经有常驻侧栏。 */
	.top-btn.tasks {
		display: none;
	}

	.top-btn.tasks .badge.run {
		background: var(--accent);
	}

	@media (max-width: 1039px) {
		.top-btn.tasks {
			display: inline-flex;
		}
	}

	.chat {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		-webkit-overflow-scrolling: touch;
		overscroll-behavior: contain;
		padding: 4px 16px 6px;
		scrollbar-width: thin;
		scrollbar-color: rgba(60, 50, 35, 0.22) transparent;
	}

	.chat::-webkit-scrollbar {
		width: 7px;
	}

	.chat::-webkit-scrollbar-thumb {
		background: rgba(60, 50, 35, 0.2);
		border-radius: 99px;
	}

	.thread {
		max-width: 840px;
		margin: 0 auto;
		min-height: 100%;
		display: flex;
		flex-direction: column;
		gap: 16px;
		justify-content: flex-end;
	}

	.thread.has-messages {
		justify-content: flex-start;
		padding-top: 8px;
	}

	.thread-tail {
		flex: none;
		height: 2px;
	}

	.hero {
		margin: auto;
		width: 100%;
		max-width: 560px;
		padding: 18px 4px 28px;
		text-align: center;
		animation: ds-fade-up 0.35s ease-out both;
	}

	.hero-seal {
		width: 56px;
		height: 56px;
		margin: 0 auto 16px;
		border-radius: 16px;
		background: var(--card);
		border: 1px solid var(--accent-line);
		box-shadow: var(--shadow-md);
		color: var(--accent-deep);
		font-family: var(--font-kai);
		font-size: 30px;
		font-weight: 700;
		line-height: 54px;
		user-select: none;
	}

	.hero h2 {
		margin: 0 0 8px;
		font-family: var(--font-kai);
		font-size: 27px;
		font-weight: 700;
		letter-spacing: 0.03em;
		line-height: 1.35;
		color: var(--ink);
	}

	.hero-lead {
		margin: 0 auto 22px;
		max-width: 430px;
		font-size: 14.5px;
		line-height: 1.8;
		color: var(--ink-soft);
	}

	.suggestions {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
		margin-bottom: 18px;
		text-align: left;
	}

	.suggestion {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 11px 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: rgba(255, 253, 248, 0.7);
		box-shadow: var(--shadow-sm);
		text-align: left;
		-webkit-tap-highlight-color: transparent;
		transition:
			border-color 0.16s ease,
			background 0.16s ease,
			transform 0.16s ease;
	}

	.suggestion:hover {
		background: var(--card);
		border-color: var(--accent-line);
		transform: translateY(-1px);
	}

	.suggestion strong {
		font-family: var(--font-kai);
		font-size: 15px;
		font-weight: 700;
		color: var(--ink);
		line-height: 1.4;
	}

	.suggestion span {
		font-family: var(--font-ui);
		font-size: 10.5px;
		line-height: 1.5;
		color: var(--ink-mute);
	}

	.hero-tip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin: 0;
		font-family: var(--font-ui);
		font-size: 11px;
		line-height: 1.6;
		color: var(--ink-mute);
	}

	.hero-tip :global(svg) {
		flex: none;
	}

	.dock {
		flex: none;
		padding: 4px 16px calc(6px + var(--safe-bottom));
		background: linear-gradient(rgba(246, 242, 231, 0), var(--paper) 24%);
	}

	.dock-inner {
		max-width: 840px;
		margin: 0 auto;
	}

	.disclaimer {
		margin: 5px 0 0;
		text-align: center;
		font-family: var(--font-ui);
		font-size: 9.5px;
		line-height: 1.5;
		color: var(--ink-mute);
		opacity: 0.85;
	}

	.jump {
		position: absolute;
		right: 22px;
		bottom: calc(118px + var(--safe-bottom));
		z-index: 20;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--card);
		color: var(--ink-soft);
		box-shadow: var(--shadow-md);
		display: grid;
		place-items: center;
		padding: 0;
		animation: ds-fade-up 0.18s ease-out;
	}

	.jump:hover {
		color: var(--accent-deep);
		border-color: var(--accent-line);
	}

	.toasts {
		position: fixed;
		left: 50%;
		bottom: calc(104px + var(--safe-bottom));
		transform: translateX(-50%);
		z-index: 130;
		width: min(92vw, 460px);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		pointer-events: none;
	}

	.toast {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		max-width: 100%;
		padding: 8px 12px;
		border-radius: 10px;
		background: #2b2a25;
		color: #f6f2e7;
		font-family: var(--font-ui);
		font-size: 12.5px;
		line-height: 1.55;
		box-shadow: var(--shadow-md);
		animation: ds-fade-up 0.18s ease-out;
	}

	.toast :global(svg) {
		flex: none;
		margin-top: 1px;
	}

	.toast.ok {
		background: #2c5a4e;
	}

	.toast.warn {
		background: #735726;
	}

	.toast.error {
		background: #7a3526;
	}

	.lightbox {
		position: fixed;
		inset: 0;
		z-index: 120;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 24px;
	}

	.lightbox-backdrop {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
		padding: 0;
		background: rgba(8, 10, 8, 0.9);
		cursor: zoom-out;
	}

	.lightbox figure {
		position: relative;
		margin: 0;
		max-width: min(94vw, 980px);
		max-height: 90dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		pointer-events: none;
	}

	.lightbox img {
		max-width: 100%;
		max-height: calc(90dvh - 30px);
		object-fit: contain;
		border-radius: 8px;
		box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.7);
	}

	.lightbox figcaption {
		font-family: var(--font-ui);
		font-size: 11px;
		color: rgba(246, 242, 231, 0.7);
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.lightbox-close {
		position: absolute;
		top: calc(14px + var(--safe-top));
		right: 16px;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		border: 1px solid rgba(255, 255, 255, 0.22);
		background: rgba(20, 24, 20, 0.6);
		color: #f6f2e7;
		display: grid;
		place-items: center;
		padding: 0;
	}

	@media (max-width: 640px) {
		.topbar {
			padding: calc(8px + var(--safe-top)) 13px 6px;
		}

		.chat {
			padding: 2px 13px 4px;
		}

		.dock {
			padding: 3px 13px calc(5px + var(--safe-bottom));
		}

		.top-btn span {
			display: none;
		}

		.top-btn {
			width: 34px;
			justify-content: center;
			padding: 0;
		}

		.brand-text h1 {
			font-size: 19px;
		}

		.brand-text span {
			font-size: 8.5px;
		}

		.brand-seal {
			width: 31px;
			height: 31px;
			font-size: 18px;
			line-height: 31px;
			border-radius: 9px;
		}

		.hero h2 {
			font-size: 23px;
		}

		.hero-lead {
			font-size: 13.5px;
			margin-bottom: 17px;
		}

		.hero-seal {
			width: 48px;
			height: 48px;
			font-size: 26px;
			line-height: 46px;
			border-radius: 14px;
			margin-bottom: 13px;
		}

		.suggestions {
			grid-template-columns: 1fr;
			gap: 7px;
		}

		.suggestion {
			flex-direction: row;
			align-items: baseline;
			gap: 8px;
			padding: 9px 12px;
		}

		.suggestion span {
			font-size: 10.5px;
		}

		.disclaimer {
			font-size: 9px;
		}

		.toasts {
			bottom: calc(98px + var(--safe-bottom));
		}

		.jump {
			right: 17px;
			bottom: calc(112px + var(--safe-bottom));
		}
	}

	@media (max-height: 560px) {
		.hero-lead,
		.hero-tip,
		.disclaimer {
			display: none;
		}

		.hero-seal {
			display: none;
		}
	}
</style>
