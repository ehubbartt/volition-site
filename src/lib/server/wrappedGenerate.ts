// SERVER-ONLY: build a year's Volition Wrapped snapshots (docs/WRAPPED.md).
//
// Ranking a member means counting every source for EVERY member, so it happens once here,
// not per page load. Two steps:
//   1. vs_wrapped_generate(year) — the database rebuilds every member's row (stats with
//      rank / members / total / share, plus highlights) and the clan row, in one pass.
//   2. WiseOldMan's group gains for EHB and XP, which the database can't fetch itself. One
//      call per metric returns the whole clan; vs_wrapped_apply_wom ranks it, matches each
//      name to a member and merges it in as stats.ehb / stats.xp (+ the clan totals).
// Safe to re-run at any time — step 1 replaces the year, step 2 overwrites its own keys.

import { db } from './db';
import { womGet } from './womClient';

const WOM_CLAN_ID = 4765;

type WomGain = { player: { displayName: string }; data: { gained: number } };

export interface WrappedGenerateResult {
	year: number;
	from: string | null;
	to: string | null;
	members: number | null;
	wom: Record<'ehb' | 'xp', { ranked: number; matchedMembers: number } | { error: string }>;
	/** Step 1's failure, if any — step 2 still runs against whatever rows exist. */
	dbError: string | null;
	ms: number;
}

async function fetchGains(metric: 'ehb' | 'overall', from: string, to: string) {
	const q = new URLSearchParams({ metric, startDate: from, endDate: to, limit: '50' });
	const res = await womGet<WomGain[]>(`/groups/${WOM_CLAN_ID}/gained?${q}`);
	if (res.status !== 'ok' || !Array.isArray(res.data)) return null;
	return res.data
		.filter((r) => r?.player?.displayName && Number.isFinite(r?.data?.gained))
		.map((r) => ({ name: r.player.displayName, gained: r.data.gained }));
}

/**
 * @param skipDb  only redo the WiseOldMan step (e.g. step 1 was run by hand in the SQL editor
 *                because it outlived the API's statement timeout).
 */
export async function generateWrapped(year: number, opts: { skipDb?: boolean } = {}): Promise<WrappedGenerateResult> {
	const started = Date.now();
	const sb = db();
	let from: string | null = null;
	let to: string | null = null;
	let members: number | null = null;
	let dbError: string | null = null;

	if (!opts.skipDb) {
		const { data, error } = await sb.rpc('vs_wrapped_generate', { p_year: year });
		if (error) {
			dbError = error.message;
			console.error('[wrapped] generate failed:', error.message);
		} else {
			const r = data as { from: string; to: string; members: number };
			({ from, to, members } = r);
		}
	}

	// The window WOM is asked about must match the one the database counted: the year so far
	// while it is running. Recomputed here when step 1 was skipped or failed.
	from ??= new Date(Date.UTC(year, 0, 1)).toISOString();
	to ??= new Date(Math.min(Date.UTC(year + 1, 0, 1), Date.now())).toISOString();

	const wom = {} as WrappedGenerateResult['wom'];
	for (const [stat, metric] of [['ehb', 'ehb'], ['xp', 'overall']] as const) {
		const gains = await fetchGains(metric, from, to);
		if (!gains) {
			wom[stat] = { error: 'WiseOldMan did not answer — re-run to fill this in.' };
			continue;
		}
		const { data, error } = await sb.rpc('vs_wrapped_apply_wom', { p_year: year, p_stat: stat, p_gains: gains });
		wom[stat] = error
			? { error: error.message }
			: (data as { ranked: number; matchedMembers: number });
	}

	return { year, from, to, members, wom, dbError, ms: Date.now() - started };
}
