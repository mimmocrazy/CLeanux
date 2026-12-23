/**
 * Phase 61E — the welcome is a real dialog: labelled, focus on its button, Escape skips, Tab
 * stays inside. Seven pages that say what each part of the app does, counted in words, with a
 * plain ink glyph — no coloured ring, no glow.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import WelcomeModal from '../../src/lib/WelcomeModal.svelte';

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/WelcomeModal.svelte'), 'utf8');

const TITLES = [
	'Welcome to CLeanux',
	'Nothing happens behind your back',
	'Applications',
	'Disk usage',
	'Cleaner',
	'Updates',
	'Ports and Docker'
];

function mount() {
	const onComplete = vi.fn();
	render(WelcomeModal, { props: { onComplete } });
	return onComplete;
}

describe('WelcomeModal', () => {
	it('is a modal dialog labelled by the page’s heading', () => {
		mount();
		const dialog = screen.getByRole('dialog');
		const heading = screen.getByRole('heading', { level: 2 });

		expect(dialog).toHaveAttribute('aria-modal', 'true');
		expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
		expect(heading).toHaveTextContent('Welcome to CLeanux');
	});

	it('puts focus on Next', () => {
		mount();
		expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
	});

	it('counts the pages in words, and walks all seven', async () => {
		mount();
		for (const [index, title] of TITLES.entries()) {
			expect(screen.getByText(`${index + 1} of 7`)).toBeInTheDocument();
			expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(title);
			if (index < TITLES.length - 1) await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
		}
	});

	it('ends on Get started, with no Skip, and that completes it', async () => {
		const onComplete = mount();
		for (let page = 0; page < 6; page++) await fireEvent.click(screen.getByRole('button', { name: 'Next' }));

		expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
		expect(onComplete).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
		expect(onComplete).toHaveBeenCalledOnce();
	});

	it('Escape skips, the same as Skip', async () => {
		const onComplete = mount();
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(onComplete).toHaveBeenCalledOnce();
	});

	it('Skip completes it from the first page', async () => {
		const onComplete = mount();
		await fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
		expect(onComplete).toHaveBeenCalledOnce();
	});

	it('keeps Tab inside its two buttons', async () => {
		mount();
		const skip = screen.getByRole('button', { name: 'Skip' });
		const next = screen.getByRole('button', { name: 'Next' });

		await fireEvent.keyDown(window, { key: 'Tab' });
		expect(skip).toHaveFocus();
		await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
		expect(next).toHaveFocus();
	});

	it('draws its glyph in plain ink, with no ring, tint or glow', () => {
		expect(SOURCE).not.toMatch(/--color-signature-glow|--step-color|icon-ring|color-accent/);
		expect(SOURCE).not.toMatch(/\bcolor:\s*['"]/);
		expect(SOURCE).toMatch(/\.glyph\s*\{[^}]*color:\s*var\(--color-ink\)/);
		expect(SOURCE).not.toMatch(/class="dot/);
	});

	it('keeps no marketing claim the app does not make', () => {
		expect(SOURCE).not.toMatch(/beautifully|blazing|magic|effortless|one click/i);
	});
});
