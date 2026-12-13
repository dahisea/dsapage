/**
 * DSAPI 基地址：构建期默认值 + 本机可覆盖。
 *
 * 留空 = 同源（推荐：用 Nginx / 腾讯云 EdgeOne 把 /api 反代到 DSAPI）。
 * 支持 https://api.example.com 或 /dsapi 这样的路径前缀，末尾斜杠会自动去掉。
 *
 * 为什么还要运行期覆盖：GitHub Pages 这类纯静态托管不能反代 /api，
 * 而 API 域名常常在部署之后才确定（甚至换了域名）。把地址写死在构建产物里，
 * 每次改域名都要重新构建 + 重新提交；改成“设置里填一次、存本机”更省事。
 *
 * 用 import.meta.env.PUBLIC_DSAPI_BASE 而不是 $env/static/public：
 * 前者在变量未定义时就是 undefined（默认同源），不会让没有 .env 的 CI/EdgeOne
 * 构建报 “is not exported by virtual:env/static/public”。vite.config.ts 里配置了
 * envPrefix: ['VITE_', 'PUBLIC_'] 来暴露这个前缀。
 */
const rawBase = String(import.meta.env.PUBLIC_DSAPI_BASE ?? '').trim();

/** 构建期内联的地址（只读，用于展示与兜底）。 */
export const API_BASE = rawBase.replace(/\/+$/, '');

const API_BASE_KEY = 'dsapage.apibase.v1';

/**
 * 只接受绝对 http(s) 地址：相对路径在静态站上等于“同源”，而静态站没有 /api 反代，
 * 填了也只会得到 404，不如直接判非法、保留原值。
 */
export function normalizeApiBase(value: string): string {
	const trimmed = (value ?? '').trim().replace(/\/+$/, '');
	if (!/^https?:\/\/[^\s/]+/i.test(trimmed)) return '';
	return trimmed;
}

/** 本机覆盖的 API 地址；没设置过返回空串。 */
export function getApiBaseOverride(): string {
	if (typeof localStorage === 'undefined') return '';
	try {
		return normalizeApiBase(localStorage.getItem(API_BASE_KEY) ?? '');
	} catch {
		return '';
	}
}

/** 保存/清除本机 API 地址覆盖（传空串即清除，回到构建期默认值）。 */
export function setApiBaseOverride(value: string): string {
	const normalized = normalizeApiBase(value);
	if (typeof localStorage === 'undefined') return normalized;
	try {
		if (normalized) localStorage.setItem(API_BASE_KEY, normalized);
		else localStorage.removeItem(API_BASE_KEY);
	} catch {
		/* 隐私模式：静默失败 */
	}
	return normalized;
}

/** 实际生效的基地址：本机覆盖优先，否则用构建期默认值（可能为空 = 同源）。 */
export function resolveApiBase(): string {
	return getApiBaseOverride() || API_BASE;
}

export function apiUrl(path: string): string {
	const p = path.startsWith('/') ? path : `/${path}`;
	return `${resolveApiBase()}${p}`;
}

const TOKEN_KEY = 'dsapage.token.v1';

/** 可选的 Bearer Token；同源反代 + 设备 Cookie 场景不需要。 */
export function getToken(): string {
	if (typeof localStorage === 'undefined') return '';
	try {
		return (localStorage.getItem(TOKEN_KEY) ?? '').trim();
	} catch {
		return '';
	}
}

export function setToken(token: string): void {
	if (typeof localStorage === 'undefined') return;
	try {
		const trimmed = token.trim();
		if (trimmed) localStorage.setItem(TOKEN_KEY, trimmed);
		else localStorage.removeItem(TOKEN_KEY);
	} catch {
		/* 隐私模式 / 禁用存储时静默失败 */
	}
}

export function authHeaders(): Record<string, string> {
	const token = getToken();
	return token ? { Authorization: `Bearer ${token}` } : {};
}

/** /api/ask 返回的附件元数据；data 只有在 includeData=true 时才存在。 */
export type AskAttachment = {
	name: string;
	mime_type: string;
	size?: number;
	url?: string;
	/** base64 内容（不带 data: 前缀）。 */
	data?: string;
};

export type AskEvent =
	| { type: 'delta'; text: string }
	| { type: 'replace'; text: string }
	| { type: 'thinking'; text: string }
	| {
			type: 'done';
			text?: string;
			images?: string[];
			thinking?: string;
			model?: string;
			elapsed?: number;
			conversationId?: string;
			attachments?: AskAttachment[];
	  }
	| { type: 'error'; message: string };

export type ApiErrorKind = 'auth' | 'queue' | 'busy' | 'timeout' | 'too-large' | 'network' | 'server';

export class ApiError extends Error {
	status: number;
	kind: ApiErrorKind;

	constructor(message: string, options: { status?: number; kind?: ApiErrorKind } = {}) {
		super(message);
		this.name = 'ApiError';
		this.status = options.status ?? 0;
		this.kind = options.kind ?? 'server';
	}
}

export type AskOptions = {
	prompt: string;
	images: File[];
	deepthink: boolean;
	search: boolean;
	/** DSAPI 后端 id（deepseek-web / claude-http …）；空串表示用后端的 DEFAULT_MODEL。 */
	model?: string;
	/** 覆盖后端 INCLUDE_THINKING，决定这次要不要返回思考过程。 */
	includeThinking?: boolean;
	signal?: AbortSignal;
};

export function statusKind(status: number, message: string): ApiErrorKind {
	if (status === 401 || status === 403) return 'auth';
	if (status === 429) return 'queue';
	if (status === 503) return 'busy';
	if (status === 413) return 'too-large';
	if (status === 504) return 'timeout';
	return 'server';
}

export async function readErrorBody(res: Response): Promise<string> {
	const contentType = (res.headers.get('content-type') || '').toLowerCase();
	if (contentType.includes('text/html')) return 'HTML 页面（可能是 SPA 重写或 /api 未反代）';
	try {
		if (contentType.includes('application/json')) {
			const body = (await res.json()) as { error?: unknown; message?: unknown };
			const message = body?.error ?? body?.message;
			if (typeof message === 'string' && message.trim()) return message.trim();
		} else {
			const text = (await res.text()).trim();
			if (text) return text.slice(0, 300);
		}
	} catch {
		/* 忽略解析失败 */
	}
	return `HTTP ${res.status}`;
}

export function friendlyHttpError(status: number, message: string): string {
	switch (status) {
		case 401:
			return `未授权（401）：这台设备还没有和 DSAPI 配对。同源部署请让后端下发设备 Cookie，或在「设置」里填写 API_KEY。后端返回：${message}`;
		case 403:
			return `拒绝访问（403）。后端返回：${message}`;
		case 413:
			return '图片太大，后端拒绝接收。请减少图片数量或压缩后重试。';
		case 429:
			return '后端队列已满（429）：DSAPI 的提问是串行执行的，等前面的任务结束再发一次。';
		case 503:
			return '服务暂时不可用（503）：可能正在清空对话或已暂停，稍后重试。';
		case 504:
			return '等待超时（504）：这一次后端处理太久，可以重发，或在 DSAPI 调大 REQUEST_TIMEOUT。';
		default:
			return `请求失败（HTTP ${status}）：${message}`;
	}
}

function isHtmlContentType(contentType: string): boolean {
	return contentType.includes('text/html') || contentType.includes('application/xhtml+xml');
}

function looksLikeHtml(text: string): boolean {
	return /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(text);
}

/**
 * 响应是否实际上是 HTML 页面。
 *
 * EdgeOne Pages 的 SPA 重写可能把 /api/* 落回 index.html 并返回 200；
 * 反向代理漏配时也会出现同样现象。不能把 HTML 当回答显示，也不能据此
 * 在设置里报「已连通」。
 */
export function isHtmlResponse(contentType: string, body = ''): boolean {
	return isHtmlContentType(contentType) || looksLikeHtml(body);
}

export function htmlResponseMessage(status: number, path: string): string {
	return (
		`接口 ${path} 返回的是 HTML 页面而不是 API 响应（HTTP ${status}）。` +
		'常见原因是 EdgeOne Pages 的 SPA 重写把 /api 请求落回了 index.html，' +
		'或反向代理没有把 /api 转发到 DSAPI。请检查 edgeone.json / Nginx 的 /api 规则和 PUBLIC_DSAPI_BASE。'
	);
}

function isAbortError(err: unknown): boolean {
	return err instanceof DOMException ? err.name === 'AbortError' : (err as { name?: string })?.name === 'AbortError';
}

function toAskAttachment(value: unknown): AskAttachment | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const name = typeof record.name === 'string' ? record.name.trim() : '';
	if (!name) return null;
	const attachment: AskAttachment = {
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

function frameToEvent(frame: { event: string; data: string }): AskEvent | null {
	const { event, data } = frame;
	if (data.trim() === '[DONE]') return { type: 'done' };

	let payload: unknown = null;
	try {
		payload = JSON.parse(data);
	} catch {
		payload = null;
	}
	const object = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;

	if (event === 'delta' || event === 'message' || event === '') {
		if (object) {
			const text = typeof object.text === 'string' ? object.text : typeof object.delta === 'string' ? object.delta : '';
			return text ? { type: 'delta', text } : null;
		}
		// 兼容「data 直接放纯文本」的简易 SSE。
		return data ? { type: 'delta', text: data } : null;
	}

	if (event === 'replace') {
		const text = object && typeof object.text === 'string' ? object.text : '';
		return text ? { type: 'replace', text } : null;
	}

	if (event === 'thinking') {
		const text =
			(object && typeof object.text === 'string' && object.text) ||
			(object && typeof object.delta === 'string' && object.delta) ||
			'';
		return text ? { type: 'thinking', text } : null;
	}

	if (event === 'done') {
		const text = object && typeof object.text === 'string' ? object.text : undefined;
		const images =
			object && Array.isArray(object.images)
				? object.images.filter((item): item is string => typeof item === 'string')
				: undefined;
		const done: Extract<AskEvent, { type: 'done' }> = { type: 'done', text, images };
		if (object) {
			if (typeof object.thinking === 'string' && object.thinking) done.thinking = object.thinking;
			if (typeof object.model === 'string' && object.model) done.model = object.model;
			if (typeof object.elapsed === 'number' && Number.isFinite(object.elapsed) && object.elapsed > 0) {
				done.elapsed = object.elapsed;
			}
			if (typeof object.conversation_id === 'string' && object.conversation_id) {
				done.conversationId = object.conversation_id;
			}
			if (Array.isArray(object.attachments)) {
				const attachments = object.attachments
					.map(toAskAttachment)
					.filter((item): item is AskAttachment => item !== null);
				if (attachments.length > 0) done.attachments = attachments;
			}
		}
		return done;
	}

	if (event === 'error') {
		const message =
			(object && typeof object.error === 'string' && object.error) ||
			(object && typeof object.message === 'string' && object.message) ||
			data ||
			'后端返回了一个错误';
		return { type: 'error', message };
	}

	return null;
}

/** 解析一个 SSE 帧（两个换行分隔），heartbeat / 注释行返回 null。 */
export function parseSSEFrame(raw: string): { event: string; data: string } | null {
	let event = 'message';
	const dataLines: string[] = [];
	for (const line of raw.split(/\r?\n/)) {
		if (!line || line.startsWith(':')) continue;
		const colon = line.indexOf(':');
		const field = colon === -1 ? line : line.slice(0, colon);
		let value = colon === -1 ? '' : line.slice(colon + 1);
		if (value.startsWith(' ')) value = value.slice(1);
		if (field === 'event') event = value;
		else if (field === 'data') dataLines.push(value);
	}
	if (dataLines.length === 0) return null;
	return { event, data: dataLines.join('\n') };
}

export function splitSSEFrames(buffer: string): { frames: string[]; rest: string } {
	const frames: string[] = [];
	let rest = buffer;
	while (true) {
		const match = rest.match(/\r?\n\r?\n/);
		if (!match || match.index === undefined) break;
		frames.push(rest.slice(0, match.index));
		rest = rest.slice(match.index + match[0].length);
	}
	return { frames, rest };
}

function toDataUrl(value: string): string {
	const trimmed = value.trim();
	if (/^data:image\//i.test(trimmed)) return trimmed;
	return `data:image/png;base64,${trimmed}`;
}

/**
 * 向后端提问并以异步事件流返回结果。
 *
 * 请求是 multipart POST，字段与 DSAPI 对齐：
 *   prompt / images / output=text / deepthink / search / model / include_thinking
 *
 * 优先请求 text/event-stream（event: delta / done / error）；
 * 后端（例如当前版本的 DSAPI）返回普通 JSON 时自动回退成一次性 done 事件。
 */
export async function* askStream(options: AskOptions): AsyncGenerator<AskEvent, void, void> {
	const form = new FormData();
	if (options.prompt) form.append('prompt', options.prompt);
	for (const image of options.images) form.append('images', image, image.name || 'image.jpg');
	form.append('output', 'text');
	form.append('deepthink', options.deepthink ? 'true' : 'false');
	form.append('search', options.search ? 'true' : 'false');
	// 空 model 不发：让后端用它自己的 DEFAULT_MODEL，老版本 DSAPI 也不会因为
	// 多出一个空字段而拒绝请求。
	if (options.model?.trim()) form.append('model', options.model.trim());
	if (typeof options.includeThinking === 'boolean') {
		form.append('include_thinking', options.includeThinking ? 'true' : 'false');
	}

	let res: Response;
	try {
		res = await fetch(apiUrl('/api/ask?stream=1'), {
			method: 'POST',
			body: form,
			signal: options.signal,
			// 同源反代时带上 DSAPI 下发的设备 Cookie。
			credentials: 'include',
			headers: {
				Accept: 'text/event-stream',
				...authHeaders()
			}
		});
	} catch (err) {
		if (isAbortError(err)) throw err;
		throw new ApiError(
			`连不上后端（${resolveApiBase() || '同源'}）。请检查 PUBLIC_DSAPI_BASE、反向代理和网络：${
				err instanceof Error ? err.message : String(err)
			}`,
			{ kind: 'network' }
		);
	}

	if (!res.ok) {
		const body = await readErrorBody(res);
		throw new ApiError(friendlyHttpError(res.status, body), {
			status: res.status,
			kind: statusKind(res.status, body)
		});
	}
	if (res.status === 204) {
		yield { type: 'done' };
		return;
	}

	const contentType = (res.headers.get('content-type') || '').toLowerCase();

	if (contentType.includes('text/event-stream')) {
		if (!res.body) {
			throw new ApiError('后端返回了 SSE，但当前浏览器不支持流式读取', { kind: 'server' });
		}

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let firstChunkChecked = false;

		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				if (buffer.charCodeAt(0) === 0xfeff) buffer = buffer.slice(1);
				if (!firstChunkChecked && buffer.trim()) {
					firstChunkChecked = true;
					// 有些反代会把 HTML 标成 text/event-stream，这里再兜一层。
					if (isHtmlResponse('', buffer.slice(0, 200))) {
						await reader.cancel().catch(() => undefined);
						throw new ApiError(htmlResponseMessage(res.status, '/api/ask'), {
							status: res.status,
							kind: 'server'
						});
					}
				}

				const { frames, rest } = splitSSEFrames(buffer);
				buffer = rest;
				for (const rawFrame of frames) {
					const frame = parseSSEFrame(rawFrame);
					if (!frame) continue;
					const event = frameToEvent(frame);
					if (!event) continue;
					yield event;
					if (event.type === 'done' || event.type === 'error') {
						await reader.cancel().catch(() => undefined);
						return;
					}
				}
			}

			buffer += decoder.decode();
			if (buffer.trim()) {
				const frame = parseSSEFrame(buffer);
				const event = frame ? frameToEvent(frame) : null;
				if (event) yield event;
			}
		} finally {
			reader.releaseLock();
		}
		return;
	}

	if (contentType.includes('application/json')) {
		const raw = await res.text();
		if (isHtmlResponse(contentType, raw)) {
			throw new ApiError(htmlResponseMessage(res.status, '/api/ask'), {
				status: res.status,
				kind: 'server'
			});
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new ApiError(
				`后端返回的 Content-Type 是 application/json，但内容不是合法 JSON（HTTP ${res.status}）。` +
					'请检查反向代理是否改写了响应体，或后端是否返回了错误页面。',
				{ status: res.status, kind: 'server' }
			);
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new ApiError('后端返回的 JSON 不是对象，无法读取 text / images。', {
				status: res.status,
				kind: 'server'
			});
		}
		const body = parsed as {
			text?: unknown;
			images?: unknown;
			error?: unknown;
			thinking?: unknown;
			model?: unknown;
			conversation_id?: unknown;
			attachments?: unknown;
		};
		if (typeof body?.error === 'string' && body.error.trim()) {
			throw new ApiError(body.error.trim(), { kind: 'server' });
		}
		const text = typeof body?.text === 'string' ? body.text : '';
		const images = Array.isArray(body?.images)
			? body.images.filter((item): item is string => typeof item === 'string').map(toDataUrl)
			: undefined;
		const done: Extract<AskEvent, { type: 'done' }> = { type: 'done', text, images };
		if (typeof body?.thinking === 'string' && body.thinking) done.thinking = body.thinking;
		if (typeof body?.model === 'string' && body.model) done.model = body.model;
		if (typeof body?.conversation_id === 'string' && body.conversation_id) {
			done.conversationId = body.conversation_id;
		}
		if (Array.isArray(body?.attachments)) {
			const attachments = body.attachments
				.map(toAskAttachment)
				.filter((item): item is AskAttachment => item !== null);
			if (attachments.length > 0) done.attachments = attachments;
		}
		yield done;
		return;
	}

	// text/plain 等兜底：把整个响应体当作回答文本。
	const text = (await res.text()).trim();
	if (isHtmlResponse(contentType, text)) {
		throw new ApiError(htmlResponseMessage(res.status, '/api/ask'), {
			status: res.status,
			kind: 'server'
		});
	}
	if (!text) throw new ApiError('后端返回了空响应（Content-Type: ' + (contentType || '未知') + '）');
	yield { type: 'done', text };
}

/** 设置面板里的连通性自检：GET /api/config。 */
export async function fetchConfig(): Promise<{ ok: boolean; status: number; detail: string }> {
	let res: Response;
	try {
		res = await fetch(apiUrl('/api/config'), {
			credentials: 'include',
			headers: { Accept: 'application/json', ...authHeaders() }
		});
	} catch (err) {
		return {
			ok: false,
			status: 0,
			detail: `网络失败：${err instanceof Error ? err.message : String(err)}（跨域时后端需允许 CORS 与凭据）`
		};
	}
	if (!res.ok) {
		const message = await readErrorBody(res);
		return { ok: false, status: res.status, detail: friendlyHttpError(res.status, message) };
	}
	const contentType = (res.headers.get('content-type') || '').toLowerCase();
	let raw: string;
	try {
		raw = await res.text();
	} catch (err) {
		return {
			ok: false,
			status: res.status,
			detail: `读取 /api/config 响应失败：${err instanceof Error ? err.message : String(err)}`
		};
	}

	if (isHtmlResponse(contentType, raw)) {
		return { ok: false, status: res.status, detail: htmlResponseMessage(res.status, '/api/config') };
	}
	if (!contentType.includes('application/json')) {
		return {
			ok: false,
			status: res.status,
			detail:
				`服务可达，但 /api/config 返回的不是 JSON（Content-Type: ${contentType || '未知'}）。` +
				'EdgeOne 的 SPA 重写可能把 /api/config 落回 index.html，或反向代理没有把 /api 转发到 DSAPI。'
		};
	}

	let body: Record<string, unknown>;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error('JSON 根不是对象');
		}
		body = parsed as Record<string, unknown>;
	} catch (err) {
		return {
			ok: false,
			status: res.status,
			detail: `后端返回的 /api/config 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`
		};
	}

	if (typeof body.error === 'string' && body.error.trim()) {
		return { ok: false, status: res.status, detail: `后端返回错误：${body.error.trim()}` };
	}
	const version = typeof body.version === 'string' ? body.version : '';
	return { ok: true, status: res.status, detail: version ? `已连通（版本 ${version}）` : '已连通' };
}

export type JsonRequestOptions = {
	method?: string;
	/** 会被 JSON.stringify；undefined 时不带请求体。 */
	body?: unknown;
	signal?: AbortSignal;
	headers?: Record<string, string>;
	/** 覆盖 HTTP 错误文案；默认用 friendlyHttpError。 */
	describeStatus?: (status: number, message: string) => string;
};

/**
 * 账号 / 对话历史接口共用的 JSON 请求。
 *
 * - 始终带 `credentials: 'include'`，让浏览器发送 HttpOnly 的 `dsapi_session`；
 * - 有 Bearer Token 时继续附带（老部署 / 跨域直连仍可工作）；
 * - 把 HTML 页面（EdgeOne SPA 重写、反代漏配）识别成明确错误，而不是 JSON 解析失败；
 * - 空响应返回 undefined，调用方按需兜底。
 */
export async function requestJson<T>(path: string, options: JsonRequestOptions = {}): Promise<T> {
	const headers: Record<string, string> = {
		Accept: 'application/json',
		...authHeaders(),
		...options.headers
	};
	let body: string | undefined;
	if (options.body !== undefined) {
		headers['Content-Type'] = 'application/json';
		body = JSON.stringify(options.body);
	}

	let res: Response;
	try {
		const init: RequestInit = {
			method: options.method ?? 'GET',
			credentials: 'include',
			cache: 'no-store',
			headers,
			signal: options.signal
		};
		if (body !== undefined) init.body = body;
		res = await fetch(apiUrl(path), init);
	} catch (err) {
		if (isAbortError(err)) throw err;
		throw new ApiError(
			`连不上后端（${resolveApiBase() || '同源'}）。请检查 PUBLIC_DSAPI_BASE、反向代理、CORS 与凭据：${
				err instanceof Error ? err.message : String(err)
			}`,
			{ kind: 'network' }
		);
	}

	if (!res.ok) {
		const message = await readErrorBody(res);
		throw new ApiError((options.describeStatus ?? friendlyHttpError)(res.status, message), {
			status: res.status,
			kind: statusKind(res.status, message)
		});
	}

	const contentType = (res.headers.get('content-type') || '').toLowerCase();
	let raw: string;
	try {
		raw = await res.text();
	} catch (err) {
		throw new ApiError(`读取 ${path} 响应失败：${err instanceof Error ? err.message : String(err)}`, {
			status: res.status,
			kind: 'server'
		});
	}
	if (isHtmlResponse(contentType, raw)) {
		throw new ApiError(htmlResponseMessage(res.status, path), { status: res.status, kind: 'server' });
	}
	if (!raw.trim()) return undefined as T;

	try {
		return JSON.parse(raw) as T;
	} catch (err) {
		throw new ApiError(
			`${path} 返回的不是合法 JSON（HTTP ${res.status}）：${err instanceof Error ? err.message : String(err)}`,
			{ status: res.status, kind: 'server' }
		);
	}
}
