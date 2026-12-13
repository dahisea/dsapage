/** 复制文本：优先 Clipboard API，HTTP / 旧 WebView 回退到 execCommand。 */
export async function copyText(text: string): Promise<boolean> {
	if (!text) return false;
	try {
		if (navigator.clipboard && window.isSecureContext) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		/* 继续走回退方案 */
	}

	try {
		const textarea = document.createElement('textarea');
		textarea.value = text;
		textarea.setAttribute('readonly', '');
		textarea.style.position = 'fixed';
		textarea.style.left = '-9999px';
		textarea.style.top = '0';
		document.body.appendChild(textarea);
		textarea.select();
		textarea.setSelectionRange(0, textarea.value.length);
		const ok = document.execCommand('copy');
		document.body.removeChild(textarea);
		return ok;
	} catch {
		return false;
	}
}

export function formatClock(at: number): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return '';
	return date.toLocaleTimeString('zh-CN', {
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	});
}

export function formatDateTime(at: number): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return '';
	return date.toLocaleString('zh-CN', {
		month: 'numeric',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	});
}

export function formatElapsed(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '';
	if (ms < 1000) return `${Math.round(ms)}ms`;
	const seconds = ms / 1000;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	const minutes = Math.floor(seconds / 60);
	const rest = Math.round(seconds % 60);
	return `${minutes}m${rest.toString().padStart(2, '0')}s`;
}
