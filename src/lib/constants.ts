/** 单次提问最多附带的图片数量，与 DSAPI 的 IMAGES_MAX 默认值一致。 */
export const MAX_ATTACHMENTS = 5;

/** localStorage 里最多保留 20 条历史。 */
export const MAX_HISTORY = 20;

/** 单条历史最多存这么多字符，避免把 5MB 的 localStorage 撑爆。 */
export const MAX_HISTORY_ANSWER = 6000;

/** 图片重新编码的默认参数：长边不超过 1920，JPEG 质量 0.92。 */
export const JPEG_MAX_EDGE = 1920;
export const JPEG_QUALITY = 0.92;

/**
 * 每题预置的「学习解题及知识梳理」提示词。
 *
 * DSAPI 不再给空 prompt 补任何默认提示词，所以由前端负责：
 * 输入框预填这段文字，发送时只在用户自己删掉的情况下补到草稿前面。
 */
export const STUDY_PROMPT =
	'学习解题及知识梳理：请先梳理相关知识点与解题思路，再给出完整解答；如果题目有多问，请逐问回答。';

/** 「每题预置学习提示词」开关在 localStorage 里的键，默认开启。 */
export const STUDY_PROMPT_STORAGE_KEY = 'dsapage.studyprompt.v1';
