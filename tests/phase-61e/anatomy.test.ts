/**
 * Phase 61E — every confirm dialog has one anatomy, owned by `ConfirmDialogShell`:
 *
 *   head   an <h2> question that labels the dialog, and the figures line under it
 *   body   what will be touched
 *   foot   Cancel first, then exactly one verb, and that verb is the title's verb
 *
 * Rendered live from fixtures, one case per variant whose title or verb changes.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIALOG_FILES, dialogCases, verbOf } from './fixtures';

const LIB = join(process.cwd(), 'src/lib');
const read = (file: string) => readFileSync(join(LIB, file), 'utf8');

function parts() {
	const dialog = screen.getByRole('dialog');
	const heading = within(dialog).getByRole('heading', { level: 2 });
	const foot = dialog.querySelector('footer.foot') as HTMLElement;
	const buttons = within(foot).getAllByRole('button');
	return { dialog, heading, foot, buttons };
}

describe.each(dialogCases())('$name', ({ component, props }) => {
	it('is a modal dialog labelled by an <h2> that asks a question', () => {
		render(component, { props: props as never });
		const { dialog, heading } = parts();

		expect(dialog).toHaveAttribute('aria-modal', 'true');
		expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
		expect(heading.id).not.toBe('');
		expect(heading.textContent?.trim()).toMatch(/\?$/);
	});

	it('ends in a foot with Cancel first and exactly one verb', () => {
		render(component, { props: props as never });
		const { buttons } = parts();

		expect(buttons).toHaveLength(2);
		expect(buttons[0]).toHaveTextContent(/^Cancel$/);
	});

	it('says the title’s verb on the button', () => {
		render(component, { props: props as never });
		const { heading, buttons } = parts();

		const verb = verbOf(heading.textContent ?? '');
		expect(verb).not.toBe('');
		expect(verbOf(buttons[1].textContent ?? '')).toBe(verb);
	});

	it('keeps the body between the head and the foot', () => {
		render(component, { props: props as never });
		const { dialog } = parts();
		const names = (el: Element | null) => [...(el?.children ?? [])].map((child) => child.className.split(' ')[0]);

		// Phase 64: the surface is its own layer, so the content can be clipped while it opens
		// without clipping the shadow. The order a reader meets is unchanged.
		expect(names(dialog)).toEqual(['sheet', 'content']);
		expect(names(dialog.querySelector('[data-content]'))).toEqual(['head', 'body', 'foot']);
	});
});

describe('the verb follows the input', () => {
	const cases = dialogCases();
	const titleOf = (name: string) => {
		const found = cases.find((entry) => entry.name === name);
		if (!found) throw new Error(name);
		render(found.component, { props: found.props as never });
		const { heading, buttons } = parts();
		return [heading.textContent?.trim(), buttons[1].textContent?.trim()];
	};

	it('Terminate says Force quit when the box is ticked, in the title and on the button', () => {
		expect(titleOf('Terminate — force')).toEqual(['Force quit Firefox?', 'Force quit']);
	});

	it('ticking Force in a plain Terminate changes both, live', async () => {
		const found = cases.find((entry) => entry.name === 'Terminate — one');
		render(found!.component, { props: found!.props as never });
		expect(parts().heading).toHaveTextContent('Quit this process?');

		await fireEvent.click(screen.getByRole('checkbox'));

		expect(parts().heading).toHaveTextContent('Force quit this process?');
		expect(parts().buttons[1]).toHaveTextContent(/^Force quit$/);
	});

	it.each([
		['Update — apt_all', 'Upgrade'],
		['Update — apt_selected', 'Upgrade'],
		['Update — snaps', 'Refresh'],
		['Update — flatpak_user', 'Update'],
		['Update — flatpak_system', 'Update'],
		['Update — dnf_all', 'Upgrade'],
		['Update — dnf_selected', 'Upgrade'],
		['Update — pacman_all', 'Upgrade']
	])('%s confirms with %s, never Install', (name, verb) => {
		expect(titleOf(name)[1]).toBe(verb);
	});

	it('FreePort names the process and the port, and quits it', () => {
		expect(titleOf('FreePort')).toEqual(['Quit node to free port 8080?', 'Quit']);
	});
});

describe('width comes only from the two dialog tokens', () => {
	it.each(DIALOG_FILES)('%s sets no width of its own', (file) => {
		const source = read(`${file}.svelte`);
		const style = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

		expect(source).not.toMatch(/maxWidth/);
		expect(style).not.toMatch(/(?:^|[\s;{])(?:max-)?width\s*:\s*\d/);
		expect(source).toMatch(/<ConfirmDialogShell\b/);
	});

	it('a wide dialog wears the wide token', () => {
		const cleanup = dialogCases().find((entry) => entry.name === 'Cleanup — hold')!;
		render(cleanup.component, { props: cleanup.props as never });

		expect(screen.getByRole('dialog')).toHaveClass('wide');
	});

	it('the shell offers exactly narrow and wide', () => {
		const shell = read('ConfirmDialogShell.svelte');
		expect(shell).toMatch(/size\?:\s*'narrow'\s*\|\s*'wide'/);
		expect(shell).not.toMatch(/titleId\s*:/);
	});
});
