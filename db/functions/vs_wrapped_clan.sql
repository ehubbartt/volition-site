-- Volition Wrapped: the clan's year in numbers, for /wrapped (docs/WRAPPED.md).
--
-- One call returns every section as jsonb. The counting happens here rather than in the
-- site because several sources are large (voice ticks, Dink drops, TCG pulls) and PostgREST
-- has no GROUP BY — pulling the rows to count them in Node would move hundreds of
-- thousands of rows per page load.
--
-- Bot tables key members by Discord id (text); site tables by vs_users.id (uuid). Names
-- resolve through players.rsn / vs_users.rsn, falling back to the stored username.
--
-- Read-only and STABLE. Apply by hand in the Supabase SQL editor (idempotent):
--   select vs_wrapped_clan('2026-01-01', '2027-01-01');

create or replace function vs_wrapped_clan(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
as $$
with
-- ── loot crates (bot) ────────────────────────────────────────────────────────
crate_days as (
	select user_id::text as uid, sum(opens_count)::bigint as opens
	from lootcrate_daily_users
	where date >= p_from::date and date < p_to::date
	group by 1
),
crate_rare as (
	select user_id::text as uid, drop_type, item_name, amount, chance_percent, "timestamp" as at
	from lootcrate_rare_drops
	where "timestamp" >= p_from and "timestamp" < p_to
),
-- ── voice (bot) ──────────────────────────────────────────────────────────────
voice as (
	select user_id::text as uid, username, channel_name, minutes_awarded, created_at
	from voice_activity_log
	where created_at >= p_from and created_at < p_to
),
-- ── TCG (site) ───────────────────────────────────────────────────────────────
pulls as (
	select open_id, user_id, card_name, rarity, finish, pulled_at
	from vs_pack_open_cards
	where pulled_at >= p_from and pulled_at < p_to
),
-- ── events (site) ────────────────────────────────────────────────────────────
-- Tile completions live in three tables: vs_submissions (the current one — manual proof
-- and auto Dink credits alike) plus the older bingo and team tables. A team tile counts for
-- the member who submitted it. Test submissions are not part of the year.
subs as (
	select user_id, status, submitted_at from (
		select user_id, status, submitted_at from vs_submissions where not coalesce(test, false)
		union all
		select user_id, status, submitted_at from vs_bingo_completions
		union all
		select user_id, status, submitted_at from vs_team_completions
	) x
	where submitted_at >= p_from and submitted_at < p_to
),
drops as (
	select rsn, item_name, coalesce(value, 0)::numeric as value, received_at
	from vs_dink_drops
	where received_at >= p_from and received_at < p_to
	  and coalesce(outcome, '') <> 'reverted'
	  -- Bones is the /dink-check self-test item: those rows prove a member's setup works and
	  -- say nothing about their year.
	  and not (coalesce(item_id, 0) = 526 or lower(coalesce(item_name, '')) = 'bones')
	  -- Only drops that COUNTED: credited a tile (or part of a collect-N tile) or armed a
	  -- Battleship bomb. The table also holds drops that matched nothing (no_tile, duplicate,
	  -- timing…) and drops from unlisted test events — none of those are part of a year.
	  and vs_dink_drops.outcome in ('credited', 'partial', 'consumed', 'bomb')
	  and not exists (select 1 from vs_events e where e.id = vs_dink_drops.event_id and e.unlisted)
),
-- ── LFG (bot) ────────────────────────────────────────────────────────────────
lfg_joins as (
	select m.user_id::text as uid, p.boss_key
	from lfg_members m join lfg_parties p on p.id = m.party_id
	where m.joined_at >= p_from and m.joined_at < p_to
),
-- Display name for a Discord id, best source first: site RSN, roster RSN, the leaver
-- archive (leaving deletes the roster row, so an ex-member's RSN only survives there),
-- their Discord username on the site, then the last name voice tracking saw. The column
-- is still called `rsn` — every list below coalesces it — but it is "best known name".
-- Without the later sources a member who left showed up as a raw Discord id.
names as (
	select distinct on (uid) uid, rsn from (
		select discord_id::text as uid, rsn, 1 as pri, null::timestamptz as seen
		from vs_users where discord_id is not null and rsn is not null
		union all
		select discord_id::text, rsn, 2, null
		from players where discord_id is not null and rsn is not null
		union all
		select discord_id::text, rsn, 3, left_at
		from clan_leavers where discord_id is not null and rsn is not null
		union all
		select discord_id::text, discord_username, 4, null
		from vs_users where discord_id is not null and discord_username is not null
		union all
		select user_id::text, username, 5, created_at
		from voice_activity_log where user_id is not null and username is not null
	) x
	order by uid, pri, seen desc nulls last
)
select jsonb_build_object(
	'from', p_from,
	'to', p_to,

	'crates', jsonb_build_object(
		'opens', coalesce((select sum(opens) from crate_days), 0),
		'members', (select count(*) from crate_days),
		'top', coalesce((
			select jsonb_agg(t order by t.opens desc) from (
				select coalesce(n.rsn, c.uid) as name, c.opens
				from crate_days c left join names n on n.uid = c.uid
				order by c.opens desc limit 5
			) t), '[]'::jsonb),
		'biggestVp', (
			select jsonb_build_object('name', coalesce(n.rsn, r.uid), 'amount', r.amount, 'at', r.at)
			from crate_rare r left join names n on n.uid = r.uid
			where r.drop_type = 'vp' order by r.amount desc nulls last limit 1),
		'rarest', (
			select jsonb_build_object('name', coalesce(n.rsn, r.uid), 'kind', r.drop_type,
				'item', r.item_name, 'amount', r.amount, 'chance', r.chance_percent, 'at', r.at)
			from crate_rare r left join names n on n.uid = r.uid
			where r.chance_percent > 0 order by r.chance_percent asc, r.at asc limit 1)
	),

	'voice', jsonb_build_object(
		'since', (select min(created_at) from voice),
		'minutes', coalesce((select sum(minutes_awarded) from voice), 0),
		'members', (select count(distinct uid) from voice),
		'top', coalesce((
			select jsonb_agg(t order by t.minutes desc) from (
				select coalesce(n.rsn, max(v.username), v.uid) as name, sum(v.minutes_awarded) as minutes
				from voice v left join names n on n.uid = v.uid
				group by v.uid, n.rsn order by 2 desc limit 5
			) t), '[]'::jsonb),
		'topChannel', (
			select jsonb_build_object('name', channel_name, 'minutes', sum(minutes_awarded))
			from voice where channel_name is not null
			group by channel_name order by sum(minutes_awarded) desc limit 1),
		'busiestMonth', (
			select jsonb_build_object('month', to_char(date_trunc('month', created_at), 'YYYY-MM'),
				'minutes', sum(minutes_awarded))
			from voice group by date_trunc('month', created_at) order by sum(minutes_awarded) desc limit 1)
	),

	'tcg', jsonb_build_object(
		'since', (select min(pulled_at) from pulls),
		'cards', (select count(*) from pulls),
		'packs', (select count(distinct open_id) from pulls),
		'members', (select count(distinct user_id) from pulls),
		'byRarity', coalesce((
			select jsonb_object_agg(rarity, n) from (
				select rarity, count(*) as n from pulls group by rarity) t), '{}'::jsonb),
		'top', coalesce((
			select jsonb_agg(t order by t.cards desc) from (
				select coalesce(u.rsn, u.discord_username, 'Unknown') as name, count(*) as cards
				from pulls p left join vs_users u on u.id = p.user_id
				group by u.id, u.rsn, u.discord_username order by 2 desc limit 5
			) t), '[]'::jsonb),
		'firstSr', (
			select jsonb_build_object('name', coalesce(u.rsn, u.discord_username), 'card', p.card_name, 'at', p.pulled_at)
			from pulls p left join vs_users u on u.id = p.user_id
			where p.rarity = 'sr' order by p.pulled_at asc limit 1)
	),

	'events', jsonb_build_object(
		'run', (
			select count(*) from vs_events
			where starts_at >= p_from and starts_at < p_to and not coalesce(unlisted, false)
			  and coalesce(kind, '') <> 'signup'),
		'byKind', coalesce((
			select jsonb_object_agg(kind, n) from (
				select coalesce(kind, 'event') as kind, count(*) as n from vs_events
				where starts_at >= p_from and starts_at < p_to and not coalesce(unlisted, false)
				  and coalesce(kind, '') <> 'signup'
				group by 1) t), '{}'::jsonb),
		'players', (
			select count(distinct s.user_id) from vs_event_signups s
			join vs_events e on e.id = s.event_id and coalesce(e.kind, '') <> 'signup'
			where s.joined_at >= p_from and s.joined_at < p_to),
		'submissions', (select count(*) from subs),
		'approved', (select count(*) from subs where status = 'approved'),
		'topSubmitters', coalesce((
			select jsonb_agg(t order by t.approved desc) from (
				select coalesce(u.rsn, u.discord_username, 'Unknown') as name, count(*) as approved
				from subs s left join vs_users u on u.id = s.user_id
				where s.status = 'approved'
				group by u.id, u.rsn, u.discord_username order by 2 desc limit 5
			) t), '[]'::jsonb)
	),

	'drops', jsonb_build_object(
		'since', (select min(received_at) from drops),
		'count', (select count(*) from drops),
		'value', coalesce((select sum(value) from drops), 0),
		'biggest', (
			select jsonb_build_object('name', rsn, 'item', item_name, 'value', value, 'at', received_at)
			from drops order by value desc limit 1),
		'topItems', coalesce((
			select jsonb_agg(t order by t.n desc) from (
				select item_name as item, count(*) as n from drops where item_name is not null
				group by item_name order by 2 desc limit 5
			) t), '[]'::jsonb),
		'topDroppers', coalesce((
			select jsonb_agg(t order by t.value desc) from (
				select min(rsn) as name, count(*) as n, sum(value) as value from drops
				group by lower(rsn) order by 3 desc limit 5
			) t), '[]'::jsonb)
	),

	'lfg', jsonb_build_object(
		'parties', (select count(*) from lfg_parties where created_at >= p_from and created_at < p_to),
		'joins', (select count(*) from lfg_joins),
		'topBoss', (
			select jsonb_build_object('boss', boss_key, 'parties', count(*))
			from lfg_parties where created_at >= p_from and created_at < p_to and boss_key is not null
			group by boss_key order by count(*) desc limit 1),
		'top', coalesce((
			select jsonb_agg(t order by t.parties desc) from (
				select coalesce(n.rsn, j.uid) as name, count(*) as parties
				from lfg_joins j left join names n on n.uid = j.uid
				group by j.uid, n.rsn order by 2 desc limit 5
			) t), '[]'::jsonb)
	),

	'duels', jsonb_build_object(
		'notable', (select count(*) from duel_notable where "timestamp" >= p_from and "timestamp" < p_to),
		'biggest', (
			select jsonb_build_object('winner', coalesce(nw.rsn, d.winner_id::text),
				'loser', coalesce(nl.rsn, d.loser_id::text), 'wager', d.wager, 'at', d."timestamp")
			from duel_notable d
			left join names nw on nw.uid = d.winner_id::text
			left join names nl on nl.uid = d.loser_id::text
			where d."timestamp" >= p_from and d."timestamp" < p_to
			order by d.wager desc limit 1)
	),

	'members', jsonb_build_object(
		'joinedSite', (select count(*) from vs_users where created_at >= p_from and created_at < p_to),
		'onSite', (select count(*) from vs_users)
	)
);
$$;

-- Same posture as every function here (db/scripts/enable_rls.sql): service role only.
revoke execute on function vs_wrapped_clan(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function vs_wrapped_clan(timestamptz, timestamptz) to service_role;
