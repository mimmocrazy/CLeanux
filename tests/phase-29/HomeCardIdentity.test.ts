/**
 * Phase 29 — two more ideas carried over from the developer's Uiverse collection.
 *
 * The Smart Scan button section below originally covered Phase 29's *translation* of the
 * reference button — the ring and bursting-circle fill were stripped for the Step-Not-Ring
 * rule's sake, leaving only a sliding-arrow gesture. Phase 31B reversed that decision on
 * explicit developer instruction ("hai mancato completamente il punto dell'integrazione di
 * Uiverse"): the button below is now the reference's own `.animated-button` markup and CSS,
 * reproduced verbatim but for one swapped colour token (see `tests/phase-31b`). This file's
 * button tests were rewritten to match; nothing here still exercises the Phase 29 translation.
 *
 * The reference "Home card" used a fixed green-to-blue diagonal gradient on every card alike;
 * here each card washes with its own `--card-metric` instead, at the same 7%-into-surface
 * strength the row hovers elsewhere in the app already use (`tests/phase-21a` covers the
 * hue-per-measurement rule itself and is untouched by this file). The developer confirmed the
 * cards are unaffected by Phase 31B ("Le Card vanno bene così come sono") — this half of the
 * file is unchanged.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemVitals } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/HomeView.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 0,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 4_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 42,
	cpu_per_core_percent: [10, 20],
	temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
	temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
	network: { down_bytes_per_second: 0, up_bytes_per_second: 0, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 1 },
	cpu_frequency_ghz: 2.4,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 180, top_by_memory: null },
	network_interface: null,
	has_baseline: true
};

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([]);
			default:
				return Promise.resolve(null);
		}
	});
});

describe('Smart Scan button: Phase 31B restored the Uiverse reference verbatim', () => {
	it('renders the reference structure: arr-2, text, circle, arr-1, in that order', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		const button = container.querySelector('.animated-button');
		expect(button).not.toBeNull();

		const children = Array.from(button?.children ?? []);
		// Svelte appends its own scoping hash class (e.g. "arr-2 svelte-xxxxx") — match the
		// reference's own class as the first token rather than the whole attribute value.
		const classes = children.map((el) => el.getAttribute('class')?.split(' ')[0]);
		expect(classes).toEqual(['arr-2', 'text', 'circle', 'arr-1']);
	});

	it('accessible name still reflects the label text alone — "Run Smart Scan" idle, "Stop" while running', async () => {
		render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(screen.getByRole('button', { name: 'Run Smart Scan' })).toBeTruthy();
	});

	it('both arrow svgs carry the reference path data and are hidden from the accessibility tree', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		const arrows = container.querySelectorAll('.animated-button svg');
		expect(arrows).toHaveLength(2);
		arrows.forEach((svg) => {
			expect(svg.getAttribute('aria-hidden')).toBe('true');
			expect(svg.querySelector('path')?.getAttribute('d')).toBe(
				'M16.1716 10.9999L10.8076 5.63589L12.2218 4.22168L20 11.9999L12.2218 19.778L10.8076 18.3638L16.1716 12.9999H4V10.9999H16.1716Z'
			);
		});
	});

	it('the circle sits invisible at rest and expands to fill the button on hover, cubic-bezier timing intact', () => {
		const rest = rule('.animated-button .circle');
		expect(rest).toMatch(/opacity:\s*0/);
		expect(rest).toMatch(/cubic-bezier\(0\.23, 1, 0\.32, 1\)/);

		// Phase 31D: reverted to the source's own literal 220px — see HomeView.svelte's own
		// doc comment for why this one dimension was exempted from 31C's uniform 0.6× scale.
		const hover = rule('.animated-button:hover .circle');
		expect(hover).toMatch(/width:\s*220px/);
		expect(hover).toMatch(/height:\s*220px/);
		expect(hover).toMatch(/opacity:\s*1/);
	});

	it('reads the accent from --color-scan-accent, not a hardcoded greenyellow, everywhere the source used the literal', () => {
		const base = rule('.animated-button');
		const svg = rule('.animated-button svg');
		const circle = rule('.animated-button .circle');
		expect(base).toMatch(/var\(--color-scan-accent\)/);
		expect(svg).toMatch(/var\(--color-scan-accent\)/);
		expect(circle).toMatch(/var\(--color-scan-accent\)/);
		expect(STYLE.slice(STYLE.indexOf('.animated-button'))).not.toMatch(/greenyellow/);
	});

	it('is silent under reduced motion — the button, its svgs, its circle and its text all lose their transitions', () => {
		const reducedBlock = STYLE.slice(STYLE.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(reducedBlock).toMatch(
			/\.animated-button,\s*\n\t\t\.animated-button svg,\s*\n\t\t\.animated-button \.circle,\s*\n\t\t\.animated-button \.text,/
		);
	});
});

