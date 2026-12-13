import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { login, logout, me, register } from './auth';

const fetchMock = vi.fn();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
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

describe('me', () => {
	it('未登录时返回 authenticated: false，并带上 Cookie', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ authenticated: false }));

		const result = await me();

		expect(result.authenticated).toBe(false);
		expect(result.user).toBeUndefined();
		const { url, init } = lastCall();
		expect(url).toContain('/api/auth/me');
		expect(init.credentials).toBe('include');
	});

	it('已登录时解析用户与注册开关', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				authenticated: true,
				user: { id: 'u-1', username: 'alice' },
				registration_open: true
			})
		);

		const result = await me();

		expect(result).toEqual({
			authenticated: true,
			user: { id: 'u-1', username: 'alice' },
			registration_open: true
		});
	});

	it('用户信息残缺时按未登录处理', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ authenticated: true, user: { id: 'u-1' } }));

		const result = await me();

		expect(result.authenticated).toBe(false);
		expect(result.user).toBeUndefined();
	});
});

describe('login', () => {
	it('POST JSON，凭据 include，返回用户', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({ ok: true, user: { id: 'u-1', username: 'alice' } })
		);

		const user = await login('  alice  ', 'secret123');

		expect(user).toEqual({ id: 'u-1', username: 'alice' });
		const { url, init } = lastCall();
		expect(url).toContain('/api/auth/login');
		expect(init.method).toBe('POST');
		expect(init.credentials).toBe('include');
		expect(JSON.parse(String(init.body))).toEqual({
			username: 'alice',
			password: 'secret123'
		});
	});

	it('401 时直接暴露后端文案，不显示“设备未配对”', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ error: '用户名或密码错误' }, 401));

		const error = await login('alice', 'wrong-password').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(401);
		expect((error as ApiError).kind).toBe('auth');
		expect((error as ApiError).message).toBe('用户名或密码错误');
	});

	it('网络失败转成可读的 ApiError', async () => {
		fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

		const error = await login('alice', 'secret123').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).kind).toBe('network');
		expect((error as ApiError).message).toContain('连不上后端');
	});
});

describe('register / logout', () => {
	it('注册口令非空时才发送 register_token', async () => {
		fetchMock.mockResolvedValueOnce(
			jsonResponse({ ok: true, user: { id: 'u-1', username: 'alice' } }, 201)
		);
		await register('alice', 'secret123');
		let call = lastCall();
		expect(call.url).toContain('/api/auth/register');
		expect(JSON.parse(String(call.init.body))).toEqual({
			username: 'alice',
			password: 'secret123'
		});

		fetchMock.mockResolvedValueOnce(
			jsonResponse({ ok: true, user: { id: 'u-2', username: 'bob' } }, 201)
		);
		await register('bob', 'secret123', '  invite-token  ');
		call = lastCall();
		expect(JSON.parse(String(call.init.body))).toEqual({
			username: 'bob',
			password: 'secret123',
			register_token: 'invite-token'
		});
	});

	it('注册 403 时保留后端的注册关闭提示', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({ error: '注册已关闭（首个账号已存在，且未配置 AUTH_REGISTER_TOKEN）' }, 403)
		);

		const error = await register('alice', 'secret123').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).message).toContain('AUTH_REGISTER_TOKEN');
	});

	it('logout 用 POST 结束会话', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

		await logout();

		const { url, init } = lastCall();
		expect(url).toContain('/api/auth/logout');
		expect(init.method).toBe('POST');
		expect(init.credentials).toBe('include');
	});

	it('登录成功但响应缺少用户信息时报错，避免假装已登录', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

		const error = await login('alice', 'secret123').catch((err: unknown) => err);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).message).toContain('用户信息');
	});
});
