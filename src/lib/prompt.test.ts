// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { STUDY_PROMPT, STUDY_PROMPT_STORAGE_KEY } from './constants';
import {
	composePrompt,
	hasStudyPrompt,
	loadStudyPromptEnabled,
	prefillPrompt,
	saveStudyPromptEnabled,
	stripStudyPrompt,
	withStudyPrompt
} from './prompt';

beforeEach(() => {
	localStorage.clear();
});

describe('STUDY_PROMPT', () => {
	it('使用约定的完整文案', () => {
		expect(STUDY_PROMPT).toBe(
			'学习解题及知识梳理：请先梳理相关知识点与解题思路，再给出完整解答；如果题目有多问，请逐问回答。'
		);
	});
});

describe('composePrompt', () => {
	it('开关关闭时原样发送草稿，不补提示词', () => {
		expect(composePrompt('  求 x 的值  ', { studyPrompt: false })).toBe('求 x 的值');
	});

	it('开关关闭且草稿为空时不发送任何 prompt', () => {
		expect(composePrompt('', { studyPrompt: false })).toBe('');
	});

	it('开关开启且草稿为空时只发送学习提示词', () => {
		expect(composePrompt('', { studyPrompt: true })).toBe(STUDY_PROMPT);
		expect(composePrompt('   \n\t ', { studyPrompt: true })).toBe(STUDY_PROMPT);
	});

	it('开关开启时把学习提示词补在草稿前，并空一行分隔', () => {
		expect(composePrompt('求 x 的值', { studyPrompt: true })).toBe(
			`${STUDY_PROMPT}\n\n求 x 的值`
		);
	});

	it('用户自己已经写了提示词时不重复前缀', () => {
		const typed = `${STUDY_PROMPT}\n\n求 x 的值`;
		expect(composePrompt(typed, { studyPrompt: true })).toBe(typed);
		expect(composePrompt(STUDY_PROMPT, { studyPrompt: true })).toBe(STUDY_PROMPT);
	});

	it('草稿首尾空白不会产生多余空行', () => {
		expect(composePrompt('\n\n求 x 的值\n', { studyPrompt: true })).toBe(
			`${STUDY_PROMPT}\n\n求 x 的值`
		);
	});

	it('图片问答（草稿为空）仍只发送学习提示词', () => {
		expect(composePrompt('', { studyPrompt: true })).toBe(STUDY_PROMPT);
	});
});

describe('stripStudyPrompt', () => {
	it('去掉开头的学习提示词，只保留用户问题', () => {
		expect(stripStudyPrompt(`${STUDY_PROMPT}\n\n求 x 的值`)).toBe('求 x 的值');
	});

	it('没有提示词时原样返回', () => {
		expect(stripStudyPrompt('求 x 的值')).toBe('求 x 的值');
	});
});

describe('hasStudyPrompt', () => {
	it('按前缀识别，忽略首尾空白', () => {
		expect(hasStudyPrompt(`  ${STUDY_PROMPT}\n`)).toBe(true);
		expect(hasStudyPrompt(`${STUDY_PROMPT}补充`)).toBe(true);
		expect(hasStudyPrompt('直接提问')).toBe(false);
	});
});

describe('预填辅助函数', () => {
	it('prefillPrompt 按开关返回提示词或空串', () => {
		expect(prefillPrompt(true)).toBe(STUDY_PROMPT);
		expect(prefillPrompt(false)).toBe('');
	});

	it('withStudyPrompt 给建议词 / 历史回填加上提示词，且不重复', () => {
		expect(withStudyPrompt('解释这段代码', true)).toBe(`${STUDY_PROMPT}\n\n解释这段代码`);
		expect(withStudyPrompt(`${STUDY_PROMPT}\n\n解释这段代码`, true)).toBe(
			`${STUDY_PROMPT}\n\n解释这段代码`
		);
		expect(withStudyPrompt('解释这段代码', false)).toBe('解释这段代码');
	});
});

describe('学习提示词设置', () => {
	it('默认开启', () => {
		expect(loadStudyPromptEnabled()).toBe(true);
	});

	it('保存关闭后读取为关闭，键名固定', () => {
		saveStudyPromptEnabled(false);
		expect(localStorage.getItem(STUDY_PROMPT_STORAGE_KEY)).toBe('0');
		expect(loadStudyPromptEnabled()).toBe(false);
	});

	it('保存开启后读取为开启', () => {
		saveStudyPromptEnabled(true);
		expect(localStorage.getItem(STUDY_PROMPT_STORAGE_KEY)).toBe('1');
		expect(loadStudyPromptEnabled()).toBe(true);
	});

	it('无法识别的旧值按默认开启处理', () => {
		localStorage.setItem(STUDY_PROMPT_STORAGE_KEY, 'yes');
		expect(loadStudyPromptEnabled()).toBe(true);
	});
});
