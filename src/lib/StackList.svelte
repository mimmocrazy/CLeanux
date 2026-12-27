<script lang="ts">
	import Checkbox from './Checkbox.svelte';
	import ContainerRow from './ContainerRow.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import RowMenu from './RowMenu.svelte';
	import type { Container, Stack, StackAction, StatsSample } from './types';
	import type { AppTone } from './viz/appTone';
	import { keyed } from './keyed';

	/**
	 * The container list, grouped the way Compose grouped it: one set of columns down the page,
	 * and a heading over each stack with the verbs that act on all of it.
	 *
	 * Containers started outside Compose are their own group rather than an afterthought
	 * appended to somebody else's stack: on a developer machine those are usually the ones
	 * started by hand and forgotten, which is exactly what this tab is for.
	 */
	interface Props {
		stacks: Stack[];
		/** The latest sample per container id. Absent means no figure, not zero. */
		samples: Record<string, StatsSample>;
		busy: string | null;
		/** The colour of each image that is in the picture above. */
		tones?: ReadonlyMap<string, AppTone>;
		/** The container under the pointer, here or in the picture. */
		hot?: string | null;
		onHot?: (id: string | null) => void;
		/** The project whose stack-wide action is in flight, if any. `null` is a real key here. */
		stackBusy?: string | null | undefined;
		/** Phase 59: which containers `DockerView`'s bulk-remove selection currently holds.
		    Optional — with defaults — so call sites predating the feature need no changes. */
		selectedContainerIds?: Set<string>;
		onToggleContainer?: (container: Container) => void;
		/** The one box that ticks every container that can be deleted. */
		master?: { checked: boolean; indeterminate: boolean; disabled: boolean; toggle: () => void };
		onStart: (container: Container) => void;
		onStop: (container: Container) => void;
		onRestart: (container: Container) => void;
		onLogs: (container: Container) => void;
		onEnv: (container: Container) => void;
		onDelete: (container: Container) => void;
		/** Asks for a stack-wide action. Nothing happens until the confirmation is accepted. */
		onStackAction: (project: string | null, action: StackAction) => void;
	}

	const {
		stacks,
		samples,
		busy,
		tones,
		hot = null,
		onHot,
		stackBusy,
		selectedContainerIds = new Set(),
		onToggleContainer = () => {},
		master,
		onStart,
		onStop,
		onRestart,
		onLogs,
		onEnv,
		onDelete,
		onStackAction
	}: Props = $props();

	function running(stack: Stack): number {
		return stack.containers.filter((container) => container.state === 'running').length;
	}

	/**
	 * Whether a stack-wide action is worth offering at all.
	 *
	 * A "Start all" over a stack where everything is already running does nothing, and a button
	 * that does nothing still gets pressed and still reads as though it did. It is disabled with
	 * the reason on it rather than hidden, so the state of the stack is visible either way.
	 */
	function wouldChange(stack: Stack, action: StackAction): number {
		return stack.containers.filter((container) => {
			const live = container.state === 'running' || container.state === 'restarting';
			if (action === 'start') return !live;
			if (action === 'stop') return live;
			return true;
		}).length;
	}
</script>

<div class="stacks bleed">
	<!-- The column names, once and in sight for as long as the list is. The grid contract comes
	     from `--container-row-columns` rather than being restated here: see `src/app.css`. -->
	<div class="headers">
		{#if master}
			<label class="pick" title="Select all containers that can be deleted">
				<Checkbox
					disabled={master.disabled}
					checked={master.checked}
					indeterminate={master.indeterminate}
					ariaLabel={master.checked ? 'Deselect all' : 'Select all deletable containers'}
					onCheckedChange={master.toggle}
				/>
			</label>
		{:else}
			<span class="header"><span class="visually-hidden">Select</span></span>
		{/if}
		<span class="header">Container</span>
		<span class="header">State</span>
		<span class="header ports">Ports</span>
		<span class="header numeric" title="100% is one core">CPU</span>
		<span class="header numeric">Memory</span>
		<span class="header actions"><span class="visually-hidden">Actions</span></span>
	</div>

	{#each keyed(stacks, (stack) => stack.project ?? ' standalone') as { key, item: stack } (key)}
		{@const name = stack.project ?? 'Not part of a stack'}
		<div class="stack">
			<FoldGroup id="stacks/{stack.project ?? ' standalone'}" title={name} qualifier="{running(stack)} of {stack.containers.length} running">
				{#snippet action()}
					<span data-testid="stack-actions">
						<RowMenu
							label={stack.project ?? 'the containers in no stack'}
							items={(['start', 'stop', 'restart'] as const).map((action) => {
								const affected = wouldChange(stack, action);
								return {
									label: `${action[0].toUpperCase() + action.slice(1)} all…`,
									testId: `stack-${action}`,
									note: affected > 0 ? affected : undefined,
									disabled: affected === 0 || stackBusy === stack.project,
									title:
										affected === 0
											? `Nothing to ${action}: every container in this stack is already in that state`
											: `${action} ${affected} of ${stack.containers.length} — you will be shown them first`,
									run: () => onStackAction(stack.project, action)
								};
							})}
						/>
					</span>
				{/snippet}
			{#each keyed(stack.containers, (container) => container.id) as { key, item: container } (key)}
				<ContainerRow
					{container}
					sample={samples[container.id] ?? null}
					tone={container.state === 'running' || container.state === 'restarting' ? (tones ? (tones.get(container.image) ?? 'rest') : null) : null}
					hot={hot === container.id}
					{onHot}
					busy={busy === container.id || stackBusy === stack.project}
					checked={selectedContainerIds.has(container.id)}
					onToggleSelect={() => onToggleContainer(container)}
					{onStart}
					{onStop}
					{onRestart}
					{onLogs}
					{onEnv}
					{onDelete}
				/>
			{/each}
			</FoldGroup>
		</div>
	{/each}
</div>

<style>
	.stacks {
		display: flex;
		flex-direction: column;
		container: stacks / inline-size;
		--fold-top: var(--row-height-compact);
	}

	.stack + .stack {
		margin-top: var(--space-6);
	}

	.headers {
		position: sticky;
		top: calc(-1 * var(--scroll-inset-top, 0px));
		z-index: var(--z-sticky);
		display: grid;
		grid-template-columns: var(--container-row-columns);
		align-items: center;
		gap: var(--space-3);
		height: var(--row-height-compact);
		padding-inline: calc(var(--bleed) + 1.25rem) var(--bleed);
		background: var(--color-canvas);
	}

	.pick {
		display: flex;
		align-items: center;
		cursor: pointer;
	}

	.header {
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-xs);
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* A numeric column is read down, so its name sits over the last digit. */
	.header.numeric,
	.header.actions {
		text-align: right;
	}

	@container stacks (max-width: 56rem) {
		.headers {
			grid-template-columns: var(--container-row-columns-narrow);
		}

		.header.ports {
			display: none;
		}
	}

	@container stacks (max-width: 40rem) {
		.headers {
			grid-template-columns: var(--container-row-columns-tight);
		}
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
