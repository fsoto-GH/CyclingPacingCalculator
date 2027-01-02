-- Two columns for the list of plans. summary: the start, distance and so on
-- that it shows, so that listing plans doesn't load every payload. is_pinned:
-- whether the rider keeps the plan at the top.
--
-- Supabase applies this when it reaches main, but it MUST BE IN PLACE BEFORE
-- the version that uses it goes live: create_all does not add columns to a
-- table that exists, and without these every race plan request fails. So
-- merge it ahead of that version, or run it by hand first. Safe to run with the
-- old version still running, which ignores the columns, and safe to run again.
--
-- No backfill needed: a null summary means not made yet, and listing a plan
-- makes it. After going back to a version without it, and before returning to
-- this one, set summary to null everywhere: plans saved in between have an
-- outdated one.

alter table if exists public.race_plans
  add column if not exists summary json,
  add column if not exists is_pinned boolean not null default false;
