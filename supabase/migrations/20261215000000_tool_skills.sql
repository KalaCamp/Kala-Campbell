-- How often the user uses each tool: { "<tool id>": "core" | "frequent" | "occasional" }
alter table public.profiles add column if not exists skills jsonb not null default '{}'::jsonb;
