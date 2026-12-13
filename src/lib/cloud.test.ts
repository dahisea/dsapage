import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, parseSSEFrame, splitSSEFrames } from './api';
import {
	appendMessage,
	attachmentHref,
	attachmentPayloads,
	createConversation,
	deleteConversation,
	getConversation,
	listConversations,
	normalizeConversation,
	normalizeSummary,
	parseConversationFrame,
	renameConversation,
	subscribeConversationEvents,
	type VisibilityDocument
} from './cloud';

const fetchMock = vi.fn();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function lastCall(): { url: string; init: RequestInit } {
	const call = fetchMock.mock.calls.at(-1);
	if (!call) throw new Error('没有发出请求');
	return { url: String(call[0]), init: call[1] as RequestInit };
}

const created = '2026-01-02T03:04:05Z';
const updated = '2026-01-02T04:05:06Z';

describe('对话列表 / 详情 API', () => {
	it('listConversations 带 limit 并解析摘要', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				conversations: [
					{
						id: 'c-1',
						title: '数学题',
						model: 'deepseek-chat',
						created_at: created,
						updated_at: updated,
						message_count: 2,
						last_message: '答案是 3'
					}
				],
				count: 1,
				server_time: updated
			})
		);

		const result = await listConversations({ limit: 100 });

		expect(result.conversations).toEqual([
			{
				id: 'c-1',
				title: '数学题',
				model: 'deepseek-chat',
				created_at: created,
				updated_at: updated,
				message_count: 2,
				last_message: '答案是 3'
			}
		]);
		expect(result.count).toBe(1);
		expect(result.server_time).toBe(updated);
		const { url, init } = lastCall();
		expect(url).toBe('/api/conversations?limit=100');
		expect(init.credentials).toBe('include');
	});

	it('listConversations 支持 since 增量查询并过滤损坏条目', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				conversations: [{ id: '', title: '坏数据' }, { id: 'c-2', message_count: 'x' }],
				count: 2
			})
		);

		const result = await listConversations({ since: updated, limit: 20 });

		expect(result.conversations).toEqual([{ id: 'c-2', title: '新对话', message_count: 0 }]);
		const { url } = lastCall();
		expect(url).toBe(`/api/conversations?since=${encodeURIComponent(updated)}&limit=20`);
	});

	it('getConversation 解析消息、思考过程与附件', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				conversation: {
					id: 'c-1',
					title: '数学题',
					messages: [
						{
							id: 'm-1',
							role: 'user',
							text: '看图',
							created_at: created,
							attachments: [
								{
									name: 'photo.jpg',
									mime_type: 'image/jpeg',
									size: 2048,
									url: '/api/conversations/c-1/attachments/photo.jpg'
								}
							]
						},
						{
							id: 'm-2',
							role: 'assistant',
							text: '答案',
							thinking: '先读题',
							model: 'deepseek-reasoner',
							created_at: updated
						}
					]
				}
			})
		);

		const conversation = await getConversation('c-1');

		expect(conversation.id).toBe('c-1');
		expect(conversation.messages).toHaveLength(2);
		expect(conversation.messages[0].attachments?.[0]).toEqual({
			name: 'photo.jpg',
			mime_type: 'image/jpeg',
			size: 2048,
			url: '/api/conversations/c-1/attachments/photo.jpg'
		});
		expect(conversation.messages[1].thinking).toBe('先读题');
		expect(conversation.messages[1].model).toBe('deepseek-reasoner');
		expect(lastCall().url).toBe('/api/conversations/c-1');
	});

	it('响应缺少对话内容时报错，不返回空壳', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ conversation: { title: '没有 id' } }));

		const error = await getConversation('c-1').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).message).toContain('缺少对话内容');
	});
});

describe('创建 / 追加 / 重命名 / 删除', () => {
	it('createConversation 先 POST 摘要，返回 id', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse(
				{
					conversation: { id: 'c-9', title: '第一行', message_count: 0 },
					id: 'c-9'
				},
				201
			)
		);

		const result = await createConversation({ title: '第一行', model: 'deepseek-chat' });

		expect(result.id).toBe('c-9');
		expect(result.conversation.message_count).toBe(0);
		const { url, init } = lastCall();
		expect(url).toBe('/api/conversations');
		expect(init.method).toBe('POST');
		expect(JSON.parse(String(init.body))).toEqual({ title: '第一行', model: 'deepseek-chat' });
	});

	it('appendMessage 发送 role / text / thinking / attachments', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse(
				{
					conversation: { id: 'c-9', title: '第一行', message_count: 3 },
					message: { id: 'm-3', role: 'assistant', text: '回答', thinking: '推理' }
				},
				201
			)
		);

		const result = await appendMessage('c-9', {
			role: 'assistant',
			text: '回答',
			thinking: '推理',
			attachments: [{ name: 'a.png', mime_type: 'image/png', data: 'aGk=' }]
		});

		expect(result.conversation.message_count).toBe(3);
		expect(result.message?.id).toBe('m-3');
		const { url, init } = lastCall();
		expect(url).toBe('/api/conversations/c-9/messages');
		expect(init.method).toBe('POST');
		expect(JSON.parse(String(init.body))).toEqual({
			role: 'assistant',
			text: '回答',
			thinking: '推理',
			attachments: [{ name: 'a.png', mime_type: 'image/png', data: 'aGk=' }]
		});
	});

	it('renameConversation 用 PATCH，deleteConversation 用 DELETE', async () => {
		fetchMock.mockResolvedValueOnce(
			jsonResponse({ conversation: { id: 'c-9', title: '新标题', message_count: 1 } })
		);
		const renamed = await renameConversation('c-9', '新标题');
		expect(renamed.title).toBe('新标题');
		let call = lastCall();
		expect(call.init.method).toBe('PATCH');
		expect(JSON.parse(String(call.init.body))).toEqual({ title: '新标题' });
		expect(call.url).toBe('/api/conversations/c-9');

		fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, id: 'c-9' }));
		await deleteConversation('c-9');
		call = lastCall();
		expect(call.init.method).toBe('DELETE');
		expect(call.url).toBe('/api/conversations/c-9');
	});

	it('401 提示登录，而不是设备未配对', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ error: '请先登录 DSAPAGE 账号' }, 401));

		const error = await listConversations().catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).kind).toBe('auth');
		expect((error as ApiError).message).toContain('请先登录');
	});
});

describe('附件地址与 base64', () => {
	it('attachmentHref 处理相对路径、绝对地址、data 与兜底路径', () => {
		expect(
			attachmentHref('c-1', {
				name: 'a b.png',
				mime_type: 'image/png',
				url: '/api/conversations/c-1/attachments/a%20b.png'
			})
		).toBe('/api/conversations/c-1/attachments/a%20b.png');
		expect(
			attachmentHref('c-1', {
				name: 'a.png',
				mime_type: 'image/png',
				url: 'https://api.example.com/a.png'
			})
		).toBe('https://api.example.com/a.png');
		expect(
			attachmentHref('c-1', {
				name: 'a.png',
				mime_type: 'image/png',
				data: 'aGk='
			})
		).toBe('data:image/png;base64,aGk=');
		expect(attachmentHref('c-1', { name: 'a b.png', mime_type: 'image/png' })).toBe(
			'/api/conversations/c-1/attachments/a%20b.png'
		);
		expect(attachmentHref(undefined, { name: 'a.png', mime_type: 'image/png' })).toBe('');
	});

	it('attachmentPayloads 把 File 转成 base64 附件', async () => {
		const file = new File([new Uint8Array([104, 105])], 'hi.txt', { type: 'text/plain' });

		const payloads = await attachmentPayloads([{ file, name: 'greeting.txt' }]);

		expect(payloads).toEqual([
			{ name: 'greeting.txt', mime_type: 'text/plain', data: 'aGk=' }
		]);
	});
});

describe('SSE 帧解析', () => {
	it('splitSSEFrames 在分块边界处保留残余', () => {
		const first = splitSSEFrames(
			'event: ready\r\ndata: {}\r\n\r\nevent: conversation\ndata: {"id":"c-1"}\n\nevent: conv'
		);

		expect(first.frames).toHaveLength(2);
		expect(first.rest).toBe('event: conv');

		const second = splitSSEFrames(`${first.rest}ersation\ndata: {"id":"c-2"}\n\n`);
		expect(second.frames).toHaveLength(1);
		expect(second.rest).toBe('');

		const frame = parseSSEFrame(second.frames[0]);
		expect(frame).toEqual({ event: 'conversation', data: '{"id":"c-2"}' });
	});

	it('parseConversationFrame 识别 ready / conversation / deleted，忽略坏数据', () => {
		expect(
			parseConversationFrame({
				event: 'ready',
				data: '{"user_id":"u-1","server_time":"2026-01-02T03:04:05Z"}'
			})
		).toEqual({ type: 'ready', serverTime: '2026-01-02T03:04:05Z' });

		expect(
			parseConversationFrame({
				event: 'conversation',
				data: '{"id":"c-1","title":"数学题","message_count":4,"updated_at":"2026-01-02T04:05:06Z"}'
			})
		).toEqual({
			type: 'conversation',
			conversation: {
				id: 'c-1',
				title: '数学题',
				message_count: 4,
				updated_at: updated
			}
		});

		expect(
			parseConversationFrame({
				event: 'conversation',
				data: '{"id":"c-1","title":"数学题","deleted":true}'
			})
		).toEqual({ type: 'deleted', id: 'c-1', title: '数学题' });

		expect(parseConversationFrame({ event: 'conversation', data: 'not json' })).toBeNull();
		expect(parseConversationFrame({ event: 'ping', data: '{}' })).toBeNull();
		expect(parseConversationFrame({ event: 'ready', data: '' })).toBeNull();
	});

	it('normalizeSummary 去掉 Go 零值时间，避免显示成 0001 年', () => {
		expect(
			normalizeSummary({
				id: 'c-1',
				title: '',
				message_count: 1,
				created_at: '0001-01-01T00:00:00Z',
				updated_at: '0001-01-01T00:00:00Z'
			})
		).toEqual({ id: 'c-1', title: '新对话', message_count: 1 });
	});

	it('normalizeConversation 接受 system 角色与缺失附件', () => {
		const conversation = normalizeConversation({
			id: 'c-1',
			title: 'T',
			messages: [
				{ id: 'm-1', role: 'system', text: '规则' },
				{ id: 'm-2', role: 'assistant', text: '答', attachments: [{ name: '' }] }
			]
		});

		expect(conversation?.messages[0].role).toBe('system');
		expect(conversation?.messages[1].attachments).toBeUndefined();
	});
});

describe('实时订阅', () => {
	function fakeDocument(initial: 'visible' | 'hidden' = 'visible'): {
		doc: VisibilityDocument;
		set: (value: 'visible' | 'hidden') => void;
		fire: () => void;
	} {
		let visibility: 'visible' | 'hidden' = initial;
		let listener: (() => void) | null = null;
		return {
			doc: {
				get visibilityState() {
					return visibility;
				},
				addEventListener(_type, fn) {
					listener = fn;
				},
				removeEventListener() {
					listener = null;
				}
			},
			set(value) {
				visibility = value;
			},
			fire() {
				listener?.();
			}
		};
	}

	it('失败后按退避重连，并解析实时事件', async () => {
		vi.useFakeTimers();
		const onEvent = vi.fn();
		const onPoll = vi.fn();
		let calls = 0;
		const fetchImpl = vi.fn(async () => {
			calls += 1;
			if (calls === 1) {
				return new Response(JSON.stringify({ error: '服务器打盹' }), {
					status: 500,
					headers: { 'content-type': 'application/json' }
				});
			}
			return new Response(
				'event: ready\ndata: {"server_time":"2026-01-02T03:04:05Z"}\n\n' +
					'event: conversation\ndata: {"id":"c-1","title":"数学题","message_count":1}\n\n',
				{ status: 200, headers: { 'content-type': 'text/event-stream' } }
			);
		});
		const fake = fakeDocument();

		const subscription = subscribeConversationEvents({
			onEvent,
			onPoll,
			fetchImpl: fetchImpl as unknown as typeof fetch,
			documentRef: fake.doc,
			retryBaseMs: 10,
			pollIntervalMs: 100
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(calls).toBe(1);
		expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'status', state: 'error' }));
		expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'status', state: 'polling' }));
		expect(onEvent).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'error', kind: 'network' })
		);

		await vi.advanceTimersByTimeAsync(10);
		expect(calls).toBe(2);
		expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'ready' }));
		expect(onEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'conversation',
				conversation: expect.objectContaining({ id: 'c-1' })
			})
		);

		subscription.close();
	});

	it('SSE 持续失败时每 15 秒（测试里 100ms）轮询兜底', async () => {
		vi.useFakeTimers();
		const onEvent = vi.fn();
		const onPoll = vi.fn();
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ error: '暂时不可用' }, 503)
		);
		const fake = fakeDocument();

		const subscription = subscribeConversationEvents({
			onEvent,
			onPoll,
			fetchImpl: fetchImpl as unknown as typeof fetch,
			documentRef: fake.doc,
			retryBaseMs: 10,
			pollIntervalMs: 100
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'status', state: 'polling' }));
		expect(onPoll).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(100);
		expect(onPoll).toHaveBeenCalledTimes(1);
		subscription.close();
	});

	it('页面隐藏时暂停，恢复可见后重新连接', async () => {
		vi.useFakeTimers();
		const onEvent = vi.fn();
		const fake = fakeDocument();
		let calls = 0;
		const fetchImpl = vi.fn(async () => {
			calls += 1;
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'));
				}
			});
			return new Response(stream, {
				status: 200,
				headers: { 'content-type': 'text/event-stream' }
			});
		});

		const subscription = subscribeConversationEvents({
			onEvent,
			onPoll: vi.fn(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
			documentRef: fake.doc,
			retryBaseMs: 10,
			pollIntervalMs: 100
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(subscription.state).toBe('live');

		fake.set('hidden');
		fake.fire();
		expect(subscription.state).toBe('paused');

		fake.set('visible');
		fake.fire();
		expect(calls).toBe(2);
		subscription.close();
	});

	it('401 时停止重连，交给页面引导登录', async () => {
		vi.useFakeTimers();
		const onEvent = vi.fn();
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ error: '请先登录 DSAPAGE 账号' }, 401)
		);
		const fake = fakeDocument();

		const subscription = subscribeConversationEvents({
			onEvent,
			onPoll: vi.fn(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
			documentRef: fake.doc,
			retryBaseMs: 10,
			pollIntervalMs: 100
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(onEvent).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'error', kind: 'auth', fatal: true })
		);
		expect(subscription.state).toBe('closed');

		await vi.advanceTimersByTimeAsync(500);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		subscription.close();
	});

	it('200 + HTML（SPA 重写）时给出明确错误，不静默空转', async () => {
		vi.useFakeTimers();
		const onEvent = vi.fn();
		const fetchImpl = vi.fn(async () =>
			new Response('<!doctype html><html><body>SPA</body></html>', {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8' }
			})
		);
		const fake = fakeDocument();

		const subscription = subscribeConversationEvents({
			onEvent,
			onPoll: vi.fn(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
			documentRef: fake.doc,
			retryBaseMs: 10,
			pollIntervalMs: 100
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(onEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'error',
				kind: 'server',
				message: expect.stringContaining('HTML')
			})
		);
		subscription.close();
	});
});
