import { db } from './db';
import { microCached } from './microCache';
import { env } from '$env/dynamic/private';
import { isAdmin, type SessionUser } from './auth';

// Read side of Volition Wrapped (see docs/WRAPPED.md). Everything is pregenerated
// into vs_wrapped_snapshots — one row per (year, member) plus a 'clan' row — so this
// only ever reads two rows. It must NEVER call the vs_wrapped_* counting functions.

// Who may open Wrapped: every signed-in member. To pull it back to a few testers without a
// code change, set WRAPPED_ACCESS to a comma-separated list of Discord ids (unset or `all`
// = everyone). This is the gate for BOTH the home banner and the /api/wrapped read.
export function canSeeWrapped(user: SessionUser | null): boolean {
	if (!user) return false;
	const setting = (env.WRAPPED_ACCESS ?? '').trim();
	if (!setting || setting.toLowerCase() === 'all') return true;
	return setting.split(',').map((id) => id.trim()).includes(user.discord_id);
}

export interface WrappedStat {
	value: number;
	/** Place in the clan for this stat (1 = top; ties share a rank). */
	rank: number;
	/** How many members have the stat at all. */
	members: number;
	/** The clan's total. */
	total: number;
	/** value / total × 100. Can round to 0 for a real but tiny share. */
	share: number;
}

export const WRAPPED_STAT_KEYS = [
	'ehb',
	'xp',
	'crate_opens',
	'voice_minutes',
	'tcg_cards',
	'tcg_packs',
	'tcg_rares',
	'events_joined',
	'event_tiles',
	'c4_pieces',
	'bs_hits',
	'drops',
	'drop_value',
	'lfg_parties',
	'duel_wins'
] as const;
export type WrappedStatKey = (typeof WRAPPED_STAT_KEYS)[number];

export interface WrappedHighlights {
	biggestDrop?: { item: string; value: number; at?: string } | null;
	favouriteDrop?: { item: string; times: number } | null;
	rarestPull?: { card: string; rarity: string; finish?: string; at?: string } | null;
	voiceChannel?: { name: string; minutes: number } | null;
	voiceMonth?: { month: string; minutes: number } | null;
	lfgBoss?: { boss: string; parties: number } | null;
	lfgBuddy?: {
		discordId?: string;
		name: string;
		parties: number;
		inClan?: boolean;
		leftAt?: string | null;
	} | null;
	biggestCrateWin?: {
		kind: string;
		item?: string | null;
		amount?: number | null;
		chance?: number | null;
		at?: string;
	} | null;
	events?: { name: string; kind?: string; startsAt?: string }[] | null;
}

export interface WrappedMember {
	name: string;
	inClan: boolean;
	stats: Partial<Record<WrappedStatKey, WrappedStat>>;
	highlights: WrappedHighlights;
	/** Front art of the rarest pull's card, when the card still exists. */
	rarestPullArt: string | null;
}

type Top<V extends string> = ({ name: string } & Record<V, number>)[];

export interface WrappedClan {
	stats?: {
		ehb?: { total: number; members: number; top?: Top<'value'> };
		xp?: { total: number; members: number; top?: Top<'value'> };
	};
	crates?: {
		opens?: number;
		members?: number;
		top?: Top<'opens'>;
		biggestVp?: { name: string; amount: number; at?: string } | null;
		rarest?: {
			name: string;
			kind: string;
			item?: string | null;
			amount?: number | null;
			chance?: number | null;
			at?: string;
		} | null;
	};
	voice?: {
		since?: string;
		minutes?: number;
		members?: number;
		top?: Top<'minutes'>;
		topChannel?: { name: string; minutes: number } | null;
		busiestMonth?: { month: string; minutes: number } | null;
	};
	tcg?: {
		since?: string;
		cards?: number;
		packs?: number;
		members?: number;
		byRarity?: Record<string, number>;
		top?: Top<'cards'>;
		firstSr?: { name: string; card: string; at?: string } | null;
		/** Who completed each of the first two sets (every card in every finish) first. */
		firsts?: {
			sets?: {
				set: number;
				name: string;
				slots: number;
				completed: number;
				first: { name: string; at?: string } | null;
				/** The first five to complete it, earliest first. */
				top?: { name: string; at?: string }[];
			}[];
			both?: {
				completed: number;
				first: { name: string; at?: string } | null;
				top?: { name: string; at?: string }[];
			};
		};
	};
	events?: {
		run?: number;
		byKind?: Record<string, number>;
		players?: number;
		submissions?: number;
		approved?: number;
		topSubmitters?: Top<'approved'>;
	};
	drops?: {
		since?: string;
		count?: number;
		value?: number;
		biggest?: { name: string; item: string; value: number; at?: string } | null;
		topItems?: { item: string; n: number }[];
		topDroppers?: { name: string; n: number; value: number }[];
	};
	lfg?: {
		parties?: number;
		joins?: number;
		topBoss?: { boss: string; parties: number } | null;
		top?: Top<'parties'>;
	};
	duels?: {
		notable?: number;
		biggest?: { winner: string; loser: string; wager: number; at?: string } | null;
	};
	members?: { joinedSite?: number; onSite?: number };
}

export interface WrappedData {
	/** null when no year has been generated at all. */
	year: number | null;
	from: string | null;
	/** The cut-off: "the year so far" until the final run after Jan 1. */
	to: string | null;
	/** False while the year is still running — the page says "so far, as of …". */
	yearOver: boolean;
	/** null when this member has no row for the year. */
	member: WrappedMember | null;
	clan: WrappedClan | null;
	/** An admin looking at someone else's Wrapped (?member=). */
	viewingOther: boolean;
	/**
	 * generated_at of the clan row THIS payload was built from. The browser keeps a payload
	 * only while this matches the newest stamp the home page reports, so a response built
	 * from a briefly-cached older row can never be kept as if it were current.
	 */
	stamp: string;
}

type SnapshotRow = { name: string | null; in_clan: boolean | null; data: unknown };
type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The newest generated Wrapped: its year and when it was built. `stamp` changes on every
 * regenerate, which is what lets the browser keep a copy until then. Shared → cached.
 */
export function latestWrapped(): Promise<{ year: number; stamp: string } | null> {
	return microCached('wrapped:latest', 60_000, async () => {
		const { data, error } = await db()
			.from('vs_wrapped_snapshots')
			.select('year, generated_at')
			.eq('discord_id', 'clan')
			.order('year', { ascending: false })
			.limit(1);
		// Thrown so a failed read is never cached (callers decide how loud to be).
		if (error) throw new Error(error.message);
		const year = num(data?.[0]?.year);
		return year === null ? null : { year, stamp: String(data?.[0]?.generated_at ?? '') };
	});
}

function clanRow(year: number): Promise<{ data: Json; stamp: string } | null> {
	return microCached(`wrapped:clan:${year}`, 60_000, async () => {
		const { data, error } = await db()
			.from('vs_wrapped_snapshots')
			.select('data, generated_at')
			.eq('year', year)
			.eq('discord_id', 'clan')
			.maybeSingle();
		if (error) throw new Error(error.message);
		const d = obj(data?.data);
		return d ? { data: d, stamp: String(data?.generated_at ?? '') } : null;
	});
}

// Only well-formed stats reach the client: a stat the member never did is absent, and
// a malformed entry is dropped rather than rendered as a zero.
function readStats(raw: unknown): WrappedMember['stats'] {
	const src = obj(raw) ?? {};
	const out: WrappedMember['stats'] = {};
	for (const key of WRAPPED_STAT_KEYS) {
		const s = obj(src[key]);
		if (!s) continue;
		const value = num(s.value);
		const rank = num(s.rank);
		const members = num(s.members);
		const total = num(s.total);
		if (value === null || rank === null || members === null || total === null || value <= 0) continue;
		out[key] = { value, rank, members, total, share: num(s.share) ?? 0 };
	}
	return out;
}

async function cardArt(cardName: string | undefined): Promise<string | null> {
	if (!cardName) return null;
	const { data } = await db().from('vs_cards').select('front_url').eq('name', cardName).limit(1);
	const url = data?.[0]?.front_url;
	return typeof url === 'string' && url ? url : null;
}

export async function buildWrappedData(
	user: SessionUser,
	opts: { year?: number | null; memberId?: string | null } = {}
): Promise<WrappedData> {
	const empty: WrappedData = {
		year: null,
		from: null,
		to: null,
		yearOver: false,
		member: null,
		clan: null,
		viewingOther: false,
		stamp: ''
	};

	const latest = (await latestWrapped())?.year ?? null;
	if (latest === null) return empty;
	// Clamp: a requested year is honoured only inside the plausible range, and never
	// past the newest generated one.
	const year =
		opts.year && Number.isInteger(opts.year) && opts.year >= 2025 && opts.year <= latest
			? opts.year
			: latest;

	// Admins may look at another member's Wrapped to check the data.
	const other =
		opts.memberId && opts.memberId !== user.discord_id && /^\d{5,25}$/.test(opts.memberId) && isAdmin(user)
			? opts.memberId
			: null;
	const discordId = other ?? user.discord_id;

	const [clan, memberRes] = await Promise.all([
		clanRow(year),
		db()
			.from('vs_wrapped_snapshots')
			.select('name, in_clan, data')
			.eq('year', year)
			.eq('discord_id', discordId)
			.maybeSingle()
	]);
	if (memberRes.error) throw new Error(memberRes.error.message);

	const row = memberRes.data as SnapshotRow | null;
	const rowData = obj(row?.data);
	let member: WrappedMember | null = null;
	if (row && rowData) {
		const highlights = (obj(rowData.highlights) ?? {}) as WrappedHighlights;
		member = {
			// The viewer's own names are only a fallback for the viewer's own row.
			name: row.name || (other ? 'This member' : user.rsn || user.discord_username),
			inClan: row.in_clan !== false,
			stats: readStats(rowData.stats),
			highlights,
			rarestPullArt: await cardArt(highlights.rarestPull?.card).catch(() => null)
		};
	}

	const window = rowData ?? clan?.data ?? {};
	const from = typeof window.from === 'string' ? window.from : null;
	const to = typeof window.to === 'string' ? window.to : null;
	return {
		year,
		from,
		to,
		yearOver: to !== null && new Date(to).getTime() >= Date.UTC(year + 1, 0, 1) - 60_000,
		member,
		clan: (clan?.data as WrappedClan | undefined) ?? null,
		viewingOther: other !== null,
		stamp: clan?.stamp ?? ''
	};
}
