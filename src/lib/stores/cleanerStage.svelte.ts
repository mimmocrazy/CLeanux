/**
 * Phase 64 — what the Cleaner's list and the slab above it say to each other.
 *
 * The list owns the selection. It writes the ids it holds here, and offers a way to toggle one;
 * the slab lifts those pieces and calls back when a person presses one. `hot` is whichever row or
 * piece the pointer is on, so both light up together.
 */
class CleanerStage {
	selected = $state.raw<ReadonlySet<string>>(new Set());
	hot = $state<string | null>(null);
	/** Set while a list is on screen. Without one the slab is a picture, not a control. */
	toggle = $state.raw<((ids: string[]) => void) | null>(null);
}

export const cleanerStage = new CleanerStage();
