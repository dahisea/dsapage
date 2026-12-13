import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/**
 * GitHub Pages 的“项目页”（https://user.github.io/<repo>/）必须把站点挂到子路径下，
 * 否则 /_app/... 会 404。用 PUBLIC_BASE_PATH 注入，例如 /dsapage。
 * 用户页（https://user.github.io/）和自建同源部署都留空。
 */
function normalizeBasePath(raw) {
	const value = String(raw ?? '').trim();
	if (!value || value === '/') return '';
	const withSlash = value.startsWith('/') ? value : `/${value}`;
	return withSlash.replace(/\/+$/, '');
}

const basePath = normalizeBasePath(process.env.PUBLIC_BASE_PATH);

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// script: true 让 esbuild 真正剥离 <script lang="ts"> 的类型标注。
	// 只靠 Svelte 编译器时，可选参数（x?: string）会残留到输出里导致 Rollup 解析失败。
	preprocess: vitePreprocess({ script: true }),
	kit: {
		// 纯静态输出：build/index.html + build/_app/*，可直接放到 EdgeOne Pages。
		adapter: adapter({
			pages: 'build',
			assets: 'build',
			fallback: 'index.html',
			precompress: false,
			strict: true
		}),
		paths: {
			// 子路径部署（GitHub Pages 项目页）用 /<repo>；其余部署为空。
			base: basePath,
			relative: false
		}
	}
};

export default config;
