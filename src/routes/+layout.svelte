<script lang="ts">
	import '@fontsource-variable/inter';
	import './layout.css';
	import { THEME_BACKGROUNDS } from '#lib/theme';
	import { theme } from '#lib/theme.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	$effect(() => {
		const resolved = theme.resolved;
		const root = document.documentElement;
		root.dataset.theme = resolved;
		root.style.colorScheme = resolved;
		document
			.querySelector('meta[name="theme-color"]')
			?.setAttribute('content', THEME_BACKGROUNDS[resolved]);
	});
</script>

{@render children()}
