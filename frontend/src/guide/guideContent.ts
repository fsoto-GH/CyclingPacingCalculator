/**
 * The Guide's content: the single source for the in-app Guide modal and for
 * the published guide.md / llms.txt files (guideExport.ts) and web pages
 * (guideHtml.ts), which the Vite plugin in vite.config.ts writes on each build.
 *
 * Bodies use the small Markdown dialect described in markdown.ts. Write them
 * flush-left. Keep facts in step with the code: when a feature changes, change
 * its section here.
 *
 * Audience: riders using the app, and AI assistants helping them. Say what the
 * app actually does, with the labels the UI shows, and give numbers.
 */

/** Something a section's feature needs before it appears or works. */
export type GuideRequirement =
  | "gpx"
  | "calculated"
  | "signed-in"
  | "google-places"
  | "google-maps"
  | "ridewithgps";

export const REQUIREMENT_LABELS: Record<GuideRequirement, string> = {
  gpx: "Needs a GPX route",
  calculated: "Needs a calculated course",
  "signed-in": "Needs sign-in",
  "google-places": "Needs Google Places access",
  "google-maps": "Needs Google Maps access",
  ridewithgps: "Needs RideWithGPS",
};

export interface GuideSection {
  /** Stable, URL-safe id; used for anchors (#guide-<id>) and links. Never reuse. */
  id: string;
  title: string;
  /** One sentence: what this section answers. Shown in the modal and llms.txt. */
  summary: string;
  /** Extra search terms not already in the title, summary or body. */
  keywords?: string;
  requires?: GuideRequirement[];
  body: string;
}

export interface GuideCategory {
  id: string;
  title: string;
  /** Font Awesome classes for the category icon. */
  icon: string;
  /** The category's web page, guide/<id>.html, as search results show it. */
  page: {
    /** Heading and browser title: say what the page helps with. */
    title: string;
    /** One or two sentences, up to about 160 characters. */
    description: string;
  };
  sections: GuideSection[];
}

export const GUIDE_TITLE = "Ultra Cycling Planner — Guide";

export const GUIDE_INTRO =
  "Ultra Cycling Planner projects arrival times for multi-day cycling events. " +
  "You describe the course as segments (riding between sleeps) made of splits " +
  "(riding between stops), give a starting speed and how it changes, and the app " +
  "projects every arrival, checks it against rest stop opening hours, adds " +
  "weather, and helps plan fueling. Everything is calculated in the browser.";

export const GUIDE_CATEGORIES: GuideCategory[] = [
  // ── Getting started ───────────────────────────────────────────────────────
  {
    id: "getting-started",
    title: "Getting Started",
    icon: "fa-solid fa-flag-checkered",
    page: {
      title: "How to Plan a Multi-Day Bike Race or Ride",
      description:
        "Go from a GPX route to a race plan: set your speed, lay out segments and splits, add rest stops, and get projected arrival times.",
    },
    sections: [
      {
        id: "how-it-works",
        title: "How the Planner Works",
        summary:
          "The course structure and the usual steps from route to race plan.",
        keywords: "overview workflow start begin hierarchy",
        body: `
A plan is a hierarchy: **Course → Segment → Split → Sub-Split**.

- A **segment** is the riding you do before sleeping. It ends with optional sleep time.
- A **split** is the riding between two stops inside a segment. It can end at a rest stop and can contain one intermediate stop.
- **Sub-splits** break a split into smaller pieces (by default, one per elapsed hour) for a finer view of pacing.

A typical workflow:

1. **Load a route** with **Load GPX** (a .gpx file) or **Search Routes** (RideWithGPS). This is optional, but it unlocks maps, elevation, nearby stop search, city names, timezone detection and weather.
2. **Set the course settings** on the Course tab: Speed, Min Speed, Down Time Ratio, Speed ∆, Start Time and Timezone.
3. **Build segments and splits**, quickly with **Quick Setup**, then adjust individual splits.
4. **Add rest stops** with opening hours, so the app can warn when you would arrive while a stop is closed.
5. **Review the Race Sheet** tab: projected times for every segment and split, and the weather (**Forecast**).
6. **Plan fueling** for each split on the Fueling tab.
7. **Export, save or share** the plan: course JSON, cue sheet, race plan sheet or GPX.

Results recalculate automatically within about 250 ms of each change once all required fields are valid.
`,
      },
      {
        id: "app-layout",
        title: "App Layout & Tabs",
        summary: "Where the toolbars are and what each tab is for.",
        keywords:
          "tab course fueling nutrition race sheet planning projections results toolbar navigation",
        body: `
#### Top bar

**Guide**, **Examples**, **My Plans** (signed in), **Load GPX**, **Search Routes** (RideWithGPS), **Settings**, and **Log in with Google** / **Sign out**. On narrow screens these are in the menu.

The Guide is also published as [web pages](https://fsoto-gh.github.io/pages/cycling/calculator/guide.html), which you can read or link to without opening the app.

#### Course header

Under the map: the validation status icon, the course name (click it on the Course tab to rename), and the course actions. **Reset** and **Import** appear on the Course tab; **Forecast** and **GPX** appear on the Race Sheet tab when a GPX route is loaded; **Export** appears on every tab. Signed in, **Save** / **Save as…**, **Update** and **Share** appear too.

#### Tabs

Tabs on the left are where you edit; the Race Sheet on the right is a read-only view of the results.

- **{{icon fas fa-pencil-alt}} Course** — edit the course settings, segments, splits and rest stops.
- **{{icon fas fa-utensils}} Fueling** — plan bottles, gels, chews and salt for each split against hourly carb, fluid and sodium targets.
- **{{icon fas fa-file-alt}} Race Sheet** — the calculated results: course summary, every segment and split, ETA badges, weather and charts.
- **{{icon fas fa-stopwatch}} Realtime** (beta) — log your times during the ride and see how far ahead or behind you are. Shown only when [Realtime](#guide/realtime-start) is on for your account.

The open tab is kept in the URL as \`?tab=course\`, \`?tab=fueling\`, \`?tab=race_sheet\` or \`?tab=realtime\`. Older links using \`?tab=planning\` or \`?tab=projections\` still open the right tab.
`,
      },
      {
        id: "examples",
        title: "Examples",
        summary: "Load a pre-built course to explore the app.",
        keywords: "example load preset simple complex mishigami trans am demo",
        body: `
The **Examples** button in the top bar loads one of four pre-built courses:

| Example | What it shows | GPX |
| --- | --- | --- |
| Simple — 100 mi Day Ride | One segment, 2 splits, a rest stop with hours | No |
| Complex — 198 mi Multi-Day | 2 segments with sleep, timezone overrides, per-day hours | No |
| Mishigami 2025 — 1115.2 mi | 10 splits with rest stops, fixed 50 mi sub-splits, 4 h sleep at the turnaround | Yes |
| Trans Am Classic — ~4200 mi | 18 segments across four timezones | Yes |

If you have unsaved data, the app asks before replacing it. An example can also be opened by link: \`?example=simple\`, \`complex\`, \`mishigami-2025\` or \`trans-am-2026\`.
`,
      },
      {
        id: "quick-setup",
        title: "Quick Setup",
        summary:
          "Lay out segments and splits along the whole route so they end exactly at the finish.",
        keywords:
          "quick setup build append add fill rest bulk uniform leftover remainder short last split spread evenly fold route points controls waypoints transit ferry replace remember",
        body: `
**{{icon fa-solid fa-bolt}} Quick Setup** (Course tab, segments toolbar) lays out segments and splits along a distance and makes them add up to it exactly, so the plan ends at the GPX finish instead of a little short or past it.

1. **Build:** **Replace all segments**, or **Add after current plan** to continue from where the plan ends. Add only shows when the plan has distances.
2. **Course length** comes from the GPX. When adding, it is the rest of the GPX (**Distance to add**), from the end of the plan to the finish. You can type another distance; **Use GPX** puts it back. Without a GPX, type the distance (replacing starts from the current plan's length).
3. **Segments:** **By length** (e.g. 250 mi each), **By count** (equal parts), or **At route points**: segments end at the places you tick. Controls from RideWithGPS are ticked to start with; GPX waypoints and RideWithGPS POIs within 1 km (0.6 mi) of the route are under **Show more**.
4. **Splits:** **By length** (e.g. 50 mi each) or **By count** per segment.
5. **Leftover:** what happens when a length doesn't divide evenly. Each card shows what it would make here.
   - **Short last split** keeps every split the length you asked for and adds a shorter one at the end. A leftover shorter than **Fold a leftover shorter than** is added to the split before it instead, so you don't get a 0.8 mi split.
   - **Add to the last split** makes the last split longer.
   - **Spread evenly** makes all of them nearly the same length (within 0.1).
   The rule applies to segments made **By length** too.
6. **Sleep** per segment, with **None after the last segment** (on by default).

The **Preview** draws the layout as a bar along the route (the current plan hatched when adding; a split that isn't the usual length is striped) and lists each segment with its split lengths, such as \`5 × 50.0\` \`12.7\`. It says whether the plan will end at the GPX finish, or how far short or past it.

- **Transit.** With **At route points**, tick **Transit** on a segment between two points (a ferry crossing, say) and enter its time in minutes. It is built as a one-split transit segment with no sleep. See *Transit Segments*.
- **Open Auto-Name after building** names the new segments and splits from the towns they connect.
- **Replacing a plan** that has distances asks first, and says how many segments, splits, names and stops it removes. Choose **Go back** to keep them, then **Add after current plan**.
- In **Target Distance** mode the splits are written as distances from the start, carrying on from where the plan ends when adding.
- Distances are rounded to 0.1, and the last split takes up the rounding, so the total always matches. One Quick Setup makes at most 100 segments and 500 splits, and warns before making a split under 2 mi/km.
- Your choices (everything but the distance, route points and transit) are remembered for next time, with your settings, synced to your account when signed in.
`,
      },
      {
        id: "gpx-tips",
        title: "Choosing a Good GPX File",
        summary: "Which GPX files load fast and give accurate elevation.",
        keywords:
          "optimal ridewithgps komoot activity noisy track points large slow",
        body: `
Prefer a **planned route** export (for example from **RideWithGPS** or **Komoot**) over an activity recorded on a device. Activity files can hold tens of thousands of noisy points, which slow parsing on your device and inflate elevation figures.

Surface tags in the file, if any, are read once for the whole route.
`,
      },
      {
        id: "autosave",
        title: "Auto-Save & Refresh Safety",
        summary: "What the browser keeps between visits and what it doesn't.",
        keywords:
          "autosave localstorage indexeddb refresh persist restore browser lost",
        body: `
- The course is saved to this browser's **localStorage** about half a second after each change, and restored on load.
- The GPX file is saved to **IndexedDB** when you load it, so it survives a refresh without re-uploading.
- Settings are saved on this device, and to your account when you are signed in.

Browser storage is per device and per browser. To keep a plan safely or move it to another device, **Export** the course JSON or, signed in, **Save** it to your account.
`,
      },
    ],
  },

  // ── Building a course ─────────────────────────────────────────────────────
  {
    id: "course",
    title: "Building a Course",
    icon: "fa-solid fa-pencil-alt",
    page: {
      title: "Planning Segments, Rest Stops & Opening Hours",
      description:
        "Build an ultra cycling course: set up segments and splits, find stops near the route, check their opening hours, and handle ferries and timezones.",
    },
    sections: [
      {
        id: "course-settings",
        title: "Course Settings",
        summary: "The course-wide fields at the top of the Course tab.",
        keywords:
          "units distance mode description speed min speed down time ratio speed delta start time timezone sub-split mode number of segments required",
        body: `
Fields marked * are required before anything is calculated.

| Field | Meaning |
| --- | --- |
| Units | **Imperial** (mi, mph, ft) or **Metric** (km, kph, m). |
| Distance Mode | **Split**: each split distance is its length. **Target**: each is a course marker from the start. |
| Description | Optional notes, up to 400 characters; shown at the top of the Race Sheet. |
| Speed * | Starting moving speed. |
| Min Speed * | The lowest speed Speed ∆ can reduce it to. |
| Down Time Ratio * | Stopped time as a fraction of moving time, 0–1. |
| Speed ∆ * | Change in moving speed from one split to the next; negative fades, positive builds. |
| Start Time * | When the ride starts, read in the course Timezone. |
| Timezone | The course timezone; detected from the GPX when one is loaded. |
| Sub-Split Mode | **Hourly** (default), **Even**, **Fixed Size** or **Custom**; splits can override it. |
| # of Segments | Adds or removes segments at the end; the app asks before deleting splits that have distances. |

See [Key Terms](#guide/terms) for exactly how each value is used.
`,
      },
      {
        id: "start-time-timezone",
        title: "Start Time & Timezone",
        summary:
          "How start time, the course timezone and split timezones interact.",
        keywords:
          "start time timezone wall clock tz hint interpreted local detected reset auto split timezone badge",
        body: `
**Start Time** is read in the course **Timezone**, not your browser's. If the two differ, a hint under the field shows the interpretation, for example *Interpreted as 6:00 AM PDT*.

With a GPX loaded:

- The course timezone is detected from the route's first point. If you change it, **✕ Reset to auto** puts the detected value back.
- Each split's endpoint timezone is detected from a boundary dataset in your browser (no network call). Times at that endpoint are shown in its timezone, and a purple {{icon fa-solid fa-clock-rotate-left}} badge lists the timezones a segment passes through.
- Choose a different **Split Timezone** in a split's overrides to set it manually; the badge turns amber with ✏️. **✕ Reset to auto** clears the override.
`,
      },
      {
        id: "segments-and-splits",
        title: "Editing Segments & Splits",
        summary: "The fields and buttons on each segment and split.",
        keywords:
          "segment split rename sleep overrides move shift delete reorder insert notes pagination collapse expand optional",
        body: `
#### Segment

- Click the name to rename it.
- **Sleep Time** (minutes) after the segment, **# of Splits**, and **Down Time on Last**.
- **Optional overrides** for this segment: Down Time Ratio, Speed Delta, Speed and Min Speed. Blank fields inherit the course value.
- **Transit** toggle, zoom-to-map {{icon fa-solid fa-route}}, open RideWithGPS at this segment, and delete.

#### Split

A split's fields are in tabs: **Split** (distance, overrides, sub-splits and notes) and **Stops** (its rest stop and intermediate stop). With the map open there is also **Results**, once a nearby search has found something. **Form** and **Map** show the tabs, the map, or both side by side. A tab with a field to fix shows a red dot.

- **Distance** (required), and optional **Speed**, **Down Time** (minutes, replaces the ratio for this split), **Adj. Time** (minutes, may be negative) and **Split Timezone**.
- **Sub-splits**: override the course sub-split mode for this split.
- **Rest Stop** at the end of the split, and an **Intermediate Rest Stop** inside it (offered when the split is at least 20 mi / 32 km long).
- **Notes**, shown in the results and exports.
- With a RideWithGPS route, a **Surface & roads** section sits under the split's map (see [Surface & Roads](#guide/surface-roads)).
- Buttons: zoom to map, open RideWithGPS at this split, move to the previous segment (first split only), shift up or down, move to the next segment (last split only), and delete.

#### Inserting, collapsing and paging

- Hover between two segments, or two splits, to reveal a thin zone with a {{icon fas fa-plus}} button that inserts a blank one there.
- **Collapse** folds all segments and their splits; **Expand** opens all segments (splits stay folded).
- Long courses are paged: choose 5, 10 or 20 segments per page. **Go to split** on the map jumps to the right page.
`,
      },
      {
        id: "transit-segments",
        title: "Transit Segments",
        summary:
          "Ferries, trains and other fixed-duration travel that isn't ridden.",
        keywords:
          "transit ferry train bus shuttle nullified fixed elapsed non-cycling",
        body: `
A **transit segment** stands for travel you don't ride: a ferry, shuttle, train or any fixed-duration movement. Turn on the **{{icon fa-solid fa-forward-fast}} Transit** toggle at the top of an expanded segment.

- A transit segment has exactly one split. If the segment has several, you are asked to confirm; they are merged into one and lose their own settings.
- Set **Transit Time** (minutes) and **Distance**. The segment takes exactly that time and moves the course position by that distance; no pace is calculated.
- Speed, Speed Delta, Down Time Ratio and their overrides are ignored. The next riding segment starts at the speed the previous riding segment ended with.
- A transit segment can have a rest stop (e.g. a ferry terminal) with hours, sleep time and notes. It can't have an intermediate stop: switching a segment to transit removes it (asking first when it has details), and saving a plan drops any left over.
- Its fields are in tabs like a split's: **Transit** (time, distance, timezone), **Stop** (its rest stop) and, once a search finds something, **Results**.
- **Quick Setup** can build a transit segment between two route points; see *Quick Setup*.
- The transit segment's map has the same stop search bar as split maps, with the same criteria and saved and recent searches. **Around** searches the transit end at first; click it to search around the transit start or the rest stop instead. **Rest** on a result sets the transit segment's rest stop.
- The transit map shows distance markers along the crossing, like the other maps; {{icon fa-solid fa-map-location-dot}} hides them.
- Transit segments are left out of the Fueling tab and marked amber in cue sheets.
`,
      },
      {
        id: "rest-stops",
        title: "Rest Stops & Open Hours",
        summary:
          "Adding stops, their opening hours, and what the Open / Near / Closed badges mean.",
        keywords:
          "rest stop intermediate open closed near open near close hours schedule day badge margin eta 24h overnight check for changes google refresh update permanently closed stale recheck hourglass dashed hours checked",
        body: `
Each split can end at a **Rest Stop** and can contain one **Intermediate Rest Stop** (for splits of at least 20 mi / 32 km).

- A stop has a **Name**, **Address**, optional **Alt URL**, and **Hours**: either the same hours every day or per day (Monday–Sunday). Each day is open between two times, **24h**, or **Closed**. A closing time earlier than the opening time means it closes after midnight.
- Stops picked from a nearby search fill in the name, address, location and (when known) hours. A Google result also fills in **Alt URL** with its Google Maps link; a result from elsewhere clears a link filled in that way, but keeps one you entered.
- When you type an address, the app looks up its location. A stop that already has a location keeps it until you change its address. An **Intermediate Rest Stop** needs one, because that's what places it along the split: if nothing is found, the address shows an error and the course isn't calculated. Check the address, pick the stop on the split's map, or enter coordinates as the address, such as "43.01234, -87.90123". Changing or clearing the address also unlinks a stop picked from Google from its Google place, so links don't open the old one. Its name and hours stay; pick the place again to link it.
- A stop picked from Google has **Check for changes** next to *Open in Google Maps* (signed in, with Google Places on). It looks the place up again and lists what differs from what you saved: name, address, a move of more than 50 m, or hours. Untick any you want to keep, then **Apply selected**. Nothing changes until you do, so a plan keeps the hours it was made with. It also warns when Google lists the place as temporarily or permanently closed, or no longer lists it.
- The app notes when a stop's hours were last confirmed: when it was picked from a search, its hours were edited, or **Check for changes** found Google's hours matching yours or you applied Google's. A check where Google lists no hours, or where you untick the hours change, leaves the date as it was. The Race Sheet shows it under the stop, such as *Hours checked 12 days ago*; hover it for the exact date. Past 90 days it turns amber ({{color #fbbf24 Hours checked 4 mo ago}}), and a Google stop with no date shows {{color #fbbf24 Hours not checked}}. Stops you typed in yourself show nothing until their hours are set or checked. This note is only in the app, not in exports or printouts.
- You don't have to open a split to see an old check. A stop's ETA badge keeps its color but gets a dashed border and an {{icon fa-solid fa-hourglass-half}} hourglass (hover it for how old the check is), and the segment header adds a **{{icon fa-solid fa-hourglass-half}} N to recheck** chip next to its open and closed counts. An intermediate stop's asterisk marker gets the hourglass too. Like the note, these don't print.
- The intermediate stop's position comes from its location on the route; its arrival time is estimated from your pace along the split, without the split's adjustment time, and shown in the stop's own time zone. Cue sheets and race plans show the same time.

#### ETA badges

Hours are checked against your **arrival time (ETA)**, before any adjustment time, in the stop's own timezone.

- {{color #4ade80 Open}} — open when you arrive.
- {{color #facc15 Near open}} — arrival is within 15 min of opening time.
- {{color #facc15 Near close}} — arrival is within 7 min before closing time.
- {{color #f87171 Closed}} — closed when you arrive, including exactly at closing time. If you miss it by up to 7 min, the details say so, such as *3 min after closing*.

Hours that run past midnight count from the evening they start: a stop open Friday 6 PM – 2 AM is open at 1 AM on Saturday, and that Friday line is what's shown.

The 15 and 7 minutes are the defaults: change them in **Settings → Rest stops**. Exported cue sheets always use 15 and 7 minutes.
`,
      },
      {
        id: "nearby-stops",
        title: "Finding Stops Nearby",
        summary:
          "Searching for places to stop around a split's endpoint or along the route.",
        keywords:
          "find nearby search bar pill recent saved star along route anchor amenity overpass openstreetmap google places radius stop types water restroom toilets repair station bike shop lodging campground scout split endpoint map within filter off route show more results page on course stop here move split end replace eta open closed sort arrival",
        requires: ["gpx"],
        body: `
With a GPX loaded, each split shows a map of its endpoint. From there you can search for places to stop and pick one to fill in the rest stop or intermediate stop.

- The **search bar** at the top of the map always says what you're searching for: the stop types or text, the radius, and where. Pick **Stop types** or **Text**, choose the types or type the search, set the radius and press **Search**. On a computer or tablet it is a strip across the top of the map pane: one line when closed, and opening it pushes the map down rather than covering it. On a phone it floats over the map as a pill, sits at the bottom of the map, and collapses after each search. The search criteria are shared by every split; where to search is set per split.
- The **☆** next to Search saves the current search (up to 12). **Saved** searches come first in the chip row, are stored with your settings (synced to your account when signed in), and are removed with their **✕** or by clicking ☆ again.
- **Recent** lists your last 8 searches as chips; click one to run it again. They, and the bar's text and mode, stay on this device only. **Clear** forgets them.
- **Around** names the point the search circles: the split end at first. Click it to choose the split end, the rest stop or the intermediate stop, or **Pick a point on the route…** and click the route (Esc cancels). **Nearby Stops** in the popup of the split end, a rest stop, an intermediate stop or a clicked route point searches around that point and makes it the split's search point. The circle on the map shows the radius, dotted for a text search, and hovering a radius option previews it.

- **Nearby search** looks around the endpoint for the selected stop types, nearest first. They come in four groups:
  - **Food & drink:** gas station, convenience, grocery, general store, pharmacy, bakery, café, ice cream, fast food, food court and restaurant. All but general store and bakery are on by default.
  - **Water & rest:** drinking water, restroom and rest area.
  - **Bike:** bike shop and repair station.
  - **Overnight:** lodging and campground.
- The default radius is 1 mi (1.6 km); change the default radius and types in **Settings → Rest stops**, or change them for now in the search bar. Large radii (5 mi / 10 km and up) can be slow, more so with many types.
- Results come from **OpenStreetMap** (Overpass) for everyone. With **Google Places** access, Google answers for shops, food and lodging, and OpenStreetMap still answers for drinking water, restrooms, rest areas and repair stations, which it maps better. If one source can't be reached, the other's results still show, with a note naming the types that are missing. Each list credits its sources.
- On Google, **Restaurant** also finds fast food and cafés, because Google tags those as restaurants too.
- Water, restrooms, rest areas, repair stations, lodging and campgrounds rarely post hours, so their results don't say "Hours unknown", and choosing one as a rest stop sets it open all day.
- A **text search** (Google Places access) uses the radius as a preference, not a limit: Google can include strong matches beyond it. Those are listed last, under an **Outside** divider, and drawn fainter on the map.
- **Along this split** (Google Places access, signed in) finds up to 20 results for a text search, such as "Walmart" or "bike shop", along the split's route. Each result shows how far it is off the route and where along the course, and the list is in riding order. To search only part of the split, click **Along this split** again and choose where it starts: the whole split, the intermediate stop, or **Pick a point on the route…**. The search then covers only the route from there to the split end, and the button reads, for example, "Along mi 50.0 → end". A light band on the map marks the stretch being searched, with a white dot where it starts. You can set the start before running any search. **Along from here** in a clicked route point's popup does the same in one step: it switches to Along this split from that point, with the cursor in the search box, ready for you to type what to look for. For a thorough search, search around a point instead.
- **The result list:** each result shows its name and type, then its distance and hours; the address is in its map popup. **Use ▾** sets it as the rest stop or the intermediate stop. With the form beside the map, results open in the split's **Results** tab; choosing one as the rest or intermediate stop switches to **Stops** to show it filled in. With the map alone, the list docks beside the map (below it on a narrow screen); the {{icon fa-solid fa-list}} button shows it. **Hide** puts the list away and leaves the pins on the map; **Clear** takes the results off the map. Running the same search again brings them back without searching again.
- **Rows and pins are linked.** Clicking a row opens its pin's popup on the map, panning to it if needed; clicking a pin highlights its row in the list. On a phone, both open the place card.
- **Within** in the results header narrows the list and pins to places within a distance of the search point, without searching again (**Off route** for an along-the-split search). It only offers limits that keep some results and hide others.
- **ETA and open status.** Once the plan is calculated, each result shows when you'd get there and whether it's open then, such as *ETA 1:31 PM CDT · Open* (green), *Near open* or *Near close* (amber and orange), *Closed* (red), or *hours unknown* (grey). A place on or near the course is timed at its spot along the split, at the split's average pace; one elsewhere uses your arrival at the split end. On a transit segment's map, places searched around the transit start use the time it leaves; around its end or rest stop, the time it arrives. The map popup adds that day's hours. The row you clicked is outlined in blue, which only marks the place shown on the map.
- **Sort** orders the list: as found (*best match*, or *riding order* along the split), by *distance*, or *open at ETA* (open, near open, near close, closed, then unknown; nearest first within each). The pins don't change.
- **Show more results** at the end of the list loads the next page of a Google text search or along-the-split search, up to 60 in all. Stop-type searches return one batch (Google sends at most 20) and don't page.
- If the rest or intermediate stop already holds a different place, choosing a result asks before replacing it. Filling an empty stop, or picking the place that is already the stop, goes straight through.
- **Stops on the course.** A result from an around search that sits on the course (within 200 m) says where, such as *on course at mi 53.1, 0.80 mi past split end*; one set back from the road, up to 600 m away, says how far, such as *0.25 mi off course at mi 53.1, …*. The map also draws the course ahead of the split end inside the search circle, so a stop a little way on reads as on the course, not a detour. In the popup of such a result, or of an along-the-split result within 600 m of the course, **Stop here** moves the split end to the place and makes it the rest stop in one step; **Move split end to…** (or **Move end only**) moves the end and keeps the current rest stop. The next split absorbs the change, even in the next segment, so later split ends stay where they are. The end can move back or forward, but not past the split's start or the next split's end.
- **Full screen** (the corner-arrows button on the map) fills the screen with the map and its list. On a phone, the list becomes a sheet at the bottom: tap its handle for a taller sheet, or hide it to a strip that still names the results. Tapping a pin or a row opens the **place card** with the stop's details, hours and stop buttons; the arrows step through the other results, and **‹ N stops** returns to the list. The {{icon fa-solid fa-magnifying-glass}} in the sheet opens the search bar. Esc, or the button again, leaves full screen.
- The map can also show distance markers and the wind overlay, and open the area in Google Maps (**Scout stops in Google Maps**).
`,
      },
      {
        id: "auto-name",
        title: "Auto-Name from City Labels",
        summary:
          "Naming segments and splits after the places they connect, and keeping those names current.",
        keywords:
          "auto name city label rename template token preset transit leg township place correction stop distance cumulative out of date undo not found look up again retry",
        requires: ["gpx"],
        body: `
Once the course's starting city has loaded, **{{icon fa-solid fa-tags}} Auto-Name** appears in the segments toolbar. Pick a preset or write a template for segments, splits and (if the plan has any) transit segments, using these tokens. Click a token to insert it where the cursor is. For a different separator, compose your own, such as \`{from_city} → {to_city}\` (the **Arrows** preset).

- \`{route}\` — *From - To*, shaped by the options
- \`{from_city}\` / \`{to_city}\` — town at the start and end
- \`{stop}\` — the split's rest stop, or the town if it has none
- \`{segment_num}\` / \`{split_num}\` — segment number, and split number within it
- \`{transit_num}\` — T1, T2… on transit segments
- \`{distance}\` / \`{cum_distance}\` — length of the item, and distance from the start at its end
- \`{from_state}\` / \`{to_state}\` — state or region at each end

**Options.** *Number transit separately* counts only riding legs, so a ride with a ferry in the middle reads Leg 1, Transit, Leg 2. You can also drop "Township" from place names and skip a split that is its segment's only split. Two more shape only \`{route}\`: calling a split that starts and ends in the same town *Around X*, and adding states where a split crosses a state line.

**Place names.** The lookup sometimes picks a township or a name riders wouldn't use. Places that look off are listed with an orange mark; edit one and every split that starts or ends there changes. Corrections are saved with the plan.

**Preview.** Each row shows the current name and the new one. A row reading *Place not found yet* is waiting on a town lookup at one of its ends. If a lookup failed, the bottom of the dialog says how many places couldn't be found; opening Auto-Name tries them again, and **Look up again** tries once more. Rows you named yourself start unticked; tick the ones you want and choose **Rename**. A message at the bottom of the screen then lets you undo it with the {{icon fa-solid fa-arrow-rotate-left}} button for 10 seconds; its bar shows the time left, and it pauses while your pointer is on the message.

**Keeping names current.** If a split's end moves far enough that its nearest town changes, or segments are added or removed so numbers shift, an amber {{icon fa-solid fa-triangle-exclamation}} count appears beside **Auto-Name**. Click it to see the affected items and rename them, open Auto-Name to review them, or keep the names you have; its ✕ hides the count until something else changes. Names you typed yourself are never listed.
`,
      },
      {
        id: "unit-conversion",
        title: "Unit Conversion",
        summary:
          "What happens to your numbers when you switch between imperial and metric.",
        keywords:
          "unit imperial metric miles kilometres mph kph feet meters convert keep values",
        body: `
Switch with **Units** in the course settings. Elevation stats and labels switch automatically. For values you have typed, a dialog asks whether to **Convert values** (distances and speeds are converted) or **Keep values** (the numbers stay as typed and are read in the new units).
`,
      },
      {
        id: "validation",
        title: "Validation Status Icon",
        summary: "What the icon next to the course name means.",
        keywords:
          "validation error warning icon check exclamation circle dialog valid invalid",
        body: `
- {{icon fa-regular fa-circle-check}} {{color #4ade80 Green}} — no problems; the course is calculated.
- {{icon fa-solid fa-circle-exclamation}} {{color #fb923c Orange}} — validation errors, GPX distance warnings, or a calculation error.

Click the icon to list every issue. Validation errors stop calculation and export. GPX distance warnings don't block anything.

Numbers must be plain, like "15" — not "15 min" or "1,5". A blank optional field inherits. Among the checks: split down time must be 0 or more, adjustment time and speed delta must be numbers (a negative adjustment is fine), rest and intermediate stops need valid open hours, custom sub-split distances must each be above 0 and add up to no more than the split, and the start time and timezone must be valid. Sub-split fields on a split only count when it overrides the course's mode.
`,
      },
    ],
  },

  // ── Key terms ─────────────────────────────────────────────────────────────
  {
    id: "terms",
    title: "Key Terms",
    icon: "fa-solid fa-book-open",
    page: {
      title: "Pacing Terms: Splits, Down Time & Speed Change",
      description:
        "What segments, splits, minimum speed, speed change, down time ratio, sleep time and adjustment time mean in an ultra cycling pacing plan.",
    },
    sections: [
      {
        id: "term-segment",
        title: "Segment",
        summary: "Riding done before sleeping.",
        keywords: "segment day sleeping totals",
        body: `
Think of a segment as *distance ridden before sleeping*. It contains one or more splits, has its own totals for moving, active and elapsed time, and ends with optional **Sleep Time**.
`,
      },
      {
        id: "term-split",
        title: "Split",
        summary: "Riding between two stops.",
        keywords: "split waypoint rest stop",
        body: `
Think of a split as *distance ridden before a rest stop* (or a logical waypoint). A split can set its own speed, down time, adjustment time, timezone and sub-split mode, and can have a rest stop at its end and an intermediate stop inside it.
`,
      },
      {
        id: "term-sub-split",
        title: "Sub-Split",
        summary: "Finer pieces of a split for detailed pacing.",
        keywords: "sub split hourly hour even fixed custom interval threshold",
        body: `
A finer view of pacing within a split. The mode is set for the whole course in **Sub-Split Mode** and can be overridden per split:

- **Hourly** (default) — each sub-split covers one elapsed hour (moving + down time); the last one holds the remainder.
- **Even** — *Count* equal pieces.
- **Fixed Size** — pieces of a given *Size*. A leftover shorter than *Last Threshold* is merged into the last piece; otherwise it becomes its own piece.
- **Custom** — a comma-separated list of distances.

Down time is spread over the sub-splits. Adjustment time is not applied to sub-splits.
`,
      },
      {
        id: "term-transit",
        title: "Transit Segment",
        summary: "A segment that takes a fixed time instead of being ridden.",
        keywords: "transit nullified fixed elapsed ferry train",
        body: `
A segment for travel you don't ride (ferry, shuttle, train). It takes a **fixed Transit Time** and moves the course position by its **Distance**; no pace is calculated. See [Transit Segments](#guide/transit-segments).
`,
      },
      {
        id: "term-mode",
        title: "Distance Mode",
        summary: "Whether split distances are lengths or course markers.",
        keywords: "mode distance split target cumulative marker increasing",
        body: `
- **Split** — each value is the *length* of that split; values add up to the segment total.
- **Target** — each value is a cumulative course marker from the start (mi/km). Split lengths are the differences between consecutive markers, so markers must strictly increase across the whole course.
`,
      },
      {
        id: "term-speed",
        title: "Speed",
        summary: "The moving speed the pacing starts from.",
        keywords: "speed moving pacing starting mph kph override",
        body: `
The starting moving speed. Each split's speed starts here and changes by **Speed ∆**.

- A **segment** can set its own Speed; it may be lower than the course Min Speed only if the segment also sets a lower Min Speed.
- A **split** Speed replaces the rolling speed from that split on: later splits continue from it.
- Speed carries over between segments: unless a segment sets its own Speed, it starts where the previous riding segment ended. Sleep and transit segments don't reset it.
`,
      },
      {
        id: "term-min-speed",
        title: "Min Speed",
        summary: "The floor that Speed ∆ can't go below.",
        keywords: "min minimum speed floor lower bound",
        body: `
The lowest moving speed Speed ∆ can reduce the rolling speed to. It can be overridden per segment, which is useful for hilly or technical segments where a lower floor is realistic.
`,
      },
      {
        id: "term-down-time-ratio",
        title: "Down Time Ratio",
        summary: "Short stops, expressed as a fraction of moving time.",
        keywords: "dtr down time ratio idle traffic crossings lights",
        body: `
Stopped time as a fraction of moving time (0–1): traffic lights, crossings, brief stops.

- Example: 1 h moving × 0.1 = 6 min of down time.
- Overridable per segment. A split can instead set **Down Time** in minutes, which replaces the ratio for that split.
`,
      },
      {
        id: "term-speed-delta",
        title: "Speed Delta",
        summary:
          "How much the moving speed changes from one split to the next.",
        keywords: "delta speed change fade decay accelerate decelerate rolling",
        body: `
A flat amount added to the rolling moving speed after each split. Negative values fade; positive values build. Speed never drops below Min Speed.

- Example: Speed 16 with Speed ∆ −0.1 → 16.0, 15.9, 15.8, … down to Min Speed.
- Overridable per segment. The change applies across segment boundaries, too.
`,
      },
      {
        id: "term-sleep",
        title: "Sleep Time",
        summary: "Time added after a segment.",
        keywords: "sleep overnight rest hours",
        body: `
Minutes of sleep added after a segment; the next segment starts after it. Sleep after the last segment still counts toward the course end time.
`,
      },
      {
        id: "term-adjustment",
        title: "Adjustment Time",
        summary: "Planned time at the end of a split, after you arrive.",
        keywords:
          "adjustment adj time minutes negative resupply buffer eta depart by padding",
        body: `
Minutes added at the end of a split *after you arrive*: a resupply stop, a check-in, a meal. It may be negative to take time away.

With adjustment time set, the split shows two times instead of one *End*:

- **ETA** — when you arrive (start + moving + down time). Opening hours are checked against this.
- **Depart By** — when you leave (ETA + adjustment time). The next split starts here.

Adjustment time counts toward Active Time for the split and the segment.
`,
      },
      {
        id: "term-down-time-on-last",
        title: "Down Time on Last",
        summary: "Whether the last split of a segment gets down time.",
        keywords: "down time last split end destination",
        body: `
Whether the last split in a segment gets down time. Turn it off when the last split ends at your destination or sleep stop, where extra buffer isn't needed.
`,
      },
    ],
  },

  // ── Time definitions ──────────────────────────────────────────────────────
  {
    id: "time",
    title: "Time Definitions",
    icon: "fa-solid fa-stopwatch",
    page: {
      title: "Moving, Active & Elapsed Time Explained",
      description:
        "How moving, down, active and elapsed time differ for a segment, a split and a sub-split, and what ETA and Depart By include.",
    },
    sections: [
      {
        id: "segment-times",
        title: "Segment Times",
        summary: "Moving, active and elapsed time for a segment.",
        keywords: "segment moving active elapsed sleep pace",
        body: `
- **Moving Time** — time in motion.
- **Active Time** — moving + down + adjustment time (start to finish, excluding sleep).
- **Elapsed Time** — active time + sleep time.
- **Pace** — distance ÷ active time, so stops and adjustment time lower it. Moving speed doesn't include them.
`,
      },
      {
        id: "split-times",
        title: "Split Times",
        summary:
          "Moving, down, split and active time, ETA and Depart By for a split.",
        keywords:
          "split moving down active eta depart by arrival departure end",
        body: `
- **Moving Time** — time in motion.
- **Down Time** — stopped time, from the Down Time Ratio or the split's Down Time.
- **Split Time** — moving + down time.
- **ETA** — arrival at the endpoint (start + split time). Shown separately only when adjustment time isn't zero.
- **Depart By** — departure (ETA + adjustment time). Shown separately only when adjustment time isn't zero; otherwise one *End* row covers both.
- **Active Time** — split time + adjustment time.
`,
      },
      {
        id: "sub-split-times",
        title: "Sub-Split Times",
        summary: "How sub-split times differ from split times.",
        keywords: "sub split time active",
        body: `
The same as split times, except that *active time = split time*, because adjustment time isn't applied to sub-splits.
`,
      },
    ],
  },

  // ── GPX, maps & charts ────────────────────────────────────────────────────
  {
    id: "gpx-maps",
    title: "GPX, Maps & Charts",
    icon: "fa-solid fa-map",
    page: {
      title: "GPX Routes: Maps, Elevation, Grades & Surface",
      description:
        "What a GPX or RideWithGPS route adds to a ride plan: the course map, elevation profile, grade distribution, surface types and nearby cities.",
    },
    sections: [
      {
        id: "load-gpx",
        title: "Loading a GPX Route",
        summary: "What a GPX route adds and how its numbers are computed.",
        keywords:
          "gpx load elevation gain loss grade steep surface ramer douglas peucker smoothing remove",
        body: `
**Load GPX** reads a .gpx file in your browser. A banner shows the file name, distance, gain, loss and point count, with **Remove** to unload it. A route adds:

- **Elevation analysis** — per-split gain, loss, average grade, steepest grades and steep-grade share, computed with Ramer-Douglas-Peucker simplification plus a 100 m sliding window to filter GPS noise. Steepest grades use a 200 m window, after a short median filter drops isolated elevation spikes.
- **Timezone detection** for the course and each split endpoint.
- **City labels**, **nearby stop search**, **maps**, the **elevation profile**, **weather** and **GPX export**.
- **Distance checks** of your splits against the route length.

Split boundaries come from your split distances, measured along the route from its start.
`,
      },
      {
        id: "ridewithgps",
        title: "RideWithGPS Routes",
        summary: "Loading a route straight from RideWithGPS.",
        keywords:
          "ridewithgps rwgps search routes collection route id oauth authorize cues course points poi controls",
        requires: ["ridewithgps"],
        body: `
**Search Routes** opens *Find a route*. After you authorize RideWithGPS, pick a route from your **collections** (search by name) or enter a **route ID**.

A RideWithGPS route also brings its **course points** (turn cues), **points of interest** and **controls** (checkpoints), which the cue sheet and GPX export can include, and the **surface and road type** of every track point (see [Surface & Roads](#guide/surface-roads)). The banner links to the route, and each segment and split has a button that opens RideWithGPS at that part of the route.

Plans that use a RideWithGPS route restore the route on reload or import, and on shared plans, after the viewer logs in to RideWithGPS.
`,
      },
      {
        id: "surface-roads",
        title: "Surface & Roads",
        summary: "How much of each split is unpaved, and on what kind of road.",
        keywords:
          "surface unpaved gravel paved dirt road type highway arterial local bike path cycleway trunk primary chip stat strip route colour color rough sand mud track openstreetmap race sheet",
        requires: ["ridewithgps"],
        body: `
RideWithGPS routes tag every track point with a **surface** and a **road type**, taken from OpenStreetMap. The app turns them into the following, on both the Course and Race Sheet tabs:

- A **{{icon fa-solid fa-mound}} % unpaved** stat on each segment and split header, coloured by share: gray under 30%, tan from 30% to 60%, orange over 60%. Hover it for the unpaved distance, the share tagged gravel and the longest unpaved stretch. The segment's stat measures the whole segment, so a stretch that crosses a split end counts as one.
- A **Surface & roads** section under each split's map, with two strips along the split (**Surface** and **Road**, hover a piece for its type and mile range), a legend, and a summary: unpaved distance and share, the share tagged gravel, the longest unpaved stretch, any rough surfaces, the road mix and where any highway stretches are.
- On the Race Sheet, a **Light** strip above them: where along the split you ride in daylight, at dawn or dusk (civil twilight), or in the dark, from the split's ETAs and the sun where you'll be. Hover a piece for its mile range and clock times. ETAs spread the split's riding time evenly over its distance.
- **Route** buttons in that section: **Plain**, **Surface** or **Road** colour the split's route on the map, and on the Race Sheet **Light** colours it by daylight, dawn/dusk and dark. The choice applies to every split map and is remembered in this browser; where Light isn't offered (the Course tab) the route is plain.

GPX files don't carry these codes, so plans built from a GPX file show none of this.

#### Surface classes

| Class | RideWithGPS surfaces |
| --- | --- |
| {{color #7d8796 Paved}} | paved, asphalt, chipseal, concrete (lanes, plates), paving stones, sett, paved (type unknown); also metal, wood, acrylic and metal grid (bridges and decks) |
| {{color #e8892a Gravel}} | gravel, fine gravel, compacted |
| {{color #f3c98b Unpaved, type not tagged}} | unpaved, unpaved (type unknown), dirt, earth, ground, grass, grass paver, sand, mud, rock, pebblestone, clay, cobblestone, unhewn cobblestone, stepping stones, woodchips, artificial turf, snow, ice, salt |
| No data | unknown, other, or no tag |

**Gravel** counts only what is tagged as gravel. Much of OpenStreetMap is tagged only *unpaved*, so a split can be mostly unpaved with little "gravel".

#### Road groups

| Group | RideWithGPS road types |
| --- | --- |
| {{color #ff6b7a Highway}} | motorway, trunk, primary, and their links |
| {{color #8f9bb0 Arterial}} | secondary, tertiary, and their links |
| Local | residential, unclassified, service, living street, road, track, and the rest |
| {{color #3fbf9a Bike/Ped}} | cycleway, cycle lanes, path, footway, sidewalk, pedestrian, bridleway, steps, crossing |

In rural areas *residential* is often a gravel county road, which is why the app groups it with the other local roads.

#### How it's measured

- Each piece of track between two points takes the surface and road type of its first point; shares are of the split's distance.
- A stretch (unpaved or highway) continues across breaks shorter than 0.2 km (0.12 mi), such as a paved bridge on a gravel road.
- **Rough** lists sand, mud, grass, grass paver, rock, cobblestone, unhewn cobblestone, sett, stepping stones, woodchips, snow, ice, tracks, bridleways and steps, when they add up to at least 0.1 km on the split.
`,
      },
      {
        id: "course-map",
        title: "Course Map",
        summary:
          "Segment colours, markers, distance markers, zoom controls and the weather overlay.",
        keywords:
          "map color segment legend marker rest stop popup zoom navigate gray style wind overlay temperature chart sunrise sunset cloud distance mile markers km arrows direction",
        requires: ["gpx"],
        body: `
The collapsible **Course Map** shows the route coloured by segment; parts not yet covered by a split are light gray. Each segment's colour also marks its collapse icon and its range in the elevation profile.

- The **legend** is clickable: a segment zooms the map and the elevation profile to it; clicking it again returns to the full course.
- Rest stop markers are {{color #a855f7 purple}} and hidden by default; use the **Rest Stops** toggle to show them.
- Clicking a split endpoint opens a popup; **Go to split** ({{icon fas fa-arrow-down}}) jumps to that split's form, or to its results on the Race Sheet tab. From the Fueling tab it opens the Course tab.
- **Distance markers** ({{icon fa-solid fa-map-location-dot}} toggles them) label the route at round distances from the course start, with arrows between them showing the direction of travel. Their spacing follows what's on screen: zoomed out you might see every 100 mi, zoomed in every mile or tenth of a mile, so neighbouring labels stay about the same distance apart. On a twisty stretch they space out further, and a label that would cover a pin or one of the map's buttons moves beside it, or is left out when there's no room. Split and transit maps use the same markers, showing course distances within their own stretch.
- **Full screen** (the corner-arrows button) fills the screen with the map; Esc, or the button again, leaves it.
- Buttons zoom to the course start, the last configured split, or the end of the GPX; **Reset view** returns the map, the charts and the legend to the full course; the map style picker changes the base map.
- After **Forecast** loads weather, the map shows wind arrows along the route and a chart of **Temp**, **Wind** and **Cover** (cloud) over time, with day, segment, sunrise and sunset lines. Hover the chart to see the point on the map.
- Sunrise and sunset are worked out on your device for where you'll be at the time, along your planned pace and stops, not taken from the forecast. They're about a minute accurate, and right across time zones: the chart shows them in the course's time zone.

Base maps: Standard, Topographic, CyclOSM, Carto Dark Matter and Carto Positron for everyone; Google Maps, Satellite, Terrain and Dark with Google Maps access. Set the default in **Settings → Map**.
`,
      },
      {
        id: "elevation-profile",
        title: "Elevation Profile",
        summary: "The full-course elevation chart and how to zoom it.",
        keywords: "elevation profile chart zoom reset",
        requires: ["gpx"],
        body: `
A full-course elevation chart appears below the map, with each segment's range in its colour.

- **Zoom** — click the chart to zoom to that split's range; the title updates (e.g. *Elevation: Segment 1 › Split 2*). Clicking a segment in the map legend also zooms.
- **{{icon fas fa-undo}} Reset** returns the charts and the map to the full course, the same as **Reset view** on the map.
`,
      },
      {
        id: "header-stats",
        title: "Split & Segment Header Stats",
        summary: "The coloured numbers on segment and split headers.",
        keywords:
          "header stats blue green red gray yellow elevation grade steep steepness surface timezone badge",
        requires: ["gpx"],
        body: `
- {{color #60a5fa Blue}} — distance.
- {{color #4ade80 Green}} ({{icon fas fa-arrow-up}}) — elevation gain.
- {{color #f87171 Red}} ({{icon fas fa-arrow-down}}) — elevation loss.
- {{color #94a3b8 Gray}} — average grade.
- {{color #fbbf24 Yellow}} ({{icon fa-solid fa-triangle-exclamation}}) — steepness: share of distance steeper than 5%, uphill *or* downhill.
- {{icon fa-solid fa-mound}} Unpaved — with a RideWithGPS route, the share of the segment or split that is unpaved (see [Surface & Roads](#guide/surface-roads)).
- {{icon fa-solid fa-mountain}} Climbs — how many climbs your settings list start on the segment or split (see [Climbs & Course Cues](#guide/course-cues)).
- {{icon fa-solid fa-moon}} Light — on the Race Sheet, when a segment or split rides into other light at its ETAs, such as **Day → Night** or **Night → Day**. Dawn or dusk between day and night is left out; a split that ends in twilight shows it, such as **Day → Dusk**. A segment counts a change during a rest stop too. Hover it for where and when each starts.
- Surface — for a GPX file with surface tags, the most common tag in the whole file (the same on every split).
- {{color #c4b5fd Purple timezone badge}} — the timezones the segment passes through, in order; amber with ✏️ when set manually.
`,
      },
      {
        id: "grade-distribution",
        title: "Grade Distribution Chart",
        summary:
          "How distance is spread across grades, and why it looks lopsided.",
        keywords:
          "grade distribution chart descent ascent bucket asymmetric point-to-point",
        requires: ["gpx"],
        body: `
The chart shows the share of **horizontal distance** in each 2% grade bucket, descents (blue, left) and climbs (amber, right).

**Why it looks lopsided on a course with equal gain and loss:** equal gain and loss only means Σ(grade × distance) = 0. Long gentle descents and short steep climbs balance out, so the shallow descent buckets and steep climb buckets both grow. That's normal, not an error.
`,
      },
      {
        id: "gpx-distance",
        title: "GPX Distance Indicators",
        summary: "Warnings when your splits don't add up to the route length.",
        keywords:
          "gpx distance indicator red yellow asterisk over short matches left tolerance",
        requires: ["gpx"],
        body: `
- {{color #f87171 Red *}} on a segment or split — the distance so far *exceeds* the GPX length.
- {{color #facc15 Yellow *}} on the last segment — the total *falls short* of the GPX length.

Each split's distance badge also shows {{color #4ade80 ✓ matches GPX}}, {{color #facc15 X mi left}} or {{color #f87171 X mi over}}. A tolerance of ±0.05 mi/km allows for rounding.
`,
      },
      {
        id: "nearest-cities",
        title: "Nearest Cities",
        summary: "Where city labels come from and why they load slowly.",
        keywords: "city nominatim reverse geocoding rate limit cache label",
        requires: ["gpx"],
        body: `
City labels come from the [Nominatim](https://nominatim.org) reverse geocoding service (OpenStreetMap). To respect its [usage policy](https://operations.osmfoundation.org/policies/nominatim/), requests go one per second, so labels appear one by one. Results are cached in this browser for 30 days (up to 500 places). Signed-in accounts with geocoding access go through the app's server instead.

A segment header shows *Starting City — Endpoint City*; each split header shows its endpoint city.
`,
      },
    ],
  },

  // ── Race sheet & weather ──────────────────────────────────────────────────
  {
    id: "race-sheet",
    title: "Race Sheet & Weather",
    icon: "fa-solid fa-file-alt",
    page: {
      title: "Race Sheet: Arrival Times, Weather & Climbs",
      description:
        "Read the projected times for every segment and split, with the forecast, significant climbs, unpaved stretches and a difficulty score.",
    },
    sections: [
      {
        id: "race-sheet-overview",
        title: "Reading the Race Sheet",
        summary: "The course summary and the segment and split cards.",
        keywords:
          "race sheet results summary ratios elapsed active moving down sleep adjustment transit pace ratio",
        requires: ["calculated"],
        body: `
#### Course summary

At the top: the course description, then **Start**, **End**, **Distance**, **Elapsed**, **Active**, **Moving**, **Down**, **Sleep**, **Adj Time**, **Transit**, and average **Speed** and **Pace** (both leave out transit segments).

Further down: **Moving / Down / Sleep / Adj Ratio** (share of active time, with share of elapsed time in parentheses), **Down / Moving**, **Active / Elapsed**, **Avg Split Distance**, **Avg Split Elevation**, **Avg Difficulty**, **Avg Subs (C/D/V)**, the **Split Metrics** chart, and with weather and GPX, course-wide **Wind Direction**, **Wind Impact**, **Grade Distribution**, **Min Grade** and **Max Grade**.

#### Segments and splits

Each segment shows elapsed time, pace, start and end times, and moving, down and sleep time. Each split shows its pacing, ETA badge, and in *More details*, separate **ETA** and **Depart By** rows when it has adjustment time. The *Results* accordion holds the stats grid, weather cards and sub-split table.
`,
      },
      {
        id: "weather",
        title: "Weather",
        summary: "Loading the forecast and what each weather figure means.",
        keywords:
          "weather forecast button open-meteo temperature wind humidity rain precipitation headwind tailwind crosswind rainy splits hi lo archive",
        requires: ["gpx", "calculated"],
        body: `
Click **{{icon fa-solid fa-cloud-sun}} Forecast** on the Race Sheet toolbar to load weather from **Open-Meteo**; it isn't loaded automatically. The app samples every **15 minutes** of your projected ride, at your estimated position, and uses the nearest hourly reading.

- Dates from 7 days ago to 16 days ahead use the forecast; older dates use the historical archive. Further ahead there's no data and the button is disabled.
- Weather is cleared whenever the results change; click **Forecast** again. Data fetched in the last hour is reused.

#### Where it shows

- **Headers** — a weather icon, temperature, wind arrow and speed for the first → last sample of each split, plus a hi/lo range.
- **Stats grid** (in *Results*):
  - **Rainy Splits** — splits whose last sample has a precipitation probability of 30% or more. Archive data has no probability, so there any precipitation counts.
  - **Avg Humidity** — mean of the samples.
  - **Wind Direction** — share of samples with wind from N, E, S and W.
  - **Wind Impact** — share of samples that are headwind (within 45° of your direction), tailwind (135° or more behind) or crosswind. Your direction is the straight line from the split's start to its end.
  - **Hi / Lo** — highest and lowest temperature among the split's samples.
- **Weather cards** for each split's start and end: temperature, feels-like, wind, gusts, precipitation, humidity and conditions.
- **The course map**: wind arrows and the Temp / Wind / Cover chart.
`,
      },
      {
        id: "course-cues",
        title: "Climbs & Course Cues",
        summary:
          "Significant climbs, long unpaved stretches and highway on each split, with ETA and light.",
        keywords:
          "climbs climb category cat 4 3 2 1 hc steep pitch grade gain course cues unpaved gravel highway stretch eta light dark dawn dusk day cut-off push gap race sheet",
        requires: ["gpx", "calculated"],
        body: `
Each Race Sheet split lists its **course cues** under the map, in course order:

- **{{icon fa-solid fa-mountain}} Climbs** — the climbs your settings list (below), with gain, average and steepest grade, and with a RideWithGPS route how much of the climb is unpaved.
- **{{icon fa-solid fa-mound}} Unpaved** — with a RideWithGPS route, unpaved stretches at least as long as your cut-off (default 1.5 mi / 2.4 km). *Detail* says whether it's gravel, partly tagged gravel, or unpaved of an untagged type. Useful for planning where to push or make a gap.
- **{{icon fa-solid fa-car-side}} Highway** — with a RideWithGPS route, every motorway, trunk or primary stretch, however short.

Each cue shows its start and end (course distance), length, **ETA** at its start, and the **Light**: *Day*, *Dawn* or *Dusk* (civil twilight, when the sun is up to 6° below the horizon) or *Dark*. When the light changes along the stretch it shows both, such as *Dark → Dawn*.

- The **Climbs**, **Unpaved** and **Highway** buttons show or hide each kind on every split; the choice is saved with your settings. Climbs and Unpaved are on and Highway off until you change them. The count on each is the split's total, shown or not.
- ETAs spread the split's riding time evenly over its distance, as the intermediate stop's ETA does, so the top of a long climb comes a little later in practice. A time in another time zone than the course's shows its zone.
- Unpaved and highway stretches are measured as in [Surface & Roads](#guide/surface-roads): breaks under 0.2 km (0.12 mi) don't split them.

#### Climbs

A climb runs from a low point to the top, and counts when it averages at least **3%** over at least **0.5 km (0.3 mi)**. Short dips (under 10 m, or a quarter of the height gained so far) don't end it. Elevation is smoothed over about 140 m first, so GPS noise doesn't make or break climbs. A climb that crosses a split end belongs to the split it starts in.

Its **category** comes from its score, length (m) × average grade (%), much as Strava and bike computers rate climbs:

| Category | Score |
| --- | --- |
| HC | 80,000 or more |
| Cat 1 | 64,000 |
| Cat 2 | 32,000 |
| Cat 3 | 16,000 |
| Cat 4 | 8,000 |

**Settings → Race Sheet** chooses which climbs are listed: **All climbs**, or **Cat 4**, **Cat 3** or **Cat 2 and harder** (default Cat 4). **Also list shorter climbs with a pitch of at least** (default on, 12%) adds climbs below that category whose steepest 100 m reaches the grade, shown as **Steep**. Rolling terrain is full of short, steep climbs that score below Cat 4; lower the grade if they matter to you.

Split and segment headers show **{{icon fa-solid fa-mountain}} N climbs**: how many listed climbs start there. Hover it for the mix by category and the steepest pitch.
`,
      },
      {
        id: "split-metrics-chart",
        title: "Split Metrics Chart & Difficulty Score",
        summary:
          "The per-split chart and how the 0–100 difficulty score is calculated.",
        keywords:
          "split metrics chart smc difficulty score formula weights subscores climb technical descent variability c/d/v",
        requires: ["calculated"],
        body: `
In the Race Sheet course summary, **Split Metrics** charts each split: a **distance** bar, **elevation** gain and loss bars, and a **difficulty** line (0–100) with its subscores. Without a GPX it shows distance only. The x-axis shows split numbers; hover for the segment and split names.

#### Inputs (from the GPX)

- \`steepPct\` — share of distance steeper than 5% (up or down).
- \`avgGradePct\`, \`maxGradePct\`, \`minGradePct\` — average grade, steepest climb, steepest descent.
- \`gradeBuckets\` — share of distance in each 2% bucket (\`b2\`…\`b18plus\` climbing, \`bn2\`…\`bn18plus\` descending).

#### Formula

\`\`\`
climb               = clamp(0..60, steepPct×0.5 + max(0, avgGradePct)×5 + max(0, maxGradePct−3)×2.5)
minDescentSeverity  = clamp(0..1, (−minGradePct − 4) / 10)
steepDescentPct     = bn8 + bn10 + bn12 + bn14 + bn16 + bn18 + bn18plus
descentDistribution = clamp(0..1, steepDescentPct / 35)
technicalDescent    = clamp(0..25, 25 × (0.4×minDescentSeverity + 0.6×descentDistribution))
spreadComponent     = clamp(0..8, |maxGradePct − minGradePct| / 2)
distributionComponent = clamp(0..7, extremePct×0.08 + mixedPct×0.03)
variability         = clamp(0..15, spreadComponent + distributionComponent)
totalDifficulty     = clamp(0..100, climb + technicalDescent + variability)
\`\`\`

\`extremePct\` sums the buckets at 10% grade or steeper (both directions); \`mixedPct\` sums the 2–8% buckets (\`b4\`, \`b6\`, \`b8\`, \`bn4\`, \`bn6\`, \`bn8\`). Each subscore is rounded before the total.

#### Strengths and limits

- It captures *where* the effort is (steep ramps, technical descents), not just distance, and updates instantly.
- The weights are engineering judgment, not fitted to riders. It ignores rider power, weight, fatigue, bike, road surface, weather and stops, and it depends on GPX quality.
- It could improve by calibrating against real ride outcomes, adding rider profiles (climbing, descending, fatigue), and adjusting for weather and surface.
`,
      },
    ],
  },

  // ── Realtime ──────────────────────────────────────────────────────────────
  {
    id: "realtime",
    title: "Realtime (beta)",
    icon: "fa-solid fa-stopwatch",
    page: {
      title: "Follow Your Plan During the Ride",
      description:
        "Log your times at each checkpoint, see how far ahead or behind plan you are, and find out which stops will be closed when you get there.",
    },
    sections: [
      {
        id: "realtime-start",
        title: "Realtime: Starting a Ride",
        summary:
          "What the Realtime tab is for, who has it, and how to start a ride from your plan.",
        keywords:
          "realtime live ride race day start track tracking checkpoint beta stopwatch missing tab enable_realtime_view",
        requires: ["signed-in", "calculated"],
        body: `
The **{{icon fas fa-stopwatch}} Realtime** tab is for the ride itself. You log your time at each checkpoint, and it shows how far ahead or behind plan you are, when you'll reach what's left, and which stops will be closed by then. It is a beta, **off by default** and turned on per account (see [Advanced Features & Permissions](#guide/permissions)).

A **ride** belongs to a saved plan, and each plan has at most one. The **checkpoints** are the ends of your splits and transit legs. Intermediate stops are shown on the way, but you don't log times at them.

#### Start a ride

1. Choose **Start ride** on the Race Sheet or the Realtime tab. If the plan isn't saved yet, you save it first. If it's someone else's plan, you save your own copy.
2. Check the planned start and the number of checkpoints, then choose **Start ride**, or **Save and start** if the plan has unsaved changes.
3. When you set off, tap **I've started**.

Starting needs a connection and a plan without validation errors. Load the route first if the plan has one: without it, some intermediate stops can't be timed.

Rides are private to your account, even when the plan is public. **My Plans** shows which plans have a ride, and how far along it is.
`,
      },
      {
        id: "realtime-logging",
        title: "Realtime: Logging Times & Reading the Card",
        summary:
          "Logging arrivals and departures, and what the status, stop badges and warnings mean.",
        keywords:
          "realtime ride log arrived left arrival departure behind ahead on time make up win back cut skip stop adjustment eta delay undo edit time stock up closed badge checkpoint skip finish reopen map route next leg pin gps location position where am i follow compass direction past battery",
        requires: ["signed-in"],
        body: `
#### Logging times

- **I'm at …** logs your arrival now. At a stop, **I'm leaving** logs your departure. Leaving is optional: **Skip, I've reached …** goes straight to the next checkpoint.
- **Undo** appears for about 10 seconds after each tap.
- **Enter a different time** is for a time you didn't log on the spot. To correct or clear a time later, select its checkpoint in the list.
- Times are in the checkpoint's own timezone. The date is filled in for you, and you can change it.
- You can't save a leaving time before the arrival. A time in the future, or out of order with other checkpoints, only gets a warning.

If you missed a checkpoint, just log the next one; the one you missed shows as not logged.

#### Ahead or behind

The big line at the top compares the last time you logged with the plan. Within 5 minutes is **On time**. All later times move by the same amount, so planned stops and sleep keep their length. It doesn't estimate from your actual speed.

When you're behind, a line under it says where you can win time back, such as *Cut 8 min at Manitowoc or Green Bay to get back on plan*. It counts only the **adjustment time** planned at the stops ahead, and at the one you're at until you leave. Planned sleep and down time are never suggested. If there isn't enough, it says how close to the plan you'd get.

If the next checkpoint's time passes with nothing logged, later times keep moving back until you log one.

#### The card and the list

The card shows the next checkpoint, when you should get there, how far it is from the last one, and the rest stop there, with any intermediate stop beneath it. At a stop, it shows when to leave.

The list has every checkpoint by day, with planned and logged times. Times marked ~ are estimates. The numbers at the side are minutes ahead (−) or behind (+).

#### The map

**Map to …**, under the card, shows the way from your last logged checkpoint to the next, with the {{color #a855f7 rest stop}} there and any {{color #f59e0b intermediate stop}} on the way. It moves on as you log. On a phone it starts closed, and you move it with two fingers, so that one finger still scrolls the page.

The buttons are the same as on the Race Sheet's maps: map style, full screen (where one finger moves the map), reset to the whole leg, distance markers ({{icon fa-solid fa-map-location-dot}}), and zoom to the checkpoint ({{icon fa-solid fa-flag-checkered}}), the {{color #a855f7 rest stop}} or the {{color #f59e0b intermediate stop}}. Your location comes last.

**{{icon fa-solid fa-location-crosshairs}} Your location** is off until you tap it. Each tap goes to the next step:

1. **Show** — finds you once. **Update** finds you again.
2. **Follow** ({{icon fa-solid fa-location-arrow}}) — keeps up with you, and keeps the screen on where the browser can. The map keeps you and what's next in view: the intermediate stop until about a mile after it, then the rest stop or the checkpoint. It zooms in as you get closer. If you move the map yourself it stays there until you tap the button.
3. **Off**.

Under the map you see how far it is *to* each place, or how far you are *past* it, along the route. Off the route, or without one loaded, it's the straight-line distance and compass direction. **Directions** opens Google Maps from where you are.

The arrow on the dot is the way you're moving or, when you've stopped, the way the phone points. iPhones ask before sharing the compass, and a metal mount or a magnet can throw it off. Where the route uses the same road twice, your logged times and the plan decide which pass you're on, so check it makes sense.

Following uses more battery. It stops when you log an arrival, close the map, leave the tab or lock the phone. Your position stays on your phone: it isn't saved, or sent to the app's server. As always, the map's provider can tell which area is on screen. GPS works without signal; the background map and directions don't.

The line needs this plan's route to be loaded; without it, or with another route loaded, you see only the pins. The background map needs a connection. It starts in the default style from **Settings → Map**.

#### Stop badges and warnings

Stops use the same [ETA badges](#guide/rest-stops) as the Race Sheet, checked against your updated arrival times and your *Near open* and *Near close* settings.

When a delay means a stop will be closed, a warning tells you **where to stock up** and how far it is to the next open stop. It's only as good as the hours saved in your plan, so check them before race day.

#### Finishing

After you log the last checkpoint, choose **Finish ride**. You can also finish early. The result shows how you did against the plan, and your biggest gain and loss. **Reopen** lets you keep logging.
`,
      },
      {
        id: "realtime-plan-signal",
        title: "Realtime: Plan Changes, Signal & Deleting",
        summary:
          "What happens to a ride when you change its plan, lose signal, sign out or delete something.",
        keywords:
          "realtime ride update plan change erase copy conflict offline no signal reopen new version ready update reload sync synced waiting to send sign out delete reload device phone",
        requires: ["signed-in"],
        body: `
#### Changing the plan during a ride

The ride follows its plan. Choose **Update** after a change, and the rest of the ride changes with it while the times you logged stay.

Some changes don't fit the times you've logged: a new start time, moving or removing a checkpoint you've passed, or changing the times or stops of a finished ride. You then choose:

- **Save as a copy** — keeps the ride with the original plan. The copy has no ride yet.
- **Erase ride and update** — deletes the ride and its times for good.

#### No signal

Times are saved on your device first, then sent to your account. Without signal the tab shows how many are **waiting to send**, and they go out once you're connected again. **Synced** means everything has been sent.

You can also reload or reopen the page without signal: the browser keeps a copy of the app. Before you set off, with signal, on the phone and in the browser you'll use:

1. Sign in and leave the page open for a minute, so the app and your unfinished rides are stored.
2. Open the ride once, so it has the latest times logged on your other devices.

Each browser keeps its own copy, and so does an icon added to the Home Screen, so prepare the one you'll ride with. Clearing the site's data removes the copy, and a browser may do so itself if you don't visit for a while. Maps, weather, searches and running the fueling planner still need a connection.

**New version ready**, on the other tabs, means an update has been downloaded. Choose **Reload** to switch to it; your plan and logged times stay. With no ride in progress, the app switches by itself just after you open it.

Signed in on another device, you see the same ride with the times that have been sent.

#### Deleting

- **Delete ride** deletes the ride and its times, and keeps the plan.
- Deleting a plan in **My Plans** deletes its ride too.
- Signing out removes rides from the device but not from your account. If some times haven't been sent, you're warned first, because those would be lost.
`,
      },
    ],
  },

  // ── Fueling ───────────────────────────────────────────────────────────────
  {
    id: "fueling",
    title: "Fueling",
    icon: "fa-solid fa-utensils",
    page: {
      title: "Ultra Cycling Fueling Plan & Sweat Log",
      description:
        "Plan carbs, fluid and sodium for each split of a long ride, get a timed cue list, and use sweat tests to estimate fluid loss by temperature.",
    },
    sections: [
      {
        id: "fueling-tab",
        title: "Fueling Tab",
        summary:
          "Planning food and drink for each split, and what the status chips mean.",
        keywords:
          "fueling plan optimize re-optimize carbs fluid sodium bottle gel chew salt vest water cue list target planner greedy preview solver make up stop shortfall deficit chart hover pack list carried bought drop bag remove saved items star",
        requires: ["calculated"],
        body: `
The Fueling tab lists every riding split (transit segments are left out) with its duration: moving + down + adjustment time, in whole minutes.

- **Course fueling** at the top: how many splits are planned, how many need re-optimizing, how many are under target, and course totals.
- Each split shows a status: **Planned**, **Re-optimize** or **Unreadable**, and **C / F / Na** — planned carbs, fluid and sodium as a share of target. Below 90% is flagged.
- **Pack list** (under the course meters) adds up every saved plan: what to carry from the start, and what you'll buy on the route. Gels, chews and salt tabs show how many are packed and how many the plans use; a bottle with a mix counts one mix per bottle ("Tailwind mix ×4"); plain water and the vest are left out. Under each line are the splits that pack it, handy for drop bags. A line the plans never use is dimmed and marked **not used · leave home?**; a mix whose bottles aren’t all drunk shows **N not drunk** in amber. In the planner, each item's **Source** sets which list it's on: carried from the start (the default) or bought on the route (sodas, sports drinks and juice start as bought).
- Under the meters, **Left over at the end** lists what the plan doesn't use: vest water, bottle sips never drunk, and gels, chews or salt tabs never taken.
- Open a split for its nutrient meters and **cue list**: what to take and when, timed from the split's start. **Simple** (the default) is a short sheet for long rides: when to start each bottle, with its sip count and roughly how often to sip (the same line says to finish the bottle before it), when to finish the last one, each gel, chew and salt tab, and vest water as one total per hour, counted in sips of the vest's sip size (e.g. "Vest water 4 sips (120 ml) before 1:00"). **Every event** lists each sip and vest drink.
- A split without a plan has a **Plan** button in its header, so you don't need to expand it first. **Edit plan** inside a planned split opens the same planner. Set hourly targets and what you carry, **optimize**, then save. Closing with unsaved changes asks first.
- **Greedy preview** vs **Optimize plan**: the preview is instant and works without the solver. It spreads bottle sips evenly over the split, adds one kind of solid (the first packed item that needs water) whenever carbs fall behind, then tops up fluid with vest water. It doesn't balance sodium or apply every limit (such as the concentration cap), and it can't be saved; use it for a quick look at what you packed. **Optimize plan** runs the HiGHS solver (usually about a second). It uses every item, chooses which slots get bottle sips, keeps carbs, sodium and fluid as close to their target curves as it can, with carbs given the most weight, and applies every limit. Only an optimized plan can be saved.
- **Made up at the stop** (planner, under the hourly targets) is for long stretches where you can't carry enough: the split may end short by up to these amounts of carbs, sodium and fluid, which you eat and drink at the stop that ends it. It's per split. The plan still aims for the full targets when what you carry allows; only a gap bigger than the amount is "unreachable". The planner's meters show what's left for the stop, and the cue list ends with e.g. "At the stop · make up 22 g carbs". Fluid here comes on top of the sweat-test fluid deficit.
- On the planner's carbs, sodium and fluid charts, hover (or drag a finger) to read the plan at any minute: the chart title shows the time, what you'll have taken, the target, and the gap, e.g. "2:40 · 118 of 130 g (−12)". All three charts follow the same cursor. With the keyboard, Tab to a chart and use ← / → (one cue slot; Shift for an hour), Home and End.
- Above the results, the shaded box lists **problems**: targets the plan can't reach, or limits a preview breaks. Plain notes under it are for information only. For example, a bottle mixed at more than 2,000 mg/L sodium gets a note: that's how salty each sip tastes, not a limit, since the other fluids you drink dilute it. A bottle's editor shows its mix (carbs % and sodium mg/L) as you type.
- In the planner, the ml / fl oz switch also sets your **Fluid units** setting, and ☆ saves an item for reuse on other splits.
- When a split's duration changes, its plan shows **Re-optimize**: targets and inventory still apply; only the schedule must be solved again.
- **Remove plan** deletes a split's plan. A split can't be planned if it has no riding time or lasts more than 24 hours; split it on the Course tab.

Plans are stored with the course, so they're included in JSON exports and saved plans. New plans start from the **Fueling** and **Sweat** tabs in **Settings**.
`,
      },
      {
        id: "nutrition-settings",
        title: "Fueling & Sweat Settings",
        summary: "The defaults new fueling plans start from.",
        keywords:
          "nutrition hourly targets carbs sodium replaced share sip cadence solid offset minimum gap concentration cap rolling window sweat rate sodium fluid deficit fluid units",
        body: `
The **Fueling** and **Sweat** tabs in **Settings** prefill each *new* split plan; existing plans keep their own values, and the planner can change any of them.

- **Fluid units** — how the planner shows volumes: match the course units, ml, or fl oz.
- **Hourly targets** (carbs g/h, sodium mg/h, fluid ml/h) start every hour of a new plan. Carbs left blank start at 0; sodium or fluid left blank are filled from your sweat test if there is one, else 0.
- On the **Sweat** tab, **sweat rate** (L/h) and **sweat sodium** (mg/L) are optional. Typed in, they replace the sweat log. With a sweat rate, new plans fill fluid targets from it, less the **allowed fluid deficit** over the split; with sweat sodium too, they fill sodium targets.
- The **allowed fluid deficit** is per split, not for the whole ride: each split's plan spreads it evenly over that split's hours, and every split allows it again. Example: sweat rate 1.0 L/h, deficit 0.6 L, 3 h split → fluid target 1000 − 600 ÷ 3 = **800 ml/h**. Three such splits end the ride about 1.8 L down; for a whole-ride limit of 0.6 L, enter 0.2 L.
- **Sodium replaced** — the share of sweat sodium those filled targets put back; 100% replaces all of it. It's based on everything you sweat, so the deficit doesn't lower it: 1.0 L/h × 900 mg/L × 75% = **675 mg/h**.
- Sweat settings only fill targets when a split's plan is first created. In the planner, edits to the **Sweat test** fields change the hourly targets only when you press **Apply sweat estimate to targets**.
- **Sip cadence** — the shortest time between drink sips. Bottles are drunk in order; when they hold fewer sips than the split has cadence slots, the optimizer skips some slots so the drinks last to the finish and stay near the target curve. **Solid offset** — minutes after a sip to schedule a gel or chew; less than the cadence. **Minimum solid gap** — minutes between gels and chews; item rules may need longer.
- **Concentration cap** limits carbohydrate relative to fluid over the **rolling window**.

These are planning estimates, not medical guidance. Check labels and test your strategy in training.
`,
      },
      {
        id: "sweat-log",
        title: "Sweat Log",
        summary:
          "Recording sweat tests so plans can estimate fluid loss by temperature.",
        keywords:
          "sweat log test weight before after fluid urine temperature fit line heat sensitivity planning temperature recency half-life exclude",
        body: `
**Settings → Sweat → Open sweat log** keeps your sweat tests: date, duration (at least 20 min), average temperature, weight before and after, fluid drunk, and optionally humidity, urine, average power, effort, sweat sodium and notes.

- Each test's sweat rate = (weight lost + fluid drunk − urine) ÷ hours, counting 1 kg as 1 L.
- With tests at least 5 °C (9 °F) apart, the log fits a line of sweat rate against temperature. Until then the rate is flat.
- New plans read the line at your **planning temperature** (blank uses your tests' average).
- **Heat sensitivity** sets the slope yourself instead of fitting it.
- **Recency half-life** (default 42 days) makes older tests count less; blank counts them equally.
- Uncheck a test to keep it in the log but leave it out of the line.
- A sweat rate typed in Settings always wins over the log. Blank sweat sodium uses the average of tests that have one.

Imperial courses show °F, lb and fl oz. Tests are saved on this device and synced to your account when you're signed in.
`,
      },
    ],
  },

  // ── Export, import & sharing ──────────────────────────────────────────────
  {
    id: "export",
    title: "Export, Import & Sharing",
    icon: "fa-solid fa-file-export",
    page: {
      title: "Cue Sheets, Race Plans & Split GPX Export",
      description:
        "Print a cue sheet or a large-print race plan, download all or part of the route as GPX, back up a course as JSON, and share a plan by link.",
    },
    sections: [
      {
        id: "export-overview",
        title: "Export",
        summary: "The three kinds of export and when each is available.",
        keywords: "export json configuration backup save scenario download",
        body: `
**Export** (on every tab) opens a modal with three tabs:

- **Course JSON** — the full course, including fueling plans, as a .json file. Keep one per scenario, and restore with **Import**.
- **Cue Sheet** — a printable HTML table or compact list. Needs a calculated course.
- **Race Plan Export** — a large-print split list as HTML or TXT. Needs a calculated course.

Export is disabled while the form has validation errors. GPX export is separate: the **GPX** button on the Race Sheet tab.
`,
      },
      {
        id: "import",
        title: "Import",
        summary: "Restoring a course from an exported JSON file.",
        keywords: "import json restore configuration indexeddb filename",
        body: `
**Import** (Course tab) loads an exported JSON file and replaces the current course.

- If the course uses a RideWithGPS route, the route search opens so the route can be loaded again.
- Otherwise, if the file names a GPX that is still stored in this browser, the GPX is restored too. If it isn't, a warning asks you to re-upload it.
`,
      },
      {
        id: "cue-sheet",
        title: "Cue Sheet Export",
        summary: "Options, colours and actions for the printable cue sheet.",
        keywords:
          "cue sheet table compact html pdf print mile marker eta notes intermediate controls checkpoint course points cues poi elevation colors",
        requires: ["calculated"],
        body: `
The **Cue Sheet** tab of Export builds a self-contained HTML file.

#### Output modes

- **Regular table** (default) — one row per split with the columns you choose.
- **Compact mode** — a colour-coded list for a single printed page, one entry per intermediate stop or split endpoint, labelled **I** (intermediate), **S** (split) or **T** (transit). Course points, POIs and elevation are table-only.

#### Options

- **Mile marker** — from the start or from the end.
- **Split Distance**, **ETA**, **Split Notes**.
- **Controls** — RideWithGPS checkpoints. Compact mode lists them as {{color #7c3aed C1, C2, …}} at their position; table mode puts them in the cues column. No ETA is shown for controls.
- **Split Elevation** — gain ({{color #16a34a ↑}}) and loss ({{color #ef4444 ↓}}) per split. Table mode; needs a GPX.
- **Rest Stop Details** and **Intermediate Stop** — name, and optionally hours and ETA. The table lists the rest stop first; compact mode keeps the order of the route.
- **Course Points (Cues)** and **Points of Interest** — from a RideWithGPS route, filtered by type. Table mode only.

#### Colours

- Table rows: {{color #16a34a green}} first split, {{color #e11d48 red}} last split, {{color #f59e0b amber}} transit; others alternate white and gray.
- Compact entries: {{color #16a34a green}} start, {{color #e11d48 red}} finish, {{color #3b82f6 blue}} intermediate, {{color #9ca3af gray}} split, {{color #f59e0b amber}} transit, {{color #7c3aed purple}} control.
- ETAs (both modes, when hours are set): {{color #16a34a green}} open, {{color #b45309 amber}} near open or close, {{color #dc2626 red}} closed. The cue sheet always uses 15 and 7 minute margins.

Stop names link to Google Maps when a place, location or address is known.

#### Actions

**Download HTML**, or **Open for Print / PDF** in a new tab and print with {{kbd Ctrl+P}} / {{kbd ⌘+P}}. Both are disabled when an option is invalid, e.g. course points are on but no type is selected.
`,
      },
      {
        id: "race-plan-export",
        title: "Race Plan Export",
        summary: "A simple, large-print split list to carry on the bike.",
        keywords:
          "race plan export txt text html print pdf width preset preview",
        requires: ["calculated"],
        body: `
The **Race Plan Export** tab builds a plain split-by-split list with a live preview.

- **Mile marker** — from the start or from the end.
- Include **Transit Splits**, **Rest Stop Details**, **Intermediate Stops** and **Split Notes**. Stops are listed in the order of the route.
- **Restrict Print Width** — in inches or centimetres, with presets of 6, 7 and 8.5 in and 15, 18 and 21 cm.

Actions: **Download HTML**, **Open for Print / PDF** and **Download TXT**.
`,
      },
      {
        id: "gpx-export",
        title: "GPX Export",
        summary: "Downloading part or all of the route as GPX.",
        keywords: "gpx export splits download waypoints trimmed",
        requires: ["gpx"],
        body: `
**GPX** on the Race Sheet tab opens *Export GPX Splits*. Choose one or more splits (with their distance and elevation shown) to download as **one** trimmed GPX file. Rest stops and intermediate stops with a location are added as waypoints, and RideWithGPS POIs and course points can be included.
`,
      },
      {
        id: "saved-plans",
        title: "Saved Plans & Sharing",
        summary: "Saving plans to your account and sharing them by link.",
        keywords:
          "save update my plans sort search filter year status pin unpin pinned top rename duplicate open discard share url link race_plan public private copy make public recipient hidden stop clear clean remove details",
        requires: ["signed-in"],
        body: `
Signed in, **Save** stores the course in your account, public or private. Once a plan is loaded, **Update** saves changes to it and **Save as…** makes a copy. A dot next to the course name means unsaved changes; a lock shows whether the plan is public.

**My Plans** in the top bar lists your plans by ride date: the one you're riding now, then upcoming, then past. You can also sort by last edit or name, search names and descriptions, and filter by status, year, and public or private. The plan you have open is outlined.

- **Open** loads a plan. If the one you're working on has unsaved changes, you can save or discard them first.
- The **⋮** menu has **Pin to top**, which keeps a plan above the rest in any order, **Rename**, **Duplicate** (a private copy), **Make public** or **Make private**, **Copy link** for a public plan, and **Delete**. Deleting a plan also deletes its [ride](#guide/realtime-plan-signal), if it has one.
- **GPX not on this device** means the plan's route was uploaded in another browser. The plan opens without its map until you load the same file here.
- On a phone, tap a plan to open it. Its ⋮ menu also shows the plan's details.

**Share** copies a link ending in \`?race_plan=<id>\`.

- Only **public** plans open for other people. For a private plan you can still copy the link (others see "plan not found") or choose **Make public & copy link**.
- A plan made from an uploaded GPX doesn't include the map: the recipient must load the same GPX. Connect a RideWithGPS route and update the plan to avoid this.
- With a RideWithGPS route, the recipient must log in to RideWithGPS for the route to load.

#### Hidden stops

Switching a rest stop or intermediate stop off only hides it: its name, address and hours stay in the plan. A hidden stop that still has details says **Hidden — details kept** under its switch, with **Clear** (and, for a few seconds, a {{icon fa-solid fa-arrow-rotate-left}} button to undo it, with a bar showing the time left that pauses while your pointer is on the note). **Save**, **Share** and the validation status dialog list every such stop: click one to jump to its split, or **Remove all** to clear them before saving or sharing a clean plan. **Update** shows the same list before saving; once you choose **Update, keep details**, it asks again only if the hidden stops change.
`,
      },
    ],
  },

  // ── Settings & accounts ───────────────────────────────────────────────────
  {
    id: "settings",
    title: "Settings & Accounts",
    icon: "fa-solid fa-gear",
    page: {
      title: "Settings, Accounts & AI Assistant",
      description:
        "What each setting controls and how settings sync, which features need you to sign in, and how the AI planning assistant works.",
    },
    sections: [
      {
        id: "settings-dialog",
        title: "Settings",
        summary:
          "What each section of the Settings dialog controls, and how settings sync.",
        keywords:
          "settings tabs assistant api key model effort plan review limits rest stops eta margins stop search radius types map style race sheet course cues unpaved cut-off fueling sweat nutrition sync device account",
        body: `
**Settings** (top bar) has these tabs:

- **Rest stops** — search radius (0.5–25 mi or 1–40 km; default 1 km) and stop types, and the **ETA margins**: the *Near open* and *Near close* windows for rest stop badges, in whole minutes (default 15 and 7). With Google Places access, a text search (for this session only) replaces the types.
- **Map** — the starting base map for every map.
- **Race Sheet** — which [climbs](#guide/course-cues) are listed (default Cat 4 and harder, plus shorter climbs with a 12% pitch), and the shortest unpaved stretch in each split's course cues (default 1.5 mi / 2.4 km).
- **Fueling** — fluid units, hourly targets, schedule and absorption limits for new fueling plans.
- **Sweat** — your sweat test values and the **sweat log**; see [Fueling & Sweat Settings](#guide/nutrition-settings).
- **Assistant** — your API key, the [model and effort](#guide/ai-assistant-models) new chats start with, and the limits a [plan review](#guide/ai-assistant-review) uses. Shown only when the [AI Assistant](#guide/ai-assistant) is on for your account. The key is saved at once, on this device only.

**Save** saves every tab at once. If a value is invalid, Settings opens the tab that holds it.

Signed out, settings are saved on this device. When you sign in, the newer copy wins: device settings changed more recently than your account's are uploaded; otherwise the account's copy is used. Settings left on the device by a different account are never uploaded.
`,
      },
      {
        id: "permissions",
        title: "Advanced Features & Permissions",
        summary:
          "Features that need you to sign in, and why an option might be missing.",
        keywords:
          "permission gated access sign in account flag enable_google_maps enable_google_places enable_google_geocoding enable_ai_assistant enable_realtime_view ai assistant realtime ride beta google maps tiles places search geocoding missing option 403 forbidden",
        requires: ["signed-in"],
        body: `
Some features need you to be **signed in** and are permission-based. They are on by default for signed-in accounts, but can be turned off per account and may be disabled in the future depending on usage:

- **Google Maps base maps** (Maps, Satellite, Terrain, Dark).
- **Google Places search** — nearby stops from Google, and text search around a point or along a split.
- **Server-side geocoding** — city labels through the app's server (Google as a fallback) instead of directly from Nominatim.

The [AI planning assistant](#guide/ai-assistant) (beta) and the [Realtime tab](#guide/realtime-start) (beta) also need you to be signed in, but they are **off by default** and turned on per account.

Saved plans, sharing, settings sync and RideWithGPS route search also need the app's server; on builds without it, those buttons don't appear. If an option is missing, check that you're signed in; if it's still missing, it's turned off for your account.
`,
      },
      {
        id: "ai-assistant",
        title: "AI Assistant (beta)",
        summary:
          "Asking the AI assistant to review or bulk-edit your plan, or explain the app, with your own Anthropic API key.",
        keywords:
          "ai assistant claude anthropic api key chat button bubble minimize review check bulk edit preview apply discard undo clear key new chat privacy cost llm",
        requires: ["signed-in"],
        body: `
The assistant is **off by default** and turned on per account (see [Advanced Features & Permissions](#guide/permissions)). Once on, the round chat button ({{icon fa-solid fa-comments}}) at the bottom right of every tab opens it. On a wide screen (1200px and up) the panel docks beside the page, which narrows to make room. Drag its left edge to make it wider or narrower, from 320px up to 60% of the window or 960px, whichever is less; double-click the edge to reset it. The width is remembered on this device. On a smaller screen the panel floats above the button, and on a phone it fills the screen.

**Minimize** ({{icon fa-solid fa-minus}}, or {{kbd Esc}}) hides the panel and keeps the chat, a pending preview, and any reply still being written; a dot on the chat button tells you when a reply arrives. **Close** ({{icon fa-solid fa-xmark}}) also stops a reply in progress, and a pending preview counts as discarded. The **?** beside them opens this section.

Type in the chat box and press {{kbd Enter}} to send ({{kbd Shift}}+{{kbd Enter}} for a new line). The box grows with your message up to 8 lines (6 on a phone), then scrolls.

Each plan has its own chat, saved in this browser so it comes back after a reload, and the line under the chat box shows whether the prompt cache is warm. See [AI Assistant: Saved Chats, Cache & Privacy](#guide/ai-assistant-chats).

#### Your API key

It uses **your own Anthropic API key**. Choose **Set key** in the panel, or open **Settings → Assistant**, and paste it once. **Test key** checks it for free. It's stored only in this browser, tied to your account, and sent only to Anthropic, never to the app's server. Anthropic bills you; a bulk edit typically costs a few cents (see [Choosing a Model](#guide/ai-assistant-models)). **Clear key and chats** removes it, and signing out deletes it, so on a shared computer nobody else can use it.

#### What it sees

- **Sent:** a summary of the plan (course settings, segment and split names, distances, times, stop names and whether they're on, computed ETAs and totals) and a few settings (ETA margins, Quick Setup preferences, stop search preferences, which features your account can use, and whether the plan has a [Realtime ride](#guide/realtime-start)).
- **Sent when it reviews the plan:** what the [review](#guide/ai-assistant-review) found. For a stop that is closed, or close to opening or closing, when you arrive, that includes its opening hours for that arrival.
- **Not sent:** GPX track points, stop coordinates or addresses, any other stop's opening hours, fueling and sweat data, times logged on a Realtime ride, or who you are.
- **Kept by Anthropic:** what's sent is handled under Anthropic's terms for your API account, which normally keeps it for up to 30 days.

#### What it can do

- **Plan reviews**: ask "review my plan" to have it checked for closed stops, long stretches without a stop or sleep, and more. See [Plan Review](#guide/ai-assistant-review).
- **Bulk edits** to course, segment and split values: down time, adjustment, moving speed, notes, sleep time, segment overrides (down time ratio, speed delta), and the course's speeds, ratio, delta and start time. It can also switch rest stops on or off. For example: "clear down time and adjustment on all splits so the inherited values apply", or "no down time on the last split of each day". *First* and *last* are worked out from your plan as it is when you ask.
- **Questions** about how the app works: it reads this guide and names the section it used.

Every change comes as a preview, a grouped list of what changes (e.g. *Down time → cleared (uses 10% of moving time): 14 splits*), with **Apply** and **Discard**. Edits that would fail validation are never offered. You can keep editing the plan while a preview waits: **Apply** keeps your edits, and if they alter what the preview would change, it's updated for you to check and apply again. After applying, **Undo last edit** in the panel restores the plan, as long as you haven't changed anything else since.

Clearing a value makes it inherit: a cleared [down time](#guide/term-down-time-ratio) falls back to moving time × the down time ratio. [Adjustment](#guide/term-adjustment) has nothing to inherit, so a cleared adjustment is 0.

#### Limits

- It can't draw or change the route; it works on the loaded GPX or RideWithGPS route.
- It can't add or remove segments or splits, or edit stop details, yet.
- [Transit segments](#guide/transit-segments) are never edited.
- It can't see or change a [Realtime ride](#guide/realtime-start). An edit you apply to the plan reaches its ride only when you choose **Update**.
- It can make mistakes: check the preview before you apply.
`,
      },
      {
        id: "ai-assistant-review",
        title: "AI Assistant: Plan Review",
        summary:
          "What the assistant checks when you ask it to review your plan, and how to change the limits.",
        keywords:
          "ai assistant review check plan problems warnings closed stop near open close gap no open stop water food sleep 24 hours nap night dark unlikely value typo distance route limits",
        requires: ["signed-in"],
        body: `
Ask the [assistant](#guide/ai-assistant) to "review my plan" or "check my plan". The app runs the checks below on the plan as it is now, and the assistant explains what they found, warnings first. It can suggest fixes; as always, nothing changes until you choose **Apply**.

| Check | What it reports |
| --- | --- |
| **Stop hours** | A stop that is closed when you arrive (a warning; only a note if it opens before you leave), or within your *Near open* and *Near close* [margins](#guide/settings-dialog). Stops with no hours set are listed. |
| **Distance** | Splits that add up to more or less than the loaded route. A warning when it's off by more than 1%. |
| **No open stop** | Long stretches between stops that are open: a note after **3 hours**, a warning after **6 hours**. |
| **No sleep** | More than **24 hours** without sleep: a warning. |
| **Night** | When and where you ride in the dark (the sun more than 6° below the horizon). Always a note. |
| **Unlikely values** | Numbers that look like typing mistakes; see below. |

#### How time is counted

- **No open stop** runs from leaving one open stop to reaching the next, the start and finish included. Closed stops and stops with no hours set don't end a stretch. A closed stop that opens before you leave it does. Planned sleep isn't counted, but [transit](#guide/transit-segments) is.
- **No sleep** starts again only after a planned sleep of **90 minutes** or more. Shorter naps are mentioned but don't restart it. The 90 minutes can't be changed. Only a segment's **sleep time** counts as sleep; a long stop doesn't, though stops of 90 minutes or more are pointed out.

#### Changing the limits

**Settings → Assistant → Plan review** has *No open stop: note after*, *No open stop: warn after* and *No sleep: warn after*, in hours. Blank uses the default. They follow your account.

#### Unlikely values

These are warnings only; the plan still calculates.

- Speed under 5 mph (8 km/h) or over 28 mph (45 km/h)
- Down time or adjustment over 180 minutes, or an adjustment that takes off more than the split's down time
- Down time ratio over 0.5
- Speed ∆ over 3.1 mph (5 km/h)
- Sleep over 12 hours, or under 15 minutes (hours typed as minutes?)
- A split over 149 mi (240 km), or a transit over 48 hours

#### Good to know

- With no route loaded, the distance and night checks are skipped, and the assistant says so.
- If the plan has errors, only distances and typed values are checked. While the route is loading, ask again in a moment.
- A review covers only this list. It doesn't know about weather, road conditions, hills or your fitness, and stop hours are only as good as what's in the plan: check important stops yourself.
`,
      },
      {
        id: "ai-assistant-models",
        title: "AI Assistant: Choosing a Model & Cost",
        summary:
          "Which AI model and effort to pick, in plain language: good, better, best, and what each costs.",
        keywords:
          "ai assistant model effort opus sonnet haiku best better good cheap cheapest budget cost price money tokens settings low medium high which model",
        requires: ["signed-in"],
        body: `
The assistant can run on three AI **models**. Think of them as three helpers: the more skilled one costs more per question.

| Model | In short | Pick it for | Price next to Opus |
|---|---|---|---|
| **Opus** | **Best** | Complicated requests with several steps or conditions, or when a cheaper model got it wrong | Full price |
| **Sonnet** | **Better** | Everyday edits and questions | About half |
| **Haiku** | **Good** | Simple, clear edits ("set every down time to 20") and quick questions | About a fortieth |

**Not sure?** Stay on **Opus**, the starting choice. **Watching your budget?** Try **Sonnet** first, then **Haiku** for simple edits. A cheaper model can't harm your plan: every edit is still checked and shown to you before it's applied. The risk is asking twice.

#### Effort

**Effort** is how long the model thinks before it answers. More thinking costs more and takes longer.

- **Low** (the starting choice) is enough for most edits.
- **Medium** or **High** can help when an answer missed something, or a request has many conditions.

If a cheap model struggles, moving up a model usually helps more than raising the effort.

#### Where to choose

- **Settings → Assistant** sets what **new chats** start with. It follows your account.
- The button under the chat box (e.g. *Opus 5.6 · Low*) changes **this chat** only. Changing the model partway re-sends the chat once at full price, so it's best done in a **New chat**.

#### What it costs

**This chat ≈ $0.14** under the chat box adds up what the chat has cost so far. It's an estimate from Anthropic's list prices; your real bill is in the Claude Console. Long chats cost more per message, because the whole chat is sent each time, so start a **New chat** for a new topic.

Opus needs an Anthropic account with standard 30-day data retention, which is the normal setup. If yours has it turned off, use Sonnet or Haiku.
`,
      },
      {
        id: "ai-assistant-chats",
        title: "AI Assistant: Saved Chats, Cache & Privacy",
        summary:
          "How the assistant keeps one chat per plan, what the prompt cache status means, and when saved chats are deleted.",
        keywords:
          "ai assistant chat history saved per plan reload prompt cache warm cold expired cost privacy delete sign out clear key new chat",
        requires: ["signed-in"],
        body: `
#### One chat per plan

Each plan has its own chat, saved in this browser so it's still there after a reload.

- A plan saved to your account keeps its chat: open it again from **My Plans** and the chat comes back.
- The unsaved plan in the form has a chat too. **Save** keeps that chat with the new plan; **Save as…** on a saved plan copies the chat so far to the new plan, and from then on the two chats are separate.
- Loading another plan, an example or a file, or **Reset**, opens that plan's chat (a new one for anything unsaved). The replaced unsaved plan's chat is deleted.
- If the page reloads while a reply is being written or a preview is waiting, the chat says so and nothing is changed: ask again.
- A chat is saved up to about 1 MB of text, a long conversation. Past that the panel stops saving it and asks you to start a **New chat**. The 20 most recently used chats are kept; older ones are deleted.

#### Privacy and clean-up

A chat holds a summary of your plan, so:

- It's stored only in this browser, under your account, and never sent to the app's server.
- Signing out (**Sign out**, or a session that ends, also from another tab) deletes every saved chat and your API key on this device. If your session ended while CPC was closed, they're deleted as soon as CPC opens and finds you signed out.
- When someone signs in on this browser, chats and keys saved by any other account are deleted first, so nobody sees another account's chats or uses another account's key.
- **Clear key and chats** (Settings → Assistant) deletes your API key and every saved chat. **New chat** deletes the current plan's chat. Deleting a plan in **My Plans** deletes its chat.
- What each request sends to Anthropic is listed under [What it sees](#guide/ai-assistant).

#### The prompt cache

Every message sends the assistant's instructions, the Guide's table of contents and the whole chat so far. Anthropic's **prompt cache** keeps that for **5 minutes** after each request, private to your API key's organization. Reading it back costs about a twentieth of the normal price (a tenth on Haiku), so a quick follow-up is cheap and a long chat stays affordable. The line under the chat box shows its state:

- {{icon fa-solid fa-snowflake}} **Cache cold:** nothing cached yet (a new chat, or nothing sent recently). The next message is sent at full price, and cached for the one after. Each model has its own cache, so changing the model in the middle of a chat makes it cold; changing the effort doesn't.
- {{icon fa-solid fa-fire}} **Cache warm:** how much of the last request came from it. The {{icon fa-regular fa-clock}} timer at the end shows the time until it expires, in whole minutes and then seconds in the last minute; hover it for the exact time. Each message sent before it runs out reads the chat cheaply and restarts the timer.
- {{icon fa-solid fa-hourglass-end}} **Cache expired:** the next message re-sends the whole chat at full price. For a long chat about something new, a **New chat** is cheaper.

The countdown starts when a request starts, so it's approximate. Coming back to a chat within 5 minutes, even after a reload, still finds it warm.
`,
      },
    ],
  },

  // ── Disclaimers ───────────────────────────────────────────────────────────
  {
    id: "disclaimers",
    title: "Disclaimers",
    icon: "fa-solid fa-triangle-exclamation",
    page: {
      title: "Weather, Stop & Surface Data Accuracy",
      description:
        "How far to trust the weather forecast, stop hours, addresses and surface data in a ride plan, and which devices are supported.",
    },
    sections: [
      {
        id: "weather-accuracy",
        title: "Weather Data Accuracy",
        summary: "Why the weather is an estimate, especially far ahead.",
        keywords:
          "weather accuracy sampling resolution timing forecast reliability",
        body: `
Each 15-minute sample uses the **nearest hourly** reading for a point rounded to about 1 km, so changes within the hour are smoothed out.

Samples are only as good as the timing: ride faster or slower than projected, or stop longer, and you'll be somewhere else at that time. Forecasts more than a few days out are much less reliable, and archive dates have no precipitation probability.

Wind impact compares the wind with the straight line from each split's start to its end, so it can misjudge long, winding or out-and-back splits. Shorter splits give a truer result.
`,
      },
      {
        id: "weather-rate-limits",
        title: "Weather Fetching & Rate Limits",
        summary: "How weather is fetched, and what to do when some is missing.",
        keywords:
          "weather fetch rate limit batch open-meteo 50 locations progressive failed missing cache 429",
        body: `
Weather comes from **Open-Meteo**, straight from your browser. The free API takes **50 locations per request**, so long routes are fetched in batches, one after another with a 200 ms pause, to stay within the free limits (600 calls a minute, 5,000 an hour). Data appears **progressively** as batches finish, and results are cached in the browser tab for an hour.

**Failed requests aren't retried.** If a batch fails (for example with *429 Too Many Requests*), those points have no weather. Wait a minute and click **Forecast** again. Long routes can take a minute or more.
`,
      },
      {
        id: "data-accuracy",
        title: "Stop Data Accuracy",
        summary: "Verify stop addresses and hours before relying on them.",
        keywords:
          "accuracy openstreetmap volunteer address hours verify google places",
        body: `
Stop data, addresses and hours come from **OpenStreetMap** volunteers, and accuracy varies. **Verify addresses and hours yourself** before relying on them for an event. With Google Places access, results come from Google Places and match what Google Maps shows.
`,
      },
      {
        id: "surface-road-data",
        title: "Surface & Road Data",
        summary:
          "Where the surface and road types come from, and how far to trust them.",
        keywords:
          "surface road type accuracy openstreetmap ridewithgps tags gravel unpaved coverage verify",
        requires: ["ridewithgps"],
        body: `
Surface and road types come from **OpenStreetMap** tags, passed on by **RideWithGPS**. Volunteers map them, so coverage and accuracy vary by region, and tags can be years out of date.

- Many roads are tagged only *paved* or *unpaved*. Gravel counts only roads tagged as gravel, so it can be far below the unpaved share.
- A surface tag says what a road is made of, not what state it's in: fresh gravel, washboard, mud after rain and minimum-maintenance roads can all carry the same tag.
- Road type describes the road's role in the network, not how busy it is at the time you ride it.

Check unfamiliar stretches yourself (satellite or street-level imagery, recent rides, the event's notes) before relying on them.
`,
      },
      {
        id: "address-resolution",
        title: "Address Resolution",
        summary: "What happens when a stop has no usable address.",
        keywords:
          "address resolution geocoding coordinates overpass mirror fallback",
        body: `
The nearby stop search tries to fix missing or broken addresses by reverse geocoding; when that fails, the coordinates are shown instead. Overpass queries fall back through several public mirrors if one is slow or down.
`,
      },
      {
        id: "browser-support",
        title: "Browser & Device Support",
        summary: "Supported screen sizes and input devices.",
        keywords:
          "browser device support screen size mobile phone iphone responsive minimum width touch",
        body: `
The app needs a modern browser.

**Phones:** the phone layout is designed for **iPhone 17 / iPhone 17 Pro in portrait (402 px wide)** and is also checked on iPhone 17 Pro Max (440 px). Narrower screens aren't supported. On a phone:

- The course header always shows **Export**, **Share** and **Save** in the same places; everything else (Reset, Import, Update, Forecast, GPX) is in the **⋯** menu, which lists only what the current tab offers. On any screen, the header also switches to this layout when the course name is too long to fit beside the full row of buttons.
- The app's version is at the bottom of the ☰ menu; on wider screens it's beside the app's name.
- Number fields open the iPhone keypad instead of showing ▲/▼ buttons.
- Splits use the full screen width; a coloured stripe on the left shows they belong to the segment above.
- The Race Sheet summary and its **More details** use the same two-column list, and hide rows that are zero or repeat another (Sleep, Adj Time, Transit, and Active when there's no sleep). Tap the course description to read all of it.

**Tablets and computers** show the map and form side by side and fit more of each split on screen.
`,
      },
    ],
  },

  // ── Reference ─────────────────────────────────────────────────────────────
  {
    id: "reference",
    title: "Reference",
    icon: "fa-solid fa-book",
    page: {
      title: "How the Pacing Calculation Works",
      description:
        "The exact steps used to project times, with default values and limits, the course JSON format, URL parameters and browser storage.",
    },
    sections: [
      {
        id: "calculation",
        title: "How the Calculation Works",
        summary: "The exact steps the app uses to project times.",
        keywords:
          "algorithm calculation formula pacing projection client browser",
        body: `
The calculation runs in your browser, in this order:

1. In **Target** mode, markers are turned into split lengths (each marker minus the previous one).
2. The rolling speed starts at the course **Speed**.
3. For each segment:
  - A **transit** segment takes its Transit Time and moves the position by its Distance. The rolling speed passes through unchanged.
  - Otherwise, segment overrides apply: Speed (else the rolling speed), Min Speed, Down Time Ratio and Speed Delta (else the course values). A segment Speed below its Min Speed is an error; an inherited speed below it is raised to it.
4. For each split in a riding segment:
  - A split **Speed** replaces the rolling speed.
  - moving time = distance ÷ speed.
  - down time = the split's Down Time if set, else moving time × Down Time Ratio; zero on the last split when *Down Time on Last* is off.
  - ETA = start + moving + down; Depart By = ETA + adjustment time. The next split starts at Depart By.
  - Then rolling speed = max(speed + Speed Delta, Min Speed).
5. The next segment starts after the previous one's **sleep**. The course ends after the last segment and its sleep.
6. Sub-splits divide each split's distance by the sub-split mode and share its down time evenly (Hourly fills each hour); adjustment time isn't applied to them.
`,
      },
      {
        id: "defaults-limits",
        title: "Defaults & Limits",
        summary: "Default values, allowed ranges and timing constants.",
        keywords: "default limit range minimum maximum constant",
        body: `
| Setting | Default | Allowed |
| --- | --- | --- |
| Units / Distance Mode | Imperial / Split | — |
| Speed, Min Speed | blank (required) | ≥ 0 |
| Down Time Ratio | 0 | 0–1 |
| Speed ∆ | 0 | any |
| Sub-Split Mode | Hourly; Fixed *Last Threshold* 20 | — |
| Start Time / Timezone | now / browser timezone | — |
| Description | — | 400 characters |
| Intermediate stop | — | splits ≥ 20 mi (32 km) |
| ETA margins | 15 / 7 min | whole minutes ≥ 0 |
| Stop search radius | 1 km | 0.5–25 mi or 1–40 km |
| Unpaved cue cut-off | 1.5 mi / 2.4 km | 0.1–62 mi or 0.1–100 km |
| Climbs listed | Cat 4 and harder | All, Cat 4, 3 or 2 and harder |
| Steep pitch | 12% (on) | 4–30%, or off |
| Plan review: no open stop | note after 3 h, warn after 6 h | 0.5–48 h; warn above note |
| Plan review: no sleep | warn after 24 h | 12–72 h |
| Fluid units | Match course | course, ml, fl oz |
| Hourly targets | blank | ≥ 0 |
| Sodium replaced | 100% | 0–100% |
| Sip cadence | 10 min | 1–60, whole |
| Solid offset | 5 min | ≥ 0.01 and < sip cadence |
| Minimum solid gap | 30 min | 0–180 |
| Concentration cap | 12% | 5–30%, steps of 0.5 |
| Rolling window | 60 min | 10–240, steps of 10 |
| Sweat rate / sodium / deficit | blank | ≥ 0 |
| Planning temperature | blank (tests' average) | −30–55 °C |
| Heat sensitivity | blank (fitted) | 0–0.2 L/h per °C |
| Recency half-life | 42 days | 1–730 days or blank |
| Sweat test duration | — | ≥ 20 min |
| Fueling plan length | — | 1 min – 24 h |
| Quick Setup | 1 segment; 50 mi / 80 km splits; leftover under 10 mi / 16 km folded in | 100 segments, 500 splits |
| Auto-Name template | — | 200 characters |
| Auto-Name place corrections | — | 200 per plan, 80 characters each |
| Saved plan size | — | 2 MB |

Timing: results recalculate 250 ms after typing stops; the course auto-saves after 500 ms; GPX distance tolerance is ±0.05 mi/km; under-target flag below 90%; weather every 15 min, 50 points per request, cached 1 h; city labels one per second, cached 30 days.
`,
      },
      {
        id: "course-json",
        title: "Course JSON Format",
        summary:
          "The fields of an exported course file and how they map to the UI.",
        keywords:
          "json format schema field export import payload nullified split_delta include_end_down_time",
        body: `
An exported course is a JSON object. Numbers typed into the form are stored as **strings**, distances and speeds are in the course \`unitSystem\`, and every time field is in **minutes**.

| JSON field | UI label / meaning |
| --- | --- |
| \`name\`, \`description\` | Course name, Description |
| \`unitSystem\` | Units: \`imperial\` or \`metric\` |
| \`mode\` | Distance Mode: \`distance\` (Split) or \`target_distance\` (Target) |
| \`init_moving_speed\`, \`min_moving_speed\` | Speed, Min Speed |
| \`down_time_ratio\`, \`split_delta\` | Down Time Ratio, Speed ∆ |
| \`start_time\`, \`timezone\` | Start Time (\`YYYY-MM-DDTHH:MM\`, read in \`timezone\`), Timezone (IANA name) |
| \`sub_split_mode\` | \`hour\`, \`even\`, \`fixed\` or \`custom\`, with \`sub_split_count\`, \`sub_split_distance\`, \`last_sub_split_threshold\`, \`sub_split_distances\` |
| \`gpxFileName\`, \`rwgpsRouteId\` | The GPX to restore from this browser; the RideWithGPS route |
| \`segments[]\` | Segments, in order |
| segment \`sleep_time\` | Sleep Time (min) |
| segment \`include_end_down_time\` | Down Time on Last |
| segment \`down_time_ratio\`, \`split_delta\`, \`moving_speed\`, \`min_moving_speed\` | Optional overrides (blank = inherit) |
| segment \`nullified\`, \`fixed_elapsed_time\` | Transit toggle, Transit Time (min) |
| segment \`splits[]\` | Splits, in order |
| split \`distance\` | Distance (length, or marker in Target mode) |
| split \`moving_speed\`, \`down_time\`, \`adjustment_time\` | Speed, Down Time (min), Adj. Time (min) |
| split \`differentTimezone\`, \`timezone\`, \`tzManuallySet\` | Split Timezone override |
| split \`sub_split_override\` | Use the split's own sub-split fields |
| split \`rest_stop\`, \`intermediate_stop\` | Stops: \`enabled\`, \`name\`, \`address\`, \`alt\` (Alt URL), \`lat\`, \`lon\`, \`googlePlaceId\`, \`sameHoursEveryDay\`, \`allDays\`, \`perDay\` |
| split \`notes\` | Notes |
| split \`nutrition\` | The split's fueling plan (planner document) |

Hours entries are \`{ "mode": "hours" | "24h" | "closed", "opens": "HH:MM", "closes": "HH:MM" }\`; \`perDay\` runs Monday to Sunday. The intermediate stop is positioned by \`lat\`/\`lon\`; its \`distance\` field isn't saved.
`,
      },
      {
        id: "url-parameters",
        title: "URL Parameters",
        summary: "Links that open a tab, an example or a shared plan.",
        keywords: "url parameter query link tab example race_plan deep link",
        body: `
| Parameter | Effect |
| --- | --- |
| \`?tab=course\` / \`fueling\` / \`race_sheet\` | Opens that tab (\`planning\` and \`projections\` still work). |
| \`?example=<name>\` | Loads an example: \`simple\`, \`complex\`, \`mishigami-2025\`, \`trans-am-2026\`. |
| \`?race_plan=<id>\` | Loads a saved plan (public, or your own). |
`,
      },
      {
        id: "browser-storage",
        title: "Browser Storage",
        summary: "What the app keeps in this browser, and under which keys.",
        keywords:
          "localstorage indexeddb sessionstorage cache storage service worker offline keys clear cache privacy",
        body: `
| Where | Key | Holds |
| --- | --- | --- |
| localStorage | \`ultra-cycling-planner-form\` | The current course |
| localStorage | \`ultra-cycling-planner-active-plan\`, \`ultra-cycling-planner-plan-clean\` | The loaded saved plan and its last-saved state |
| localStorage | \`user_settings_v1\`, \`user_settings_account\` | Settings, and the account they last synced with |
| localStorage | \`rwgps_access_token\`, \`rwgps_user_id\` | RideWithGPS authorization |
| localStorage | \`geo:*\` | Cached city labels |
| localStorage | \`split_map_route_colour_v1\` | How split maps colour the route (Plain, Surface, Road or Light) |
| localStorage | \`cpc-anthropic-key\` | Your Anthropic API key for the [AI Assistant](#guide/ai-assistant), deleted when you sign out |
| localStorage | \`cpc-anthropic-key-owner\` | Which account saved that key |
| localStorage | \`cpc-assistant-width\` | The width you dragged the docked [AI Assistant](#guide/ai-assistant) panel to |
| localStorage | \`cpc-assistant-chat:…\` | Saved [AI Assistant chats](#guide/ai-assistant-chats), one per account and plan |
| localStorage | \`cpc-assistant-local-plan\` | Which saved chat belongs to the unsaved plan in the form |
| IndexedDB | \`ultra-cycling-planner-gpx\` | GPX files, by file name and as \`current\` |
| sessionStorage | \`om-*\` | Cached weather (1 hour) |
| Cache Storage | \`workbox-precache-…\` | The app's own files, so it [opens with no signal](#guide/realtime-plan-signal) |

Clearing this site's data in the browser removes all of it.
`,
      },
    ],
  },
];
