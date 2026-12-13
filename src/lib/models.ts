/**
 * DSAPI 模型目录（GET /api/models）。
 *
 * 现在的 DSAPI 有 8 个后端（deepseek-web / claude-web / claude-http / deepseek-http /
 * claude-expert / glm-guest / deepseek-api / harness），每个后端都可能因为
 * 没登录、没配密钥、BROWSER_MODE=off 等原因暂时不可用，`/api/models` 会把
 * `available` 与 `hint` 一起返回。前端必须按这份目录选模型，而不是写死。
 *
 * 目录拿不到（旧版 DSAPI、未配对、跨域被拦）时全部退化：
 * 不传 model 字段，让后端用自己的 DEFAULT_MODEL。
 */
import { requestJson } from './api';

export type ModelInfo = {
	id: string;
	label: string;
	/** browser / openai / anthropic / deepseek / harness / claude-web …，仅用于展示。 */
	kind?: string;
	/** 后端真实模型名（如 glm-4-flash），仅用于展示。 */
	model?: string;
	supports_images: boolean;
	available: boolean;
	/** 不可用原因，直接给用户看。 */
	hint?: string;
};

export type ModelCatalog = {
	default_model: string;
	models: ModelInfo[];
};

const MODEL_KEY = 'dsapage.model.v1';
const THINKING_KEY = 'dsapage.thinking.v1';

/** 用户上次选择的模型 id；没有则返回空串（表示跟随后端默认）。 */
export function loadSelectedModel(): string {
	if (typeof localStorage === 'undefined') return '';
	try {
		return (localStorage.getItem(MODEL_KEY) ?? '').trim();
	} catch {
		return '';
	}
}

export function saveSelectedModel(id: string): void {
	if (typeof localStorage === 'undefined') return;
	try {
		const trimmed = id.trim();
		if (trimmed) localStorage.setItem(MODEL_KEY, trimmed);
		else localStorage.removeItem(MODEL_KEY);
	} catch {
		/* 隐私模式：静默失败 */
	}
}

/**
 * 是否让后端单独返回思考过程（/api/ask 的 include_thinking）。
 * 默认开启：DSAPI 只在后端真能提供时才返回，页面把内容折叠起来，不占正文空间。
 */
export function loadIncludeThinking(): boolean {
	if (typeof localStorage === 'undefined') return true;
	try {
		const raw = localStorage.getItem(THINKING_KEY);
		if (raw === 'off') return false;
		if (raw === 'on') return true;
	} catch {
		/* 隐私模式：用默认值 */
	}
	return true;
}

export function saveIncludeThinking(enabled: boolean): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(THINKING_KEY, enabled ? 'on' : 'off');
	} catch {
		/* 隐私模式：静默失败 */
	}
}

export function normalizeModel(value: unknown): ModelInfo | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const id = typeof record.id === 'string' ? record.id.trim() : '';
	if (!id) return null;
	const model: ModelInfo = {
		id,
		label: typeof record.label === 'string' && record.label.trim() ? record.label.trim() : id,
		// 后端只保证 supports_images 的语义；缺字段时按“可以试”处理，
		// 真不支持时 /api/ask 会返回明确错误。
		supports_images: record.supports_images !== false,
		available: record.available === true
	};
	if (typeof record.kind === 'string' && record.kind.trim()) model.kind = record.kind.trim();
	if (typeof record.model === 'string' && record.model.trim()) model.model = record.model.trim();
	if (typeof record.hint === 'string' && record.hint.trim()) model.hint = record.hint.trim();
	return model;
}

export function normalizeCatalog(value: unknown): ModelCatalog {
	const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
	const models = Array.isArray(record.models)
		? record.models.map(normalizeModel).filter((item): item is ModelInfo => item !== null)
		: [];
	const defaultModel = typeof record.default_model === 'string' ? record.default_model.trim() : '';
	return { default_model: defaultModel, models };
}

export async function fetchModels(signal?: AbortSignal): Promise<ModelCatalog> {
	const body = await requestJson<unknown>('/api/models', {
		signal,
		describeStatus: (status, message) =>
			status === 401
				? `读取模型列表需要先通过后端鉴权（${message || 'unauthorized'}）。`
				: message || `读取模型列表失败（HTTP ${status}）`
	});
	return normalizeCatalog(body);
}

export function modelById(catalog: ModelCatalog | null, id: string): ModelInfo | undefined {
	if (!catalog || !id) return undefined;
	return catalog.models.find((item) => item.id === id);
}

/**
 * 选一个实际要用的模型 id：
 * 记住的选择 → 后端默认（可用时）→ 第一个可用 → 后端默认 → 第一个。
 *
 * 记住的模型即使当前不可用也保留：那是用户明确选的，页面用 hint 提示即可。
 * 但用户没选过时不要盲从后端默认——例如后端默认 deepseek-web 而它因为
 * BROWSER_MODE=off 不可用，就应该先落到真正能用的后端上。
 */
export function pickModel(catalog: ModelCatalog | null, preferred = ''): string {
	if (!catalog || catalog.models.length === 0) return preferred.trim();
	const chosen = preferred.trim();
	if (chosen && catalog.models.some((item) => item.id === chosen)) return chosen;
	const fallback = catalog.models.find((item) => item.id === catalog.default_model);
	if (fallback?.available) return fallback.id;
	const firstAvailable = catalog.models.find((item) => item.available);
	if (firstAvailable) return firstAvailable.id;
	return fallback?.id ?? catalog.models[0].id;
}

/** 目录未知时返回 true：宁可让后端拒绝，也不要在前端无端禁用附件。 */
export function modelSupportsImages(catalog: ModelCatalog | null, id: string): boolean {
	const model = modelById(catalog, id);
	if (!model) return true;
	return model.supports_images;
}

export function modelLabel(catalog: ModelCatalog | null, id: string): string {
	const model = modelById(catalog, id);
	if (model) return model.label;
	return id || '后端默认模型';
}

/**
 * 选中模型当前不可用时给用户看的一句话（可用时返回空串）。
 */
export function unavailableHint(catalog: ModelCatalog | null, id: string): string {
	const model = modelById(catalog, id);
	if (!model || model.available) return '';
	return model.hint || `${model.label} 当前不可用，可在 DSAPI 控制台检查配置。`;
}

/**
 * 把后端的英文/技术性错误翻译成「用户知道下一步做什么」的说法。
 *
 * 只在能确定原因时改写，其余原样返回，避免把真实报错吞掉。
 */
export function describeAskError(message: string, catalog: ModelCatalog | null, id = ''): string {
	const raw = (message || '').trim();
	if (!raw) return '后端没有给出错误原因';
	const model = modelById(catalog, id);
	const hint = model?.available === false ? model.hint : '';
	const withHint = (text: string): string => (hint ? `${text}（${hint}）` : text);

	if (/BROWSER_MODE=off/i.test(raw)) {
		return withHint('这个模型要驱动浏览器，但后端设了 BROWSER_MODE=off：请改用 claude-http / deepseek-http / claude-expert / glm-guest 这类纯 HTTP 后端');
	}
	if (/has no usable account|没有可用账号|account pool is empty|account pool not initialized/i.test(raw)) {
		return withHint('该模型当前没有可用账号：在 DSAPI 控制台「Claude 网页版账号」里添加 sessionKey，或换一个模型');
	}
	if (/未配置 API key|没有可用 token|未启用|未初始化配置|没有.*登录态/i.test(raw)) {
		return withHint('该模型还没配置好：在后端补上密钥 / 登录态，或先换一个模型');
	}
	// 上游凭据过期：两种后端都会这样报，直接告诉用户去做什么，而不是抛错误码。
	if (/登录态失效|relay login|请重新登录/i.test(raw)) {
		return `上游登录态已失效：在运行 DSAPI 的机器上重新登录（DeepSeek 用 \`dsapi login\`，claude 用控制台更新 sessionKey），或先换一个模型。后端返回：${raw}`;
	}
	if (/INVALID_TOKEN|token 无效|token 失效|40003/i.test(raw)) {
		return `上游 token 失效：重新登录后更新后端凭据（\`DEEPSEEK_WEB_TOKEN\` / \`STATE_FILE\`），或先换一个模型。后端返回：${raw}`;
	}
	if (/不支持图片输入/.test(raw)) {
		return '这个模型不支持图片：去掉附件再发，或换成支持图片的模型（claude-web / claude-http / deepseek-http / deepseek-web）';
	}
	if (/额度|quota/i.test(raw)) {
		return `上游额度已用尽：稍后重试，或在后端换一个账号 / 模型。后端返回：${raw}`;
	}
	if (/人机校验|Cloudflare/i.test(raw)) {
		return `上游触发了人机校验：等一会儿再试，或换网络 / 出口节点。后端返回：${raw}`;
	}
	if (/地区|region/i.test(raw)) {
		return `当前网络出口不被上游支持：换一个节点再试。后端返回：${raw}`;
	}
	if (/未知模型/.test(raw) && catalog && catalog.models.length > 0) {
		const ids = catalog.models.map((item) => item.id).join('、');
		return `后端不认识这个模型：${raw}。当前目录里有：${ids}`;
	}
	return raw;
}
