<script lang="ts">
	import type { Component } from 'svelte';
	import { Monitor, Moon, Sun } from '@lucide/svelte';
	import { THEME_MODES, type ThemeMode } from '#lib/theme';
	import { theme } from '#lib/theme.svelte';

	const OPTIONS: Record<ThemeMode, { label: string; icon: Component }> = {
		system: { label: 'System theme', icon: Monitor },
		light: { label: 'Light theme', icon: Sun },
		dark: { label: 'Dark theme', icon: Moon }
	};
</script>

<div class="theme-toggle" role="group" aria-label="Theme">
	{#each THEME_MODES as mode (mode)}
		{const option = $derived(OPTIONS[mode])}
		{const Icon = $derived(option.icon)}
		<button
			type="button"
			class={{ active: theme.mode === mode }}
			aria-pressed={theme.mode === mode}
			aria-label={option.label}
			title={option.label}
			onclick={() => theme.setMode(mode)}
		>
			<Icon size={14} strokeWidth={2} />
		</button>
	{/each}
</div>

<style>
	.theme-toggle {
		display: inline-flex;
		flex: none;
		gap: 2px;
		padding: 3px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--panel-2);
	}

	.theme-toggle button {
		display: grid;
		place-items: center;
		width: 26px;
		height: 24px;
		padding: 0;
		color: var(--text-dim);
		background: transparent;
		border: none;
		border-radius: 999px;
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.theme-toggle button:hover {
		color: var(--text);
		background: var(--panel-3);
	}

	.theme-toggle button.active {
		color: var(--accent);
		background: var(--accent-soft);
	}
</style>
