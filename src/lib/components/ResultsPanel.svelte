<script lang="ts">
	import { Braces, Download, TableProperties, TriangleAlert } from '@lucide/svelte';
	import { computeStats, statsFor } from '#lib/metrics';
	import { formatInt, formatMetricValue } from '#lib/format';
	import type { MediaItem, RunState } from '#lib/types';
	import type { MetricDefinition } from '#lib/metrics';

	interface Props {
		runs: Array<{ item: MediaItem; run: RunState }>;
		metrics: MetricDefinition[];
		focusedId: string | null;
		onfocus: (id: string) => void;
		onexportcsv: () => void;
		onexportsummary: () => void;
	}

	let { runs, metrics, focusedId, onfocus, onexportcsv, onexportsummary }: Props = $props();

	const completed = $derived(
		runs.filter((entry) => entry.run.status === 'done' && entry.run.result)
	);

	const allWarnings = $derived(
		Array.from(
			new Set(completed.flatMap((entry) => entry.run.result?.warnings ?? []))
		)
	);

	function metricStats(run: RunState, key: 'vmaf' | 'psnr' | 'ssim') {
		if (!run.result) return null;
		return statsFor(run.result, key);
	}

	function runMean(run: RunState): number {
		if (!run.result) return Number.NaN;
		const scores = run.result.frames.map((frame) => frame.vmaf).filter((v): v is number => v !== null);
		if (scores.length === 0) return Number.NaN;
		return computeStats(scores).mean;
	}

	function fileName(item: MediaItem): string {
		return item.name.replace(/\.[^.]+$/, '');
	}
</script>

<section class="results">
	<header class="head">
		<div>
			<h2>Results</h2>
			<p>{completed.length} of {runs.length} encoded videos scored</p>
		</div>
		<div class="actions">
			<button type="button" onclick={onexportcsv} disabled={completed.length === 0}>
				<TableProperties size={14} />
				Per-frame CSV
			</button>
			<button type="button" onclick={onexportsummary} disabled={completed.length === 0}>
				<Braces size={14} />
				Summary JSON
			</button>
		</div>
	</header>

	{#if completed.length === 0}
		<div class="empty">
			<Download size={18} />
			<p>No results yet. Add an encoded video and run the comparison.</p>
		</div>
	{:else}
		<div class="table-scroll">
			<table>
				<thead>
					<tr>
						<th class="run-col">Encoded</th>
						{#each metrics as metric (metric.key)}
							{#if completed.some((entry) => (entry.run.result?.frames.length ?? 0) > 0)}
								<th colspan="3" style={`--metric-color: ${metric.color}`}>
									{metric.label}{#if metric.unit}<span class="unit"> {metric.unit}</span>{/if}
								</th>
							{/if}
						{/each}
						<th class="frames-col">Frames</th>
					</tr>
					<tr class="subhead">
						<th></th>
						{#each metrics as metric (metric.key)}
							<th>mean</th>
							<th>min</th>
							<th>max</th>
						{/each}
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each completed as entry (entry.item.id)}
						{@const stats = metrics.map((metric) => metricStats(entry.run, metric.key))}
						<tr
							class:focused={focusedId === entry.item.id}
							onclick={() => onfocus(entry.item.id)}
						>
							<td class="run-col">
								<span class="run-name" title={entry.item.name}>{fileName(entry.item)}</span>
								{#if entry.run.result?.model}
									<span class="model">{entry.run.result.model}</span>
								{/if}
							</td>
							{#each stats as stat, index (metrics[index].key)}
								{#if stat && stat.count > 0}
									<td class="metric mean" style={`--metric-color: ${metrics[index].color}`}>
										{formatMetricValue(stat.mean, metrics[index].digits)}
									</td>
									<td class="metric dim">{formatMetricValue(stat.min, metrics[index].digits)}</td>
									<td class="metric dim">{formatMetricValue(stat.max, metrics[index].digits)}</td>
								{:else}
									<td class="metric dim">—</td>
									<td class="metric dim">—</td>
									<td class="metric dim">—</td>
								{/if}
							{/each}
							<td class="frames-col mono">{formatInt(entry.run.result?.frames.length ?? 0)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		{#if allWarnings.length > 0}
			<div class="warnings">
				<div class="warn-title">
					<TriangleAlert size={13} />
					<span>Notices</span>
				</div>
				<ul>
					{#each allWarnings as warning, index (index)}
						<li>{warning}</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</section>

<style>
	.results {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	h2 {
		margin: 0;
		font-size: 0.82rem;
		font-weight: 640;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.head p {
		margin: 3px 0 0;
		font-size: 0.72rem;
		color: var(--text-dim);
	}

	.actions {
		display: flex;
		gap: 7px;
	}

	.actions button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		font-size: 0.72rem;
		font-weight: 540;
		border-radius: 8px;
		border: 1px solid var(--border);
		background: var(--panel-2);
		color: var(--text-muted);
		transition:
			color 120ms ease,
			border-color 120ms ease,
			background 120ms ease;
	}

	.actions button:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--border-strong);
		background: var(--panel-3);
	}

	.actions button:disabled {
		opacity: 0.4;
	}

	.empty {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 18px;
		border-radius: var(--radius-sm);
		border: 1px dashed var(--border);
		color: var(--text-dim);
		font-size: 0.78rem;
	}

	.empty p {
		margin: 0;
	}

	.table-scroll {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.76rem;
	}

	thead th {
		padding: 5px 10px;
		text-align: right;
		font-weight: 600;
		font-size: 0.64rem;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--text-dim);
		white-space: nowrap;
		border-bottom: 1px solid var(--border);
	}

	thead th[colspan] {
		color: var(--metric-color);
		text-align: center;
		padding-bottom: 2px;
	}

	thead th .unit {
		font-weight: 500;
		opacity: 0.6;
	}

	.subhead th {
		border-bottom: 1px solid var(--border-strong);
		padding-top: 0;
		font-size: 0.6rem;
	}

	tbody tr {
		cursor: pointer;
		transition: background 110ms ease;
	}

	tbody tr:hover {
		background: var(--surface-hover);
	}

	tbody tr.focused {
		background: var(--row-focus);
	}

	tbody td {
		padding: 8px 10px;
		border-bottom: 1px solid var(--border);
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	tbody tr:last-child td {
		border-bottom: none;
	}

	.run-col {
		text-align: left !important;
		max-width: 240px;
	}

	.run-name {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-weight: 560;
		color: var(--text);
	}

	.model {
		display: block;
		margin-top: 2px;
		font-size: 0.62rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
	}

	.metric.mean {
		color: var(--metric-color);
		font-weight: 640;
	}

	.metric.dim {
		color: var(--text-muted);
	}

	.frames-col {
		color: var(--text-dim);
	}

	.warnings {
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		background: var(--amber-soft);
		border: 1px solid color-mix(in srgb, var(--amber) 25%, transparent);
	}

	.warn-title {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.66rem;
		font-weight: 640;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--amber);
	}

	.warnings ul {
		margin: 6px 0 0;
		padding-left: 16px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.warnings li {
		font-size: 0.72rem;
		line-height: 1.4;
		color: color-mix(in srgb, var(--amber) 65%, var(--text));
	}
</style>
