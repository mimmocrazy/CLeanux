import { t, locale } from './i18n/index.svelte';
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
	const pending = failedManagers.length > 0 && !updatesCount ? t('unavailable') : (updatesCount ?? t('not scanned'));
	const temperature = vitals?.temperature ? `${Math.round(vitals.temperature.celsius)}°C` : '—';

	const line = (name: string, value: string) => `- ${name}: ${value}`;

	return [
		`# ${t('CLeanux System Report')}`,
		t('Date: {date}', { date: now.toLocaleString(locale.tag) }),
		'',
		'## CPU',
		line(t('Overall Usage'), formatCpu(vitals?.cpu_overall_percent ?? null)),
		line(t('Frequency'), formatFrequency(vitals?.cpu_frequency_ghz ?? null)),
		line(t('Temperature'), temperature),
		line(t('Cores'), (vitals?.cpu_per_core_percent ?? []).map((c, i) => `Core ${i}: ${formatCpu(c)}`).join(', ')),
		'',
		`## ${t('Sensors')}`,
		...((vitals?.temperatures ?? []).length === 0
			? [`- ${t('No thermal zone reported a reading.')}`]
			: (vitals?.temperatures ?? []).map((zone) => `- ${zone.label}: ${Math.round(zone.celsius)}°C`)),
		'',
		`## ${t('Memory')}`,
		line(t('Total'), formatMemory(totalKb)),
		line(t('Used'), formatMemory(Math.max(0, totalKb - availableKb))),
		line(t('Cached'), formatMemory(summary?.memory_cached_kilobytes ?? 0)),
		line(t('Available'), formatMemory(availableKb)),
		'',
		'## Swap',
		line(t('Total'), formatMemory(summary?.swap_total_kilobytes ?? 0)),
		line(t('Used'), formatMemory(summary?.swap_used_kilobytes ?? 0)),
		'',
		`## ${t('Network (Current Session)')}`,
		line(t('Down'), formatBytes(vitalsRefresh.networkDownTotal)),
		line(t('Up'), formatBytes(vitalsRefresh.networkUpTotal)),
		'',
		`## ${t('Smart Scan')}`,
		line(t('Cleanup Reclaimable'), cleanupBytes === null ? t('not scanned') : formatBytes(cleanupBytes)),
		line(t('Updates Pending'), String(pending)),
		...(failedManagers.length ? [line(t('Incomplete update check'), failedManagers.join(', '))] : [])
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
	toasts.success(t('Report exported as {filename}', { filename }));
	return filename;
}
