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
