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
				else if (!titled || !titled.title.replace(/\s+/g, ' ').includes(text.replace(/\s+/g, ' ').replace(/^(?:[·(]|from\b)\s*|\s*[·)]$/g, ''))) {
					problems.add(`${what} is cut, and nothing gives it whole`);
				}
			} else if (!scrolls && right > width + 1) {
				problems.add(`${what} is ${Math.round(right - width)} px past the edge`);
			}
			if (!cut && !scrolls && !away && !element.closest('[aria-hidden="true"]')) drawn.push({ element, left, right, top, bottom, text });
		}
		/* Text over text. What floats or sticks is meant to pass over the page, so it is left out. */
		const still = drawn.filter(({ element }) => {
			for (let e = element; e && e !== root; e = e.parentElement) {
				if (['sticky', 'fixed'].includes(getComputedStyle(e).position)) return false;
			}
			return true;
		});
		for (let i = 0; i < still.length; i++) {
			for (let j = i + 1; j < Math.min(still.length, i + 60); j++) {
				const a = still[i], b = still[j];
				const over = Math.min(a.right, b.right) - Math.max(a.left, b.left);
				const under = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
				if (over > 3 && under > 5 && a.element !== b.element && !a.element.contains(b.element) && !b.element.contains(a.element)) {
					problems.add(`"${a.text.slice(0, 30)}" and "${b.text.slice(0, 30)}" are drawn over each other`);
				}
			}
		}
	}
	return { width, problems: [...problems] };
}
