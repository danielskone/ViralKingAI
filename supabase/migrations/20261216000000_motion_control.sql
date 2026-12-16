-- Motion control (character copies the moves of a motion video): its own job type,
-- and a public bucket for the ready-made motion presets.
alter table public.generation_jobs drop constraint if exists generation_jobs_job_type_check;
alter table public.generation_jobs add constraint generation_jobs_job_type_check
  check (job_type = any (array['script', 'video', 'caption', 'render', 'motion']));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('motion-presets', 'motion-presets', true, 52428800, array['video/mp4'])
on conflict (id) do nothing;
