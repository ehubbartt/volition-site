// Number / date wording for Volition Wrapped. Client-safe.
import type { WrappedStat } from '$lib/server/wrapped';

export const int = (n: number): string => Math.round(n).toLocaleString('en-US');

/** 2_000_000 → "2.0m", 1_100_000_000 → "1.1b", 42_165_743_765 → "42.2b". */
export function compact(n: number): string {
	const v = Math.abs(n);
	if (v >= 1e9) return `${(n / 1e9).toFixed(v >= 1e11 ? 0 : 1)}b`;
	if (v >= 1e6) return `${(n / 1e6).toFixed(v >= 1e8 ? 0 : 1)}m`;
	if (v >= 1e4) return `${(n / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k`;
	return int(n);
}

export type NumFormat = 'int' | 'compact' | 'hours';

/** `hours` takes MINUTES (voice is stored in minutes, shown in hours). */
export function fmt(n: number, f: NumFormat): string {
	if (f === 'compact') return compact(n);
	if (f === 'hours') return int(n / 60);
	return int(n);
}

export function ordinal(n: number): string {
	const v = n % 100;
	const s = v >= 11 && v <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
	return `${int(n)}${s}`;
}

/** "#1 in the clan" / "7th of 327". Ties share a rank, so 1st is not always alone. */
export function place(s: WrappedStat): string {
	return s.rank === 1 ? `#1 of ${int(s.members)}` : `${ordinal(s.rank)} of ${int(s.members)}`;
}

/**
 * The share of the clan total, worded. A real but tiny share rounds to 0 in the
 * snapshot — that is never printed as "0%".
 */
export function shareOf(s: WrappedStat, total: string): string {
	if (s.share < 0.01) return `a tiny slice of the clan's ${total}`;
	const pct = s.share >= 99.95 ? '100' : s.share >= 10 ? s.share.toFixed(0) : s.share >= 1 ? s.share.toFixed(1) : s.share.toFixed(2);
	return `${pct}% of the clan's ${total}`;
}

const MONTHS = [
	'January', 'February', 'March', 'April', 'May', 'June',
	'July', 'August', 'September', 'October', 'November', 'December'
];

/** "2026-04" → "April". */
export function monthName(ym: string | undefined | null): string {
	const m = Number((ym ?? '').split('-')[1]);
	return MONTHS[m - 1] ?? '';
}

// Dates in the snapshot are ISO UTC; format in UTC so "since June" can't slip a
// month in a far-west timezone.
export function monthOf(iso: string | undefined | null): string {
	if (!iso) return '';
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? '' : MONTHS[d.getUTCMonth()];
}

export function shortDate(iso: string | undefined | null): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

// LFG boss keys → names, mirroring the bot's config/bosses.json.
const LFG_BOSSES: Record<string, string> = {
	cox: 'Chambers of Xeric',
	tob: 'Theatre of Blood',
	toa: 'Tombs of Amascut',
	nex: 'Nex',
	nightmare: 'The Nightmare',
	callisto: 'Callisto',
	venenatis: 'Venenatis',
	vetion: "Vet'ion",
	hueycoatl: 'Hueycoatl',
	royal_titans: 'Royal Titans',
	yama: 'Yama',
	ba: 'Barbarian Assault',
	zalcano: 'Zalcano',
	any: 'anything going'
};
export function bossName(key: string): string {
	return LFG_BOSSES[key] ?? key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const EVENT_KINDS: Record<string, string> = {
	bingo: 'Bingo',
	connect4: 'Connect 4',
	battleship: 'Battleship',
	duo: 'Duo',
	personal: 'Personal board',
	board: 'Board game',
	open: 'Tasks',
	sequential: 'Tasks'
};
export const eventKind = (kind: string | undefined): string => (kind ? (EVENT_KINDS[kind] ?? '') : '');

/** A crate win in words: "100 VP", "Twisted Bow", "the King Gamba role". */
export function crateWin(w: { kind: string; item?: string | null; amount?: number | null }): string {
	if (w.kind === 'vp') return `${int(w.amount ?? 0)} VP`;
	if (w.kind === 'role') return 'the King Gamba role';
	return w.item || 'a rare item';
}

/** A percent chance without trailing noise: 0.4 → "0.4%", 0.05 → "0.05%". */
export function chance(pct: number | null | undefined): string | null {
	if (pct === null || pct === undefined || !(pct > 0)) return null;
	return `${Number(pct.toFixed(pct < 0.1 ? 3 : 2))}%`;
}

/**
 * A name for display. The snapshot falls back to the raw Discord id when no source
 * knows a name (someone who left before any was recorded) — never show that.
 */
export function who(name: string | null | undefined): string {
	const n = (name ?? '').trim();
	return !n || /^\d{15,}$/.test(n) ? 'a former member' : n;
}
