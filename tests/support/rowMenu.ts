import { fireEvent, screen } from '@testing-library/svelte';

/** Phase 64: opens the "⋯" menu of one row or stack; its entries exist only while it is open. */
export async function openMore(name: string): Promise<void> {
	const trigger = screen.getByRole('button', { name: `More for ${name}` });
	if (trigger.getAttribute('aria-expanded') !== 'true') await fireEvent.click(trigger);
}

/** Opens the menu and presses one of its entries. */
export async function pressMore(name: string, entry: string): Promise<void> {
	await openMore(name);
	await fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${entry}`) }));
}
