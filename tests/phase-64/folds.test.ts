/**
 * Phase 64 — a titled list is the same thing everywhere: a heading that folds it, a tick box that
 * takes all of it, and its rows a step to the right.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import FoldGroup from '../../src/lib/FoldGroup.svelte';
import { folds } from '../../src/lib/stores/folds.svelte';

const LIB = join(process.cwd(), 'src/lib');
const rows = createRawSnippet(() => ({ render: () => '<ul><li>one</li><li>two</li></ul>' }));
const mount = (props = {}) => render(FoldGroup, { id: 'test/list', title: 'Application cache', children: rows, ...props });
const heading = () => screen.getByRole('button', { name: 'Application cache' });

describe('a titled list', () => {
	it('folds from its heading, and opens again', async () => {
		mount({ count: 2, total: '4.3 GB' });
		expect(heading()).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getAllByRole('listitem')).toHaveLength(2);

		await fireEvent.click(heading());
		expect(heading()).toHaveAttribute('aria-expanded', 'false');
		await vi.waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());
		// What it comes to is still said: that is what one folds it down to.
		expect(screen.getByText('4.3 GB')).toBeInTheDocument();

		await fireEvent.click(heading());
		expect(screen.getAllByRole('listitem')).toHaveLength(2);
	});

	it('is ticked without being folded, and folded without being ticked', async () => {
		const onChange = vi.fn();
		mount({ pick: { checked: false, some: false, label: 'Select all', onChange } });

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
		expect(onChange).toHaveBeenCalledOnce();
		expect(heading()).toHaveAttribute('aria-expanded', 'true');

		await fireEvent.click(heading());
		expect(onChange).toHaveBeenCalledOnce();
	});

	it('says how many are ticked while only some are, so a folded list hides no choice', async () => {
		folds.set('test/list', false);
		const { rerender } = mount({ pick: { checked: false, some: true, ticked: 1, label: 'Select all', onChange: vi.fn() } });
		expect(screen.getByText('1 selected')).toBeInTheDocument();
		expect((screen.getByRole('checkbox') as HTMLInputElement).indeterminate).toBe(true);

		await rerender({ pick: { checked: true, some: true, ticked: 2, label: 'Deselect all', onChange: vi.fn() } });
		expect(screen.queryByText('2 selected')).toBeNull();
	});

	it('remembers what was folded when the screen is left and opened again', async () => {
		const first = mount();
		await fireEvent.click(heading());
		first.unmount();

		mount();
		expect(heading()).toHaveAttribute('aria-expanded', 'false');
	});

	it('shows what a search found even in a list that was folded, and cannot be folded meanwhile', async () => {
		folds.set('test/list', false);
		mount({ held: true });
		expect(screen.getAllByRole('listitem')).toHaveLength(2);
		expect(heading()).toBeDisabled();
		await tick();
		expect(folds.isOpen('test/list')).toBe(false);
	});

	it('is a plain heading when it has nothing to fold', () => {
		mount({ children: undefined, caption: 'Nothing to list.' });
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.getByRole('heading', { name: 'Application cache' })).toBeInTheDocument();
		expect(screen.getByText('Nothing to list.')).toBeInTheDocument();
	});

	it('names its region, so each list can be reached on its own', () => {
		mount();
		expect(within(screen.getByRole('region', { name: 'Application cache' })).getAllByRole('listitem')).toHaveLength(2);
	});
});

describe('everywhere in the app', () => {
	const using = readdirSync(LIB).filter((name) => name.endsWith('.svelte') && /<FoldGroup\b/.test(readFileSync(join(LIB, name), 'utf8')));

	it.each(['CleanupView', 'DockerCleanupCard', 'DpkgView', 'FlatpakUnusedList', 'SnapRevisionsList', 'SocketList', 'StackList', 'UnitsList', 'UpgradeList'])(
		'%s draws its titled lists with it',
		(name) => expect(using).toContain(`${name}.svelte`)
	);

	it('gives every list a memory of its own', () => {
		for (const name of using) {
			for (const [tag] of readFileSync(join(LIB, name), 'utf8').matchAll(/<FoldGroup\b[\s\S]*?>/g)) expect(tag, name).toMatch(/\bid=/);
		}
	});
});
