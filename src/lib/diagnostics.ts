/**
 * 连接诊断：让用户在 EdgeOne / 手机浏览器里快速判断“到底哪一层不通”。
 * 不依赖浏览器自动化，纯前端 fetch。
 */
import { ApiError, apiUrl, authHeaders, isHtmlResponse, resolveApiBase } from './api';
import { fetchModels, type ModelCatalog } from './models';

export type CheckStatus = 'ok' | 'warn' | 'bad' | 'skip';

export interface CheckResult {
	id: string;
	label: string;
	status: CheckStatus;
	detail: string;
}

const TIMEOUT_MS = 10_000;

async function request(path: string, timeoutMs = TIMEOUT_MS): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(apiUrl(path), {
			credentials: 'include',
			signal: controller.signal,
			headers: { Accept: 'application/json', ...authHeaders() }
		});
	} finally {
		clearTimeout(timer);
	}
}

function httpHint(status: number): string {
	if (status === 401) return '401：未授权。同源模式请确认设备 Cookie；跨域模式请在设置里填 API_KEY（Bearer）。';
	if (status === 403) return '403：被拒绝。检查 CORS_ORIGINS 是否与当前页面域名完全一致。';
	if (status === 404) return '404：接口不存在。检查 PUBLIC_DSAPI_BASE 是否指向 DSAPI 根地址（不要带 /api）。';
	if (status === 429) return '429：队伍已满，稍后重试。';
	if (status === 503) return '503：服务暂不可用（可能正在清空对话或连续失败）。';
	return `${status}：服务端返回错误。`;
}

function networkHint(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err);
	return `网络失败：${message}。跨域时后端需允许 CORS 与凭据；同源时检查反向代理是否把 /api 转发到 DSAPI。`;
}

export function endpointLabel(): string {
	return resolveApiBase() || '同源（当前域名下的 /api）';
}

export function authMode(): string {
	return authHeaders().Authorization ? 'Bearer Token' : '设备 Cookie（同源）';
}

/** 后端可达性 + 鉴权 + 模型列表。 */
export async function checkBackend(): Promise<CheckResult[]> {
	const checks: CheckResult[] = [];

	// 1) /healthz
	try {
		const res = await request('/healthz');
		if (!res.ok) {
			checks.push({ id: 'health', label: '后端连通 /healthz', status: 'bad', detail: httpHint(res.status) });
		} else {
			const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
			const version = typeof body.version === 'string' ? body.version : '?';
			const mode = body.browser_mode === 'off' ? '无浏览器模式' : `浏览器${body.browser ? '就绪' : '未启动'}`;
			const defaultModel = typeof body.default_model === 'string' ? body.default_model : '';
			const models = Array.isArray(body.models) ? body.models.length : 0;
			checks.push({
				id: 'health',
				label: '后端连通 /healthz',
				status: 'ok',
				detail: `DSAPI v${version} · ${mode} · 默认 ${defaultModel || `${models} 个模型`}`
			});
		}
	} catch (err) {
		checks.push({ id: 'health', label: '后端连通 /healthz', status: 'bad', detail: networkHint(err) });
	}

	// 2) /api/models（真正验证鉴权）
	try {
		// 用和页面同一份规范化逻辑：诊断里看到的后端列表 == 下拉框里的列表。
		const catalog = await fetchModels();
		checks.push(...modelChecks(catalog));
	} catch (err) {
		if (err instanceof ApiError && err.status > 0) {
			checks.push({
				id: 'models',
				label: '鉴权与模型列表',
				status: 'bad',
				detail: `${httpHint(err.status)} ${err.message}`
			});
		} else {
			checks.push({ id: 'models', label: '鉴权与模型列表', status: 'bad', detail: networkHint(err) });
		}
	}

	return checks;
}

/** 把模型目录折成两条检查项：能用的 / 写明原因不能用的。 */
export function modelChecks(catalog: ModelCatalog): CheckResult[] {
	const available = catalog.models.filter((model) => model.available);
	const down = catalog.models.filter((model) => !model.available);
	const source = catalog.default_model ? ` · 默认 ${catalog.default_model}` : '';
	const checks: CheckResult[] = [
		{
			id: 'models',
			label: '鉴权与模型列表',
			status: available.length > 0 ? 'ok' : 'warn',
			detail:
				`${catalog.models.length} 个后端，${available.length} 个可用${source}` +
				(available.length
					? `：${available
							.slice(0, 5)
							.map((model) => model.id)
							.join(' / ')}`
					: '。没有可用后端时提问必然失败，先补齐账号 / 密钥，或关掉 BROWSER_MODE=off')
		}
	];
	if (down.length > 0) {
		checks.push({
			id: 'models-down',
			label: '未就绪的后端',
			status: 'warn',
			detail: down.map((model) => `${model.id}：${model.hint || '后端未说明原因'}`).join('；')
		});
	}
	return checks;
}

/**
 * 真实发一次流式提问，验证 SSE。prompt 以 test 开头，跳过默认前缀。
 *
 * 带上当前选中的 model：否则会落到后端 DEFAULT_MODEL（可能正好不可用），
 * 诊断结论就和用户真实发送时不一致。
 */
export async function checkStreaming(model = ''): Promise<CheckResult> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 30_000);
	const started = performance.now();
	try {
		const form = new FormData();
		form.append('prompt', 'test ping');
		form.append('output', 'text');
		if (model.trim()) form.append('model', model.trim());
		const res = await fetch(apiUrl('/api/ask?stream=1'), {
			method: 'POST',
			body: form,
			signal: controller.signal,
			credentials: 'include',
			headers: { Accept: 'text/event-stream', ...authHeaders() }
		});
		if (!res.ok) {
			return { id: 'stream', label: '流式输出 SSE', status: 'bad', detail: httpHint(res.status) };
		}
		const contentType = (res.headers.get('content-type') || '').toLowerCase();
		if (isHtmlResponse(contentType)) {
			return {
				id: 'stream',
				label: '流式输出 SSE',
				status: 'bad',
				detail:
					'接口返回的是 HTML 页面而不是 SSE/JSON（Content-Type: text/html）。' +
					'EdgeOne 的 SPA 重写可能把 /api/ask 落回 index.html，或反向代理没有把 /api 转发到 DSAPI。'
			};
		}
		const body = res.body;
		if (!body) {
			return { id: 'stream', label: '流式输出 SSE', status: 'bad', detail: '响应没有可读流，浏览器或代理可能不支持 SSE。' };
		}
		const reader = body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let sawDelta = false;
		let sawDone = false;
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				if (buffer.includes('event: delta') || buffer.includes('event: replace')) sawDelta = true;
				if (buffer.includes('event: done')) {
					sawDone = true;
					break;
				}
				if (buffer.includes('event: error')) {
					// 把后端真正的原因带出来，而不是只说“请看服务端日志”。
					const raw = /event: error\r?\ndata: (.*)/.exec(buffer)?.[1] ?? '';
					let reason = raw.trim();
					try {
						const parsed = JSON.parse(reason) as { error?: unknown; message?: unknown };
						if (typeof parsed.error === 'string' && parsed.error.trim()) reason = parsed.error.trim();
						else if (typeof parsed.message === 'string' && parsed.message.trim()) reason = parsed.message.trim();
					} catch {
						/* 非 JSON：保留原文 */
					}
					return {
						id: 'stream',
						label: '流式输出 SSE',
						status: 'bad',
						detail: `后端在流中返回了 error 事件：${reason || '（没有给出原因）'}${
							model ? ` · 模型 ${model}` : ''
						}`
					};
				}
			}
		} finally {
			await reader.cancel().catch(() => undefined);
		}
		const ms = Math.round(performance.now() - started);
		const via = model ? ` ${model}` : '';
		if (sawDelta && sawDone) {
			return {
				id: 'stream',
				label: '流式输出 SSE',
				status: 'ok',
				detail: `收到增量与 done（${ms} ms${via ? ` ·${via}` : ''}）`
			};
		}
		if (sawDone) {
			return {
				id: 'stream',
				label: '流式输出 SSE',
				status: 'warn',
				detail: `只收到 done，没有增量（${ms} ms${via ? ` ·${via}` : ''}）。回答可能很短，或代理做了整段缓冲。`
			};
		}
		return {
			id: 'stream',
			label: '流式输出 SSE',
			status: 'bad',
			detail: `连接已结束但没有收到 delta/done（${ms} ms${via ? ` ·${via}` : ''}）。检查反向代理是否关闭缓冲。`
		};
	} catch (err) {
		if (err instanceof DOMException && err.name === 'AbortError') {
			return {
				id: 'stream',
				label: '流式输出 SSE',
				status: 'bad',
				detail: '30 秒内没有收到任何流式事件。浏览器后端可能较慢，或代理把流缓冲住了。'
			};
		}
		return { id: 'stream', label: '流式输出 SSE', status: 'bad', detail: networkHint(err) };
	} finally {
		clearTimeout(timer);
	}
}

/** 摄像头权限自检；拿到流后立即释放。 */
export async function checkCamera(): Promise<CheckResult> {
	if (!navigator.mediaDevices?.getUserMedia) {
		return {
			id: 'camera',
			label: '摄像头权限',
			status: 'warn',
			detail: '当前浏览器不支持实时摄像头；点「拍一张」会降级调起系统相机。'
		};
	}
	try {
		const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
		stream.getTracks().forEach((track) => track.stop());
		return { id: 'camera', label: '摄像头权限', status: 'ok', detail: '摄像头可用（测试后已立即释放）。' };
	} catch (err) {
		const name = err instanceof DOMException ? err.name : '';
		if (name === 'NotAllowedError' || name === 'SecurityError') {
			return {
				id: 'camera',
				label: '摄像头权限',
				status: 'warn',
				detail: '权限被拒绝。请在浏览器地址栏/系统设置里允许摄像头，或改用「拍一张」的系统相机降级。'
			};
		}
		if (name === 'NotFoundError' || name === 'OverconstrainedError') {
			return { id: 'camera', label: '摄像头权限', status: 'bad', detail: '没有找到可用摄像头。' };
		}
		return {
			id: 'camera',
			label: '摄像头权限',
			status: 'bad',
			detail: `打开摄像头失败：${err instanceof Error ? err.message : String(err)}`
		};
	}
}
