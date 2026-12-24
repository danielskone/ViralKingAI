-- UGC Studio: photo options (job "photo") and animating a picked photo (job "clip").
alter table public.generation_jobs drop constraint if exists generation_jobs_job_type_check;
alter table public.generation_jobs add constraint generation_jobs_job_type_check
  check (job_type = any (array['script', 'video', 'caption', 'render', 'motion', 'photo', 'clip']));
