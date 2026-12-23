<script lang="ts">
	import { page } from '$app/state';
	import { CirclePlay, Clapperboard, ScanLine, SlidersHorizontal } from '@lucide/svelte';

	const path = $derived(page.url.pathname.replace(/\/+$/, '') || '/');
	const playActive = $derived(path === '/play');
	const fidelityActive = $derived(!playActive);
</script>

<header class="topbar">
	<a class="brand" href="/" aria-label="FFWetrics home">
		<span class="mark"><ScanLine size={19} strokeWidth={2} /></span>
		<span class="brand-copy">
			<span class="brand-name">FFWetrics</span>
			<span class="brand-tagline">Perceptual video quality, measured locally</span>
		</span>
	</a>

	<nav class="primary-nav" aria-label="Sections">
		<a class={['nav-item', { active: playActive }]} href="/play" aria-current={playActive ? 'page' : undefined}>
			<CirclePlay size={14} strokeWidth={2} />
			<span>Play</span>
		</a>
		<button type="button" class="nav-item disabled" disabled title="Coming soon">
			<SlidersHorizontal size={14} strokeWidth={2} />
			<span>Estimate</span>
			<span class="soon">Soon</span>
		</button>
		<button type="button" class="nav-item disabled" disabled title="Coming soon">
			<Clapperboard size={14} strokeWidth={2} />
			<span>Encode</span>
			<span class="soon">Soon</span>
		</button>
		<a
			class={['nav-item', { active: fidelityActive }]}
			href="/"
			aria-current={fidelityActive ? 'page' : undefined}
		>
			<ScanLine size={14} strokeWidth={2} />
			<span>Encoding Fidelity</span>
		</a>
	</nav>
</header>

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: 18px;
		min-width: 0;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 11px;
		flex: none;
		color: var(--text);
		text-decoration: none;
	}

	.mark {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 11px;
		color: var(--on-accent);
		background: linear-gradient(140deg, var(--accent), var(--violet));
		box-shadow: 0 10px 30px -12px var(--accent-glow);
	}

	.brand-copy {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.brand-name {
		font-size: 1.06rem;
		font-weight: 680;
		letter-spacing: -0.02em;
		line-height: 1.2;
	}

	.brand-tagline {
		font-size: 0.7rem;
		color: var(--text-dim);
	}

	.primary-nav {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding: 3px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--panel-2);
		overflow-x: auto;
		scrollbar-width: none;
	}

	.primary-nav::-webkit-scrollbar {
		display: none;
	}

	.nav-item {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		height: 30px;
		padding: 0 12px;
		border: none;
		border-radius: 999px;
		color: var(--text-muted);
		background: transparent;
		font-size: 0.74rem;
		font-weight: 570;
		line-height: 1;
		text-decoration: none;
		white-space: nowrap;
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.nav-item:hover:not(.disabled) {
		color: var(--text);
		background: var(--panel-3);
	}

	.nav-item.active {
		color: var(--accent);
		background: var(--accent-soft);
	}

	.nav-item.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.soon {
		padding: 2px 5px;
		border: 1px solid var(--border);
		border-radius: 999px;
		font-size: 0.56rem;
		font-weight: 650;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-dim);
	}

	@media (max-width: 980px) {
		.brand-tagline {
			display: none;
		}

		.topbar {
			gap: 12px;
		}
	}

	@media (max-width: 760px) {
		.topbar {
			flex-wrap: wrap;
		}

		.primary-nav {
			order: 3;
			width: 100%;
		}
	}
</style>
