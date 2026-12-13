<script lang="ts">
	import { renderMarkdown } from '$lib/markdown';

	let { text }: { text: string } = $props();

	// 安全说明：renderMarkdown() 内部先用 marked 解析，再用 DOMPurify 清洗整个
	// HTML 字符串；这里注入的永远是清洗后的结果，不会把用户/AI 文本当 HTML 拼接。
	let html = $derived(renderMarkdown(text));
</script>

<div class="md">{@html html}</div>
