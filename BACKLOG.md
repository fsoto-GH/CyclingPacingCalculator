# Backlog

Ideas agreed for later. Not started.

## Admin config tab for user permissions

Today feature flags (`enable_google_places`, `enable_google_maps`,
`enable_google_geocoding`, `enable_realtime_view`, `enable_ai_assistant`) are
changed by editing the `user_flags` table by hand. Idea: an admin-only tab
listing users and their flags with toggles.

Things to look into when it's picked up:

- How to mark an admin: an `is_admin` flag vs an allow-list in `Settings`.
- Backend `GET/PATCH /v1/admin/user_flags`, guarded by a new
  `get_admin_user` dependency in `deps.py`.
- An audit trail: `updated_at` exists; maybe add `updated_by`.
- Whether flag changes should apply without signing in again (flags currently
  arrive only through `/v1/auth/sync`).

## AI assistant: next phases

Phase 0 (validation) and Phase 1 (bulk edits, guide answers, saved chats, model
and effort choice) are done. The full plan covers Phases 0 to 3, including how it all works. It is on
the developer's machine, not in this repo:
`~/.claude/plans/i-d-like-to-work-agile-island-of-ab39d38d-b38d-4cde-ad17-54e47426ba5b.md`.
Its line numbers are from before Phase 1.

Rules that carry over: the rider's own key, called straight from the browser;
every edit previewed with Apply/Discard and Undo; never send raw GPX points;
keep the system prompt and tool list identical between requests so they stay
cached; update the guide with each phase.

### Phase 2: plan review

A read-only `check_plan` tool runs fixed checks in code. The assistant explains
the results and can suggest fixes through `propose_edits`. Checks:

- Stops closed at their ETA, or near opening or closing by the rider's margins.
- Split distances that don't add up to the route's length.
- Long stretches with no open stop: over 3 h is a light note ("worth carrying
  extra"), over 6 h a warning.
- More than 24 h without sleep: a warning.
- Riding at night (`frontend/src/calculator/sun.ts`).
- Unlikely values, such as a speed of 300 or 10,000 min of down time. These are
  warnings only, never field errors.

Decided:

- The three limits above (3 h, 6 h, 24 h) are defaults. Riders can change them
  in Settings, and the assistant gets the rider's own values.
- Opening hours come from `stopEtaInfo` / `stopStatusAt`
  (`frontend/src/calculator/openingHours.ts`), as everywhere else in the app.

To look into:

- Per-split climbing, grade and surface figures, already worked out from the
  route, could go to the assistant here.

### Phase 3: plan builder

The assistant asks the essentials (split length, stop time, sleep), then builds
a draft with a new `replace_plan_structure` edit, using `planQuickSetup` and
`buildQuickSetupSegments` (`frontend/src/calculator/quickSetup.ts`). It works
only on the route already loaded; it can't plan new roads. It also needs two small
read-only tools: a short elevation profile for part of the route, and the towns
and stops along it.

## Realtime: time to make up and time banked

A ride's snapshot already stores what this needs (`adjustmentSec` and
`sleepSec` per checkpoint). Idea: under the ahead/behind status, say where the
rider can win time back, or how much is in hand.

- Time available is the planned adjustment time still ahead. The current stop
  counts until a departure is logged; negative adjustments don't count.
- 5 min behind, with 10 min at B and 20 at C: "Cut 5 min at B or C to get back
  on plan."
- 20 min behind, with 5 min at B and 10 at C: 15 min can be won back, so
  "Skipping both stops gets you to 5 min behind."
- Ahead: "12 min banked."
- Sleep is stored apart and never suggested by default.

## Realtime: opening the site with no signal

An open page keeps working offline, but a reload without signal fails. iPhones
do reload background tabs, so this is the main gap in the first version. It
needs a service worker that caches the app. Things to look into: how a new
version replaces the cached one, and Font Awesome, which loads from its own
site.

## Realtime: training ride

A way to try a ride without touching the plan's own: practise logging, or see
how the tab behaves, and throw it away afterwards. A plan has one ride at most,
so this needs a mark on the ride or a place of its own.

## Realtime: map and position

The tab hides the course map. In this order:

1. A small map under the next-stop card, from the last checkpoint to the next,
   collapsed on the phone. Checkpoints already carry `lat` and `lon`; the line
   itself comes from the plan's route, which may not be loaded.
2. The rider's position on it, asked for once and kept on the phone. Where the
   route overlaps itself, the last logged checkpoint tells which pass it is.

## Realtime: smaller ideas

- A view-only link for the crew.
- Weather on the next-stop card.
- ETAs from the rider's actual pace instead of the plan moved by the delay.

## Cue sheet: intermediate stop ETA

With adjustment time on a split, the cue sheet's ETA for that split's
intermediate stop is later than the Race Sheet's. `computeIntermediateStop`
(`frontend/src/calculator/cueSheetGenerator.ts`) spreads the adjustment along
the split (it uses `end_time`); the Race Sheet leaves it out
(`adjustment_start`). `locateIntermediateStop`
(`frontend/src/calculator/intermediateStop.ts`) could replace it.
