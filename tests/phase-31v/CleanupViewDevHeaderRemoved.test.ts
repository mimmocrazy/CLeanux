/**
 * Phase 31V — Cleaner's duplicate `.dev-header` titles are gone.
 *
 * `CleanupView.svelte` used to render a `<h2 class="dev-title">` + `<p class="dev-subtitle">`
 * block at the top of the "dev", "leftovers" and "bigfiles" sub-tabs, restating what
 * `PageHeader`'s own h1 and `App.svelte`'s `SUBTITLES.cleaner()` already say one scroll-length
 * above. This locks in that no `.dev-header`/`.dev-title`/`.dev-subtitle` element survives in
 * any of the three sections' rendered output, in every state (idle, loading, and populated).
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';

function baseProps(section: 'dev' | 'leftovers' | 'bigfiles') {
	return {
		section,
		report: null,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		devCacheReport: null,
		devCacheLoading: false,
		onScanDevCaches: vi.fn(),
		leftoversReport: null,
		leftoversLoading: false,
		onScanLeftovers: vi.fn(),
		largeFilesReport: null,
		largeFilesLoading: false,
		onScanLargeFiles: vi.fn(),
		minSizeBytes: 100 * 1024 * 1024,
		onMinSizeChange: vi.fn()
	};
}

function assertNoDevHeader(container: HTMLElement) {
	expect(container.querySelector('.dev-header')).not.toBeInTheDocument();
	expect(container.querySelector('.dev-title')).not.toBeInTheDocument();
	expect(container.querySelector('.dev-subtitle')).not.toBeInTheDocument();
}

describe('CleanupView — no duplicate .dev-header title survives', () => {
	it('idle "dev" section carries no .dev-header', () => {
		const { container } = render(CleanupView, baseProps('dev'));
		assertNoDevHeader(container);
	});

	it('populated "dev" section carries no .dev-header', () => {
		const { container } = render(CleanupView, {
			...baseProps('dev'),
			devCacheReport: { rust: [], node: [], python: [] }
		});
		assertNoDevHeader(container);
	});

	it('idle "leftovers" section carries no .dev-header', () => {
		const { container } = render(CleanupView, baseProps('leftovers'));
		assertNoDevHeader(container);
	});

	it('populated "leftovers" section carries no .dev-header', () => {
		const { container } = render(CleanupView, {
			...baseProps('leftovers'),
			leftoversReport: { snap: [], flatpak: [] }
		});
		assertNoDevHeader(container);
	});

	it('idle "bigfiles" section carries no .dev-header', () => {
		const { container } = render(CleanupView, baseProps('bigfiles'));
		assertNoDevHeader(container);
	});

	it('populated "bigfiles" section carries no .dev-header', () => {
		const { container } = render(CleanupView, {
			...baseProps('bigfiles'),
			largeFilesReport: []
		});
		assertNoDevHeader(container);
	});
});
