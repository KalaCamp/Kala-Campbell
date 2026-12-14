-- Profile photo (a small JPEG made in the browser, about 10-30 KB) and the app description
-- that the Claude stack advisor uses for each Stack Map.
alter table public.profiles add column if not exists photo text
  check (photo is null or (char_length(photo) < 200000 and photo like 'data:image/%;base64,%'));
alter table public.stack_maps add column if not exists brief text not null default ''
  check (char_length(brief) <= 4000);
