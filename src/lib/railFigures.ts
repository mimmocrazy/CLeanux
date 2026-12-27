import { t, tn } from './i18n/index.svelte';
import type { RailFigure } from './NavRail.svelte';
import { formatBytes } from './format';
import { cleanupBytesFor, cleanupPartsFor, updatePartsFor, updatesCountFor } from './homeMetrics';
import type { CleanupReport, ContainerListing, TabId, UpdateReport } from './types';

/**
 * Phase 61B — the live figures beside the rail's rows, from what the shared scan stores
 * already hold. Pure, so the rule is pinned without mounting the shell.
 *
 * A figure is a reason to look: something to free, something to install, something running.
 * So a section shows one only when its scan has run *and* found something. Unscanned is blank
 * (never a guess); scanned-and-empty is blank too, because "0" beside a row is noise that reads
 * as a to-do. The page itself still says "nothing to free" in words.
 */
export interface RailSources {
	cleanup: CleanupReport | null;
	updates: UpdateReport | null;
	docker: ContainerListing | null;
}

export function railFiguresFor({ cleanup, updates, docker }: RailSources): Partial<Record<TabId, RailFigure>> {
	const figures: Partial<Record<TabId, RailFigure>> = {};

	const freeable = cleanupBytesFor(cleanupPartsFor(cleanup));
	if (freeable !== null && freeable > 0) {
		const value = formatBytes(freeable);
		figures.cleaner = { value, label: t('{size} can be freed', { size: value }) };
	}

	const pending = updatesCountFor(updatePartsFor(updates));
	if (pending !== null && pending > 0) {
		figures.updates = {
			value: String(pending),
			label: tn(pending, '{n} update pending', '{n} updates pending')
		};
	}

	if (docker !== null) {
		const running = docker.stacks
			.flatMap((stack) => stack.containers)
			.filter((container) => container.state === 'running').length;
		if (running > 0) {
			figures.docker = {
				value: String(running),
				label: tn(running, '{n} container running', '{n} containers running')
			};
		}
	}

	return figures;
}
