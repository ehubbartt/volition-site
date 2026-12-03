# Volition Wrapped — frontend brief

> **Built** — as a modal opened from the home page rather than a `/wrapped` page. See
> [`WRAPPED.md`](WRAPPED.md#the-experience-home-page--modal) for what exists; this file is the
> original brief (payload shapes and wording rules still apply).

A handoff for whoever builds the Wrapped pages. **The data side is finished and live**; this
is only the presentation. Read [`WRAPPED.md`](WRAPPED.md) for how the numbers are made — this
doc is what you need to *show* them. Repo rules in [`../CLAUDE.md`](../CLAUDE.md) apply
(commit identity, no AI mentions, topical branch names, `npm run check` before pushing, update
the docs in the same commit).

## The goal

A Spotify-Wrapped-style recap of the year, for each member and for the clan:

- **Personal Wrapped** — "your 2026 in Volition": a sequence of cards, each one stat or
  highlight, showing **your value, where it places you in the clan, your share of the clan's
  total, and the clan total alongside**.
- **Clan Wrapped** — the clan's totals, top players per category, and the year's standout
  moments.

Wording matters. The maintainer's example of the *data* a card needs is "you gained 2,000,000 XP,
placing you at rank 50 in the clan" — but explicitly **not** that wording. Write lines that read
like a recap, e.g. *"2.0m XP this year — 50th in the clan, 0.5% of everything Volition gained
(42.2b)."* Lead with the member's number; rank, share and the clan total are supporting text.

## Where the data is

Everything is **pregenerated** into one table. A page load reads rows; it never counts.

### `vs_wrapped_snapshots`

| column | type | meaning |
|---|---|---|
| `year` | int | e.g. `2026` |
| `discord_id` | text | the member's Discord id, **or `'clan'`** for the clan row |
| `name` | text | display name at generation time (RSN from site / roster / leaver archive, else Discord or voice name) |
| `in_clan` | bool | on the clan roster (`players`) when generated. Ex-members still have a Wrapped |
| `data` | jsonb | the payload (shapes below) |
| `generated_at` | timestamptz | when it was built |

Primary key `(year, discord_id)`. RLS is deny-all; read it server-side with `db()` from
`src/lib/server/db.ts` (service role), like every other table.

**Look-up for the signed-in member:** `locals.user.discord_id` → `.eq('year', y).eq('discord_id', id)`.
Fetch the `'clan'` row too — the clan totals are already inside every member stat (`total`), but
the clan row carries the clan-wide extras (moments, top lists, EHB/XP leaderboards).

As of Dec 3, 2026: **679 member rows** for 2026 (348 currently in the clan) + the clan row.

### Never do this on a page load

Do **not** call `vs_wrapped_member`, `vs_wrapped_stats` or `vs_wrapped_clan` from the page — they
count every source for every member (hundreds of thousands of rows). They exist for generation
and ad-hoc checks. Do not recompute ranks or shares on the client either; they are in the row.

### Regenerating

`POST /api/admin/wrapped/generate?year=2026` (super admins; `src/lib/server/wrappedGenerate.ts`)
rebuilds the year in ~10 seconds. While the year is running the numbers are "the year so far"
(`data.to` is the cut-off); the maintainer runs it once after Jan 1 to freeze the year. The page
should show the cut-off when the year isn't over ("as of Dec 3").

## Member row: `data`

```jsonc
{
  "from": "2026-01-01T00:00:00+00:00",
  "to":   "2026-12-03T17:54:37+00:00",        // year so far until the final run
  "stats": {
    "<stat>": { "value": 30265, "rank": 7, "members": 327, "total": 1121950, "share": 2.6975 }
    // …one entry per stat the member HAS (see table); a stat they never did is ABSENT
  },
  "highlights": { /* see below — every key present, null when there is nothing */ }
}
```

Each stat:

- `value` — the member's number.
- `rank` — their place in the clan for that stat (1 = top). **Ties share a rank** (`rank()`), so
  two members can both be 1st.
- `members` — how many members have that stat at all (value > 0). "7th **of 327**".
- `total` — the clan's total for that stat.
- `share` — `value / total × 100`, rounded to 4 decimals. Can be `0` for a real but tiny share
  (a 5k gp drop total of a 73.8b clan total) — **never print "0%"**; say "a tiny slice" or drop
  the share line when it's under ~0.01%.

### The stats

| key | what it is | unit / display | coverage in 2026 | suggested label |
|---|---|---|---|---|
| `ehb` | Efficient hours bossed gained (WiseOldMan) | hours, fractional → round | full year | "hours of bossing" |
| `xp` | XP gained (WiseOldMan, overall) | raw XP → `2.0m`, `1.1b` | full year | "XP gained" |
| `crate_opens` | loot crates opened | count | full year | "loot crates opened" |
| `voice_minutes` | minutes in clan voice | **minutes → show hours** | from Feb 26 | "hours in voice" |
| `tcg_cards` | Volition TCG cards pulled | count | from Jun 10 (TCG launch) | "cards pulled" |
| `tcg_packs` | TCG packs opened | count | from Jun 10 | "packs opened" |
| `tcg_rares` | Dragon + SR pulls | count | from Jun 10 | "Dragon & SR pulls" |
| `events_joined` | events signed up for (signup forms excluded) | count | from Jun | "events played" |
| `event_tiles` | event tiles completed (approved submissions) | count | from Jun 10 | "event tiles completed" |
| `c4_pieces` | Connect 4 pieces claimed | count | Connect 4 events | "Connect 4 pieces" |
| `bs_hits` | Battleship hits | count | Battleship events | "Battleship hits" |
| `drops` | **tracked** Dink drops (see caveat) | count | from Jun 28 | "drops for the clan" |
| `drop_value` | gp value of those drops | gp → `1.2b` | from Jun 28 | "gp in event drops" |
| `lfg_parties` | LFG parties joined | count | — | "LFG parties joined" |
| `duel_wins` | duels won — **only duels of 100+ VP** are recorded | count | — | "big duels won" |

Coverage: when a source starts mid-year, say so softly on the card ("since the TCG launched in
June", "since voice tracking began in February"). The `from` on the clan row's sections
(`voice.since`, `tcg.since`, `drops.since`) has the exact first date.

**Drops caveat (important for wording):** the drop tracker only stores drops that counted toward
an event (an event tile, a personal board, or a Battleship value floor). It is **not** the
member's full loot, and big drops outside events are not in it. Call it "event drops" / "drops
for the clan", never "your loot". The Dink setup test item (Bones) is already excluded.

**EHB/XP:** ~94% of WiseOldMan's group matched a member; a member WOM couldn't match has no
`ehb`/`xp` key — skip those cards for them.

### Highlights

Every key is present; `null` (or `[]` for `events`) means "nothing to show" — skip that card.

```jsonc
"highlights": {
  "biggestDrop":    { "item": "Twisted bow", "value": 1400000000, "at": "…" },   // gp value; tracked drops only
  "favouriteDrop":  { "item": "Cowhide", "times": 39 },                          // most frequent tracked item (drops of 5k gp+ only)
  "rarestPull":     { "card": "Volition Logo", "rarity": "sr", "finish": "normal", "at": "…" },
  "voiceChannel":   { "name": "Canifis Cabin", "minutes": 15690 },              // favourite channel
  "voiceMonth":     { "month": "2026-04", "minutes": 12515 },                   // busiest month (YYYY-MM)
  "lfgBoss":        { "boss": "cox", "parties": 6 },                            // boss KEY, not a display name
  "lfgBuddy":       { "discordId": "…", "name": "diode ex", "parties": 8,
                      "inClan": false, "leftAt": "2026-09-24T15:21:34+00:00" },  // see below
  "biggestCrateWin":{ "kind": "vp", "item": null, "amount": 100, "chance": 0.4, "at": "…" },
  "events": [ { "name": "Volition DuoWolf", "kind": "duo", "startsAt": "…" } ]
}
```

- `rarestPull.rarity` is a key from `RARITIES` in `src/lib/cards/rarity.ts` (bronze → sr), which
  also has the label and colour for each tier. Elemental (event-only) is excluded. `finish` is
  `normal` / `holo` / `reverse` (see `src/lib/cards/finishes.ts`).
- `lfgBoss.boss` is an LFG boss key (`cox`, `tob`, …). Map it to a display name with the bot's
  LFG boss list — check how the site's LFG views label bosses before inventing names.
- `lfgBuddy` is their most-shared LFG partner **even if that person left**: `inClan: false` +
  `leftAt` (date they left; may be null if the bot never archived it). Show them, and note it
  gently ("…who has since moved on"). The maintainer asked for exactly this.
- `biggestCrateWin.kind`: `vp` (show `amount` VP), `item` (show `item`), `role` (the King Gamba
  role). `chance` is a percent — "a 0.4% roll".
- `events[].kind`: `bingo`, `connect4`, `battleship`, `duo`, `personal`, … — map to display
  names; look at how `/events` labels each kind before inventing new ones.
- Dates are ISO UTC strings.

## Clan row: `data` (`discord_id = 'clan'`)

The `vs_wrapped_clan()` object, plus WiseOldMan totals under `stats`:

```jsonc
{
  "from": "…", "to": "…",
  "stats": {
    "ehb": { "total": 87027.9, "members": 432, "top": [ { "name": "Iron Dan", "value": 1098.4 }, … ] },
    "xp":  { "total": 42165743765, "members": 438, "top": [ … ] }
  },
  "crates":  { "opens", "members", "top": [{ "name", "opens" }], "biggestVp": { "name", "amount", "at" } | null,
               "rarest": { "name", "kind", "item", "amount", "chance", "at" } | null },
  "voice":   { "since", "minutes", "members", "top": [{ "name", "minutes" }],
               "topChannel": { "name", "minutes" } | null, "busiestMonth": { "month", "minutes" } | null },
  "tcg":     { "since", "cards", "packs", "members", "byRarity": { "<rarity>": n },
               "top": [{ "name", "cards" }], "firstSr": { "name", "card", "at" } | null },
  "events":  { "run", "byKind": { "<kind>": n }, "players", "submissions", "approved",
               "topSubmitters": [{ "name", "approved" }] },
  "drops":   { "since", "count", "value", "biggest": { "name", "item", "value", "at" } | null,
               "topItems": [{ "item", "n" }], "topDroppers": [{ "name", "n", "value" }] },
  "lfg":     { "parties", "joins", "topBoss": { "boss", "parties" } | null, "top": [{ "name", "parties" }] },
  "duels":   { "notable", "biggest": { "winner", "loser", "wager", "at" } | null },
  "members": { "joinedSite", "onSite" }
}
```

Top lists hold 5 entries. Real 2026 headline figures (Dec 3): 87,028 EHB · 42.2b XP · 92,281 TCG
cards · 5,805 event tiles · ~18,700 voice hours · 26k loot crates · ~21,400 event drops worth 73.8b.

## How to build it (house patterns)

Follow the **instant-navigation recipe** in [`PAGES.md`](PAGES.md) — it is the standard for member pages:

1. **Data builder** `src/lib/server/wrapped.ts`: given the `SessionUser` and a year, read the
   member's row and the clan row from `vs_wrapped_snapshots`; return a typed payload. Wrap the
   clan row read in `microCached` (`src/lib/server/microCache.ts`) — it's the same for everyone.
2. **Endpoint** `src/routes/api/wrapped/+server.ts` with `memberEndpoint`; take `?year=`
   (default: the latest year that has rows), clamp it.
3. **Universal load** `src/routes/wrapped/+page.ts` via `instantLoad` (`guard: 'member'` lets a
   signed-in ex-member see theirs; `'onboarded'` would also require a finished profile — pick
   deliberately).
4. **Page** with `swrResource` + `Skeleton` while loading. States to handle: loading; no row for
   this member ("No Wrapped for you this year — …"); year still running ("so far, as of …").
5. Optional: let admins view another member's Wrapped (`?member=<discord_id>`, gate with
   `isAdmin`) — useful for checking the data, not required.

Types: write TS interfaces for the payload in the data builder; treat every stat and highlight
as optional/nullable.

### Styling and reusable pieces

- Use the CSS tokens in `src/app.css` (`--accent`, `--yellow`, `--surface`, `--surface-alt`,
  `--border`, `--muted`, `--font-heading` (`rsbold`), `--font-body`, `--ts` text shadow,
  `--radius`, `--shadow-card`). The site is OSRS-styled: `osrs-panel` + `osrs-titlebar` framed
  panels are the house container. Match it; don't import a new design system.
- `src/lib/StatCard.svelte` (big number + label, optional accent) and the `.stat-grid` utility.
- `src/lib/WikiImage.svelte` + `itemImageUrl(name)` from `$lib/wikiImage` for item icons (drops,
  crate items) — pass `fallback={nameInitials(name)}`.
- `RARITY_BY_KEY` in `$lib/cards/rarity.ts` for the rarest-pull card's colour and label. A card's
  art lives on `vs_cards` (look it up by name/id server-side if you want the picture).
- `RankBadge.svelte` / `rankImg()` in `$lib/ranks.ts` if you show the member's clan rank.
- Must work on a phone (most members will open it from Discord) — the snapshot is small, so a
  swipe/tap-through card sequence is cheap.

### Ideas worth doing (prioritised)

1. Personal card sequence: opener (name, year, cut-off) → EHB → XP → events (events played, tiles,
   your events list) → TCG (cards + rarest pull) → voice (hours + favourite channel + busiest
   month) → drops (biggest drop) → LFG (parties + buddy) → crates (opens + luckiest win) → outro.
   Skip any card whose stat/highlight is missing.
2. Clan Wrapped page: headline totals, top-5 boards, moments (biggest drop, first SR, luckiest
   crate, biggest duel).
3. A "share" view — a single summary card sized for a screenshot. (No server image generation
   exists for this yet; a CSS card members screenshot is enough for v1.)
4. Link to it from somewhere members will see it (home or /me) once it's ready — ask first.

## Testing locally

Staging may not have the Wrapped table/functions. Either apply `db/scripts/wrapped_snapshots.sql`
+ `db/functions/vs_wrapped_*.sql` to staging and run the generate endpoint there, or insert one
hand-made row that matches the shapes above. See [`DEV-PREVIEW.md`](DEV-PREVIEW.md) for running
the site against staging with dev-login and `npm run preview:shots -- /wrapped` for screenshots.
Check the empty states (a member with only one or two stats, no highlights, no `ehb`) — 679
members have rows but most have only a few stats.

## Done when

- `/wrapped` shows the signed-in member's Wrapped from `vs_wrapped_snapshots`, and a clan view;
  no live counting on load.
- Every stat card shows value + rank ("of N") + share (worded, no "0%") + the clan total.
- Missing stats/highlights are skipped, not shown as zeros; ex-member buddy is labelled.
- Drops are worded as event drops; mid-year sources say when they started.
- Works on a phone; uses the house tokens; `npm run check` is clean.
- `docs/WRAPPED.md` (and the doc map in `CLAUDE.md` / `docs/ARCHITECTURE.md`) updated for the page.
