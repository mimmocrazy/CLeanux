/**
 * Phase 70: a long list drawn a few rows per frame, the ones on screen first.
 *
 * Drawing every row at once holds the window still for as long as it takes, just when somebody has
 * asked for the screen. The rows below the fold can arrive over the next frames without anyone
 * seeing it. Nothing is left out: the list is whole within a fraction of a second.
 *
 * Call it while a component is being set up. `room` is how many rows may be drawn now; it only
 * grows, so a list that is refreshed or filtered never draws in steps what it had already drawn.
 */
export function gradual(total: () => number, first = 16, step = 12): { readonly room: number } {
	let room = $state(first);

	$effect(() => {
		if (room >= total()) return;
		const frame = requestAnimationFrame(() => (room += step));
		return () => cancelAnimationFrame(frame);
	});

	return {
		get room() {
			return room;
		}
	};
}
