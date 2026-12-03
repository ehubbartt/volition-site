// Turns a Wrapped payload into the ordered list of slides the modal plays.
// All the copy and all the "skip what's missing" rules live here, so the component
// only renders. Ranks, shares and totals come straight from the snapshot — nothing
// here recounts them.
import type { WrappedData, WrappedStat, WrappedStatKey, WrappedClan } from '$lib/server/wrapped';
import {
	int,
	compact,
	fmt,
	place,
	shareOf,
	ordinal,
	monthName,
	monthOf,
	shortDate,
	bossName,
	eventKind,
	crateWin,
	chance,
	who,
	type NumFormat
} from './format';

export type FxKind =
	| 'confetti'
	| 'hitsplats'
	| 'xpdrops'
	| 'discs'
	| 'cards'
	| 'eq'
	| 'coins'
	| 'swords'
	| 'crates'
	| 'stars';

export interface Hero {
	value: number;
	format: NumFormat;
	label: string;
}

export interface Mini {
	value: string;
	label: string;
	/** Rank + share + clan total, worded. */
	detail: string;
}

export interface Board {
	label: string;
	rows: { name: string; value: string }[];
}

export type Feature =
	| { t: 'chips'; title: string; items: { name: string; tag: string }[]; more: number }
	| { t: 'item'; title: string; item: string; value: string; sub?: string; beam?: boolean }
	| { t: 'card'; card: string; rarity: string; finish: string; art: string | null }
	| { t: 'fact'; title: string; value: string; sub?: string }
	| { t: 'buddy'; you: string; name: string; sub: string; gone: boolean }
	| { t: 'crate'; win: string; sub: string }
	| { t: 'totals'; items: { value: number; format: NumFormat; label: string }[] }
	| { t: 'boards'; boards: Board[] }
	| { t: 'moments'; items: { icon: string; title: string; body: string }[] }
	| { t: 'summary'; name: string; year: number; title: string | null; rows: Mini[] };

export interface Slide {
	id: string;
	section: 'you' | 'clan';
	/** CSS colour that tints this slide's glow, number and effects. */
	accent: string;
	fx: FxKind;
	kicker: string;
	title?: string;
	hero?: Hero;
	/** Supporting lines under the hero (rank, share, a fun comparison). */
	lines: string[];
	minis: Mini[];
	features: Feature[];
	/** Soft footnote — coverage ("since June") and caveats. */
	note?: string;
}

const C = {
	gold: '#ffc63a',
	orange: '#ff981f',
	red: '#e34a2c',
	green: '#3fb074',
	cyan: '#3fc8d6',
	blue: '#4f8fe0',
	purple: '#b06bff',
	pink: '#ff6fae'
};

// Clan total, formatted per stat, for the "x% of the clan's …" line.
const TOTAL: Record<WrappedStatKey, (t: number) => string> = {
	ehb: (t) => `${int(t)} boss hours`,
	xp: (t) => `${compact(t)} XP`,
	crate_opens: (t) => `${int(t)} crates`,
	voice_minutes: (t) => `${int(t / 60)} voice hours`,
	tcg_cards: (t) => `${int(t)} cards`,
	tcg_packs: (t) => `${int(t)} packs`,
	tcg_rares: (t) => `${int(t)} Dragon & SR pulls`,
	events_joined: (t) => `${int(t)} event sign-ups`,
	event_tiles: (t) => `${int(t)} tiles`,
	c4_pieces: (t) => `${int(t)} pieces`,
	bs_hits: (t) => `${int(t)} hits`,
	drops: (t) => `${int(t)} event drops`,
	drop_value: (t) => `${compact(t)} gp`,
	lfg_parties: (t) => `${int(t)} party joins`,
	duel_wins: (t) => `${int(t)} big duels`
};

const LABEL: Record<WrappedStatKey, string> = {
	ehb: 'hours of bossing',
	xp: 'XP gained',
	crate_opens: 'loot crates opened',
	voice_minutes: 'hours in voice',
	tcg_cards: 'cards pulled',
	tcg_packs: 'packs opened',
	tcg_rares: 'Dragon & SR pulls',
	events_joined: 'events played',
	event_tiles: 'event tiles completed',
	c4_pieces: 'Connect 4 pieces',
	bs_hits: 'Battleship hits',
	drops: 'drops for the clan',
	drop_value: 'gp in event drops',
	lfg_parties: 'LFG parties joined',
	duel_wins: 'big duels won'
};

const FORMAT: Partial<Record<WrappedStatKey, NumFormat>> = {
	xp: 'compact',
	drop_value: 'compact',
	voice_minutes: 'hours'
};

// The title a member earns from the stat they place best in.
const TITLES: Record<WrappedStatKey, string> = {
	ehb: 'Boss Slayer',
	xp: 'The Grinder',
	crate_opens: 'Crate Goblin',
	voice_minutes: 'Voice of Volition',
	tcg_cards: 'Card Shark',
	tcg_packs: 'Pack Cracker',
	tcg_rares: 'Dragon Tamer',
	events_joined: 'Event Regular',
	event_tiles: 'Tile Machine',
	c4_pieces: 'Connect 4 Tactician',
	bs_hits: 'Fleet Admiral',
	drops: 'Loot Goblin',
	drop_value: 'Spooned',
	lfg_parties: 'Party Animal',
	duel_wins: 'Duel Arena Regular'
};

// Sentence-case a name placeholder ("a former member" → "A former member"); real names are left alone.
const cap = (n: string): string => (n === 'a former member' ? 'A former member' : n);

/**
 * Drops worth less than this are never featured as a member's biggest drop. The snapshot
 * itself only counts drops of vs_wrapped_min_drop_gp() (100k) or more; this guards rows
 * generated before that rule.
 */
const MIN_DROP_GP = 5000;

const context = (key: WrappedStatKey, s: WrappedStat): string =>
	`${place(s)} — ${shareOf(s, TOTAL[key](s.total))}`;

function mini(key: WrappedStatKey, s: WrappedStat | undefined): Mini[] {
	if (!s) return [];
	return [
		{
			value: fmt(s.value, FORMAT[key] ?? 'int'),
			label: LABEL[key],
			detail: `${place(s)} · ${shareOf(s, TOTAL[key](s.total))}`
		}
	];
}

const hero = (key: WrappedStatKey, s: WrappedStat): Hero => ({
	value: s.value,
	format: FORMAT[key] ?? 'int',
	label: LABEL[key]
});

const days = (hours: number): string | null => {
	const d = hours / 24;
	if (d < 1) return null;
	return d >= 10 ? int(d) : d.toFixed(1);
};

/**
 * The stat the member places best in (by rank relative to how many have it), if
 * that is at least a top-half placing.
 */
export function bestStat(
	stats: Partial<Record<WrappedStatKey, WrappedStat>>
): { key: WrappedStatKey; stat: WrappedStat } | null {
	let best: { key: WrappedStatKey; stat: WrappedStat; score: number } | null = null;
	for (const [key, stat] of Object.entries(stats) as [WrappedStatKey, WrappedStat][]) {
		if (stat.members < 3) continue; // a "1st of 1" is not a title
		const score = stat.rank / stat.members;
		if (!best || score < best.score || (score === best.score && stat.members > best.stat.members)) {
			best = { key, stat, score };
		}
	}
	// A title is for a strong showing: nothing in the top half, no title.
	return best && best.score <= 0.5 ? best : null;
}

function memberSlides(d: WrappedData): Slide[] {
	const m = d.member;
	if (!m || d.year === null) return [];
	const s = m.stats;
	const h = m.highlights;
	const clan = d.clan;
	const out: Slide[] = [];
	const base = { section: 'you' as const, lines: [], minis: [], features: [] };

	// ── Bossing ──
	if (s.ehb) {
		const d24 = days(s.ehb.value);
		out.push({
			...base,
			id: 'ehb',
			accent: C.red,
			fx: 'hitsplats',
			kicker: 'You went looking for a fight',
			hero: hero('ehb', s.ehb),
			lines: [
				context('ehb', s.ehb),
				...(d24 ? [`That's ${d24} days of non-stop, efficient bossing. Touch grass? Never heard of it.`] : [])
			]
		});
	}

	// ── XP ──
	if (s.xp) {
		const nineties = s.xp.value / 13_034_431;
		out.push({
			...base,
			id: 'xp',
			accent: C.green,
			fx: 'xpdrops',
			kicker: 'The XP drops never stopped',
			hero: hero('xp', s.xp),
			lines: [
				context('xp', s.xp),
				...(nineties >= 1
					? [`Enough for ${nineties >= 10 ? int(nineties) : nineties.toFixed(1)} level 99s from scratch.`]
					: [])
			]
		});
	}

	// ── Events ──
	const eventLead: WrappedStatKey | null = s.events_joined
		? 'events_joined'
		: s.event_tiles
			? 'event_tiles'
			: s.c4_pieces
				? 'c4_pieces'
				: s.bs_hits
					? 'bs_hits'
					: null;
	if (eventLead) {
		const others = (['event_tiles', 'c4_pieces', 'bs_hits'] as const).filter((k) => k !== eventLead);
		const events = (h.events ?? []).filter((e) => e?.name);
		out.push({
			...base,
			id: 'events',
			accent: C.gold,
			fx: 'discs',
			kicker: 'You showed up',
			hero: hero(eventLead, s[eventLead]!),
			lines: [context(eventLead, s[eventLead]!)],
			minis: others.flatMap((k) => mini(k, s[k])),
			features: events.length
				? [
						{
							t: 'chips',
							title: 'Your events',
							items: events.slice(0, 8).map((e) => ({ name: e.name, tag: eventKind(e.kind) })),
							more: Math.max(0, events.length - 8)
						}
					]
				: []
		});
	}

	// ── TCG ──
	if (s.tcg_cards || h.rarestPull) {
		const since = monthOf(clan?.tcg?.since);
		out.push({
			...base,
			id: 'tcg',
			accent: C.purple,
			fx: 'cards',
			kicker: 'One more pack. Just one more.',
			hero: s.tcg_cards ? hero('tcg_cards', s.tcg_cards) : undefined,
			lines: s.tcg_cards ? [context('tcg_cards', s.tcg_cards)] : [],
			minis: [...mini('tcg_packs', s.tcg_packs), ...mini('tcg_rares', s.tcg_rares)],
			features: h.rarestPull
				? [
						{
							t: 'card',
							card: h.rarestPull.card,
							rarity: h.rarestPull.rarity,
							finish: h.rarestPull.finish ?? 'normal',
							art: m.rarestPullArt
						}
					]
				: [],
			note: since ? `Since the TCG launched in ${since}.` : undefined
		});
	}

	// ── Voice ──
	if (s.voice_minutes) {
		const d24 = days(s.voice_minutes.value / 60);
		const since = monthOf(clan?.voice?.since);
		const features: Feature[] = [];
		if (h.voiceChannel) {
			features.push({
				t: 'fact',
				title: 'Your second home',
				value: h.voiceChannel.name,
				sub: `${int(h.voiceChannel.minutes / 60)} hours in there`
			});
		}
		if (h.voiceMonth && monthName(h.voiceMonth.month)) {
			features.push({
				t: 'fact',
				title: 'Chattiest month',
				value: monthName(h.voiceMonth.month),
				sub: `${int(h.voiceMonth.minutes / 60)} hours`
			});
		}
		out.push({
			...base,
			id: 'voice',
			accent: C.cyan,
			fx: 'eq',
			kicker: 'Mic on, as usual',
			hero: hero('voice_minutes', s.voice_minutes),
			lines: [
				context('voice_minutes', s.voice_minutes),
				...(d24 ? [`${d24} full days of clan chatter.`] : [])
			],
			features,
			note: since ? `Since voice tracking began in ${since}.` : undefined
		});
	}

	// ── Event drops ──
	if (s.drops) {
		const since = monthOf(clan?.drops?.since);
		const features: Feature[] = [];
		if (h.biggestDrop && h.biggestDrop.value >= MIN_DROP_GP) {
			features.push({
				t: 'item',
				title: 'Your biggest event drop',
				item: h.biggestDrop.item,
				value: `${compact(h.biggestDrop.value)} gp`,
				sub: shortDate(h.biggestDrop.at) || undefined,
				beam: true
			});
		}
		if (h.favouriteDrop && h.favouriteDrop.times > 1 && h.favouriteDrop.item !== (features[0]?.t === 'item' ? features[0].item : null)) {
			features.push({
				t: 'item',
				title: 'The one that kept dropping',
				item: h.favouriteDrop.item,
				value: `×${int(h.favouriteDrop.times)}`
			});
		}
		out.push({
			...base,
			id: 'drops',
			accent: C.orange,
			fx: 'coins',
			kicker: 'The loot the clan counted on',
			hero: hero('drops', s.drops),
			lines: [context('drops', s.drops)],
			minis: mini('drop_value', s.drop_value),
			features,
			note: `Only counts drops of 100k gp or more that Dink tracked automatically${since ? ` (since ${since})` : ''} — not manual submissions, and not your whole loot tab.`
		});
	}

	// ── LFG ──
	if (s.lfg_parties) {
		const features: Feature[] = [];
		if (h.lfgBoss) {
			features.push({
				t: 'fact',
				title: 'Usual destination',
				value: bossName(h.lfgBoss.boss),
				sub: `${int(h.lfgBoss.parties)} ${h.lfgBoss.parties === 1 ? 'party' : 'parties'}`
			});
		}
		if (h.lfgBuddy?.name) {
			const buddy = who(h.lfgBuddy.name);
			const gone = h.lfgBuddy.inClan === false;
			const times = `${int(h.lfgBuddy.parties)} ${h.lfgBuddy.parties === 1 ? 'party' : 'parties'} together`;
			features.push({
				t: 'buddy',
				you: m.name,
				name: buddy,
				gone,
				sub: gone ? `${times} — they've since moved on, but the trips still count.` : times
			});
		}
		out.push({
			...base,
			id: 'lfg',
			accent: C.blue,
			fx: 'swords',
			kicker: 'Never a solo player',
			hero: hero('lfg_parties', s.lfg_parties),
			lines: [context('lfg_parties', s.lfg_parties)],
			features
		});
	}

	// ── Crates & duels ──
	const luckLead: WrappedStatKey | null = s.crate_opens ? 'crate_opens' : s.duel_wins ? 'duel_wins' : null;
	if (luckLead) {
		const w = h.biggestCrateWin;
		const pct = chance(w?.chance);
		out.push({
			...base,
			id: 'luck',
			accent: C.pink,
			fx: 'crates',
			kicker: 'Feeling lucky',
			hero: hero(luckLead, s[luckLead]!),
			lines: [context(luckLead, s[luckLead]!)],
			minis: luckLead === 'crate_opens' ? mini('duel_wins', s.duel_wins) : [],
			features: w
				? [
						{
							t: 'crate',
							win: crateWin(w),
							sub: pct ? `Your luckiest crate — a ${pct} roll.` : 'Your luckiest crate of the year.'
						}
					]
				: [],
			note: s.duel_wins ? 'Only duels of 100+ VP are on the record.' : undefined
		});
	}

	// ── Title ──
	const best = bestStat(s);
	if (best) {
		const pct = Math.max(1, Math.ceil((best.stat.rank / best.stat.members) * 100));
		out.push({
			...base,
			id: 'title',
			accent: C.gold,
			fx: 'stars',
			kicker: `Your ${d.year} title`,
			title: TITLES[best.key],
			lines: [
				best.stat.rank === 1
					? `Nobody in the clan beat you for ${LABEL[best.key]}.`
					: `${ordinal(best.stat.rank)} of ${int(best.stat.members)} for ${LABEL[best.key]} — top ${pct}% of the clan.`
			]
		});
	}

	return out;
}

function boards(clan: WrappedClan): Board[] {
	const out: Board[] = [];
	const add = <T extends { name: string }>(label: string, rows: T[] | undefined, value: (r: T) => string) => {
		const list = (rows ?? []).filter((r) => r?.name).slice(0, 5);
		if (list.length) out.push({ label, rows: list.map((r) => ({ name: who(r.name), value: value(r) })) });
	};
	add('Bossing', clan.stats?.ehb?.top, (r) => `${int(r.value)} hrs`);
	add('XP', clan.stats?.xp?.top, (r) => compact(r.value));
	add('Tiles', clan.events?.topSubmitters, (r) => int(r.approved));
	add('Cards', clan.tcg?.top, (r) => int(r.cards));
	add('Voice', clan.voice?.top, (r) => `${int(r.minutes / 60)} hrs`);
	add('Drops', clan.drops?.topDroppers, (r) => `${int(r.n)} · ${compact(r.value)}`);
	add('LFG', clan.lfg?.top, (r) => int(r.parties));
	add('Crates', clan.crates?.top, (r) => int(r.opens));
	return out;
}

function clanSlides(d: WrappedData): Slide[] {
	const clan = d.clan;
	if (!clan) return [];
	const out: Slide[] = [];
	const base = { section: 'clan' as const, lines: [], minis: [], features: [] };

	const totals = (
		[
			[clan.stats?.ehb?.total, 'int', 'hours of bossing'],
			[clan.stats?.xp?.total, 'compact', 'XP gained'],
			[clan.tcg?.cards, 'int', 'cards pulled'],
			[clan.events?.approved, 'int', 'event tiles'],
			[clan.voice?.minutes, 'hours', 'hours in voice'],
			[clan.crates?.opens, 'int', 'loot crates'],
			[clan.drops?.count, 'int', 'event drops'],
			[clan.drops?.value, 'compact', 'gp in event drops']
		] as [number | undefined, NumFormat, string][]
	)
		.filter(([v]) => typeof v === 'number' && v > 0)
		.map(([value, format, label]) => ({ value: value as number, format, label }));
	if (totals.length) {
		out.push({
			...base,
			id: 'clan-totals',
			accent: C.orange,
			fx: 'confetti',
			kicker: d.member ? 'And you weren’t alone' : 'The clan’s year',
			title: `Volition in ${d.year}`,
			lines: clan.events?.run
				? [`${int(clan.events.run)} events run, ${int(clan.events.players ?? 0)} of you playing in them.`]
				: [],
			features: [{ t: 'totals', items: totals }]
		});
	}

	const b = boards(clan);
	if (b.length) {
		out.push({
			...base,
			id: 'clan-boards',
			accent: C.gold,
			fx: 'stars',
			kicker: 'The ones who set the pace',
			title: 'Top of the clan',
			features: [{ t: 'boards', boards: b }]
		});
	}

	const moments: { icon: string; title: string; body: string }[] = [];
	const drop = clan.drops?.biggest;
	if (drop) {
		moments.push({
			icon: '💰',
			title: 'Biggest event drop',
			body: `${cap(who(drop.name))} landed a ${drop.item} — ${compact(drop.value)} gp${shortDate(drop.at) ? `, ${shortDate(drop.at)}` : ''}.`
		});
	}
	const sr = clan.tcg?.firstSr;
	if (sr) {
		moments.push({
			icon: '🃏',
			title: 'First SR ever pulled',
			body: `${cap(who(sr.name))} pulled ${sr.card}${shortDate(sr.at) ? ` on ${shortDate(sr.at)}` : ''}.`
		});
	}
	const crate = clan.crates?.rarest;
	if (crate) {
		const pct = chance(crate.chance);
		moments.push({
			icon: '🎁',
			title: 'Luckiest crate',
			body: `${cap(who(crate.name))} hit ${crateWin(crate)}${pct ? ` on a ${pct} roll` : ''}.`
		});
	}
	const duel = clan.duels?.biggest;
	if (duel) {
		moments.push({
			icon: '⚔️',
			title: 'Biggest duel',
			body: `${cap(who(duel.winner))} took ${int(duel.wager)} VP off ${who(duel.loser)}.`
		});
	}
	const channel = clan.voice?.topChannel;
	if (channel) {
		moments.push({
			icon: '🎙️',
			title: 'The clan’s living room',
			body: `${channel.name} — ${int(channel.minutes / 60)} hours of voice.`
		});
	}
	if (moments.length) {
		out.push({
			...base,
			id: 'clan-moments',
			accent: C.pink,
			fx: 'confetti',
			kicker: 'For the history books',
			title: 'Moments of the year',
			features: [{ t: 'moments', items: moments }]
		});
	}
	// ── TCG: the first five to complete each set, and both ──
	const firsts = clan.tcg?.firsts;
	const sets = (firsts?.sets ?? []).filter((x) => x?.name);
	if (sets.length) {
		type Entry = { name: string; at?: string };
		// Rows generated before the top-five lists existed only carry `first`.
		const rows = (top: Entry[] | undefined, first: Entry | null | undefined) =>
			(top?.length ? top : first ? [first] : [])
				.slice(0, 5)
				.map((e) => ({ name: who(e.name), value: shortDate(e.at) }));
		const tcgBoards: Board[] = sets.map((x) => ({ label: x.name, rows: rows(x.top, x.first) }));
		if (sets.length > 1) tcgBoards.push({ label: 'Both sets', rows: rows(firsts?.both?.top, firsts?.both?.first) });
		const shown = tcgBoards.filter((b) => b.rows.length);
		out.push({
			...base,
			id: 'clan-tcg-firsts',
			accent: C.purple,
			fx: 'cards',
			kicker: 'Every card. Every finish.',
			title: 'First to finish the sets',
			lines: shown.length ? [] : ['Nobody has completed a set yet — still up for grabs.'],
			features: shown.length ? [{ t: 'boards', boards: shown }] : [],
			note: 'The first five to complete each set: every card in every finish it comes in.'
		});
	}
	return out;
}

/** "as of Dec 3" while the year is running; empty once it's frozen. */
export function cutoff(d: WrappedData): string {
	return !d.yearOver && d.to ? `So far — as of ${shortDate(d.to)}` : '';
}

export function buildSlides(d: WrappedData): Slide[] {
	if (d.year === null) return [];
	const mine = memberSlides(d);
	const clan = clanSlides(d);
	const base = { lines: [], minis: [], features: [] };
	const out: Slide[] = [];

	out.push({
		...base,
		id: 'intro',
		section: 'you',
		accent: C.orange,
		fx: 'confetti',
		kicker: 'Volition Wrapped',
		title: d.member ? `${d.member.name}, this was your ${d.year}` : `Volition's ${d.year}`,
		lines: d.member
			? mine.length
				? ['Every boss, every pack, every late night in voice. Let’s see what you did.']
				: ['A quiet year on the trackers — but the clan had plenty going on.']
			: ['No Wrapped for you this year — nothing was tracked under your account. Here’s what the clan got up to.'],
		note: cutoff(d) || undefined
	});
	out.push(...mine, ...clan);

	// The screenshot card: the member's headline numbers on one slide.
	if (d.member && mine.length) {
		const order: WrappedStatKey[] = [
			'ehb', 'xp', 'event_tiles', 'tcg_cards', 'voice_minutes', 'drops', 'lfg_parties', 'crate_opens',
			'events_joined', 'drop_value', 'c4_pieces', 'bs_hits', 'tcg_rares', 'duel_wins'
		];
		const rows = order
			.filter((k) => d.member!.stats[k])
			.slice(0, 6)
			.map((k) => {
				const st = d.member!.stats[k]!;
				return { value: fmt(st.value, FORMAT[k] ?? 'int'), label: LABEL[k], detail: place(st) };
			});
		const best = bestStat(d.member.stats);
		out.push({
			...base,
			id: 'summary',
			section: 'you',
			accent: C.gold,
			fx: 'stars',
			kicker: 'Screenshot this one',
			features: [
				{ t: 'summary', name: d.member.name, year: d.year, title: best ? TITLES[best.key] : null, rows }
			],
			note: cutoff(d) || undefined
		});
	}
	return out;
}

/** Images worth having decoded before the first slide plays. */
export function preloadList(d: WrappedData): string[] {
	const out = ['/logo.png', '/cards/card-back.png', '/loot-box.png'];
	if (d.member?.rarestPullArt) out.push(d.member.rarestPullArt);
	return out;
}
