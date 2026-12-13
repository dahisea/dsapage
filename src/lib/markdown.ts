import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown → 安全 HTML。
 *
 * 安全策略（避免“先拼 HTML 再转义”那类漏洞）：
 *   1. 原始 Markdown 交给 marked 解析成 HTML；
 *   2. 整个 HTML 字符串交给 DOMPurify 按白名单清洗（脚本、事件属性、危险协议全部去掉）；
 *   3. 只在清洗后的 DOM 上补 target/rel/loading 这类无害属性。
 *
 * 页面里用 {@html} 注入的只能是本函数的返回值。
 */
const SANITIZE_CONFIG = {
	USE_PROFILES: { html: true },
	FORBID_TAGS: [
		'style',
		'script',
		'iframe',
		'frame',
		'frameset',
		'object',
		'embed',
		'form',
		'button',
		'textarea',
		'select',
		'option',
		'link',
		'meta',
		'base'
	],
	FORBID_ATTR: ['style', 'srcset', 'ping'],
	ALLOW_DATA_ATTR: false,
	ALLOW_ARIA_ATTR: false
};

marked.setOptions({
	gfm: true,
	breaks: true
});

export function renderMarkdown(source: string): string {
	if (!source) return '';

	const raw = marked.parse(source, { async: false }) as string;
	const clean = DOMPurify.sanitize(raw, SANITIZE_CONFIG);

	// 在已经清洗过的 DOM 上补充外链行为，避免 new window 的 opener 泄漏。
	const doc = new DOMParser().parseFromString(clean, 'text/html');
	for (const anchor of Array.from(doc.body.querySelectorAll('a'))) {
		const href = anchor.getAttribute('href') ?? '';
		if (!href || href.startsWith('#')) continue;
		anchor.setAttribute('target', '_blank');
		anchor.setAttribute('rel', 'noopener noreferrer nofollow');
	}
	for (const image of Array.from(doc.body.querySelectorAll('img'))) {
		image.setAttribute('loading', 'lazy');
		image.setAttribute('decoding', 'async');
		image.setAttribute('referrerpolicy', 'no-referrer');
	}
	return doc.body.innerHTML;
}
