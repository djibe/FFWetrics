<script lang="ts">
	import '@fontsource-variable/inter';
	import './layout.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

{@render children()}
