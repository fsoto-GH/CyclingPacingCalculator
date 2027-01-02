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

## Maps: one shared set of buttons, larger on the phone

The Course, split (planning and Race Sheet), transit and Realtime maps each have
their own copy of the map style, full screen, reset, distance markers and zoom-to
buttons. Idea: one component for all four, so they stay in the same place and
order, with the Realtime map's 44px buttons on the phone everywhere.

Things to look into when it's picked up:

- Start from `MapControls` in `frontend/src/components/realtime/RideMap.tsx`.
  Each map adds its own extras: wind, stop list, location.
- Merge the two sets of styles: `.map-*` (30px) and `.split-map-*` (28px) in
  `frontend/src/App.css`.
- The split map is a square about 280px tall on the phone. Seven 44px rows need
  about 360px, and wind and the stop list add two more: make the map taller, or
  use two columns.
- The collapsed search bar stops short of the button column
  (`.nsb-anchor--narrow`), by an amount based on 28px buttons.
- Keep pins clear of the buttons when a map frames its route, as `FIT` does in
  `RideMap.tsx`.

## Export dialog: redesign for the phone

On the iPhone the export dialog is wider than the screen and can't be closed.
Its three tabs (Course JSON, Cue Sheet, Race Plan Export) sit in the header
beside the close button and don't shrink or scroll, so they push it off the
edge. Turning the phone sideways is the workaround.

Things to look into when it's picked up:

- Keep the title and the close button in a row of their own, whatever the tabs
  do.
- Whether three tabs are right for the phone at all, or a short list of formats
  to pick from first. See the next item.
- Check the options, the preview and the footer buttons at 402px too.

## Dialogs: one pattern for sections

Dialogs move between sections in different ways. Settings has tabs that scroll
sideways on the phone, which works. Export has tabs that don't scroll, which
doesn't. The Guide uses a menu opened with a tap instead of tabs.

Decide when to use which, for example scrolling tabs for a few sections and a
menu for many, then use the same styles everywhere. Search Routes has tabs too.

## GPX split export: technical and UI redesign

Consider both sides of Export GPX Splits (`GpxExportModal.tsx`, and
`buildGpxString` in `frontend/src/calculator/gpxParser.ts`).

Technical:

- Every waypoint is written as `food`, whatever its own symbol is.
- Waypoints come after the track; the GPX format puts them before it.
- The chosen splits become one continuous track, so leaving one out in the
  middle joins the two sides with a straight line. There's a warning for it.
  Consider a track, or a file, for each split.
- The file's own waypoints, and the RideWithGPS points when ticked, go in for the
  whole route, not only the chosen splits.
- Check what Garmin, Wahoo and RideWithGPS each do with the result.

UI: a table with a checkbox for each split is a lot for a phone. Look at picking
a whole segment or a range, and at showing the choice on a map.

## My Plans: small map (very low priority)

A small map of each plan's route in My Plans. A saved plan doesn't hold the
route itself, only the GPX file's name or the RideWithGPS route number, so this
needs a simplified line saved with the plan.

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
