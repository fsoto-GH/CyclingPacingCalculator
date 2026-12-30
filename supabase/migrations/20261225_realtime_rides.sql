-- Realtime rides: a copy of a plan's checkpoints, plus the times the rider
-- logs. A plan has at most one, and deleting the plan deletes it.
--
-- RUN THIS BY HAND. SQLAlchemy's create_all makes both tables on startup but
-- does not enable row-level security, and without it Supabase's public API
-- could expose them. Safe to run before or after the tables exist, and again.
--
-- RLS is on with no policies on purpose: that blocks the public API's roles
-- entirely. The FastAPI backend connects as the table owner, which RLS does
-- not restrict, and checks the user and ownership itself.

create table if not exists public.realtime_rides (
  id                varchar(36)  primary key,
  user_id           varchar(36)  not null,
  plan_id           varchar(36)  not null unique
    references public.race_plans (id) on delete cascade,
  snapshot          json         not null,
  checkpoint_count  integer      not null,
  revision          integer      not null,
  created_at        timestamptz  not null,
  updated_at        timestamptz  not null,
  finished_at       timestamptz
);

create index if not exists ix_realtime_rides_user_id
  on public.realtime_rides (user_id);

-- The *_edited_at columns hold when the rider last edited each time, so a late
-- request can't overwrite a newer edit. A row with both times null records that
-- they were cleared.
create table if not exists public.realtime_checkins (
  ride_id             varchar(36)  not null
    references public.realtime_rides (id) on delete cascade,
  checkpoint_idx      integer      not null,
  arrived_at          timestamptz,
  departed_at         timestamptz,
  arrived_edited_at   timestamptz,
  departed_edited_at  timestamptz,
  updated_at          timestamptz  not null,
  primary key (ride_id, checkpoint_idx)
);

alter table public.realtime_rides    enable row level security;
alter table public.realtime_checkins enable row level security;
