# Volition Wrapped — data and queries

A yearly recap, clan-wide and per member, in the style of Spotify Wrapped. This doc is the
map of what the database can answer, how the year's numbers are pregenerated, and how the
modal on the home page plays them. [`WRAPPED-FRONTEND.md`](WRAPPED-FRONTEND.md) is the
original brief for the presentation (payload shapes, wording rules).

## The experience (home page → modal)

There is no `/wrapped` page. Signed-in members get a **Volition Wrapped** banner on `/`
whenever a year has been generated; pressing it loads the snapshot behind an OSRS-style
loading bar and opens a full-screen, tap-through modal — one slide per stat, each with its own
colour, background effect and reveal, then the clan's year, then a screenshot card.

| Piece | Where | Does |
|---|---|---|
| Banner flag | `/api/home?part=main` → `wrapped: { year, stamp }` (`latestWrapped()`, micro-cached) | Newest year with a clan row and when it was generated; `null` (or a failed read) hides the banner. |
| Data builder | `src/lib/server/wrapped.ts` → `buildWrappedData` | Reads the member row + the micro-cached clan row from `vs_wrapped_snapshots`. Drops malformed/zero stats, looks up the rarest pull's card art. **Never** calls the counting functions. |
| Endpoint | `GET /api/wrapped?year=&member=` (`memberEndpoint`) | `year` is clamped to generated years; `member=<discord id>` is honoured for admins only. |
| Launcher | `src/lib/wrapped/WrappedLauncher.svelte` | The banner, the loading sequence (fetch + image preload, minimum ~2.6s), error/retry. Fetches only on press, and keeps the payload in `localStorage` (per member, per year) until the year's `stamp` changes — i.e. until the next regenerate — so reopening costs no request and skips the loading sequence. The payload carries the `stamp` of the clan row it was built from, and generation re-stamps that row as its last step, so a copy fetched mid-generation or from a briefly cached row is never kept. `/?wrapped` opens it on arrival (for Discord links); `&member=` passes through. |
| Slides | `src/lib/wrapped/slides.ts` → `buildSlides` | Payload → ordered slide descriptors. **All copy and all skip rules live here.** |
| Modal | `src/lib/wrapped/WrappedExperience.svelte` | Renders descriptors; navigation (tap right/left third, swipe, arrows/space, Esc), progress segments, staggered reveals. |
| Effects | `src/lib/wrapped/WrappedFx.svelte`, `CountUp.svelte` | CSS-only particle layers (hitsplats, XP drops, discs, cards, equalizer, coins…) and the rolling numbers. Both stand still under `prefers-reduced-motion`. |
| Wording | `src/lib/wrapped/format.ts` | `compact` (2.0m / 1.1b), `place` ("7th of 327"), `shareOf` (never "0%" — under 0.01% reads "a tiny slice"), LFG boss and event-kind names. |

Slide order: intro (name, year, "so far — as of …" while the year runs) → bossing → XP →
events → TCG (card flip to the rarest pull) → voice → event drops → LFG (buddy, noted gently
if they left) → crates & duels → the member's **title** (from the stat they place best in,
`bestStat`) → clan totals → clan top-5 boards → moments → TCG set firsts → the screenshot card. A slide whose
stat/highlight is missing is skipped; a member with no row gets the intro and the clan slides.

**Access:** open to every signed-in member. `canSeeWrapped` in `src/lib/server/wrapped.ts` gates
both the banner and `/api/wrapped` (403); set the `WRAPPED_ACCESS` env var to a comma-separated
list of Discord ids to pull it back to testers (unset or `all` = everyone).

The drops slide's footnote quotes the 100k floor — keep it in step with
`vs_wrapped_min_drop_gp()`.

**Admin preview:** on any member's profile (`/u/[rsn]`) admins get the same banner, opening
*that member's* Wrapped exactly as they will see it. The profile load only returns the banner
data to admins, and `/api/wrapped?member=` re-checks `isAdmin` — admins can preview others even
if `WRAPPED_ACCESS` has narrowed it; their own still follows `canSeeWrapped`.

To add a stat: add its key to `WRAPPED_STAT_KEYS` (server) and its entries to `TOTAL`, `LABEL`
and `TITLES` in `slides.ts` (the `Record` types make the compiler list what's missing), then
place it on a slide.

## Pregeneration (what the page will read)

Ranking a member means counting every source for **every** member, so it is done once into
`vs_wrapped_snapshots` (`db/scripts/wrapped_snapshots.sql`), never per page load. One row per
`(year, discord_id)` with the member's finished Wrapped in `data` (`{ from, to, stats, highlights }`),
`name` (an RSN from any source beats a Discord/voice name) and `in_clan` (has a `players` row —
members who left still get a Wrapped). One extra row, `discord_id = 'clan'`, holds
`vs_wrapped_clan()` plus `stats.ehb` / `stats.xp` `{ total, members, top }`.

**Generate:** `POST /api/admin/wrapped/generate?year=2026` (super admins; `wrappedGenerate.ts`) runs
`vs_wrapped_generate(year)` — rebuilds the year's rows in one pass (`vs_wrapped_highlights_all` is
the set-based twin of `vs_wrapped_member`'s highlights, with the same tie-breaks, so both always
agree) — then fetches WiseOldMan's group gains for EHB and XP and merges them with
`vs_wrapped_apply_wom(year, stat, gains)`: ranked over everyone WOM returned with a gain, matched to
members by separator-folded RSN (site, roster, then leaver archive), a WOM-only member gets a row of
their own, an unmatched name still counts toward totals and ranks. Re-runnable any time. While the
year is running the window is "the year so far"; generate once after Jan 1 to freeze it.
If step 1 outlives the API's statement timeout, run `select vs_wrapped_generate(2026);` in the SQL
editor and call the endpoint with `&skipDb=1` for the WOM step.

### TCG set firsts

The clan row's `tcg.firsts` lists the first five members to complete each of the first two TCG
sets, and the first five to complete both (`top`, earliest first; `first` is the winner). The
slide shows them as tabs. A **set** is a released, non-elemental pack; the two used are the two
that were opened earliest. **Complete** is every card in every finish it can roll (the Collection
tab's 100%). The generate step works out the required `(card, finish)` slots with
`possibleFinishes` (`tcgSetSlots` in `wrappedGenerate.ts`) and passes them to
`vs_wrapped_apply_tcg_firsts` (`db/functions/vs_wrapped_tcg_firsts.sql`), which reads
`vs_pack_open_cards`: a member's time for a set is when they pulled their last missing slot.
Only pack pulls count. Testers who had the cards before release are left out by RSN
(`TCG_FIRSTS_EXCLUDED_RSNS` in `wrappedGenerate.ts`). The generate result reports the sets it used under `tcgFirsts`.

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
site RSN → roster RSN → leaver archive (`clan_leavers` — leaving deletes the roster row) → Discord
name → last voice username → the id. The clan row's lists and moments use the same chain (the
`names` CTE in `vs_wrapped_clan`). An id that survives all of that is shown as "a former member"
by the modal (`who()` in `format.ts`), never as digits.

## Per-member stats (`vs_wrapped_stats.stat`)

| stat | source | coverage in 2026 |
|---|---|---|
| `crate_opens` | `lootcrate_daily_users.opens_count` | full year (from Nov 2025) |
| `voice_minutes` | `voice_activity_log.minutes_awarded` | from Feb 26 |
| `tcg_cards` / `tcg_packs` / `tcg_rares` (dragon + SR) | `vs_pack_open_cards` | from Jun 10 (TCG launch) |
| `events_joined` | `vs_event_signups` (distinct events; signup forms — `kind = 'signup'` — excluded) | from the site launch |
| `event_tiles` | approved rows in `vs_submissions` (manual proof and auto Dink credits; `test` rows excluded; a team tile counts for the submitter only) and `vs_bingo_completions`. `vs_team_completions` is not read — the table does not exist in the database | from Jun 10 |
| `c4_pieces` | `vs_connect4_pieces.by_user_id` | Connect 4 events |
| `bs_hits` | `vs_battleship_shots` where `hit` | Battleship events |
| `drops` / `drop_value` | `vs_dink_drops` rows worth at least `vs_wrapped_min_drop_gp()` (100,000 gp; defined in `vs_wrapped_member.sql`), not `reverted`, never Bones. The verdict (`outcome`) is deliberately ignored: most big drops are `no_tile` (2026: 23.7k of 24.7k rows), and filtering to credited drops lost 75% of the value | from Jun 28; **Dink-tracked drops only**, not all loot |
| `lfg_parties` | `lfg_members` (distinct parties) | see `lfg_members.joined_at` |
| `duel_wins` | `duel_notable` | **only duels of 100+ VP** are logged with a date |

### WiseOldMan — fetched at generation time

EHB and XP gained come from WOM's group gains (`/groups/4765/gained?metric=ehb|overall&startDate=…&endDate=…`),
which returns **every member in one call** (~438 rows). The generate step passes that list to
`vs_wrapped_apply_wom`, which lands it as `stats.ehb` / `stats.xp` with the same
`value / rank / members / total / share` shape as every other stat.

## Personal highlights (`vs_wrapped_member.highlights`)

`biggestDrop`, `favouriteDrop` (most frequent tracked item among counted drops), `rarestPull` (highest TCG rarity,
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
