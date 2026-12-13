// 让 TypeScript 认识通过 import.meta.env 读取的公开构建期变量。
// 这些变量没有默认值时会得到 undefined，api.ts 会回退到同源。
declare global {
	interface ImportMetaEnv {
		readonly PUBLIC_DSAPI_BASE?: string;
		readonly PUBLIC_FONT_BASE?: string;
	}

	interface ImportMeta {
		readonly env: ImportMetaEnv;
	}

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
