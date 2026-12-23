import { formatBytes, formatCpu, formatFrequency, formatMemory } from './format';
import { cleanupBytesFor, cleanupPartsFor, failedUpdateManagers, updatePartsFor, updatesCountFor } from './homeMetrics';
import { cleanupScan, updatesScan } from './stores/scans.svelte';
import { vitalsRefresh } from './stores/vitalsRefresh.svelte';
import { toasts } from './toasts.svelte';

/**
 * The Markdown system report — Phase 61C moves it out of `HomeView` so the export can sit in
 * the page header, beside Refresh, where the screen's secondary actions live.
 *
 * It reads the same shared stores the Home screen reads, so the report and the screen can never
 * describe two different machines. A figure that was never measured is written as a dash or as
 * "not scanned", never as a zero.
 */
export function systemReportMarkdown(now: Date = new Date()): string {
	const vitals = vitalsRefresh.vitals;
	const summary = vitals?.summary ?? null;
	const totalKb = summary?.memory_total_kilobytes ?? 0;
	const availableKb = summary?.memory_available_kilobytes ?? 0;
	const cleanupBytes = cleanupBytesFor(cleanupPartsFor(cleanupScan.result));
	const updatesCount = updatesCountFor(updatePartsFor(updatesScan.result));
	const failedManagers = failedUpdateManagers(updatesScan.result);
	const pending = failedManagers.length > 0 && !updatesCount ? 'unavailable' : (updatesCount ?? 'not scanned');
	const temperature = vitals?.temperature ? `${Math.round(vitals.temperature.celsius)}°C` : '—';

	return [
		'# CLeanux System Report',
		`Date: ${now.toLocaleString()}`,
		'',
		'## CPU',
		`- Overall Usage: ${formatCpu(vitals?.cpu_overall_percent ?? null)}`,
		`- Frequency: ${formatFrequency(vitals?.cpu_frequency_ghz ?? null)}`,
		`- Temperature: ${temperature}`,
		`- Cores: ${(vitals?.cpu_per_core_percent ?? []).map((c, i) => `Core ${i}: ${formatCpu(c)}`).join(', ')}`,
		'',
		'## Sensors',
		...((vitals?.temperatures ?? []).length === 0
			? ['- No thermal zone reported a reading.']
			: (vitals?.temperatures ?? []).map((zone) => `- ${zone.label}: ${Math.round(zone.celsius)}°C`)),
		'',
		'## Memory',
		`- Total: ${formatMemory(totalKb)}`,
		`- Used: ${formatMemory(Math.max(0, totalKb - availableKb))}`,
		`- Cached: ${formatMemory(summary?.memory_cached_kilobytes ?? 0)}`,
		`- Available: ${formatMemory(availableKb)}`,
		'',
		'## Swap',
		`- Total: ${formatMemory(summary?.swap_total_kilobytes ?? 0)}`,
		`- Used: ${formatMemory(summary?.swap_used_kilobytes ?? 0)}`,
		'',
		'## Network (Current Session)',
		`- Down: ${formatBytes(vitalsRefresh.networkDownTotal)}`,
		`- Up: ${formatBytes(vitalsRefresh.networkUpTotal)}`,
		'',
		'## Smart Scan',
		`- Cleanup Reclaimable: ${cleanupBytes === null ? 'not scanned' : formatBytes(cleanupBytes)}`,
		`- Updates Pending: ${pending}`,
		...(failedManagers.length ? [`- Incomplete update check: ${failedManagers.join(', ')}`] : [])
	].join('\n');
}

/**
 * Hands the report to the webview as a download.
 *
 * The toast names the file, not a folder: where a download lands is the webview's decision
 * (and the user's settings), so claiming "~/Downloads" — what this said before 61C — was a
 * guess presented as a fact.
 */
export function exportSystemReport(now: Date = new Date()): string {
	const filename = `CLeanux_Report_${now.toISOString().replace(/[:.]/g, '-')}.md`;
	const blob = new Blob([systemReportMarkdown(now)], { type: 'text/markdown' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	URL.revokeObjectURL(url);
	toasts.success(`Report exported as ${filename}`);
	return filename;
}
