# Volition Wrapped — data and queries

A yearly recap, clan-wide and per member, in the style of Spotify Wrapped. **Queries only so
far** — there is no page yet. This doc is the map of what the database can answer.

## The functions (`db/functions/`, applied by hand)

| Function | Returns |
|---|---|
| `vs_wrapped_clan(from, to)` | jsonb: clan totals and top-5 lists per source, plus clan "moments" (biggest drop, first SR pull, luckiest crate, biggest duel). |
| `vs_wrapped_stats(from, to)` | one row per **(member, stat)**: `value`, `rank` in the clan, `members` (how many have the stat at all), `total` (clan sum). |
| `vs_wrapped_member(discord_id, from, to)` | jsonb for one member: every stat with `value / rank / members / total / share` (%), plus personal `highlights`. |

Ranks only mean anything computed over everyone at once, so `vs_wrapped_member` filters
`vs_wrapped_stats` rather than counting one member alone. Ranks use `rank()`: ties share a
place. A member with 0 of a stat has no row for it (they are not "last of 400").

### Identity

Everything is keyed by **Discord id** (text). Bot tables store it as `user_id`; site tables store
`vs_users.id`, mapped through `vs_users.discord_id`; `vs_dink_drops` stores only the RSN Dink
reported, matched to `vs_users.rsn` / `players.rsn` with space, hyphen and underscore folded
(`vs_wrapped_rsn_key`) — Dink sends "Chest X-Ray", the roster says "Chest X Ray". Display names:
site RSN → roster RSN → Discord name → last voice username → the id.

## Per-member stats (`vs_wrapped_stats.stat`)

| stat | source | coverage in 2026 |
|---|---|---|
| `crate_opens` | `lootcrate_daily_users.opens_count` | full year (from Nov 2025) |
| `voice_minutes` | `voice_activity_log.minutes_awarded` | from Feb 26 |
| `tcg_cards` / `tcg_packs` / `tcg_rares` (dragon + SR) | `vs_pack_open_cards` | from Jun 10 (TCG launch) |
| `events_joined` | `vs_event_signups` (distinct events; signup forms — `kind = 'signup'` — excluded) | from the site launch |
| `event_tiles` | `vs_submissions` with `status = 'approved'` | from Jun 10 |
| `c4_pieces` | `vs_connect4_pieces.by_user_id` | Connect 4 events |
| `bs_hits` | `vs_battleship_shots` where `hit` | Battleship events |
| `drops` / `drop_value` | `vs_dink_drops` (not `reverted`, not Bones — the `/dink-check` self-test item) | from Jun 28; **tracked drops only** (event tiles + Battleship value floor), not all loot |
| `lfg_parties` | `lfg_members` (distinct parties) | see `lfg_members.joined_at` |
| `duel_wins` | `duel_notable` | **only duels of 100+ VP** are logged with a date |

### WiseOldMan — not in the database

EHB and XP gained come from WOM's group gains (`/groups/4765/gained?metric=ehb|overall&startDate=…&endDate=…`),
which returns **every member in one call** (438 rows). Rank and share for a member are computed
from that list in the site, the same way: sort by `gained`, rank = position, share = gained / sum.
Matching a WOM name to a member uses the same separator-folded RSN key.

## Personal highlights (`vs_wrapped_member.highlights`)

`biggestDrop`, `favouriteDrop` (most frequent tracked item), `rarestPull` (highest TCG rarity,
earliest on ties, elemental excluded), `voiceChannel`, `voiceMonth`, `lfgBoss`, `lfgBuddy` (the
clanmate sharing the most LFG parties — kept even if they left: `inClan` is false and `leftAt`
is set, from `clan_leavers`, since leaving deletes the `players` row), `biggestCrateWin` (lowest-chance logged roll), `events`
(the events they signed up for).

## Real-data notes (Dec 2026)

- About 84% of 2026 drops match a current member (129,106 of 153,327); the rest are RSNs no
  member holds now (ex-members, name changes). They count in clan totals, not in anyone's.
- Shares on big totals can be tiny (a 7k gp drop total is 0.00001% of the clan's 73.8b) — the
  rounded `share` reads 0; the page should word those, not print "0%".

## Not available

- **Rank or VP history** — `players.rank` / `players.points` hold the current value only, so "you
  went from Mithril to Rune" can't be shown (WOM's EHB gain is the nearest stand-in).
- **Full loot** — only tracked drops are stored; kill counts go to an external service.
- **Duel W/L for the year** — `duel_user_stats` is all-time; only big duels carry a date.

## Cost

`vs_wrapped_stats` aggregates every source (hundreds of thousands of rows) per call, and the
member function calls it. Fine for a cached page; if it gets slow, materialize
`vs_wrapped_stats` into a table once a day and read from that.
