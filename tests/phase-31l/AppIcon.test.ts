/**
 * Phase 31L — `AppIcon.svelte` had no direct coverage despite being used in 5 places. Pins the
 * two-branch contract described in its own doc comment: an `<img>` when `src` resolved, a
 * deterministic-colour monogram when it did not — never a generic glyph.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import AppIcon from '../../src/lib/AppIcon.svelte';

describe('with a resolved src', () => {
	it('renders an img and no monogram', () => {
		const { container } = render(AppIcon, {
			props: { src: 'data:image/png;base64,abc', name: 'Nextcloud' }
		});

		const img = container.querySelector('img.app-icon');
		expect(img).not.toBeNull();
		expect(img?.getAttribute('src')).toBe('data:image/png;base64,abc');
		expect(container.querySelector('.initial')).toBeNull();
	});
});

describe('with no src', () => {
	it('renders the monogram, not an img', () => {
		const { container } = render(AppIcon, { props: { src: null, name: 'Nextcloud' } });

		expect(container.querySelector('img')).toBeNull();
		const monogram = container.querySelector('.app-icon.initial');
		expect(monogram).not.toBeNull();
		expect(monogram?.textContent).toBe('N');
	});

	it('falls back to a question mark for a whitespace-only name', () => {
		const { container } = render(AppIcon, { props: { src: null, name: '   ' } });

		expect(container.querySelector('.initial')?.textContent).toBe('?');
	});

	it('is deterministic: the same name gets the same colour every render', () => {
		const first = render(AppIcon, { props: { src: null, name: 'Firefox' } });
		const firstColor = first.container
			.querySelector('.initial')
			?.getAttribute('style');
		first.unmount();

		const second = render(AppIcon, { props: { src: null, name: 'Firefox' } });
		const secondColor = second.container
			.querySelector('.initial')
			?.getAttribute('style');

		expect(firstColor).toBe(secondColor);
	});

	it('lets colorKey override the colour source while the initial still comes from name', () => {
		const byName = render(AppIcon, { props: { src: null, name: 'zzz-unique-name' } });
		const byNameColor = byName.container.querySelector('.initial')?.getAttribute('style');
		byName.unmount();

		const byKey = render(AppIcon, {
			props: { src: null, name: 'zzz-unique-name', colorKey: 'a-totally-different-key' }
		});

		expect(byKey.container.querySelector('.initial')?.getAttribute('style')).not.toBe(
			byNameColor
		);
		// Phase 61D: the monogram is upper-cased in the text itself, not by a CSS
		// `text-transform` (no caps transform anywhere in src/), so the DOM reads 'Z'.
		expect(byKey.container.querySelector('.initial')?.textContent).toBe('Z');
	});
});

describe('size', () => {
	it('reflects size into inline width/height for both the img and the monogram branches', () => {
		const withImg = render(AppIcon, { props: { src: 'data:image/png;base64,abc', name: 'a', size: 48 } });
		const img = withImg.container.querySelector('img');
		expect(img?.getAttribute('style')).toContain('width: 48px');
		expect(img?.getAttribute('style')).toContain('height: 48px');

		const withMonogram = render(AppIcon, { props: { src: null, name: 'a', size: 48 } });
		const span = withMonogram.container.querySelector('.initial');
		expect(span?.getAttribute('style')).toContain('width: 48px');
		expect(span?.getAttribute('style')).toContain('height: 48px');
	});
});
