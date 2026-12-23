/**
 * Phase 61A — the button system and the global focus ring.
 *
 * One system, five intents (secondary, primary, ghost, danger, danger-confirm), all in
 * `app.css`, all reading tokens. The rules pinned here are the ones the redesign depends on:
 * the primary is solid ink with canvas text; a filled danger button sets canvas text, not ink
 * (Phase 61D rewrote the secondary and danger pins: the secondary became a borderless quiet
 * fill — Apple's "bordered" style — and the plain danger button a faint red tint on that same
 * shape. The solid red fill is still reserved for the confirm step.)
 * (the 2.47:1 bug); every button meets the 32px control height; and keyboard focus is visible
 * everywhere through one `:focus-visible` rule instead of a handful of per-component ones.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CSS, ROOT, ruleBody } from './tokenSheet';

function decl(body: string, property: string): string {
	return body.match(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+);`))?.[1].trim() ?? '';
}

describe('button intents', () => {
	it('.btn is the secondary: a quiet ink fill, no rule, ink text, 32px tall, tokens only', () => {
		const body = ruleBody(APP_CSS, '.btn');
		expect(decl(body, 'min-height')).toBe('var(--control-md)');
		expect(decl(body, 'border')).toBe('1px solid transparent');
		expect(decl(body, 'background')).toBe('color-mix(in srgb, var(--color-ink) 7%, transparent)');
		expect(decl(body, 'color')).toBe('var(--color-ink)');
		expect(decl(body, 'font-size')).toBe('var(--text-sm)');
		expect(decl(body, 'border-radius')).toBe('var(--radius-md)');
	});

	it('.btn-primary is solid primary with on-primary text', () => {
		const body = ruleBody(APP_CSS, '.btn-primary');
		expect(decl(body, 'background')).toBe('var(--color-primary)');
		expect(decl(body, 'color')).toBe('var(--color-on-primary)');
	});

	it('.btn-ghost has no visible border at rest', () => {
		expect(decl(ruleBody(APP_CSS, '.btn-ghost'), 'border-color')).toBe('transparent');
	});

	it('.btn-danger is red text on a faint red tint, never a solid red fill', () => {
		const body = ruleBody(APP_CSS, '.btn-danger');
		expect(decl(body, 'color')).toBe('var(--color-danger)');
		expect(decl(body, 'background')).toBe('color-mix(in srgb, var(--color-danger) 10%, transparent)');
	});

	it('the filled danger button sets on-danger text (canvas), never ink', () => {
		const body = ruleBody(APP_CSS, '.btn-danger-confirm,\n.btn-destructive');
		expect(decl(body, 'background')).toBe('var(--color-danger)');
		expect(decl(body, 'color')).toBe('var(--color-on-danger)');
		expect(ruleBody(APP_CSS, ':root')).toMatch(/--color-on-danger:\s*var\(--color-canvas\)/);
	});

	it('disabled is not-allowed and dimmed, for every intent', () => {
		const body = ruleBody(APP_CSS, '.btn:disabled');
		expect(decl(body, 'cursor')).toBe('not-allowed');
		expect(decl(body, 'opacity')).toMatch(/^0\.\d+$/);
	});

	it('the press feedback is switched off under reduced motion', () => {
		const media = ruleBody(APP_CSS, '@media (prefers-reduced-motion: reduce)');
		expect(media).toMatch(/\.btn\s*\{[^}]*transition:\s*none/);
		expect(media).toMatch(/\.btn:not\(:disabled\):active\s*\{[^}]*transform:\s*none/);
	});
});

describe('the global focus ring', () => {
	it('every focusable thing gets a 2px outline from --color-focus, offset 2px', () => {
		const body = ruleBody(APP_CSS, ':focus-visible');
		expect(decl(body, 'outline')).toBe('2px solid var(--color-focus)');
		expect(decl(body, 'outline-offset')).toBe('2px');
	});

	it('a mouse click does not leave the ring behind', () => {
		expect(decl(ruleBody(APP_CSS, ':focus:not(:focus-visible)'), 'outline')).toBe('none');
	});
});

describe('the markup the system replaced', () => {
	it.each(['AptUpdatesCard', 'DnfUpdatesCard', 'PacmanUpdatesCard'])('%s: "Upgrade all" is a real primary button', (name) => {
		const source = readFileSync(join(ROOT, `src/lib/${name}.svelte`), 'utf8');
		expect(source).not.toMatch(/<button[^>]*\bclass="primary"/);
		expect(source).toMatch(/class="btn btn-sm btn-primary"/);
	});
});
