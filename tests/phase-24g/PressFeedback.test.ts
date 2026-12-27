/**
 * Phase 24G — press feedback (`:active { transform: scale(...) }`) on the five interactive-
 * control families the apple-design skill's critical pass flagged as giving no pointer-down
 * response before this phase: NavRail items, FilterChip, Switch, row actions and icon buttons.
 *
 * Before this phase exactly one rule in the codebase gave this feedback:
 * `.btn-primary:not(:disabled):active { transform: scale(0.97); }` (`src/app.css`), with its
 * `prefers-reduced-motion` reset alongside it. Each assertion below checks the same two-part
 * shape — the `:active` rule itself, and a `transform: none` reset in the file's reduced-motion
 * block — source-level, per the established pattern in `tests/phase-19d/tables.test.ts` and
 * `tests/phase-24f/RowHoverTint.test.ts`: jsdom resolves no cascade, so a rendered test cannot
 * see a `:active` pseudo-class rule at all.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

function styleOf(file: string): string {
	const source = readFileSync(join(SRC, `lib/${file}`), 'utf8');
	return source.slice(source.indexOf('<style>'));
}

function reducedMotionBlock(style: string): string {
	const start = style.indexOf('@media (prefers-reduced-motion: reduce)');
	return start === -1 ? '' : style.slice(start);
}

/**
 * Phase 61B: the rail's rows sit over a gliding marker now, and scaling the whole row would
 * shear it off that marker mid-press. The press lands on the glyph instead — the part a pointer
 * is aimed at — and the row itself stays put.
 */
describe('NavRail — the glyph takes the press', () => {
	const style = styleOf('NavRail.svelte');

	it('scales the icon down on pointer-down', () => {
		expect(style).toMatch(/\.rail-item:active \.rail-icon\s*\{[^}]*transform:\s*scale\(0\.88\)/);
	});

	it('resets the scale under prefers-reduced-motion', () => {
		expect(reducedMotionBlock(style)).toMatch(/\.rail-item:active \.rail-icon\s*\{[^}]*transform:\s*none/);
	});

	it('carries transform in the transition list, so the scale animates', () => {
		const rule = style.match(/\n\t\.rail-icon\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('transform');
	});
});

describe('FilterChip — .chip press feedback', () => {
	const style = styleOf('FilterChip.svelte');

	it('scales down on pointer-down', () => {
		expect(style).toMatch(/\.chip:active\s*\{[^}]*transform:\s*scale\(0\.97\)/);
	});

	it('resets the scale under prefers-reduced-motion', () => {
		expect(reducedMotionBlock(style)).toMatch(/\.chip:active\s*\{[^}]*transform:\s*none/);
	});

	it('carries transform in the transition list, so the scale animates', () => {
		const rule = style.match(/\.chip\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('transform');
	});
});

describe('Switch — .track press feedback, not the knob', () => {
	const style = styleOf('Switch.svelte');

	it('scales the track down on pointer-down', () => {
		expect(style).toMatch(
			/\.switch:active:not\(:disabled\) \.track\s*\{[^}]*transform:\s*scale\(0\.94\)/
		);
	});

	it('resets the scale under prefers-reduced-motion', () => {
		expect(reducedMotionBlock(style)).toMatch(
			/\.switch:active:not\(:disabled\) \.track\s*\{[^}]*transform:\s*none/
		);
	});

	it('leaves the knob free to keep its own translateX, untouched by the press rule', () => {
		const knobRule = style.match(/\.knob\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(knobRule).not.toContain('scale(');
	});
});

describe('ProcessList — the row Quit takes its press from the global .btn', () => {
	// Phase 61C replaced the bespoke red `button.terminate` with the Running mockup's ghost
	// Quit, a `.btn`. Its press feedback is the shared rule pinned in the Export block below,
	// so this half only pins that the row verb is a `.btn` and keeps no bespoke press of its own.
	const source = readFileSync(join(SRC, 'lib/ProcessList.svelte'), 'utf8');

	it('renders Quit as a .btn', () => {
		expect(source).toMatch(/<button[^\n]*class="btn btn-sm btn-ghost"[^\n]*>\{t\('Quit'\)\}<\/button>/);
	});

	it('no longer styles a button.terminate of its own', () => {
		expect(styleOf('ProcessList.svelte')).not.toContain('terminate');
	});
});

describe('the Home header Export button — press feedback from the global .btn', () => {
	// Phase 61C moved Export out of HomeView into the page header as a `.btn.btn-icon`, so its
	// press feedback is the shared button rule in app.css rather than a rule of its own.
	const app = readFileSync(join(SRC, 'app.css'), 'utf8');
	const appSource = readFileSync(join(SRC, 'App.svelte'), 'utf8');

	it('is a .btn, so the shared press rule applies to it', () => {
		const actions = appSource.match(/\{#snippet homeActions\(\)\}([\s\S]*?)\{\/snippet\}/)?.[1] ?? '';
		expect(actions).toMatch(/class="btn btn-icon/);
	});

	it('scales down on pointer-down', () => {
		expect(app).toMatch(/\.btn:not\(:disabled\):active\s*\{[^}]*transform:\s*scale\(0\.965\)/);
	});

	it('resets the scale under prefers-reduced-motion', () => {
		expect(reducedMotionBlock(app)).toMatch(/\.btn:not\(:disabled\):active\s*\{[^}]*transform:\s*none/);
	});
});
