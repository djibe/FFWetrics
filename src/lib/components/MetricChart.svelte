<script lang="ts">
	import uPlot from 'uplot';
	import 'uplot/dist/uPlot.min.css';
	import { METRICS } from '#lib/metrics';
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

		if (!host) return;
		if (input.length === 0) {
			plot?.destroy();
			plot = null;
			return;
		}

		const data = buildData(input, key);
		const def = METRICS.find((item) => item.key === key) ?? METRICS[0];
		const colors = input.map((entry) => entry.color);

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
							: key === 'ssim'
								? { range: [0, 1] }
								: { range: (_u, _min, max) => [0, Math.ceil(max / 5) * 5 + 5] }
				},
				axes: [
					{
						stroke: '#6b7488',
						grid: { stroke: 'rgba(148, 163, 184, 0.08)', width: 1 },
						ticks: { stroke: 'rgba(148, 163, 184, 0.12)', width: 1 },
						font: '11px Inter Variable, system-ui, sans-serif',
						size: 26,
						values: (_u, ticks) => ticks.map((tick) => `${Math.round(tick)}`)
					},
					{
						stroke: '#6b7488',
						grid: { stroke: 'rgba(148, 163, 184, 0.08)', width: 1 },
						ticks: { stroke: 'rgba(148, 163, 184, 0.12)', width: 1 },
						font: '11px Inter Variable, system-ui, sans-serif',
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
		background: rgba(34, 211, 238, 0.12) !important;
	}

	.chart-wrap :global(.u-cursor-x),
	.chart-wrap :global(.u-cursor-y) {
		border-color: rgba(34, 211, 238, 0.6) !important;
	}
</style>
