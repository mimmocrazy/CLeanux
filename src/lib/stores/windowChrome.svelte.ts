import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Whether the window is maximised — and the one place that fact is tracked.
 *
 * Phase 39B. Two things need it now and they need to agree: `Titlebar` picks the maximise or the
 * restore icon from it, and the whole window's shape reads it — `--window-inset` and
 * `--window-radius` collapse to zero when maximised, and the resize handles stop rendering,
 * because a maximised window is flush to the screen edges and the window manager will not
 * resize it anyway.
 *
 * Before this phase `Titlebar` owned a private `onResized` listener for its icon. A second
 * listener for the same fact is a second chance for the two to disagree — one of them updating a
 * frame later than the other means a rounded corner over a maximised window, which looks like a
 * rendering bug rather than a race. So there is one listener, here.
 *
 * The flag is also mirrored onto `<html>` as `data-window-maximized`, which is what `app.css`
 * matches to zero the two tokens. `<html>` rather than `<body>`: `#boot-fallback` in `index.html`
 * is a sibling of `#app`, and it has to be covered too.
 *
 * Every Tauri call here is guarded. `getCurrentWindow()` throws outside a Tauri window — the test
 * environment, a browser — and none of this is worth failing a render over: the flag stays
 * `false`, which is the shape the app has when nothing says otherwise.
 */
class WindowChrome {
	/** `true` while the window is maximised. Starts `false` until the first read comes back. */
	maximized = $state(false);

	/** Reads the real state and republishes it, both to Svelte and to `<html>`. */
	async refresh(): Promise<void> {
		try {
			this.apply(await getCurrentWindow().isMaximized());
		} catch {
			// No window to ask. See the class comment.
		}
	}

	/** Toggles, then re-reads rather than assuming: the request can be refused. */
	async toggleMaximize(): Promise<void> {
		try {
			await getCurrentWindow().toggleMaximize();
		} catch {
			// See the class comment.
		}
		await this.refresh();
	}

	/**
	 * Starts watching, and returns the function that stops.
	 *
	 * `onResized` rather than a dedicated maximise event, because there isn't one: maximising and
	 * restoring both resize the window, and this also catches the cases our own button never sees
	 * — a tiling window manager shortcut, a double-click on the drag region, the compositor
	 * restoring a session.
	 */
	watch(): () => void {
		let unlisten: (() => void) | null = null;
		let stopped = false;

		void (async () => {
			await this.refresh();
			try {
				const off = await getCurrentWindow().onResized(() => void this.refresh());
				// `stop()` may have run while the listener was still being registered.
				if (stopped) off();
				else unlisten = off;
			} catch {
				// See the class comment.
			}
		})();

		return () => {
			stopped = true;
			unlisten?.();
			unlisten = null;
		};
	}

	private apply(value: boolean): void {
		this.maximized = value;

		if (typeof document === 'undefined') return;
		document.documentElement.dataset.windowMaximized = String(value);
	}
}

export const windowChrome = new WindowChrome();
