<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { THEME_BACKGROUNDS } from '#lib/theme';
	import { theme } from '#lib/theme.svelte';
	import { isSupportedBrowser } from '#lib/browser';
	import AppNav from '#lib/components/AppNav.svelte';
	import BrowserNotice from '#lib/components/BrowserNotice.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Assume support during prerender and hydration; corrected after mount so
	// server and client markup agree.
	let supportedBrowser = $state(true);

	onMount(() => {
		supportedBrowser = isSupportedBrowser();
	});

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

<div class="shell">
	{#if !supportedBrowser}
		<BrowserNotice />
	{/if}

	<div class="topbar-row">
		<AppNav />
		<ThemeToggle />
	</div>

	<main class="page">
		{@render children()}
	</main>

	<footer class="footer">
		<span>FFWetrics · runs entirely in your browser · CC BY-SA 4.0</span>
		<a
			class="footer-link"
			href="https://github.com/djibe/FFWetrics"
			target="_blank"
			rel="noopener noreferrer"
		>
			<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="currentColor">
				<path
					d="M12 .5a11.5 11.5 0 0 0-3.64 22.42c.58.1.79-.25.79-.55v-2c-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.4-5.25 5.69.41.36.78 1.07.78 2.15v3.19c0 .3.21.66.8.55A11.5 11.5 0 0 0 12 .5Z"
				/>
			</svg>
			GitHub
		</a>
	</footer>
</div>

<style>
	.shell {
		max-width: 1480px;
		margin: 0 auto;
		padding: 18px 22px 48px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.topbar-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		padding: 4px 2px;
		min-width: 0;
	}

	.topbar-row :global(.topbar) {
		flex: 1;
		min-width: 0;
	}

	.page {
		min-width: 0;
	}

	.footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 12px 4px 0;
		font-size: 0.68rem;
		color: var(--text-dim);
		border-top: 1px solid var(--border);
	}

	.footer-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-dim);
		text-decoration: none;
		transition: color 120ms ease;
	}

	.footer-link:hover {
		color: var(--text);
	}

	@media (max-width: 760px) {
		.topbar-row {
			align-items: flex-start;
		}
	}

	@media (max-width: 640px) {
		.shell {
			padding: 14px 12px 32px;
		}
	}
</style>
