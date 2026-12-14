# AI Tool Map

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

Each tool row shows a published usage figure with its publication date (DD/MM/YY); the tool's detail view links the source. Figures are only included where the company or a reputable outlet published one (`stats` in `app/data.js`). Tools without one show "no public figure" with the date the catalog was last checked. The list order is a separate editorial estimate of adoption.

The ↻ icon next to each usage line checks for a newer figure. In the Claude artifact preview it asks Claude to search the web and saves the result (figure, publication date, source, date checked) in that browser; opened anywhere else, it opens a news search for the tool so you can check by hand.

## Dashboard, profile and Stack Map archive

The **Dashboard** button opens two tabs:

- **Stack Map archive**: "My Stack" (the live stack) is always first. Save it under a name from My stack or the archive. Each saved map can be opened to edit (it loads into My Stack; save changes from My stack), renamed, deleted, and downloaded as a 2-page PDF (architecture infographic, then the tool list), or as a .txt list or .png infographic from its view.
- **Profile settings**: name, email, company, role, industry focus and theme. Your name and company appear on downloaded maps.

Everything is stored in this browser (localStorage). Export/import a JSON backup to move it to another browser. There is no server-side sign-in yet.
