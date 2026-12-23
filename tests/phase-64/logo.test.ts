/**
 * Phase 64 — the logo in the app and the icon of the installed app.
 *
 * In the app the logo is the bare drawing: no tile behind it, a body that follows the theme's ink
 * and a beak in the Stream's own colours. The installed icon is the same drawing on its tile, with
 * a file for every size a Linux desktop asks for, so none is scaled from another.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import BrandMark from '../../src/lib/BrandMark.svelte';

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path));

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string): [number, number] {
	const file = read(path);
	expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
	return [file.readUInt32BE(16), file.readUInt32BE(20)];
}

describe('the logo in the app', () => {
	it('is a body in ink and a beak, with nothing behind them', () => {
		const { container } = render(BrandMark);
		const mark = container.querySelector('svg.brand-mark') as SVGElement;
		expect(mark.querySelector('rect, image')).toBeNull();
		expect([...mark.children].map((child) => child.tagName)).toEqual(['path', 'clipPath', 'g']);
		expect(mark.firstElementChild).toHaveAttribute('fill', 'currentColor');
	});

	it('wears the colours of the Stream on its beak', () => {
		const { container } = render(BrandMark);
		const css = read('src/app.css').toString();
		const tone = (name: string) => css.match(new RegExp(`--flow-${name}:\\s*(#[0-9a-f]{6})`))?.[1];
		expect([...container.querySelectorAll('g path')].map((path) => path.getAttribute('fill'))).toEqual(
			['violet', 'pink', 'orange', 'yellow'].map(tone),
		);
	});

	it('keeps the proportions of the drawing at any height', () => {
		const { container } = render(BrandMark, { height: 464 });
		const mark = container.querySelector('svg');
		expect(mark).toHaveAttribute('width', '402');
		expect(mark).toHaveAttribute('height', '464');
	});

	it('clips each copy with its own path, so two on one page do not share one', () => {
		const { container } = render(BrandMark);
		const other = render(BrandMark).container;
		const id = (root: Element) => root.querySelector('clipPath')?.id;
		expect(id(container)).toBeTruthy();
		expect(id(other)).not.toBe(id(container));
		expect(container.querySelector('g')).toHaveAttribute('clip-path', `url(#${id(container)})`);
		expect(other.querySelector('g')).toHaveAttribute('clip-path', `url(#${id(other)})`);
	});
});

describe('the icon of the installed app', () => {
	const icons = JSON.parse(read('src-tauri/tauri.conf.json').toString()).bundle.icon as string[];

	it('has a file for every size, each as large as its name says', () => {
		const sizes = icons.map((icon) => {
			const [width, height] = pngSize(`src-tauri/${icon}`);
			expect(width).toBe(height);
			const named = icon.match(/(\d+)x\d+(@2x)?\.png$/);
			if (named) expect(width).toBe(Number(named[1]) * (named[2] ? 2 : 1));
			return width;
		});
		expect(sizes.sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 128, 256, 512]);
	});

	it('gives the window a large one: Tauri takes the first PNG of the list', () => {
		expect(pngSize(`src-tauri/${icons.find((icon) => icon.endsWith('.png'))}`)[0]).toBeGreaterThanOrEqual(128);
	});
});

describe('the running app in the dock', () => {
	it('names the window class, or GNOME cannot tie the window to its launcher and icon', () => {
		// The window's class is the binary's name; the launcher file is called after the product.
		const template = read('packaging/linux/cleanux.desktop.hbs').toString();
		expect(template).toMatch(/^Exec=\{\{\{exec\}\}\}$/m);
		expect(template).toMatch(/^StartupWMClass=\{\{\{exec\}\}\}$/m);
	});
});
