import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  createRacePlan,
  deleteRacePlan,
  getRacePlan,
  listAllRacePlans,
  updateRacePlan,
} from "../api";
import type { RacePlanSummary } from "../api";
import type { CourseForm as CourseFormState } from "../types";
import ConfirmModal from "./ConfirmModal";
import { TitleWithHelp } from "./HelpLink";
import { deletePlanChats, savedPlanKey } from "../ai/chatStore";
import { listGpxNames } from "../gpxStore";
import { droppedRide } from "../realtime/rideStore";
import {
  copyName,
  dateBlock,
  filterPlans,
  groupPlans,
  NO_FILTERS,
  planFacts,
  planYears,
  rideText,
  searchPlans,
  type PlanFilters,
  type PlanSort,
} from "../planList";
import { planShareUrl } from "../utils";
import { checkpointCount } from "./realtime/rideFormat";

/** Work in the form that opening a plan would replace. */
export interface UnsavedWork {
  name: string;
  /** It is a saved plan of the rider's own, so it can be updated from here. */
  canSave: boolean;
}

interface RacePlanModalProps {
  open: boolean;
  onClose: () => void;
  /** Increment this to force a refresh (e.g. after saving a plan). */
  savedVersion: number;
  /** The plan in the form, if it is a saved one. */
  openPlanId: string | null;
  unsaved: UnsavedWork | null;
  /** Saves the plan in the form. Rejects with a message to show. */
  onSaveOpenPlan: () => Promise<void>;
  /** Called when user loads a saved plan; receives the form and the plan summary. */
  onLoad: (form: CourseFormState, plan: RacePlanSummary) => void;
  /** A plan's name or visibility was changed here. */
  onChanged: (plan: RacePlanSummary) => void;
  onDeleted: (planId: string) => void;
  /** Save the course in the form as a new plan. */
  onSaveCourse: () => void;
  onBrowseExamples: () => void;
  /** Whose rides to show with the plans, or null when Realtime is off. */
  rideUserId: string | null;
}

interface OpenMenu {
  planId: string;
  /** The ⋮ button, to place the menu by and to give the focus back to. */
  anchor: HTMLElement;
}

type Question = { kind: "open" | "public" | "delete"; plan: RacePlanSummary };

const NOTICE_MS = 3500;

function deleteMessage({ ride }: RacePlanSummary): string {
  const withRide = !ride
    ? ""
    : ride.logged_count > 0
      ? `Its ride, with times logged at ${checkpointCount(ride.logged_count)}, will be deleted too. `
      : "Its ride will be deleted too. ";
  return `${withRide}This can't be undone.`;
}

function publicMessage({ summary }: RacePlanSummary): string {
  const route = summary?.rwgps_route_id
    ? " They need to log in to RideWithGPS to see its route."
    : summary?.gpx_file_name
      ? " They won't get the map, because its route is a GPX file you uploaded."
      : "";
  return `Anyone with the link can open it, with its stops and notes.${route}`;
}

export default function RacePlanModal({
  open,
  onClose,
  savedVersion,
  openPlanId,
  unsaved,
  onSaveOpenPlan,
  onLoad,
  onChanged,
  onDeleted,
  onSaveCourse,
  onBrowseExamples,
  rideUserId,
}: RacePlanModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** Null until the first answer. */
  const [plans, setPlans] = useState<RacePlanSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<PlanSort>("date");
  const [filters, setFilters] = useState<PlanFilters>(NO_FILTERS);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [renaming, setRenaming] = useState<{
    id: string;
    draft: string;
  } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  /** A request about a plan is on its way. */
  const [busy, setBusy] = useState(false);
  /** GPX files kept in this browser, or null if that can't be told. */
  const [gpxNames, setGpxNames] = useState<Set<string> | null>(null);
  const latestLoad = useRef(0);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  async function loadPlans() {
    const load = ++latestLoad.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const all = await listAllRacePlans();
      if (load === latestLoad.current) setPlans(all);
    } catch {
      if (load === latestLoad.current) setLoadFailed(true);
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  }

  // Each time it opens, as rides and other devices change plans in between.
  // The list from last time stays up until the answer comes.
  useEffect(() => {
    if (!open) return;
    void loadPlans();
    listGpxNames().then(setGpxNames, () => setGpxNames(null));
  }, [open, savedVersion]);

  useEffect(() => {
    if (open) return;
    setQuery("");
    setFilters(NO_FILTERS);
    setMenu(null);
    setRenaming(null);
    setQuestion(null);
    setError(null);
    setNotice(null);
  }, [open]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  const withRides = rideUserId !== null;
  const shown = useMemo(
    () =>
      filterPlans(
        searchPlans(plans ?? [], query),
        filters,
        withRides,
        new Date(),
      ),
    [plans, query, filters, withRides],
  );
  const groups = useMemo(
    () => groupPlans(shown, sort, withRides, new Date()),
    [shown, sort, withRides],
  );
  const filtered = Object.values(filters).some(Boolean);
  const years = planYears(plans ?? []);
  // Still offered when its last plan has just been deleted.
  if (filters.year && !years.includes(filters.year)) years.push(filters.year);

  const setFilter = (patch: Partial<PlanFilters>) =>
    setFilters((prev) => ({ ...prev, ...patch }));

  function showAll() {
    setQuery("");
    setFilters(NO_FILTERS);
  }

  /** Runs one request at a time, with `failed` shown if it is refused. */
  async function attempt(failed: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch {
      setError(failed);
    } finally {
      setBusy(false);
    }
  }

  function changed(updated: RacePlanSummary) {
    setPlans((prev) =>
      (prev ?? []).map((p) =>
        // Its ride comes with the list only.
        p.id === updated.id ? { ...p, ...updated, ride: p.ride } : p,
      ),
    );
    onChanged(updated);
  }

  function requestOpen(plan: RacePlanSummary) {
    setMenu(null);
    if (unsaved) setQuestion({ kind: "open", plan });
    else void openPlan(plan);
  }

  const openPlan = (plan: RacePlanSummary) =>
    attempt(
      `Could not open "${plan.name}". Check your connection and try again.`,
      async () => {
        const { payload, ...summary } = await getRacePlan(plan.id);
        onLoad(payload as CourseFormState, summary);
        onClose();
      },
    );

  async function saveAndOpen(plan: RacePlanSummary) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSaveOpenPlan();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      return;
    }
    setBusy(false);
    await openPlan(plan);
  }

  function rename(plan: RacePlanSummary, draft: string) {
    const name = draft.trim();
    if (!name) return;
    if (name === plan.name) {
      setRenaming(null);
      return;
    }
    void attempt(`Could not rename "${plan.name}".`, async () => {
      changed((await updateRacePlan(plan.id, { name })).plan);
      setRenaming(null);
    });
  }

  const duplicate = (plan: RacePlanSummary) =>
    attempt(`Could not duplicate "${plan.name}".`, async () => {
      const name = copyName(
        plan.name,
        (plans ?? []).map((p) => p.name),
      );
      const { payload, description } = await getRacePlan(plan.id);
      // Opening a plan takes its name from the course itself.
      const copy = { ...(payload as CourseFormState), name };
      const created = await createRacePlan(name, false, description, copy);
      setPlans((prev) => [...(prev ?? []), created]);
      setNotice(`Saved "${name}"`);
    });

  async function copyLink(
    plan: RacePlanSummary,
    done: string,
    notCopied: string,
  ) {
    try {
      await navigator.clipboard.writeText(planShareUrl(plan.id));
      setNotice(done);
    } catch {
      setNotice(notCopied);
    }
  }

  const makePublic = (plan: RacePlanSummary) =>
    attempt(`Could not make "${plan.name}" public.`, async () => {
      changed((await updateRacePlan(plan.id, { is_public: true })).plan);
      // Some browsers only allow copying right after a tap, not after a request.
      await copyLink(
        plan,
        "Now public. Link copied.",
        "Now public. Use Copy link in its menu to share it.",
      );
    });

  const makePrivate = (plan: RacePlanSummary) =>
    attempt(`Could not make "${plan.name}" private.`, async () => {
      changed((await updateRacePlan(plan.id, { is_public: false })).plan);
      setNotice("Now private. Its link no longer works for other people.");
    });

  const pin = ({ id, name, is_pinned }: RacePlanSummary) =>
    attempt(`Could not ${is_pinned ? "unpin" : "pin"} "${name}".`, async () => {
      changed((await updateRacePlan(id, { is_pinned: !is_pinned })).plan);
      setNotice(
        is_pinned ? `Unpinned "${name}"` : `Pinned "${name}" to the top`,
      );
    });

  const remove = ({ id, name, ride }: RacePlanSummary) =>
    attempt(`Could not delete "${name}".`, async () => {
      await deleteRacePlan(id);
      if (ride && rideUserId) droppedRide(rideUserId, ride.id);
      onDeleted(id);
      // Its saved assistant chats go with it.
      deletePlanChats(savedPlanKey(id));
      setPlans((prev) => (prev ?? []).filter((p) => p.id !== id));
      setNotice(`Deleted "${name}"`);
    });

  function gpxMissing({ summary }: RacePlanSummary): boolean {
    return !!(
      gpxNames &&
      summary?.gpx_file_name &&
      !summary.rwgps_route_id &&
      !gpxNames.has(summary.gpx_file_name)
    );
  }

  function closeMenu() {
    menu?.anchor.focus();
    setMenu(null);
  }

  const menuPlan = menu && plans?.find((p) => p.id === menu.planId);
  const answer = (then: (plan: RacePlanSummary) => void) => () => {
    const plan = question?.plan;
    setQuestion(null);
    if (plan) then(plan);
  };

  return (
    <>
      <dialog
        ref={dialogRef}
        className="legend-modal race-plan-modal"
        onClose={onClose}
        onCancel={(e) => {
          // Escape closes the menu or the name field first.
          if (!menu && !renaming) return;
          e.preventDefault();
          closeMenu();
          setRenaming(null);
        }}
      >
        <div className="legend-header">
          <TitleWithHelp help="saved-plans">
            <h2>My Race Plans</h2>
          </TitleWithHelp>
          <button className="legend-close" onClick={onClose} aria-label="Close">
            <i className="fas fa-times" />
          </button>
        </div>

        {plans && plans.length > 0 && (
          <div className="plan-toolbar">
            <div className="plan-search">
              <i className="fas fa-magnifying-glass" aria-hidden="true" />
              <input
                type="search"
                id="plan-search"
                aria-label="Search plans"
                placeholder="Search plans"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <select
              aria-label="Sort plans"
              value={sort}
              onChange={(e) => setSort(e.target.value as PlanSort)}
            >
              <option value="date">Ride date</option>
              <option value="edited">Last edited</option>
              <option value="name">Name</option>
            </select>
            <div
              className="plan-filters"
              role="group"
              aria-label="Filter plans"
            >
              <select
                aria-label="Status"
                className={filters.status && "plan-filter--on"}
                value={filters.status}
                onChange={(e) =>
                  setFilter({ status: e.target.value as PlanFilters["status"] })
                }
              >
                <option value="">Any status</option>
                <option value="upcoming">Upcoming</option>
                <option value="past">Past</option>
                {withRides && (
                  <optgroup label="Ride">
                    <option value="riding">Riding now</option>
                    <option value="pending">Not started</option>
                    <option value="finished">Finished</option>
                  </optgroup>
                )}
              </select>
              <select
                aria-label="Year"
                className={filters.year && "plan-filter--on"}
                value={filters.year}
                onChange={(e) => setFilter({ year: e.target.value })}
              >
                <option value="">Any year</option>
                {years.map((year) => (
                  <option key={year}>{year}</option>
                ))}
              </select>
              <select
                aria-label="Who can open it"
                className={filters.access && "plan-filter--on"}
                value={filters.access}
                onChange={(e) =>
                  setFilter({ access: e.target.value as PlanFilters["access"] })
                }
              >
                <option value="">Any access</option>
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </div>
          </div>
        )}

        <div
          className="legend-body race-plan-modal-body"
          aria-busy={loading || busy}
        >
          {error && (
            <p className="field-error-msg" role="alert">
              {error}
            </p>
          )}
          {loadFailed && (
            <p className="plan-load-failed" role="alert">
              {plans
                ? "Could not refresh your plans."
                : "Could not load your plans."}{" "}
              <button
                type="button"
                className="ghost-btn"
                onClick={() => void loadPlans()}
              >
                Try again
              </button>
            </p>
          )}

          {plans && filtered && shown.length > 0 && (
            <p className="plan-count">
              {shown.length} of {plans.length} plans
              <button type="button" className="link-btn" onClick={showAll}>
                Show all
              </button>
            </p>
          )}

          {!plans ? (
            !loadFailed && <p className="gpx-search-empty">Loading…</p>
          ) : plans.length === 0 ? (
            <div className="plan-empty">
              <strong>No saved plans yet</strong>
              <p>
                Save the course you're working on, or start from an example.
              </p>
              <div>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={onBrowseExamples}
                >
                  Browse examples
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={onSaveCourse}
                >
                  Save this course
                </button>
              </div>
            </div>
          ) : shown.length === 0 ? (
            <div className="plan-empty">
              <p>
                No plans match
                {query.trim() ? ` "${query.trim()}"` : " these filters"}
                {query.trim() && filtered && " with these filters"}.
              </p>
              <button type="button" className="ghost-btn" onClick={showAll}>
                Show all plans
              </button>
            </div>
          ) : (
            groups.map((group) => (
              <Fragment key={group.title ?? "all"}>
                {group.title && (
                  <h3 className="plan-group-title">{group.title}</h3>
                )}
                <ul className="plan-list">
                  {group.plans.map((plan) => {
                    const isOpen = plan.id === openPlanId;
                    const date = dateBlock(plan);
                    return (
                      <li
                        key={plan.id}
                        className={`plan-row${isOpen ? " plan-row--open" : ""}`}
                      >
                        <div
                          className="plan-date"
                          title={date ? date.full : "No start date"}
                        >
                          {date ? (
                            <>
                              <span>{date.month}</span>
                              <strong>{date.day}</strong>
                            </>
                          ) : (
                            <strong aria-label="No start date">–</strong>
                          )}
                        </div>
                        <div className="plan-info">
                          {renaming?.id === plan.id ? (
                            <form
                              className="plan-rename"
                              onSubmit={(e) => {
                                e.preventDefault();
                                rename(plan, renaming.draft);
                              }}
                              onKeyDown={(e) => {
                                if (e.key !== "Escape") return;
                                // Not the dialog: it can't always be kept open from onCancel.
                                e.preventDefault();
                                setRenaming(null);
                              }}
                            >
                              <input
                                aria-label="Plan name"
                                maxLength={255}
                                autoFocus
                                value={renaming.draft}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) =>
                                  setRenaming({
                                    id: plan.id,
                                    draft: e.target.value,
                                  })
                                }
                              />
                              <button
                                type="submit"
                                className="ghost-btn ghost-btn--primary"
                                disabled={busy || !renaming.draft.trim()}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="ghost-btn"
                                onClick={() => setRenaming(null)}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <strong className="plan-name">{plan.name}</strong>
                          )}
                          <span className="plan-chips">
                            {isOpen && (
                              <span className="plan-chip plan-chip--open">
                                Open now
                              </span>
                            )}
                            {isOpen && unsaved && (
                              <span className="plan-chip plan-chip--warn">
                                Unsaved changes
                              </span>
                            )}
                            {rideUserId && plan.ride && (
                              <span
                                className={`plan-chip ${plan.ride.finished_at ? "plan-chip--done" : "plan-chip--warn"}`}
                              >
                                <i
                                  className="fas fa-stopwatch"
                                  aria-hidden="true"
                                />{" "}
                                {rideText(plan.ride)}
                              </span>
                            )}
                            {plan.is_public && (
                              <span className="plan-chip">
                                <i className="fas fa-link" aria-hidden="true" />{" "}
                                Public
                              </span>
                            )}
                            {gpxMissing(plan) && (
                              <span
                                className="plan-chip plan-chip--warn"
                                title={`Load "${plan.summary?.gpx_file_name}" here to see its map`}
                              >
                                <i
                                  className="fas fa-triangle-exclamation"
                                  aria-hidden="true"
                                />{" "}
                                GPX not on this device
                              </span>
                            )}
                          </span>
                          <span className="plan-facts">
                            {planFacts(plan, sort, new Date())}
                          </span>
                          {plan.description && (
                            <span
                              className="plan-description"
                              title={plan.description}
                            >
                              {plan.description}
                            </span>
                          )}
                        </div>
                        {plan.is_pinned && (
                          <i
                            className="fas fa-thumbtack plan-pin"
                            aria-hidden="true"
                          />
                        )}
                        {!isOpen && renaming?.id !== plan.id && (
                          <button
                            type="button"
                            className="ghost-btn plan-open-btn"
                            aria-label={`Open ${plan.name}`}
                            disabled={busy}
                            onClick={() => requestOpen(plan)}
                          >
                            Open
                          </button>
                        )}
                        <button
                          type="button"
                          className="plan-more-btn"
                          aria-haspopup="menu"
                          aria-expanded={menu?.planId === plan.id}
                          aria-label={`More actions for ${plan.name}`}
                          disabled={busy}
                          onClick={(e) =>
                            setMenu({
                              planId: plan.id,
                              anchor: e.currentTarget,
                            })
                          }
                        >
                          <i
                            className="fas fa-ellipsis-vertical"
                            aria-hidden="true"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Fragment>
            ))
          )}
        </div>

        {menu && menuPlan && (
          <PlanMenu
            plan={menuPlan}
            anchor={menu.anchor}
            facts={[
              dateBlock(menuPlan)?.full,
              planFacts(menuPlan, "name", new Date()),
            ]
              .filter(Boolean)
              .join(" · ")}
            gpxMissing={gpxMissing(menuPlan)}
            onOpen={
              menuPlan.id === openPlanId ? null : () => requestOpen(menuPlan)
            }
            onClose={closeMenu}
            items={[
              {
                icon: "fa-thumbtack",
                label: menuPlan.is_pinned ? "Unpin" : "Pin to top",
                run: () => void pin(menuPlan),
              },
              {
                icon: "fa-pen",
                label: "Rename",
                run: () =>
                  setRenaming({ id: menuPlan.id, draft: menuPlan.name }),
              },
              {
                icon: "fa-copy",
                label: "Duplicate",
                run: () => void duplicate(menuPlan),
              },
              ...(menuPlan.is_public
                ? [
                    {
                      icon: "fa-link",
                      label: "Copy link",
                      run: () =>
                        void copyLink(
                          menuPlan,
                          "Link copied",
                          "Your browser didn't allow copying the link.",
                        ),
                    },
                    {
                      icon: "fa-lock",
                      label: "Make private",
                      run: () => void makePrivate(menuPlan),
                    },
                  ]
                : [
                    {
                      icon: "fa-lock-open",
                      label: "Make public…",
                      run: () =>
                        setQuestion({ kind: "public", plan: menuPlan }),
                    },
                  ]),
              {
                icon: "fa-trash",
                label: "Delete…",
                danger: true,
                run: () => setQuestion({ kind: "delete", plan: menuPlan }),
              },
            ]}
          />
        )}

        <div className="plan-notice" role="status">
          {notice && <span>{notice}</span>}
        </div>
      </dialog>

      {/* Outside the dialog above: React would pass their close event on to it. */}
      <ConfirmModal
        open={question?.kind === "open"}
        title={`Open "${question?.plan.name}"?`}
        message={
          unsaved?.canSave
            ? `"${unsaved.name}" has unsaved changes. Save them first, or they'll be lost.`
            : `"${unsaved?.name}" isn't saved to your plans. Opening another plan replaces it.`
        }
        confirmLabel={unsaved?.canSave ? "Save and open" : "Open anyway"}
        tone={unsaved?.canSave ? "primary" : "danger"}
        other={
          unsaved?.canSave
            ? {
                label: "Discard",
                onSelect: answer((plan) => void openPlan(plan)),
              }
            : undefined
        }
        onConfirm={answer(
          (plan) =>
            void (unsaved?.canSave ? saveAndOpen(plan) : openPlan(plan)),
        )}
        onCancel={() => setQuestion(null)}
      />
      <ConfirmModal
        open={question?.kind === "public"}
        title={`Make "${question?.plan.name}" public?`}
        message={question ? publicMessage(question.plan) : ""}
        confirmLabel="Make public & copy link"
        tone="primary"
        onConfirm={answer((plan) => void makePublic(plan))}
        onCancel={() => setQuestion(null)}
      />
      <ConfirmModal
        open={question?.kind === "delete"}
        title={`Delete "${question?.plan.name}"?`}
        message={question ? deleteMessage(question.plan) : ""}
        confirmLabel="Delete plan"
        cancelLabel="Keep plan"
        onConfirm={answer((plan) => void remove(plan))}
        onCancel={() => setQuestion(null)}
      />
    </>
  );
}

interface PlanMenuProps {
  plan: RacePlanSummary;
  anchor: HTMLElement;
  facts: string;
  gpxMissing: boolean;
  /** Null for the plan that is open already. */
  onOpen: (() => void) | null;
  onClose: () => void;
  items: { icon: string; label: string; danger?: boolean; run: () => void }[];
}

/** A plan's ⋮ menu: by its button, or a sheet with the plan's details on a phone. */
function PlanMenu({
  plan,
  anchor,
  facts,
  gpxMissing,
  onOpen,
  onClose,
  items,
}: PlanMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number }>();

  // Fixed, and so outside the list, whose scrolling would cut it off.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const at = anchor.getBoundingClientRect();
    const below = at.bottom + 4;
    setPlace({
      top:
        below + el.offsetHeight > window.innerHeight - 8
          ? Math.max(8, at.top - 4 - el.offsetHeight)
          : below,
      left: Math.max(8, at.right - el.offsetWidth),
    });
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      // Not the dialog behind it.
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []),
    ];
    const from = all.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    all[(from + step + all.length) % all.length]?.focus();
  }

  return (
    <>
      <div className="plan-menu-backdrop" onClick={onClose} />
      <div className="plan-menu" ref={ref} style={place} onKeyDown={onKeyDown}>
        <div className="plan-menu-head">
          <strong>{plan.name}</strong>
          <p>{facts}</p>
          {plan.description && <p>{plan.description}</p>}
          {gpxMissing && (
            <p className="plan-menu-warning">
              The GPX file isn't on this device. The plan opens without its map
              until you load the file.
            </p>
          )}
          {onOpen && (
            <button
              type="button"
              className="ghost-btn ghost-btn--primary"
              onClick={onOpen}
            >
              Open plan
            </button>
          )}
        </div>
        <div role="menu" aria-label={`Actions for ${plan.name}`}>
          {items.map(({ icon, label, danger, run }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className={`hdr-overflow-item${danger ? " plan-menu-item--danger" : ""}`}
              onClick={() => {
                onClose();
                run();
              }}
            >
              <i className={`fas ${icon}`} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
