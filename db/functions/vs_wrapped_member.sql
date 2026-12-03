-- Volition Wrapped, per member: every stat for every member, ranked (docs/WRAPPED.md).
--
--   vs_wrapped_stats(from, to)               — one row per (member, stat): the member's value,
--                                              their rank in the clan for it, how many members
--                                              have it at all, and the clan total. Ranks only
--                                              mean anything computed over everyone at once,
--                                              so this is the base the member view filters.
--   vs_wrapped_member(discord_id, from, to)  — one member's Wrapped as jsonb: every stat with
--                                              rank / members / total / share, plus personal
--                                              highlights (best drop, rarest pull, favourite
--                                              channel, most-grouped-with clanmate, …).
--
-- IDENTITY. Everything is keyed by Discord id (text):
--   bot tables (voice, crates, LFG, duels)   store it as user_id;
--   site tables (TCG, submissions, signups,  store vs_users.id → vs_users.discord_id;
--     Connect 4, Battleship)
--   vs_dink_drops                            stores only the RSN Dink reported → matched to
--                                            vs_users.rsn / players.rsn with space, hyphen and
--                                            underscore folded together ("Chest X-Ray" =
--                                            "Chest X Ray"), the same rule the drop consumer uses.
--
-- WiseOldMan gains (EHB / XP) are NOT here — WOM isn't in the database. The site ranks those
-- from the WOM group-gains response, which carries every member in one call.
--
-- Read-only and STABLE. Apply by hand in the Supabase SQL editor (idempotent):
--   select * from vs_wrapped_stats('2026-01-01', '2027-01-01') where discord_id = '…';
--   select vs_wrapped_member('…', '2026-01-01', '2027-01-01');

create or replace function vs_wrapped_rsn_key(p text)
returns text
language sql
immutable
as $$ select nullif(btrim(regexp_replace(lower(coalesce(p, '')), '[\s_-]+', ' ', 'g')), '') $$;

create or replace function vs_wrapped_stats(p_from timestamptz, p_to timestamptz)
returns table (discord_id text, name text, stat text, value numeric, rank int, members int, total numeric)
language sql
stable
as $$
with
-- Every name a Discord id is known by, for the RSN → member match and for display.
ids as (
	select u.discord_id::text as did, u.id as uid, u.rsn, u.discord_username
	from vs_users u where u.discord_id is not null
),
rsn_map as (
	select distinct on (k) k, did from (
		select vs_wrapped_rsn_key(rsn) as k, did, 1 as pri from ids where rsn is not null
		union all
		select vs_wrapped_rsn_key(rsn), discord_id::text, 2 from players where discord_id is not null and rsn is not null
	) x where k is not null
	order by k, pri
),
raw as (
	-- loot crates opened
	select user_id::text as did, 'crate_opens' as stat, sum(opens_count)::numeric as value
	from lootcrate_daily_users where date >= p_from::date and date < p_to::date group by 1
	union all
	-- minutes in voice
	select user_id::text, 'voice_minutes', sum(minutes_awarded)::numeric
	from voice_activity_log where created_at >= p_from and created_at < p_to group by 1
	union all
	-- TCG: cards, packs, and dragon-or-better pulls (elemental is event-only, left out)
	select i.did, 'tcg_cards', count(*)::numeric
	from vs_pack_open_cards c join ids i on i.uid = c.user_id
	where c.pulled_at >= p_from and c.pulled_at < p_to group by 1
	union all
	select i.did, 'tcg_packs', count(distinct c.open_id)::numeric
	from vs_pack_open_cards c join ids i on i.uid = c.user_id
	where c.pulled_at >= p_from and c.pulled_at < p_to group by 1
	union all
	select i.did, 'tcg_rares', count(*)::numeric
	from vs_pack_open_cards c join ids i on i.uid = c.user_id
	where c.pulled_at >= p_from and c.pulled_at < p_to and c.rarity in ('dragon', 'sr') group by 1
	union all
	-- events: joined, tiles completed (approved submissions)
	select i.did, 'events_joined', count(distinct s.event_id)::numeric
	from vs_event_signups s join ids i on i.uid = s.user_id
	-- signup forms are stored as events of kind 'signup'; they're not events anyone played
	join vs_events e on e.id = s.event_id and coalesce(e.kind, '') <> 'signup'
	where s.joined_at >= p_from and s.joined_at < p_to group by 1
	union all
	-- Approved tile completions from all three tables (see `subs` in vs_wrapped_clan): manual
	-- proof and auto Dink credits, bingo, and team tiles (credited to the submitter only).
	select i.did, 'event_tiles', count(*)::numeric
	from (
		select user_id, status, submitted_at from vs_submissions where not coalesce(test, false)
		union all
		select user_id, status, submitted_at from vs_bingo_completions
		union all
		select user_id, status, submitted_at from vs_team_completions
	) s join ids i on i.uid = s.user_id
	where s.submitted_at >= p_from and s.submitted_at < p_to and s.status = 'approved' group by 1
	union all
	-- Connect 4 pieces claimed, Battleship shots fired / hits
	select i.did, 'c4_pieces', count(*)::numeric
	from vs_connect4_pieces p join ids i on i.uid = p.by_user_id
	where p.claimed_at >= p_from and p.claimed_at < p_to group by 1
	union all
	select i.did, 'bs_hits', count(*) filter (where b.hit)::numeric
	from vs_battleship_shots b join ids i on i.uid = b.by_user_id
	where b.fired_at >= p_from and b.fired_at < p_to group by 1
	union all
	-- Dink drops the clan tracked, and their gp value
	select m.did, 'drops', count(*)::numeric
	from vs_dink_drops d join rsn_map m on m.k = vs_wrapped_rsn_key(d.rsn)
	where d.received_at >= p_from and d.received_at < p_to and coalesce(d.outcome, '') <> 'reverted'
	  and not (coalesce(d.item_id, 0) = 526 or lower(coalesce(d.item_name, '')) = 'bones')
	  -- Only drops that COUNTED: credited a tile (or part of a collect-N tile) or armed a
	  -- Battleship bomb. The table also holds drops that matched nothing (no_tile, duplicate,
	  -- timing…) and drops from unlisted test events — none of those are part of a year.
	  and d.outcome in ('credited', 'partial', 'consumed', 'bomb')
	  and not exists (select 1 from vs_events e where e.id = d.event_id and e.unlisted) group by 1
	union all
	select m.did, 'drop_value', sum(coalesce(d.value, 0))::numeric
	from vs_dink_drops d join rsn_map m on m.k = vs_wrapped_rsn_key(d.rsn)
	where d.received_at >= p_from and d.received_at < p_to and coalesce(d.outcome, '') <> 'reverted'
	  and not (coalesce(d.item_id, 0) = 526 or lower(coalesce(d.item_name, '')) = 'bones')
	  -- Only drops that COUNTED: credited a tile (or part of a collect-N tile) or armed a
	  -- Battleship bomb. The table also holds drops that matched nothing (no_tile, duplicate,
	  -- timing…) and drops from unlisted test events — none of those are part of a year.
	  and d.outcome in ('credited', 'partial', 'consumed', 'bomb')
	  and not exists (select 1 from vs_events e where e.id = d.event_id and e.unlisted) group by 1
	union all
	-- LFG parties joined
	select user_id::text, 'lfg_parties', count(distinct party_id)::numeric
	from lfg_members where joined_at >= p_from and joined_at < p_to group by 1
	union all
	-- Duels of 100+ VP won (only those are logged with a date — see docs/WRAPPED.md)
	select winner_id::text, 'duel_wins', count(*)::numeric
	from duel_notable where "timestamp" >= p_from and "timestamp" < p_to and winner_id is not null group by 1
),
-- Last-resort display name for members known only to the bot (no RSN anywhere).
voice_names as (
	select distinct on (user_id::text) user_id::text as did, username
	from voice_activity_log where username is not null
	order by user_id::text, created_at desc
),
scored as (
	select r.did, r.stat, r.value,
		rank() over (partition by r.stat order by r.value desc)::int as rank,
		count(*) over (partition by r.stat)::int as members,
		sum(r.value) over (partition by r.stat) as total
	from raw r where r.did is not null and r.value > 0
)
select s.did, coalesce(i.rsn, p.rsn, i.discord_username, vn.username, s.did), s.stat, s.value, s.rank, s.members, s.total
from scored s
left join ids i on i.did = s.did
left join voice_names vn on vn.did = s.did
left join lateral (select rsn from players where players.discord_id::text = s.did and rsn is not null limit 1) p on true;
$$;

create or replace function vs_wrapped_member(p_discord_id text, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
as $$
with
me as (
	select u.id as uid, u.rsn, u.discord_username
	from vs_users u where u.discord_id::text = p_discord_id limit 1
),
my_keys as (
	select vs_wrapped_rsn_key(rsn) as k from me where rsn is not null
	union
	select vs_wrapped_rsn_key(rsn) from players where discord_id::text = p_discord_id and rsn is not null
),
my_drops as (
	select d.item_name, coalesce(d.value, 0)::numeric as value, d.received_at
	from vs_dink_drops d
	where d.received_at >= p_from and d.received_at < p_to and coalesce(d.outcome, '') <> 'reverted'
	  and vs_wrapped_rsn_key(d.rsn) in (select k from my_keys)
	  -- Bones is the /dink-check self-test item, not part of anyone's year.
	  and not (coalesce(d.item_id, 0) = 526 or lower(coalesce(d.item_name, '')) = 'bones')
	  -- Only drops that COUNTED: credited a tile (or part of a collect-N tile) or armed a
	  -- Battleship bomb. The table also holds drops that matched nothing (no_tile, duplicate,
	  -- timing…) and drops from unlisted test events — none of those are part of a year.
	  and d.outcome in ('credited', 'partial', 'consumed', 'bomb')
	  and not exists (select 1 from vs_events e where e.id = d.event_id and e.unlisted)
),
my_pulls as (
	select c.card_name, c.rarity, c.finish, c.pulled_at
	from vs_pack_open_cards c
	where c.user_id = (select uid from me) and c.pulled_at >= p_from and c.pulled_at < p_to
),
my_voice as (
	select channel_name, minutes_awarded, created_at
	from voice_activity_log
	where user_id::text = p_discord_id and created_at >= p_from and created_at < p_to
),
my_parties as (
	select m.party_id, p.boss_key
	from lfg_members m join lfg_parties p on p.id = m.party_id
	where m.user_id::text = p_discord_id and m.joined_at >= p_from and m.joined_at < p_to
),
stats as (
	select * from vs_wrapped_stats(p_from, p_to) where discord_id = p_discord_id
)
select jsonb_build_object(
	'discordId', p_discord_id,
	'name', coalesce((select rsn from me), (select rsn from players where discord_id::text = p_discord_id limit 1),
		(select discord_username from me)),
	'from', p_from,
	'to', p_to,

	-- Every stat the member has, with where it puts them in the clan and the clan total.
	-- A stat they never touched is simply absent (rank among members who have it at all).
	'stats', coalesce((
		select jsonb_object_agg(stat, jsonb_build_object(
			'value', value, 'rank', rank, 'members', members, 'total', total,
			'share', round(value / nullif(total, 0) * 100, 2)))
		from stats), '{}'::jsonb),

	'highlights', jsonb_build_object(
		'biggestDrop', (
			select jsonb_build_object('item', item_name, 'value', value, 'at', received_at)
			from my_drops order by value desc, received_at limit 1),
		'favouriteDrop', (
			select jsonb_build_object('item', item_name, 'times', count(*))
			-- Only drops worth 5,000 gp or more count (same rule as vs_wrapped_highlights_all).
			from my_drops where item_name is not null and value >= 5000
			group by item_name order by count(*) desc, item_name limit 1),
		'rarestPull', (
			select jsonb_build_object('card', card_name, 'rarity', rarity, 'finish', finish, 'at', pulled_at)
			from my_pulls where rarity <> 'elemental'
			order by array_position(array['bronze','iron','steel','mithril','adamant','rune','dragon','sr'], rarity) desc nulls last,
				pulled_at limit 1),
		'voiceChannel', (
			select jsonb_build_object('name', channel_name, 'minutes', sum(minutes_awarded))
			from my_voice where channel_name is not null
			group by channel_name order by sum(minutes_awarded) desc, channel_name limit 1),
		'voiceMonth', (
			select jsonb_build_object('month', to_char(date_trunc('month', created_at), 'YYYY-MM'), 'minutes', sum(minutes_awarded))
			from my_voice group by date_trunc('month', created_at)
			order by sum(minutes_awarded) desc, date_trunc('month', created_at) limit 1),
		'lfgBoss', (
			select jsonb_build_object('boss', boss_key, 'parties', count(*))
			from my_parties where boss_key is not null
			group by boss_key order by count(*) desc, boss_key limit 1),
		-- The clanmate they shared the most LFG parties with — kept even if they've since left.
		-- Leaving deletes the roster row (players) and archives it in clan_leavers, so
		-- `inClan` is "has a roster row" and a leaver's name + leave date come from the archive.
		'lfgBuddy', (
			select jsonb_build_object(
				'discordId', b.uid,
				'name', coalesce(pl.rsn, cl.rsn, vu.name, vn.username, b.uid),
				'parties', b.parties,
				'inClan', pl.found is not null,
				'leftAt', case when pl.found is null then cl.left_at end)
			from (
				select o.user_id::text as uid, count(distinct o.party_id) as parties
				from lfg_members o join my_parties mp on mp.party_id = o.party_id
				where o.user_id::text <> p_discord_id
				group by 1 order by 2 desc, 1 limit 1
			) b
			left join lateral (
				select 1 as found, rsn from players where discord_id::text = b.uid limit 1) pl on true
			left join lateral (
				select rsn, left_at from clan_leavers where discord_id::text = b.uid
				order by left_at desc limit 1) cl on true
			left join lateral (
				select coalesce(rsn, discord_username) as name from vs_users where discord_id::text = b.uid limit 1) vu on true
			left join lateral (
				select username from voice_activity_log where user_id::text = b.uid and username is not null
				order by created_at desc limit 1) vn on true),
		'biggestCrateWin', (
			select jsonb_build_object('kind', drop_type, 'item', item_name, 'amount', amount, 'chance', chance_percent, 'at', "timestamp")
			from lootcrate_rare_drops
			where user_id::text = p_discord_id and "timestamp" >= p_from and "timestamp" < p_to
			order by chance_percent asc nulls last, "timestamp" limit 1),
		'events', coalesce((
			select jsonb_agg(jsonb_build_object('name', e.name, 'kind', e.kind, 'startsAt', e.starts_at) order by e.starts_at)
			from vs_events e
			where e.id in (select s.event_id from vs_event_signups s where s.user_id = (select uid from me)
			                 and s.joined_at >= p_from and s.joined_at < p_to)
			  and not coalesce(e.unlisted, false) and coalesce(e.kind, '') <> 'signup'), '[]'::jsonb)
	)
);
$$;

revoke execute on function vs_wrapped_rsn_key(text) from public, anon, authenticated;
revoke execute on function vs_wrapped_stats(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function vs_wrapped_member(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function vs_wrapped_rsn_key(text) to service_role;
grant execute on function vs_wrapped_stats(timestamptz, timestamptz) to service_role;
grant execute on function vs_wrapped_member(text, timestamptz, timestamptz) to service_role;
