import { it } from './it';

/**
 * Phase 75 — the interface in more than one language.
 *
 * The English sentence written in the component is the key, and English is what it falls back to:
 * a screen reads in its own source, and nothing can show up as `home.scan.title`. The keys are
 * those of the Italian catalogue, so a sentence nobody has translated is a type error, and its
 * `{names}` are part of the type, so a sentence called without one of its figures is another.
 *
 * The choice lives in `localStorage` for the same reason the theme's does: it is read before the
 * first paint, so no screen is ever drawn in one language and then in the other.
 */
export type Language = 'en' | 'it';
export type LanguageChoice = 'system' | Language;
export type Key = keyof typeof it;

export const LANGUAGE_CHOICES: readonly LanguageChoice[] = ['system', 'en', 'it'];

/** The key is also in `index.html`, which sets the page's language before the app is loaded. */
export const LANGUAGE_KEY = 'cleanux.language';

const TAGS: Record<Language, string> = { en: 'en-US', it: 'it-IT' };

/** The desktop's own language when the app speaks it, English when it does not. */
export function systemLanguage(tags: readonly string[] = navigator.languages ?? [navigator.language]): Language {
	return /^it\b/i.test(tags[0] ?? '') ? 'it' : 'en';
}

export function readStoredLanguage(): LanguageChoice {
	try {
		const stored = localStorage.getItem(LANGUAGE_KEY);
		return LANGUAGE_CHOICES.includes(stored as LanguageChoice) ? (stored as LanguageChoice) : 'system';
	} catch {
		return 'system';
	}
}

class Locale {
	choice = $state<LanguageChoice>(readStoredLanguage());
	readonly language: Language = $derived(this.choice === 'system' ? systemLanguage() : this.choice);
	readonly tag: string = $derived(TAGS[this.language]);

	/** Puts the language on `<html>`: hyphenation, quotes and a screen reader's voice follow it. */
	apply(root: HTMLElement = document.documentElement): void {
		root.lang = this.language;
	}

	set(choice: LanguageChoice): void {
		this.choice = choice;
		this.apply();
		try {
			if (choice === 'system') localStorage.removeItem(LANGUAGE_KEY);
			else localStorage.setItem(LANGUAGE_KEY, choice);
		} catch {
			// Not remembered across a restart, but applied now.
		}
	}

	/** Re-reads storage. For tests, which share one module instance across cases. */
	reload(): void {
		this.choice = readStoredLanguage();
		this.apply();
	}
}

export const locale = new Locale();

type Names<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never;
type Values<S extends string> = Record<Names<S>, string | number>;
type Args<S extends string> = [Names<S>] extends [never] ? [] : [Values<S>];

/** The sentences that are complete as they are, with no figure to fill in. */
export type Plain = { [K in Key]: [Names<K>] extends [never] ? K : never }[Key];

/** "1,284" in English, "1.284" in Italian. */
export function number(value: number): string {
	return value.toLocaleString(locale.tag, { useGrouping: true });
}

/** `toFixed` with the language's own decimal mark. */
export function decimals(value: number, digits: number): string {
	const text = value.toFixed(digits);
	return locale.language === 'it' ? text.replace('.', ',') : text;
}

function fill(key: string, values: Record<string, string | number>): string {
	// What follows a bar tells two uses of one English word apart ("Open|verb"). It is never shown.
	const text = locale.language === 'it' ? ((it as Record<string, string>)[key] ?? key) : key;
	return text
		.replace(/\|[a-z ]+$/, '')
		.replace(/\{(\w+)\}/g, (whole, name: string) => {
			const value = values[name];
			if (value === undefined) return whole;
			return typeof value === 'number' ? number(value) : value;
		});
}

/**
 * The sentence in the language in use. A number is written the way that language writes numbers;
 * one that is a name rather than a quantity (a port, a PID) is passed as text.
 */
export function t<K extends Key>(key: K, ...args: Args<K>): string {
	return fill(key, (args[0] ?? {}) as Record<string, string | number>);
}

type CountValues<S extends string> = Omit<Values<S>, 'n'>;
type CountArgs<S extends string> = [Exclude<Names<S>, 'n'>] extends [never] ? [] : [CountValues<S>];

/** The sentence for one or the one for many. `{n}` is the count itself. */
export function tn<A extends Key, B extends Key>(count: number, one: A, many: B, ...args: CountArgs<A | B>): string {
	return fill(count === 1 ? one : many, { n: count, ...(args[0] as Record<string, string | number> | undefined) });
}
