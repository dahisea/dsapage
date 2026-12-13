<script lang="ts">
	let {
		name,
		size = 20,
		stroke = 1.8
	}: {
		name:
			| 'send'
			| 'stop'
			| 'image'
			| 'camera'
			| 'history'
			| 'settings'
			| 'close'
			| 'trash'
			| 'copy'
			| 'check'
			| 'alert'
			| 'refresh'
			| 'flip'
			| 'think'
			| 'search'
			| 'key'
			| 'chip'
			| 'chevron-down'
			| 'plus'
			| 'user'
			| 'file';
		size?: number;
		stroke?: number;
	} = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width={stroke}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if name === 'send'}
		<path d="M4.5 12 20 4l-4.2 16-4.1-6.2L4.5 12Z" />
		<path d="M11.7 13.8 20 4" />
	{:else if name === 'stop'}
		<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />
	{:else if name === 'image'}
		<rect x="3.5" y="4.5" width="17" height="15" rx="3" />
		<circle cx="9" cy="10" r="1.6" />
		<path d="m4.5 17 4.2-4.1a2 2 0 0 1 2.7 0l2.2 2.1 1.6-1.5a2 2 0 0 1 2.7 0l2.1 2" />
	{:else if name === 'camera'}
		<path d="M4 8.5h2.2l1.2-1.8h9.2l1.2 1.8H20a1 1 0 0 1 1 1V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9.5a1 1 0 0 1 1-1Z" />
		<circle cx="12" cy="13.5" r="3.6" />
	{:else if name === 'history'}
		<path d="M3.2 12a8.8 8.8 0 1 0 2.7-6.4L3.2 8.3" />
		<path d="M3.2 3.5v4.8h4.8" />
		<path d="M12 7.2v5.1l3.1 1.9" />
	{:else if name === 'settings'}
		<path d="M4 6h6M14.5 6H20M4 12h3.5M12 12h8M4 18h8.5M17 18h3" />
		<circle cx="12" cy="6" r="2.1" />
		<circle cx="9.4" cy="12" r="2.1" />
		<circle cx="14.4" cy="18" r="2.1" />
	{:else if name === 'close'}
		<path d="m6 6 12 12M18 6 6 18" />
	{:else if name === 'trash'}
		<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7" />
		<path d="M10 10.5v5.2M14 10.5v5.2" />
	{:else if name === 'copy'}
		<rect x="8.5" y="8.5" width="11" height="11" rx="2.4" />
		<path d="M15.5 8.5V6.4A2 2 0 0 0 13.5 4.5h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
	{:else if name === 'check'}
		<path d="m5 12.5 4.5 4.5L19 7.5" />
	{:else if name === 'alert'}
		<path d="M12 3.8 21 20H3L12 3.8Z" />
		<path d="M12 9.5v4.6" />
		<circle cx="12" cy="17.1" r=".9" fill="currentColor" stroke="none" />
	{:else if name === 'refresh'}
		<path d="M20.3 12a8.3 8.3 0 1 1-2.5-5.9" />
		<path d="M20.5 4.2v5h-5" />
	{:else if name === 'flip'}
		<path d="M4 9a2 2 0 0 1 2-2h3l1.2-1.6h3.6L15 7h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9Z" />
		<path d="M9.2 12.4a2.9 2.9 0 0 1 5-.9M14.8 11.5v-1.7M14.8 13.6a2.9 2.9 0 0 1-5 .9M9.2 14.5v1.7" />
	{:else if name === 'think'}
		<path d="m12 3.5 1.7 5 5 1.7-5 1.7-1.7 5-1.7-5-5-1.7 5-1.7 1.7-5Z" />
		<path d="M18.6 16.4 19.3 18l1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7.7-1.6Z" />
	{:else if name === 'search'}
		<circle cx="12" cy="12" r="8.4" />
		<path d="M3.8 12h16.4" />
		<path d="M12 3.6c2.4 2.3 3.6 5.2 3.6 8.4s-1.2 6.1-3.6 8.4c-2.4-2.3-3.6-5.2-3.6-8.4S9.6 5.9 12 3.6Z" />
	{:else if name === 'key'}
		<circle cx="8" cy="12" r="3.4" />
		<path d="M11.4 12h8.4M17 12v3M19.8 12v2" />
	{:else if name === 'chip'}
		<rect x="7" y="7" width="10" height="10" rx="2.4" />
		<path d="M10.5 3.6v3.4M13.5 3.6v3.4M10.5 17v3.4M13.5 17v3.4" />
		<path d="M3.6 10.5H7M3.6 13.5H7M17 10.5h3.4M17 13.5h3.4" />
	{:else if name === 'chevron-down'}
		<path d="m6 9.5 6 6 6-6" />
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'user'}
		<circle cx="12" cy="8" r="3.6" />
		<path d="M4.5 20c.6-3.6 3.6-5.6 7.5-5.6s6.9 2 7.5 5.6" />
	{:else if name === 'file'}
		<path d="M6 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1-1.5Z" />
		<path d="M13 3.5V9h5" />
	{/if}
</svg>
