/**
 * Phase 61D.3 — queries into the Home "Right now" cards, shared by this phase's tests and by
 * the earlier phases' Home tests that moved to the new anatomy.
 *
 * Each one is `article.instrument[data-metric]`: a head (`.inst-title`, `.hardware`), a
 * `.reading`, a `.plot`, a bar of what it is made of and (Phase 64) one `dl.facts`. Every
 * labelled figure is a `<dt>`/`<dd>` pair, so one lookup by label reaches any of them.
 */

export function text(el: Element | null | undefined): string {
	return el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

export function card(container: HTMLElement, metric: string): HTMLElement | null {
	return container.querySelector<HTMLElement>(`article.instrument[data-metric='${metric}']`);
}

/** The whole card as one line of text. */
export function cardText(container: HTMLElement, metric: string): string {
	return text(card(container, metric));
}

/**
 * The figure an instrument labels `label`, its parts joined with a space ("488 MB of 1.9 GB").
 * A verb in the same cell ("Drop cache…") is not part of the figure.
 * `null` when the instrument carries no such label.
 */
export function figureFor(container: HTMLElement, metric: string, label: string): string | null {
	const terms = card(container, metric)?.querySelectorAll('dt') ?? [];
	for (const dt of terms) {
		if (text(dt) !== label) continue;
		const dd = dt.nextElementSibling;
		if (!dd) return '';
		return Array.from(dd.childNodes)
			.filter((node) => node.nodeName !== 'BUTTON')
			.map((node) => node.textContent ?? '')
			.join(' ')
			.replace(/\s+/g, ' ')
			.replace(/ (?=[°%])/g, '')
			.trim();
	}
	return null;
}

export function hardware(container: HTMLElement, metric: string): string {
	return text(card(container, metric)?.querySelector('.hardware'));
}

export function reading(container: HTMLElement, metric: string): string {
	return text(card(container, metric)?.querySelector('.reading'));
}

/** What memory is made of, in the order the bar draws it. */
export function memoryParts(container: HTMLElement): Record<string, string | null> {
	return Object.fromEntries(['In use', 'Cache', 'Free'].map((part) => [part, figureFor(container, 'memory', part)]));
}
