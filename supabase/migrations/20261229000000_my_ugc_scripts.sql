-- Daniel, 2026-12-29: "make all the scripts customizable". Each person's own list of UGC scripts
-- (order, wording, hidden or not, their own new ones). Null = the app's default list.
alter table public.profiles add column if not exists ugc_scripts jsonb;
