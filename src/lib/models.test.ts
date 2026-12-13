import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	describeAskError,
	fetchModels,
	loadIncludeThinking,
	loadSelectedModel,
	modelById,
	modelLabel,
	modelSupportsImages,
	normalizeCatalog,
	normalizeModel,
	pickModel,
	saveIncludeThinking,
	saveSelectedModel,
	unavailableHint,
	type ModelCatalog
} from './models';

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

const catalog: ModelCatalog = {
	default_model: 'deepseek-web',
	models: [
		{
			id: 'deepseek-web',
			label: 'DeepSeek 网页版',
			kind: 'browser',
			supports_images: true,
			available: false,
			hint: 'BROWSER_MODE=off，已禁用网页自动化后端'
		},
		{
			id: 'claude-http',
			label: 'Claude web (pure HTTP)',
			kind: 'anthropic',
			supports_images: true,
			available: true
		},
		{
			id: 'glm-guest',
			label: 'GLM 访客版',
			kind: 'openai',
			supports_images: false,
			available: true
		}
	]
};

describe('normalizeModel / normalizeCatalog', () => {
	it('缺字段时不崩：label 回落到 id，图片默认允许', () => {
		expect(normalizeModel({ id: 'x' })).toEqual({
			id: 'x',
			label: 'x',
			supports_images: true,
			available: false
		});
	});

	it('丢弃没有 id 的模型，保留 hint / kind / model', () => {
		const parsed = normalizeCatalog({
			default_model: 'a',
			models: [
				{ id: 'a', label: 'A', available: true, hint: ' 就绪 ', model: 'gpt-x', kind: 'browser' },
				{ label: '没有 id' },
				null
			]
		});
		expect(parsed.default_model).toBe('a');
		expect(parsed.models).toHaveLength(1);
		expect(parsed.models[0]).toMatchObject({
			id: 'a',
			available: true,
			hint: '就绪',
			model: 'gpt-x',
			kind: 'browser'
		});
	});

	it('不是对象时返回空目录', () => {
		expect(normalizeCatalog(null)).toEqual({ default_model: '', models: [] });
		expect(normalizeCatalog('nope')).toEqual({ default_model: '', models: [] });
	});
});

describe('fetchModels', () => {
	it('走 /api/models 并规范化', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ default_model: 'glm-guest', models: [{ id: 'glm-guest', available: true }] }));

		const result = await fetchModels();

		expect(result.default_model).toBe('glm-guest');
		expect(result.models[0].id).toBe('glm-guest');
		const url = String(fetchMock.mock.calls.at(-1)?.[0]);
		expect(url).toContain('/api/models');
	});

	it('401 给出“需要先鉴权”的说法', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401));

		await expect(fetchModels()).rejects.toThrow(/鉴权/);
	});
});

describe('pickModel', () => {
	it('记住的模型仍在目录里就保留（即使当前不可用）', () => {
		expect(pickModel(catalog, 'deepseek-web')).toBe('deepseek-web');
	});

	it('记住的模型已消失时按“可用优先”重新挑一个', () => {
		expect(pickModel(catalog, 'gone-model')).toBe('claude-http');
	});

	it('没有选中记录时优先落到可用的后端，而不是不可用的默认模型', () => {
		expect(pickModel(catalog, '')).toBe('claude-http');
	});

	it('后端默认可用时就用默认', () => {
		const usableDefault = { default_model: 'glm-guest', models: catalog.models };
		expect(pickModel(usableDefault, '')).toBe('glm-guest');
	});

	it('全都不可用时退回后端默认', () => {
		const allDown = {
			default_model: 'deepseek-web',
			models: catalog.models.map((item) => ({ ...item, available: false }))
		};
		expect(pickModel(allDown, '')).toBe('deepseek-web');
	});

	it('目录为空时原样返回偏好', () => {
		expect(pickModel(null, 'x')).toBe('x');
		expect(pickModel({ default_model: '', models: [] }, '')).toBe('');
	});
});

describe('模型能力查询', () => {
	it('目录未知时不禁用图片', () => {
		expect(modelSupportsImages(null, 'x')).toBe(true);
		expect(modelSupportsImages(catalog, 'unknown')).toBe(true);
	});

	it('明确不支持图片时返回 false', () => {
		expect(modelSupportsImages(catalog, 'glm-guest')).toBe(false);
	});

	it('不可用时给出 hint，可用时为空', () => {
		expect(unavailableHint(catalog, 'deepseek-web')).toContain('BROWSER_MODE=off');
		expect(unavailableHint(catalog, 'claude-http')).toBe('');
	});

	it('modelById / modelLabel 兼容空参数', () => {
		expect(modelById(null, 'x')).toBeUndefined();
		expect(modelLabel(catalog, 'glm-guest')).toBe('GLM 访客版');
		expect(modelLabel(null, '')).toBe('后端默认模型');
	});
});

describe('describeAskError', () => {
	it('BROWSER_MODE=off 换成可执行的建议', () => {
		const text = describeAskError('已设置 BROWSER_MODE=off，deepseek-web 不可用；请改用 glm', catalog, 'deepseek-web');
		expect(text).toContain('BROWSER_MODE=off');
		expect(text).toContain('claude-http');
	});

	it('没有可用账号时补上 hint', () => {
		const text = describeAskError('claude-http has no usable account', catalog, 'deepseek-web');
		expect(text).toContain('没有可用账号');
		expect(text).toContain('BROWSER_MODE=off');
	});

	it('不支持图片时提示换模型', () => {
		expect(describeAskError('模型 glm-guest 不支持图片输入', catalog, 'glm-guest')).toContain(
			'去掉附件'
		);
	});

	it('上游登录态 / token 失效时给出重新登录的做法', () => {
		expect(describeAskError('DeepSeek 登录态失效，请重新运行 relay login', catalog, '')).toContain(
			'dsapi login'
		);
		const token = describeAskError('deepseek 业务错误 40003：INVALID_TOKEN', catalog, '');
		expect(token).toContain('DEEPSEEK_WEB_TOKEN');
		expect(token).toContain('40003');
	});

	it('未知模型时列出目录里的 id', () => {
		const text = describeAskError('未知模型 "nope"（可用：）', catalog, 'glm-guest');
		expect(text).toContain('deepseek-web');
		expect(text).toContain('claude-http');
	});

	it('识别不出来就原样返回', () => {
		expect(describeAskError('上游返回 502 Bad Gateway', catalog, 'glm-guest')).toBe(
			'上游返回 502 Bad Gateway'
		);
	});

	it('空消息给出兜底文案', () => {
		expect(describeAskError('', catalog)).toContain('没有给出错误原因');
	});
});

describe('本机偏好', () => {
	function stubStorage(initial: Record<string, string> = {}) {
		const store = new Map(Object.entries(initial));
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, String(value)),
			removeItem: (key: string) => void store.delete(key)
		});
		return store;
	}

	it('模型选择可以存取，空值等于清除', () => {
		const store = stubStorage();
		expect(loadSelectedModel()).toBe('');
		saveSelectedModel('claude-http');
		expect(store.get('dsapage.model.v1')).toBe('claude-http');
		expect(loadSelectedModel()).toBe('claude-http');
		saveSelectedModel('   ');
		expect(loadSelectedModel()).toBe('');
	});

	it('思考过程默认开启，可关闭后读回', () => {
		const store = stubStorage();
		expect(loadIncludeThinking()).toBe(true);
		saveIncludeThinking(false);
		expect(store.get('dsapage.thinking.v1')).toBe('off');
		expect(loadIncludeThinking()).toBe(false);
		saveIncludeThinking(true);
		expect(loadIncludeThinking()).toBe(true);
	});

	it('没有 localStorage 时用默认值', () => {
		vi.stubGlobal('localStorage', undefined);
		expect(loadSelectedModel()).toBe('');
		expect(loadIncludeThinking()).toBe(true);
		saveSelectedModel('x');
		saveIncludeThinking(false);
	});
});
