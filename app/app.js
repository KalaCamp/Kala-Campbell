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
  try { stack = new Set(JSON.parse(localStorage.getItem(STORE) || "[]").filter((id) => toolById[id])); } catch (e) { /* storage unavailable */ }
  let compare = [];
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
        const tag = c.essential ? `<span class="tag ${mine.length ? "ok" : ""}">${mine.length ? "✓ Covered" : "Launch essential"}</span>` : "";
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
      <div class="callout"><strong>Why this category matters:</strong> ${esc(c.why)}${c.essential ? " Most products need this covered before a public launch." : ""}</div>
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
    const essentials = D.categories.filter((c) => c.essential);
    const covered = essentials.filter((c) => tools.some((t) => t.cat === c.id && stack.has(t.id)));
    const pct = Math.round((covered.length / essentials.length) * 100);
    const chip = (t) => `<span class="stack-tool">${logo(t)}${esc(t.name)}</span>`;
    const rows = D.categories.map((c) => {
      const picked = tools.filter((t) => t.cat === c.id && stack.has(t.id));
      if (!picked.length && !c.essential) return "";
      return `<li><span class="cat-name">${esc(c.name)}</span><span class="tools">${picked.length ? picked.map(chip).join("") : `<span class="missing">Not chosen yet · <a href="#cat-${c.id}" data-act="goto">browse</a></span>`}</span></li>`;
    }).join("");
    open(`<h2>My stack</h2>
      <p>Launch readiness: <strong>${covered.length} of ${essentials.length}</strong> essential categories covered.</p>
      <div class="meter"><div style="width:${pct}%"></div></div>
      <ul class="stack-list">${rows}</ul>
      <div class="actions">
        <button class="btn" data-act="copy">Copy as text</button>
        ${stack.size ? `<button class="btn ghost" data-act="clearstack">Clear stack</button>` : ""}
      </div>
      <p class="why" style="color:var(--muted);font-size:12px">Saved in this browser only.</p>`);
  }

  function stackText() {
    const lines = ["My AI tool stack", ""];
    for (const c of D.categories) {
      const picked = tools.filter((t) => t.cat === c.id && stack.has(t.id));
      if (picked.length) lines.push(`${c.name}: ${picked.map((t) => `${t.name} (${t.url})`).join(", ")}`);
      else if (c.essential) lines.push(`${c.name}: (not chosen yet)`);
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

  // ---- Events ----
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act], [data-open]");
    if (!el) return;
    if (el.dataset.open) {
      if (e.shiftKey || e.metaKey) { toggleCompare(el.dataset.open); render(); return; }
      showTool(el.dataset.open); return;
    }
    const id = el.dataset.id;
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
      case "clearstack": stack.clear(); saveStack(); render(); showStack(); break;
      case "goto": dlg.close(); activeGroup = "all"; $("#essentials").checked = false; $("#search").value = ""; renderNav(); render(); break;
    }
  });
  $("#search").addEventListener("input", render);
  $("#groupSelect").addEventListener("change", (e) => { activeGroup = e.target.value; render(); window.scrollTo(0, 0); });
  $("#essentials").addEventListener("change", render);
  $("#stackBtn").addEventListener("click", showStack);
  $("#compareBtn").addEventListener("click", showCompare);
  $("#clearCompare").addEventListener("click", () => { compare = []; render(); });
  $("#dlgClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  $("#reviewed").textContent = D.reviewed;
  renderNav();
  render();
})();
