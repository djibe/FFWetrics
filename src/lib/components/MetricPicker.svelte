<script lang="ts">
	import { Check } from '@lucide/svelte';
	import { METRICS } from '#lib/metrics';
	import type { MetricKey, MetricsSelection } from '#lib/types';

	interface Props {
		metrics: MetricsSelection;
		disabled?: boolean;
		ontoggle: (key: MetricKey) => void;
	}

	let { metrics, disabled = false, ontoggle }: Props = $props();

	const colorFor: Record<MetricKey, string> = {
		vmaf: '#22d3ee',
		psnr: '#a78bfa',
		ssim: '#34d399'
	};
</script>

<div class="picker">
	{#each METRICS as metric (metric.key)}
		<button
			type="button"
			class="option"
			class:active={metrics[metric.key]}
			{disabled}
			style={`--metric-color: ${colorFor[metric.key]}`}
			onclick={() => ontoggle(metric.key)}
			aria-pressed={metrics[metric.key]}
		>
			<span class="tick">
				{#if metrics[metric.key]}<Check size={12} strokeWidth={3} />{/if}
			</span>
			<span class="copy">
				<span class="title">{metric.label}</span>
				<span class="desc">{metric.description}</span>
			</span>
		</button>
	{/each}
</div>

<style>
	.picker {
		display: grid;
		gap: 8px;
	}

	.option {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 10px 11px;
		text-align: left;
		background: var(--panel-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		color: var(--text-muted);
		transition:
			border-color 130ms ease,
			background 130ms ease,
			color 130ms ease;
	}

	.option:hover:not(:disabled) {
		border-color: var(--border-strong);
		color: var(--text);
	}

	.option.active {
		border-color: color-mix(in srgb, var(--metric-color) 45%, var(--border));
		background: color-mix(in srgb, var(--metric-color) 7%, var(--panel-2));
		color: var(--text);
	}

	.option:disabled {
		opacity: 0.55;
	}

	.tick {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		flex: none;
		margin-top: 1px;
		border-radius: 5px;
		border: 1px solid var(--border-strong);
		background: var(--panel);
		color: #06070b;
	}

	.option.active .tick {
		background: var(--metric-color);
		border-color: var(--metric-color);
	}

	.copy {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.title {
		font-size: 0.81rem;
		font-weight: 580;
		letter-spacing: 0.01em;
	}

	.desc {
		font-size: 0.68rem;
		line-height: 1.35;
		color: var(--text-dim);
	}
</style>
