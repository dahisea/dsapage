import type { HistoryEntry } from './types';
import { MAX_HISTORY, MAX_HISTORY_ANSWER } from './constants';

const STORAGE_KEY = 'dsapage.history.v1';

function isEntry(value: unknown): value is HistoryEntry {
	if (!value || typeof value !== 'object') return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry.id === 'string' &&
		typeof entry.at === 'number' &&
		typeof entry.prompt === 'string' &&
		typeof entry.answer === 'string' &&
		typeof entry.deepthink === 'boolean' &&
		typeof entry.search === 'boolean'
	);
}

/** 读取最近 20 条历史；localStorage 被禁用或数据损坏时返回空数组。 */
export function loadHistory(): HistoryEntry[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		const items = Array.isArray(parsed)
			? parsed
			: parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
				? (parsed as { items: unknown[] }).items
				: [];
		return items
			.filter(isEntry)
			.slice(0, MAX_HISTORY)
			.map((entry) => ({
				...entry,
				answer: entry.answer.slice(0, MAX_HISTORY_ANSWER)
			}));
	} catch {
		return [];
	}
}

export function saveHistory(entries: HistoryEntry[]): void {
	if (typeof localStorage === 'undefined') return;
	try {
		const items = entries.slice(0, MAX_HISTORY);
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items }));
	} catch {
		// 配额满 / 隐私模式：历史记录不是核心功能，静默放弃。
	}
}

export function clearHistory(): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		/* ignore */
	}
}

/** 生成一条历史记录（纯文本，超长回答截断）。 */
export function makeHistoryEntry(input: {
	prompt: string;
	answer: string;
	deepthink: boolean;
	search: boolean;
	stopped?: boolean;
	id: string;
	at?: number;
}): HistoryEntry {
	const truncated = input.answer.length > MAX_HISTORY_ANSWER;
	return {
		id: input.id,
		at: input.at ?? Date.now(),
		prompt: input.prompt,
		answer: input.answer.slice(0, MAX_HISTORY_ANSWER),
		deepthink: input.deepthink,
		search: input.search,
		stopped: input.stopped || undefined,
		truncated: truncated || undefined
	};
}
