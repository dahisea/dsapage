import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * 字体地址是构建期配置：把 src/lib/fonts.css 里的占位符替换成
 * PUBLIC_FONT_BASE（默认辅立靶向 App 同款 CDN）。
 *
 * 放在 Vite 插件里而不是运行时，是为了让 @font-face 在首屏 CSS 加载时
 * 就能生效，避免先用系统字体渲染再闪一下。
 */
function fontBasePlugin(fontBase: string): Plugin {
	return {
		name: 'dsapage:font-base',
		enforce: 'pre',
		transform(code, id) {
			if (!id.includes('fonts.css') || !code.includes('__PUBLIC_FONT_BASE__')) return null;
			return { code: code.replaceAll('__PUBLIC_FONT_BASE__', fontBase), map: null };
		}
	};
}

function normalizeFontBase(raw: string | undefined): string {
	const fallback = 'https://s-chengdu.100tifen.com/app/fonts/';
	// CSS url() 里的值只允许安全的 URL / 路径字符，避免环境变量注入样式。
	const clean = String(raw || '')
		.trim()
		.replace(/[\s"'()\\]/g, '');
	if (!clean) return fallback;
	const withScheme = /^(https?:)?\/\//i.test(clean) || clean.startsWith('/') ? clean : `https://${clean}`;
	return withScheme.endsWith('/') ? withScheme : `${withScheme}/`;
}

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), '');
	const fontBase = normalizeFontBase(env.PUBLIC_FONT_BASE);

	return {
		// 让浏览器端可以通过 import.meta.env.PUBLIC_* 读取构建期配置。
		// PUBLIC_ 是 SvelteKit 的公开变量前缀，这里显式列出来，缺省值为 undefined。
		envPrefix: ['VITE_', 'PUBLIC_'],
		plugins: [fontBasePlugin(fontBase), sveltekit()],
		server: {
			host: true,
			port: 5173
		},
		preview: {
			host: true,
			port: 4173
		}
	};
});
