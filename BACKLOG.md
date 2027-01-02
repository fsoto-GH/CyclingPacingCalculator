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

Phase 0 (validation), Phase 1 (bulk edits, guide answers, saved chats, model
and effort choice) and Phase 2 (plan review: `check_plan`, in
`frontend/src/ai/planChecks.ts`) are done. The full plan covers Phases 0 to 3, including how it all works. It is on
the developer's machine, not in this repo:
`~/.claude/plans/i-d-like-to-work-agile-island-of-ab39d38d-b38d-4cde-ad17-54e47426ba5b.md`.
Its line numbers are from before Phase 1.

Rules that carry over: the rider's own key, called straight from the browser;
every edit previewed with Apply/Discard and Undo; never send raw GPX points;
keep the system prompt and tool list identical between requests so they stay
cached; update the guide with each phase.

### More for plan reviews

Per-split climbing, grade and surface figures, already worked out from the
route, could go to the assistant with the plan (`get_plan`), so it can judge
whether a split's speed and stop time suit the terrain. Look at how much each
request would grow first.

### Phase 3: plan builder

The assistant asks the essentials (split length, stop time, sleep), then builds
a draft with a new `replace_plan_structure` edit, using `planQuickSetup` and
`buildQuickSetupSegments` (`frontend/src/calculator/quickSetup.ts`). It works
only on the route already loaded; it can't plan new roads. It also needs two small
read-only tools: a short elevation profile for part of the route, and the towns
and stops along it.

## Home Screen app

The site opens with no signal in a browser tab, but isn't set up to be added to
the Home Screen: it has no web app manifest, and signing in from there is
untested. On an iPhone such an icon probably keeps its own storage, so the
rider would sign in and open the ride there separately.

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

## My Plans: archive

Consider an archive flag for plans, so finished or old ones can leave the main
list. Today the only way is to delete them, which deletes their ride too.

Things to look into when it's picked up:

- An `is_archived` column beside `is_pinned`, set through the same
  `updateRacePlan` call. As with the pin, its migration has to be in place
  before the version that uses it goes live.
- Where archived plans show: a filter in My Plans, off by default, or a group
  at the end of the list. Whether search finds them while they're hidden.
- What archiving does to a pinned plan (probably unpins it), the plan that's
  open, and one with a ride in progress.
- Public links to an archived plan should probably keep working.

## Style clean-up: a 60-30-10 colour scheme

Give the whole site one palette: about 60% background, 30% surfaces and
secondary controls, 10% accent. Today `frontend/src/App.css` has about 270
different hex colours, and most are written in place, not as variables.

Things to look into when it's picked up:

- Name the colours as CSS variables by what they're for (background, surface,
  border, text, muted text, accent, danger), then replace the hex values. The
  `--nav-*` variables only cover part of the site.
- Pick one accent. `#4361ee`, `#3b8cf0`, `#60a5fa` and `#6b8aff` all do that job
  now.
- Merge the button styles. `.ghost-btn` (with `--primary` and `--danger`) is
  shared, but `.action-btn-*`, `.fnm-btn-*`, `.an-btn-ghost`, `.nsb-search-btn`
  and `.confirm-modal__confirm-btn` each set their own colours.
- Check text contrast: at least 4.5:1. `#4361ee` is too dark for text, and is
  still used that way by `.legend-subheading` and `.map-loading`.
