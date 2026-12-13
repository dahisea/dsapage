import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ApiError,
	askStream,
	apiUrl,
	fetchConfig,
	isHtmlResponse,
	normalizeApiBase,
	requestJson,
	resolveApiBase,
	setApiBaseOverride,
	getApiBaseOverride,
	type AskEvent
} from './api';

const fetchMock = vi.fn();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function htmlResponse(status = 200): Response {
	return new Response('<!doctype html><html><body><div id="app"></div></body></html>', {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8' }
	});
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

async function collectAsk(): Promise<AskEvent[]> {
	const events: AskEvent[] = [];
	for await (const event of askStream({
		prompt: '求 x 的值',
		images: [],
		deepthink: false,
		search: false
	})) {
		events.push(event);
	}
	return events;
}

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
	try {
		await run();
		return null;
	} catch (err) {
		return err;
	}
}

describe('isHtmlResponse', () => {
	it('识别 text/html 与 HTML 正文', () => {
		expect(isHtmlResponse('text/html; charset=utf-8')).toBe(true);
		expect(isHtmlResponse('text/plain', '\n<!doctype html><html></html>')).toBe(true);
		expect(isHtmlResponse('application/json', '{"text":"你好"}')).toBe(false);
	});
});

describe('askStream HTML 防护', () => {
	it('200 + text/html（SPA 重写）时给出明确错误，不把 HTML 当回答', async () => {
		fetchMock.mockImplementation(() => Promise.resolve(htmlResponse()));

		const error = await captureError(collectAsk);

		expect(error).toBeInstanceOf(ApiError);
		const message = (error as Error).message;
		expect(message).toContain('HTML');
		expect(message).toContain('/api/ask');
		expect(message).toContain('EdgeOne');
	});

	it('HTML 被错误标成 text/plain 时靠正文识别', async () => {
		fetchMock.mockImplementation(() =>
			Promise.resolve(
				new Response('<!doctype html><html><body>SPA</body></html>', {
					status: 200,
					headers: { 'content-type': 'text/plain' }
				})
			)
		);

		const error = await captureError(collectAsk);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as Error).message).toContain('HTML');
	});

	it('HTML 被错误标成 text/event-stream 时也能拦截', async () => {
		fetchMock.mockImplementation(() =>
			Promise.resolve(
				new Response('<!doctype html><html><body>SPA</body></html>', {
					status: 200,
					headers: { 'content-type': 'text/event-stream' }
				})
			)
		);

		const error = await captureError(collectAsk);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as Error).message).toContain('HTML');
	});
});

describe('askStream 正常响应', () => {
	it('JSON 回退返回 done 事件', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ text: '完整回答' }));

		const events = await collectAsk();

		expect(events).toEqual([{ type: 'done', text: '完整回答', images: undefined }]);
	});

	it('application/json 但内容不是合法 JSON 时给出明确错误', async () => {
		fetchMock.mockResolvedValue(
			new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } })
		);

		const error = await captureError(collectAsk);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as Error).message).toContain('合法 JSON');
	});

	it('SSE 流正常解析 delta 与 done', async () => {
		fetchMock.mockResolvedValue(
			new Response('event: delta\ndata: {"text":"你"}\n\nevent: done\ndata: {"text":"你好"}\n\n', {
				status: 200,
				headers: { 'content-type': 'text/event-stream' }
			})
		);

		const events = await collectAsk();

		expect(events).toEqual([
			{ type: 'delta', text: '你' },
			{ type: 'done', text: '你好', images: undefined }
		]);
	});

	it('SSE thinking 与 done 里的思考过程 / 模型 / 附件', async () => {
		fetchMock.mockResolvedValue(
			new Response(
				'event: thinking\ndata: {"text":"先读题"}\n\n' +
					'event: done\ndata: {"text":"答案","thinking":"先读题，再计算","model":"deepseek-reasoner",' +
					'"elapsed":1.2,"attachments":[{"name":"a.png","mime_type":"image/png","size":3,"data":"aGk="}]}\n\n',
				{ status: 200, headers: { 'content-type': 'text/event-stream' } }
			)
		);

		const events = await collectAsk();

		expect(events).toEqual([
			{ type: 'thinking', text: '先读题' },
			{
				type: 'done',
				text: '答案',
				images: undefined,
				thinking: '先读题，再计算',
				model: 'deepseek-reasoner',
				elapsed: 1.2,
				attachments: [{ name: 'a.png', mime_type: 'image/png', size: 3, data: 'aGk=' }]
			}
		]);
	});

	it('JSON 回退也读取 thinking / model', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({ text: '答案', thinking: '推理', model: 'deepseek-chat' })
		);

		const events = await collectAsk();

		expect(events).toEqual([
			{
				type: 'done',
				text: '答案',
				images: undefined,
				thinking: '推理',
				model: 'deepseek-chat'
			}
		]);
	});

	it('带上 model 与 include_thinking 字段', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ text: '答案' }));

		for await (const _event of askStream({
			prompt: '你好',
			images: [],
			deepthink: true,
			search: false,
			model: 'claude-http',
			includeThinking: true
		})) {
			/* 只关心请求体 */
		}

		const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
		const form = init.body as FormData;
		expect(form.get('model')).toBe('claude-http');
		expect(form.get('include_thinking')).toBe('true');
		expect(form.get('deepthink')).toBe('true');
		expect(form.get('output')).toBe('text');
	});

	it('没有选模型 / 没设思考开关时不发这两个字段（兼容旧后端）', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ text: '答案' }));

		// collectAsk 用默认参数（不带 model / includeThinking）。
		await collectAsk();

		const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
		const form = init.body as FormData;
		expect(form.has('model')).toBe(false);
		expect(form.has('include_thinking')).toBe(false);
	});

	it('include_thinking=false 会显式发送 false', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ text: '答案' }));

		for await (const _event of askStream({
			prompt: '你好',
			images: [],
			deepthink: false,
			search: false,
			includeThinking: false
		})) {
			/* 只关心请求体 */
		}

		const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
		expect((init.body as FormData).get('include_thinking')).toBe('false');
	});
});

describe('requestJson', () => {
	it('本机覆盖的 API 地址优先于构建期默认值', () => {
		const store = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, String(v)),
			removeItem: (k: string) => void store.delete(k)
		});

		expect(normalizeApiBase(' https://ptt.yu.ac.cn/ ')).toBe('https://ptt.yu.ac.cn');
		expect(normalizeApiBase('/api')).toBe('');
		expect(normalizeApiBase('ptt.yu.ac.cn')).toBe('');

		expect(getApiBaseOverride()).toBe('');
		setApiBaseOverride('https://ptt.yu.ac.cn/');
		expect(getApiBaseOverride()).toBe('https://ptt.yu.ac.cn');
		expect(resolveApiBase()).toBe('https://ptt.yu.ac.cn');
		expect(apiUrl('/api/ask')).toBe('https://ptt.yu.ac.cn/api/ask');

		// 清空回到构建期默认（测试环境没有 PUBLIC_DSAPI_BASE，即同源）
		setApiBaseOverride('');
		expect(resolveApiBase()).toBe('');
		expect(apiUrl('/api/ask')).toBe('/api/ask');

		vi.unstubAllGlobals();
		vi.stubGlobal('fetch', fetchMock);
	});

	it('请求真的打到覆盖后的地址', async () => {
		const store = new Map<string, string>([['dsapage.apibase.v1', 'https://ptt.yu.ac.cn']]);
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, String(v)),
			removeItem: (k: string) => void store.delete(k)
		});
		fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

		await requestJson('/api/auth/me');

		expect(String(fetchMock.mock.calls.at(-1)?.[0])).toBe('https://ptt.yu.ac.cn/api/auth/me');
	});

	it('200 返回 HTML（SPA 重写）时给出明确错误', async () => {
		fetchMock.mockResolvedValue(htmlResponse());

		const error = await requestJson('/api/conversations').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as Error).message).toContain('HTML');
		expect((error as Error).message).toContain('/api/conversations');
	});

	it('正常 JSON 返回解析结果，并带上 Cookie', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ authenticated: false }));

		const result = await requestJson<{ authenticated: boolean }>('/api/auth/me');

		expect(result).toEqual({ authenticated: false });
		const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
		expect(init.credentials).toBe('include');
	});
});

describe('fetchConfig', () => {
	it('JSON 响应返回版本并判定已连通', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ version: '2.0.0' }));

		const result = await fetchConfig();

		expect(result).toEqual({ ok: true, status: 200, detail: '已连通（版本 2.0.0）' });
	});

	it('200 + HTML（SPA 重写）判定失败，不再报已连通', async () => {
		fetchMock.mockResolvedValue(htmlResponse());

		const result = await fetchConfig();

		expect(result.ok).toBe(false);
		expect(result.detail).toContain('HTML');
		expect(result.detail).toContain('/api/config');
	});

	it('非 JSON 文本判定失败', async () => {
		fetchMock.mockResolvedValue(
			new Response('hello', { status: 200, headers: { 'content-type': 'text/plain' } })
		);

		const result = await fetchConfig();

		expect(result.ok).toBe(false);
		expect(result.detail).toContain('不是 JSON');
	});

	it('application/json 内容损坏时判定失败', async () => {
		fetchMock.mockResolvedValue(
			new Response('{broken', { status: 200, headers: { 'content-type': 'application/json' } })
		);

		const result = await fetchConfig();

		expect(result.ok).toBe(false);
		expect(result.detail).toContain('不是合法 JSON');
	});
});
