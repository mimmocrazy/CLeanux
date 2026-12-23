// Shared frontend test setup: registers the DOM matchers (toBeInTheDocument and
// friends) and unmounts components between tests, so no test inherits the previous
// one's state.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/svelte';
import { afterEach, beforeEach, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import ToastProvider from '../src/lib/ToastProvider.svelte';
import { toasts } from '../src/lib/toasts.svelte';
import { folds } from '../src/lib/stores/folds.svelte';

// App.svelte mounts Titlebar.svelte unconditionally, which calls the real
// @tauri-apps/api/window at mount time — with no IPC bridge under jsdom, that throws
// for every test that renders App and doesn't itself care about window-control behavior.
// This default keeps those tests unaffected; tests/phase-13/Titlebar.test.ts and
// tests/phase-13/App.test.ts declare their own vi.mock for this module, which takes
// precedence over this one within those files.
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

// jsdom has no Web Animations API. Svelte's built-in transitions (svelte/transition,
// used by ConfirmDialogShell) call element.animate() under the hood and wait on both
// the returned animation's 'finish' event and its `.finished` promise, so a stub that
// only satisfies one of those leaves outro transitions (and the DOM removal that
// follows them) hanging forever in tests. This stub finishes on the next microtask via
// both paths.
if (typeof Element !== 'undefined' && !Element.prototype.animate) {
	class FakeAnimation extends EventTarget {
		playState: string = 'running';
		currentTime = 0;
		effect: unknown = null;
		onfinish: ((this: unknown, ev: Event) => void) | null = null;
		oncancel: ((this: unknown, ev: Event) => void) | null = null;
		finished: Promise<FakeAnimation>;
		ready: Promise<FakeAnimation>;
		private resolveFinished!: (value: FakeAnimation) => void;

		constructor() {
			super();
			this.finished = new Promise((resolve) => {
				this.resolveFinished = resolve;
			});
			this.ready = Promise.resolve(this);
			queueMicrotask(() => this.finish());
		}

		finish() {
			this.playState = 'finished';
			const event = new Event('finish');
			this.dispatchEvent(event);
			this.onfinish?.call(this, event);
			this.resolveFinished(this);
		}

		cancel() {
			this.playState = 'idle';
			const event = new Event('cancel');
			this.dispatchEvent(event);
			this.oncancel?.call(this, event);
		}

		pause() {}
		play() {}
		reverse() {}
		updatePlaybackRate() {}
	}

	Element.prototype.animate = function () {
		return new FakeAnimation() as unknown as Animation;
	};
	// `animate:flip` asks for these when a list changes order.
	Element.prototype.getAnimations = () => [];
}

// jsdom does not implement window.matchMedia at all — it is one of the standard gaps, not a
// stub returning something unhelpful. Svelte's own `MediaQuery` (svelte/reactivity) calls it in
// its constructor, so a component that reads a media query in JS throws on render for every
// test that touches it (Phase 39C's NavRail is the first). This default reports "no match",
// which is the wide-window, everything-expanded state and therefore the state the pre-39C suite
// was already written against; a test that wants the other side of a breakpoint overrides it for
// its own file with vi.stubGlobal('matchMedia', …) — see tests/phase-39c/NavRailCollapse.test.ts.
// Listener registration is real (a Set, so add/remove balance) but nothing ever dispatches:
// jsdom has no viewport to resize, so a change event could only ever be one a test faked.
if (typeof window !== 'undefined' && !window.matchMedia) {
	window.matchMedia = (query: string): MediaQueryList => {
		const listeners = new Set<EventListenerOrEventListenerObject>();
		return {
			matches: false,
			media: query,
			onchange: null,
			addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
				listeners.add(listener);
			},
			removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
				listeners.delete(listener);
			},
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false
		} as unknown as MediaQueryList;
	};
}

// jsdom implements no scrollIntoView either — there is no layout behind it to scroll. Phase 39D
// has InnerTabs keep the selected segment inside PageHeader's new horizontal scroll strip, which
// means every test that renders a view with sub-tabs would otherwise throw on the first thumb
// measurement. A no-op is the honest stub: jsdom would have nothing to scroll in any case, and a
// test that wants to observe the call spies on this prototype method — see
// tests/phase-39d/InnerTabsOverflow.test.ts.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
	Element.prototype.scrollIntoView = function () {};
}

let toastApp: ReturnType<typeof mount> | null = null;
let toastContainer: HTMLElement | null = null;

beforeEach(() => {
	toasts.toasts = [];
	toastContainer = document.createElement('div');
	document.body.appendChild(toastContainer);
	toastApp = mount(ToastProvider, { target: toastContainer });
});

afterEach(() => {
	cleanup();
	folds.reset();
	if (toastApp) {
		unmount(toastApp);
		toastApp = null;
	}
	if (toastContainer) {
		toastContainer.remove();
		toastContainer = null;
	}
});
