<script module lang="ts">
	import type { AppTone } from './viz/appTone';

	// Which applications had a band, and in what colour, when this screen was last open: coming
	// back must not repaint two minutes of picture that is still in memory.
	let lastNamed: readonly string[] = [];
	let lastTones: ReadonlyMap<string, AppTone> = new Map();
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { tick, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import type {
		AppGroup,
		GroupedProcess,
		ProcessListing,
		ProcessMetrics,
		SortColumn
	} from './types';
	import { formatCpu, formatMemory, formatOrigin, formatRate } from './format';
	import AppFlow from './AppFlow.svelte';
	import AppIcon from './AppIcon.svelte';
	import FootnoteBand, { type Footnote } from './FootnoteBand.svelte';
	import { gradual } from './gradual.svelte';
	import { keyed } from './keyed';
	import { heldOrder } from './heldOrder';
	import { loadTier } from './load';
	import { reducedMotion } from './spring';
	import TerminateDialog from './TerminateDialog.svelte';
	import { assignTones, iconHue } from './viz/appTone';
	import { namedApps, type FlowMetric, type Reading } from './viz/flow';

	interface Props {
		listing: ProcessListing;
		search: string;
		sortColumn: SortColumn;
		sortDescending: boolean;
		showSystem: boolean;
		/** Per-application correction to `is_system`, keyed by `AppGroup.key`. */
		systemOverrides: Record<string, boolean>;
		onSort: (column: SortColumn) => void;
		onShowSystemChange: (show: boolean) => void;
		/**
		 * Corrects the built-in `is_system` heuristic for one application. `null` clears the
		 * correction rather than pinning it, so an override does not outlive the disagreement
		 * that caused it.
		 */
		onToggleSystemOverride: (key: string, override: boolean | null) => void;
		/** Called once the user has confirmed. The list never terminates anything on its own. */
		onTerminate: (targets: GroupedProcess[], force: boolean) => void;
		/** Lets the parent pause automatic refreshing while a decision is pending. */
		onDialogOpenChange?: (open: boolean) => void;
		/**
		 * Disk I/O, when it has been measured.
		 *
		 * Optional because it is a separate command with a separate cost: the list is
		 * complete without it and shows a dash, which is the same thing it shows for a
		 * process the kernel refused to measure.
		 */
		metrics?: ProcessMetrics | null;
		/**
		 * One row per application (the default), or one row per process. Phase 61C — the
		 * "Group by app" switch in the filter bar. Grouping is how this screen reads a desktop;
		 * the flat list is how a pid copied from a terminal is found and compared.
		 */
		grouped?: boolean;
		/** What was read in the last two minutes, for the picture above the table. */
		readings?: readonly Reading[];
		/** Seconds between automatic readings; 0 when they are off. */
		every?: number;
		onEvery?: (seconds: number) => void;
	}

	const {
		listing,
		search,
		sortColumn,
		sortDescending,
		showSystem,
		systemOverrides,
		onSort,
		onShowSystemChange,
		onToggleSystemOverride,
		onTerminate,
		onDialogOpenChange,
		metrics = null,
		grouped = true,
		readings = [],
		every = 0,
		onEvery
	}: Props = $props();

	interface Row {
		group: AppGroup;
		process: GroupedProcess;
	}

	let expanded = $state(new Set<string>());
	let pending = $state<{ group: AppGroup; targets: GroupedProcess[]; force: boolean } | null>(null);
	/** The row whose overflow menu is open, by row id; one at a time. */
	let menuFor = $state<string | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	let menuTrigger: HTMLButtonElement | null = null;

	/**
	 * Phase 61C, the mockup's order: CPU leads, because "what is busy now" is the question this
	 * screen is opened with. Disk I/O is a column but not a sort key — on a typical machine three
	 * quarters of processes cannot be measured, and ordering by a column that is mostly dashes
	 * would rank by permission rather than by activity. Started is no longer a column (the
	 * preference can still sort by it); the process count is.
	 */
	const SORTABLE: { id: SortColumn; label: string }[] = [
		{ id: 'cpu', label: 'CPU' },
		{ id: 'memory', label: t('Memory') }
	];

	/**
	 * How much of the machine the I/O column actually covers.
	 *
	 * `/proc/<pid>/io` is denied for processes this user does not own — on a typical desktop
	 * that is roughly three quarters of them. A column of dashes with no explanation reads as a
	 * broken feature and a column of zeroes would read as an idle machine, so the sentence is
	 * always in the notes under the table, never only in a tooltip.
	 */
	const ioCoverage = $derived(
		metrics === null
			? t('Disk I/O has not been measured yet.')
			: !metrics.has_io_baseline
				? t('Disk I/O appears after the next refresh: a rate only exists between two readings.')
				: t('Disk I/O measured for {n} of {total} processes — the kernel denies the rest to this user.', {
						n: metrics.processes_measured,
						total: metrics.processes_total
					})
	);

	/**
	 * The group's total disk I/O, and whether every process in it could be measured.
	 *
	 * A total assembled from half the processes is not the application's I/O, so the partial
	 * case is marked rather than presented as complete — and a group where nothing could be
	 * read has no total at all, only a dash.
	 */
	function groupIo(group: AppGroup): { rate: number | null; partial: boolean } {
		if (!metrics) return { rate: null, partial: false };

		const measured = group.processes.filter((process) => metrics.io[process.pid] !== undefined);
		if (measured.length === 0) return { rate: null, partial: false };

		const rate = measured.reduce((sum, process) => {
			const io = metrics.io[process.pid];
			return sum + io.read_bytes_per_second + io.write_bytes_per_second;
		}, 0);

		return { rate, partial: measured.length < group.processes.length };
	}

	function ioTitle(group: AppGroup): string {
		const io = groupIo(group);
		if (io.rate === null) {
			return t('Not measured: the kernel does not let this user read /proc/<pid>/io for these processes');
		}
		return io.partial
			? t('Partial: only some processes in this application could be measured')
			: t('Bytes reaching the disk, read and written');
	}

	/** One process's total disk I/O, or null when the kernel would not say. */
	function processIo(pid: number): number | null {
		const io = metrics?.io[pid];
		return io ? io.read_bytes_per_second + io.write_bytes_per_second : null;
	}

	function processMatches(process: GroupedProcess, needle: string): boolean {
		return (
			String(process.pid).includes(needle) ||
			(process.exe ?? '').toLowerCase().includes(needle) ||
			process.label.toLowerCase().includes(needle)
		);
	}

	function matches(group: AppGroup, query: string): boolean {
		if (!query) return true;
		const needle = query.toLowerCase();

		if (group.name.toLowerCase().includes(needle)) return true;
		// Searching by PID is the lookup that turns a number from a terminal into an
		// application, which is a large part of why this screen is worth opening.
		return group.processes.some((process) => processMatches(process, needle));
	}

	function directed(result: number): number {
		return sortDescending ? -result : result;
	}

	function compare(a: AppGroup, b: AppGroup): number {
		let result = 0;
		switch (sortColumn) {
			case 'name':
				result = a.name.localeCompare(b.name);
				break;
			case 'cpu':
				result = (a.cpu_percent ?? -1) - (b.cpu_percent ?? -1);
				break;
			case 'memory':
				result = a.memory_kilobytes - b.memory_kilobytes;
				break;
			case 'started':
				result = a.started_ticks - b.started_ticks;
				break;
		}
		result = directed(result);

		// A total order, always. Ties broken on a stable key so automatic refreshing cannot
		// make equal rows swap places under the pointer while someone is aiming at "Quit".
		return result !== 0 ? result : a.key.localeCompare(b.key);
	}

	function compareRows(a: Row, b: Row): number {
		let result = 0;
		switch (sortColumn) {
			case 'name':
				result = a.process.label.localeCompare(b.process.label);
				break;
			case 'cpu':
				result = (a.process.cpu_percent ?? -1) - (b.process.cpu_percent ?? -1);
				break;
			case 'memory':
				result = a.process.memory_kilobytes - b.process.memory_kilobytes;
				break;
			case 'started':
				result = a.process.start_time - b.process.start_time;
				break;
		}
		result = directed(result);
		// The pid is unique within one listing, so it is the stable tie-break here.
		return result !== 0 ? result : a.process.pid - b.process.pid;
	}

	/** The heuristic's verdict, corrected by whatever the user has overridden it to. */
	function isEffectivelySystem(group: AppGroup): boolean {
		return systemOverrides[group.key] ?? group.is_system;
	}

	/**
	 * Moves an application to the other list. Once the toggle lands back on what the
	 * heuristic already says, the override is cleared rather than kept — so the map only
	 * ever holds genuine disagreements, not every app anyone ever clicked.
	 */
	function toggleSystemOverride(group: AppGroup) {
		const next = !isEffectivelySystem(group);
		onToggleSystemOverride(group.key, next === group.is_system ? null : next);
	}

	/** Rows keep their places while the pointer, the keyboard or an open menu is on one of them. */
	let pointerOn = $state(false);
	let focusOn = $state(false);
	const holding = $derived(pointerOn || focusOn || menuFor !== null);
	const sorting = $derived(`${sortColumn} ${sortDescending}`);
	const inPlace = {
		user: heldOrder((group: AppGroup) => group.key),
		system: heldOrder((group: AppGroup) => group.key),
		userRows: heldOrder((row: Row) => row.process.pid),
		systemRows: heldOrder((row: Row) => row.process.pid)
	};

	const visible = $derived(listing.groups.filter((group) => matches(group, search)));
	// Copied before sorting: sort() mutates, and mutating a derived array would reorder
	// the listing the caller still holds.
	const userGroups = $derived(inPlace.user([...visible.filter((g) => !isEffectivelySystem(g))].sort(compare), holding, sorting));
	const systemGroups = $derived(inPlace.system([...visible.filter((g) => isEffectivelySystem(g))].sort(compare), holding, sorting));

	/** The flat list: every process of every visible group, filtered to the ones the search names. */
	function rowsOf(groups: AppGroup[]): Row[] {
		const needle = search.toLowerCase();
		return groups
			.flatMap((group) => {
				// A search that matched the application name keeps all its processes; one that
				// matched a pid or a path keeps only the processes it actually matched.
				const all = !needle || group.name.toLowerCase().includes(needle);
				return group.processes
					.filter((process) => all || processMatches(process, needle))
					.map((process) => ({ group, process }));
			})
			.sort(compareRows);
	}

	const userRows = $derived(grouped ? [] : inPlace.userRows(rowsOf(userGroups), holding, sorting));
	const systemRows = $derived(grouped ? [] : inPlace.systemRows(rowsOf(systemGroups), holding, sorting));

	/** Below the fold the rows arrive over the next frames, the system's after the user's. */
	const list = gradual(() => (grouped ? userGroups.length : userRows.length) + (showSystem ? systemCount : 0));
	const drawn = $derived.by(() => {
		const left = Math.max(0, list.room - (grouped ? userGroups.length : userRows.length));
		return {
			user: userGroups.slice(0, grouped ? list.room : 0),
			userRows: userRows.slice(0, list.room),
			system: showSystem && grouped ? systemGroups.slice(0, left) : [],
			systemRows: showSystem ? systemRows.slice(0, left) : []
		};
	});

	const systemCount = $derived(grouped ? systemGroups.length : systemRows.length);
	/** Name, the figures, and the actions column — the system band spans all of them. */
	const columnCount = 6;

	/**
	 * A group of exactly one process has nothing an expanded row would say that the group row
	 * does not already say — its figures *are* that one process's figures. Expanding it would
	 * repeat the same line under itself, so it is not offered at all (Phase 30).
	 */
	function isExpandable(group: AppGroup): boolean {
		return group.processes.length > 1;
	}

	function toggle(group: AppGroup) {
		if (!isExpandable(group)) return;
		const next = new Set(expanded);
		if (next.has(group.key)) {
			next.delete(group.key);
		} else {
			next.add(group.key);
		}
		expanded = next;
	}

	function ask(group: AppGroup, targets: GroupedProcess[], force = false) {
		closeMenu(false);
		pending = { group, targets, force };
		onDialogOpenChange?.(true);
	}

	function dismiss() {
		pending = null;
		onDialogOpenChange?.(false);
	}

	function confirm(force: boolean) {
		if (!pending) return;
		const targets = pending.targets;
		dismiss();
		onTerminate(targets, force);
	}

	/**
	 * A share of the whole machine. A process at 40% of total RAM is a real load reading; 40% of
	 * whatever the largest visible app happens to be today would not be — which is also why the
	 * meters beside the figures are scaled to the machine, never to the busiest row.
	 */
	function memoryPercent(kilobytes: number): number | null {
		const total = listing.system?.memory_total_kilobytes;
		return total ? (kilobytes / total) * 100 : null;
	}

	/**
	 * The one alarm the figures carry: a reading at or past the shared 85% boundary turns
	 * `--load-critical`; everything below it carries no inline colour at all, so Svelte drops
	 * the binding and the figure keeps its own class's ink.
	 */
	function alarmColor(percent: number | null | undefined): string | undefined {
		return loadTier(percent) === 'critical' ? 'var(--load-critical)' : undefined;
	}

	/** A meter's fill, or null when the reading is unknown — an empty track would read as zero. */
	function meterWidth(percent: number | null | undefined): string | null {
		if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
		return `${Math.min(100, Math.max(0, percent))}%`;
	}

	function sortState(column: SortColumn): 'ascending' | 'descending' | undefined {
		if (sortColumn !== column) return undefined;
		return sortDescending ? 'descending' : 'ascending';
	}

	async function openMenu(id: string, trigger: HTMLButtonElement) {
		if (menuFor === id) {
			closeMenu(true);
			return;
		}
		menuFor = id;
		menuTrigger = trigger;
		await tick();
		menuEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
	}

	function closeMenu(restoreFocus: boolean) {
		if (menuFor === null) return;
		menuFor = null;
		if (restoreFocus) menuTrigger?.focus();
		menuTrigger = null;
	}

	function menuKeydown(event: KeyboardEvent) {
		const items = [...(menuEl?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
		const index = items.indexOf(document.activeElement as HTMLElement);
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const step = event.key === 'ArrowDown' ? 1 : -1;
			items[(index + step + items.length) % items.length]?.focus();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			closeMenu(true);
		} else if (event.key === 'Tab') {
			closeMenu(false);
		}
	}

	/** The picture answers the question the table is sorted by. */
	let metric = $state<FlowMetric>(untrack(() => (sortColumn === 'memory' ? 'memory' : 'cpu')));
	$effect(() => {
		if (sortColumn === 'cpu' || sortColumn === 'memory') metric = sortColumn;
	});

	function setMetric(next: FlowMetric) {
		if (next === metric) return;
		metric = next;
		// A list ordered by name stays by name: only the two figures follow each other.
		if (sortColumn === 'cpu' || sortColumn === 'memory') onSort(next);
	}

	/** The application under the pointer, in the picture or in the table. */
	let hot = $state<string | null>(null);

	const named = $derived.by(() => (lastNamed = namedApps(readings, (key, app) => systemOverrides[key] ?? app.system, lastNamed)));
	const hues = new SvelteMap<string, number | null>();
	$effect(() => {
		for (const key of named) {
			if (untrack(() => hues.has(key))) continue;
			const src = listing.groups.find((group) => group.key === key)?.icon_data_uri;
			if (src) void iconHue(src).then((hue) => hues.set(key, hue));
			else hues.set(key, null);
		}
	});
	// Given out together once every icon has been looked at: whoever answered first would
	// otherwise take the colour that belongs to another one.
	const tones = $derived.by(() => {
		if (named.every((key) => hues.has(key))) lastTones = assignTones(named, hues, lastTones);
		return lastTones;
	});
	const toneVar = (key: string) => (tones.has(key) ? `var(--flow-${tones.get(key)})` : undefined);

	/**
	 * Rows travel to their new place instead of appearing there. The cells move, not the row: a
	 * transform on a table row is not painted by every engine.
	 */
	let table = $state<HTMLTableElement | null>(null);
	const layout = $derived(
		[...drawn.user, ...drawn.system].map((g) => `${g.key}${expanded.has(g.key) ? '+' : ''}`).join('\n') +
			[...drawn.userRows, ...drawn.systemRows].map((row) => row.process.pid).join(' ')
	);
	let places = new Map<string, number>();
	/** Rows that were allowed the last time: more of them is the list still being drawn, not a move. */
	let allowed = 0;
	const rowsNow = () => [...(table?.querySelectorAll<HTMLTableRowElement>('tr[data-row]') ?? [])];

	$effect.pre(() => {
		void layout;
		places = new Map(rowsNow().map((row) => [row.dataset.row!, row.offsetTop]));
	});

	$effect(() => {
		void layout;
		const growing = list.room !== allowed;
		allowed = list.room;
		if (places.size === 0 || growing || reducedMotion()) return;
		for (const row of rowsNow()) {
			if (!row.animate) return;
			const before = places.get(row.dataset.row!);
			const by = before === undefined ? -10 : before - row.offsetTop;
			if (by === 0) continue;
			// Every cell that moves is a layer of its own: only for rows that can be seen moving.
			const { top, bottom } = row.getBoundingClientRect();
			if (Math.min(top, top + by) > window.innerHeight || Math.max(bottom, bottom + by) < 0) continue;
			const from = { transform: `translateY(${by}px)`, ...(before === undefined && { opacity: 0 }) };
			for (const cell of row.cells) cell.animate([from, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.9,.25,1)' });
		}
	});

	const footnotes = $derived.by(() => {
		const notes: Footnote[] = [
			{
				mark: '1',
				text: `${ioCoverage} ${t('It counts bytes that actually reached the disk, so a file served from the page cache does not appear.')}`
			}
		];
		const shown = [...userGroups, ...(showSystem ? systemGroups : [])];
		if (shown.some((group) => group.cpu_percent === null)) {
			notes.push({
				mark: '—',
				text: t('CPU usage appears after the next refresh — it can only be measured as a change between two readings.')
			});
		}
		if (shown.some((group) => !group.memory_exact)) {
			notes.push({
				mark: '≈',
				text: t('A memory total marked this way is approximate: those processes belong to another user, where the kernel only reports a figure that counts shared memory more than once.')
			});
		}
		if (shown.some((group) => groupIo(group).partial)) {
			notes.push({
				mark: '*',
				text: t('A Disk I/O total marked this way covers only the processes the kernel let this user measure, not the whole application.')
			});
		}
		return notes;
	});

	/** On a narrow window the last two columns are this line under the name (Phase 74). */
	const under = (what: string, rate: number | null, partial = false) =>
		rate === null ? what : `${what} · ${formatRate(rate)}${partial ? '*' : ''}`;
</script>

{#snippet reading(key: string, percent: number | null | undefined, figure: string, kind: 'cpu' | 'memory')}
	<span class="reading" style:--tone={toneVar(key)}>
		{#if meterWidth(percent) !== null}
			<span class="meter" aria-hidden="true"><span style:width={meterWidth(percent)}></span></span>
		{:else}
			<span class="meter blank" aria-hidden="true"></span>
		{/if}
		<span class="figure {kind}" style:color={alarmColor(percent)}>{figure}</span>
	</span>
{/snippet}

{#snippet overflow(id: string, label: string, items: import('svelte').Snippet)}
	<span class="menu-anchor">
		<button
			type="button"
			class="btn btn-sm btn-icon btn-ghost"
			aria-label={t('More for {name}', { name: label })}
			aria-haspopup="menu"
			aria-expanded={menuFor === id}
			onclick={(event) => openMenu(id, event.currentTarget)}
		>
			<Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" />
		</button>
		{#if menuFor === id}
			<div class="menu overlay" role="menu" aria-label={t('More for {name}', { name: label })} tabindex="-1" bind:this={menuEl} onkeydown={menuKeydown}>
				{@render items()}
			</div>
		{/if}
	</span>
{/snippet}

{#snippet groupRows(groups: AppGroup[])}
	{#each keyed(groups, (group) => group.key) as { key, item: group } (key)}
		{@const io = groupIo(group)}
		{@const open = expanded.has(group.key)}
		<tr
			class="group"
			class:menu-open={menuFor === group.key}
			class:hot={hot === group.key}
			data-row={group.key}
			onpointerenter={() => (hot = group.key)}
			onpointerleave={() => (hot = null)}
		>
			<td class="name-cell">
				<span class="name">
					{#if isExpandable(group)}
						<button
							type="button"
							class="disclose"
							class:open
							aria-label={open
								? t('Hide the {n} processes of {name}', { n: group.processes.length, name: group.name })
								: t('Show the {n} processes of {name}', { n: group.processes.length, name: group.name })}
							aria-expanded={open}
							onclick={() => toggle(group)}
						>
							<ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
						</button>
					{:else}
						<span class="disclose-space" aria-hidden="true"></span>
					{/if}
					<AppIcon src={group.icon_data_uri} name={group.name} colorKey={group.key} size={32} />
					<span class="who">
						<span class="app-name">{group.name}</span>
						<span class="under">{under(plural(group.processes.length, 'process', 'processes'), io.rate, io.partial)}</span>
					</span>
					<span class="origin">{formatOrigin(group.origin)}</span>
				</span>
			</td>
			<td class="num">{@render reading(group.key, group.cpu_percent, formatCpu(group.cpu_percent), 'cpu')}</td>
			<td
				class="num"
				title={group.memory_exact
					? t('Proportional set size: shared memory counted once')
					: t('Approximate: some processes could only be measured by RSS, which counts shared memory more than once')}
			>
				{@render reading(
					group.key,
					memoryPercent(group.memory_kilobytes),
					`${formatMemory(group.memory_kilobytes)}${group.memory_exact ? '' : ' ≈'}`,
					'memory'
				)}
			</td>
			<td class="num io" title={ioTitle(group)}>
				<span class="figure" class:unknown={io.rate === null}
					>{formatRate(io.rate)}{#if io.partial}<span class="mark">*</span>{/if}</span
				>
			</td>
			<td class="num"><span class="figure">{group.processes.length}</span></td>
			<td class="actions">
				<span class="row-verbs">
					<button type="button" class="btn btn-sm btn-ghost" onclick={() => ask(group, group.processes)}>{t('Quit')}</button>
					{#snippet groupItems()}
						{#if isExpandable(group)}
							<button type="button" role="menuitem" onclick={() => { toggle(group); closeMenu(true); }}>
								{open ? t('Hide processes') : t('Show processes')}
							</button>
						{/if}
						<button
							type="button"
							role="menuitem"
							aria-label={isEffectivelySystem(group)
								? t('Move {name} to the main Applications list', { name: group.name })
								: t('Move {name} to the system list', { name: group.name })}
							onclick={() => { toggleSystemOverride(group); closeMenu(true); }}
						>
							{isEffectivelySystem(group) ? t('Move to the main list') : t('Move to the system list')}
						</button>
						<button type="button" role="menuitem" onclick={() => ask(group, group.processes, true)}>
							{t('Force quit…')}
						</button>
					{/snippet}
					{@render overflow(group.key, group.name, groupItems)}
				</span>
			</td>
		</tr>

		{#if isExpandable(group) && open}
			{#each keyed(group.processes, (process) => process.pid) as { key, item: process } (key)}
				<tr class="process" data-row="pid:{process.pid}">
					<td class="name-cell">
						<span class="name nested">
							<span class="pid">{process.pid}</span>
							<span class="app-name">{process.label}</span>
						</span>
					</td>
					<td class="num"><span class="figure cpu" style:color={alarmColor(process.cpu_percent)}>{formatCpu(process.cpu_percent)}</span></td>
					<td class="num"
						><span class="figure memory" style:color={alarmColor(memoryPercent(process.memory_kilobytes))}
							>{formatMemory(process.memory_kilobytes)}</span
						></td
					>
					<td class="num io"
						><span class="figure" class:unknown={processIo(process.pid) === null}>{formatRate(processIo(process.pid))}</span></td
					>
					<td class="num"></td>
					<td class="actions">
						<span class="row-verbs">
							<button type="button" class="btn btn-sm btn-ghost" onclick={() => ask(group, [process])}>{t('Quit')}</button>
						</span>
					</td>
				</tr>
			{/each}
		{/if}
	{/each}
{/snippet}

{#snippet processRows(rows: Row[])}
	{#each keyed(rows, (row) => row.process.pid) as { key, item: { group, process } } (key)}
		{@const id = `pid:${process.pid}`}
		<tr
			class="group"
			class:menu-open={menuFor === id}
			data-row={id}
			onpointerenter={() => (hot = group.key)}
			onpointerleave={() => (hot = null)}
		>
			<td class="name-cell">
				<span class="name">
					<AppIcon src={group.icon_data_uri} name={group.name} colorKey={group.key} size={32} />
					<span class="who">
						<span class="app-name">{process.label}</span>
						<span class="under">{under(`PID ${process.pid}`, processIo(process.pid))}</span>
					</span>
					{#if process.label.toLowerCase() !== group.name.toLowerCase()}
						<span class="origin">{group.name}</span>
					{/if}
				</span>
			</td>
			<td class="num">{@render reading(group.key, process.cpu_percent, formatCpu(process.cpu_percent), 'cpu')}</td>
			<td class="num" title={process.memory_exact ? undefined : t('Approximate: measured by RSS')}>
				{@render reading(
					group.key,
					memoryPercent(process.memory_kilobytes),
					`${formatMemory(process.memory_kilobytes)}${process.memory_exact ? '' : ' ≈'}`,
					'memory'
				)}
			</td>
			<td class="num io">
				<span class="figure" class:unknown={processIo(process.pid) === null}>{formatRate(processIo(process.pid))}</span>
			</td>
			<td class="num"><span class="pid">{process.pid}</span></td>
			<td class="actions">
				<span class="row-verbs">
					<button type="button" class="btn btn-sm btn-ghost" onclick={() => ask(group, [process])}>{t('Quit')}</button>
					{#snippet processItems()}
						<button
							type="button"
							role="menuitem"
							aria-label={isEffectivelySystem(group)
								? t('Move {name} to the main Applications list', { name: group.name })
								: t('Move {name} to the system list', { name: group.name })}
							onclick={() => { toggleSystemOverride(group); closeMenu(true); }}
						>
							{isEffectivelySystem(group)
								? t('Move {name} to the main list', { name: group.name })
								: t('Move {name} to the system list', { name: group.name })}
						</button>
						<button type="button" role="menuitem" onclick={() => ask(group, [process], true)}>{t('Force quit…')}</button>
					{/snippet}
					{@render overflow(id, `${process.label} (${process.pid})`, processItems)}
				</span>
			</td>
		</tr>
	{/each}
{/snippet}

<svelte:window
	onpointerdown={(event) => {
		if (menuFor === null) return;
		const target = event.target as Node;
		if (!menuEl?.contains(target) && !menuTrigger?.contains(target)) closeMenu(false);
	}}
/>

<section class="running">
	{#if readings.length > 0}
		<AppFlow {readings} {named} {tones} {metric} onMetric={setMetric} {every} {onEvery} {hot} onHot={(key) => (hot = key)} />
	{/if}

	<div class="table">
		<table
			class="list"
			bind:this={table}
			onpointerover={(event) => (pointerOn = (event.target as Element).closest('tbody') !== null)}
			onpointerleave={() => (pointerOn = false)}
			onfocusin={(event) => (focusOn = (event.target as Element).matches('tbody :focus-visible'))}
			onfocusout={() => (focusOn = false)}
		>
			<thead>
				<tr>
					<th class="name-cell" aria-sort={sortState('name')}>
						<button type="button" class="sort spec-label" class:active={sortColumn === 'name'} onclick={() => onSort('name')}>
							{t('Name')}
							{#if sortColumn === 'name'}
								{#if sortDescending}<ArrowDown size={12} strokeWidth={2} aria-hidden="true" />{:else}<ArrowUp size={12} strokeWidth={2} aria-hidden="true" />{/if}
							{/if}
						</button>
					</th>
					{#each SORTABLE as column (column.id)}
						<th class="num" aria-sort={sortState(column.id)}>
							<button type="button" class="sort spec-label" class:active={sortColumn === column.id} onclick={() => onSort(column.id)}>
								{#if sortColumn === column.id}
									{#if sortDescending}<ArrowDown size={12} strokeWidth={2} aria-hidden="true" />{:else}<ArrowUp size={12} strokeWidth={2} aria-hidden="true" />{/if}
								{/if}
								{column.label}
							</button>
						</th>
					{/each}
					<th class="num io-head spec-label" title={ioCoverage}>{t('Disk I/O')}<sup>1</sup></th>
					<th class="num spec-label">{grouped ? t('Processes') : 'PID'}</th>
					<th class="actions"><span class="visually-hidden">{t('Actions')}</span></th>
				</tr>
			</thead>

			<tbody>
				{#if grouped}
					{@render groupRows(drawn.user)}
				{:else}
					{@render processRows(drawn.userRows)}
				{/if}
			</tbody>

			{#if systemCount > 0}
				<!--
					The same table, with a section the user asked to see: splitting it into a second box
					would say the system list is a different object.
				-->
				<tbody class="system">
					<tr class="band" data-row="system">
						<td colspan={columnCount}>
							<button type="button" class="system-toggle" aria-expanded={showSystem} onclick={() => onShowSystemChange(!showSystem)}>
								<span class="disclose" class:open={showSystem} aria-hidden="true"><ChevronRight size={14} strokeWidth={1.75} /></span>
								{showSystem
									? t('Hide system processes ({n})', { n: systemCount })
									: t('Show system processes ({n})', { n: systemCount })}
							</button>
						</td>
					</tr>
					{#if showSystem}
						{#if grouped}
							{@render groupRows(drawn.system)}
						{:else}
							{@render processRows(drawn.systemRows)}
						{/if}
					{/if}
				</tbody>
			{/if}
		</table>

		{#if userGroups.length === 0 && systemGroups.length === 0}
			<p class="empty">
				{search ? t('Nothing matches “{query}”.', { query: search }) : t('No applications running.')}
			</p>
		{/if}
	</div>

	<FootnoteBand notes={footnotes} />
</section>

<!-- Outside the section: its inline-size containment would otherwise trap the fixed dialog. -->
{#if pending}
	<TerminateDialog
		group={pending.group}
		targets={pending.targets}
		currentUid={listing.current_uid}
		initialForce={pending.force}
		onCancel={dismiss}
		onConfirm={confirm}
	/>
{/if}

<style>
	.running {
		container: running / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
		padding-top: var(--space-3);
	}

	/* Separate borders, not collapsed: a collapsed border stays behind when its cell sticks. */
	.list {
		width: 100%;
		border-collapse: separate;
		border-spacing: 0;
		table-layout: fixed;
	}

	/* Sticky, so the sort arrow stays in view down a long list. */
	th {
		position: sticky;
		top: calc(-1 * var(--scroll-inset-top, 0px));
		z-index: var(--z-sticky);
		height: var(--row-height-compact);
		padding: 0 var(--space-3);
		text-align: left;
		background: var(--color-canvas);
		white-space: nowrap;
		font-weight: inherit;
	}

	th sup {
		margin-left: var(--space-1);
	}

	/* A fixed line box, so the sorted head (it carries an arrow) sits on the same baseline. */
	.sort {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		height: var(--space-5);
		padding: 0;
		line-height: 1;
		border: 0;
		background: transparent;
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.sort:hover,
	.sort.active {
		color: var(--color-ink);
	}

	td {
		height: var(--row-height-app);
		padding: 0 var(--space-3);
		transition: background-color var(--motion-fast) var(--ease-standard);
		font-size: var(--text-base);
		white-space: nowrap;
	}

	/* The row's tint is one rounded shape reaching past the text on both sides; the text itself
	   lines up with the headline above. */
	.table {
		margin-inline: calc(-1 * var(--space-3));
	}

	td:first-child {
		border-radius: var(--radius-md) 0 0 var(--radius-md);
	}

	td:last-child {
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
	}

	.process td {
		height: var(--row-height-compact);
	}

	.name-cell {
		width: auto;
	}

	.num {
		width: 10.5rem;
		text-align: right;
	}

	.io {
		width: 7rem;
	}

	.num:nth-last-child(2) {
		width: 6.5rem;
	}

	.figure {
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
		user-select: text;
	}

	.figure.unknown {
		color: var(--color-ink-faint);
	}

	.mark {
		margin-left: 1px;
		color: var(--color-ink-muted);
	}

	tbody tr:hover td,
	tbody tr.hot td,
	tbody tr.menu-open td {
		background-color: var(--color-row-wash);
	}

	.name {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.name :global(.app-icon) {
		flex-shrink: 0;
		margin-right: var(--space-1);
	}

	.name.nested {
		padding-left: calc(var(--space-5) + var(--space-2));
	}

	.disclose,
	.disclose-space {
		display: inline-grid;
		place-items: center;
		width: var(--space-5);
		height: var(--space-5);
		flex-shrink: 0;
	}

	.disclose {
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink-faint);
		cursor: pointer;
		transition:
			transform var(--motion-base) var(--ease-standard),
			color var(--motion-fast) var(--ease-standard);
	}

	.disclose.open {
		transform: rotate(90deg);
	}

	button.disclose:hover {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		color: var(--color-ink);
	}

	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.under {
		display: none;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-muted);
	}

	.app-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-ink);
	}

	.group .app-name {
		font-weight: var(--font-weight-medium);
	}

	.process .app-name {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.origin {
		flex-shrink: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.pid {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.reading {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
	}

	/* A fixed slot for the figure, so every meter in the column starts at the same x. */
	.reading .figure {
		min-width: 4.5em;
		text-align: right;
	}

	.meter {
		display: inline-block;
		width: 56px;
		height: 6px;
		border-radius: var(--radius-mark);
		background: color-mix(in srgb, var(--color-ink) 9%, transparent);
		overflow: hidden;
	}

	.meter span {
		display: block;
		height: 100%;
		min-width: 2px;
		border-radius: var(--radius-mark);
		background: var(--tone, var(--color-ink-faint));
		transition: width var(--motion-flow) var(--ease-flow);
	}

	.meter.blank {
		background: transparent;
	}

	.actions {
		width: 7rem;
		text-align: right;
	}

	.row-verbs {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	/* Always there, and quiet: what a row can do is not a secret kept until the pointer finds it. */
	.row-verbs .btn {
		color: var(--color-ink-muted);
		transition: color var(--motion-fast) var(--ease-standard);
	}

	tr:hover .row-verbs .btn,
	tr:focus-within .row-verbs .btn,
	tr.menu-open .row-verbs .btn {
		color: var(--color-ink);
	}

	.menu-anchor {
		position: relative;
		display: inline-flex;
	}

	.menu {
		position: absolute;
		top: calc(100% + var(--space-1));
		right: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		min-width: 13rem;
		padding: var(--space-1);
		/* Phase 61E: the overlay material, at a menu's smaller radius. */
		border-radius: var(--radius-md);
		text-align: left;
	}

	.menu button {
		min-height: var(--control-sm);
		padding: 0 var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-sm);
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}

	.menu button:hover,
	.menu button:focus-visible {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		outline: none;
	}

	.system .band td {
		height: var(--row-height-compact);
	}

	.list .band:hover td {
		background-color: transparent;
	}

	.system-toggle {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.system-toggle:hover {
		color: var(--color-ink);
	}

	.empty {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.table .empty {
		padding: var(--space-6) var(--space-3);
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* The name comes first: where an app came from goes as soon as it would cut the name short,
	   which on a 1280-pixel screen it does. */
	@container running (max-width: 68rem) {
		.origin {
			display: none;
		}
	}

	/* A narrow window keeps the figures and drops the bars beside them. */
	@container running (max-width: 52rem) {
		.meter {
			display: none;
		}

		.num {
			width: 5.5rem;
		}

		.io {
			width: 5rem;
		}
	}

	/* The name is never what gives way: the last two columns go under it, and it wraps. */
	@container running (max-width: 44rem) {
		/* Not `display: none`: WebKit goes on counting a removed column in the table's least width,
		   and the list then runs past a window made smaller. */
		.io,
		.io-head,
		.num:nth-last-child(2) {
			width: 1px;
			padding: 0;
			overflow: hidden;
			visibility: hidden;
		}

		.under {
			display: block;
		}

		.name-cell .app-name {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		td.name-cell {
			padding-block: var(--space-2);
			line-height: 1.3;
		}

		.actions {
			width: 6.5rem;
			padding-left: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		td,
		.meter span,
		.row-verbs .btn,
		.disclose {
			transition: none;
		}
	}
</style>
