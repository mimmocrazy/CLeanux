/**
 * Which titled lists are open, for as long as the app runs.
 *
 * A list folded away in the Cleaner is still folded after a visit to Home: tidying a page up is
 * work, and a tab that forgets it asks for it again. It is not written to disk, because a list
 * hidden last week is one nobody remembers hiding.
 */
const states = $state<Record<string, boolean>>({});

export const folds = {
	isOpen: (id: string, initially = true): boolean => states[id] ?? initially,
	set(id: string, open: boolean) {
		states[id] = open;
	},
	/** Every list as it starts. For the tests, which share one module. */
	reset() {
		for (const id of Object.keys(states)) delete states[id];
	}
};
