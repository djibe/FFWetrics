<script lang="ts">
	import { Cpu, LoaderCircle, ShieldCheck, TriangleAlert } from '@lucide/svelte';
	import type { EngineStatus } from '#lib/engine';

	interface Props {
		status: EngineStatus;
		version: string;
		error: string;
	}

	let { status, version, error }: Props = $props();

	const label = $derived.by(() => {
		switch (status) {
			case 'loading':
				return 'Loading core';
			case 'ready':
				return version ? version : 'Core ready';
			case 'error':
				return 'Core failed';
			default:
				return 'Core idle';
		}
	});
</script>

<span class="status" data-status={status} title={error || label}>
	{#if status === 'loading'}
		<LoaderCircle size={13} class="spin" />
	{:else if status === 'ready'}
		<ShieldCheck size={13} />
	{:else if status === 'error'}
		<TriangleAlert size={13} />
	{:else}
		<Cpu size={13} />
	{/if}
	<span class="text">{label}</span>
</span>

<style>
	.status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		max-width: 340px;
		padding: 5px 10px;
		border-radius: 999px;
		font-size: 0.68rem;
		font-weight: 540;
		color: var(--text-dim);
		background: var(--panel-2);
		border: 1px solid var(--border);
	}

	.status[data-status='ready'] {
		color: var(--green);
		border-color: color-mix(in srgb, var(--green) 28%, transparent);
		background: var(--green-soft);
	}

	.status[data-status='loading'] {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 28%, transparent);
		background: var(--accent-soft);
	}

	.status[data-status='error'] {
		color: var(--rose);
		border-color: color-mix(in srgb, var(--rose) 28%, transparent);
		background: var(--rose-soft);
	}

	.text {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	:global(.spin) {
		animation: fw-spin 0.9s linear infinite;
	}
</style>
