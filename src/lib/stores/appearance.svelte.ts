/**
 * Which of the two designed themes the window wears.
 *
 * Phase 61D.1. The themes have existed since 61A (`app.css`): night by default, paper when the
 * system asks for light, and either one forced by `data-scheme` on `<html>`. What was missing is
 * a way for the person to choose. "System" removes the attribute and lets the media query decide,
 * so it keeps following the desktop's own setting live.
 *
 * Stored in `localStorage`, not in the Rust preferences file, for one reason: it is read
 * synchronously before the first paint (`main.ts`), so a light-mode user never sees a dark frame
 * flash first. Storage can be missing or throw (a private profile, cleared site data); every
 * access is guarded and the fallback is "system", which is what the app did before this existed.
 */
export type Appearance = 'system' | 'light' | 'dark';

export const APPEARANCES: readonly Appearance[] = ['system', 'light', 'dark'];

const STORAGE_KEY = 'cleanux.appearance';

/** The `data-scheme` value each choice forces, or `null` to follow the system. */
export function schemeFor(appearance: Appearance): 'paper' | 'night' | null {
	if (appearance === 'light') return 'paper';
	if (appearance === 'dark') return 'night';
	return null;
}

export function nextAppearance(appearance: Appearance): Appearance {
	return APPEARANCES[(APPEARANCES.indexOf(appearance) + 1) % APPEARANCES.length];
}

export function readStoredAppearance(): Appearance {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return APPEARANCES.includes(stored as Appearance) ? (stored as Appearance) : 'system';
	} catch {
		return 'system';
	}
}

/** Puts the choice on `<html>`. Exported on its own so `main.ts` can run it before mounting. */
export function applyAppearance(appearance: Appearance, root: HTMLElement = document.documentElement): void {
	const scheme = schemeFor(appearance);
	if (scheme === null) root.removeAttribute('data-scheme');
	else root.setAttribute('data-scheme', scheme);
}

class AppearanceStore {
	current = $state<Appearance>(readStoredAppearance());

	set(appearance: Appearance): void {
		this.current = appearance;
		applyAppearance(appearance);
		try {
			if (appearance === 'system') localStorage.removeItem(STORAGE_KEY);
			else localStorage.setItem(STORAGE_KEY, appearance);
		} catch {
			// Not remembered across a restart, but applied now: nothing worth interrupting over.
		}
	}

	cycle(): void {
		this.set(nextAppearance(this.current));
	}

	/** Re-reads storage. For tests, which share one module instance across cases. */
	reload(): void {
		this.current = readStoredAppearance();
		applyAppearance(this.current);
	}
}

export const appearance = new AppearanceStore();
