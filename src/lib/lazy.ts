/**
 * Lazily loaded UI chunks. Each loader caches its import promise so `{#await}`
 * blocks never restart when a component re-renders.
 */
function lazy<T>(loader: () => Promise<T>): () => Promise<T> {
	let promise: Promise<T> | null = null;
	return () => (promise ??= loader());
}

export const loadMetricChart = lazy(() => import('./components/MetricChart.svelte'));
export const loadFramePreview = lazy(() => import('./components/FramePreview.svelte'));
export const loadResultsPanel = lazy(() => import('./components/ResultsPanel.svelte'));

/** Warm the post-run chunks while an analysis is running. */
export function prefetchResultChunks(): void {
	void loadMetricChart();
	void loadFramePreview();
	void loadResultsPanel();
}
