-- Volition Wrapped snapshots: each member's finished Wrapped for a year, generated ONCE and
-- read by the page (docs/WRAPPED.md). Counting every source for every member is the only way
-- to rank them, so it must not happen per page load — vs_wrapped_generate() fills this table
-- in one pass, and the site adds WiseOldMan's EHB/XP gains on top (vs_wrapped_apply_wom).
--
-- One row per (year, member), keyed by Discord id, plus one row with discord_id = 'clan' for
-- the clan-wide numbers. `data` is the payload:
--   member: { stats: { <stat>: {value, rank, members, total, share} }, highlights: {...} }
--   clan:   vs_wrapped_clan()'s object, plus stats.ehb / stats.xp {total, members, top}
--
-- Apply by hand in the Supabase SQL editor (idempotent).

create table if not exists vs_wrapped_snapshots (
	year integer not null,
	discord_id text not null,
	-- Display name at generation time (RSN, else Discord/voice name).
	name text,
	-- On the clan roster (players) when generated. Members who left still get a Wrapped.
	in_clan boolean not null default false,
	data jsonb not null default '{}'::jsonb,
	generated_at timestamptz not null default now(),
	primary key (year, discord_id)
);

-- Deny-all RLS, same posture as every vs_ table (see enable_rls.sql): the site reads and
-- writes via service_role only.
alter table vs_wrapped_snapshots enable row level security;

-- PostgREST caches the schema; without this the new table 404s until restart.
notify pgrst, 'reload schema';
