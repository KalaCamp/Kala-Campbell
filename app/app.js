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
  const today = () => { const d = new Date(); return [d.getDate(), d.getMonth() + 1, d.getFullYear() % 100].map((n) => String(n).padStart(2, "0")).join("/"); };
  // Returns {figure, date, url, checked} or {figure: null, checked}.
  function getStat(id) {
    if (refreshed[id]) return refreshed[id];
    const s = (D.stats || {})[id];
    return s ? { figure: s[0], date: s[1], url: s[2], checked: D.statsChecked } : { figure: null, checked: D.statsChecked };
  }
  const refreshing = new Set();
  const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) ? u : "");
  // One line under each description: the published figure and its date, or that none was found, plus a refresh icon.
  function statLine(t) {
    const s = getStat(t.id), busy = refreshing.has(t.id);
    const text = s.figure
      ? `<span class="stat">Usage: ${esc(s.figure)} · ${esc(s.date || "date unknown")}</span>`
      : `<span class="stat none-stat">Usage: no public figure</span>`;
    return `<span class="stat-line">${text}<span class="checked">Last checked ${esc(s.checked)}</span></span>`;
  }
  function refreshBtn(t) {
    const s = getStat(t.id), busy = refreshing.has(t.id);
    return `<button class="refresh ${busy ? "spin" : ""}" data-act="refresh" data-id="${esc(t.id)}" title="Check for the latest figure${s.checked ? " (last checked " + esc(s.checked) + ")" : ""}" aria-label="Refresh usage figure for ${esc(t.name)}" ${busy ? "disabled" : ""}>↻</button>`;
  }

  // Refresh: ask Claude (with web search) for the newest published figure when the page can;
  // otherwise open a news search so the viewer can check for themselves.
  let samplePromise = null;
  const getSample = () => (samplePromise ||= (window.claude && window.claude.use ? window.claude.use("sample").catch(() => null) : Promise.resolve(null)));
  async function refreshStat(id) {
    const t = toolById[id];
    const sample = await getSample();
    let canSearch = false;
    if (sample) { try { canSearch = !!(await sample.limits()).webSearch; } catch (e) { canSearch = false; } }
    if (!canSearch) {
      window.open("https://www.google.com/search?tbm=nws&q=" + encodeURIComponent(`"${t.name}" users OR "annual recurring revenue" OR "active users"`), "_blank", "noopener");
      return;
    }
    refreshing.add(id); render(); rerenderDialog(id);
    try {
      const cur = getStat(id);
      const prompt = `Find the most recent usage figure that ${t.name} (${t.domain}; ${t.desc}) or a reputable news outlet has published: Prefer the total number of users (active users, customers or developers); only if no user count exists, give another figure such as annual recurring revenue. ` +
        `Today is ${today()} (DD/MM/YY). The figure we have now is: ${cur.figure ? cur.figure + ", published " + cur.date : "none"}. ` +
        `Only use a figure you found in a source; never estimate. Reply with JSON only: {"figure": short figure like "5M weekly active users" or null if none was published, "date": publication date as DD/MM/YY or null, "url": the https source URL or null}.`;
      const r = await sample.json(prompt, { webSearch: true });
      const figure = r && typeof r.figure === "string" && r.figure.trim() ? r.figure.trim().slice(0, 120) : null;
      const date = r && typeof r.date === "string" && /^\d{2}\/\d{2}\/\d{2}$/.test(r.date.trim()) ? r.date.trim() : null;
      const url = safeUrl(r && r.url);
      // Keep the existing figure if the search found nothing newer to show.
      refreshed[id] = figure && url ? { figure, date, url, checked: today() } : { ...cur, checked: today() };
      try { localStorage.setItem(STATS_STORE, JSON.stringify(refreshed)); } catch (e) { /* storage unavailable */ }
    } catch (e) {
      alertLine(id, e && e.code === "rate_limited" ? "Too many refreshes, try again in a minute" : "Couldn't refresh right now");
    } finally {
      refreshing.delete(id); render(); rerenderDialog(id);
    }
  }
  const notes = {};
  function alertLine(id, msg) { notes[id] = msg; setTimeout(() => { delete notes[id]; render(); }, 5000); }
  let openToolId = null;
  function rerenderDialog(id) { if (dlg.open && openToolId === id) showTool(id); }

  // ---- State ----
  const STORE = "ai-tool-map-stack-v1";
  let stack = new Set();
  // Tools that moved category keep their place in saved stacks.
  const MOVED = { "security:lakera": "guardrails:lakera", "security:promptfoo": "evals:promptfoo", "security:hiddenlayer": "guardrails:hiddenlayer",
    "security:palo-alto-prisma-airs": "guardrails:palo-alto-prisma-airs", "observe:langsmith": "evals:langsmith", "observe:langfuse": "evals:langfuse",
    "observe:braintrust": "evals:braintrust", "observe:arize": "evals:arize", "observe:weights-biases": "evals:weights-biases", "observe:galileo": "evals:galileo" };
  try { stack = new Set(JSON.parse(localStorage.getItem(STORE) || "[]").map((id) => MOVED[id] || id).filter((id) => toolById[id])); } catch (e) { /* storage unavailable */ }
  let compare = [];
  const currentStack = () => stack;
  // AI guardrails and evals become essential once the stack calls a model (a model API or agent framework is picked).
  const usesAI = (s = stack) => tools.some((t) => (t.cat === "models" || t.cat === "agents") && s.has(t.id));
  const isEssential = (c, s = stack) => c.essential === true || (c.essential === "ai" && usesAI(s));
  const essentialList = (s = stack) => D.categories.filter((c) => isEssential(c, s));
  let activeGroup = "all";
  const saveStack = () => { try { localStorage.setItem(STORE, JSON.stringify([...stack])); } catch (e) { /* storage unavailable */ } };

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

  const LIMIT = 5;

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
          <h3>${list.length > LIMIT && !q ? `<button class="chev ${open ? "open" : ""}" data-act="more" data-id="${c.id}" aria-expanded="${!!open}" aria-label="${open ? "Show top " + LIMIT : "Show all " + list.length}" title="${open ? "Collapse to top " + LIMIT : "Expand to all " + list.length}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : `<span class="chev-space"></span>`}<span class="cat-title">${esc(c.name)}</span></h3>${tag ? `<div class="badge-row">${tag}</div>` : ""}<p class="why">${esc(c.why)}</p>
          <hr class="keyline">
          <div class="using-box"><span class="label">What I'm using</span><div class="mine-list">${using}</div></div>
          <ol class="list">${visible.map((t) => row(t, all.indexOf(t) + 1)).join("")}</ol>${more}
        </section>`;
      }
      if (cats) html += `<section class="group"><h2>${esc(g.name)}</h2><p>${esc(g.blurb)}</p><div class="cats">${cats}</div></section>`;
    }
    $("#map").innerHTML = html;
    $("#empty").hidden = shown > 0;
    $("#stats").textContent = `Showing ${shown} of ${tools.length} tools across ${D.categories.length} categories. Lists rank by total users where published (highest first), then other published figures such as revenue, then the rest by estimated adoption.`;
    $("#stackCount").textContent = stack.size;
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
    openToolId = id;
    const t = toolById[id], c = catById[t.cat], g = groupById[c.group];
    const alts = tools.filter((x) => x.cat === t.cat && x.id !== t.id);
    open(`
      <div class="detail-head">${logo(t, "lg")}<div><h2>${esc(t.name)}</h2><div class="meta">${esc(c.name)} · ${esc(g.name)}</div></div></div>
      <p class="desc">${esc(t.desc)}</p>
      <p class="stat-detail">${(() => { const st = getStat(t.id); return st.figure
        ? `<strong>Usage:</strong> ${esc(st.figure)} <span class="muted">· published ${esc(st.date || "date unknown")}${safeUrl(st.url) ? ` · <a href="${esc(st.url)}" target="_blank" rel="noopener noreferrer">source ↗</a>` : ""} · checked ${esc(st.checked)}</span>`
        : `<strong>Usage:</strong> <span class="muted">no public figure found · checked ${esc(st.checked)}</span>`; })()}
        <button class="refresh ${refreshing.has(t.id) ? "spin" : ""}" data-act="refresh" data-id="${esc(t.id)}" title="Check for the latest figure" aria-label="Refresh usage figure" ${refreshing.has(t.id) ? "disabled" : ""}>↻</button></p>
      <div class="callout"><strong>Why this category matters:</strong> ${esc(c.why)}${c.essential === true ? " Most products need this covered before a public launch." : c.essential === "ai" ? " Essential before launch if your product calls an AI model." : ""}</div>
      <div class="actions">
        <a class="btn primary" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Visit ${esc(t.domain)} ↗</a>
        <button class="btn" data-act="stack" data-id="${esc(t.id)}">${stack.has(t.id) ? "Remove from my stack" : "+ Add to my stack"}</button>
        <button class="btn" data-act="compare" data-id="${esc(t.id)}">${compare.includes(t.id) ? "Remove from compare" : "+ Compare"}</button>
      </div>
      ${alts.length ? `<div class="alts"><h4>Alternatives in ${esc(c.name)}</h4><div class="logos">${alts.map(tile).join("")}</div></div>` : ""}`);
  }

  function showCompare() {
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
    const essentials = essentialList();
    const covered = essentials.filter((c) => tools.some((t) => t.cat === c.id && stack.has(t.id)));
    const pct = Math.round((covered.length / essentials.length) * 100);
    const chip = (t) => `<span class="stack-tool">${logo(t)}${esc(t.name)}</span>`;
    const rows = D.categories.map((c) => {
      const picked = tools.filter((t) => t.cat === c.id && stack.has(t.id));
      if (!picked.length && !isEssential(c)) return "";
      return `<li><span class="cat-name">${esc(c.name)}</span><span class="tools">${picked.length ? picked.map(chip).join("") : `<span class="missing">Not chosen yet · <a href="#cat-${c.id}" data-act="goto">browse</a></span>`}</span></li>`;
    }).join("");
    open(`<h2>My stack</h2>
      ${stackSaveBar()}
      <p>Launch readiness: <strong>${covered.length} of ${essentials.length}</strong> essential categories covered.${usesAI() ? " Includes AI guardrails and evals, because your stack calls an AI model." : ""}</p>
      <div class="meter"><div style="width:${pct}%"></div></div>
      <ul class="stack-list">${rows}</ul>
      <div class="actions end">
        <button class="btn soft" data-act="copy">Copy as text</button>
        ${stack.size ? `<button class="btn ghost soft" data-act="clearstack">Clear stack</button>` : ""}
        <button class="btn primary" data-act="infographic">Infographic</button>
      </div>
      <p class="why" style="color:var(--muted);font-size:12px">Saved in this browser only. Your saved Stack Maps are in the <button class="linkish inline" data-act="dash-back">Dashboard</button>.</p>`);
  }

  function stackText(s = stack, title = "My AI tool stack") {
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

  // ---- Account: profile and the Stack Map archive (kept in this browser) ----
  const PROFILE_STORE = "ai-tool-map-profile-v1", MAPS_STORE = "ai-tool-map-maps-v1", EDIT_STORE = "ai-tool-map-editing-v1";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  let profile = { name: "", email: "", company: "", role: "", industry: "", theme: "system", ...load(PROFILE_STORE, {}) };
  let maps = (load(MAPS_STORE, []) || []).map((m) => ({ ...m, tools: m.tools.map((id) => MOVED[id] || id).filter((id) => toolById[id]) }));
  let editingId = load(EDIT_STORE, null);
  if (editingId && !maps.some((m) => m.id === editingId)) editingId = null;
  let dashTab = "maps", pending = null, renamingId = null, confirmDelete = null, viewing = null;
  const saveMaps = () => keep(MAPS_STORE, maps);
  const setEditing = (id) => { editingId = id; keep(EDIT_STORE, id); };
  const ddmmyy = (iso) => { const d = new Date(iso); return [d.getDate(), d.getMonth() + 1, d.getFullYear() % 100].map((n) => String(n).padStart(2, "0")).join("/"); };
  const fileSlug = (s) => slug(s) || "stack-map";
  const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  const MY_STACK = "current"; // the live stack, always first in the archive
  const mapById = (id) => id === MY_STACK ? { id: MY_STACK, name: "My Stack", tools: [...stack], updated: null } : maps.find((m) => m.id === id);
  const readiness = (s) => { const e = essentialList(s); return { covered: e.filter((c) => tools.some((t) => t.cat === c.id && s.has(t.id))).length, total: e.length }; };
  const editing = () => maps.find((m) => m.id === editingId) || null;
  const unsaved = () => stack.size > 0 && !maps.some((m) => sameSet(new Set(m.tools), stack));

  function applyProfile() {
    const n = profile.name.trim();
    $("#avatar").textContent = n ? initials(n) : "?";
    $("#avatar").style.background = n ? `hsl(${hue(n)} 55% 45%)` : "";
    if (profile.theme === "light" || profile.theme === "dark") document.documentElement.dataset.theme = profile.theme;
    else delete document.documentElement.dataset.theme;
  }

  function newMap(name, ids) {
    const now = new Date().toISOString();
    const m = { id: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.trim() || "Untitled stack map", tools: [...ids], created: now, updated: now };
    maps.unshift(m); saveMaps(); return m;
  }
  function uniqueName(base) {
    let n = base, i = 2;
    while (maps.some((m) => m.name.toLowerCase() === n.toLowerCase())) n = `${base} (${i++})`;
    return n;
  }

  function mapCard(m) {
    const s = new Set(m.tools), r = readiness(s), isLive = m.id === MY_STACK, isEdit = m.id === editingId;
    const logos = m.tools.slice(0, 8).map((id) => logo(toolById[id])).join("") + (m.tools.length > 8 ? `<span class="more-count">+${m.tools.length - 8}</span>` : "");
    const title = renamingId === m.id
      ? `<form class="rename" data-form="rename" data-id="${esc(m.id)}"><input name="name" value="${esc(m.name)}" maxlength="80" aria-label="Stack map name" required autofocus><button class="btn primary sm">Save</button><button type="button" class="btn ghost sm" data-act="map-rename-cancel">Cancel</button></form>`
      : `<h3><button class="linkish" data-act="map-view" data-id="${esc(m.id)}">${esc(m.name)}</button>${isLive ? `<span class="tag ok">Default</span>` : ""}${isEdit ? `<span class="tag">Editing</span>` : ""}</h3>`;
    const meta = isLive ? `Live · updates as you mark tools` : `Saved ${ddmmyy(m.updated)}${m.created !== m.updated ? ` · created ${ddmmyy(m.created)}` : ""}`;
    const del = confirmDelete === m.id
      ? `<span class="confirm">Delete “${esc(m.name)}”? This can't be undone. <button class="btn danger sm" data-act="map-delete-yes" data-id="${esc(m.id)}">Delete</button><button class="btn ghost sm" data-act="map-delete-no">Keep</button></span>`
      : "";
    return `<article class="map-card ${isEdit ? "editing" : ""}">
      ${title}
      <p class="map-meta">${meta} · ${m.tools.length} tool${m.tools.length === 1 ? "" : "s"} · ${r.covered} of ${r.total} launch essentials</p>
      <div class="meter sm"><div style="width:${r.total ? Math.round(r.covered / r.total * 100) : 0}%"></div></div>
      <div class="map-logos">${logos || `<span class="muted">No tools marked yet</span>`}</div>
      ${del || `<div class="map-actions">
        <button class="btn soft sm" data-act="map-edit" data-id="${esc(m.id)}">Edit</button>
        ${isLive ? `<button class="btn soft sm" data-act="map-save-copy" ${m.tools.length ? "" : "disabled"}>Save as new map</button>`
                 : `<button class="btn soft sm" data-act="map-rename" data-id="${esc(m.id)}">Rename</button>`}
        <button class="btn soft sm" data-act="map-download" data-id="${esc(m.id)}" ${m.tools.length ? "" : "disabled"}>Download</button>
        ${isLive ? "" : `<button class="btn ghost soft sm" data-act="map-delete" data-id="${esc(m.id)}">Delete</button>`}
      </div>`}
    </article>`;
  }

  function showDashboard(tab) {
    if (tab) dashTab = tab;
    viewing = null;
    const hello = profile.name.trim() ? `Hi, ${esc(profile.name.trim().split(/\s+/)[0])}` : "Dashboard";
    const tabs = `<div class="tabs" role="tablist">
      <button role="tab" class="tab ${dashTab === "maps" ? "on" : ""}" aria-selected="${dashTab === "maps"}" data-act="dash-tab" data-id="maps">Stack Map archive <span class="pill">${maps.length + 1}</span></button>
      <button role="tab" class="tab ${dashTab === "profile" ? "on" : ""}" aria-selected="${dashTab === "profile"}" data-act="dash-tab" data-id="profile">Profile settings</button></div>`;
    let body;
    if (dashTab === "profile") {
      const inds = D.categories.filter((c) => c.group === "industry");
      body = `<form class="profile" data-form="profile">
        <div class="profile-head"><span class="avatar lg" style="${profile.name.trim() ? `background:hsl(${hue(profile.name.trim())} 55% 45%)` : ""}">${profile.name.trim() ? esc(initials(profile.name.trim())) : "?"}</span>
          <div><strong>${esc(profile.name.trim() || "Your profile")}</strong><div class="muted">${esc([profile.role, profile.company].filter(Boolean).join(" · ") || "Add your details below")}</div></div></div>
        <label>Name<input name="name" value="${esc(profile.name)}" maxlength="80" autocomplete="name"></label>
        <label>Email<input name="email" type="email" value="${esc(profile.email)}" maxlength="120" autocomplete="email"></label>
        <label>Company<input name="company" value="${esc(profile.company)}" maxlength="80" autocomplete="organization"></label>
        <label>Role<input name="role" value="${esc(profile.role)}" maxlength="80" autocomplete="organization-title"></label>
        <label>Industry focus<select name="industry"><option value="">Any industry</option>${inds.map((c) => `<option value="${c.id}" ${profile.industry === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label>Theme<select name="theme">${[["system", "Match my device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<option value="${v}" ${profile.theme === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <div class="actions end full"><span class="saved-note" id="profileSaved"></span><button class="btn primary">Save profile</button></div>
      </form>
      <div class="data-box">
        <h4>Your data</h4>
        <p class="muted">Your profile and Stack Maps are saved in this browser only. Export a backup to move them to another browser or device.</p>
        <div class="actions">
          <button class="btn soft sm" data-act="data-export">Export backup (.json)</button>
          <label class="btn soft sm file-btn">Import backup<input type="file" accept="application/json,.json" data-act-change="data-import" hidden></label>
          ${confirmDelete === "__all" ? `<span class="confirm">Erase your profile and all saved maps from this browser? <button class="btn danger sm" data-act="data-erase-yes">Erase</button><button class="btn ghost sm" data-act="map-delete-no">Keep</button></span>`
            : `<button class="btn ghost soft sm" data-act="data-erase">Erase all my data</button>`}
        </div>
        <p class="muted small" id="dataNote"></p>
      </div>`;
    } else {
      const prompt = pending ? `<div class="callout">“My Stack” has tools that aren't saved in any map. Opening “${esc(mapById(pending).name)}” will replace them.
        <div class="actions"><button class="btn primary sm" data-act="map-edit-save" data-id="${esc(pending)}">Save My Stack as a map, then open</button><button class="btn soft sm" data-act="map-edit-force" data-id="${esc(pending)}">Replace without saving</button><button class="btn ghost sm" data-act="map-edit-cancel">Cancel</button></div></div>` : "";
      body = `${prompt}<div class="map-grid">${[mapById(MY_STACK), ...maps].map(mapCard).join("")}</div>
        <p class="muted small">Edit loads a map into My Stack, where you can change tools on the main page, then save the changes from My stack.</p>`;
    }
    open(`<h2>${hello}</h2>${tabs}${body}`);
    const f = $("#dlgBody .rename input"); if (f) { f.focus(); f.select(); }
  }

  // Opening a saved map for editing loads it into My Stack.
  function editMap(id, force) {
    if (id === MY_STACK) { pending = null; dlg.close(); showStack(); return; }
    const m = mapById(id); if (!m) return;
    if (!force && unsaved() && !sameSet(new Set(m.tools), stack)) { pending = id; showDashboard("maps"); return; }
    pending = null;
    stack = new Set(m.tools); saveStack(); setEditing(m.id); render(); showStack();
  }

  async function mapCanvases(m) {
    const s = new Set(m.tools), by = profile.name.trim() ? `by ${profile.name.trim()}${profile.company ? ", " + profile.company : ""}` : "";
    return [drawListCanvas(m, s, by), await drawInfographic(s, m.name, by)];
  }

  async function showMap(id) {
    const m = mapById(id); if (!m) return;
    viewing = id;
    open(`<h2>${esc(m.name)}</h2><p class="muted">Drawing the list and infographic…</p>`);
    const [list, info] = await mapCanvases(m);
    if (viewing !== id) return;
    lastCanvas = info; lastMap = { m, list, info };
    open(`<h2>${esc(m.name)}</h2>
      <p class="muted">${m.updated ? "Saved " + ddmmyy(m.updated) : "Live · My Stack"} · ${m.tools.length} tools</p>
      <div class="map-preview"><img class="infographic" src="${list.toDataURL("image/png")}" alt="Tool list for ${esc(m.name)}"><img class="infographic" src="${info.toDataURL("image/png")}" alt="Architecture infographic for ${esc(m.name)}"></div>
      <div class="actions end">
        <button class="btn ghost" data-act="dash-back">Back to dashboard</button>
        <button class="btn soft" data-act="map-edit" data-id="${esc(id)}">Edit</button>
        <button class="btn soft" data-act="mapdl-txt">List (.txt)</button>
        <button class="btn soft" data-act="mapdl-png">Infographic (.png)</button>
        <button class="btn primary" data-act="mapdl-pdf">Download PDF (list + infographic)</button>
      </div>`);
  }
  let lastMap = null;
  async function downloadMap(id, btn) {
    const m = mapById(id); if (!m) return;
    btn.textContent = "Preparing…";
    const [list, info] = await mapCanvases(m);
    saveFile(canvasToPdf([list, info]), `${fileSlug(m.name)}.pdf`, btn);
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
    g.fillText(ellipsis(g, `Tool list · ${s.size} tools · ${r.covered} of ${r.total} launch essentials covered · ${today()}${by ? " · " + by : ""}`, W - PAD * 2), PAD, PAD + 72);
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
    g.fillText("Orange rows are launch-essential categories with no tool chosen yet. Made with AI Tool Map.", PAD, H - PAD + 10);
    return cv;
  }

  document.addEventListener("submit", (e) => {
    const f = e.target.closest("[data-form]"); if (!f) return;
    e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    if (f.dataset.form === "profile") {
      profile = { ...profile, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v).trim()])) };
      keep(PROFILE_STORE, profile); applyProfile(); showDashboard("profile");
      const n = $("#profileSaved"); if (n) n.textContent = "Saved ✓";
    } else if (f.dataset.form === "rename") {
      const m = maps.find((x) => x.id === f.dataset.id);
      if (m && data.name.trim()) { m.name = data.name.trim(); m.updated = new Date().toISOString(); saveMaps(); }
      renamingId = null; showDashboard("maps");
    } else if (f.dataset.form === "savemap") {
      const m = newMap(data.name, stack); setEditing(m.id); showStack();
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.dataset.actChange !== "data-import" || !e.target.files[0]) return;
    e.target.files[0].text().then((txt) => {
      const d = JSON.parse(txt);
      if (!d || d.app !== "ai-tool-map" || !Array.isArray(d.maps)) throw new Error("not a backup");
      const known = new Set(maps.map((m) => m.id));
      const added = d.maps.filter((m) => m && m.id && !known.has(m.id) && Array.isArray(m.tools))
        .map((m) => ({ id: m.id, name: String(m.name || "Imported map").slice(0, 80), tools: m.tools.map((id) => MOVED[id] || id).filter((id) => toolById[id]), created: m.created || new Date().toISOString(), updated: m.updated || new Date().toISOString() }));
      maps = [...added, ...maps]; saveMaps();
      if (d.profile && typeof d.profile === "object") { profile = { ...profile, ...d.profile }; keep(PROFILE_STORE, profile); applyProfile(); }
      showDashboard("profile"); $("#dataNote").textContent = `Imported ${added.length} map${added.length === 1 ? "" : "s"} and your profile.`;
    }).catch(() => { const n = $("#dataNote"); if (n) n.textContent = "That file isn't an AI Tool Map backup."; });
  });

  function handleAccountAct(act, id, el) {
    switch (act) {
      case "dash-tab": confirmDelete = null; showDashboard(id); return true;
      case "dash-back": showDashboard("maps"); return true;
      case "map-view": showMap(id); return true;
      case "map-edit": editMap(id, false); return true;
      case "map-edit-force": editMap(id, true); return true;
      case "map-edit-save": newMap(uniqueName("My Stack " + today()), stack); editMap(id, true); return true;
      case "map-edit-cancel": pending = null; showDashboard("maps"); return true;
      case "map-rename": renamingId = id; confirmDelete = null; showDashboard("maps"); return true;
      case "map-rename-cancel": renamingId = null; showDashboard("maps"); return true;
      case "map-save-copy": newMap(uniqueName("My Stack " + today()), stack); showDashboard("maps"); return true;
      case "map-download": downloadMap(id, el); return true;
      case "map-delete": confirmDelete = id; renamingId = null; showDashboard("maps"); return true;
      case "map-delete-no": confirmDelete = null; showDashboard(); return true;
      case "map-delete-yes": maps = maps.filter((m) => m.id !== id); saveMaps(); if (editingId === id) setEditing(null); confirmDelete = null; showDashboard("maps"); return true;
      case "mapdl-pdf": if (lastMap) saveFile(canvasToPdf([lastMap.list, lastMap.info]), `${fileSlug(lastMap.m.name)}.pdf`, el); return true;
      case "mapdl-png": if (lastMap) lastMap.info.toBlob((b) => saveFile(b, `${fileSlug(lastMap.m.name)}-infographic.png`, el), "image/png"); return true;
      case "mapdl-txt": if (lastMap) saveFile(new Blob([stackText(new Set(lastMap.m.tools), lastMap.m.name)], { type: "text/plain" }), `${fileSlug(lastMap.m.name)}-list.txt`, el); return true;
      case "map-save-changes": { const m = editing(); if (m) { m.tools = [...stack]; m.updated = new Date().toISOString(); saveMaps(); } showStack(); return true; }
      case "map-stop-editing": setEditing(null); showStack(); return true;
      case "data-export": saveFile(new Blob([JSON.stringify({ app: "ai-tool-map", exported: new Date().toISOString(), profile, maps, myStack: [...stack] }, null, 2)], { type: "application/json" }), "ai-tool-map-backup.json", el); return true;
      case "data-erase": confirmDelete = "__all"; showDashboard("profile"); return true;
      case "data-erase-yes":
        profile = { name: "", email: "", company: "", role: "", industry: "", theme: "system" }; maps = []; confirmDelete = null;
        [PROFILE_STORE, MAPS_STORE, EDIT_STORE].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } });
        editingId = null; applyProfile(); showDashboard("profile"); return true;
    }
    return false;
  }

  // The save bar shown in My stack: save the live stack as a map, or save changes to the map being edited.
  function stackSaveBar() {
    const m = editing();
    if (m) {
      const dirty = !sameSet(new Set(m.tools), stack);
      return `<div class="save-bar"><span>Editing <strong>${esc(m.name)}</strong>${dirty ? " · unsaved changes" : " · saved"}</span>
        <span class="save-actions"><button class="btn primary sm" data-act="map-save-changes" ${dirty ? "" : "disabled"}>Save changes</button>
        <button class="btn soft sm" data-act="map-save-copy-stack">Save as new map</button>
        <button class="btn ghost sm" data-act="map-stop-editing">Done</button></span></div>`;
    }
    return `<form class="save-bar" data-form="savemap"><label for="mapName">Save to archive</label>
      <input id="mapName" name="name" placeholder="Name this Stack Map, e.g. Telehealth MVP" maxlength="80" required ${stack.size ? "" : "disabled"}>
      <button class="btn primary sm" ${stack.size ? "" : "disabled"}>Save</button></form>`;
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
      case "map-save-copy-stack": { const m = newMap(uniqueName((editing() ? editing().name : "My Stack") + " copy"), stack); setEditing(m.id); showStack(); break; }
      case "goto": dlg.close(); activeGroup = "all"; $("#essentials").checked = false; $("#search").value = ""; renderNav(); render(); break;
    }
  });
  $("#search").addEventListener("input", render);
  $("#groupSelect").addEventListener("change", (e) => { activeGroup = e.target.value; render(); window.scrollTo(0, 0); });
  $("#essentials").addEventListener("change", render);
  $("#stackBtn").addEventListener("click", showStack);
  $("#dashBtn").addEventListener("click", () => { pending = null; renamingId = null; confirmDelete = null; showDashboard("maps"); });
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
    g.fillText(ellipsis(g, `Architecture overview · ${stack.size} tools · ${covered} of ${essentials.length} launch essentials covered · ${today()}${subtitle ? " · " + subtitle : ""}`, W - PAD * 2 - 340), PAD, PAD + 72);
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
    g.fillText("Dashed boxes are launch-essential categories with no tool chosen yet. Made with AI Tool Map.", PAD, H - PAD + 10);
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
    open(`<h2>Stack architecture</h2><p class="muted">Drawing your stack…</p>`);
    lastCanvas = await drawInfographic();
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
  applyProfile();
  renderNav();
  render();
})();
