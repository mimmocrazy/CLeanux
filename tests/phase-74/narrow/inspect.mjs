/**
 * What is wrong with the page as it is drawn now. It runs inside the page (WebDriver sends its
 * source), so it takes nothing from this module.
 */
export function inspect() {
	const NAMES = '.app-name, .unit-name, .row-name, .name, .comm, .primary, .fold-title, .dialog-name';
	const TITLES = 'h1, h2, h3, th, .header, .tab';
	const width = window.innerWidth;
	const problems = new Set();
	const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
	const roots = dialog ? [dialog] : [...document.querySelectorAll('.page-header, .content')];
	const say = (element) =>
		`${element.tagName.toLowerCase()}.${[...element.classList].filter((c) => !c.startsWith('svelte-')).join('.')}`;

	/** Read by a screen reader and not drawn, or not shown at this width on purpose. */
	const unseen = (element) => {
		for (let e = element; e && e !== document.body; e = e.parentElement) {
			const style = getComputedStyle(e);
			if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05) return true;
			if (style.position === 'absolute' && e.offsetWidth <= 1 && e.offsetHeight <= 1) return true;
		}
		return false;
	};

	for (const root of roots) {
		if (!dialog && root.scrollWidth > root.clientWidth + 1 && getComputedStyle(root).overflowX !== 'hidden') {
			problems.add(`${say(root)} scrolls sideways`);
		}
		const drawn = [];
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) {
			const node = walker.currentNode;
			const text = node.textContent.trim();
			const element = node.parentElement;
			if (text === '' || element.closest('svg, option, script, style') || unseen(element)) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
			for (const r of range.getClientRects()) {
				left = Math.min(left, r.left);
				right = Math.max(right, r.right);
				top = Math.min(top, r.top);
				bottom = Math.max(bottom, r.bottom);
			}
			/* Line by line: a sentence on two lines leaves room beside the shorter one. */
			const lines = [...range.getClientRects()];
			const named = element.matches(NAMES) ? element : element.closest(TITLES);
			const what = `${say(named ?? element)} "${text.slice(0, 40)}"`;
			if (left === Infinity || right - left < 1) {
				if (named) problems.add(`${what} has no width left`);
				continue;
			}
			/* What cuts it: the first ancestor that clips and is narrower or shorter than the text. */
			let cut = null;
			let scrolls = false;
			let away = false;
			for (let e = element; e && e !== root.parentElement; e = e.parentElement) {
				const style = getComputedStyle(e);
				if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
				const box = e.getBoundingClientRect();
				/* Further down a list than is showing. */
				if (['auto', 'scroll'].includes(style.overflowY) && (top >= box.bottom - 4 || bottom <= box.top + 4)) away = true;
				const across = right > box.right + 1.5 || left < box.left - 1.5 || (e === element && e.scrollWidth > e.clientWidth + 1);
				if (across) {
					if (['auto', 'scroll'].includes(style.overflowX) || e.classList.contains('tablist')) scrolls = true;
					else cut = e;
					break;
				}
				if (style.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 2) {
					cut = e;
					break;
				}
			}
			if (cut) {
				const titled = element.closest('[title]');
				if (named) problems.add(`${what} is cut`);
				else if (!titled || !titled.title.replace(/\s+/g, ' ').includes(text.replace(/\s+/g, ' ').replace(/^(?:[·(]|(?:from|da)\b)\s*|\s*[·)]$/g, ''))) {
					problems.add(`${what} is cut, and nothing gives it whole`);
				}
			} else if (!scrolls && right > width + 1) {
				problems.add(`${what} is ${Math.round(right - width)} px past the edge`);
			}
			if (!cut && !scrolls && !away && !element.closest('[aria-hidden="true"]')) drawn.push({ element, lines, text });
		}
		/* Text over text. What floats or sticks is meant to pass over the page, so it is only held
		   against what floats with it: a heading's own words can still run into each other. */
		const still = drawn.map((text) => {
			let floats = null;
			for (let e = text.element; e && e !== root && !floats; e = e.parentElement) {
				if (['sticky', 'fixed'].includes(getComputedStyle(e).position)) floats = e;
			}
			return { ...text, floats };
		});
		for (let i = 0; i < still.length; i++) {
			for (let j = i + 1; j < Math.min(still.length, i + 60); j++) {
				const a = still[i], b = still[j];
				if (a.floats !== b.floats) continue;
				const crossed = a.lines.some((p) =>
					b.lines.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 5)
				);
				if (crossed && a.element !== b.element && !a.element.contains(b.element) && !b.element.contains(a.element)) {
					problems.add(`"${a.text.slice(0, 30)}" and "${b.text.slice(0, 30)}" are drawn over each other`);
				}
			}
		}
	}
	/* A column's name over the next column's: each has a background, so the text just stops. */
	for (const cell of document.querySelectorAll('.content th')) {
		const range = document.createRange();
		range.selectNodeContents(cell);
		if (!unseen(cell) && !cell.querySelector('.visually-hidden') && range.getBoundingClientRect().right > cell.getBoundingClientRect().right + 1.5) problems.add(`th "${cell.textContent.trim()}" is wider than its column`);
	}
	/* The strip scrolls, but the tab you are on is one of the things it must show whole. */
	for (const tab of document.querySelectorAll('.tablist [aria-selected="true"]')) {
		const box = tab.getBoundingClientRect(), strip = tab.closest('.tablist').getBoundingClientRect();
		if (box.right > strip.right + 1.5 || box.left < strip.left - 1.5) problems.add(`the open tab "${tab.textContent.trim()}" is not all in sight`);
	}
	/* Every word there is, the ones only a screen reader or a tooltip says included. */
	const texts = new Set();
	const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	while (all.nextNode()) if (!all.currentNode.parentElement.closest('script, style')) texts.add(all.currentNode.textContent.trim().replace(/\s+/g, ' '));
	for (const element of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
		for (const name of ['title', 'aria-label', 'placeholder']) if (element.hasAttribute(name)) texts.add(element.getAttribute(name).trim().replace(/\s+/g, ' '));
	}
	/* And the ones a stylesheet writes. */
	for (const element of document.querySelectorAll('body *')) {
		for (const side of ['::before', '::after']) {
			const written = /"([^"]*[a-z]{2}[^"]*)"/i.exec(getComputedStyle(element, side).content);
			if (written) texts.add(written[1].trim());
		}
	}
	return { width, problems: [...problems], texts: [...texts].filter((text) => /[a-z]/i.test(text)) };
}
