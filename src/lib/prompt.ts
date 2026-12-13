/**
 * 学习提示词的组合与设置读写。
 *
 * 这里只处理「真正发给 DSAPI 的 prompt」；聊天气泡和历史记录使用
 * 用户草稿原文，不把发送时注入的前缀写回界面。
 */
import { STUDY_PROMPT, STUDY_PROMPT_STORAGE_KEY } from './constants';

export type ComposePromptOptions = {
	/** 设置里的「每题预置学习提示词」是否开启。 */
	studyPrompt: boolean;
};

/** 草稿是否已经以学习提示词开头（用于避免用户自己粘贴后重复加前缀）。 */
export function hasStudyPrompt(draft: string): boolean {
	return draft.trim().startsWith(STUDY_PROMPT);
}

/** 去掉开头的学习提示词，用于聊天气泡/历史标题等“用户原文”展示。 */
export function stripStudyPrompt(draft: string): string {
	const text = draft.trim();
	if (!text.startsWith(STUDY_PROMPT)) return text;
	return text.slice(STUDY_PROMPT.length).trim();
}

/**
 * 组合最终发给后端的 prompt（纯函数）。
 *
 * - 开关关闭：原样返回（只去掉首尾空白，和旧的发送逻辑一致）。
 * - 开关开启且草稿为空：只发学习提示词（只有图片时也适用）。
 * - 开关开启且草稿已自带提示词：不重复。
 * - 开关开启且草稿没有提示词：`STUDY_PROMPT + "\n\n" + 草稿`。
 */
export function composePrompt(draft: string, options: ComposePromptOptions): string {
	const text = draft.trim();
	if (!options.studyPrompt) return text;
	if (hasStudyPrompt(text)) return text;
	return text ? `${STUDY_PROMPT}\n\n${text}` : STUDY_PROMPT;
}

/** 预填草稿：开启时返回学习提示词，关闭时返回空字符串。 */
export function prefillPrompt(enabled: boolean): string {
	return enabled ? STUDY_PROMPT : '';
}

/** 新问题 / 历史 / 建议词回填时，按开关决定是否在开头带上学习提示词。 */
export function withStudyPrompt(text: string, enabled: boolean): string {
	return composePrompt(text, { studyPrompt: enabled });
}

/** 读取设置：默认开启；localStorage 被禁用或值损坏时也按默认处理。 */
export function loadStudyPromptEnabled(): boolean {
	if (typeof localStorage === 'undefined') return true;
	try {
		const raw = localStorage.getItem(STUDY_PROMPT_STORAGE_KEY);
		if (raw === null) return true;
		return raw !== '0' && raw !== 'false';
	} catch {
		return true;
	}
}

/** 写入设置；隐私模式 / 配额失败时静默忽略，页面内状态仍然生效。 */
export function saveStudyPromptEnabled(enabled: boolean): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(STUDY_PROMPT_STORAGE_KEY, enabled ? '1' : '0');
	} catch {
		/* ignore */
	}
}
