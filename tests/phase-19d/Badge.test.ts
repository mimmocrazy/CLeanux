/**
 * Phase 19D — the badge, once, instead of three times.
 *
 * The point of a closed variant set is that it can be argued with. These tests pin the two
 * arguments the component's doc comment makes: that a variant names a *consequence* and
 * therefore maps to the classification tokens rather than to a hue somebody picked, and that
 * liveness is not a consequence and so is carried by a dot instead of a fill.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import Badge from '../../src/lib/Badge.svelte';

const LIB = join(process.cwd(), 'src/lib');
const SOURCE = readFileSync(join(LIB, 'Badge.svelte'), 'utf8');

/** The declaration block for one class in `Badge.svelte`'s stylesheet. */
function rule(selector: string): string {
	return SOURCE.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

describe('the badge renders its label', () => {
	it('shows the label text', () => {
		render(Badge, { label: 'listen' });
		expect(screen.getByText('listen')).toBeInTheDocument();
	});

	it('defaults to neutral, so a coloured badge takes a deliberate keystroke', () => {
		render(Badge, { label: 'deb' });
		expect(screen.getByText('deb')).toHaveClass('neutral');
	});

	it('carries the title through for the longer reason', () => {
		render(Badge, { label: 'exited', title: 'Stopped 3 hours ago' });
		expect(screen.getByText('exited')).toHaveAttribute('title', 'Stopped 3 hours ago');
	});

	it.each(['safe', 'check-first', 'danger'] as const)('applies the %s variant', (variant) => {
		render(Badge, { label: variant, variant });
		expect(screen.getByText(variant)).toHaveClass(variant);
	});
});

describe('the variants map onto the classification tokens, not onto picked colours', () => {
	it('draws safe from the safe pair', () => {
		expect(rule('.safe')).toContain('--color-safe-bg');
		expect(rule('.safe')).toContain('--color-safe-text');
	});

	it('draws check-first from the check pair', () => {
		expect(rule('.check-first')).toContain('--color-check-bg');
		expect(rule('.check-first')).toContain('--color-check-text');
	});

	/*
	 * The Danger/Classification Split, as an assertion. A filled red badge on a dense table
	 * reads as an error the user has to clear, and most rows carrying one are working exactly
	 * as intended — so danger is a border and a colour, never a fill.
	 */
	it('gives danger no fill', () => {
		expect(rule('.danger')).toContain('--color-danger');
		expect(rule('.danger')).not.toMatch(/(^|;)\s*background\s*:/);
	});

	it('uses no colour outside the palette', () => {
		const styles = SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
		expect(styles).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(styles).not.toMatch(/rgba?\(/);
	});
});

describe('liveness is a dot, not a fill', () => {
	it('renders no dot unless one is asked for', () => {
		const { container } = render(Badge, { label: 'exited' });
		expect(container.querySelector('.dot')).toBeNull();
	});

	it('renders a live dot inside a badge that is still neutral', () => {
		const { container } = render(Badge, { label: 'running', dot: 'live' });
		expect(container.querySelector('.dot.live')).not.toBeNull();
		expect(screen.getByText('running')).toHaveClass('neutral');
	});

	it('renders an idle dot for a stopped thing', () => {
		const { container } = render(Badge, { label: 'exited', dot: 'idle' });
		expect(container.querySelector('.dot.idle')).not.toBeNull();
	});

	/* Hidden from the accessibility tree: the state word beside it already says this. */
	it('hides the dot from a screen reader', () => {
		const { container } = render(Badge, { label: 'running', dot: 'live' });
		expect(container.querySelector('.dot')).toHaveAttribute('aria-hidden', 'true');
	});
});

/*
 * The reason `Badge` exists. Three hand-rolled pills — `ScanResultRow`'s classification
 * spans, `ContainerRow`'s state pill and the global `.pill-tag` — is how a badge for a *new*
 * state ends up being a fourth. This sweep is what stops the fourth from being written.
 */
describe('no component rolls its own', () => {
	const components = readdirSync(LIB)
		.filter((name) => name.endsWith('.svelte') && name !== 'Badge.svelte')
		.map((name) => [name, readFileSync(join(LIB, name), 'utf8')] as const);

	/**
	 * `AutostartList`'s impact pill is the one remaining exception, and it is deliberate: it is
	 * retrofitted in 19E along with the rest of that card's row, not left behind.
	 */
	const PENDING_RETROFIT = new Set(['AutostartList.svelte']);

	it.each(components)('%s declares no .badge class of its own', (name, source) => {
		if (PENDING_RETROFIT.has(name)) return;
		const styles = source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
		expect(styles).not.toMatch(/^\s*\.badge[\s.,:{]/m);
	});
});
