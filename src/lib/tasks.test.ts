import { describe, expect, it } from 'vitest';
import {
	canRetry,
	countTasks,
	createTask,
	firstTokenMs,
	formatDuration,
	isRunning,
	markStreaming,
	pushTask,
	settleTask,
	taskDurationText,
	taskPreview,
	updateTask,
	type AskTask
} from './tasks';

function task(overrides: Partial<AskTask> = {}): AskTask {
	return {
		...createTask({ id: 'task-1', prompt: '解方程', model: 'harness', now: 1_000 }),
		...overrides
	};
}

describe('createTask', () => {
	it('初始状态是排队中，并预先算好消息 id', () => {
		const created = createTask({ id: 'abc', prompt: '题目', now: 42 });
		expect(created.status).toBe('queued');
		expect(created.userMessageId).toBe('abc-u');
		expect(created.assistantMessageId).toBe('abc-a');
		expect(created.startedAt).toBe(42);
		expect(created.hasImages).toBe(false);
	});

	it('model 会被 trim，缺省为空串（表示走后端默认）', () => {
		expect(createTask({ id: 'a', prompt: '', model: '  claude-http ' }).model).toBe('claude-http');
		expect(createTask({ id: 'a', prompt: '' }).model).toBe('');
	});
});

describe('状态推进', () => {
	it('第一段增量把 queued 推进到 streaming 并记录首字时间', () => {
		const running = markStreaming(task(), 1_500);
		expect(running.status).toBe('streaming');
		expect(firstTokenMs(running)).toBe(500);
	});

	it('已经 streaming 后重复 markStreaming 不覆盖首字时间', () => {
		const once = markStreaming(task(), 1_500);
		expect(markStreaming(once, 9_000)).toBe(once);
	});

	it('收尾写入状态、耗时、模型与对话 id', () => {
		const settled = settleTask(markStreaming(task(), 1_500), {
			status: 'done',
			model: 'harness',
			textLength: 120,
			conversationId: 'c-1',
			now: 4_000
		});
		expect(settled.status).toBe('done');
		expect(settled.elapsedMs).toBe(3_000);
		expect(settled.model).toBe('harness');
		expect(settled.textLength).toBe(120);
		expect(settled.conversationId).toBe('c-1');
		expect(settled.error).toBeUndefined();
	});

	it('失败时记录原因；空白错误被忽略', () => {
		expect(settleTask(task(), { status: 'failed', error: '上游 502', now: 2_000 }).error).toBe('上游 502');
		expect(settleTask(task(), { status: 'failed', error: '   ', now: 2_000 }).error).toBeUndefined();
	});

	it('stopped 与 failed 都可以重试，done 不行', () => {
		expect(canRetry({ status: 'failed' })).toBe(true);
		expect(canRetry({ status: 'stopped' })).toBe(true);
		expect(canRetry({ status: 'done' })).toBe(false);
		expect(canRetry({ status: 'streaming' })).toBe(false);
	});

	it('isRunning 只认 queued / streaming', () => {
		expect(isRunning({ status: 'queued' })).toBe(true);
		expect(isRunning({ status: 'streaming' })).toBe(true);
		expect(isRunning({ status: 'done' })).toBe(false);
		expect(isRunning({ status: 'failed' })).toBe(false);
	});
});

describe('展示辅助', () => {
	it('题目摘要压平空白并按字符截断', () => {
		expect(taskPreview('  第一行\n\n第二行  ')).toBe('第一行 第二行');
		expect(taskPreview('')).toBe('（仅图片）');
		const long = '题'.repeat(60);
		expect(taskPreview(long, 10)).toBe(`${'题'.repeat(10)}…`);
	});

	it('耗时格式化区分毫秒/秒/分钟', () => {
		expect(formatDuration(320)).toBe('320ms');
		expect(formatDuration(2_450)).toBe('2.5s');
		expect(formatDuration(42_000)).toBe('42s');
		expect(formatDuration(125_000)).toBe('2m05s');
		expect(formatDuration(Number.NaN)).toBe('0s');
	});

	it('进行中显示已跑时间，结束后显示总耗时', () => {
		const running = markStreaming(task(), 1_500);
		expect(taskDurationText(running, 4_100)).toBe('3.1s');
		const done = settleTask(running, { status: 'done', now: 5_000 });
		expect(taskDurationText(done, 99_999)).toBe('4.0s');
	});
});

describe('列表操作', () => {
	it('新任务插到最前面，去重同 id', () => {
		const first = task({ id: 'a' });
		const second = task({ id: 'b' });
		const list = pushTask(pushTask([], first), second);
		expect(list.map((item) => item.id)).toEqual(['b', 'a']);
		// 同 id 再推一次：挪到最前面并替换成新对象
		const replaced = pushTask(list, { ...first, prompt: '更新' });
		expect(replaced.map((item) => item.id)).toEqual(['a', 'b']);
		expect(replaced[0].prompt).toBe('更新');
	});

	it('超过上限时截断（保留最新的）', () => {
		let list: AskTask[] = [];
		for (let i = 0; i < 5; i += 1) list = pushTask(list, task({ id: `t${i}` }), 3);
		expect(list.map((item) => item.id)).toEqual(['t4', 't3', 't2']);
	});

	it('updateTask 只改目标一项，找不到时原样返回', () => {
		const list = [task({ id: 'a' }), task({ id: 'b' })];
		const next = updateTask(list, 'b', (item) => ({ ...item, status: 'done' }));
		expect(next[1].status).toBe('done');
		expect(next[0]).toBe(list[0]);
		expect(updateTask(list, 'zzz', (item) => item)).toBe(list);
	});

	it('统计各状态数量', () => {
		const counts = countTasks([
			task({ id: 'a', status: 'queued' }),
			task({ id: 'b', status: 'streaming' }),
			task({ id: 'c', status: 'done' }),
			task({ id: 'd', status: 'failed' }),
			task({ id: 'e', status: 'stopped' })
		]);
		expect(counts).toEqual({ total: 5, running: 2, done: 1, failed: 1, stopped: 1 });
	});
});
