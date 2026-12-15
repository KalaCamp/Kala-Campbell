// Supabase sign-in and sync for AI Tool Map. The app works without it; this only adds accounts.
(function () {
  "use strict";
  const cfg = window.AI_MAP_CONFIG || {};
  const configured = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  let sb = null, user = null, channel = null;

  const toRow = (m, uid) => ({ id: m.id, user_id: uid, name: m.name, tools: m.tools, is_default: !!m.isDefault, brief: m.brief || "",
    created_at: m.created, updated_at: m.updated, deleted_at: m.deleted ? m.updated : null });
  const fromRow = (r) => ({ id: r.id, name: r.name, tools: r.tools || [], isDefault: r.is_default, brief: r.brief || "", created: r.created_at,
    updated: r.updated_at, deleted: !!r.deleted_at });
  const profFrom = (r) => r && ({ name: r.name, company: r.company, role: r.role, industry: r.industry, theme: r.theme, photo: r.photo || "", refresh: r.refresh || "manual", skills: r.skills || {}, updated: r.updated_at });

  function loadLib() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = "vendor/supabase.js";
      s.onload = res; s.onerror = () => rej(new Error("Couldn't load the sign-in library"));
      document.head.appendChild(s);
    });
  }
  const must = ({ data, error }) => { if (error) throw error; return data; };

  window.AIMapCloud = {
    configured,
    get user() { return user; },
    async init(onAuth) {
      if (!configured) return;
      await loadLib();
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
      const { data } = await sb.auth.getSession();
      user = data.session ? data.session.user : null;
      onAuth(user, "INITIAL");
      sb.auth.onAuthStateChange((event, session) => {
        const next = session ? session.user : null;
        if ((next && next.id) === (user && user.id) && event !== "SIGNED_IN") { user = next; return; }
        user = next; onAuth(user, event);
      });
    },
    signIn: async (email, password) => must(await sb.auth.signInWithPassword({ email, password })),
    signUp: async (email, password) => must(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })),
    sendLink: async (email) => must(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } })),
    resetPassword: async (email) => must(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })),
    updatePassword: async (password) => must(await sb.auth.updateUser({ password })),
    async signOut() { if (channel) { sb.removeChannel(channel); channel = null; } await sb.auth.signOut(); },
    async pull() {
      const [maps, prof] = await Promise.all([
        sb.from("stack_maps").select("*").eq("user_id", user.id),
        sb.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      ]);
      return { maps: must(maps).map(fromRow), profile: profFrom(must(prof)) };
    },
    async pushMaps(maps) {
      if (!maps.length) return;
      // Clear a replaced default first, so the one-default-per-user rule never blocks the upsert.
      const rows = maps.map((m) => toRow(m, user.id));
      const lose = rows.filter((r) => !r.is_default), keep = rows.filter((r) => r.is_default);
      if (lose.length) must(await sb.from("stack_maps").upsert(lose));
      if (keep.length) must(await sb.from("stack_maps").upsert(keep));
    },
    async pushProfile(p) {
      must(await sb.from("profiles").upsert({ id: user.id, name: p.name, company: p.company, role: p.role, industry: p.industry,
        theme: p.theme, photo: p.photo || null, refresh: p.refresh || "manual", skills: p.skills || {}, updated_at: p.updated || new Date().toISOString() }));
    },
    // The Claude stack advisor, run by the stack-advisor Edge Function (signed-in users only).
    async askAdvisor(messages) {
      const { data, error } = await sb.functions.invoke("stack-advisor", { body: { messages } });
      if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch (e) { /* keep message */ } throw new Error(msg); }
      return data.result;
    },
    async deleteAccount() { must(await sb.rpc("delete_my_account")); await sb.auth.signOut(); },
    subscribe(onChange) {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel("sync-" + user.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "stack_maps", filter: "user_id=eq." + user.id }, (p) => p.new && p.new.id && onChange({ map: fromRow(p.new) }))
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: "id=eq." + user.id }, (p) => p.new && p.new.id && onChange({ profile: profFrom(p.new) }))
        .subscribe();
    },
  };
})();
