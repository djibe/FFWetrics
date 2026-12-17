import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';

const isolationHeaders = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp'
};

/**
 * SharedArrayBuffer (used by the pthread-enabled metrics core) requires
 * cross-origin isolation. Netlify serves these headers in production via
 * netlify.toml; this plugin covers `vite dev` and `vite preview`.
 */
function crossOriginIsolation(): Plugin {
	const immutable = /^\/(?:cores|_app\/immutable)\//;
	const middleware = (
		req: { url?: string },
		res: { setHeader(name: string, value: string): void },
		next: () => void
	) => {
		for (const [name, value] of Object.entries(isolationHeaders)) {
			res.setHeader(name, value);
		}
		// Mirror the production Netlify cache headers so local Lighthouse
		// audits see the same cache lifetimes.
		if (req.url && immutable.test(req.url)) {
			res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
		}
		next();
	};

	return {
		name: 'ffwetrics:cross-origin-isolation',
		configureServer(server) {
			server.middlewares.use(middleware);
		},
		configurePreviewServer(server) {
			server.middlewares.use(middleware);
		}
	};
}

export default defineConfig({
	server: { headers: isolationHeaders },
	preview: { headers: isolationHeaders },
	plugins: [
		crossOriginIsolation(),
		tailwindcss(),
		sveltekit({
			// Inline the route CSS into the prerendered HTML so first paint does
			// not wait on render-blocking stylesheet requests.
			inlineStyleThreshold: 100000,
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
