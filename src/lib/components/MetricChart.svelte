<script lang="ts">
	import uPlot from 'uplot';
	import 'uplot/dist/uPlot.min.css';
	import { METRICS } from '#lib/metrics';
	import { cssColor } from '#lib/theme';
	import { theme } from '#lib/theme.svelte';
	import type { ChartSeries, MetricKey } from '#lib/types';

	interface Props {
		series: ChartSeries[];
		metric: MetricKey;
		height?: number;
		onhover?: (index: number | null) => void;
	}

	let { series, metric, height = 300, onhover }: Props = $props();

	let host: HTMLDivElement | null = $state(null);
	let plot: uPlot | null = null;
	let observer: ResizeObserver | null = null;
	let hoverHook = (index: number | null) => onhover?.(index);

	$effect(() => {
		hoverHook = (index) => onhover?.(index);
	});

	const definition = $derived(METRICS.find((item) => item.key === metric) ?? METRICS[0]);

	function buildData(input: ChartSeries[], key: MetricKey): uPlot.AlignedData {
		let length = 0;
		for (const entry of input) {
			length = Math.max(length, entry.frames.length);
		}
		const xs = Array.from({ length }, (_, index) => index);
		const columns = input.map((entry) => {
			const values: Array<number | null> = new Array(length).fill(null);
			for (let i = 0; i < entry.frames.length; i++) {
				const value = entry.frames[i][key];
				values[i] = value === null || !Number.isFinite(value) ? null : value;
			}
			return values;
		});
		return [xs, ...columns] as uPlot.AlignedData;
	}

	$effect(() => {
		// Track reactive inputs explicitly.
		const input = series;
		const key = metric;
		const boxHeight = height;
		// Repaint when the resolved theme (and therefore the chart palette) changes.
		void theme.resolved;

		if (!host) return;
		if (input.length === 0) {
			plot?.destroy();
			plot = null;
			return;
		}

		const data = buildData(input, key);
		const def = METRICS.find((item) => item.key === key) ?? METRICS[0];
		const colors = input.map((entry) => cssColor(entry.color, '#22d3ee'));
		const axisStroke = cssColor('var(--chart-axis-label)', '#6b7488');
		const gridStroke = cssColor('var(--chart-grid)', 'rgba(148, 163, 184, 0.08)');
		const tickStroke = cssColor('var(--chart-tick)', 'rgba(148, 163, 184, 0.12)');

		const width = Math.max(320, host.clientWidth);

		if (plot) {
			plot.destroy();
			plot = null;
		}

		plot = new uPlot(
			{
				width,
				height: boxHeight,
				padding: [12, 14, 0, 0],
				legend: { show: false },
				cursor: {
					drag: { x: true, y: false, setScale: true },
					focus: { prox: 24 },
					points: { size: 6 }
				},
				scales: {
					x: { time: false },
					y:
						key === 'vmaf'
							? { range: [0, 100] }
							: key === 'ssimulacra2'
								? {
										range: (_u, min, max) => {
											const low = Number.isFinite(min) ? min : 0;
											const high = Number.isFinite(max) ? max : 100;
											return [
												Math.min(0, Math.floor(low / 5) * 5 - 5),
												Math.max(100, Math.ceil(high / 5) * 5 + 5)
											];
										}
									}
								: key === 'butteraugli'
									? {
											range: (_u, _min, max) => {
												const high = Number.isFinite(max) ? Math.max(max, 2) : 2;
												const target = high * 1.1;
												const step =
													high <= 4
														? 0.5
														: high <= 10
															? 1
															: high <= 25
																? 5
																: Math.pow(10, Math.ceil(Math.log10(target / 5)));
												return [0, Math.ceil(target / step) * step];
											}
										}
									: key === 'ssim' || key === 'msssim'
										? { range: [0, 1] }
									: { range: (_u, _min, max) => [0, Math.ceil(max / 5) * 5 + 5] }
				},
				axes: [
					{
						stroke: axisStroke,
						grid: { stroke: gridStroke, width: 1 },
						ticks: { stroke: tickStroke, width: 1 },
						font: '11px Inter, system-ui, sans-serif',
						size: 26,
						values: (_u, ticks) =>
							ticks.map((tick) =>
								key === 'butteraugli'
									? Number.isInteger(tick)
										? `${tick}`
										: tick.toFixed(1)
									: `${Math.round(tick)}`
							)
					},
					{
						stroke: axisStroke,
						grid: { stroke: gridStroke, width: 1 },
						ticks: { stroke: tickStroke, width: 1 },
						font: '11px Inter, system-ui, sans-serif',
						size: 46
					}
				],
				series: [
					{},
					...input.map((entry, index) => ({
						label: entry.label,
						stroke: colors[index],
						width: 1.75,
						points: { show: false },
						spanGaps: false
					}))
				],
				hooks: {
					setCursor: [
						(u) => {
							hoverHook(u.cursor.idx ?? null);
						}
					],
					init: [
						(u) => {
							u.root.classList.add('fw-plot');
						}
					]
				}
			},
			data,
			host
		);

		observer?.disconnect();
		observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (!entry || !plot) return;
			const next = Math.max(320, Math.floor(entry.contentRect.width));
			plot.setSize({ width: next, height: boxHeight });
		});
		observer.observe(host);
	});

	$effect(() => {
		return () => {
			observer?.disconnect();
			observer = null;
			plot?.destroy();
			plot = null;
		};
	});
</script>

<div class="chart-wrap" bind:this={host} style={`--chart-height: ${height}px`}></div>

<style>
	.chart-wrap {
		width: 100%;
		height: var(--chart-height);
	}

	.chart-wrap :global(.uplot) {
		font-family: var(--font-sans);
	}

	.chart-wrap :global(.u-select) {
		background: var(--chart-select) !important;
	}

	.chart-wrap :global(.u-cursor-x),
	.chart-wrap :global(.u-cursor-y) {
		border-color: var(--chart-cursor) !important;
	}
</style>
