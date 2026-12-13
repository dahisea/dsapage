// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkBackend, checkCamera, checkStreaming } from './diagnostics';

const fetchMock = vi.fn();

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function sseResponse(frames: string[], status = 200): Response {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const frame of frames) controller.enqueue(encoder.encode(frame));
			controller.close();
		}
	});
	return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

beforeEach(() => {
	localStorage.clear();
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('checkBackend', () => {
	it('健康检查与模型列表都通过', async () => {
		fetchMock.mockImplementation((url: string) => {
			if (url.endsWith('/healthz')) {
				return Promise.resolve(
					json({ version: '2.0.0', browser_mode: 'off', browser: false, default_model: 'glm', models: ['glm'] })
				);
			}
			return Promise.resolve(
				json({
					default_model: 'glm-guest',
					models: [
						{ id: 'glm-guest', label: 'GLM 访客版', available: true },
						{ id: 'claude-expert', label: 'Claude Expert', available: false, hint: '设置 ANTHROPIC_API_KEY 后可用' }
					]
				})
			);
		});

		const checks = await checkBackend();
		// health + 模型汇总 + 未就绪清单
		expect(checks.map((c) => c.status)).toEqual(['ok', 'ok', 'warn']);
		expect(checks[0].detail).toContain('v2.0.0');
		expect(checks[0].detail).toContain('默认 glm');
		expect(checks[1].detail).toContain('2 个后端，1 个可用');
		expect(checks[1].detail).toContain('默认 glm-guest');
		expect(checks[1].detail).toContain('glm-guest');
		expect(checks[2].id).toBe('models-down');
		expect(checks[2].detail).toContain('claude-expert：设置 ANTHROPIC_API_KEY 后可用');
	});

	it('没有任何可用后端时汇总项降级为 warn', async () => {
		fetchMock.mockImplementation((url: string) => {
			if (url.endsWith('/healthz')) return Promise.resolve(json({ version: '3.0.0', browser_mode: 'off' }));
			return Promise.resolve(
				json({
					default_model: 'deepseek-web',
					models: [{ id: 'deepseek-web', available: false, hint: 'BROWSER_MODE=off，已禁用网页自动化后端' }]
				})
			);
		});

		const checks = await checkBackend();
		const summary = checks.find((check) => check.id === 'models');
		expect(summary?.status).toBe('warn');
		expect(summary?.detail).toContain('0 个可用');
		expect(summary?.detail).toContain('没有可用后端');
	});

	it('401 时给出配对/令牌提示', async () => {
		fetchMock.mockResolvedValue(json({ error: 'unauthorized' }, 401));
		const checks = await checkBackend();
		expect(checks.map((c) => c.status)).toEqual(['bad', 'bad']);
		expect(checks[0].detail).toContain('401');
		expect(checks[0].detail).toContain('API_KEY');
	});

	it('网络失败时提示 CORS/反向代理', async () => {
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
		const checks = await checkBackend();
		expect(checks.map((c) => c.status)).toEqual(['bad', 'bad']);
		expect(checks[0].detail).toContain('网络失败');
		expect(checks[0].detail).toContain('CORS');
	});

	it('500 归入服务端错误', async () => {
		fetchMock.mockResolvedValue(json({ error: 'boom' }, 500));
		const checks = await checkBackend();
		expect(checks[0].detail).toContain('500');
	});
});

describe('checkStreaming', () => {
	it('收到 delta + done 判定通过', async () => {
		fetchMock.mockResolvedValue(
			sseResponse([
				'event: delta\ndata: {"text":"你"}\n\n',
				'event: delta\ndata: {"text":"好"}\n\n',
				'event: done\ndata: {"text":"你好"}\n\n'
			])
		);
		const result = await checkStreaming();
		expect(result.status).toBe('ok');
		expect(result.detail).toContain('收到增量与 done');
	});

	it('只有 done 时提示可能被代理缓冲', async () => {
		fetchMock.mockResolvedValue(sseResponse(['event: done\ndata: {"text":"你好"}\n\n']));
		const result = await checkStreaming();
		expect(result.status).toBe('warn');
		expect(result.detail).toContain('缓冲');
	});

	it('流里出现 error 事件判定失败', async () => {
		fetchMock.mockResolvedValue(sseResponse(['event: error\ndata: {"error":"boom"}\n\n']));
		const result = await checkStreaming();
		expect(result.status).toBe('bad');
		expect(result.detail).toContain('error 事件');
		// 把后端给的真实原因带出来，别只说“看日志”
		expect(result.detail).toContain('boom');
	});

	it('带上选中的模型，并把模型名写进结论', async () => {
		fetchMock.mockResolvedValue(sseResponse(['event: done\ndata: {"text":"好"}\n\n']));

		const result = await checkStreaming('claude-http');

		const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
		expect((init.body as FormData).get('model')).toBe('claude-http');
		expect(result.detail).toContain('claude-http');
	});

	it('HTTP 401 直接给出鉴权提示', async () => {
		fetchMock.mockResolvedValue(json({ error: 'unauthorized' }, 401));
		const result = await checkStreaming();
		expect(result.status).toBe('bad');
		expect(result.detail).toContain('401');
	});

	it('返回 HTML（SPA 重写）时提示 /api 未反代', async () => {
		fetchMock.mockResolvedValue(
			new Response('<!doctype html><html><body>SPA</body></html>', {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8' }
			})
		);
		const result = await checkStreaming();
		expect(result.status).toBe('bad');
		expect(result.detail).toContain('HTML');
		expect(result.detail).toContain('/api/ask');
	});

	it('超时/中止时提示 30 秒内没有事件', async () => {
		fetchMock.mockRejectedValue(new DOMException('aborted', 'AbortError'));
		const result = await checkStreaming();
		expect(result.status).toBe('bad');
		expect(result.detail).toContain('30 秒');
	});
});

describe('checkCamera', () => {
	function setMediaDevices(value: unknown): void {
		Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true });
	}

	it('不支持 mediaDevices 时提示降级系统相机', async () => {
		setMediaDevices(undefined);
		const result = await checkCamera();
		expect(result.status).toBe('warn');
		expect(result.detail).toContain('系统相机');
	});

	it('授权成功并释放摄像头', async () => {
		const stop = vi.fn();
		setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) });
		const result = await checkCamera();
		expect(result.status).toBe('ok');
		expect(result.detail).toContain('释放');
		expect(stop).toHaveBeenCalledTimes(1);
	});

	it('权限被拒绝时给操作建议', async () => {
		setMediaDevices({
			getUserMedia: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
		});
		const result = await checkCamera();
		expect(result.status).toBe('warn');
		expect(result.detail).toContain('权限被拒绝');
	});

	it('没有摄像头时判定失败', async () => {
		setMediaDevices({
			getUserMedia: vi.fn().mockRejectedValue(new DOMException('none', 'NotFoundError'))
		});
		const result = await checkCamera();
		expect(result.status).toBe('bad');
		expect(result.detail).toContain('没有找到');
	});
});
