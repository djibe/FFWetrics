<script lang="ts">
	import { CircleAlert, ExternalLink, X } from '@lucide/svelte';

	let dismissed = $state(false);
</script>

{#if !dismissed}
	<div class="browser-notice" role="alert">
		<span class="icon"><CircleAlert size={18} strokeWidth={2} /></span>
		<div class="copy">
			<strong>Chrome (or another Chromium browser) is required</strong>
			<p>
				FFWetrics runs a threaded WebAssembly video engine that this browser does not support
				reliably. For accurate results, open this page in Chrome, Microsoft Edge, Brave or
				another Chromium-based browser.
			</p>
			<div class="actions">
				<a
					class="action"
					href="https://www.google.com/chrome/"
					target="_blank"
					rel="noopener noreferrer"
				>
					Get Chrome
					<ExternalLink size={12} />
				</a>
				<a
					class="action ghost"
					href="https://www.microsoft.com/edge"
					target="_blank"
					rel="noopener noreferrer"
				>
					Get Edge
					<ExternalLink size={12} />
				</a>
			</div>
		</div>
		<button type="button" class="dismiss" onclick={() => (dismissed = true)} aria-label="Dismiss">
			<X size={14} />
		</button>
	</div>
{/if}

<style>
	.browser-notice {
		display: flex;
		align-items: flex-start;
		gap: 11px;
		padding: 13px 14px;
		color: var(--text);
		background: linear-gradient(180deg, var(--amber-soft), var(--panel));
		border: 1px solid color-mix(in srgb, var(--amber) 32%, transparent);
		border-radius: var(--radius);
		box-shadow: var(--shadow-panel);
	}

	.icon {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		flex: none;
		margin-top: 1px;
		color: var(--amber);
		background: var(--amber-soft);
		border: 1px solid color-mix(in srgb, var(--amber) 32%, transparent);
		border-radius: 8px;
	}

	.copy {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.copy strong {
		font-size: 0.84rem;
		font-weight: 620;
		letter-spacing: 0.01em;
	}

	.copy p {
		margin: 0;
		max-width: 900px;
		font-size: 0.76rem;
		line-height: 1.5;
		color: var(--text-muted);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin-top: 4px;
	}

	.action {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 10px;
		font-size: 0.7rem;
		font-weight: 580;
		color: var(--on-amber);
		background: var(--amber);
		border: 1px solid var(--amber);
		border-radius: 999px;
		text-decoration: none;
		transition:
			filter 120ms ease,
			border-color 120ms ease,
			color 120ms ease;
	}

	.action:hover {
		filter: brightness(1.08);
	}

	.action.ghost {
		color: var(--amber);
		background: transparent;
		border-color: color-mix(in srgb, var(--amber) 42%, transparent);
	}

	.action.ghost:hover {
		border-color: var(--amber);
	}

	.dismiss {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		flex: none;
		color: var(--text-dim);
		background: transparent;
		border: none;
		border-radius: 6px;
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.dismiss:hover {
		color: var(--text);
		background: color-mix(in srgb, var(--amber) 16%, transparent);
	}
</style>
