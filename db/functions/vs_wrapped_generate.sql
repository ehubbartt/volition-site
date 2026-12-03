-- Volition Wrapped — pregeneration (docs/WRAPPED.md). Needs vs_wrapped_member.sql (for
-- vs_wrapped_rsn_key + vs_wrapped_stats), vs_wrapped_clan.sql and
-- db/scripts/wrapped_snapshots.sql applied first.
--
--   vs_wrapped_rsn_map()                     RSN key → Discord id, for every name a member
--                                            is known by (site account first, then roster,
--                                            then the leaver archive).
--   vs_wrapped_highlights_all(from, to)      every member's personal highlights in ONE pass
--                                            (set-based; vs_wrapped_member does one member).
--   vs_wrapped_generate(year)                rebuilds the year's vs_wrapped_snapshots rows:
--                                            stats + highlights per member, and the clan row.
--   vs_wrapped_apply_wom(year, stat, gains)  merges a WiseOldMan group-gains list (passed in by
--                                            the site — the database can't call WOM) into the
--                                            rows as stats.<stat>, ranked, plus clan totals.
--
-- Run order (the site's generate step does both): select vs_wrapped_generate(2026);
-- then vs_wrapped_apply_wom(2026, 'ehb', …) and (2026, 'xp', …).

create or replace function vs_wrapped_rsn_map()
returns table (k text, did text)
language sql
stable
as $$
	select distinct on (k) k, did from (
		select vs_wrapped_rsn_key(rsn) as k, discord_id::text as did, 1 as pri
		from vs_users where discord_id is not null and rsn is not null
		union all
		select vs_wrapped_rsn_key(rsn), discord_id::text, 2
		from players where discord_id is not null and rsn is not null
		union all
		select vs_wrapped_rsn_key(rsn), discord_id::text, 3
		from clan_leavers where discord_id is not null and rsn is not null
	) x where k is not null
	order by k, pri
$$;

create or replace function vs_wrapped_highlights_all(p_from timestamptz, p_to timestamptz)
returns table (discord_id text, highlights jsonb)
language sql
stable
as $$
with
ids as (select id as uid, discord_id::text as did from vs_users where discord_id is not null),
rmap as (select * from vs_wrapped_rsn_map()),
drops as (
	select m.did, d.item_name, coalesce(d.value, 0)::numeric as value, d.received_at
	from vs_dink_drops d join rmap m on m.k = vs_wrapped_rsn_key(d.rsn)
	where d.received_at >= p_from and d.received_at < p_to and coalesce(d.outcome, '') <> 'reverted'
	  and not (coalesce(d.item_id, 0) = 526 or lower(coalesce(d.item_name, '')) = 'bones')
	  -- Only drops that COUNTED: credited a tile (or part of a collect-N tile) or armed a
	  -- Battleship bomb. The table also holds drops that matched nothing (no_tile, duplicate,
	  -- timing…) and drops from unlisted test events — none of those are part of a year.
	  and d.outcome in ('credited', 'partial', 'consumed', 'bomb')
	  and not exists (select 1 from vs_events e where e.id = d.event_id and e.unlisted)
),
biggest_drop as (
	select distinct on (did) did, jsonb_build_object('item', item_name, 'value', value, 'at', received_at) as j
	from drops order by did, value desc, received_at
),
fav_drop as (
	select distinct on (did) did, jsonb_build_object('item', item_name, 'times', n) as j
	-- Only drops worth 5,000 gp or more count, so a pile of cowhides can't be the favourite.
	from (select did, item_name, count(*) as n from drops
	      where item_name is not null and value >= 5000 group by 1, 2) t
	order by did, n desc, item_name
),
rarest_pull as (
	select distinct on (i.did) i.did,
		jsonb_build_object('card', c.card_name, 'rarity', c.rarity, 'finish', c.finish, 'at', c.pulled_at) as j
	from vs_pack_open_cards c join ids i on i.uid = c.user_id
	where c.pulled_at >= p_from and c.pulled_at < p_to and c.rarity <> 'elemental'
	order by i.did,
		array_position(array['bronze','iron','steel','mithril','adamant','rune','dragon','sr'], c.rarity) desc nulls last,
		c.pulled_at
),
voice as (
	select user_id::text as did, channel_name, minutes_awarded, created_at
	from voice_activity_log where created_at >= p_from and created_at < p_to
),
voice_channel as (
	select distinct on (did) did, jsonb_build_object('name', channel_name, 'minutes', m) as j
	from (select did, channel_name, sum(minutes_awarded) as m from voice where channel_name is not null group by 1, 2) t
	order by did, m desc, channel_name
),
voice_month as (
	select distinct on (did) did, jsonb_build_object('month', to_char(mo, 'YYYY-MM'), 'minutes', m) as j
	from (select did, date_trunc('month', created_at) as mo, sum(minutes_awarded) as m from voice group by 1, 2) t
	order by did, m desc, mo
),
parties as (
	select m.user_id::text as did, m.party_id, p.boss_key
	from lfg_members m join lfg_parties p on p.id = m.party_id
	where m.joined_at >= p_from and m.joined_at < p_to
),
lfg_boss as (
	select distinct on (did) did, jsonb_build_object('boss', boss_key, 'parties', n) as j
	from (select did, boss_key, count(*) as n from parties where boss_key is not null group by 1, 2) t
	order by did, n desc, boss_key
),
-- Most-shared LFG partner, kept even if they've left: leaving deletes the players row and
-- archives it in clan_leavers, so in_clan = "has a roster row" and a leaver's name + date
-- come from the archive.
buddy as (
	select distinct on (a.did) a.did, b.user_id::text as bid, count(distinct a.party_id) as n
	from parties a join lfg_members b on b.party_id = a.party_id and b.user_id::text <> a.did
	group by a.did, b.user_id
	order by a.did, count(distinct a.party_id) desc, b.user_id::text
),
buddy_j as (
	select bu.did, jsonb_build_object(
		'discordId', bu.bid,
		'name', coalesce(pl.rsn, cl.rsn, vu.name, vn.username, bu.bid),
		'parties', bu.n,
		'inClan', pl.found is not null,
		'leftAt', case when pl.found is null then cl.left_at end) as j
	from buddy bu
	left join lateral (select 1 as found, rsn from players where discord_id::text = bu.bid limit 1) pl on true
	left join lateral (select rsn, left_at from clan_leavers where discord_id::text = bu.bid
	                   order by left_at desc limit 1) cl on true
	left join lateral (select coalesce(rsn, discord_username) as name from vs_users
	                   where discord_id::text = bu.bid limit 1) vu on true
	-- Last resort, as in vs_wrapped_member: the name voice tracking last saw.
	left join lateral (select username from voice_activity_log
	                   where user_id::text = bu.bid and username is not null
	                   order by created_at desc limit 1) vn on true
),
crate_win as (
	select distinct on (user_id::text) user_id::text as did, jsonb_build_object(
		'kind', drop_type, 'item', item_name, 'amount', amount, 'chance', chance_percent, 'at', "timestamp") as j
	from lootcrate_rare_drops
	where "timestamp" >= p_from and "timestamp" < p_to
	order by user_id::text, chance_percent asc nulls last, "timestamp"
),
events as (
	select i.did, jsonb_agg(jsonb_build_object('name', e.name, 'kind', e.kind, 'startsAt', e.starts_at)
	                        order by e.starts_at) as j
	from vs_event_signups s
	join ids i on i.uid = s.user_id
	join vs_events e on e.id = s.event_id
	where s.joined_at >= p_from and s.joined_at < p_to
	  and not coalesce(e.unlisted, false) and coalesce(e.kind, '') <> 'signup'
	group by i.did
),
everyone as (
	select did from biggest_drop union select did from rarest_pull union select did from voice_channel
	union select did from lfg_boss union select did from buddy union select did from crate_win
	union select did from events
)
select ev.did, jsonb_build_object(
	'biggestDrop', bd.j, 'favouriteDrop', fd.j, 'rarestPull', rp.j,
	'voiceChannel', vc.j, 'voiceMonth', vm.j, 'lfgBoss', lb.j, 'lfgBuddy', bj.j,
	'biggestCrateWin', cw.j, 'events', coalesce(e.j, '[]'::jsonb))
from everyone ev
left join biggest_drop bd on bd.did = ev.did
left join fav_drop fd on fd.did = ev.did
left join rarest_pull rp on rp.did = ev.did
left join voice_channel vc on vc.did = ev.did
left join voice_month vm on vm.did = ev.did
left join lfg_boss lb on lb.did = ev.did
left join buddy_j bj on bj.did = ev.did
left join crate_win cw on cw.did = ev.did
left join events e on e.did = ev.did
where ev.did is not null
$$;

create or replace function vs_wrapped_generate(p_year integer)
returns jsonb
language plpgsql
as $$
declare
	v_from timestamptz := make_timestamptz(p_year, 1, 1, 0, 0, 0, 'UTC');
	-- The year so far while it is still running.
	v_to timestamptz := least(make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'UTC'), now());
	v_members integer;
begin
	-- Rebuild the whole year: a member who no longer has any stat must not keep an old row.
	delete from vs_wrapped_snapshots where year = p_year;

	create temp table _wrapped_stats on commit drop as
		select * from vs_wrapped_stats(v_from, v_to);

	insert into vs_wrapped_snapshots (year, discord_id, name, in_clan, data, generated_at)
	select p_year, coalesce(st.discord_id, h.discord_id),
		-- An RSN from anywhere (site, roster, leaver archive) beats a Discord or voice name.
		coalesce(u.rsn, pl.rsn, cl.rsn, st.name, u.name, coalesce(st.discord_id, h.discord_id)),
		pl.found is not null,
		jsonb_build_object(
			'from', v_from, 'to', v_to,
			'stats', coalesce(st.stats, '{}'::jsonb),
			'highlights', coalesce(h.highlights, '{}'::jsonb)),
		now()
	from (
		select discord_id, max(name) as name, jsonb_object_agg(stat, jsonb_build_object(
			'value', value, 'rank', rank, 'members', members, 'total', total,
			'share', round(value / nullif(total, 0) * 100, 4))) as stats
		from _wrapped_stats group by discord_id
	) st
	full join vs_wrapped_highlights_all(v_from, v_to) h on h.discord_id = st.discord_id
	left join lateral (select 1 as found, rsn from players
	                   where discord_id::text = coalesce(st.discord_id, h.discord_id) limit 1) pl on true
	left join lateral (select rsn from clan_leavers where discord_id::text = coalesce(st.discord_id, h.discord_id)
	                   order by left_at desc limit 1) cl on true
	left join lateral (select rsn, coalesce(rsn, discord_username) as name from vs_users
	                   where discord_id::text = coalesce(st.discord_id, h.discord_id) limit 1) u on true
	where coalesce(st.discord_id, h.discord_id) is not null;

	get diagnostics v_members = row_count;

	insert into vs_wrapped_snapshots (year, discord_id, name, in_clan, data, generated_at)
	values (p_year, 'clan', 'Volition', true, vs_wrapped_clan(v_from, v_to), now());

	return jsonb_build_object('year', p_year, 'from', v_from, 'to', v_to, 'members', v_members);
end;
$$;

-- p_gains: WiseOldMan's group-gains response as [{ "name": displayName, "gained": n }, …].
-- p_stat: the key it lands under ('ehb' or 'xp'). Ranked over everyone WOM returned with a
-- gain; a WOM name that matches no member still counts toward the clan total and the ranks.
create or replace function vs_wrapped_apply_wom(p_year integer, p_stat text, p_gains jsonb)
returns jsonb
language plpgsql
as $$
declare
	v_matched integer;
	v_ranked integer;
begin
	create temp table _wom on commit drop as
	with g as (
		select x->>'name' as name, (x->>'gained')::numeric as gained
		from jsonb_array_elements(p_gains) x
		where (x->>'gained') is not null and (x->>'gained')::numeric > 0
	)
	select g.name, g.gained,
		rank() over (order by g.gained desc)::int as rank,
		count(*) over ()::int as members,
		sum(g.gained) over () as total,
		m.did
	from g left join vs_wrapped_rsn_map() m on m.k = vs_wrapped_rsn_key(g.name);

	select count(*) into v_ranked from _wom;

	-- Attach to every member row (two WOM names on one member: keep their larger gain);
	-- a member WOM knows but who had no other activity gets a row of their own.
	insert into vs_wrapped_snapshots (year, discord_id, name, in_clan, data, generated_at)
	select p_year, w.did, w.name, exists (select 1 from players where discord_id::text = w.did),
		jsonb_build_object('stats', jsonb_build_object(p_stat, w.obj), 'highlights', '{}'::jsonb), now()
	from (
		select distinct on (did) did, name, jsonb_build_object(
			'value', gained, 'rank', rank, 'members', members, 'total', total,
			'share', round(gained / nullif(total, 0) * 100, 4)) as obj
		from _wom where did is not null
		order by did, gained desc
	) w
	on conflict (year, discord_id) do update
		set data = jsonb_set(vs_wrapped_snapshots.data, array['stats', p_stat], excluded.data->'stats'->p_stat, true);

	get diagnostics v_matched = row_count;

	-- Clan row: total, how many members gained, and the top five.
	update vs_wrapped_snapshots
	set data = jsonb_set(data, array['stats'], coalesce(data->'stats', '{}'::jsonb) || jsonb_build_object(p_stat,
		jsonb_build_object(
			'total', (select coalesce(sum(gained), 0) from _wom),
			'members', v_ranked,
			'top', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'value', gained) order by gained desc)
			                 from (select name, gained from _wom order by gained desc limit 5) t), '[]'::jsonb))), true)
	where year = p_year and discord_id = 'clan';

	return jsonb_build_object('stat', p_stat, 'ranked', v_ranked, 'matchedMembers', v_matched);
end;
$$;

revoke execute on function vs_wrapped_rsn_map() from public, anon, authenticated;
revoke execute on function vs_wrapped_highlights_all(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function vs_wrapped_generate(integer) from public, anon, authenticated;
revoke execute on function vs_wrapped_apply_wom(integer, text, jsonb) from public, anon, authenticated;
grant execute on function vs_wrapped_rsn_map() to service_role;
grant execute on function vs_wrapped_highlights_all(timestamptz, timestamptz) to service_role;
grant execute on function vs_wrapped_generate(integer) to service_role;
grant execute on function vs_wrapped_apply_wom(integer, text, jsonb) to service_role;
