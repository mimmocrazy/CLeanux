/**
 * Phase 19A — the design system as an enforceable thing rather than a document.
 *
 * Two kinds of assertion live here, and they are different in nature.
 *
 * The first kind renders a component and reads a computed value. That is the ordinary sort
 * and it proves the tokens resolve.
 *
 * The second kind reads the *source* of every component stylesheet and asserts what is not
 * in it. That is unusual for a unit test and it is deliberate: rules like "elevation is a
 * tone step, not a shadow" and "no colour outside the palette" are true of the whole surface
 * or they are not true at all. A rendered-output test can only ever check the components it
 * happens to mount, so it would pass for twenty-nine files and say nothing about the
 * thirtieth somebody adds next week. `DESIGN.md` has stated these rules since 16C and they
 * drifted anyway — a paragraph nobody has to run is not a constraint.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import ToastProvider from '../../src/lib/ToastProvider.svelte';
import { toasts } from '../../src/lib/toasts.svelte';

const LIB = join(process.cwd(), 'src/lib');
const TOKENS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

/** Every component stylesheet, as `[filename, source]`. */
const components = readdirSync(LIB)
	.filter((name) => name.endsWith('.svelte'))
	.map((name) => [name, readFileSync(join(LIB, name), 'utf8')] as const);

/**
 * The components allowed to cast a shadow: each one floats *over* the application rather than
 * sitting in it. `ProcessList` is on the list for its row overflow menu (its help popover until Phase 61C),
 * not for its rows, and
 * `Select` (added in 19C) for its listbox, not its trigger. Adding another means arguing that
 * the thing genuinely floats.
 */
const MAY_FLOAT = new Set([
	// Phase 64: the selection bar became an island over the list, and each of the four drawings
	// has a readout that follows the pointer over it.
	'ActionBar.svelte',
	'AppFlow.svelte',
	'AppMosaic.svelte',
	'DiskMosaic.svelte',
	'DiskSlab.svelte',
	'ConfirmDialogShell.svelte',
	// Phase 61B: the "not on this system" menu under the page tabs floats over the content.
	'InnerTabs.svelte',
	'LogDrawer.svelte',
	'ProcessList.svelte',
	// Phase 64: the menu behind "..." in a Docker row floats over the rows below it.
	'RowMenu.svelte',
	'Select.svelte',
	'ToastProvider.svelte',
	'WelcomeModal.svelte'
]);

/**
 * A second, narrower exception, distinct from `MAY_FLOAT`: `HomeView.svelte`'s Smart Scan
 * button (Phase 31B, reproducing a Uiverse reference verbatim) draws its own ring with
 * `box-shadow: 0 0 0 <n>px <colour>` instead of `border-color` — a spread-only shadow used as
 * a border substitute so the ring can transition without perturbing the box's own layout, the
 * same trick the source itself relies on. That is not "elevation" (nothing is implied to float
 * over the app) and it is not the `MAY_FLOAT` allowance (which is about depth, one token, one
 * look) — it is a border, drawn a different way. Kept just as strict as `MAY_FLOAT` in its own
 * lane: every value must still be this exact ring shape, in the one token this button owns.
 */
const MAY_RING = new Set(['HomeView.svelte']);
const RING_SHADOW = /^0 0 0 \d+px (var\(--color-scan-accent\)|transparent)$/;

/**
 * Phase 61B: the rail is a floating sheet resting on the window — the developer asked for it to
 * float — so it carries the one raised-elevation token. Phase 64: the thumb of a segmented
 * control is a separate piece sliding in its groove, and is raised the same way. Nothing else is
 * allowed: no other depth, no glow.
 */
const MAY_RAISE = new Set(['NavRail.svelte', 'Segmented.svelte']);
const RAISE_SHADOW = /^var\(--shadow-raised\)$/;

describe('the scales exist', () => {
	it.each([
		['--radius-sm', '--radius-md', '--radius-lg', '--radius-pill'],
		['--space-1', '--space-2', '--space-3', '--space-4'],
		['--space-5', '--space-6', '--space-7', '--space-8'],
		['--motion-fast', '--motion-base', '--motion-slow', '--ease-standard'],
		['--shadow-overlay', '--color-scrim', '--color-accent', '--color-active']
	])('defines %s, %s, %s and %s', (...names) => {
		for (const name of names) {
			expect(TOKENS).toContain(`${name}:`);
		}
	});
});

describe('the accent cascade is gone', () => {
	it('has no per-section variable left at all', () => {
		// The block used to redefine --color-active, --color-accent and --gradient-brand per
		// tab, which is how a heading, a toast icon and an onboarding step all ended up
		// tinted by whichever tab the user happened to be standing on. 19A cut it to one
		// variable; Phase 64 removed that one too, because hue now says what a number measures.
		expect(TOKENS).not.toMatch(/\[data-theme/);
		expect(TOKENS).not.toMatch(/--tab-[a-z]+\s*:/);
	});

	it('gives h1 plain ink instead of the section colour', () => {
		expect(TOKENS).toMatch(/h1\s*\{[^}]*color:\s*var\(--color-ink\)/);
		expect(TOKENS).not.toMatch(/h1\s*\{[^}]*--color-section-theme/);
	});

	/**
	 * One reader in 19A, two in 22D, three in 23E, five in 61B: every widening was argued and
	 * every one was reasonable, and together they left a page where a violet figure could mean
	 * "you are in Applications" or "this is memory". Phase 64 settles it the other way: **colour
	 * is data**. Where you are is said by the marker, the title and the underline, in ink.
	 */
	it('lets no component read a section colour', () => {
		const readers = components
			.filter(([, source]) => /--color-section-theme|--tab-[a-z]|data-theme/.test(source))
			.map(([name]) => name);
		expect(readers).toEqual([]);
	});

	it('colours a success toast semantically, not by the tab it was raised on', async () => {
		toasts.success('Freed 1.2 GB');
		render(ToastProvider);

		const toast = await screen.findByText('Freed 1.2 GB');
		expect(toast.closest('.toast')).toHaveClass('success');
		expect(document.querySelector('.toast-layer')).toHaveAttribute('aria-live', 'polite');

		const source = readFileSync(join(LIB, 'ToastProvider.svelte'), 'utf8');
		// Phase 61B: the toast's icon wrapper became the bare `.kind` marker; the colour rule is unchanged.
		expect(source).toMatch(/\.success \.kind\s*\{\s*color:\s*var\(--color-safe-text\);\s*\}/);
	});
});

describe('elevation is a tone step, not a shadow', () => {
	// Phase 61E: `.surface` is gone; the one floating material is `.overlay`, and its depth comes
	// from the single overlay token, never a literal.
	it('gives .overlay a hairline edge and only the overlay shadow token', () => {
		expect(TOKENS).not.toMatch(/^\.surface\b/m);
		const overlay = TOKENS.match(/^\.overlay \{[^}]*\}/m)?.[0] ?? '';
		expect(overlay).toContain('border: 1px solid var(--color-card-edge)');
		expect(overlay).toContain('box-shadow: var(--shadow-overlay)');
		expect(overlay.match(/box-shadow/g)).toHaveLength(1);
	});

	it.each(components)('%s casts no shadow it has not earned', (name, source) => {
		// Phase 61D.2: `box-shadow: none` takes depth away (a callout nested in a card goes
		// flat), so it is not a shadow cast. The card's own shadow lives in `.card`, in app.css.
		const shadows = [...source.matchAll(/box-shadow:\s*([^;]+);/g)]
			.map((match) => match[1].trim())
			.filter((value) => value !== 'none');

		if (MAY_RING.has(name)) {
			expect(shadows.length).toBeGreaterThan(0);
			for (const value of shadows) {
				expect(value).toMatch(RING_SHADOW);
			}
			return;
		}

		if (MAY_RAISE.has(name)) {
			for (const value of shadows) {
				expect(value).toMatch(RAISE_SHADOW);
			}
			return;
		}

		if (!MAY_FLOAT.has(name)) {
			expect(shadows).toEqual([]);
			return;
		}

		// Floating is allowed; inventing your own depth is not. One token, one look.
		for (const value of shadows) {
			expect(value).toBe('var(--shadow-overlay)');
		}
	});
});

describe('colour comes from the palette', () => {
	it.each(components)('%s uses no raw rgba() literal', (_name, source) => {
		// `color-mix(in srgb, var(--color-ink) 8%, transparent)` says "8% of the foreground",
		// which stays true when the palette inverts. `rgba(255, 255, 255, 0.08)` says "white",
		// which is invisible on the light canvas and was, in eight components, exactly that.
		expect(source).not.toMatch(/rgba\(/);
	});

	it.each(components)('%s uses no bare hex colour', (_name, source) => {
		const styles = source.slice(source.indexOf('<style>'));
		expect(styles).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
	});
});

describe('motion', () => {
	it('eases from the standard curve and never bounces', () => {
		expect(TOKENS).toContain('--ease-standard: cubic-bezier(0.2, 0, 0, 1)');

		// A negative first or third control-point y is what makes an ease overshoot. Nothing
		// in this app should spring: it reports what a machine is doing.
		for (const [, source] of components) {
			for (const curve of source.matchAll(/cubic-bezier\(([^)]*)\)/g)) {
				const points = curve[1].split(',').map((part) => Number(part.trim()));
				expect(points[1]).toBeGreaterThanOrEqual(0);
				expect(points[3]).toBeLessThanOrEqual(1);
			}
		}
	});

	it('honours prefers-reduced-motion wherever it animates', () => {
		const animating = components.filter(
			([, source]) => /transition:|animation:/.test(source.slice(source.indexOf('<style>')))
		);

		expect(animating.length).toBeGreaterThan(0);
		for (const [name, source] of animating) {
			expect(source, `${name} animates without a reduced-motion guard`).toContain(
				'prefers-reduced-motion'
			);
		}
	});
});
