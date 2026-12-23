/**
 * Phase 61B — what the rail shows beside its rows, from the shared scan stores.
 *
 * A figure is a reason to look, so it appears only when a scan has run and found something.
 */
import { describe, expect, it } from 'vitest';

import { railFiguresFor } from '../../src/lib/railFigures';
import type { CleanupReport, ContainerListing, UpdateReport } from '../../src/lib/types';

const none = { cleanup: null, updates: null, docker: null };

const cleanup = (bytes: number[]) =>
	({ cache: bytes.map((size_bytes) => ({ size_bytes })), trash: [], apt_archives: [] }) as unknown as CleanupReport;

const updates = (apt: number, snaps = 0, flatpaks = 0) =>
	({
		apt: Array.from({ length: apt }, () => ({})),
		snaps: Array.from({ length: snaps }, () => ({})),
		flatpaks: Array.from({ length: flatpaks }, () => ({}))
	}) as unknown as UpdateReport;

const docker = (...states: string[]) =>
	({ stacks: [{ project: null, containers: states.map((state) => ({ state })) }], unreadable: 0 }) as unknown as ContainerListing;

describe('railFiguresFor', () => {
	it('is empty when nothing has been scanned', () => {
		expect(railFiguresFor(none)).toEqual({});
	});

	it('says how much the cleanup scan can free', () => {
		const figures = railFiguresFor({ ...none, cleanup: cleanup([1024 * 1024 * 1024 * 3]) });
		expect(figures.cleaner).toEqual({ value: '3.0 GB', label: '3.0 GB can be freed' });
	});

	it('counts pending updates across apt, snap and flatpak', () => {
		expect(railFiguresFor({ ...none, updates: updates(20, 4, 3) }).updates).toEqual({
			value: '27',
			label: '27 updates pending'
		});
	});

	it('uses the singular for one', () => {
		expect(railFiguresFor({ ...none, updates: updates(1) }).updates?.label).toBe('1 update pending');
		expect(railFiguresFor({ ...none, docker: docker('running') }).docker?.label).toBe('1 container running');
	});

	it('counts only running containers', () => {
		expect(railFiguresFor({ ...none, docker: docker('running', 'exited', 'running', 'paused') }).docker).toEqual({
			value: '2',
			label: '2 containers running'
		});
	});

	it('stays blank for a scan that found nothing, rather than showing a zero', () => {
		const figures = railFiguresFor({ cleanup: cleanup([]), updates: updates(0), docker: docker('exited') });
		expect(figures).toEqual({});
	});
});
