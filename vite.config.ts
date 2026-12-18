import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';

const isolationHeaders = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp'
};

const coreDir = path.resolve('static/cores/ffmpeg-9.0.3-libvmaf-3.2.0');

/**
 * Content hash of the WASM core pair. Embind invoker signatures are baked into
 * the generated JS glue and must match the `.wasm` exactly, so both artifacts
 * are served from a versioned path to keep cached pairs consistent. A path
 * segment (not just a query) is required because Emscripten's pthread workers
 * resolve `ffwetrics-core.mjs` relative to `import.meta.url`, which would drop
 * a query string.
 */
function coreContentHash(): string {
	const hash = createHash('sha256');
	for (const file of ['ffwetrics-core.mjs', 'ffwetrics-core.wasm']) {
		hash.update(readFileSync(path.join(coreDir, file)));
	}
	return hash.digest('hex').slice(0, 12);
}

/**
 * SharedArrayBuffer (used by the pthread-enabled metrics core) requires
 * cross-origin isolation. Netlify serves these headers in production via
 * netlify.toml; this plugin covers `vite dev` and `vite preview`.
 */
function crossOriginIsolation(coreHash: string): Plugin {
	const immutable = /^\/(?:cores|_app\/immutable)\//;
	const coreStaticPrefix = '/cores/ffmpeg-9.0.3-libvmaf-3.2.0/';
	const coreVersionedPrefix = `/cores/${coreHash}/ffmpeg-9.0.3-libvmaf-3.2.0/`;
	const isolation = (res: { setHeader(name: string, value: string): void }) => {
		for (const [name, value] of Object.entries(isolationHeaders)) {
			res.setHeader(name, value);
		}
	};
	// Serve versioned core URLs from the single committed static copy.
	const rewriteCoreRequest = (req: { url?: string }) => {
		if (req.url?.startsWith(coreVersionedPrefix)) {
			req.url = `${coreStaticPrefix}${req.url.slice(coreVersionedPrefix.length)}`;
		}
	};

	return {
		name: 'ffwetrics:cross-origin-isolation',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				isolation(res);
				rewriteCoreRequest(req);
				// Core files are unversioned on disk; never let the dev browser keep
				// them as immutable across a `core:build`.
				if (req.url && /^\/cores\//.test(req.url)) {
					res.setHeader('Cache-Control', 'no-cache');
				}
				next();
			});
		},
		configurePreviewServer(server) {
			server.middlewares.use((req, res, next) => {
				isolation(res);
				rewriteCoreRequest(req);
				// Mirror the production Netlify cache headers so local Lighthouse
				// audits see the same cache lifetimes. The versioned path makes the
				// immutable URLs safe across core rebuilds.
				if (req.url && immutable.test(req.url)) {
					res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
				}
				next();
			});
		}
	};
}

const coreHash = coreContentHash();

export default defineConfig({
	define: {
		__FFWETRICS_CORE_HASH__: JSON.stringify(coreHash)
	},
	server: { headers: isolationHeaders },
	preview: { headers: isolationHeaders },
	plugins: [
		crossOriginIsolation(coreHash),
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
