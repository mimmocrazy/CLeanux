<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { plural } from './sentence';
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import FoldGroup from './FoldGroup.svelte';
	import PortsFlow from './PortsFlow.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { reducedMotion } from './spring';
	import { groupPorts, holdersOf, matchesSearch, portNumbers, reachOf, splitAddress, type OpenPort, type Program } from './portGroups';
	import { folds } from './stores/folds.svelte';
	import { assignTones, type AppTone } from './viz/appTone';
	import { portFlowFor, programOf } from './viz/portFlow';
	import { REST } from './viz/appMosaic';
	import type { Holder, Socket } from './types';
	import { keyed } from './keyed';

	/**
	 * What is open on this machine, who holds it, and who can reach it.
	 *
	 * Phase 64: one row is one port of one program, not one socket (`portGroups.ts`). The main
	 * ports are the page. The other three groups are one closed line each, saying what it holds and
	 * how much, and open in place: four lists laid end to end read as one list with no parts.
	 *
	 * Two things this list refuses to do. It does not hide the rows it could not attribute —
	 * they are shown with their owner, because "port 9998 is open and belongs to root" is a
	 * more useful fact than a shorter list. And it does not offer "Free port" for a socket the
	 * user does not own: terminating another user's process to close a port is a decision that
	 * belongs in the Applications tab, where the whole process is on screen and not just the
	 * one port it happens to hold.
	 */
	interface Props {
		sockets: Socket[];
		currentUid: number;
		search?: string;
		onRequestFree: (socket: Socket, holder: Holder) => void;
	}

	type Folded = 'temporary' | 'udp' | 'connections';

	const { sockets, currentUid, search = '', onRequestFree }: Props = $props();

	const searching = $derived(search.trim() !== '');
	const found = $derived(searching ? sockets.filter((socket) => matchesSearch(socket, search)) : sockets);
	const groups = $derived(groupPorts(found));

	/** The program under the pointer, in the picture or in the list: both light it. */
	let hot = $state<string | null>(null);
	/** One colour per program with a main port. It keeps it while others come and go. */
	let given: ReadonlyMap<string, AppTone> = new Map();
	const tones = $derived.by(() => {
		const keys = portFlowFor(groupPorts(sockets).main).programs.map(({ key }) => key).filter((key) => key !== REST);
		return (given = assignTones(keys, new Map(), given));
	});
	let table = $state<HTMLElement | null>(null);

	/** A ribbon was pressed: opens the main ports if they are folded and brings its first into view. */
	async function find(program: string) {
		folds.set('ports/main', true);
		await tick();
		const row = [...(table?.querySelectorAll<HTMLElement>('[data-program]') ?? [])].find((one) => one.dataset.program === program);
		row?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
		row?.querySelector<HTMLButtonElement>('.row-verbs button')?.focus({ preventScroll: true });
	}

	/** Programs opened by hand, by section and program. A search opens what it finds. */
	let opened = $state<Record<string, boolean>>({});
	const move = { duration: reducedMotion() ? 0 : 220 };

	/** It is the address the program asked for, not a test from outside. */
	const REACH_TITLE = t('From the address it listens on. A firewall can still block it.');

	const FOLDED: { id: Folded; title: string; about: string }[] = [
		{ id: 'temporary', title: t('Temporary ports'), about: t('Also waiting for a connection, on a number the system picked. It changes every time.') },
		{ id: 'udp', title: t('UDP ports'), about: t('Receive messages without a connection: discovery, name lookups, calls.') },
		{ id: 'connections', title: t('Open connections'), about: t('Already talking to another address, or closing.') }
	];
	const countOf = (id: Folded) => groups[id].reduce((sum, entry) => sum + (id === 'connections' ? entry.sockets : entry.ports).length, 0);

	/** Who is in a group, for the line that stands for it: "firefox, code and 3 more". */
	function whoIn(entries: Program[]): string {
		const names = [...new Set(entries.map((entry) => entry.name ?? t('not identified')))];
		return names.length > 3 ? t('{first} and {n} more', { first: names.slice(0, 2).join(', '), n: names.length - 2 }) : names.join(', ');
	}

	const isConnection = (socket: Socket) => socket.remote !== null || (socket.protocol.startsWith('tcp') && socket.state !== 'listen');

	function stateLabel(socket: Socket): string {
		return typeof socket.state === 'object' ? t('state {id}', { id: String(socket.state.unknown) }) : socket.state.replace(/_/g, '-');
	}

	const localAddresses = (held: Socket[]) => [...new Set(held.map((socket) => splitAddress(socket.local).host))].join(', ');
	const peers = (held: Socket[]) => new Set(held.map((socket) => (socket.remote ? splitAddress(socket.remote).host : ''))).size;

	/** What the number is known for. A registration or a habit, never proof of what is running. */
	function knownFor(held: Socket[]): { text: string; title: string } | null {
		const registered = held.find((socket) => socket.registered_service)?.registered_service;
		if (registered) return { text: t('registered for {service}', { service: registered }), title: t('What this number is registered for with IANA, not proof of what is running here.') };
		const habit = held.find((socket) => socket.dev_service)?.dev_service;
		if (habit) return { text: t('commonly used for {service}', { service: tb(habit) }), title: t("A common default for local development — not a registration, and not proof this is what's running here.") };
		return null;
	}

	/**
	 * The owner, said plainly: "you" for the current user, otherwise the login name.
	 *
	 * `uid 989` is honest and useless — nobody knows which service that is. `systemd-resolve` is
	 * the same fact in a form somebody can act on, and Phase 22C resolves it once per scan from
	 * `/etc/passwd`. A uid that file has no entry for keeps the number, which is what this
	 * column showed before names existed and is never a blank.
	 */
	function ownerLabel(socket: Socket): string {
		if (socket.uid === currentUid) return t('you');
		if (socket.user) return socket.user;
		// uid 0 is root on every Linux machine there has ever been, so naming it costs nothing
		// even on a box whose passwd file could not be read.
		return socket.uid === 0 ? 'root' : `uid ${socket.uid}`;
	}

	/** The uid behind the name, for the pointer — the name is a lookup, the number is the fact. */
	function ownerTitle(socket: Socket): string {
		return socket.user === null ? `uid ${socket.uid}` : `${socket.user} — uid ${socket.uid}`;
	}

	/**
	 * Whether "Free port" is offered.
	 *
	 * Both halves are required: a holder must be known (there is nothing to signal otherwise)
	 * and the socket must be the user's own.
	 */
	function canFree(socket: Socket): boolean {
		return socket.uid === currentUid && socket.holders.length > 0;
	}

	/**
	 * Why a "not identified" row has no holder — checked in this order because inode 0 is
	 * decisive: the kernel never associates it with a file descriptor (commonly a TIME_WAIT
	 * row), so no elevated lookup could ever name a process for it, whoever owns the uid.
	 * Phase 37.
	 */
	function notIdentifiedTitle(socket: Socket): string {
		if (socket.inode === 0) return t('The kernel does not associate this socket with a process');
		return socket.uid === currentUid
			? t('The process holding this socket exited between the two reads')
			: t('Owned by another user — naming the process needs authentication');
	}

	/**
	 * The exe path to show under the process name, or `null` when there is nothing honest to
	 * show — no holder, or holders that disagree on their binary. A fork shares one binary and
	 * agrees trivially; two unrelated processes sharing a socket are rare enough that showing
	 * one of their paths and not the other would just be a coin flip dressed up as a fact.
	 *
	 * This is the fallback line, shown only when `holderCmdline()` has nothing — a holder
	 * named by the privileged helper, or one whose cmdline could not be read for the same
	 * reason its exe could not.
	 */
	function holderExe(holders: Holder[]): string | null {
		const [first, ...rest] = holders;
		if (!first) return null;
		return rest.every((holder) => holder.exe === first.exe) ? first.exe : null;
	}

	/**
	 * The command line to show under the process name, or `null` when there is nothing honest
	 * to show — same consensus rule as `holderExe()`, and the same reason: a fork shares one
	 * argv and agrees trivially, two unrelated processes sharing a socket rarely will.
	 */
	function holderCmdline(holders: Holder[]): string[] | null {
		const [first, ...rest] = holders;
		// `first.cmdline` is optional-chained rather than assumed present: a holder built from
		// a source that predates this field (e.g. IPC data captured before Phase 24D) reaches
		// this the same way an absent `exe` always has, as nothing rather than a crash.
		if (!first || !first.cmdline || first.cmdline.length === 0) return null;
		return rest.every((holder) => sameCmdline(holder.cmdline, first.cmdline))
			? first.cmdline
			: null;
	}

	function sameCmdline(a: string[], b: string[]): boolean {
		return a.length === b.length && a.every((token, index) => token === b[index]);
	}

	/**
	 * Argv, joined into one readable line. A token containing whitespace is quoted so
	 * `["--message", "hello world"]` reads as one two-word argument, not three.
	 */
	function formatCmdline(argv: string[]): string {
		return argv.map((token) => (/\s/.test(token) ? `"${token}"` : token)).join(' ');
	}
</script>

{#snippet program(held: Socket[], holders: Holder[], tone: string | null = null)}
	<span class="process">
		<span class="line1">
			{#if tone}<i class="swatch" style:background="var(--flow-{tone})" aria-hidden="true"></i>{/if}
			{#if holders.length === 0}
				<!-- The reason is on the pointer; Identify is offered once, above the list. -->
				<span class="not-identified" title={notIdentifiedTitle(held[0])}>{t('not identified')}</span>
			{:else if holders.length > 3}
				<span class="comm">{holders[0].comm}</span>
				<span class="several">{plural(holders.length, 'process', 'processes')}</span>
			{:else}
				{#each keyed(holders, (holder) => holder.pid) as { key, item: holder }, index (key)}
					{#if index === 0 || holder.comm !== holders[0].comm}<span class="comm">{holder.comm}</span>{/if}
					<span class="pid">{holder.pid}{index < holders.length - 1 ? ',' : ''}</span>
				{/each}
			{/if}
		</span>
		<!--
			The full command line where it is honest to show one (Phase 24D) — own-uid
			processes only, since a holder the privileged helper named never carries argv.
			Falls back to the bare exe path otherwise. Never both.
		-->
		{#if holderCmdline(holders)}
			{@const cmdline = formatCmdline(holderCmdline(holders) ?? [])}
			<span class="cmdline" title={cmdline}>{cmdline}</span>
		{:else if holderExe(holders)}
			<span class="exe-path" title={holderExe(holders) ?? undefined}><bdi>{holderExe(holders)}</bdi></span>
		{/if}
	</span>
{/snippet}

{#snippet owner(held: Socket[])}
	<span class="owner" title={ownerTitle(held[0])}>{ownerLabel(held[0])}</span>
{/snippet}

{#snippet free(socket: Socket | undefined)}
	<span class="actions">
		{#if socket}
			<span class="row-verbs">
				<button
					type="button"
					class="btn btn-sm btn-ghost free-port"
					onclick={() => onRequestFree(socket, socket.holders[0])}
					aria-label={t('Free port {address}', { address: socket.local })}
				>
					{t('Free port…')}
				</button>
			</span>
		{/if}
	</span>
{/snippet}

{#snippet portRow(entry: OpenPort, main = false)}
	{@const known = knownFor(entry.sockets)}
	{@const who = main ? programOf(entry) : null}
	<li
		class="row"
		class:hot={who !== null && who === hot}
		data-program={who}
		onpointerenter={() => (hot = who)}
		onpointerleave={() => (hot = null)}
	>
		<span class="port">
			<span class="line1">{entry.port}</span>
			<span class="meta">
				<span class="kind">{entry.protocol}</span>
				{#if known}<span class="service" title={known.title}>{known.text}</span>{/if}
			</span>
		</span>
		{@render program(entry.sockets, holdersOf(entry.sockets), who === null ? null : (tones.get(who) ?? 'rest'))}
		<span class="address">
			<span class="reach" class:open={entry.reach.kind !== 'here'} title={REACH_TITLE}>{entry.reach.label}</span>
			<!-- "Via 100.64.0.7" already is the address. -->
			{#if !entry.reach.label.endsWith(localAddresses(entry.sockets))}
				<span class="line1" title={localAddresses(entry.sockets)}>{localAddresses(entry.sockets)}</span>
			{/if}
		</span>
		{@render owner(entry.sockets)}
		{@render free(entry.sockets.find(canFree))}
	</li>
{/snippet}

<!-- Inside a program the row above has said whose it is: one line, and only what differs. -->
{#snippet insideRow(held: Socket[], whose: boolean)}
	{@const known = knownFor(held)}
	{@const reach = reachOf(held)}
	{@const socket = held[0]}
	<li class="row nested">
		<span class="port">
			<span class="line1">{splitAddress(socket.local).port}</span>
			{#if isConnection(socket)}
				<span class="kind">{socket.protocol.startsWith('tcp') ? 'TCP' : 'UDP'} · {stateLabel(socket)}</span>
			{:else if known}
				<span class="service" title={known.title}>{known.text}</span>
			{/if}
		</span>
		<span class="process">
			{#if whose}
				<span class="line1">
					{#each keyed(holdersOf(held), (holder) => holder.pid) as { key, item: holder } (key)}<span class="pid">{holder.pid}</span>{/each}
				</span>
			{/if}
		</span>
		<span class="address">
			{#if isConnection(socket)}
				<span class="line1" title={socket.remote ?? undefined}>{socket.remote ?? t('no peer')}</span>
			{:else}
				<span class="reach" class:open={reach.kind !== 'here'} title={localAddresses(held)}>{reach.label}</span>
			{/if}
		</span>
		<span class="owner"></span>
		{@render free(held.find(canFree))}
	</li>
{/snippet}

<!-- A program with several: one row that opens. -->
{#snippet programRow(section: Folded, entry: Program)}
	{@const id = `${section}/${entry.key}`}
	{@const open = searching || (opened[id] ?? false)}
	{@const linked = section === 'connections'}
	{@const who = entry.name ?? t('unidentified programs')}
	{@const what = linked
		? plural(entry.sockets.length, 'connection', 'connections')
		: portNumbers(entry.ports)}
	<li class="row summary">
		<span class="port">
			<button
				type="button"
				class="opener"
				aria-expanded={open}
				aria-label={linked
					? open
						? t('Hide what {name} is connected to: {what}', { name: who, what })
						: t('Show what {name} is connected to: {what}', { name: who, what })
					: open
						? t('Hide what {name} has open: {what}', { name: who, what })
						: t('Show what {name} has open: {what}', { name: who, what })}
				onclick={() => (opened[id] = !open)}
			>
				<span class="chevron" aria-hidden="true"><ChevronRight size={14} /></span>
				<span class="line1">{what}</span>
			</button>
		</span>
		{@render program(entry.sockets, entry.holders)}
		<span class="address">
			{#if linked}
				<span class="reach">{plural(peers(entry.sockets), 'address', 'addresses')}</span>
			{:else}
				<span class="reach" class:open={entry.reach.kind !== 'here'} title={REACH_TITLE}>{entry.reach.label}</span>
			{/if}
		</span>
		{@render owner(entry.sockets)}
		<span class="actions"></span>
	</li>
	{#if open}
		<li class="inside" transition:slide={move}>
			<ul class="sockets">
				{#if linked}
					{#each entry.sockets as socket, index (index)}{@render insideRow([socket], entry.holders.length > 1)}{/each}
				{:else}
					{#each keyed(entry.ports, (port) => port.key) as { key, item: port } (key)}{@render insideRow(port.sockets, entry.holders.length > 1)}{/each}
				{/if}
			</ul>
		</li>
	{/if}
{/snippet}

{#snippet legend(first: string, reach: string)}
	<div class="headers">
		<span class="header spec-label">{first}</span>
		<span class="header spec-label">{t('Program')}</span>
		<span class="header spec-label">{reach}</span>
		<span class="header spec-label">{t('Owner')}</span>
		<span class="header actions"><span class="visually-hidden">{t('Actions')}</span></span>
	</div>
{/snippet}

{#if groups.main.length > 0}
	<PortsFlow main={groups.main} {tones} {hot} onHot={(program) => (hot = program)} onPick={find} />
{/if}

<div class="sockets-table bleed" bind:this={table}>
	{#if found.length === 0}
		<p class="empty">{searching ? t('Nothing matches “{query}”.', { query: search.trim() }) : t('No sockets were found.')}</p>
	{:else}
		{#if groups.main.length > 0 || !searching}
			{#if groups.main.length === 0}
				<FoldGroup id="ports/main" title={t('Main ports')} count={0} caption={t('Nothing is listening on a main port.')} />
			{:else}
				<FoldGroup id="ports/main" title={t('Main ports')} count={groups.main.length} held={searching} captionStays caption={t('Services waiting for a connection, each on a number of its own.')}>
					{@render legend(t('Port'), t('Reachable from'))}
					<ul class="sockets">
						{#each keyed(groups.main, (entry) => entry.key) as { key, item: entry } (key)}{@render portRow(entry, true)}{/each}
					</ul>
				</FoldGroup>
			{/if}
		{/if}

		{#each FOLDED.filter(({ id }) => groups[id].length > 0) as { id, title, about } (id)}
			<FoldGroup id="ports/{id}" {title} count={countOf(id)} initially={false} held={searching} captionStays caption={about} folded={whoIn(groups[id])}>
				{#if id === 'connections'}{@render legend(t('Connections'), t('Connected to'))}{:else}{@render legend(t('Port'), t('Reachable from'))}{/if}
				<ul class="sockets">
					{#each keyed(groups[id], (entry) => entry.key) as { key, item: entry } (key)}
						{#if id !== 'connections' && entry.ports.length === 1}{@render portRow(entry.ports[0])}{:else}{@render programRow(id, entry)}{/if}
					{/each}
				</ul>
			</FoldGroup>
		{/each}
	{/if}
</div>

<style>
	/* One grid is shared by the legend and every row of every group beneath it, so the eye goes
	   down one set of columns. The program column, which holds names of any length, takes the room. */
	.sockets-table {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: var(--space-5);
		padding-bottom: var(--space-2);
	}

	.headers,
	.row {
		padding-inline: var(--bleed);
		display: grid;
		grid-template-columns: 15rem minmax(0, 1.6fr) minmax(9rem, 0.8fr) 8rem 7rem;
		align-items: center;
		gap: var(--space-4);
	}

	/* Sticky, so the column names stay readable down a long list; opaque, so rows scroll under. */
	.headers {
		position: sticky;
		top: calc(var(--row-height) - var(--scroll-inset-top, 0px));
		z-index: calc(var(--z-sticky) - 2);
		height: var(--row-height-compact);
		background: var(--color-canvas);
	}

	.header {
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-xs);
	}

	.header.actions {
		text-align: right;
	}

	/* The name opens it: the whole phrase is the target, not only the arrow. */
	.opener {
		position: relative;
		display: inline-flex;
		align-items: center;
		max-width: 100%;
		min-width: 0;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.chevron {
		display: inline-flex;
		flex: none;
		width: 1.25rem;
		color: var(--color-ink-faint);
		transition: transform var(--motion-fast) var(--ease-standard);
		transform-origin: 0.45rem 50%;
	}

	[aria-expanded='true'] > .chevron {
		transform: rotate(90deg);
	}

	/* The whole row opens, through the button's own hit area. */
	.summary {
		position: relative;
	}

	.summary .opener {
		position: static;
	}

	.summary .opener::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: var(--radius-md);
	}

	.summary .opener:focus-visible {
		outline: none;
	}

	.summary .opener:focus-visible::after {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}

	.nested > .port {
		flex-direction: row;
		align-items: baseline;
		gap: var(--space-3);
		padding-left: 1.25rem;
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}

	.nested .port .line1 {
		flex: none;
		min-width: 3rem;
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.nested .reach {
		font-size: var(--text-sm);
	}

	.inside {
		padding-bottom: var(--space-3);
	}

	.sockets {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		min-height: var(--row-height-tall);
		padding-block: var(--space-2);
		font-size: var(--text-base);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.row.nested {
		min-height: var(--row-height-compact);
		padding-block: var(--space-1);
	}

	.row:hover,
	.row.hot {
		background-color: var(--color-row-wash);
	}

	.owner {
		color: var(--color-ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-variant-numeric: tabular-nums;
	}

	/* `min-width: 0` is load-bearing — without it a flex item in a grid track refuses to shrink
	   below its content width, and the ellipsis never triggers. */
	.port,
	.address,
	.process {
		display: flex;
		flex-direction: column;
		gap: 0;
		overflow: hidden;
		min-width: 0;
	}

	/* The number is what the eye looks for, so it is the strongest thing on the row. */
	.port .line1 {
		font-size: var(--text-base);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
		user-select: text;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.summary .port .line1 {
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		user-select: none;
	}

	/* Open to the network is said in ink, only here in grey: the difference is worth finding. */
	.reach {
		color: var(--color-ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.reach.open {
		color: var(--color-ink);
	}

	/* Addresses are compared digit by digit, so the data face. */
	.address .line1 {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		white-space: nowrap;
	}

	.kind {
		flex-shrink: 0;
	}

	.service {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kind + .service::before {
		content: '·';
		margin-right: var(--space-2);
	}

	.process .line1 {
		display: flex;
		align-items: baseline;
		gap: var(--space-1);
		overflow: hidden;
		white-space: nowrap;
	}

	.comm {
		overflow: hidden;
		text-overflow: ellipsis;
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.pid,
	.several {
		color: var(--color-ink-faint);
	}

	.several {
		font-size: var(--text-sm);
	}

	.pid {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}

	.swatch {
		flex: none;
		align-self: center;
		width: 10px;
		height: 10px;
		margin-right: var(--space-1);
		border-radius: var(--radius-mark);
	}

	.not-identified {
		color: var(--color-ink-faint);
	}

	/* Truncated from the front: `direction: rtl` keeps the basename — the part that answers
	   "which binary" — and clips into the directory chain instead. */
	.process .exe-path,
	.process .cmdline {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.process .exe-path {
		direction: rtl;
		text-align: left;
	}

	.actions {
		text-align: right;
	}

	.row-verbs {
		display: inline-flex;
	}

	/* Always there, and quiet: what a row can do is not a secret kept until the pointer finds it. */
	.row-verbs .btn {
		color: var(--color-ink-muted);
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.row:hover .row-verbs .btn,
	.row:focus-within .row-verbs .btn {
		color: var(--color-ink);
	}

	@media (prefers-reduced-motion: reduce) {
		.row,
		.chevron,
		.row-verbs .btn {
			transition: none;
		}
	}

	.empty {
		margin: 0;
		padding: var(--space-8) 0;
		text-align: center;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	@container ports (max-width: 52rem) {
		.headers,
		.row {
			grid-template-columns: 12rem minmax(0, 1.4fr) minmax(8rem, 0.8fr) 7.5rem;
		}

		.owner,
		.header:nth-last-child(2) {
			display: none;
		}

		/* What the number is known for goes to a line of its own, without the dot between. */
		.port .meta {
			flex-direction: column;
			align-items: flex-start;
			gap: 0;
		}

		.port .service {
			max-width: 100%;
		}

		.summary .port .line1 {
			white-space: normal;
		}

		.kind + .service::before {
			content: none;
		}
	}

	/* Narrower, who can reach it goes under the program, and the program's name wraps. */
	@container ports (max-width: 40rem) {
		.headers,
		.row {
			grid-template-columns: 7.5rem minmax(0, 1fr) auto;
			gap: 0 var(--space-3);
		}

		.header:nth-child(3) {
			display: none;
		}

		.row > .port,
		.row > .actions {
			grid-row: 1 / 3;
		}

		.row > .port {
			grid-column: 1;
		}

		.row > .process {
			grid-area: 1 / 2;
		}

		.row > .address {
			grid-area: 2 / 2;
			flex-direction: row;
			align-items: baseline;
			gap: var(--space-2);
			font-size: var(--text-sm);
		}

		.row > .actions {
			grid-column: 3;
		}

		.process .line1 {
			flex-wrap: wrap;
		}

		.comm {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		.port .service {
			white-space: normal;
		}
	}
</style>
