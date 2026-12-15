# StackHaven (AI Tool Map)

A clickable visual map of the logos of companies that offer AI tools and integrations, organized as a launch path for bringing a product to market safely, plus vertical AI for each major industry.

**Open it:** open `app/index.html` in any browser. No install or build step.

## What's in it

- About 460 tools in 37 categories, grouped in launch order:
  1. Ideate & design (assistants, design and prototyping)
  2. Build (coding agents like Claude Code and Codex, app builders like Base44 and Figma Make, model APIs, agent frameworks)
  3. Connect & store data (API integrators, databases, vector stores, data platforms)
  4. Launch safely (auth, payments and tax, security and AI guardrails, compliance and privacy, testing, hosting)
  5. Operate & grow (monitoring and LLM evals, analytics, marketing, sales, support)
  6. Create content (image, video, voice and music)
  7. Work smarter (note takers, docs and productivity, BI, HR)
  8. Industry solutions (finance, healthcare, retail, legal, insurance, education, real estate, industrial and public sector, agriculture)
- Each category is a ranked list (most widely used first, an editorial estimate) with icon, name and description; a "What I'm using" box above each list shows your picks or "No solution selected"
- Click a tool for what it does, why the category matters, a link to the vendor, and alternatives.
- Shift-click (or use "+ Compare") to compare up to 4 tools side by side, e.g. Claude Code vs Base44 vs Figma Make vs Codex.
- "My stack" saves your picks in the browser and shows launch readiness across the 10 essential categories. Copy it out as text.
- Search across names, descriptions and categories (try "HIPAA", "note taker", "KYC").

## Editing the catalog

All data lives in `app/data.js`. Add a tool as `[name, domain, description, optional URL]` under its category. Logos come from each company's favicon via the domain; a colored monogram shows if no logo is available.

The AI market moves fast. Catalog last reviewed December 2026: verify pricing, terms and compliance claims with each vendor.

## Logos

About 210 logos are bundled in `app/logos/` from [simple-icons](https://simpleicons.org) (CC0) and [@lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT), so they show even offline. Regenerate with `scripts/build-logos.js` (fix wrong matches in `scripts/logo-overrides.json`). Other tools use the company's favicon when online, or a colored monogram. All logos are trademarks of their owners and shown only to identify each product.

## Usage stats

Each tool row shows a published usage figure with its publication date (MM/DD/YYYY), and under it the latest release or version the company announced (filled by the ↻ refresh, sourced, never guessed); the tool's detail view links the source. Figures are only included where the company or a reputable outlet published one (`stats` in `app/data.js`). Tools without one show "no public figure" with the date the catalog was last checked. The list order is a separate editorial estimate of adoption.

The ↻ icon next to each usage line checks for a newer figure. In the Claude artifact preview it asks Claude to search the web and saves the result (figure, publication date, source, date checked) in that browser; opened anywhere else, it opens a news search for the tool so you can check by hand.

## Stacks, dashboard and accounts

- The app opens on **My Stack**. **+ New stack** starts another stack; every stack saves itself to the **Stack Map archive** as you mark tools. Switch stacks from the My stack window or open one from the archive.
- The header shows an **AI launch readiness** score: the share of essential categories covered, AI guardrails and AI evals included.
- **Dashboard** has three tabs: the Stack Map archive (open, rename, duplicate, download as a PDF with the infographic then the list, delete), Profile settings, and Account (sign in, sync status, sign out, backup, delete account).

### Turning on sign-in and sync (Supabase)

Without Supabase the app still works, saving to the browser only. To give users real accounts that sync across devices:

1. Create a free project at supabase.com.
2. In the project, open **SQL Editor**, paste `supabase/migrations/20261214000000_accounts.sql` and run it. It creates the `profiles` and `stack_maps` tables with row level security (each user sees only their own rows), a sign-up trigger, a `delete_my_account()` function and realtime updates.
3. Under **Authentication > URL Configuration**, set the Site URL to where the app is hosted and add the same URL to Redirect URLs (needed for confirmation, magic-link and password-reset emails).
4. Under **Project Settings > API**, copy the Project URL and the `anon` public key into `app/config.js`. The anon key is designed to be public; row level security protects the data.
5. Host the `app/` folder on any static host (Vercel, Netlify, Cloudflare Pages). The Claude artifact preview can't reach outside servers, so sign-in works on the hosted copy only.

Sign-in supports email + password, emailed magic links and password reset. Edits save locally first and upload within a second; other devices pick them up live (Supabase Realtime) and whenever the app regains focus. If two devices edit the same map, the most recent edit wins. When a device that already has a My Stack signs in to an account that has one too, its version is kept as "My Stack (from this device)" so nothing is lost. Signing out removes the device's copy.

### Claude stack advisor

Creating a stack asks for a name and a required description of the app being built. Claude then reviews the stack: what's missing for a safe AI-centric launch, what to add, remove or swap, and up to two hot new tools found with web search, each with an explanation and a source. Catalog tools can be added, removed or swapped in one click, and follow-up questions continue the chat. "Ask Claude" in the My stack window re-runs it for any stack.

- In the Claude artifact preview it uses the viewer's own Claude (with web search).
- On the hosted app it calls the `stack-advisor` Supabase Edge Function (`supabase/functions/stack-advisor`), which uses Claude Opus 5.5 with web search and is limited to signed-in users. Deploy it with `supabase functions deploy stack-advisor` and set the key with `supabase secrets set ANTHROPIC_API_KEY=...` (create the key in the Claude Console). Each review is billed to that API account.
- Run the second migration (`supabase/migrations/20261214010000_photo_and_brief.sql`) too: it adds the profile photo and the stack description columns.

**Automatic data refresh** (Profile settings): Manual refresh only, Daily, Weekly, Monthly, or When the catalog version changes. When due, the app re-checks the usage figures for tools in your stacks and every tool with a published figure (up to 10 per run, spaced out, skipping figures already checked that day) using Claude with web search. It runs on open and hourly while the app is open; where Claude web search isn't available, the ↻ buttons remain the way to check. Run `supabase/migrations/20261214020000_refresh_interval.sql` so the choice syncs.

**My tools** (Dashboard tab): an A to Z list of every tool in your stacks (search to add any catalog tool), each rated Core skillset, Frequently or Occasionally, with a toolkit infographic on top. Ratings live in the profile; run `supabase/migrations/20261215000000_tool_skills.sql` so they sync.

Profile photos are cropped to a 192px square JPEG in the browser and stored with the profile (and synced when signed in).

`app/vendor/supabase.js` is the official supabase-js v2.120.0 browser build (MIT), loaded only when Supabase is configured.

