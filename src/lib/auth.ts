/**
 * DSAPI 账号接口。
 *
 * 登录态是 DSAPI 下发的 HttpOnly Cookie `dsapi_session`，前端读不到也不应该读；
 * 这里所有请求都用 `credentials: 'include'`（由 requestJson 统一处理）。
 * Bearer Token 仍由 api.ts 维护，未登录 / 本机使用时保持原行为。
 */
import { ApiError, requestJson } from './api';

export type AuthUser = {
	id: string;
	username: string;
};

export type MeResult = {
	authenticated: boolean;
	user?: AuthUser;
	/** 后端只在已登录时返回；未登录时无法得知注册是否开放。 */
	registration_open?: boolean;
};

type AuthResponse = {
	ok?: boolean;
	user?: unknown;
	expires_at?: string;
};

function normalizeUser(value: unknown): AuthUser | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const id = typeof record.id === 'string' ? record.id.trim() : '';
	const username = typeof record.username === 'string' ? record.username.trim() : '';
	if (!id || !username) return null;
	return { id, username };
}

/** 账号接口的 4xx 直接显示后端文案（登录失败、注册口令错误都不是“设备未配对”）。 */
function describeAuthStatus(status: number, message: string): string {
	return message || `账号请求失败（HTTP ${status}）`;
}

function requireUser(body: AuthResponse, action: string): AuthUser {
	const user = normalizeUser(body.user);
	if (!user) throw new ApiError(`${action}成功，但后端没有返回用户信息`, { kind: 'server' });
	return user;
}

export async function me(signal?: AbortSignal): Promise<MeResult> {
	const body = await requestJson<MeResult>('/api/auth/me', {
		signal,
		describeStatus: describeAuthStatus
	});
	const user = body && typeof body === 'object' ? normalizeUser(body.user) : null;
	return {
		authenticated: Boolean(body?.authenticated) && user !== null,
		user: user ?? undefined,
		registration_open:
			typeof body?.registration_open === 'boolean' ? body.registration_open : undefined
	};
}

export async function login(
	username: string,
	password: string,
	signal?: AbortSignal
): Promise<AuthUser> {
	const body = await requestJson<AuthResponse>('/api/auth/login', {
		method: 'POST',
		body: { username: username.trim(), password },
		signal,
		describeStatus: describeAuthStatus
	});
	return requireUser(body, '登录');
}

export async function register(
	username: string,
	password: string,
	registerToken = '',
	signal?: AbortSignal
): Promise<AuthUser> {
	const body = await requestJson<AuthResponse>('/api/auth/register', {
		method: 'POST',
		body: {
			username: username.trim(),
			password,
			...(registerToken.trim() ? { register_token: registerToken.trim() } : {})
		},
		signal,
		describeStatus: describeAuthStatus
	});
	return requireUser(body, '注册');
}

export async function logout(signal?: AbortSignal): Promise<void> {
	await requestJson<{ ok?: boolean }>('/api/auth/logout', {
		method: 'POST',
		signal,
		describeStatus: describeAuthStatus
	});
}
