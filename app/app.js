(function () {
  "use strict";
  const D = window.AI_MAP;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---- Flatten catalog ----
  const catById = Object.fromEntries(D.categories.map((c) => [c.id, c]));
  const groupById = Object.fromEntries(D.groups.map((g) => [g.id, g]));
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const tools = [];
  for (const [catId, list] of Object.entries(D.tools)) {
    for (const [name, domain, desc, url] of list) {
      tools.push({ id: catId + ":" + slug(name), name, domain, desc, url: url || "https://" + domain, cat: catId });
    }
  }
  const toolById = Object.fromEntries(tools.map((t) => [t.id, t]));
  // ---- Usage stats: catalog figures, overridden by any the viewer has refreshed ----
  const STATS_STORE = "ai-tool-map-stats-v1";
  let refreshed = {};
  try { refreshed = JSON.parse(localStorage.getItem(STATS_STORE) || "{}") || {}; } catch (e) { /* storage unavailable */ }
  // All dates show as MM/DD/YYYY.
  const mdy = (d) => [d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("/") + "/" + d.getFullYear();
  const today = () => mdy(new Date());
  // Figures saved by earlier versions used DD/MM/YY: convert them once.
  const fromDMY = (v) => { const m = typeof v === "string" && v.match(/^(\d{2})\/(\d{2})\/(\d{2})$/); return m ? `${m[2]}/${m[1]}/20${m[3]}` : v; };
  Object.values(refreshed).forEach((r) => { if (r && typeof r === "object") { r.date = fromDMY(r.date); r.checked = fromDMY(r.checked); } });
  // Returns {figure, date, url, checked} or {figure: null, checked}.
  function getStat(id) {
    if (refreshed[id]) return refreshed[id];
    const s = (D.stats || {})[id], rel = (D.releases || {})[id];
    const release = rel ? { name: rel[0], date: rel[1], url: rel[2] } : null;
    return s ? { figure: s[0], date: s[1], url: s[2], release, checked: D.statsChecked } : { figure: null, release, checked: D.statsChecked };
  }
  const refreshing = new Set();
  const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) ? u : "");
  // One line under each description: the published figure and its date, or that none was found, plus a refresh icon.
  function statLine(t) {
    const s = getStat(t.id), busy = refreshing.has(t.id);
    const text = s.figure
      ? `<span class="stat">Usage: ${esc(s.figure)} · ${esc(s.date || "date unknown")}</span>`
      : `<span class="stat none-stat">Usage: no public figure</span>`;
    const rel = s.release && s.release.name
      ? `<span class="release">Latest release: ${esc(s.release.name)}${s.release.date ? ` · ${esc(s.release.date)}` : ""}</span>`
      : `<span class="release none-stat">Latest release: ${s.releaseChecked ? "none published" : "not checked yet"}</span>`;
    return `<span class="stat-line">${text}${rel}<span class="checked">Last checked ${esc(s.checked)}</span></span>`;
  }
  function refreshBtn(t) {
    const s = getStat(t.id), busy = refreshing.has(t.id);
    return `<button class="refresh ${busy ? "spin" : ""}" data-act="refresh" data-id="${esc(t.id)}" data-tip="Refresh data" aria-label="Refresh usage figure and latest release for ${esc(t.name)}" ${busy ? "disabled" : ""}>↻</button>`;
  }

  // Refresh: ask Claude (with web search) for the newest published figure when the page can;
  // otherwise open a news search so the viewer can check for themselves.
  let samplePromise = null;
  const getSample = () => (samplePromise ||= (window.claude && window.claude.use ? window.claude.use("sample").catch(() => null) : Promise.resolve(null)));
  // Claude limits how often a page can ask it to search. After a limit is hit, wait before asking again.
  let coolUntil = 0;
  const coolDown = () => { coolUntil = Date.now() + 3 * 60 * 1000; };
  const cooling = () => Date.now() < coolUntil;
  async function refreshStat(id, auto) {
    const t = toolById[id];
    if (cooling()) { if (auto) { const e = new Error("cooling"); e.code = "rate_limited"; throw e; } alertLine(id, `Claude's usage limit was reached. Try again after ${new Date(coolUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`); return; }
    const sample = await getSample();
    let canSearch = false;
    if (sample) { try { canSearch = !!(await sample.limits()).webSearch; } catch (e) { canSearch = false; } }
    if (!canSearch) {
      if (auto) return false;
      window.open("https://www.google.com/search?tbm=nws&q=" + encodeURIComponent(`"${t.name}" users OR "annual recurring revenue" OR "active users"`), "_blank", "noopener");
      return;
    }
    refreshing.add(id); render(); rerenderDialog(id);
    try {
      const cur = getStat(id);
      const prompt = `Find the most recent usage figure that ${t.name} (${t.domain}; ${t.desc}) or a reputable news outlet has published: Prefer the total number of users (active users, customers or developers); only if no user count exists, give another figure such as annual recurring revenue. ` +
        `Today is ${today()} (MM/DD/YYYY). The figure we have now is: ${cur.figure ? cur.figure + ", published " + cur.date : "none"}. ` +
        `Also find the latest release or version of ${t.name} that the company has announced (for example a new model, a version number or a named product update), from its changelog, release notes, blog or a reputable news outlet. ` +
        `Only use a figure or release you found in a source; never estimate. Reply with JSON only: {"figure": short figure like "5M weekly active users" or null if none was published, "date": publication date as MM/DD/YYYY or null, "url": the https source URL or null, ` +
        `"release": short name of the latest release like "v2.4" or "GPT-5.2" or null, "releaseDate": its release date as MM/DD/YYYY or null, "releaseUrl": the https source URL for the release or null}.`;
      const r = await sample.json(prompt, { webSearch: true });
      const figure = r && typeof r.figure === "string" && r.figure.trim() ? r.figure.trim().slice(0, 120) : null;
      const date = r && typeof r.date === "string" && /^\d{2}\/\d{2}\/\d{4}$/.test(r.date.trim()) ? r.date.trim() : null;
      const url = safeUrl(r && r.url);
      // Keep the existing figure if the search found nothing newer to show.
      const relName = r && typeof r.release === "string" && r.release.trim() ? r.release.trim().slice(0, 60) : null;
      const relDate = r && typeof r.releaseDate === "string" && /^\d{2}\/\d{2}\/\d{4}$/.test(r.releaseDate.trim()) ? r.releaseDate.trim() : null;
      const relUrl = safeUrl(r && r.releaseUrl);
      const release = relName && relUrl ? { name: relName, date: relDate, url: relUrl } : cur.release || null;
      refreshed[id] = { ...(figure && url ? { figure, date, url } : cur), release, releaseChecked: today(), checked: today() };
      try { localStorage.setItem(STATS_STORE, JSON.stringify(refreshed)); } catch (e) { /* storage unavailable */ }
    } catch (e) {
      if (auto) throw e;
      if (e && e.code === "rate_limited") coolDown();
      alertLine(id, e && e.code === "rate_limited" ? "Claude's usage limit for this page was reached. Try again in a few minutes." : "Couldn't refresh right now");
    } finally {
      refreshing.delete(id); render(); rerenderDialog(id);
    }
  }
  const notes = {};
  function alertLine(id, msg) { notes[id] = msg; setTimeout(() => { delete notes[id]; render(); }, 5000); }
  let openToolId = null;
  function rerenderDialog(id) { if (dlg.open && openToolId === id) showTool(id); }

  // ---- State ----
  const STORE = "ai-tool-map-stack-v1"; // the single stack from before Stack Maps; read once to migrate
  let stack = new Set();
  // Tools that moved category keep their place in saved stacks.
  const MOVED = { "security:lakera": "guardrails:lakera", "security:promptfoo": "evals:promptfoo", "security:hiddenlayer": "guardrails:hiddenlayer",
    "security:palo-alto-prisma-airs": "guardrails:palo-alto-prisma-airs", "observe:langsmith": "evals:langsmith", "observe:langfuse": "evals:langfuse",
    "observe:braintrust": "evals:braintrust", "observe:arize": "evals:arize", "observe:weights-biases": "evals:weights-biases", "observe:galileo": "evals:galileo" };
  let compare = [];
  const currentStack = () => stack;
  // Readiness counts every category marked essential, AI guardrails and evals included.
  const usesAI = (s = stack) => tools.some((t) => (t.cat === "models" || t.cat === "agents") && s.has(t.id));
  const isEssential = (c, s = stack) => c.essential === true || (c.essential === "ai" && usesAI(s));
  const essentialList = (s = stack) => D.categories.filter((c) => isEssential(c, s));
  let activeGroup = "all";

  // ---- Logos: company favicon, falling back to a colored monogram ----
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = (n) => n.replace(/\(.*?\)/g, "").split(/[\s.&-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  function logo(t, cls = "") {
    // Prefer a bundled logo file; otherwise the company's favicon from the web.
    const local = (window.AI_LOGOS || {})[t.id];
    const src = local || "https://www.google.com/s2/favicons?sz=128&domain=" + encodeURIComponent(t.domain);
    // The monogram shows until the real logo loads, and stays if it never does.
    return `<span class="logo ${cls}" data-name="${esc(t.name)}" data-domain="${esc(t.domain)}"><b style="background:hsl(${hue(t.name)} 55% 45%)">${esc(initials(t.name))}</b><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"${local ? ' data-local="1"' : ""}></span>`;
  }
  // Image events don't bubble, so listen in the capture phase.
  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.parentElement && img.parentElement.classList.contains("logo")) {
      // Google returns a tiny generic globe for unknown sites; treat anything under 32px as missing.
      if (!img.dataset.local && img.naturalWidth < 32 && !img.dataset.retry) return img.dispatchEvent(new Event("error"));
      img.classList.add("ok");
    }
  }, true);
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.parentElement || !img.parentElement.classList.contains("logo")) return;
    if (!img.dataset.retry && !img.dataset.local) {
      img.dataset.retry = "1";
      img.src = "https://icons.duckduckgo.com/ip3/" + img.parentElement.dataset.domain + ".ico";
      return;
    }
    img.remove();
  }, true);

  // ---- Render map ----
  function matches(t, q) {
    if (!q) return true;
    const c = catById[t.cat];
    return (t.name + " " + t.desc + " " + t.domain + " " + c.name + " " + groupById[c.group].name).toLowerCase().includes(q);
  }

  function tile(t) {
    const cls = ["tile", stack.has(t.id) ? "picked" : "", compare.includes(t.id) ? "comparing" : ""].join(" ");
    return `<button class="${cls}" data-open="${esc(t.id)}" title="${esc(t.name + ": " + t.desc)}">${logo(t)}<span class="name">${esc(t.name)}</span></button>`;
  }

  // One list row: icon on the left, name and what it does on the right, and a Use toggle.
  function row(t, rank) {
    const using = stack.has(t.id);
    const cls = ["row", using ? "using" : "", compare.includes(t.id) ? "comparing" : ""].join(" ");
    return `<li class="${cls}">
      <button class="row-main" data-open="${esc(t.id)}" title="Open details (shift-click to compare)">
        <span class="rank">${rank}</span>${logo(t)}
        <span class="row-text"><strong>${esc(t.name)}</strong><span>${esc(t.desc)}</span></span>
      </button>
      <div class="row-stat">${statLine(t)}${notes[t.id] ? `<span class="note">${esc(notes[t.id])}</span>` : ""}</div>
      <div class="row-actions">
        <button class="use ${using ? "on" : ""}" data-act="stack" data-id="${esc(t.id)}" aria-pressed="${using}">${using ? "✓ Using" : "Use"}</button>
        ${refreshBtn(t)}
      </div>
    </li>`;
  }

  const LIMIT = 3;

  // Turn a usage figure into something sortable: its first number (K/M/B/T) and what it counts.
  // Lists are prioritized by total users: people (users, developers, customers) rank above revenue, and revenue above other counts
  // (queries, tokens, sites), because the units can't be compared directly.
  function usageScore(t) {
    const f = getStat(t.id).figure;
    if (!f) return null;
    const m = f.match(/(\$?)\s*([\d.,]+)\s*([KMBT])?/i);
    if (!m) return null;
    const value = parseFloat(m[2].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[3] || "").toUpperCase()] || 1);
    const kind = /user|developer|customer|subscriber|people|member/i.test(f) && !m[1] ? 0 : (m[1] || /revenue|ARR/i.test(f)) ? 1 : 2;
    return { kind, value };
  }
  // Tools with a published figure first, highest first; the rest keep the catalog's estimated order.
  function rankCategory(list) {
    return list.map((t, i) => ({ t, i, s: usageScore(t) })).sort((a, b) => {
      if (a.s && b.s) return a.s.kind - b.s.kind || b.s.value - a.s.value;
      if (a.s || b.s) return a.s ? -1 : 1;
      return a.i - b.i;
    }).map((x) => x.t);
  }
  const expanded = new Set();

  function render() {
    const q = $("#search").value.trim().toLowerCase();
    const essentialsOnly = $("#essentials").checked;
    let html = "", shown = 0;
    for (const g of D.groups) {
      if (activeGroup !== "all" && g.id !== activeGroup) continue;
      let cats = "";
      for (const c of D.categories.filter((c) => c.group === g.id)) {
        if (essentialsOnly && !c.essential) continue;
        const all = rankCategory(tools.filter((t) => t.cat === c.id));
        const list = all.filter((t) => matches(t, q));
        if (!list.length) continue;
        shown += list.length;
        const mine = all.filter((t) => stack.has(t.id));
        const tag = isEssential(c) ? `<span class="tag ${mine.length ? "ok" : ""}">${mine.length ? "✓ Covered" : "Launch essential"}</span>`
          : c.essential === "ai" ? `<span class="tag ai ${mine.length ? "ok" : ""}">${mine.length ? "✓ Covered" : "Essential if you use AI"}</span>` : "";
        const using = mine.length
          ? mine.map((t) => `<button class="mine" data-open="${esc(t.id)}">${logo(t)}${esc(t.name)}</button>`).join("")
          : `<span class="none">No solution selected</span>`;
        const open = q || expanded.has(c.id);
        const visible = open ? list : list.slice(0, LIMIT);
        const more = list.length > LIMIT && !q
          ? `<button class="more" data-act="more" data-id="${c.id}">${open ? "Show top " + LIMIT : "Show all " + list.length}</button>` : "";
        cats += `<section class="cat" id="cat-${c.id}">
          <div class="cat-head"><h3>${list.length > LIMIT && !q ? `<button class="chev ${open ? "open" : ""}" data-act="more" data-id="${c.id}" aria-expanded="${!!open}" aria-label="${open ? "Show top " + LIMIT : "Show all " + list.length}" title="${open ? "Collapse to top " + LIMIT : "Expand to all " + list.length}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : `<span class="chev-space"></span>`}<span class="cat-title">${esc(c.name)}</span>${tag}</h3><p class="why">${esc(c.why)}</p></div>
          <div class="using-box"><span class="label">What I'm using</span><div class="mine-list">${using}</div></div>
          <ol class="list">${visible.map((t) => row(t, all.indexOf(t) + 1)).join("")}</ol>${more}
        </section>`;
      }
      if (cats) html += `<section class="group"><h2>${esc(g.name)}</h2><p>${esc(g.blurb)}</p><div class="cats">${cats}</div></section>`;
    }
    $("#map").innerHTML = html;
    $("#empty").hidden = shown > 0;
    $("#stats").textContent = `Showing ${shown} of ${tools.length} tools across ${D.categories.length} categories. Lists rank by total users where published (highest first), then other published figures such as revenue, then the rest by estimated adoption.`;
    $("#stackCount").textContent = `${stack.size} tool${stack.size === 1 ? "" : "s"}`;
    renderHeader();
    renderTray();
  }

  function renderNav() {
    const opts = [{ id: "all", name: "All" }, ...D.groups.map((g) => ({ id: g.id, name: g.name.replace(/^\d+\.\s*/, "") }))];
    $("#groupSelect").innerHTML = opts.map((c) => `<option value="${c.id}"${c.id === activeGroup ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  }

  // ---- Dialog ----
  const dlg = $("#dlg");
  function open(html) { $("#dlgBody").innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }

  function showTool(id) {
    view = null;
    openToolId = id;
    const t = toolById[id], c = catById[t.cat], g = groupById[c.group];
    const alts = tools.filter((x) => x.cat === t.cat && x.id !== t.id);
    open(`
      <div class="detail-head">${logo(t, "lg")}<div><h2>${esc(t.name)}</h2><div class="meta">${esc(c.name)} · ${esc(g.name)}</div></div></div>
      <p class="desc">${esc(t.desc)}</p>
      <p class="stat-detail">${(() => { const st = getStat(t.id); return st.figure
        ? `<strong>Usage:</strong> ${esc(st.figure)} <span class="muted">· published ${esc(st.date || "date unknown")}${safeUrl(st.url) ? ` · <a href="${esc(st.url)}" target="_blank" rel="noopener noreferrer">source ↗</a>` : ""} · checked ${esc(st.checked)}</span>`
        : `<strong>Usage:</strong> <span class="muted">no public figure found · checked ${esc(st.checked)}</span>`; })()}
        <br>${(() => { const rl = getStat(t.id).release; return rl && rl.name
          ? `<strong>Latest release:</strong> ${esc(rl.name)} <span class="muted">${rl.date ? `· released ${esc(rl.date)}` : ""}${safeUrl(rl.url) ? ` · <a href="${esc(rl.url)}" target="_blank" rel="noopener noreferrer">source ↗</a>` : ""}</span>`
          : `<strong>Latest release:</strong> <span class="muted">${getStat(t.id).releaseChecked ? "none published" : "not checked yet. Use ↻ to check"}</span>`; })()}
        <button class="refresh ${refreshing.has(t.id) ? "spin" : ""}" data-act="refresh" data-id="${esc(t.id)}" data-tip="Refresh data" aria-label="Refresh usage figure" ${refreshing.has(t.id) ? "disabled" : ""}>↻</button></p>
      <div class="callout"><strong>Why this category matters:</strong> ${esc(c.why)}${c.essential === true ? " Most products need this covered before a public launch." : c.essential === "ai" ? " Essential before launch if your product calls an AI model." : ""}</div>
      <div class="actions">
        <a class="btn primary" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Visit ${esc(t.domain)} ↗</a>
        <button class="btn" data-act="stack" data-id="${esc(t.id)}">${stack.has(t.id) ? "Remove from my stack" : "+ Add to my stack"}</button>
        <button class="btn" data-act="compare" data-id="${esc(t.id)}">${compare.includes(t.id) ? "Remove from compare" : "+ Compare"}</button>
      </div>
      ${alts.length ? `<div class="alts"><h4>Alternatives in ${esc(c.name)}</h4><div class="logos">${alts.map(tile).join("")}</div></div>` : ""}`);
  }

  function showCompare() {
    view = null;
    const list = compare.map((id) => toolById[id]);
    const row = (label, f) => `<tr><th>${label}</th>${list.map((t) => `<td>${f(t)}</td>`).join("")}</tr>`;
    open(`<h2>Compare</h2>
      <table class="cmp">
        ${row("", (t) => `${logo(t)}<br><strong>${esc(t.name)}</strong>`)}
        ${row("What it is", (t) => esc(t.desc))}
        ${row("Usage", (t) => { const st = getStat(t.id); return st.figure ? `${esc(st.figure)}<br><span class="muted">${esc(st.date || "")}${safeUrl(st.url) ? ` · <a href="${esc(st.url)}" target="_blank" rel="noopener noreferrer">source ↗</a>` : ""}</span>` : `<span class="muted">No public figure</span>`; })}
        ${row("Category", (t) => esc(catById[t.cat].name))}
        ${row("Stage", (t) => esc(groupById[catById[t.cat].group].name))}
        ${row("Website", (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.domain)} ↗</a>`)}
        ${row("", (t) => `<button class="btn" data-act="stack" data-id="${esc(t.id)}">${stack.has(t.id) ? "In stack ✓" : "+ My stack"}</button>`)}
      </table>`);
  }

  function showStack() {
    view = "stack";
    const m = activeMap(), r = readiness(stack);
    const chip = (t) => `<span class="stack-tool">${logo(t)}${esc(t.name)}</span>`;
    const rows = D.categories.map((c) => {
      const picked = tools.filter((t) => t.cat === c.id && stack.has(t.id));
      if (!picked.length && !isEssential(c)) return "";
      return `<li><span class="cat-name">${esc(c.name)}</span><span class="tools">${picked.length ? picked.map(chip).join("") : `<span class="missing">Not chosen yet · <a href="#cat-${c.id}" data-act="goto">browse</a></span>`}</span></li>`;
    }).join("");
    const others = live();
    open(`<div class="stack-head"><h2>${esc(m.name)}</h2>${m.isDefault ? `<span class="tag ok">Default</span>` : ""}
        <span class="stack-switch">${others.length > 1 ? `<label class="select-wrap sm"><span class="sr">Switch stack</span><select id="stackSwitch" aria-label="Switch stack">${others.map((o) => `<option value="${esc(o.id)}" ${o.id === m.id ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>` : ""}
        <button class="btn soft sm" data-act="new-stack">+ New stack</button></span></div>
      <p>AI launch readiness: <strong>${r.pct}%</strong> · ${r.covered} of ${r.total} essential categories covered, AI guardrails and evals included.</p>
      <div class="meter"><div style="width:${r.pct}%"></div></div>
      <ul class="stack-list">${rows}</ul>
      <div class="actions end">
        <button class="btn soft" data-act="copy">Copy as text</button>
        ${stack.size ? `<button class="btn ghost soft" data-act="clearstack">Clear stack</button>` : ""}
        <button class="btn soft ask" data-act="ask-claude">✦ Ask Claude</button>
        <button class="btn primary" data-act="infographic">Infographic</button>
      </div>
      <p class="why" style="color:var(--muted);font-size:12px">Saved automatically to your <button class="linkish inline" data-act="dash-back">Stack Map archive</button>${cloud.user ? " and synced to your account" : cloud.configured ? ". <button class='linkish inline' data-act='dash-tab' data-id='account'>Sign in</button> to sync across devices" : " in this browser"}.</p>`);
  }

  function stackText(s = stack, title = activeMap().name) {
    const lines = [title, ""];
    for (const c of D.categories) {
      const picked = tools.filter((t) => t.cat === c.id && s.has(t.id));
      if (picked.length) lines.push(`${c.name}: ${picked.map((t) => `${t.name} (${t.url})`).join(", ")}`);
      else if (isEssential(c, s)) lines.push(`${c.name}: (not chosen yet)`);
    }
    return lines.join("\n");
  }

  // ---- Compare tray ----
  function renderTray() {
    $("#tray").hidden = compare.length === 0;
    $("#trayItems").innerHTML = compare.map((id) => {
      const t = toolById[id];
      return `<span class="tray-item">${logo(t)}${esc(t.name)}<button data-act="uncompare" data-id="${esc(id)}" aria-label="Remove">×</button></span>`;
    }).join("");
    $("#compareBtn").disabled = compare.length < 2;
    $("#compareBtn").textContent = compare.length < 2 ? "Pick 2+ to compare" : `Compare ${compare.length}`;
  }

  function toggleCompare(id) {
    if (compare.includes(id)) compare = compare.filter((x) => x !== id);
    else { if (compare.length >= 4) compare.shift(); compare.push(id); }
  }

  // ---- Account: Stack Maps (each autosaved), profile, and Supabase sign-in + sync ----
  // Everything is kept in this browser; when signed in, changes also sync to the account so every device sees them.
  const PROFILE_STORE = "ai-tool-map-profile-v1", MAPS_STORE = "ai-tool-map-maps-v2", OLD_MAPS_STORE = "ai-tool-map-maps-v1",
    ACTIVE_STORE = "ai-tool-map-active-v1", DIRTY_STORE = "ai-tool-map-dirty-v1", OLD_EDIT_STORE = "ai-tool-map-editing-v1";
  const cloud = window.AIMapCloud || { configured: false, user: null };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  const drop = (k) => { try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } };
  const nowISO = () => new Date().toISOString();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
  const cleanTools = (list) => [...new Set((list || []).map((id) => MOVED[id] || id).filter((id) => toolById[id]))];
  const BLANK_PROFILE = { skills: {}, refresh: "manual", photo: "", name: "", email: "", company: "", role: "", industry: "", theme: "system", updated: null, dirty: false };

  let profile = { ...BLANK_PROFILE, ...load(PROFILE_STORE, {}) };
  let maps = [], activeId = null, dirty = new Set();

  function freshDefault(tools = []) { const t = nowISO(); return { id: uuid(), name: "My Stack", tools, isDefault: true, created: t, updated: t, deleted: false }; }
  function loadMaps() {
    maps = load(MAPS_STORE, null);
    if (!Array.isArray(maps)) {
      // First run of this version: bring over the single stack and the v1 archive.
      const ids = {};
      maps = (load(OLD_MAPS_STORE, []) || []).map((m) => { const id = uuid(); ids[m.id] = id; return { id, name: m.name, tools: m.tools, isDefault: false, created: m.created, updated: m.updated, deleted: false }; });
      maps.unshift(freshDefault(load(STORE, [])));
      const ed = load(OLD_EDIT_STORE, null);
      activeId = (ed && ids[ed]) || maps[0].id;
      maps.forEach((m) => dirty.add(m.id));
    } else {
      activeId = load(ACTIVE_STORE, null);
      dirty = new Set(load(DIRTY_STORE, []));
    }
    maps.forEach((m) => { m.tools = cleanTools(m.tools); });
    ensureDefault();
  }
  const live = () => maps.filter((m) => !m.deleted);
  const defaultMap = () => live().find((m) => m.isDefault);
  const activeMap = () => live().find((m) => m.id === activeId) || defaultMap();
  const mapById = (id) => live().find((m) => m.id === id);
  function ensureDefault() {
    const defs = live().filter((m) => m.isDefault);
    if (!defs.length) { const d = freshDefault(); maps.unshift(d); dirty.add(d.id); }
    // Only one default: keep the one chosen most recently.
    defs.sort((a, b) => (b.updated > a.updated ? 1 : -1)).slice(1).forEach((m) => { m.isDefault = false; touch(m, true); });
    if (!mapById(activeId)) activeId = defaultMap().id;
  }
  function persist() { keep(MAPS_STORE, maps); keep(ACTIVE_STORE, activeId); keep(DIRTY_STORE, [...dirty]); }
  function touch(m, quiet) { m.updated = nowISO(); dirty.add(m.id); if (!quiet) { persist(); scheduleSync(); } }
  function useActive() { stack = new Set(activeMap().tools); }
  // Marking a tool saves straight into the open Stack Map.
  function saveStack() { const m = activeMap(); m.tools = [...stack]; touch(m); }

  let authEmail = "", dashTab = "maps", renamingId = null, confirmDelete = null, view = null, acctMsg = "", acctBusy = false, authMode = "signin";
  const fmtDate = (iso) => mdy(new Date(iso));
  const fileSlug = (s) => slug(s) || "stack-map";
  const readiness = (s) => { const e = essentialList(s); const covered = e.filter((c) => tools.some((t) => t.cat === c.id && s.has(t.id))).length; return { covered, total: e.length, pct: e.length ? Math.round(covered / e.length * 100) : 0 }; };
  function uniqueName(base) {
    let n = base, i = 2;
    while (live().some((m) => m.name.toLowerCase() === n.toLowerCase())) n = `${base} (${i++})`;
    return n;
  }
  function newMap(name, ids = []) {
    const t = nowISO();
    const m = { id: uuid(), name: (name || "").trim().slice(0, 80) || uniqueName("Untitled stack"), tools: [...ids], isDefault: false, created: t, updated: t, deleted: false };
    maps.push(m); touch(m); return m;
  }
  function openMap(id) { if (!mapById(id)) return; activeId = id; persist(); useActive(); render(); }

  // ---- Header: readiness score, open stack's name, avatar + sync dot ----
  function renderHeader() {
    const r = readiness(stack), m = activeMap();
    const el = $("#readyScore");
    el.innerHTML = `<span class="ring" style="--p:${r.pct}"></span><span><strong>${r.pct}%</strong> AI launch ready</span>`;
    el.title = `${m.name}: ${r.covered} of ${r.total} AI launch essentials covered`;
    el.className = "score " + (r.pct >= 80 ? "good" : r.pct >= 40 ? "mid" : "low");
    $("#stackName").textContent = m.name; document.title = `${m.name} · StackHaven`;
    const n = profile.name.trim(), av = $("#avatar");
    av.textContent = validPhoto(profile.photo) ? "" : n ? initials(n) : (cloud.user && cloud.user.email ? cloud.user.email[0].toUpperCase() : "?");
    av.setAttribute("style", avatarStyle(n));
    $("#dashBtn").dataset.sync = !cloud.configured || !cloud.user ? "local" : syncState;
    $("#dashBtn").title = !cloud.user ? "Dashboard · not signed in, saved in this browser" : `Dashboard · ${cloud.user.email} · ${syncLabel()}`;
  }
  function applyTheme() {
    if (profile.theme === "light" || profile.theme === "dark") document.documentElement.dataset.theme = profile.theme;
    else delete document.documentElement.dataset.theme;
  }

  // ---- Sync ----
  let syncState = "idle", syncErr = "", lastSynced = null, syncTimer = null, syncing = false;
  const syncLabel = () => ({ idle: "synced", synced: "synced", syncing: "syncing…", offline: "offline, will sync when back online", error: "sync problem" }[syncState] || syncState);
  function setSync(s, err = "") { syncState = s; syncErr = err; if (s === "synced") lastSynced = new Date(); renderHeader(); if (view && view.startsWith("dash:account")) refreshView(); }
  function scheduleSync() { if (!cloud.user) return; clearTimeout(syncTimer); syncTimer = setTimeout(pushDirty, 700); }
  async function pushDirty() {
    if (!cloud.user || syncing) return;
    const list = maps.filter((m) => dirty.has(m.id));
    if (!list.length && !profile.dirty) { setSync("synced"); return; }
    syncing = true; setSync("syncing");
    const sent = Object.fromEntries(list.map((m) => [m.id, m.updated])), profSent = profile.updated;
    try {
      await cloud.pushMaps(list);
      if (profile.dirty) await cloud.pushProfile(profile);
      list.forEach((m) => { if (m.updated === sent[m.id]) dirty.delete(m.id); });
      if (profile.updated === profSent) { profile.dirty = false; keep(PROFILE_STORE, profile); }
      persist(); syncing = false; setSync("synced");
      if (dirty.size) scheduleSync();
    } catch (e) { syncing = false; setSync(navigator.onLine === false ? "offline" : "error", e.message || String(e)); }
  }
  // Merge the account's copy with this device's: the newer edit of each map wins; nothing is dropped silently.
  function mergeRemote(remoteMaps, remoteProfile) {
    const byId = Object.fromEntries(maps.map((m) => [m.id, m]));
    const remoteIds = new Set(remoteMaps.map((r) => r.id));
    const localDef = defaultMap();
    const remoteDef = remoteMaps.find((r) => r.isDefault && !r.deleted);
    for (const r of remoteMaps) {
      r.tools = cleanTools(r.tools);
      const l = byId[r.id];
      if (!l) { maps.push(r); continue; }
      if (r.updated > l.updated) { Object.assign(l, r, { chat: l.chat }); dirty.delete(l.id); }
      else if (l.updated > r.updated) dirty.add(l.id);
    }
    maps.filter((m) => !remoteIds.has(m.id)).forEach((m) => dirty.add(m.id));
    // This device's My Stack was never uploaded but the account already has one: fold it in.
    if (remoteDef && localDef && localDef.id !== remoteDef.id && !remoteIds.has(localDef.id)) {
      const acct = maps.find((m) => m.id === remoteDef.id);
      const same = localDef.tools.length === acct.tools.length && localDef.tools.every((t) => acct.tools.includes(t));
      if (!localDef.tools.length || same) maps = maps.filter((m) => m !== localDef);
      else if (!acct.tools.length) { acct.tools = localDef.tools; touch(acct, true); maps = maps.filter((m) => m !== localDef); }
      else { localDef.isDefault = false; localDef.name = uniqueName("My Stack (from this device)"); touch(localDef, true); }
      if (activeId === localDef.id && !mapById(localDef.id)) activeId = acct.id;
      dirty.delete(maps.includes(localDef) ? "" : localDef.id);
    }
    if (remoteProfile) {
      if (!profile.updated || (remoteProfile.updated && remoteProfile.updated > profile.updated && !profile.dirty)) {
        profile = { ...profile, ...remoteProfile, dirty: false };
        if (!Object.values(remoteProfile).some((v) => v && v !== "system")) profile.dirty = !!(profile.name || profile.company || profile.role);
      } else if (profile.updated && (!remoteProfile.updated || profile.updated > remoteProfile.updated)) profile.dirty = true;
    } else profile.dirty = true;
    if (cloud.user) profile.email = cloud.user.email || profile.email;
    keep(PROFILE_STORE, profile);
    ensureDefault(); persist(); useActive(); applyTheme(); render(); refreshView();
  }
  async function fullSync() {
    if (!cloud.user || syncing) return;
    syncing = true; setSync("syncing");
    try {
      const { maps: rm, profile: rp } = await cloud.pull();
      syncing = false;
      mergeRemote(rm, rp);
      await pushDirty();
    } catch (e) { syncing = false; setSync(navigator.onLine === false ? "offline" : "error", e.message || String(e)); }
  }
  function onRemoteChange({ map, profile: p }) {
    if (map) mergeRemote([map], null);
    if (p && p.updated && (!profile.updated || p.updated > profile.updated) && !profile.dirty) {
      profile = { ...profile, ...p, dirty: false }; keep(PROFILE_STORE, profile); applyTheme(); renderHeader(); refreshView();
    }
  }
  function resetLocal() {
    [MAPS_STORE, ACTIVE_STORE, DIRTY_STORE, PROFILE_STORE, STORE, OLD_MAPS_STORE, OLD_EDIT_STORE].forEach(drop);
    profile = { ...BLANK_PROFILE }; maps = []; dirty = new Set(); activeId = null;
    ensureDefault(); persist(); useActive(); applyTheme(); render();
  }
  function onAuth(user, event) {
    if (event === "PASSWORD_RECOVERY") { authMode = "newpass"; showDashboard("account"); }
    if (user) { profile.email = user.email || profile.email; cloud.subscribe(onRemoteChange); fullSync(); }
    else if (event === "SIGNED_OUT") { setSync("idle"); }
    renderHeader(); refreshView();
  }
  window.addEventListener("online", () => cloud.user && fullSync());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && cloud.user) fullSync(); });

  // ---- Views ----
  function refreshView() {
    if (!dlg.open || !view) return;
    if (view === "stack") showStack();
    else if (view.startsWith("dash:")) showDashboard(view.slice(5), true);
    else if (view.startsWith("advisor:")) showAdvisor(view.slice(8));
  }

  function mapCard(m) {
    const s = new Set(m.tools), r = readiness(s), isOpen = m.id === activeMap().id;
    const logos = m.tools.slice(0, 8).map((id) => logo(toolById[id])).join("") + (m.tools.length > 8 ? `<span class="more-count">+${m.tools.length - 8}</span>` : "");
    const title = renamingId === m.id
      ? `<form class="rename" data-form="rename" data-id="${esc(m.id)}"><input name="name" value="${esc(m.name)}" maxlength="80" aria-label="Stack map name" required><button class="btn primary sm">Save</button><button type="button" class="btn ghost sm" data-act="map-rename-cancel">Cancel</button></form>`
      : `<h3><button class="linkish" data-act="map-open" data-id="${esc(m.id)}" title="Open ${esc(m.name)}">${esc(m.name)}</button>${m.isDefault ? `<span class="tag ok">Default</span>` : ""}${isOpen ? `<span class="tag open">Open</span>` : ""}</h3>`;
    const trash = `<button class="icon-btn trash" data-act="map-delete" data-id="${esc(m.id)}" ${m.isDefault ? `disabled title="This is your default stack, so it can't be deleted. Make another stack the default first."` : `title="Delete ${esc(m.name)}"`} aria-label="Delete ${esc(m.name)}"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
    const pencil = renamingId === m.id ? "" : `<button class="icon-btn edit" data-act="map-rename" data-id="${esc(m.id)}" title="Rename ${esc(m.name)}" aria-label="Rename ${esc(m.name)}"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>`;
    return `<article class="map-card ${isOpen ? "editing" : ""}">
      <div class="card-top">${title}<div class="card-icons">${pencil}${trash}</div></div>
      <p class="map-meta">Saved ${fmtDate(m.updated)} · ${m.tools.length} tool${m.tools.length === 1 ? "" : "s"} · ${r.pct}% AI launch ready</p>
      <div class="meter sm"><div style="width:${r.pct}%"></div></div>
      <div class="map-logos">${logos || `<span class="muted">No tools marked yet</span>`}</div>
      ${`<div class="map-actions">
        ${m.isDefault ? "" : `<button class="btn soft sm" data-act="map-default" data-id="${esc(m.id)}" title="Show this stack when StackHaven opens">Make default</button>`}
        <button class="btn soft sm" data-act="map-dup" data-id="${esc(m.id)}">Duplicate</button>
        <button class="btn soft sm" data-act="map-download" data-id="${esc(m.id)}" ${m.tools.length ? "" : "disabled"}>Download</button>
      </div>`}
    </article>`;
  }

  function accountPanel() {
    if (!cloud.configured) return `<div class="data-box first"><h4>Sign-in isn't switched on yet</h4>
      <p class="muted">This copy of StackHaven has no account server connected, so your Stack Maps and profile are saved in this browser only. Once it's connected to Supabase you can sign in here and your maps sync to every device.</p></div>`;
    const msg = acctMsg ? `<p class="acct-msg">${esc(acctMsg)}</p>` : "";
    if (cloud.user && authMode === "newpass") return `<form class="auth" data-form="newpass"><h4>Choose a new password</h4>
      <label>New password<input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
      <div class="actions"><button class="btn primary" ${acctBusy ? "disabled" : ""}>Save password</button></div>${msg}</form>`;
    if (cloud.user) {
      const when = lastSynced ? lastSynced.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
      return `<div class="acct-box">
        <div class="acct-head"><span class="sync-dot" data-sync="${esc(syncState)}"></span><div><strong>${esc(cloud.user.email || "Signed in")}</strong>
          <div class="muted small">${esc(syncLabel())}${when && syncState === "synced" ? " · last synced " + esc(when) : ""}${syncErr ? " · " + esc(syncErr) : ""}</div></div></div>
        <p class="muted small">Your Stack Maps and profile sync to every device where you sign in with this email.</p>
        <div class="actions"><button class="btn soft sm" data-act="sync-now">Sync now</button><button class="btn soft sm" data-act="sign-out">Sign out</button></div>
        <p class="muted small">Signing out removes this device's copy. Everything stays in your account.</p>${msg}</div>`;
    }
    const pw = authMode !== "link";
    return `<form class="auth" data-form="auth" data-mode="${authMode}">
      <h4>${authMode === "signup" ? "Create your account" : authMode === "link" ? "Get a sign-in link" : authMode === "reset" ? "Reset your password" : "Sign in"}</h4>
      <p class="muted small">Sign in to keep your Stack Maps and profile in sync across your devices. Maps you've made in this browser are added to your account.</p>
      <label>Email<input name="email" type="email" autocomplete="email" required value="${esc(authEmail || profile.email || "")}"></label>
      ${pw && authMode !== "reset" ? `<label>Password<input name="password" type="password" minlength="8" autocomplete="${authMode === "signup" ? "new-password" : "current-password"}" required></label>` : ""}
      <div class="actions"><button class="btn primary" ${acctBusy ? "disabled" : ""}>${{ signin: "Sign in", signup: "Create account", link: "Email me a link", reset: "Send reset email" }[authMode]}</button></div>
      <p class="auth-links small">
        ${authMode !== "signin" ? `<button type="button" class="linkish inline" data-act="auth-mode" data-id="signin">Sign in with a password</button>` : ""}
        ${authMode !== "signup" ? `<button type="button" class="linkish inline" data-act="auth-mode" data-id="signup">Create an account</button>` : ""}
        ${authMode !== "link" ? `<button type="button" class="linkish inline" data-act="auth-mode" data-id="link">Email me a sign-in link</button>` : ""}
        ${authMode === "signin" ? `<button type="button" class="linkish inline" data-act="auth-mode" data-id="reset">Forgot password?</button>` : ""}
      </p>${msg}</form>`;
  }

  function showDashboard(tab, keepScroll) {
    if (tab) dashTab = tab;
    view = "dash:" + dashTab;
    const hello = profile.name.trim() ? `Hi, ${esc(profile.name.trim().split(/\s+/)[0])}` : "Dashboard";
    const T = (id, label) => `<button role="tab" class="tab ${dashTab === id ? "on" : ""}" aria-selected="${dashTab === id}" data-act="dash-tab" data-id="${id}">${label}</button>`;
    const tabs = `<div class="tabs" role="tablist">${T("maps", `Stack Map archive <span class="pill">${live().length}</span>`)}${T("skills", `My tools <span class="pill">${Object.keys(profile.skills || {}).length}</span>`)}${T("profile", "Profile settings")}${T("account", cloud.user ? "Account" : "Sign in")}</div>`;
    let body;
    if (dashTab === "skills") {
      body = skillsPanel();
    } else if (dashTab === "profile") {
      const inds = D.categories.filter((c) => c.group === "industry");
      const signedIn = !!cloud.user;
      body = `<form class="profile" data-form="profile">
        <div class="profile-head"><span class="avatar lg" style="${avatarStyle(profile.name.trim())}">${validPhoto(profile.photo) ? "" : profile.name.trim() ? esc(initials(profile.name.trim())) : "?"}</span>
          <div><strong>${esc(profile.name.trim() || "Your profile")}</strong><div class="muted">${esc([profile.role, profile.company].filter(Boolean).join(" · ") || "Add your details below")}</div>
            <div class="photo-actions"><label class="btn soft sm file-btn">${validPhoto(profile.photo) ? "Change photo" : "Add photo"}<input id="photoInput" type="file" accept="image/*" hidden></label>${validPhoto(profile.photo) ? `<button type="button" class="btn ghost soft sm" data-act="photo-remove">Remove</button>` : ""}<span class="muted small" id="photoNote"></span></div></div></div>
        <label>Name<input name="name" value="${esc(profile.name)}" maxlength="80" autocomplete="name"></label>
        <label>Email<input name="email" type="email" value="${esc(signedIn ? cloud.user.email : profile.email)}" maxlength="120" autocomplete="email" ${signedIn ? `readonly title="Your sign-in email"` : ""}></label>
        <label>Company<input name="company" value="${esc(profile.company)}" maxlength="80" autocomplete="organization"></label>
        <label>Role<input name="role" value="${esc(profile.role)}" maxlength="80" autocomplete="organization-title"></label>
        <label>Industry focus<select name="industry"><option value="">Any industry</option>${inds.map((c) => `<option value="${c.id}" ${profile.industry === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label>Theme<select name="theme">${[["system", "Match my device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<option value="${v}" ${profile.theme === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="full-row">Automatic data refresh<select name="refresh">${REFRESH_OPTS.map(([v, l]) => `<option value="${v}" ${profile.refresh === v ? "selected" : ""}>${l}</option>`).join("")}</select>
          <span class="hint">${esc(refreshStatus())}${autoRefreshing ? "" : ` <button type="button" class="linkish inline" data-act="refresh-now">Refresh now</button>`}</span></label>
        <div class="actions end full"><span class="saved-note" id="profileSaved"></span><button class="btn primary">Save profile</button></div>
      </form>`;
    } else if (dashTab === "account") {
      body = accountPanel() + `<div class="data-box">
        <h4>Backup</h4>
        <p class="muted">Download a copy of your profile and Stack Maps, or bring one in from another browser.</p>
        <div class="actions">
          <button class="btn soft sm" data-act="data-export">Export backup (.json)</button>
          <label class="btn soft sm file-btn">Import backup<input type="file" accept="application/json,.json" data-act-change="data-import" hidden></label>
          ${confirmDelete === "__all" ? `<span class="confirm">${cloud.user ? "Delete your account, profile and all Stack Maps on every device?" : "Erase your profile and all Stack Maps from this browser?"} This can't be undone. <button class="btn danger sm" data-act="data-erase-yes">${cloud.user ? "Delete account" : "Erase"}</button><button class="btn ghost sm" data-act="map-delete-no">Keep</button></span>`
            : `<button class="btn ghost soft sm" data-act="data-erase">${cloud.user ? "Delete my account" : "Erase all my data"}</button>`}
        </div>
        <p class="muted small" id="dataNote"></p>
      </div>`;
    } else {
      const list = live().sort((a, b) => (b.isDefault - a.isDefault) || (b.updated > a.updated ? 1 : -1));
      body = `<div class="map-grid">${list.map(mapCard).join("")}</div>
        <div class="actions"><button class="btn primary sm" data-act="new-stack">+ New stack</button></div>
        <p class="muted small">Every stack saves itself as you mark tools${cloud.user ? " and syncs to your other devices" : ""}. Click a stack's name to open it. Your default stack opens when you launch StackHaven.</p>`;
    }
    const st = dlg.scrollTop;
    open(`<h2>${hello}</h2>${tabs}${body}`);
    if (keepScroll) dlg.scrollTop = st;
    const f = $("#dlgBody .rename input"); if (f) { f.focus(); f.select(); }
    const sq = $("#skillSearch");
    if (sq) sq.addEventListener("input", () => { skillQuery = sq.value; $("#skillList").innerHTML = skillRows(); });
  }

  // ---- My tools: alphabetical list + how often each tool is used ----
  const LEVELS = [
    { id: "core", label: "Core skillset", short: "Core", hint: "Tools you rely on every day and know deeply" },
    { id: "frequent", label: "Frequently", short: "Frequently", hint: "Tools you reach for most weeks" },
    { id: "occasional", label: "Occasionally", short: "Occasionally", hint: "Tools you use now and then" },
  ];
  let skillQuery = "", skillFilter = "all";
  const skillsOf = () => (profile.skills && typeof profile.skills === "object" ? profile.skills : {});
  function setSkill(id, level) {
    if (!toolById[id]) return;
    const sk = { ...skillsOf() };
    if (!level || sk[id] === level) delete sk[id]; else sk[id] = level;
    profile = { ...profile, skills: sk, updated: nowISO(), dirty: true };
    keep(PROFILE_STORE, profile); scheduleSync();
  }
  function skillTools() {
    const sk = skillsOf(), q = skillQuery.trim().toLowerCase();
    let ids;
    if (q) ids = tools.filter((t) => (t.name + " " + (catById[t.cat] || {}).name).toLowerCase().includes(q)).map((t) => t.id);
    else ids = [...new Set([...live().flatMap((m) => m.tools), ...Object.keys(sk)])].filter((id) => toolById[id]);
    let list = ids.map((id) => toolById[id]);
    if (skillFilter === "none") list = list.filter((t) => !sk[t.id]);
    else if (skillFilter !== "all") list = list.filter((t) => sk[t.id] === skillFilter);
    return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
  function skillRows() {
    const sk = skillsOf(), list = skillTools();
    if (!list.length) return `<p class="muted skill-empty">${skillQuery.trim() ? "No tools match that search." : skillFilter !== "all" ? "No tools at this level yet." : "Mark tools in a stack, or search above to add any tool from the catalog."}</p>`;
    let letter = "";
    return list.map((t) => {
      const L = t.name[0].toUpperCase(), head = L !== letter ? `<li class="skill-letter">${/[A-Z]/.test(L) ? L : "#"}</li>` : "";
      letter = L;
      return `${head}<li class="skill-row">${logo(t)}<span class="skill-name"><strong>${esc(t.name)}</strong><span>${esc((catById[t.cat] || {}).name || "")}</span></span>
        <span class="seg" role="group" aria-label="How often you use ${esc(t.name)}">${LEVELS.map((l) => `<button class="seg-btn lv-${l.id} ${sk[t.id] === l.id ? "on" : ""}" data-act="skill-set" data-id="${esc(t.id)}" data-level="${l.id}" aria-pressed="${sk[t.id] === l.id}" title="${esc(l.hint)}">${l.short}</button>`).join("")}</span></li>`;
    }).join("");
  }
  function skillsPanel() {
    const sk = skillsOf(), rated = Object.keys(sk).filter((id) => toolById[id]);
    const by = Object.fromEntries(LEVELS.map((l) => [l.id, rated.filter((id) => sk[id] === l.id).map((id) => toolById[id]).sort((a, b) => a.name.localeCompare(b.name))]));
    const total = rated.length;
    const bar = total ? LEVELS.filter((l) => by[l.id].length).map((l) => `<span class="sk-seg lv-${l.id}" style="flex:${by[l.id].length}" title="${l.label}: ${by[l.id].length}">${Math.round(by[l.id].length / total * 100)}%</span>`).join("") : `<span class="sk-seg empty">Rate your tools below to build your toolkit</span>`;
    const tiers = LEVELS.map((l) => `<div class="sk-tier lv-${l.id}"><div class="sk-tier-head"><span class="sk-dot"></span><strong>${l.label}</strong><span class="sk-count">${by[l.id].length}</span></div>
      <p>${l.hint}</p><div class="sk-logos">${by[l.id].map((t) => `<span class="sk-chip" title="${esc(t.name)}">${logo(t)}<span>${esc(t.name)}</span></span>`).join("") || `<span class="muted small">None yet</span>`}</div></div>`).join("");
    const F = (id, label) => `<button class="chip-btn ${skillFilter === id ? "on" : ""}" data-act="skill-filter" data-id="${id}">${label}</button>`;
    return `<section class="sk-info" aria-label="My AI toolkit infographic">
        <div class="sk-info-head"><div><h3>My AI toolkit</h3><p class="muted small">${total} tool${total === 1 ? "" : "s"} rated${profile.name.trim() ? ` · ${esc(profile.name.trim())}` : ""}</p></div></div>
        <div class="sk-bar">${bar}</div>
        <div class="sk-tiers">${tiers}</div>
      </section>
      <div class="skill-tools">
        <input id="skillSearch" type="search" placeholder="Search all ${tools.length} tools to add one" value="${esc(skillQuery)}" aria-label="Search tools">
        <div class="chip-row">${F("all", "All")}${LEVELS.map((l) => F(l.id, l.short)).join("")}${F("none", "Not rated")}</div>
      </div>
      <p class="muted small">Your tools from every stack, A to Z. Choose how often you use each one; choose it again to clear it.</p>
      <ul class="skill-list" id="skillList">${skillRows()}</ul>`;
  }

  function showNewStack() {
    view = "new";
    open(`<h2>New stack</h2>
      <p class="muted">Track all your tools. Start with an empty stack. It's saved to your archive automatically.</p>
      <p class="muted small">Describe the app you're building and Claude will flag what's missing and recommend tools to add, remove or swap, including hot new releases.</p>
      <form class="newstack" data-form="newstack">
        <label>Name<input id="newName" name="name" maxlength="80" required value="${esc(uniqueName("Stack " + (live().length + 1)))}"></label>
        <label>Describe the app you want to build <span class="req">required</span><textarea name="brief" rows="4" minlength="20" maxlength="4000" required placeholder="e.g. A telehealth app where patients book video visits, an AI assistant summarizes symptoms for the doctor, and we bill insurance. US only, needs HIPAA."></textarea></label>
        <p class="muted small">Your description is sent to Claude, which may search the web for current tools. Leave out anything confidential.</p>
        <div class="actions end"><button class="btn primary">Create stack and ask Claude</button></div>
      </form>`);
    const f = $("#newName"); f.focus(); f.select();
  }

  async function mapCanvases(m) {
    const s = new Set(m.tools), by = profile.name.trim() ? `by ${profile.name.trim()}${profile.company ? ", " + profile.company : ""}` : "";
    return [drawListCanvas(m, s, by), await drawInfographic(s, m.name, by)];
  }
  let lastMap = null;
  async function showMap(id) {
    const m = mapById(id); if (!m) return;
    view = "map:" + id;
    open(`<h2>${esc(m.name)}</h2><p class="muted">Drawing the infographic and list…</p>`);
    const [list, info] = await mapCanvases(m);
    if (view !== "map:" + id) return;
    lastCanvas = info; lastMap = { m, list, info };
    open(`<h2>${esc(m.name)}</h2>
      <p class="muted">Saved ${fmtDate(m.updated)} · ${m.tools.length} tools</p>
      <div class="map-preview"><img class="infographic" src="${info.toDataURL("image/png")}" alt="Architecture infographic for ${esc(m.name)}"><img class="infographic" src="${list.toDataURL("image/png")}" alt="Tool list for ${esc(m.name)}"></div>
      <div class="actions end">
        <button class="btn ghost" data-act="dash-back">Back to dashboard</button>
        ${m.id === activeMap().id ? "" : `<button class="btn soft" data-act="map-open" data-id="${esc(id)}">Open</button>`}
        <button class="btn soft" data-act="mapdl-txt">List (.txt)</button>
        <button class="btn soft" data-act="mapdl-png">Infographic (.png)</button>
        <button class="btn primary" data-act="mapdl-pdf">Download PDF (infographic + list)</button>
      </div>`);
  }
  async function downloadMap(id, btn) {
    const m = mapById(id); if (!m) return;
    btn.textContent = "Preparing…";
    const [list, info] = await mapCanvases(m);
    saveFile(canvasToPdf([info, list]), `${fileSlug(m.name)}.pdf`, btn);
  }

  // The list page: every category with picks (and essentials still empty), with each tool's link.
  function drawListCanvas(m, s, by) {
    const W = 1600, PAD = 56, SCALE = 2, COL = 420, LH = 30;
    const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif';
    const rows = D.categories.map((c) => ({ c, picked: tools.filter((t) => t.cat === c.id && s.has(t.id)) }))
      .filter((r) => r.picked.length || isEssential(r.c, s));
    const H = PAD * 2 + 150 + rows.reduce((h, r) => h + Math.max(1, r.picked.length) * LH + 22, 0) + 30;
    const cv = document.createElement("canvas"); cv.width = W * SCALE; cv.height = H * SCALE;
    const g = cv.getContext("2d"); g.scale(SCALE, SCALE);
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    const r = readiness(s);
    g.fillStyle = "#161a23"; g.font = `700 40px ${FONT}`; g.fillText(ellipsis(g, m.name, W - PAD * 2), PAD, PAD + 36);
    g.fillStyle = "#5d6475"; g.font = `400 20px ${FONT}`;
    g.fillText(ellipsis(g, `Tool list · ${s.size} tools · ${r.pct}% AI launch ready (${r.covered} of ${r.total} essentials) · ${today()}${by ? " · " + by : ""}`, W - PAD * 2), PAD, PAD + 72);
    let y = PAD + 130;
    g.fillStyle = "#9aa0ad"; g.font = `600 14px ${FONT}`; g.fillText("CATEGORY", PAD, y - 18); g.fillText("TOOLS", PAD + COL, y - 18);
    for (const { c, picked } of rows) {
      g.strokeStyle = "#e3e6ee"; g.lineWidth = 1; g.beginPath(); g.moveTo(PAD, y - 4); g.lineTo(W - PAD, y - 4); g.stroke();
      g.fillStyle = "#5d6475"; g.font = `600 17px ${FONT}`; g.fillText(ellipsis(g, c.name, COL - 24), PAD, y + 22);
      if (!picked.length) { g.fillStyle = "#d97706"; g.font = `italic 500 17px ${FONT}`; g.fillText("No solution selected", PAD + COL, y + 22); }
      picked.forEach((t, k) => {
        const ty = y + k * LH;
        g.fillStyle = "#161a23"; g.font = `600 17px ${FONT}`; g.fillText(t.name, PAD + COL, ty + 22);
        const nw = g.measureText(t.name).width;
        g.fillStyle = "#4f46e5"; g.font = `400 15px ${FONT}`; g.fillText(ellipsis(g, t.url.replace(/^https?:\/\//, ""), W - PAD * 2 - COL - nw - 20), PAD + COL + nw + 14, ty + 22);
      });
      y += Math.max(1, picked.length) * LH + 22;
    }
    g.fillStyle = "#9aa0ad"; g.font = `400 14px ${FONT}`;
    g.fillText("Orange rows are launch-essential categories with no tool chosen yet. Made with StackHaven.", PAD, H - PAD + 10);
    return cv;
  }

  const friendly = (e) => {
    const m = (e && e.message) || String(e);
    if (/invalid login/i.test(m)) return "That email and password don't match. Try again, or use “Email me a sign-in link”.";
    if (/email not confirmed/i.test(m)) return "Please confirm your email first: open the link we sent you.";
    if (/already registered/i.test(m)) return "There's already an account with that email. Sign in instead.";
    if (/failed to fetch|network/i.test(m)) return "Couldn't reach the account server. Check your connection and try again.";
    return m;
  };
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-form]"); if (!f) return;
    e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    const kind = f.dataset.form;
    if (kind === "profile") {
      const { email, ...rest } = data;
      profile = { ...profile, ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v).trim()])), updated: nowISO(), dirty: true };
      if (!cloud.user) profile.email = String(email || "").trim();
      keep(PROFILE_STORE, profile); applyTheme(); renderHeader(); scheduleSync(); showDashboard("profile");
      setTimeout(() => autoRefresh(false), 300);
      const n = $("#profileSaved"); if (n) n.textContent = cloud.user ? "Saved and syncing ✓" : "Saved ✓";
    } else if (kind === "rename") {
      const m = mapById(f.dataset.id);
      if (m && data.name.trim()) { m.name = data.name.trim().slice(0, 80); touch(m); }
      renamingId = null; renderHeader(); showDashboard("maps");
    } else if (kind === "newstack") {
      const m = newMap(uniqueName(data.name.trim() || "Untitled stack"));
      m.brief = String(data.brief || "").trim().slice(0, 4000); touch(m);
      openMap(m.id); toast(`Created “${m.name}”. It saves automatically.`);
      showAdvisor(m.id); runAdvisor(m);
    } else if (kind === "brief") {
      const m = mapById(f.dataset.id); if (!m) return;
      m.brief = String(data.brief || "").trim().slice(0, 4000); touch(m);
      showAdvisor(m.id); runAdvisor(m);
    } else if (kind === "advisor") {
      const m = mapById(f.dataset.id), q = String(data.q || "").trim(); if (!m || !q || advising) return;
      runAdvisor(m, q);
    } else if (kind === "auth" || kind === "newpass") {
      if (data.email) authEmail = String(data.email).trim();
      acctBusy = true; acctMsg = ""; showDashboard("account", true);
      try {
        const mode = f.dataset.mode;
        if (kind === "newpass") { await cloud.updatePassword(data.password); authMode = "signin"; acctMsg = "Password updated."; }
        else if (mode === "signin") { await cloud.signIn(data.email, data.password); acctMsg = ""; }
        else if (mode === "signup") { const r = await cloud.signUp(data.email, data.password); acctMsg = r && r.session ? "" : "Check your email to confirm your account, then sign in."; }
        else if (mode === "link") { await cloud.sendLink(data.email); acctMsg = "Check your email for a sign-in link. Open it on this device."; }
        else if (mode === "reset") { await cloud.resetPassword(data.email); acctMsg = "Check your email for a link to choose a new password."; }
      } catch (err) { acctMsg = friendly(err); }
      acctBusy = false; showDashboard("account", true);
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "stackSwitch") { openMap(e.target.value); showStack(); return; }
    if (e.target.id === "photoInput" && e.target.files[0]) {
      setPhoto(e.target.files[0]).then(() => showDashboard("profile", true), (err) => { const n = $("#photoNote"); if (n) n.textContent = err.message; });
      return;
    }
    if (e.target.dataset.actChange !== "data-import" || !e.target.files[0]) return;
    e.target.files[0].text().then((txt) => {
      const d = JSON.parse(txt);
      if (!d || d.app !== "ai-tool-map" || !Array.isArray(d.maps)) throw new Error("not a backup");
      const known = new Set(maps.map((m) => m.id));
      const added = d.maps.filter((m) => m && Array.isArray(m.tools) && !m.deleted && !(m.id && known.has(m.id))).map((m) => {
        const t = nowISO();
        const isUuid = /^[0-9a-f-]{36}$/i.test(m.id || "");
        const nm = { id: isUuid ? m.id : uuid(), name: uniqueName(String(m.name || "Imported map").slice(0, 80)), tools: cleanTools(m.tools), brief: String(m.brief || "").slice(0, 4000), isDefault: false, created: m.created || t, updated: t, deleted: false };
        if (m.isDefault || nm.name.startsWith("My Stack")) nm.name = uniqueName("My Stack (imported)");
        return nm;
      });
      added.forEach((m) => { maps.push(m); dirty.add(m.id); });
      persist(); scheduleSync();
      if (d.profile && typeof d.profile === "object") { const { email, dirty: _d, ...p } = d.profile; profile = { ...profile, ...p, updated: nowISO(), dirty: true }; keep(PROFILE_STORE, profile); applyTheme(); }
      renderHeader(); showDashboard("account"); $("#dataNote").textContent = `Imported ${added.length} map${added.length === 1 ? "" : "s"} and your profile.`;
    }).catch(() => { const n = $("#dataNote"); if (n) n.textContent = "That file isn't a StackHaven backup."; });
  });

  // ---- Automatic data refresh: re-checks usage figures on the schedule chosen in Profile settings ----
  const REFRESH_OPTS = [["manual", "Manual refresh only"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["version", "When the catalog version changes"]];
  const REFRESH_STORE = "ai-tool-map-autorefresh-v1", CATALOG_VERSION = `${D.reviewed}|${D.statsChecked}`;
  const DAY = 864e5, PERIOD = { daily: DAY, weekly: 7 * DAY, monthly: 30 * DAY };
  let autoState = load(REFRESH_STORE, { last: null, version: null, count: 0 }), autoRefreshing = false, autoNote = "";
  function refreshDue() {
    const mode = profile.refresh || "manual";
    if (mode === "manual") return false;
    if (mode === "version") return autoState.version !== CATALOG_VERSION;
    return !autoState.last || Date.now() - new Date(autoState.last).getTime() >= PERIOD[mode];
  }
  function refreshStatus() {
    const mode = profile.refresh || "manual";
    if (autoRefreshing) return "Refreshing usage figures now…";
    if (autoNote) return autoNote;
    const last = autoState.last ? `Last automatic refresh ${fmtDate(autoState.last)} (${autoState.count} tools).` : "No automatic refresh yet.";
    if (mode === "manual") return "Use the ↻ button beside any usage figure to check it. " + (autoState.last ? last : "");
    if (mode === "version") return `${last} Refreshes when the tool catalog is updated (now ${D.reviewed}).`;
    const next = autoState.last ? fmtDate(new Date(new Date(autoState.last).getTime() + PERIOD[mode]).toISOString()) : "on next open";
    return `${last} Next: ${next}.`;
  }
  // Tools worth re-checking: everything in your stacks first, then every tool that has a published figure. Capped per run.
  function refreshTargets() {
    const ids = new Set();
    live().forEach((m) => m.tools.forEach((id) => ids.add(id)));
    Object.keys(D.stats || {}).concat(Object.keys(refreshed)).forEach((id) => { if (toolById[id]) ids.add(id); });
    // Skip figures checked today, so a run doesn't spend Claude's limit re-checking the same tools.
    return [...ids].filter((id) => !(refreshed[id] && refreshed[id].checked === today())).slice(0, 10);
  }
  async function autoRefresh(force) {
    if (autoRefreshing || (!force && !refreshDue())) return;
    const sample = await getSample();
    let web = false; if (sample) { try { web = !!(await sample.limits()).webSearch; } catch (e) { web = false; } }
    if (!web) { autoNote = "Automatic refresh needs Claude with web search, which isn't available here. Use the ↻ buttons to check figures yourself."; refreshView(); return; }
    autoRefreshing = true; autoNote = ""; refreshView();
    let n = 0;
    for (const id of refreshTargets()) {
      try { await refreshStat(id, true); n++; } catch (e) { if (e && e.code === "rate_limited") { coolDown(); autoNote = `Paused after ${n} tools: Claude's usage limit was reached. It will continue next time.`; break; } }
      await new Promise((res) => setTimeout(res, 4000)); // space the searches out
    }
    autoState = { last: nowISO(), version: CATALOG_VERSION, count: n }; keep(REFRESH_STORE, autoState);
    autoRefreshing = false; refreshView();
    if (n) toast(`Usage figures refreshed for ${n} tools.`);
  }

  // ---- Profile photo: cropped to a small square JPEG in the browser ----
  const validPhoto = (p) => typeof p === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p) && p.length < 200000;
  function avatarStyle(name) {
    if (validPhoto(profile.photo)) return `background-image:url('${profile.photo}');background-size:cover;background-position:center`;
    return name ? `background:hsl(${hue(name)} 55% 45%)` : "";
  }
  function setPhoto(file) {
    if (!file || !/^image\//.test(file.type)) return Promise.reject(new Error("Choose an image file."));
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const S = 192, cv = document.createElement("canvas"); cv.width = cv.height = S;
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        cv.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
        URL.revokeObjectURL(url); res(cv.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("That image couldn't be opened.")); };
      img.src = url;
    }).then((photo) => { profile = { ...profile, photo, updated: nowISO(), dirty: true }; keep(PROFILE_STORE, profile); renderHeader(); scheduleSync(); });
  }

  // ---- Claude stack advisor ----
  // In the Claude preview it uses the viewer's own Claude (sample + web search); on the hosted app it calls
  // the stack-advisor Supabase Edge Function, which needs sign-in.
  let advising = false, advisorErr = "";
  async function advisorBackend() {
    const sample = await getSample();
    if (sample) {
      let web = false; try { web = !!(await sample.limits()).webSearch; } catch (e) { web = false; }
      return { kind: "sample", web, ask: (msgs) => sample.json(msgs, { webSearch: web, cache: false, modelTier: "complex" }) };
    }
    if (cloud.configured && cloud.user) return { kind: "cloud", web: true, ask: (msgs) => cloud.askAdvisor(msgs) };
    return null;
  }
  function catalogText() {
    return D.categories.map((c) => `${c.name}${c.essential ? " [essential]" : ""}: ${tools.filter((t) => t.cat === c.id).map((t) => t.name).join(", ")}`).join("\n");
  }
  function stackSummary(m) {
    const s = new Set(m.tools), r = readiness(s);
    const lines = D.categories.map((c) => { const p = tools.filter((t) => t.cat === c.id && s.has(t.id)); return p.length ? `- ${c.name}: ${p.map((t) => t.name).join(", ")}` : ""; }).filter(Boolean);
    const missing = essentialList(s).filter((c) => !tools.some((t) => t.cat === c.id && s.has(t.id))).map((c) => c.name);
    return `Stack "${m.name}" (${r.pct}% AI launch ready):\n${lines.join("\n") || "- (no tools chosen yet)"}\nEssential categories with nothing chosen: ${missing.join(", ") || "none"}`;
  }
  const FORMAT = `Reply with JSON only, no prose around it: {"summary": "2-4 plain sentences answering the user, naming the most important gaps", "recommendations": [{"action": "add" | "remove" | "swap", "tool": "tool name, spelled exactly as in the catalog when it is in the catalog", "category": "catalog category name", "replaces": "for swap or when this tool replaces one in the stack: that tool's name, else null", "hot": true only for a tool released or sharply rising within the last 12 months that you found a source for, "why": "1-2 sentences explaining why this fits (or doesn't fit) THIS app", "url": "https source for hot or non-catalog tools, else null"}]}. At most 8 recommendations, most important first. Use an empty list when nothing should change.`;
  function firstPrompt(m) {
    return `You are a senior product architect advising someone who is choosing AI tools to safely bring a product to market. Today is ${new Date().toDateString()}.

What they are building: """${m.brief}"""

${stackSummary(m)}

Tool catalog the app knows, by category (essential categories are needed for a safe launch):
${catalogText()}

Evaluate the stack for this specific app. Say what is missing for a safe, AI-centric launch and what to add; flag tools that don't fit this app and should be removed; and suggest swaps where another option in the catalog suits this app better. Search the web for tools released or gaining fast adoption in roughly the last 6-12 months that suit this app, and recommend at most 2 such "hot new" options (they may be outside the catalog), with a source. Every recommendation needs a short explanation tied to their app. Don't invent usage numbers.

${FORMAT}`;
  }
  function followPrompt(m, q) {
    return `${q}\n\n(Current state, for reference) ${stackSummary(m)}\n\n${FORMAT}`;
  }
  // Match Claude's tool names to the catalog: exact, then without "(…)", then one name being the other plus extra words ("Lakera Guard" -> "Lakera").
  function toolByName(name) {
    const n = String(name || "").toLowerCase().trim(), bare = (x) => x.replace(/\s*\(.*\)/, "").trim();
    if (!n) return null;
    return tools.find((t) => t.name.toLowerCase() === n) || tools.find((t) => bare(t.name.toLowerCase()) === bare(n))
      || tools.find((t) => { const c = bare(t.name.toLowerCase()); return c.length > 3 && (n.startsWith(c + " ") || bare(n).length > 3 && c.startsWith(bare(n) + " ")); }) || null;
  }
  function cleanAdvice(r) {
    const recs = Array.isArray(r && r.recommendations) ? r.recommendations : [];
    return {
      summary: String((r && r.summary) || "").slice(0, 1200),
      recommendations: recs.slice(0, 8).map((x) => ({ action: ["add", "remove", "swap"].includes(x && x.action) ? x.action : "add", tool: String(x.tool || "").slice(0, 80), category: String(x.category || "").slice(0, 80),
        replaces: x.replaces ? String(x.replaces).slice(0, 80) : null, hot: !!x.hot, why: String(x.why || "").slice(0, 600), url: safeUrl(x.url) })).filter((x) => x.tool),
    };
  }
  async function runAdvisor(m, question) {
    const be = await advisorBackend();
    if (!be) { advisorErr = cloud.configured ? "Sign in to ask Claude about your stack." : "The Claude advisor isn't available in this copy of the app."; refreshView(); return; }
    m.chat = m.chat || [];
    const userText = question ? followPrompt(m, question) : firstPrompt(m);
    // The first turn always carries the full brief and catalog; follow-ups build on the conversation.
    const history = question ? m.chat.map((x) => ({ role: x.role, content: x.prompt || JSON.stringify(x.data) })) : [];
    const msgs = [...history, { role: "user", content: userText }];
    if (!question) m.chat = [];
    m.chat.push({ role: "user", text: question || "Review this stack for my app.", prompt: userText });
    advising = true; advisorErr = ""; persist(); refreshView();
    try {
      const data = cleanAdvice(await be.ask(msgs));
      m.chat.push({ role: "assistant", data, web: be.web, at: nowISO() });
    } catch (e) {
      m.chat.pop();
      if (e && e.code === "rate_limited") coolDown();
      advisorErr = e && e.code === "rate_limited" ? "Too many requests. Try again in a minute." : e && e.code === "not_granted" ? "Claude access wasn't allowed for this page." : (e && e.message) || "Couldn't reach Claude. Try again.";
    }
    advising = false; persist(); refreshView();
  }
  function recCard(r, m, i) {
    const t = toolByName(r.tool), s = new Set(m.tools), inStack = t && s.has(t.id), rep = r.replaces ? toolByName(r.replaces) : null;
    let btn = "";
    if (t && r.action === "add" && !inStack) btn = `<button class="btn primary sm" data-act="rec-apply" data-id="${i}">Add to stack</button>`;
    else if (t && r.action === "remove" && inStack) btn = `<button class="btn soft sm" data-act="rec-apply" data-id="${i}">Remove from stack</button>`;
    else if (t && r.action === "swap" && !inStack) btn = `<button class="btn primary sm" data-act="rec-apply" data-id="${i}">Swap in${rep && s.has(rep.id) ? " for " + esc(rep.name) : ""}</button>`;
    else if (t && inStack && r.action !== "remove") btn = `<span class="muted small">✓ In your stack</span>`;
    else if (t && !inStack && r.action === "remove") btn = `<span class="muted small">✓ Removed</span>`;
    const label = { add: "Add", remove: "Remove", swap: "Swap" }[r.action];
    return `<li class="rec rec-${r.action}">
      <div class="rec-head">${t ? logo(t) : `<span class="logo"><b style="background:hsl(${hue(r.tool)} 55% 45%)">${esc(initials(r.tool))}</b></span>`}
        <div class="rec-title"><strong>${esc(r.tool)}</strong> <span class="tag rec-tag">${label}</span>${r.hot ? `<span class="tag hot">🔥 Hot new</span>` : ""}${!t ? `<span class="tag muted-tag">Not in catalog yet</span>` : ""}
        <div class="muted small">${esc(r.category)}${r.replaces ? " · instead of " + esc(r.replaces) : ""}</div></div>
        <div class="rec-act">${btn}</div></div>
      <p class="rec-why">${esc(r.why)}</p>
      ${r.url ? `<a class="small" href="${esc(r.url)}" target="_blank" rel="noopener">Source ↗</a>` : ""}
    </li>`;
  }
  function showAdvisor(id) {
    const m = mapById(id) || activeMap();
    view = "advisor:" + m.id;
    if (!m.brief) { showBrief(m); return; }
    const chat = (m.chat || []).map((x, k) => x.role === "user"
      ? `<div class="bubble me">${esc(x.text)}</div>`
      : `<div class="bubble claude"><p>${esc(x.data.summary)}</p>${x.data.recommendations.length ? `<ol class="recs">${x.data.recommendations.map((r, i) => recCard(r, m, k + ":" + i)).join("")}</ol>` : ""}
          <p class="muted small">Claude can make mistakes; check pricing, terms and compliance with each vendor.${x.web ? "" : " Web search wasn't available, so recent launches may be missing."}</p></div>`).join("");
    const st = dlg.scrollTop;
    open(`<div class="stack-head"><h2>Ask Claude about “${esc(m.name)}”</h2></div>
      <div class="brief-box"><div class="muted small">What you're building</div><p>${esc(m.brief)}</p><button class="linkish inline small" data-act="brief-edit" data-id="${esc(m.id)}">Edit description</button></div>
      <div class="chat">${chat || ""}${advising ? `<div class="bubble claude thinking">Claude is reviewing your stack${(m.chat || []).length < 2 ? " and searching for new tools" : ""}…</div>` : ""}
        ${advisorErr ? `<p class="acct-msg">${esc(advisorErr)}</p>` : ""}</div>
      <form class="chat-input" data-form="advisor" data-id="${esc(m.id)}">
        <input name="q" placeholder="${(m.chat || []).length ? "Ask a follow-up, e.g. Is there a cheaper option for auth?" : "Ask Claude about your stack"}" maxlength="600" ${advising ? "disabled" : ""} autocomplete="off">
        <button class="btn primary sm" ${advising ? "disabled" : ""}>Send</button>
        <button type="button" class="btn soft sm" data-act="advisor-recheck" data-id="${esc(m.id)}" ${advising ? "disabled" : ""}>Re-check stack</button>
      </form>
      <div class="actions end"><button class="btn ghost sm" data-act="back-stack">Back to stack</button></div>`);
    dlg.scrollTop = advising || (m.chat || []).length ? dlg.scrollHeight : st;
  }
  function showBrief(m) {
    view = "brief:" + m.id;
    open(`<h2>Describe what you're building</h2>
      <p class="muted">Claude uses this to check “${esc(m.name)}” for gaps and suggest what to add, remove or swap.</p>
      <form class="newstack" data-form="brief" data-id="${esc(m.id)}">
        <label>Describe the app you want to build<textarea name="brief" rows="4" minlength="20" maxlength="4000" required placeholder="e.g. A telehealth app where patients book video visits, an AI assistant summarizes symptoms for the doctor, and we bill insurance. US only, needs HIPAA.">${esc(m.brief || "")}</textarea></label>
        <div class="actions end"><button type="button" class="btn ghost sm" data-act="back-stack">Cancel</button><button class="btn primary sm">Ask Claude</button></div>
      </form>`);
  }
  function applyRec(key) {
    const [k, i] = String(key).split(":").map(Number), m = activeMap();
    const msg = (m.chat || [])[k], r = msg && msg.data && msg.data.recommendations[i]; if (!r) return;
    const t = toolByName(r.tool); if (!t) return;
    if (r.action === "remove") stack.delete(t.id);
    else { stack.add(t.id); const rep = r.replaces && toolByName(r.replaces); if (rep && (r.action === "swap")) stack.delete(rep.id); }
    saveStack(); render(); showAdvisor(m.id);
  }

  function setDefault(id) {
    const m = mapById(id), old = defaultMap(); if (!m || m === old) return;
    if (old) { old.isDefault = false; touch(old); }
    m.isDefault = true; touch(m); persist();
    toast(`“${m.name}” will now open when you launch StackHaven.`);
    if (dlg.open && view && view.startsWith("dash:")) showDashboard("maps", true);
  }
  function deleteMap(id) {
    const m = mapById(id); if (!m || m.isDefault) return;
    m.deleted = true; m.tools = []; m.chat = []; m.brief = ""; touch(m);
    if (activeId === id) { activeId = defaultMap().id; persist(); useActive(); render(); }
    renderHeader(); toast(`Deleted “${m.name}”.`);
    if (dlg.open && view && view.startsWith("dash:")) showDashboard("maps", true);
  }
  // A small "Are you sure?" pop-up on top of whatever is open. Resolves true only on the confirm button.
  function askConfirm({ title, body, ok }) {
    const c = $("#confirmDlg");
    c.innerHTML = `<h3>${esc(title)}</h3><p>${esc(body)}</p><div class="actions end"><button class="btn ghost" value="no">Cancel</button><button class="btn danger" value="yes">${esc(ok)}</button></div>`;
    return new Promise((res) => {
      const done = (v) => { c.close(); res(v); };
      c.querySelectorAll("button").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); done(b.value === "yes"); }));
      c.addEventListener("cancel", () => res(false), { once: true });
      c.addEventListener("click", (e) => { if (e.target === c) done(false); }, { once: true });
      c.showModal(); c.querySelector("button[value=no]").focus();
    });
  }

  // ---- Overview: every section and category at a glance, AI launch essentials marked ----
  function showOverview() {
    view = null;
    const ess = D.categories.filter((c) => c.essential === true);
    const groups = D.groups.map((g) => {
      const cats = D.categories.filter((c) => c.group === g.id);
      return `<section class="ov-group"><h3>${esc(g.name)}</h3><p class="muted small">${esc(g.blurb)}</p>
        <ul>${cats.map((c) => { const n = tools.filter((t) => t.cat === c.id).length;
          return `<li><button class="ov-cat ${c.essential === true ? "ess" : "opt"}" data-act="ov-goto" data-id="${c.id}" title="${esc(c.why)}">
            ${c.essential === true ? `<span class="ov-star" aria-label="AI launch essential">★</span>` : `<span class="ov-dot" aria-hidden="true"></span>`}
            <span class="ov-name">${esc(c.name)}</span><span class="ov-n">${n}</span></button></li>`; }).join("")}</ul></section>`;
    }).join("");
    open(`<div class="ov-head"><h2>StackHaven overview</h2>
        <p class="muted">${D.groups.length} sections · ${D.categories.length} categories · ${tools.length} tools · ${ess.length} AI launch essentials</p>
        <div class="ov-legend"><div><span class="ov-cat ess sample"><span class="ov-star">★</span><span class="ov-name">AI launch essential</span></span><span>Needed for a safe, AI-centric launch. Counted in your readiness score.</span></div><div><span class="ov-cat opt sample"><span class="ov-dot"></span><span class="ov-name">Optional</span></span><span>Useful depending on your product. Numbers show how many tools each category lists. Click a category to jump to it.</span></div></div></div>
      <div class="ov-grid">${groups}</div>`);
  }

  let toastTimer;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4500); }

  function handleAccountAct(act, id, el) {
    switch (act) {
      case "dash-tab": confirmDelete = null; renamingId = null; acctMsg = ""; showDashboard(id); return true;
      case "dash-back": showDashboard("maps"); return true;
      case "new-stack": showNewStack(); return true;
      case "ov-goto": {
        dlg.close(); activeGroup = "all"; $("#groupSelect").value = "all"; $("#essentials").checked = false; $("#search").value = ""; render();
        const sec = document.getElementById("cat-" + id);
        if (sec) { sec.scrollIntoView({ behavior: "smooth", block: "start" }); sec.classList.add("flash"); setTimeout(() => sec.classList.remove("flash"), 1600); }
        return true;
      }
      case "refresh-now": autoRefresh(true); return true;
      case "ask-claude": showAdvisor(activeMap().id); return true;
      case "advisor-recheck": { const m = mapById(id); if (m && !advising) runAdvisor(m); return true; }
      case "brief-edit": { const m = mapById(id); if (m) showBrief(m); return true; }
      case "rec-apply": applyRec(id); return true;
      case "photo-remove": profile = { ...profile, photo: "", updated: nowISO(), dirty: true }; keep(PROFILE_STORE, profile); renderHeader(); scheduleSync(); showDashboard("profile", true); return true;
      case "map-view": showMap(id); return true;
      case "map-open": openMap(id); showStack(); return true;
      case "map-default": setDefault(id); return true;
      case "skill-set": setSkill(id, el.dataset.level); showDashboard("skills", true); return true;
      case "skill-filter": skillFilter = id; showDashboard("skills", true); return true;
      case "map-rename": renamingId = id; confirmDelete = null; showDashboard("maps"); return true;
      case "map-rename-cancel": renamingId = null; showDashboard("maps"); return true;
      case "map-dup": {
        const m = mapById(id);
        if (m) {
          // "Name (Copy)", then "Name (Copy 2)", "Name (Copy 3)"…
          const base = m.name.replace(/\s*\(Copy(?: \d+)?\)$/, "").slice(0, 70), taken = (n) => live().some((x) => x.name.toLowerCase() === n.toLowerCase());
          let name = `${base} (Copy)`, i = 2; while (taken(name)) name = `${base} (Copy ${i++})`;
          const c = newMap(name, m.tools); c.brief = m.brief || ""; touch(c); toast(`Duplicated as “${name}”.`);
        }
        showDashboard("maps", true); return true;
      }
      case "map-download": downloadMap(id, el); return true;
      case "map-delete": {
        const m = mapById(id); if (!m || m.isDefault) return true;
        renamingId = null;
        askConfirm({ title: "Are you sure?", body: `Delete “${m.name}”${cloud.user ? " from all your devices" : ""}? Its tools, description and Claude chat go with it. This can't be undone.`, ok: "Delete stack" })
          .then((yes) => { if (yes) deleteMap(id); });
        return true;
      }
      case "map-delete-no": confirmDelete = null; showDashboard(); return true;
      case "mapdl-pdf": if (lastMap) saveFile(canvasToPdf([lastMap.info, lastMap.list]), `${fileSlug(lastMap.m.name)}.pdf`, el); return true;
      case "mapdl-png": if (lastMap) lastMap.info.toBlob((b) => saveFile(b, `${fileSlug(lastMap.m.name)}-infographic.png`, el), "image/png"); return true;
      case "mapdl-txt": if (lastMap) saveFile(new Blob([stackText(new Set(lastMap.m.tools), lastMap.m.name)], { type: "text/plain" }), `${fileSlug(lastMap.m.name)}-list.txt`, el); return true;
      case "auth-mode": authMode = id; acctMsg = ""; showDashboard("account", true); return true;
      case "sync-now": fullSync(); return true;
      case "sign-out":
        el.disabled = true;
        cloud.signOut().catch(() => {}).then(() => { resetLocal(); authMode = "signin"; acctMsg = "Signed out. Your Stack Maps are saved in your account."; showDashboard("account"); });
        return true;
      case "data-export": saveFile(new Blob([JSON.stringify({ app: "ai-tool-map", exported: nowISO(), profile: { ...profile, dirty: undefined }, maps: live().map(({ chat, ...m }) => m), activeId }, null, 2)], { type: "application/json" }), "ai-tool-map-backup.json", el); return true;
      case "data-erase": confirmDelete = "__all"; showDashboard("account"); return true;
      case "data-erase-yes":
        confirmDelete = null;
        if (cloud.user) {
          el.disabled = true;
          cloud.deleteAccount().then(() => { resetLocal(); acctMsg = "Your account and all its data were deleted."; showDashboard("account"); },
            (err) => { acctMsg = friendly(err); showDashboard("account"); });
        } else { resetLocal(); showDashboard("account"); }
        return true;
    }
    return false;
  }

  // ---- Events ----
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act], [data-open]");
    if (!el) return;
    if (el.dataset.open) {
      if (e.shiftKey || e.metaKey) { toggleCompare(el.dataset.open); render(); return; }
      showTool(el.dataset.open); return;
    }
    const id = el.dataset.id;
    if (handleAccountAct(el.dataset.act, id, el)) return;
    switch (el.dataset.act) {
      case "stack":
        stack.has(id) ? stack.delete(id) : stack.add(id); saveStack(); render();
        if (dlg.open) ($("#dlgBody table") ? showCompare() : showTool(id));
        break;
      case "compare": toggleCompare(id); render(); showTool(id); break;
      case "refresh": e.stopPropagation(); refreshStat(id); break;
      case "more": expanded.has(id) ? expanded.delete(id) : expanded.add(id); render(); break;
      case "uncompare": toggleCompare(id); render(); break;
      case "copy":
        navigator.clipboard.writeText(stackText()).then(() => { el.textContent = "Copied ✓"; }, () => { el.textContent = "Copy failed"; });
        break;
      case "infographic": showInfographic(); break;
      case "back-stack": showStack(); break;
      case "dl-png": if (lastCanvas) lastCanvas.toBlob((b) => saveFile(b, "ai-stack-architecture.png", el), "image/png"); break;
      case "dl-pdf": if (lastCanvas) saveFile(canvasToPdf(lastCanvas), "ai-stack-architecture.pdf", el); break;
      case "clearstack": stack.clear(); saveStack(); render(); showStack(); break;
      case "goto": dlg.close(); activeGroup = "all"; $("#essentials").checked = false; $("#search").value = ""; renderNav(); render(); break;
    }
  });
  $("#search").addEventListener("input", render);
  $("#groupSelect").addEventListener("change", (e) => { activeGroup = e.target.value; render(); window.scrollTo(0, 0); });
  $("#essentials").addEventListener("change", render);
  $("#stackTitle").addEventListener("click", showStack);
  $("#dashBtn").addEventListener("click", () => { renamingId = null; confirmDelete = null; showDashboard("maps"); });
  $("#newStackBtn").addEventListener("click", showNewStack);
  $("#brandBtn").addEventListener("click", showOverview);
  $("#readyScore").addEventListener("click", showStack);
  $("#compareBtn").addEventListener("click", showCompare);
  $("#clearCompare").addEventListener("click", () => { compare = []; render(); });
  $("#dlgClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });


  // ---- Infographic: an architecture overview of the viewer's stack, drawn on a canvas ----
  // Layers run from what users see down to the platform underneath, then the teams' tools.
  const LAYERS = [
    { name: "Experience & design", cats: ["design", "builders", "assistants"] },
    { name: "Application & AI", cats: ["coding", "agents", "models"] },
    { name: "Data & integrations", cats: ["databases", "vectors", "dataplat", "integrators"] },
    { name: "Trust & money", cats: ["auth", "payments", "security", "guardrails", "compliance"] },
    { name: "Ship & run", cats: ["devops", "testing", "evals", "hosting", "storage", "domains", "messaging", "observe", "analytics"] },
    { name: "Grow & support", cats: ["marketing", "sales", "support"] },
    { name: "Content & team tools", cats: ["image", "video", "voice", "notetakers", "productivity", "bi", "hr"] },
    { name: "Industry solutions", cats: D.categories.filter((c) => c.group === "industry").map((c) => c.id) },
  ];
  const LAYER_COLORS = ["#4f46e5", "#7c3aed", "#0891b2", "#dc2626", "#0f9d58", "#d97706", "#db2777", "#475569"];

  function loadImg(src) {
    return new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth || i.width ? i : null); i.onerror = () => res(null); i.src = src; });
  }

  async function drawInfographic(stack = null, title = "My AI product stack", subtitle = "") {
    stack = stack || currentStack();
    const W = 1600, PAD = 48, GAP = 14, LABEL_W = 190, BOX_H = 118;
    const picked = (cid) => tools.filter((t) => t.cat === cid && stack.has(t.id));
    // Each layer shows categories with picks, plus essential ones still empty.
    const layers = LAYERS.map((l, i) => ({ ...l, color: LAYER_COLORS[i],
      cats: l.cats.filter((cid) => picked(cid).length || isEssential(catById[cid], stack)) })).filter((l) => l.cats.length);
    const rowsFor = (l) => Math.ceil(l.cats.length / 4);
    const H = PAD * 2 + 120 + layers.reduce((h, l) => h + rowsFor(l) * (BOX_H + GAP) + 22, 0) + 40;
    const SCALE = 2; // draw at 2x so the PNG and PDF stay sharp when zoomed or printed
    const cv = document.createElement("canvas"); cv.width = W * SCALE; cv.height = H * SCALE;
    const g = cv.getContext("2d"); g.scale(SCALE, SCALE);
    const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif';
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
    // Title block
    const essentials = essentialList(stack);
    const covered = essentials.filter((c) => picked(c.id).length).length;
    g.fillStyle = "#161a23"; g.font = `700 40px ${FONT}`; g.fillText(ellipsis(g, title, W - PAD * 2 - 360), PAD, PAD + 36);
    g.fillStyle = "#5d6475"; g.font = `400 20px ${FONT}`;
    g.fillText(ellipsis(g, `Architecture overview · ${stack.size} tools · ${Math.round(covered / essentials.length * 100)}% AI launch ready (${covered} of ${essentials.length} essentials) · ${today()}${subtitle ? " · " + subtitle : ""}`, W - PAD * 2 - 340), PAD, PAD + 72);
    // readiness bar
    g.fillStyle = "#e3e6ee"; roundRect(g, W - PAD - 320, PAD + 14, 320, 14, 7); g.fill();
    g.fillStyle = "#0f9d58"; roundRect(g, W - PAD - 320, PAD + 14, Math.max(14, 320 * covered / essentials.length), 14, 7); g.fill();
    g.fillStyle = "#5d6475"; g.font = `600 15px ${FONT}`; g.textAlign = "right"; g.fillText("Launch readiness", W - PAD, PAD + 52); g.textAlign = "left";

    // Preload logos that are bundled with the app (remote favicons can't be drawn safely).
    const logoImgs = {};
    await Promise.all([...stack].map(async (id) => { const src = (window.AI_LOGOS || {})[id]; if (src) logoImgs[id] = await loadImg(src); }));

    let y = PAD + 120;
    const boxW = (W - PAD * 2 - LABEL_W - GAP * 3) / 4;
    for (const l of layers) {
      const rows = rowsFor(l), h = rows * (BOX_H + GAP) - GAP;
      // layer band
      g.fillStyle = l.color + "12"; roundRect(g, PAD, y - 8, W - PAD * 2, h + 16, 16); g.fill();
      g.fillStyle = l.color; roundRect(g, PAD, y - 8, 8, h + 16, 4); g.fill();
      g.font = `700 19px ${FONT}`; wrapText(g, l.name, PAD + 24, y + 22, LABEL_W - 36, 24);
      l.cats.forEach((cid, i) => {
        const c = catById[cid], x = PAD + LABEL_W + (i % 4) * (boxW + GAP), by = y + Math.floor(i / 4) * (BOX_H + GAP);
        const list = picked(cid);
        g.fillStyle = "#ffffff"; roundRect(g, x, by, boxW, BOX_H, 12); g.fill();
        g.lineWidth = 2; g.strokeStyle = list.length ? l.color : "#c9ced8";
        g.setLineDash(list.length ? [] : [7, 6]); roundRect(g, x, by, boxW, BOX_H, 12); g.stroke(); g.setLineDash([]);
        g.fillStyle = "#5d6475"; g.font = `600 14px ${FONT}`; g.fillText(ellipsis(g, c.name, boxW - 28), x + 14, by + 24);
        if (!list.length) { g.fillStyle = "#d97706"; g.font = `italic 500 16px ${FONT}`; g.fillText("No solution selected", x + 14, by + 66); return; }
        list.slice(0, 3).forEach((t, k) => {
          const tx = x + 14, ty = by + 38 + k * 26;
          drawLogo(g, t, logoImgs[t.id], tx, ty, 20);
          g.fillStyle = "#161a23"; g.font = `600 16px ${FONT}`; g.fillText(ellipsis(g, t.name, boxW - 60), tx + 28, ty + 16);
        });
        if (list.length > 3) { g.fillStyle = "#5d6475"; g.font = `500 13px ${FONT}`; g.fillText(`+${list.length - 3} more`, x + boxW - 70, by + 24); }
      });
      y += h + GAP + 22;
    }
    g.fillStyle = "#9aa0ad"; g.font = `400 14px ${FONT}`;
    g.fillText("Dashed boxes are launch-essential categories with no tool chosen yet. Made with StackHaven.", PAD, H - PAD + 10);
    return cv;
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function ellipsis(g, s, max) { if (g.measureText(s).width <= max) return s; while (s.length > 1 && g.measureText(s + "…").width > max) s = s.slice(0, -1); return s + "…"; }
  function wrapText(g, s, x, y, max, lh) { let line = ""; for (const w of s.split(" ")) { const t = line ? line + " " + w : w; if (g.measureText(t).width > max && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; } g.fillText(line, x, y); }
  function drawLogo(g, t, img, x, y, s) {
    g.fillStyle = "#ffffff"; roundRect(g, x, y, s, s, 5); g.fill();
    if (img) { g.drawImage(img, x + 1, y + 1, s - 2, s - 2); return; }
    g.fillStyle = `hsl(${hue(t.name)} 55% 45%)`; roundRect(g, x, y, s, s, 5); g.fill();
    g.fillStyle = "#fff"; g.font = `700 ${Math.round(s * 0.45)}px sans-serif`; g.textAlign = "center"; g.fillText(initials(t.name), x + s / 2, y + s * 0.68); g.textAlign = "left";
  }

  // A PDF with one page per canvas, each holding the picture as a JPEG; small enough to need no library.
  function canvasToPdf(canvases) {
    const list = Array.isArray(canvases) ? canvases : [canvases];
    const enc = new TextEncoder(), parts = [], offsets = [];
    let len = 0;
    const push = (s) => { const b = typeof s === "string" ? enc.encode(s) : s; parts.push(b); len += b.length; };
    const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };
    const n = list.length, pageIds = list.map((_, i) => 3 + i * 3);
    push("%PDF-1.4\n");
    obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
    obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] /Count ${n} >>`));
    list.forEach((cv, i) => {
      const jpg = atob(cv.toDataURL("image/jpeg", 0.92).split(",")[1]);
      const bin = new Uint8Array(jpg.length); for (let k = 0; k < jpg.length; k++) bin[k] = jpg.charCodeAt(k);
      const pw = 842, ph = Math.round(842 * cv.height / cv.width); // A4 width, height to fit
      const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`, id = pageIds[i];
      obj(id, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`));
      obj(id + 1, () => { push(`<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bin.length} >>\nstream\n`); push(bin); push("\nendstream"); });
      obj(id + 2, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    });
    const total = 3 + n * 3, xref = len;
    let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let k = 1; k < total; k++) table += String(offsets[k]).padStart(10, "0") + " 00000 n \n";
    push(table);
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: "application/pdf" });
  }

  let downloadsPromise = null;
  const getDownloads = () => (downloadsPromise ||= (window.claude && window.claude.use ? window.claude.use("downloads").catch(() => null) : Promise.resolve(null)));
  async function saveFile(blob, filename, btn) {
    const dl = await getDownloads();
    try {
      if (dl) { await dl.save({ filename, data: blob }); }
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
      btn.textContent = "Saved ✓";
    } catch (e) { btn.textContent = "Download didn't go through"; }
  }

  let lastCanvas = null;
  async function showInfographic() {
    view = null;
    open(`<h2>Stack architecture</h2><p class="muted">Drawing your stack…</p>`);
    lastCanvas = await drawInfographic(stack, activeMap().name);
    const url = lastCanvas.toDataURL("image/png");
    open(`<h2>Stack architecture</h2>
      <img class="infographic" src="${url}" alt="Architecture overview of my AI tool stack, layered from experience down to platform">
      <div class="actions">
        <button class="btn primary" data-act="dl-png">Download PNG</button>
        <button class="btn" data-act="dl-pdf">Download PDF</button>
        <button class="btn ghost" data-act="back-stack">Back to my stack</button>
      </div>`);
  }

  $("#reviewed").textContent = D.reviewed;
  loadMaps(); activeId = defaultMap().id; persist(); useActive(); applyTheme();
  renderNav();
  render();
  showStack(); // always open on the default stack
  setTimeout(() => autoRefresh(false), 3000); setInterval(() => autoRefresh(false), 60 * 60 * 1000);
  if (cloud.configured) cloud.init(onAuth).catch((e) => { syncErr = e.message; setSync("error", e.message); });
})();
