-- Add enable_ai_assistant feature flag to user_flags.
-- Controls access to the AI planning assistant. Riders use their own
-- Anthropic API key; calls go from the browser directly to Anthropic.
-- Defaults to false on purpose: the feature is in beta and opt-in per account.

alter table if exists public.user_flags
  add column if not exists enable_ai_assistant boolean not null default false;

update public.user_flags
  set enable_ai_assistant = false
  where enable_ai_assistant is null;
