/**
 * 云端对话历史：DSAPI /api/conversations 系列接口 + 实时事件订阅。
 *
 * 设计要点：
 * - 所有请求带 Cookie（账号会话）和可选 Bearer Token，与 api.ts 保持一致；
 * - 列表 / 详情 / 消息都做一次宽松的规范化，后端字段缺失时页面不会崩；
 * - 实时事件用 fetch + ReadableStream（EventSource 不能跨域带 Cookie）；
 * - 连接断开指数退避重连，页面隐藏时暂停，失败时每 15 秒轮询兜底。
 */
import {
	ApiError,
	apiUrl,
	authHeaders,
	friendlyHttpError,
	htmlResponseMessage,
	isHtmlResponse,
	parseSSEFrame,
	readErrorBody,
	requestJson,
	splitSSEFrames
} from './api';
import type { StoredAttachment } from './types';

export type CloudConversationSummary = {
	id: string;
	title: string;
	model?: string;
	created_at?: string;
	updated_at?: string;
	message_count: number;
	last_message?: string;
	deleted?: boolean;
};

export type CloudMessage = {
	id: string;
	role: 'user' | 'assistant' | 'system';
	text: string;
	thinking?: string;
	model?: string;
	attachments?: StoredAttachment[];
	created_at?: string;
};

export type CloudConversation = {
	id: string;
	title: string;
	model?: string;
	created_at?: string;
	updated_at?: string;
	messages: CloudMessage[];
};

export type CloudOutgoingAttachment = {
	name: string;
	mime_type: string;
	data: string;
};

export type CloudOutgoingMessage = {
	role: 'user' | 'assistant' | 'system';
	text: string;
	thinking?: string;
	model?: string;
	attachments?: CloudOutgoingAttachment[];
};

export type CloudConversationList = {
	conversations: CloudConversationSummary[];
	count: number;
	server_time: string;
};

export type CloudSyncState =
	| 'idle'
	| 'connecting'
	| 'live'
	| 'polling'
	| 'paused'
	| 'error'
	| 'closed';

export type ConversationEvent =
	| { type: 'ready'; serverTime?: string }
	| { type: 'conversation'; conversation: CloudConversationSummary }
	| { type: 'deleted'; id: string; title?: string }
	| { type: 'status'; state: CloudSyncState }
	| { type: 'error'; message: string; kind: 'auth' | 'network' | 'server'; fatal?: boolean };

export type VisibilityDocument = {
	visibilityState: string;
	addEventListener: (type: 'visibilitychange', listener: () => void) => void;
	removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
};

export type ConversationSubscriptionOptions = {
	onEvent: (event: ConversationEvent) => void;
	/** SSE 不可用时的兜底轮询；页面应该在这里做一次完整列表刷新。 */
	onPoll: () => void | Promise<void>;
	pollIntervalMs?: number;
	retryBaseMs?: number;
	retryMaxMs?: number;
	/** 测试注入；默认用全局 document。 */
	documentRef?: VisibilityDocument | null;
	fetchImpl?: typeof fetch;
};

export type ConversationSubscription = {
	close: () => void;
	readonly state: CloudSyncState;
};

function timeText(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const text = value.trim();
	if (!text || text.startsWith('0001-01-01')) return undefined;
	return text;
}

export function normalizeStoredAttachment(value: unknown): StoredAttachment | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const name = typeof record.name === 'string' ? record.name.trim() : '';
	if (!name) return null;
	const attachment: StoredAttachment = {
		name,
		mime_type:
			typeof record.mime_type === 'string' && record.mime_type.trim()
				? record.mime_type.trim()
				: 'application/octet-stream'
	};
	if (typeof record.size === 'number' && Number.isFinite(record.size) && record.size > 0) {
		attachment.size = record.size;
	}
	if (typeof record.url === 'string' && record.url.trim()) attachment.url = record.url.trim();
	if (typeof record.data === 'string' && record.data.trim()) attachment.data = record.data.trim();
	return attachment;
}

export function normalizeSummary(value: unknown): CloudConversationSummary | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const id = typeof record.id === 'string' ? record.id.trim() : '';
	if (!id) return null;
	const summary: CloudConversationSummary = {
		id,
		title: typeof record.title === 'string' && record.title.trim() ? record.title : '新对话',
		message_count:
			typeof record.message_count === 'number' && Number.isFinite(record.message_count)
				? Math.max(0, Math.trunc(record.message_count))
				: 0
	};
	if (typeof record.model === 'string' && record.model) summary.model = record.model;
	const createdAt = timeText(record.created_at);
	if (createdAt) summary.created_at = createdAt;
	const updatedAt = timeText(record.updated_at);
	if (updatedAt) summary.updated_at = updatedAt;
	if (typeof record.last_message === 'string' && record.last_message.trim()) {
		summary.last_message = record.last_message;
	}
	if (record.deleted === true) summary.deleted = true;
	return summary;
}

export function normalizeMessage(value: unknown): CloudMessage | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const role =
		record.role === 'assistant' || record.role === 'system' || record.role === 'user'
			? record.role
			: 'user';
	const message: CloudMessage = {
		id: typeof record.id === 'string' ? record.id : '',
		role,
		text: typeof record.text === 'string' ? record.text : ''
	};
	if (typeof record.thinking === 'string' && record.thinking.trim()) {
		message.thinking = record.thinking;
	}
	if (typeof record.model === 'string' && record.model) message.model = record.model;
	const createdAt = timeText(record.created_at);
	if (createdAt) message.created_at = createdAt;
	if (Array.isArray(record.attachments)) {
		const attachments = record.attachments
			.map(normalizeStoredAttachment)
			.filter((item): item is StoredAttachment => item !== null);
		if (attachments.length > 0) message.attachments = attachments;
	}
	return message;
}

export function normalizeConversation(value: unknown): CloudConversation | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const id = typeof record.id === 'string' ? record.id.trim() : '';
	if (!id) return null;
	const messages = Array.isArray(record.messages)
		? record.messages
				.map(normalizeMessage)
				.filter((item): item is CloudMessage => item !== null)
		: [];
	const conversation: CloudConversation = {
		id,
		title: typeof record.title === 'string' && record.title.trim() ? record.title : '新对话',
		messages
	};
	if (typeof record.model === 'string' && record.model) conversation.model = record.model;
	const createdAt = timeText(record.created_at);
	if (createdAt) conversation.created_at = createdAt;
	const updatedAt = timeText(record.updated_at);
	if (updatedAt) conversation.updated_at = updatedAt;
	return conversation;
}

function describeCloudStatus(status: number, message: string): string {
	if (status === 401) {
		return `请先登录 DSAPAGE 账号（云端历史需要登录）。后端：${message || 'unauthorized'}`;
	}
	if (status === 403) return `没有权限访问云端历史。后端：${message || 'forbidden'}`;
	return friendlyHttpError(status, message);
}

export type ListConversationsOptions = {
	/** RFC3339；只返回 updated_at 在这之后的对话。 */
	since?: string;
	limit?: number;
	signal?: AbortSignal;
};

export async function listConversations(
	options: ListConversationsOptions = {}
): Promise<CloudConversationList> {
	const params = new URLSearchParams();
	if (options.since) params.set('since', options.since);
	if (options.limit) params.set('limit', String(options.limit));
	const query = params.toString();
	const body = await requestJson<{
		conversations?: unknown;
		count?: unknown;
		server_time?: unknown;
	}>(`/api/conversations${query ? `?${query}` : ''}`, {
		signal: options.signal,
		describeStatus: describeCloudStatus
	});
	const conversations = Array.isArray(body?.conversations)
		? body.conversations
				.map(normalizeSummary)
				.filter((item): item is CloudConversationSummary => item !== null)
		: [];
	return {
		conversations,
		count:
			typeof body?.count === 'number' && Number.isFinite(body.count)
				? body.count
				: conversations.length,
		server_time: typeof body?.server_time === 'string' ? body.server_time : ''
	};
}

export async function createConversation(
	input: { title: string; model?: string; id?: string },
	signal?: AbortSignal
): Promise<{ conversation: CloudConversationSummary; id: string }> {
	const payload: Record<string, string> = { title: input.title };
	if (input.model) payload.model = input.model;
	if (input.id) payload.id = input.id;
	const body = await requestJson<{ conversation?: unknown; id?: unknown }>('/api/conversations', {
		method: 'POST',
		body: payload,
		signal,
		describeStatus: describeCloudStatus
	});
	const conversation = normalizeSummary(body?.conversation);
	const id =
		typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : (conversation?.id ?? '');
	if (!id) throw new ApiError('创建云端对话失败：响应缺少对话 id', { kind: 'server' });
	return {
		conversation: conversation ?? { id, title: input.title || '新对话', message_count: 0 },
		id
	};
}

export async function getConversation(
	conversationId: string,
	signal?: AbortSignal
): Promise<CloudConversation> {
	const body = await requestJson<{ conversation?: unknown }>(
		`/api/conversations/${encodeURIComponent(conversationId)}`,
		{ signal, describeStatus: describeCloudStatus }
	);
	const conversation = normalizeConversation(body?.conversation);
	if (!conversation) throw new ApiError('读取云端对话失败：响应缺少对话内容', { kind: 'server' });
	return conversation;
}

function outgoingMessagePayload(message: CloudOutgoingMessage): Record<string, unknown> {
	const payload: Record<string, unknown> = { role: message.role, text: message.text };
	if (message.thinking?.trim()) payload.thinking = message.thinking;
	if (message.model?.trim()) payload.model = message.model;
	if (message.attachments && message.attachments.length > 0) {
		payload.attachments = message.attachments;
	}
	return payload;
}

export async function appendMessage(
	conversationId: string,
	message: CloudOutgoingMessage,
	signal?: AbortSignal
): Promise<{ conversation: CloudConversationSummary; message: CloudMessage | null }> {
	const body = await requestJson<{ conversation?: unknown; message?: unknown }>(
		`/api/conversations/${encodeURIComponent(conversationId)}/messages`,
		{
			method: 'POST',
			body: outgoingMessagePayload(message),
			signal,
			describeStatus: describeCloudStatus
		}
	);
	const conversation = normalizeSummary(body?.conversation);
	if (!conversation) {
		throw new ApiError('保存消息失败：响应缺少对话摘要', { kind: 'server' });
	}
	return { conversation, message: normalizeMessage(body?.message) };
}

export async function renameConversation(
	conversationId: string,
	title: string,
	signal?: AbortSignal
): Promise<CloudConversationSummary> {
	const body = await requestJson<{ conversation?: unknown }>(
		`/api/conversations/${encodeURIComponent(conversationId)}`,
		{
			method: 'PATCH',
			body: { title },
			signal,
			describeStatus: describeCloudStatus
		}
	);
	const conversation = normalizeSummary(body?.conversation);
	if (!conversation) throw new ApiError('重命名失败：响应缺少对话摘要', { kind: 'server' });
	return conversation;
}

export async function deleteConversation(
	conversationId: string,
	signal?: AbortSignal
): Promise<void> {
	await requestJson<{ ok?: boolean }>(
		`/api/conversations/${encodeURIComponent(conversationId)}`,
		{ method: 'DELETE', signal, describeStatus: describeCloudStatus }
	);
}

/** 服务端附件地址；相对路径会自动补上 PUBLIC_DSAPI_BASE。 */
export function attachmentHref(
	conversationId: string | undefined,
	attachment: Pick<StoredAttachment, 'name' | 'mime_type' | 'url' | 'data'>
): string {
	if (attachment.data) {
		return `data:${attachment.mime_type || 'application/octet-stream'};base64,${attachment.data}`;
	}
	const url = attachment.url?.trim();
	if (url) {
		if (/^(?:https?:|data:|blob:)/i.test(url)) return url;
		return apiUrl(url);
	}
	if (!conversationId) return '';
	return apiUrl(
		`/api/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachment.name)}`
	);
}

export async function blobToBase64(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	const chunkSize = 0x8000;
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
	}
	return btoa(binary);
}

/** 把页面里的图片附件转成 POST /messages 需要的 base64 结构。 */
export async function attachmentPayloads(
	files: Array<{ file: File; name?: string }>
): Promise<CloudOutgoingAttachment[]> {
	const out: CloudOutgoingAttachment[] = [];
	for (const item of files) {
		const name = (item.name || item.file.name || 'attachment').trim() || 'attachment';
		out.push({
			name,
			mime_type: (item.file.type || '').trim() || 'application/octet-stream',
			data: await blobToBase64(item.file)
		});
	}
	return out;
}

/** 解析 `event: ready / conversation` 帧；未识别的事件返回 null。 */
export function parseConversationFrame(frame: {
	event: string;
	data: string;
}): ConversationEvent | null {
	const raw = frame.data.trim();
	if (!raw) return null;
	let payload: unknown;
	try {
		payload = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
	const record = payload as Record<string, unknown>;

	if (frame.event === 'ready') {
		return {
			type: 'ready',
			serverTime: typeof record.server_time === 'string' ? record.server_time : undefined
		};
	}

	if (frame.event === 'conversation') {
		if (record.deleted === true) {
			const id = typeof record.id === 'string' ? record.id.trim() : '';
			if (!id) return null;
			return {
				type: 'deleted',
				id,
				title: typeof record.title === 'string' ? record.title : undefined
			};
		}
		const conversation = normalizeSummary(payload);
		return conversation ? { type: 'conversation', conversation } : null;
	}

	if (frame.event === 'error') {
		const message =
			(typeof record.error === 'string' && record.error) ||
			(typeof record.message === 'string' && record.message) ||
			'实时同步返回错误';
		return { type: 'error', message, kind: 'server' };
	}

	return null;
}

function abortError(err: unknown): boolean {
	return (err as { name?: string })?.name === 'AbortError';
}

/**
 * 订阅 `/api/conversations/events`。
 *
 * EventSource 无法带 Cookie 跨域，所以用 fetch + ReadableStream 手工解析 SSE。
 * 断线后按 retryBaseMs 起步指数退避；失败期间同时每 pollIntervalMs 轮询一次。
 * 页面隐藏时断开（省电、也避免后台卡住），恢复可见后重新连接。
 */
export function subscribeConversationEvents(
	options: ConversationSubscriptionOptions
): ConversationSubscription {
	const pollIntervalMs = options.pollIntervalMs ?? 15_000;
	const retryBaseMs = options.retryBaseMs ?? 1_000;
	const retryMaxMs = options.retryMaxMs ?? 30_000;
	const fetchImpl = options.fetchImpl ?? fetch;
	const doc: VisibilityDocument | null =
		options.documentRef !== undefined
			? options.documentRef
			: typeof document !== 'undefined'
				? (document as unknown as VisibilityDocument)
				: null;

	let state: CloudSyncState = 'idle';
	let closed = false;
	let controller: AbortController | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let backoff = retryBaseMs;
	let generation = 0;

	function emit(event: ConversationEvent): void {
		if (!closed) options.onEvent(event);
	}

	function setState(next: CloudSyncState): void {
		if (state === next) return;
		state = next;
		emit({ type: 'status', state: next });
	}

	function hidden(): boolean {
		return doc?.visibilityState === 'hidden';
	}

	function clearRetry(): void {
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
	}

	function stopPolling(): void {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	function pollNow(): void {
		try {
			const result = options.onPoll();
			if (result && typeof (result as Promise<void>).then === 'function') {
				void (result as Promise<void>).catch(() => undefined);
			}
		} catch {
			/* 轮询失败由页面自己提示 */
		}
	}

	function startPolling(): void {
		if (closed || hidden() || pollTimer) return;
		setState('polling');
		pollTimer = setInterval(pollNow, pollIntervalMs);
	}

	function scheduleReconnect(): void {
		if (closed || hidden() || retryTimer) return;
		const delay = backoff;
		backoff = Math.min(backoff * 2, retryMaxMs);
		retryTimer = setTimeout(() => {
			retryTimer = null;
			void connect();
		}, delay);
		startPolling();
	}

	function close(): void {
		if (closed) return;
		closed = true;
		generation += 1;
		controller?.abort();
		controller = null;
		clearRetry();
		stopPolling();
		doc?.removeEventListener('visibilitychange', onVisibilityChange);
		state = 'closed';
		options.onEvent({ type: 'status', state: 'closed' });
	}

	function fail(message: string, kind: 'auth' | 'network' | 'server'): void {
		emit({ type: 'error', message, kind });
	}

	async function connect(): Promise<void> {
		if (closed || hidden()) return;
		const current = ++generation;
		controller?.abort();
		const local = new AbortController();
		controller = local;
		setState('connecting');

		let res: Response;
		try {
			res = await fetchImpl(apiUrl('/api/conversations/events'), {
				credentials: 'include',
				cache: 'no-store',
				headers: { Accept: 'text/event-stream', ...authHeaders() },
				signal: local.signal
			});
		} catch (err) {
			if (closed || current !== generation || local.signal.aborted || abortError(err)) return;
			fail(
				`云端历史实时连接失败：${err instanceof Error ? err.message : String(err)}`,
				'network'
			);
			setState('error');
			scheduleReconnect();
			return;
		}

		if (closed || current !== generation || local.signal.aborted) return;
		if (!res.ok) {
			const detail = await readErrorBody(res);
			const message = `云端历史实时连接失败（HTTP ${res.status}）：${detail}`;
			if (res.status === 401 || res.status === 403) {
				emit({ type: 'error', message, kind: 'auth', fatal: true });
				close();
				return;
			}
			fail(message, 'network');
			setState('error');
			scheduleReconnect();
			return;
		}
		const contentType = (res.headers.get('content-type') || '').toLowerCase();
		if (isHtmlResponse(contentType)) {
			fail(htmlResponseMessage(res.status, '/api/conversations/events'), 'server');
			setState('error');
			scheduleReconnect();
			return;
		}
		if (contentType && !contentType.includes('text/event-stream')) {
			fail(`云端历史订阅返回的不是 SSE（Content-Type: ${contentType}）`, 'server');
			setState('error');
			scheduleReconnect();
			return;
		}
		if (!res.body) {
			fail('后端返回了 SSE，但当前浏览器不支持流式读取。', 'server');
			setState('error');
			scheduleReconnect();
			return;
		}

		backoff = retryBaseMs;
		stopPolling();
		setState('live');

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				if (buffer.charCodeAt(0) === 0xfeff) buffer = buffer.slice(1);
				const { frames, rest } = splitSSEFrames(buffer);
				buffer = rest;
				for (const rawFrame of frames) {
					const frame = parseSSEFrame(rawFrame);
					if (!frame) continue;
					const event = parseConversationFrame(frame);
					if (event) emit(event);
				}
			}
			buffer += decoder.decode();
			if (buffer.trim()) {
				const frame = parseSSEFrame(buffer);
				const event = frame ? parseConversationFrame(frame) : null;
				if (event) emit(event);
			}
		} catch (err) {
			if (closed || current !== generation || local.signal.aborted || abortError(err)) return;
			fail(
				`云端历史实时连接中断：${err instanceof Error ? err.message : String(err)}`,
				'network'
			);
			setState('error');
			scheduleReconnect();
			return;
		} finally {
			try {
				reader.releaseLock();
			} catch {
				/* 流已经被取消 */
			}
		}

		if (closed || current !== generation || local.signal.aborted) return;
		fail('云端历史实时连接已断开，正在重连…', 'network');
		setState('error');
		scheduleReconnect();
	}

	function onVisibilityChange(): void {
		if (closed) return;
		if (hidden()) {
			generation += 1;
			controller?.abort();
			controller = null;
			clearRetry();
			stopPolling();
			setState('paused');
			return;
		}
		backoff = retryBaseMs;
		void connect();
	}

	doc?.addEventListener('visibilitychange', onVisibilityChange);
	if (hidden()) setState('paused');
	else void connect();

	return {
		close,
		get state() {
			return state;
		}
	};
}
