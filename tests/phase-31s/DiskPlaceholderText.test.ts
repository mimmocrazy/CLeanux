/**
 * Phase 31S — Disk Usage's folder placeholder drops its em-dashes.
 *
 * `tests/phase-31r/DiskPlaceholderDefault.test.ts` already asserts the two spots the old
 * `'— Select a folder —'` string was rendered now read `'Select a folder'`; this file is the
 * dedicated source-level check the plan called for, pinned to the option's own source line
 * rather than to render output, so it also catches an em-dash creeping back in via a different
 * label the render-level test does not happen to cover.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('DiskView folder placeholder', () => {
	it('has no em-dash anywhere in the placeholder label', () => {
		const source = readFileSync(join(process.cwd(), 'src/lib/DiskView.svelte'), 'utf8');
		const optionLine = source.match(/UNSELECTED_ROOT,\s*label:\s*t\('[^']*'\)/)?.[0] ?? '';

		expect(optionLine).not.toBe('');
		expect(optionLine).not.toMatch(/—/);
		expect(optionLine).toContain("label: t('Select a folder')");
	});
});
