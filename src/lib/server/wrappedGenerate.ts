// SERVER-ONLY: build a year's Volition Wrapped snapshots (docs/WRAPPED.md).
//
// Ranking a member means counting every source for EVERY member, so it happens once here,
// not per page load. Two steps:
//   1. vs_wrapped_generate(year) — the database rebuilds every member's row (stats with
//      rank / members / total / share, plus highlights) and the clan row, in one pass.
//   2. WiseOldMan's group gains for EHB and XP, which the database can't fetch itself. One
//      call per metric returns the whole clan; vs_wrapped_apply_wom ranks it, matches each
//      name to a member and merges it in as stats.ehb / stats.xp (+ the clan totals).
//   3. Who completed each of the first two TCG sets first. Which finishes a card can roll
//      is site logic (finishVariants.ts), so the required slots are worked out here and
//      handed to vs_wrapped_apply_tcg_firsts, which reads the pull history.
// Safe to re-run at any time — step 1 replaces the year, steps 2 and 3 overwrite their own keys.

import { db } from './db';
import { bustMicroCache } from './microCache';
import { womGet } from './womClient';
import { possibleFinishes, type PackFinishConfig } from '$lib/cards/finishVariants';

const WOM_CLAN_ID = 4765;

type WomGain = { player: { displayName: string }; data: { gained: number } };

export interface WrappedGenerateResult {
	year: number;
	from: string | null;
	to: string | null;
	members: number | null;
	wom: Record<'ehb' | 'xp', { ranked: number; matchedMembers: number } | { error: string }>;
	/** Step 3: the two sets used and how many slots each needs, or why it didn't run. */
	tcgFirsts: { sets: { name: string; slots: number }[] } | { error: string };
	/** Step 1's failure, if any — step 2 still runs against whatever rows exist. */
	dbError: string | null;
	ms: number;
}

// The two oldest regular TCG sets and every (card, finish) slot each needs for 100%.
// A "set" is a released, non-elemental pack; age is when it was first opened. Throws on a
// read failure so the caller can report it instead of writing a half-built answer.
async function tcgSetSlots(): Promise<{
	names: Record<string, string>;
	slots: { set: number; card: string; finish: string }[];
}> {
	const sb = db();
	const { data: packs, error: pErr } = await sb
		.from('vs_card_packs')
		.select('id, name, slot_finishes, slot_weights, rarity_weights')
		.eq('released', true)
		.eq('elemental', false);
	if (pErr) throw new Error(pErr.message);

	type Pack = PackFinishConfig & { id: string; name: string };
	const dated: { pack: Pack; first: string }[] = [];
	for (const pack of (packs ?? []) as Pack[]) {
		const { data, error } = await sb
			.from('vs_pack_opens')
			.select('opened_at')
			.eq('pack_id', pack.id)
			.order('opened_at', { ascending: true })
			.limit(1);
		if (error) throw new Error(error.message);
		const first = data?.[0]?.opened_at as string | undefined;
		if (first) dated.push({ pack, first }); // a never-opened pack is not a set yet
	}
	dated.sort((a, b) => a.first.localeCompare(b.first));
	const sets = dated.slice(0, 2).map((d) => d.pack);

	const names: Record<string, string> = {};
	const slots: { set: number; card: string; finish: string }[] = [];
	for (const [i, pack] of sets.entries()) {
		names[String(i + 1)] = pack.name;
		const { data: cards, error } = await sb
			.from('vs_cards')
			.select('id, rarity, full_art')
			.eq('pack_id', pack.id);
		if (error) throw new Error(error.message);
		for (const c of (cards ?? []) as { id: string; rarity: string; full_art: boolean | null }[]) {
			for (const finish of possibleFinishes({ full_art: c.full_art, rarity: c.rarity, pack })) {
				slots.push({ set: i + 1, card: c.id, finish });
			}
		}
	}
	return { names, slots };
}

// Members left out of the set firsts entirely: testers who had the cards before release.
// Matched on RSN, ignoring case.
const TCG_FIRSTS_EXCLUDED_RSNS = ['First Tom'];

async function applyTcgFirsts(year: number, to: string): Promise<WrappedGenerateResult['tcgFirsts']> {
	try {
		const { names, slots } = await tcgSetSlots();
		if (!slots.length) return { error: 'No released TCG set has been opened yet.' };
		const { error } = await db().rpc('vs_wrapped_apply_tcg_firsts', {
			p_year: year,
			p_slots: slots,
			p_names: names,
			p_to: to,
			p_exclude: TCG_FIRSTS_EXCLUDED_RSNS
		});
		if (error) return { error: error.message };
		return {
			sets: Object.entries(names).map(([n, name]) => ({
				name,
				slots: slots.filter((s) => s.set === Number(n)).length
			}))
		};
	} catch (e) {
		return { error: e instanceof Error ? e.message : String(e) };
	}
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

	const tcgFirsts = await applyTcgFirsts(year, to);

	// Steps 2 and 3 edited the clan row after step 1 stamped it. Stamp it again now that
	// everything is in, and drop this server's cached copy: the stamp is what browsers key
	// their saved Wrapped on, so a copy fetched mid-generation is discarded, not kept.
	const { error: stampErr } = await sb
		.from('vs_wrapped_snapshots')
		.update({ generated_at: new Date().toISOString() })
		.eq('year', year)
		.eq('discord_id', 'clan');
	if (stampErr) console.error('[wrapped] final stamp failed:', stampErr.message);
	bustMicroCache('wrapped:');

	return { year, from, to, members, wom, tcgFirsts, dbError, ms: Date.now() - started };
}
