import type { ProcessListing } from '../types';
import { keep, readingOf, type Reading } from '../viz/flow';

/**
 * Phase 64 — the last two minutes of the Applications list, one entry per listing that arrived.
 *
 * Nothing is asked for on its behalf: it only remembers what `processRefresh` already read. It
 * outlives the screen, so coming back shows what was read before, with a break in between for the
 * time nobody was looking.
 */
class AppHistory {
	readings = $state.raw<readonly Reading[]>([]);

	add(listing: ProcessListing, at: number): void {
		this.readings = keep([...this.readings, readingOf(listing, at)]);
	}

	/** For tests: the store is a module singleton. */
	clear(): void {
		this.readings = [];
	}
}

export const appHistory = new AppHistory();
