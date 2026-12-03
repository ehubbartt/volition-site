-- Volition Wrapped — who completed each TCG set first (docs/WRAPPED.md).
--
-- "Complete" means every card of the set in EVERY finish it can roll — the same 100% the
-- Collection tab shows. Which finishes a card can roll depends on its pack's slot config
-- (src/lib/cards/finishVariants.ts), so the site works the slots out and passes them in;
-- this function only reads the pull history and writes the answer onto the clan row.
--
--   p_slots  [{ "set": 1, "card": "<vs_cards.id>", "finish": "holo" }, …]  every required slot
--   p_names  { "1": "<pack name>", "2": "<pack name>" }
--   p_to     the year's cut-off (pulls after it are ignored)
--   p_exclude  ["<rsn>", …]  members who must not appear at all — testers who had the
--              cards before release (matched on RSN, ignoring case)
--
-- A member's completion time for a set is the moment they pulled the LAST slot they were
-- missing (the latest of their first pulls). "Both" is the later of their two set times.
-- Reads vs_pack_open_cards, so a card obtained any other way than opening a pack does not
-- count. Lands under data.tcg.firsts on the 'clan' row:
--   { "sets": [ { "set": 1, "name", "slots", "completed", "first": { "name", "at" } | null,
--                 "top": [ { "name", "at" } × up to 5, earliest first ] }, … ],
--     "both": { "completed", "first": { "name", "at" } | null, "top": [ … ] } }
--
-- Called by the generate endpoint after vs_wrapped_generate. Apply by hand (idempotent).

-- The first version took four arguments; drop it so the two can't be confused.
drop function if exists vs_wrapped_apply_tcg_firsts(integer, jsonb, jsonb, timestamptz);

create or replace function vs_wrapped_apply_tcg_firsts(
	p_year integer, p_slots jsonb, p_names jsonb, p_to timestamptz, p_exclude jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
as $$
declare
	v jsonb;
begin
	with slots as (
		select distinct (x->>'set')::int as s, x->>'card' as card_id, x->>'finish' as finish
		from jsonb_array_elements(p_slots) x
	),
	need as (select s, count(*)::int as n from slots group by s),
	excluded as (
		select u.id from vs_users u
		where lower(u.rsn) in (select lower(x) from jsonb_array_elements_text(coalesce(p_exclude, '[]'::jsonb)) x)
	),
	-- When each member first pulled each required slot.
	firsts as (
		select c.user_id, sl.s, sl.card_id, sl.finish, min(c.pulled_at) as t
		from vs_pack_open_cards c
		join slots sl on sl.card_id = c.card_id::text and sl.finish = coalesce(c.finish, 'normal')
		where c.pulled_at < p_to and c.user_id is not null
		  and c.user_id not in (select id from excluded)
		group by 1, 2, 3, 4
	),
	done as (
		select f.user_id, f.s, max(f.t) as at
		from firsts f join need n on n.s = f.s
		group by f.user_id, f.s, n.n
		having count(*) = n.n
	),
	both_done as (
		select a.user_id, greatest(a.at, b.at) as at
		from done a join done b on b.user_id = a.user_id
		where a.s = 1 and b.s = 2
	),
	who as (
		select u.id, coalesce(u.rsn, u.discord_username, 'Unknown') as name from vs_users u
	)
	select jsonb_build_object(
		'sets', coalesce((
			select jsonb_agg(jsonb_build_object(
				'set', n.s,
				'name', coalesce(p_names->>(n.s::text), 'Set ' || n.s),
				'slots', n.n,
				'completed', (select count(*) from done d where d.s = n.s),
				'first', (
					select jsonb_build_object('name', w.name, 'at', d.at)
					from done d join who w on w.id = d.user_id
					where d.s = n.s order by d.at, w.name limit 1),
				'top', coalesce((
					select jsonb_agg(jsonb_build_object('name', t.name, 'at', t.at) order by t.at, t.name)
					from (select w.name, d.at from done d join who w on w.id = d.user_id
					      where d.s = n.s order by d.at, w.name limit 5) t), '[]'::jsonb)
			) order by n.s) from need n), '[]'::jsonb),
		'both', jsonb_build_object(
			'completed', (select count(*) from both_done),
			'first', (
				select jsonb_build_object('name', w.name, 'at', b.at)
				from both_done b join who w on w.id = b.user_id
				order by b.at, w.name limit 1),
			'top', coalesce((
				select jsonb_agg(jsonb_build_object('name', t.name, 'at', t.at) order by t.at, t.name)
				from (select w.name, b.at from both_done b join who w on w.id = b.user_id
				      order by b.at, w.name limit 5) t), '[]'::jsonb))
	) into v;

	update vs_wrapped_snapshots
	set data = jsonb_set(data, array['tcg'], coalesce(data->'tcg', '{}'::jsonb) || jsonb_build_object('firsts', v), true)
	where year = p_year and discord_id = 'clan';

	return v;
end;
$$;

revoke execute on function vs_wrapped_apply_tcg_firsts(integer, jsonb, jsonb, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function vs_wrapped_apply_tcg_firsts(integer, jsonb, jsonb, timestamptz, jsonb) to service_role;
