import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Tauri serves the UI from this dev server, then from the static bundle `vite build` emits.
export default defineConfig({
	plugins: [svelte()],

	// Fixed port: tauri.conf.json points here, so a silent fallback to another port would
	// leave the window blank with no explanation.
	server: {
		port: 1420,
		strictPort: true,
	},

	// Tauri owns the window: no need to open a browser as well.
	clearScreen: false,

	// Under vitest, Svelte 5 would resolve its server build (where `mount()` does not
	// exist) and component tests would fail. Force the browser condition in tests only.
	resolve: process.env.VITEST ? { conditions: ['browser'] } : {},

	test: {
		environment: 'jsdom',
		globals: true,
		// Tests live in /tests/phase-N/ as the project process requires.
		include: ['tests/**/*.test.ts'],
		setupFiles: ['tests/setup.ts'],
		// Vitest's 5s default assumes a suite small enough that every file gets a quiet
		// machine. This one is 65 files and ~980 tests running in parallel, and the heaviest
		// of them mounts the whole of `App.svelte` and drives a hold-to-delete gesture — about
		// 3s on an idle machine, which crosses 5s the moment the other workers are busy. That
		// produced a failure that reproduced under `make check` and never in isolation: the
		// worst kind, because it says nothing about the code under test. A longer budget does
		// not weaken any assertion — a test that genuinely hangs still fails, just later.
		testTimeout: 20_000,
	},
});
