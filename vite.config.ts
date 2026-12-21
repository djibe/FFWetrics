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

interface CoreArtifact {
	dir: string;
	prefix: string;
	define: string;
}

const coreArtifacts: CoreArtifact[] = [
	{
		dir: 'ffmpeg-9.0.3-libvmaf-3.2.0',
		prefix: 'ffwetrics-core',
		define: '__FFWETRICS_CORE_HASH__'
	},
	{
		dir: 'ffmpeg-9.0.3-read',
		prefix: 'ffwetrics-read',
		define: '__FFWETRICS_READ_CORE_HASH__'
	}
];

/**
 * Content hash of a WASM core pair. The generated JS glue and `.wasm` must
 * match exactly, so both artifacts are served from a versioned path to keep
 * cached pairs consistent. A path segment (not just a query) is required
 * because Emscripten's pthread workers resolve the glue relative to
 * `import.meta.url`, which would drop a query string.
 */
function coreContentHash(dir: string, prefix: string): string {
	const hash = createHash('sha256');
	for (const file of [`${prefix}.mjs`, `${prefix}.wasm`]) {
		hash.update(readFileSync(path.resolve('static/cores', dir, file)));
	}
	return hash.digest('hex').slice(0, 12);
}

/**
 * SharedArrayBuffer (used by the pthread-enabled cores) requires cross-origin
 * isolation. Netlify serves these headers in production via netlify.toml;
 * this plugin covers `vite dev` and `vite preview`.
 */
function crossOriginIsolation(cores: Array<{ dir: string; hash: string }>): Plugin {
	const immutable = /^\/(?:cores|_app\/immutable)\//;
	const isolation = (res: { setHeader(name: string, value: string): void }) => {
		for (const [name, value] of Object.entries(isolationHeaders)) {
			res.setHeader(name, value);
		}
	};
	const redirectLegacyRead = (
		req: { url?: string },
		res: { statusCode: number; setHeader(name: string, value: string): void; end(): void }
	): boolean => {
		const url = req.url;
		if (!url || !/^\/read\/?(?:\?|$)/.test(url)) return false;
		const queryIndex = url.indexOf('?');
		const query = queryIndex >= 0 ? url.slice(queryIndex) : '';
		res.statusCode = 308;
		res.setHeader('Location', `/play${query}`);
		res.end();
		return true;
	};
	// Serve versioned core URLs from the single committed static copy.
	const rewriteCoreRequest = (req: { url?: string }) => {
		for (const core of cores) {
			const staticPrefix = `/cores/${core.dir}/`;
			const versionedPrefix = `/cores/${core.hash}/${core.dir}/`;
			if (req.url?.startsWith(versionedPrefix)) {
				req.url = `${staticPrefix}${req.url.slice(versionedPrefix.length)}`;
				return;
			}
		}
	};

	return {
		name: 'ffwetrics:cross-origin-isolation',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				isolation(res);
				if (redirectLegacyRead(req, res)) return;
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
				if (redirectLegacyRead(req, res)) return;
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

const hashedCores = coreArtifacts.map((artifact) => ({
	...artifact,
	hash: coreContentHash(artifact.dir, artifact.prefix)
}));

const coreDefines = Object.fromEntries(
	hashedCores.map((core) => [core.define, JSON.stringify(core.hash)])
);

export default defineConfig({
	define: coreDefines,
	server: { headers: isolationHeaders },
	preview: { headers: isolationHeaders },
	plugins: [
		crossOriginIsolation(hashedCores),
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
