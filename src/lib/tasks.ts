/**
 * 一次「查题」的提交记录（任务）。
 *
 * 一个任务 = 一次 `/api/ask` 请求。它和云端「对话」不是同一个概念：
 * 一个对话里可以有多条任务（继续追问），所以任务只记录 conversationId + 消息 id 做索引。
 *
 * 状态只由 SSE 事件推进，页面不自己发明时间轴：
 *   queued   已提交，还没收到第一段增量（云端落库也在这段时间里并行进行）
 *   streaming 收到第一段 delta / thinking / replace
 *   done     收到 done 且没有 error
 *   failed   收到 error，或 HTTP / 网络错误
 *   stopped  用户主动停止
 *
 * 任务列表只在内存里：刷新页面后流已经断了，把“生成中”持久化下来只会得到假状态，
 * 真正的历史由云端对话负责（「历史」面板）。
 */
export type TaskStatus = 'queued' | 'streaming' | 'done' | 'failed' | 'stopped';

export type AskTask = {
	id: string;
	/** 用户原文（不含预置的学习提示词）。 */
	prompt: string;
	/** 这次请求用的后端 id；空串表示没传，由后端 DEFAULT_MODEL 决定。 */
	model: string;
	status: TaskStatus;
	/** Date.now() */
	startedAt: number;
	/** 第一段增量到达的时间，用于算首字延迟。 */
	firstTokenAt?: number;
	finishedAt?: number;
	elapsedMs?: number;
	error?: string;
	/** 回答字符数（收尾时记录）。 */
	textLength?: number;
	conversationId?: string;
	userMessageId: string;
	assistantMessageId: string;
	hasImages: boolean;
};

export type NewTaskInput = {
	id: string;
	prompt: string;
	model?: string;
	hasImages?: boolean;
	now?: number;
};

export const MAX_TASKS = 50;

export const STATUS_LABEL: Record<TaskStatus, string> = {
	queued: '排队中',
	streaming: '生成中',
	done: '完成',
	failed: '失败',
	stopped: '已停止'
};

/** 还没跑完、界面需要显示“进行中”的状态。 */
export function isRunning(task: Pick<AskTask, 'status'>): boolean {
	return task.status === 'queued' || task.status === 'streaming';
}

export function createTask(input: NewTaskInput): AskTask {
	const now = input.now ?? Date.now();
	return {
		id: input.id,
		prompt: input.prompt,
		model: (input.model ?? '').trim(),
		status: 'queued',
		startedAt: now,
		userMessageId: `${input.id}-u`,
		assistantMessageId: `${input.id}-a`,
		hasImages: Boolean(input.hasImages)
	};
}

/** 第一段内容到了：从 queued 进入 streaming，并记录首字时间。 */
export function markStreaming(task: AskTask, now = Date.now()): AskTask {
	if (task.status !== 'queued') return task;
	return { ...task, status: 'streaming', firstTokenAt: now };
}

export type TaskSettlement = {
	status: Extract<TaskStatus, 'done' | 'failed' | 'stopped'>;
	error?: string;
	textLength?: number;
	model?: string;
	conversationId?: string;
	now?: number;
};

/** 收尾：状态、耗时、错误、最终模型一次写定。 */
export function settleTask(task: AskTask, settlement: TaskSettlement): AskTask {
	const now = settlement.now ?? Date.now();
	const next: AskTask = {
		...task,
		status: settlement.status,
		finishedAt: now,
		elapsedMs: Math.max(0, now - task.startedAt)
	};
	if (settlement.error?.trim()) next.error = settlement.error.trim();
	if (typeof settlement.textLength === 'number') next.textLength = settlement.textLength;
	if (settlement.model?.trim()) next.model = settlement.model.trim();
	if (settlement.conversationId?.trim()) next.conversationId = settlement.conversationId.trim();
	return next;
}

/** 首字延迟（毫秒）：用户在意的“多久开始出字”。 */
export function firstTokenMs(task: Pick<AskTask, 'startedAt' | 'firstTokenAt'>): number | undefined {
	if (!task.firstTokenAt) return undefined;
	return Math.max(0, task.firstTokenAt - task.startedAt);
}

/** 用时展示：进行中显示已跑多久，结束后显示总耗时。 */
export function taskDurationText(task: AskTask, now = Date.now()): string {
	const ms = task.elapsedMs ?? Math.max(0, now - task.startedAt);
	return formatDuration(ms);
}

export function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return '0s';
	const seconds = ms / 1000;
	if (seconds < 1) return `${Math.round(ms)}ms`;
	if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
	const minutes = Math.floor(seconds / 60);
	const rest = Math.round(seconds % 60);
	return `${minutes}m${rest.toString().padStart(2, '0')}s`;
}

/** 题目摘要：压掉换行和多余空白，按字符数截断（按字符而不是字节，中文安全）。 */
export function taskPreview(prompt: string, limit = 48): string {
	const flat = (prompt || '').replace(/\s+/g, ' ').trim();
	if (!flat) return '（仅图片）';
	if (flat.length <= limit) return flat;
	return `${flat.slice(0, limit)}…`;
}

/** 新任务插到最前面；超过上限时丢最旧的（失败/停止的优先丢）。 */
export function pushTask(tasks: AskTask[], task: AskTask, limit = MAX_TASKS): AskTask[] {
	const next = [task, ...tasks.filter((item) => item.id !== task.id)];
	if (next.length <= limit) return next;
	const trimmed = next.slice(0, limit);
	return trimmed;
}

export function updateTask(tasks: AskTask[], id: string, patch: (task: AskTask) => AskTask): AskTask[] {
	let changed = false;
	const next = tasks.map((task) => {
		if (task.id !== id) return task;
		const updated = patch(task);
		if (updated !== task) changed = true;
		return updated;
	});
	return changed ? next : tasks;
}

export type TaskCounts = {
	total: number;
	running: number;
	done: number;
	failed: number;
	stopped: number;
};

export function countTasks(tasks: AskTask[]): TaskCounts {
	const counts: TaskCounts = { total: tasks.length, running: 0, done: 0, failed: 0, stopped: 0 };
	for (const task of tasks) {
		if (isRunning(task)) counts.running += 1;
		else if (task.status === 'done') counts.done += 1;
		else if (task.status === 'failed') counts.failed += 1;
		else if (task.status === 'stopped') counts.stopped += 1;
	}
	return counts;
}

/** 只有失败/停止的任务值得“重试”；完成的不重复消耗额度。 */
export function canRetry(task: Pick<AskTask, 'status'>): boolean {
	return task.status === 'failed' || task.status === 'stopped';
}
