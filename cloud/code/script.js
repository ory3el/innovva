/* =====================================================================
   Innovva Code — /cloud/code/script.js
   Repositórios privados, explorador de arquivos, editor (CodeMirror 6)
   e histórico de versões, tudo salvo no Supabase (PostgreSQL + RLS).

   Reaproveita do aCloud, sem duplicar:
     • supabaseClient / checkPausedAccount / registerNewSession  (/files/scripts/login.js)
     • showLoadingModal / hideLoadingModal                       (/files/scripts/loading.js)
     • preferências de tema em localStorage "cloudbox.prefs" + [data-theme]

   O código inteiro fica dentro de uma função para não colidir com as
   variáveis globais do login.js (userId, authBusy, ...).
   ===================================================================== */
(() => {
"use strict";

/* ===================== CONFIGURAÇÃO ===================== */
const BASE = "/cloud/code/";
const T = { repos: "code_repositories", files: "code_files", versions: "code_file_versions", stats: "code_repository_stats" };
const PLACEHOLDER = ".gitkeep";          // marca pastas vazias (escondido na interface)
const LIMITS = { fileBytes: 2097152, page: 1000, recentFiles: 8, recentDays: 30, versionsPage: 50, uploadFiles: 30 };
const TABS = ["code", "history", "settings"];

/* ===================== ESTADO ===================== */
const S = {
  user: null, theme: "auto", view: null,
  // painel
  repos: [], stats: new Map(), recentFiles: [], recentStale: false,
  reposLoaded: false, reposLoading: false, reposError: false, setupMissing: false, filter: "all", q: "",
  // repositório aberto
  repo: null, files: [], filesLoading: false, tree: null, dirSet: new Set(), pathSet: new Set(),
  expanded: new Set(), dir: "", fileQ: "", tab: "code", cur: null, wrap: false, saving: false, fullscreen: false, filesLoaded: false,
  // histórico
  hist: { items: [], loading: false, loaded: false, onlyCurrent: false, sel: null, more: false }
};
let sb = null, editor = null, viewer = null, lastUrl = location.pathname + location.search;

/* ===================== UTILITÁRIOS ===================== */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const mq = matchMedia("(prefers-color-scheme: dark)");
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, one, many) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
const fmtDate = d => new Date(d).toLocaleDateString("pt-BR");
const fmtDateTime = d => new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const fmtSize = b => b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " KB" : (b / 1048576).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " MB";
const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
function relTime(d) {
  const t = typeof d === "number" ? d : Date.parse(d);
  if (!t) return "";
  const diff = (t - Date.now()) / 1000, a = Math.abs(diff);
  if (a < 45) return "agora mesmo";
  if (a < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (a < 2592000) return rtf.format(Math.round(diff / 86400), "day");
  if (a < 31536000) return rtf.format(Math.round(diff / 2592000), "month");
  return rtf.format(Math.round(diff / 31536000), "year");
}
const byteLength = s => new TextEncoder().encode(s).length;
const isPlaceholder = p => p === PLACEHOLDER || p.endsWith("/" + PLACEHOLDER);
const parentOf = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
const baseName = p => p.slice(p.lastIndexOf("/") + 1);
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const nameCmp = (a, b) => a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });
const setBusy = (btn, busy, html) => { if (!btn) return; btn.disabled = busy; if (html != null) btn.innerHTML = html; };

/** "Meu App Incrível" → "meu-app-incrivel" (letras, números e hífens) */
const slugify = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");

/* ---------- linguagens: identificação pelo nome/extensão ---------- */
const LANG_LABELS = { plaintext: "Texto simples", html: "HTML", css: "CSS", javascript: "JavaScript", jsx: "JSX", typescript: "TypeScript", tsx: "TSX", json: "JSON", sql: "SQL", python: "Python", php: "PHP", java: "Java", c: "C", cpp: "C++", markdown: "Markdown", xml: "XML", yaml: "YAML", shell: "Shell" };
const EXT_LANG = {
  html: "html", htm: "html", xhtml: "html", css: "css", scss: "css", less: "css",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx", ts: "typescript", mts: "typescript", cts: "typescript", tsx: "tsx",
  json: "json", jsonc: "json", webmanifest: "json", sql: "sql", py: "python", pyw: "python", php: "php", java: "java",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp",
  md: "markdown", markdown: "markdown", mdx: "markdown", xml: "xml", svg: "xml", xsd: "xml", xsl: "xml", xslt: "xml", plist: "xml",
  yml: "yaml", yaml: "yaml", sh: "shell", bash: "shell", zsh: "shell", ksh: "shell", command: "shell"
};
const NAME_LANG = { dockerfile: "shell", makefile: "shell", ".bashrc": "shell", ".zshrc": "shell", ".profile": "shell", ".env": "shell" };
function detectLanguage(path) {
  const name = baseName(path).toLowerCase();
  if (NAME_LANG[name]) return NAME_LANG[name];
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (EXT_LANG[name.slice(dot + 1)] || "plaintext") : "plaintext";
}
const langLabel = id => LANG_LABELS[id] || "Texto simples";
const FILE_ICONS = {
  html: "fa-brands fa-html5", css: "fa-brands fa-css3-alt", javascript: "fa-brands fa-js", jsx: "fa-brands fa-js",
  python: "fa-brands fa-python", php: "fa-brands fa-php", java: "fa-brands fa-java", markdown: "fa-brands fa-markdown",
  shell: "fa-solid fa-terminal", sql: "fa-solid fa-database", plaintext: "fa-regular fa-file-lines"
};
const fileIcon = lang => FILE_ICONS[lang] || "fa-solid fa-file-code";

/* ---------- mensagens de erro do banco ---------- */
const isMissingSchema = e => !!e && (e.code === "PGRST205" || e.code === "42P01" || /schema cache|relation .* does not exist/i.test(e.message || ""));
function dbMessage(e, fallback) {
  const c = e?.code, m = e?.message || "";
  if (c === "23505") return /^(Já existe|Um dos)/.test(m) ? m : "Já existe um item com esse nome ou caminho.";
  if (c === "42501") return "Você não tem permissão para fazer isso.";
  if (c === "23514") return "Algum dado não é válido (formato do caminho ou tamanho acima de 2 MB).";
  if (c === "P0001" || c === "P0002") return m;
  if (/jwt|token/i.test(m) && /expired|invalid/i.test(m)) return "Sua sessão expirou. Entre novamente.";
  if (/failed to fetch|networkerror|load failed/i.test(m)) return "Sem conexão com o servidor. Verifique sua internet.";
  return fallback;
}

/* ===================== TOAST (também usado pelo login.js) ===================== */
function toast(msg, type = "ok") {
  const box = $("#toasts"); if (!box) return;
  const t = document.createElement("div");
  t.className = "toast " + (type || ""); t.textContent = msg; box.append(t);
  setTimeout(() => t.remove(), type === "err" ? 7000 : 4500);
}
window.toast = toast;

/* ===================== DIÁLOGOS ===================== */
/** Confirmação. Resolve "ok", "alt" (botão alternativo) ou null (cancelou). */
function askConfirm({ title, message, okText = "Confirmar", altText = "", danger = false, typeToConfirm = "" }) {
  return new Promise(resolve => {
    const dlg = $("#dlgConfirm"), ok = $("#cfOk"), alt = $("#cfAlt"), type = $("#cfType"); let result = null;
    $("#cfTitle").textContent = title; $("#cfMsg").textContent = message;
    ok.textContent = okText; ok.classList.toggle("danger", danger);
    alt.hidden = !altText; alt.textContent = altText;
    $("#cfTypeWrap").hidden = !typeToConfirm; type.value = "";
    if (typeToConfirm) $("#cfTypeLabel").innerHTML = `Digite <b>${esc(typeToConfirm)}</b> para confirmar`;
    ok.disabled = !!typeToConfirm;
    type.oninput = () => { ok.disabled = type.value.trim() !== typeToConfirm };
    ok.onclick = () => { result = "ok"; dlg.close() };
    alt.onclick = () => { result = "alt"; dlg.close() };
    $("#cfCancel").onclick = () => dlg.close();
    dlg.onclose = () => resolve(result);
    dlg.showModal();
    (typeToConfirm ? type : ok).focus();
  });
}

/** Pergunta de texto. Resolve a string digitada ou null. */
function askText({ title, label, value = "", hint = "", okText = "Criar", validate, selectName = false }) {
  return new Promise(resolve => {
    const dlg = $("#dlgPrompt"), input = $("#pmInput"), err = $("#pmErr"); let result = null;
    $("#pmTitle").textContent = title; $("#pmLabel").textContent = label; $("#pmHint").textContent = hint; $("#pmOk").textContent = okText;
    input.value = value; err.hidden = true; input.oninput = () => { err.hidden = true };
    $("#pmForm").onsubmit = e => {
      e.preventDefault();
      const msg = validate ? validate(input.value) : null;
      if (msg) { err.textContent = msg; err.hidden = false; input.focus(); return }
      result = input.value; dlg.close();
    };
    $("#pmCancel").onclick = () => dlg.close();
    dlg.onclose = () => resolve(result);
    dlg.showModal(); input.focus();
    if (selectName) { const s = value.lastIndexOf("/") + 1, d = value.lastIndexOf("."); input.setSelectionRange(s, d > s ? d : value.length) }
    else input.setSelectionRange(value.length, value.length);
  });
}

/** Fecha o diálogo ao clicar no fundo (só se o clique começou no fundo). */
function closeOnBackdrop(dlg) {
  let down = null;
  dlg.addEventListener("mousedown", e => { down = e.target });
  dlg.addEventListener("click", e => { if (e.target === dlg && down === dlg) dlg.close() });
}

/* ===================== TEMA (mesmas preferências do aCloud) ===================== */
function loadPrefs() { const p = store.get("cloudbox.prefs", {}) || {}; S.theme = ["light", "dark", "auto"].includes(p.theme) ? p.theme : "auto" }
function savePrefs() { const p = store.get("cloudbox.prefs", {}) || {}; store.set("cloudbox.prefs", { ...p, theme: S.theme }) } // preserva as demais chaves (ex.: mode)
function initializeTheme() {
  $$("[data-themeseg]").forEach(el => el.innerHTML = [["light", "☀️", "Claro"], ["dark", "🌙", "Escuro"], ["auto", "⚙️", "Automático"]]
    .map(([k, i, l]) => `<button data-tc="${k}" title="${l}" aria-label="${l}">${i}</button>`).join(""));
  mq.addEventListener("change", () => S.theme === "auto" && applyTheme());
  addEventListener("storage", e => { if (e.key === "cloudbox.prefs") { loadPrefs(); applyTheme() } });
  applyTheme();
}
function applyTheme() {
  document.documentElement.dataset.theme = S.theme === "dark" || (S.theme === "auto" && mq.matches) ? "dark" : "light";
  $$("[data-tc]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tc === S.theme));
}

/* ===================== AUTENTICAÇÃO (reaproveita o login.js) ===================== */
const hideLoading = () => { if (typeof hideLoadingModal === "function") hideLoadingModal() };
function showLogin() { $("#login").hidden = false; $("#app").hidden = true }

async function checkAuthentication() {
  const { data: { session }, error } = await sb.auth.getSession();
  if (error) { console.error("Erro ao recuperar sessão:", error); hideLoading(); return showLogin() }
  await setUser(session?.user || null);
  sb.auth.onAuthStateChange((event, next) => {
    if (event === "TOKEN_REFRESHED" && S.user?.id === next?.user?.id) return;
    setTimeout(() => setUser(next?.user || null), 0);
  });
}

async function setUser(u) {
  const same = !!(u && S.user && u.id === S.user.id);
  if (same && !$("#app").hidden) return;          // mesmo usuário, app já aberto: nada a fazer
  const prevId = S.user?.id;
  S.user = u; window.userId = u?.id || null;
  if (prevId && u && prevId !== u.id) resetState();   // outro usuário: nada do anterior pode sobrar

  if (!u) { resetState(); hideLoading(); rememberReturnUrl(); return showLogin() }

  if (typeof checkPausedAccount === "function") {  // conta pausada → mesmo fluxo do aCloud
    const allowed = await checkPausedAccount(u);
    if (!allowed) { S.user = null; window.userId = null; resetState(); hideLoading(); return showLogin() }
  }
  $("#login").hidden = true; $("#app").hidden = false;
  if (typeof registerNewSession === "function") registerNewSession(u.id);
  loadUserProfile();
  restoreReturnUrl();
  await applyRoute();
  hideLoading();
}

function resetState() {
  if (editor) editor.destroy(); if (viewer) viewer.destroy(); editor = viewer = null;
  $("#edHost").innerHTML = ""; $("#hvHost").innerHTML = "";
  Object.assign(S, { repos: [], stats: new Map(), recentFiles: [], reposLoaded: false, repo: null, files: [], tree: null, cur: null, view: null, q: "", fileQ: "" });
  S.hist = { items: [], loading: false, loaded: false, onlyCurrent: false, sel: null, more: false };
  S.expanded = new Set(); S.dir = "";
}

/* Se a pessoa chegou por um link direto (?repo=...), guarda o destino para
   voltar a ele depois do login (inclusive após o redirecionamento do Google). */
const RETURN_KEY = "innovva.code.return";
function rememberReturnUrl() {
  const r = parseRoute();
  if (r.repo) sessionStorage.setItem(RETURN_KEY, urlFor(r));
}
function restoreReturnUrl() {
  const saved = sessionStorage.getItem(RETURN_KEY); sessionStorage.removeItem(RETURN_KEY);
  if (!saved || parseRoute().repo || !saved.startsWith(BASE + "?")) return;   // só caminhos internos conhecidos
  history.replaceState(null, "", urlFor(parseRoute(saved.slice(BASE.length))));
}

function loadUserProfile() {
  const u = S.user, m = u.user_metadata || {}, name = m.full_name || m.name || (u.email || "").split("@")[0] || "Usuário";
  $("#mName").textContent = $("#acName").textContent = name;
  $("#mEmail").textContent = $("#acEmail").textContent = u.email || "";
  $("#acSince").textContent = u.created_at ? "Conta criada em: " + fmtDate(u.created_at) : "";
  const url = /^https?:\/\//.test(m.avatar_url || "") ? m.avatar_url : "";
  [$("#avBtn"), $("#acAv")].forEach(e => { e.textContent = url ? "" : name[0].toUpperCase(); e.style.backgroundImage = url ? `url("${url.replace(/"/g, "%22")}")` : "" });
}

async function signOut() {
  $("#menu").hidden = true;
  if (!(await guardDirty())) return;
  if (sb) { localStorage.removeItem("local_session_id"); await sb.auth.signOut({ scope: "local" }) }   // mesmo encerramento do aCloud
}

/* ===================== ROTAS (?repo=slug&tab=...&file=caminho) ===================== */
function parseRoute(search = location.search) {
  const p = new URLSearchParams(search.startsWith("?") ? search : "?" + search);
  const tab = p.get("tab");
  return { repo: p.get("repo") || null, tab: TABS.includes(tab) ? tab : "code", file: p.get("file") || null };
}
function urlFor({ repo, tab, file }) {
  const p = new URLSearchParams();
  if (repo) {
    p.set("repo", repo);
    if (tab && tab !== "code") p.set("tab", tab);
    if (file && (!tab || tab === "code")) p.set("file", file);
  }
  const q = p.toString();
  return BASE + (q ? "?" + q : "");
}
/** Atualiza só a barra de endereço (sem recarregar e sem criar histórico). */
function syncUrl() {
  if (!S.repo) return;
  const url = urlFor({ repo: S.repo.slug, tab: S.tab, file: S.cur?.path });
  history.replaceState(null, "", url); lastUrl = location.pathname + location.search;
}
async function navigate(route) {
  if (!(await guardDirty())) return false;
  history.pushState(null, "", urlFor(route));
  await applyRoute();
  return true;
}
async function applyRoute() {
  lastUrl = location.pathname + location.search;
  const r = parseRoute();
  if (!S.reposLoaded) await loadRepos();
  if (S.setupMissing) return;
  if (S.reposError || !r.repo) return showDashboard();
  const repo = S.repos.find(x => x.slug === r.repo);
  if (!repo) {
    toast("Repositório não encontrado.", "err");
    history.replaceState(null, "", BASE); lastUrl = BASE;
    return showDashboard();
  }
  await openRepo(repo, r.tab, r.file);
}

/** Pergunta o que fazer com alterações não salvas. Resolve true se pode continuar. */
async function guardDirty() {
  if (!S.cur || !editor || !editor.isDirty()) return true;
  const r = await askConfirm({
    title: "Alterações não salvas",
    message: `“${S.cur.path}” tem alterações que ainda não foram salvas.`,
    okText: "Salvar e continuar", altText: "Descartar alterações"
  });
  if (r === "ok") return await saveFile();
  if (r === "alt") { editor.markClean(); return true }
  return false;
}

/* ===================== VISÕES ===================== */
function showView(name) {
  const changed = S.view !== name; S.view = name;
  $("#viewDash").hidden = name !== "dash";
  $("#viewRepo").hidden = name !== "repo";
  $("#setupNotice").hidden = name !== "setup";
  if (changed) {
    const s = $("#search"); s.value = ""; S.q = ""; S.fileQ = "";
    s.placeholder = name === "repo" ? "Filtrar arquivos..." : "Pesquisar repositórios...";
    s.setAttribute("aria-label", name === "repo" ? "Filtrar arquivos" : "Pesquisar repositórios");
  }
  updateTitle();
}
function updateTitle() {
  const dirty = !!(editor && S.cur && editor.isDirty());
  document.title = (dirty ? "● " : "") + (S.view === "repo" && S.repo ? `${S.repo.name} · Innovva Code` : "Innovva Code");
}

/* ===================== DADOS DO PAINEL ===================== */
function handleDataError(e, fallback) {
  console.error(fallback, e);
  if (isMissingSchema(e)) { S.setupMissing = true; showView("setup"); return }
  toast("❌ " + dbMessage(e, fallback), "err");
}

async function loadRepos() {
  S.reposLoading = true; S.reposError = false; S.setupMissing = false; renderDash();
  try {
    const [r, st] = await Promise.all([
      sb.from(T.repos).select("*").eq("user_id", S.user.id).order("updated_at", { ascending: false }),
      sb.from(T.stats).select("repository_id,file_count,total_bytes")      // contagem real (view com RLS)
    ]);
    if (r.error) throw r.error; if (st.error) throw st.error;
    S.repos = r.data; S.stats = new Map(st.data.map(x => [x.repository_id, { repository_id: x.repository_id, file_count: Number(x.file_count), total_bytes: Number(x.total_bytes) }]));
    S.reposLoaded = true;
    await loadRecentFiles();
  } catch (e) { S.reposError = !isMissingSchema(e); handleDataError(e, "Não foi possível carregar os repositórios.") }
  S.reposLoading = false; renderDash();
}

/** Arquivos editados recentemente (sem carregar o conteúdo). */
async function loadRecentFiles() {
  const ids = S.repos.slice(0, 100).map(r => r.id);
  if (!ids.length) { S.recentFiles = []; return }
  const { data, error } = await sb.from(T.files).select("id,repository_id,path,language,updated_at")
    .in("repository_id", ids).neq("path", PLACEHOLDER).not("path", "like", "%/" + PLACEHOLDER)
    .order("updated_at", { ascending: false }).limit(LIMITS.recentFiles);
  if (error) { console.error("Arquivos recentes:", error); return }
  S.recentFiles = data;
}

async function showDashboard() {
  S.repo = null; S.cur = null; S.files = [];
  showView("dash");
  if (S.recentStale) { S.recentStale = false; await loadRecentFiles() }
  renderDash();
}

/* ===================== PAINEL: RENDERIZAÇÃO ===================== */
function visibleRepos() {
  const q = S.q.trim().toLowerCase(), cutoff = Date.now() - LIMITS.recentDays * 864e5;
  let l = S.repos.filter(r => !q || r.name.toLowerCase().includes(q) || r.slug.includes(q) || (r.description || "").toLowerCase().includes(q));
  if (S.filter === "fav") l = l.filter(r => r.is_favorite);
  if (S.filter === "recent") l = l.filter(r => Date.parse(r.updated_at) >= cutoff);
  return l.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
}

function emptyBlock({ icon, title, text, action }) {
  return `<div class="ic-empty"><div class="ic-empty-ico"><i class="${icon}"></i></div><h3>${esc(title)}</h3><p>${esc(text)}</p>${action || ""}</div>`;
}

function repoRow(r) {
  const n = S.stats.get(r.id)?.file_count || 0;
  return `<article class="ic-repo" data-id="${r.id}">
    <div class="ic-repo-top"><button class="ic-repo-name" data-a="open" title="${esc(r.name)}">${esc(r.name)}</button><span class="ic-badge"><i class="fa-solid fa-lock"></i> Privado</span></div>
    ${r.description ? `<p class="ic-repo-desc">${esc(r.description)}</p>` : ""}
    <div class="ic-repo-meta">
      <span><i class="fa-regular fa-file-code"></i>${plural(n, "arquivo", "arquivos")}</span>
      <span title="${esc(fmtDateTime(r.updated_at))}"><i class="fa-regular fa-clock"></i>Atualizado ${esc(relTime(r.updated_at))}</span>
      <span><i class="fa-regular fa-calendar"></i>Criado em ${fmtDate(r.created_at)}</span>
    </div>
    <div class="ic-repo-acts">
      <button class="ib ic-star" data-a="fav" aria-pressed="${!!r.is_favorite}" aria-label="${r.is_favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}" title="${r.is_favorite ? "Remover dos favoritos" : "Favoritar"}"><i class="${r.is_favorite ? "fa-solid" : "fa-regular"} fa-star"></i></button>
      <button class="btn" data-a="open">Abrir</button>
    </div></article>`;
}

function renderDash() {
  const list = $("#repoList");
  // indicadores (todos vêm do banco)
  const files = [...S.stats.values()].reduce((s, x) => s + x.file_count, 0), bytes = [...S.stats.values()].reduce((s, x) => s + x.total_bytes, 0);
  const loaded = S.reposLoaded;
  $("#sRepos").textContent = loaded ? S.repos.length.toLocaleString("pt-BR") : "–";
  $("#sFiles").textContent = loaded ? files.toLocaleString("pt-BR") : "–";
  const last = S.repos.length ? Math.max(...S.repos.map(r => Date.parse(r.updated_at))) : 0;
  $("#sLast").textContent = loaded && last ? relTime(last) : "–"; $("#sLast").title = last ? fmtDateTime(last) : "";
  $("#mCode").textContent = loaded ? `${plural(S.repos.length, "repositório", "repositórios")} · ${plural(files, "arquivo", "arquivos")} · ${fmtSize(bytes)}` : "Carregando…";
  const cnt = $("#repoCount"); cnt.hidden = !loaded || !S.repos.length; cnt.textContent = S.repos.length;
  $$("#filterSeg [data-f]").forEach(b => b.setAttribute("aria-pressed", b.dataset.f === S.filter));

  if (S.reposLoading && !loaded) { list.innerHTML = '<div class="ic-sk-row"></div>'.repeat(4); renderAside(); return }
  if (S.reposError) {
    list.innerHTML = emptyBlock({ icon: "fa-solid fa-triangle-exclamation", title: "Não foi possível carregar", text: "Verifique sua conexão e tente de novo.", action: '<button class="btn p" data-a="retry"><i class="fa-solid fa-rotate-right"></i>&nbsp;Tentar novamente</button>' });
    renderAside(); return;
  }
  const l = visibleRepos();
  if (l.length) list.innerHTML = l.map(repoRow).join("");
  else if (!S.repos.length) list.innerHTML = emptyBlock({ icon: "fa-solid fa-code-branch", title: "Crie seu primeiro repositório", text: "Guarde seus projetos, organize pastas e edite o código direto no navegador. Tudo fica salvo na sua conta Innovva.", action: '<button class="btn p" data-a="new"><i class="fa-solid fa-plus"></i>&nbsp;Criar repositório</button>' });
  else if (S.q.trim()) list.innerHTML = emptyBlock({ icon: "fa-solid fa-magnifying-glass", title: "Nada encontrado", text: `Nenhum repositório corresponde a “${S.q.trim()}”.` });
  else if (S.filter === "fav") list.innerHTML = emptyBlock({ icon: "fa-regular fa-star", title: "Nenhum favorito ainda", text: "Toque na estrela de um repositório para encontrá-lo rápido aqui." });
  else list.innerHTML = emptyBlock({ icon: "fa-regular fa-clock", title: "Nada modificado recentemente", text: `Nenhum repositório foi alterado nos últimos ${LIMITS.recentDays} dias.` });
  renderAside();
}

function renderAside() {
  const repos = [...S.repos].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 5);
  $("#recentRepos").innerHTML = repos.length ? repos.map(r => `<button class="ic-side-item" data-a="repo" data-slug="${esc(r.slug)}"><i class="fa-regular fa-folder-open"></i><span class="t"><b>${esc(r.name)}</b><small>${esc(relTime(r.updated_at))}</small></span></button>`).join("")
    : `<p class="ic-side-empty">${S.reposLoaded ? "Seus repositórios aparecerão aqui." : "Carregando…"}</p>`;
  const nameOf = id => S.repos.find(r => r.id === id);
  const files = S.recentFiles.filter(f => nameOf(f.repository_id));
  $("#recentFiles").innerHTML = files.length ? files.map(f => `<button class="ic-side-item" data-a="file" data-slug="${esc(nameOf(f.repository_id).slug)}" data-path="${esc(f.path)}"><i class="${fileIcon(f.language)}" data-lang="${esc(f.language)}" style="color:var(--lc)"></i><span class="t"><b>${esc(baseName(f.path))}</b><small>${esc(nameOf(f.repository_id).name)} · ${esc(relTime(f.updated_at))}</small></span></button>`).join("")
    : `<p class="ic-side-empty">${S.reposLoaded ? "Nenhum arquivo editado ainda." : "Carregando…"}</p>`;
}

/* ===================== FAVORITOS ===================== */
async function toggleFavorite(repo) {            // otimista, com reversão em caso de erro
  repo.is_favorite = !repo.is_favorite; renderDash(); renderRepoHead();
  const { error } = await sb.from(T.repos).update({ is_favorite: repo.is_favorite }).eq("id", repo.id);
  if (error) { repo.is_favorite = !repo.is_favorite; renderDash(); renderRepoHead(); toast("❌ Não foi possível atualizar o favorito.", "err") }
  else toast(repo.is_favorite ? "✓ Adicionado aos favoritos" : "✓ Removido dos favoritos");
}

/* ===================== CRIAR REPOSITÓRIO ===================== */
function showErr(el, msg) { el.textContent = msg; el.hidden = false }

function validateRepoName(name, slug, exceptId) {
  if (!name) return "Dê um nome ao repositório.";
  if (name.length > 100) return "O nome pode ter no máximo 100 caracteres.";
  if (!slug) return "Use pelo menos uma letra ou um número no nome.";
  if (S.repos.some(r => r.slug === slug && r.id !== exceptId)) return "Você já tem um repositório com esse nome.";
  return null;
}

function openNewRepo() {
  $("#repoForm").reset(); $("#nrSlug").value = ""; $("#nrErr").hidden = true; $("#nrReadme").checked = true;
  $("#dlgRepo").showModal(); $("#nrName").focus();
}

async function submitNewRepo(e) {
  e.preventDefault();
  const err = $("#nrErr"), btn = $("#nrSubmit"); err.hidden = true;
  const name = $("#nrName").value.trim(), slug = slugify(name), description = $("#nrDesc").value.trim();
  const bad = validateRepoName(name, slug, null); if (bad) return showErr(err, bad);
  const wantsReadme = $("#nrReadme").checked, is_favorite = $("#nrFav").checked;

  setBusy(btn, true, '<i class="fa-solid fa-spinner ic-spin"></i>&nbsp;Criando...');
  try {
    const { data: repo, error } = await sb.from(T.repos).insert({ user_id: S.user.id, name, slug, description, is_favorite }).select().single();
    if (error) throw error;
    let fileCount = 0, bytes = 0;
    if (wantsReadme) {
      const content = `# ${name}\n\n${description ? description + "\n" : ""}`;
      const { error: fe } = await sb.from(T.files).insert({ repository_id: repo.id, path: "README.md", content, language: "markdown" });
      if (fe) { console.error(fe); toast("⚠️ O repositório foi criado, mas não foi possível criar o README.md.", "warn") }
      else { fileCount = 1; bytes = byteLength(content) }
    }
    S.repos.unshift(repo); S.stats.set(repo.id, { repository_id: repo.id, file_count: fileCount, total_bytes: bytes });
    S.recentStale = true;
    $("#dlgRepo").close(); renderDash();
    toast(`✓ Repositório “${name}” criado`);
  } catch (ex) {
    console.error(ex);
    if (isMissingSchema(ex)) { $("#dlgRepo").close(); return handleDataError(ex) }
    showErr(err, ex.code === "23505" ? "Você já tem um repositório com esse nome." : dbMessage(ex, "Não foi possível criar o repositório."));
  } finally { setBusy(btn, false, "Criar repositório") }
}

/* ===================== PÁGINA DO REPOSITÓRIO ===================== */
function realFiles() { return S.files.filter(f => !isPlaceholder(f.path)) }

function renderRepoHead() {
  const r = S.repo; if (!r) return;
  $("#rCrumb").textContent = $("#rTitle").textContent = r.name;
  $("#rDesc").textContent = r.description || "";
  const parts = [];
  if (!S.filesLoading && S.filesLoaded) parts.push(plural(realFiles().length, "arquivo", "arquivos"));
  parts.push("atualizado " + relTime(r.updated_at), "criado em " + fmtDate(r.created_at));
  $("#rMeta").textContent = parts.join(" · "); $("#rMeta").title = "Última atualização: " + fmtDateTime(r.updated_at);
  const fav = $("#rFav");
  fav.setAttribute("aria-pressed", !!r.is_favorite); fav.setAttribute("aria-label", r.is_favorite ? "Remover dos favoritos" : "Adicionar aos favoritos");
  fav.title = r.is_favorite ? "Remover dos favoritos" : "Favoritar";
  fav.innerHTML = `<i class="${r.is_favorite ? "fa-solid" : "fa-regular"} fa-star"></i>`;
}

function resetRepoState() {
  Object.assign(S, { files: [], filesLoaded: false, tree: null, cur: null, dir: "", fileQ: "" });
  S.expanded = new Set(); S.dirSet = new Set(); S.pathSet = new Set();
  S.hist = { items: [], loading: false, loaded: false, onlyCurrent: false, sel: null, more: false };
  if (S.fullscreen) toggleFullscreen(false);
  openExplorer(false); showPanelMode(); resetHistoryView();
}

async function openRepo(repo, tab = "code", filePath = null) {
  const changed = !S.repo || S.repo.id !== repo.id;
  S.repo = repo;
  showView("repo");
  if (changed) resetRepoState();
  renderRepoHead();
  setTab(tab, { silent: true });
  if (changed) await loadFiles();
  if (S.tab === "code" && filePath && (!S.cur || S.cur.path !== filePath)) {
    if (S.pathSet.has(filePath)) await openFile(filePath);
    else toast(`Arquivo “${filePath}” não encontrado neste repositório.`, "warn");
  }
  syncUrl();
}

function setTab(tab, { silent = false } = {}) {
  S.tab = tab;
  $$("#repoTabs [data-tab]").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === tab));
  $("#tabCode").hidden = tab !== "code"; $("#tabHistory").hidden = tab !== "history"; $("#tabSettings").hidden = tab !== "settings";
  if (tab === "code") refreshEditors();
  if (tab === "history") loadHistory();
  if (tab === "settings") fillSettings();
  if (!silent) syncUrl();
}

/* ===================== CONFIGURAÇÕES DO REPOSITÓRIO ===================== */
function fillSettings() {
  const r = S.repo; if (!r) return;
  $("#setName").value = r.name; $("#setSlug").value = r.slug; $("#setDesc").value = r.description || "";
  $("#setFav").checked = !!r.is_favorite; $("#setErr").hidden = true;
}

async function saveSettings(e) {
  e.preventDefault();
  const r = S.repo, err = $("#setErr"), btn = $("#btnSaveSettings"); err.hidden = true;
  const name = $("#setName").value.trim(), slug = slugify(name), description = $("#setDesc").value.trim(), is_favorite = $("#setFav").checked;
  const bad = validateRepoName(name, slug, r.id); if (bad) return showErr(err, bad);
  if (name === r.name && description === (r.description || "") && is_favorite === !!r.is_favorite) return toast("Nenhuma alteração para salvar.", "warn");

  const html = btn.innerHTML; setBusy(btn, true, '<i class="fa-solid fa-spinner ic-spin"></i>&nbsp;Salvando...');
  try {
    const { data, error } = await sb.from(T.repos).update({ name, slug, description, is_favorite }).eq("id", r.id).select().single();
    if (error) throw error;
    Object.assign(r, data);                       // S.repo é o mesmo objeto de S.repos
    renderRepoHead(); renderDash(); fillSettings(); syncUrl(); updateTitle();
    toast("✓ Alterações salvas");
  } catch (ex) {
    console.error(ex);
    showErr(err, ex.code === "23505" ? "Você já tem um repositório com esse nome." : dbMessage(ex, "Não foi possível salvar as alterações."));
  } finally { setBusy(btn, false, html) }
}

async function deleteRepository() {
  const r = S.repo; if (!r) return;
  const ok = await askConfirm({
    title: "Excluir repositório?",
    message: `“${r.name}” será apagado para sempre, com todos os arquivos e o histórico de versões. Esta ação não pode ser desfeita.`,
    okText: "Excluir repositório", danger: true, typeToConfirm: r.name
  });
  if (ok !== "ok") return;
  const btn = $("#btnDeleteRepo"), html = btn.innerHTML; setBusy(btn, true, '<i class="fa-solid fa-spinner ic-spin"></i>&nbsp;Excluindo...');
  try {
    const { error } = await sb.from(T.repos).delete().eq("id", r.id);
    if (error) throw error;
    S.repos = S.repos.filter(x => x.id !== r.id); S.stats.delete(r.id);
    S.recentFiles = S.recentFiles.filter(f => f.repository_id !== r.id);
    if (editor) editor.markClean();               // a exclusão já foi confirmada: não perguntar sobre alterações
    toast(`✓ Repositório “${r.name}” excluído`);
    history.pushState(null, "", BASE); await applyRoute();
  } catch (ex) { console.error(ex); toast("❌ " + dbMessage(ex, "Não foi possível excluir o repositório."), "err") }
  finally { setBusy(btn, false, html) }
}

/* ===================== ARQUIVOS: CARREGAMENTO E ÁRVORE ===================== */
/** Carrega só os metadados (sem o conteúdo). O conteúdo vem sob demanda, ao abrir o arquivo. */
async function loadFiles() {
  const repoId = S.repo.id;
  S.filesLoading = true; renderExplorer(); renderDir();
  try {
    const rows = []; let from = 0;
    for (;;) {                                   // o Supabase devolve no máximo 1000 linhas por consulta
      const { data, error } = await sb.from(T.files).select("id,path,language,size_bytes,revision,updated_at")
        .eq("repository_id", repoId).order("path").range(from, from + LIMITS.page - 1);
      if (error) throw error;
      rows.push(...data); if (data.length < LIMITS.page) break; from += LIMITS.page;
    }
    if (!S.repo || S.repo.id !== repoId) return;   // a pessoa já abriu outro repositório
    S.files = rows; S.filesLoaded = true;
  } catch (e) { handleDataError(e, "Não foi possível carregar os arquivos.") }
  S.filesLoading = false; rebuildTree(); renderRepoHead();
}

/** Monta a hierarquia de pastas a partir dos caminhos ("src/styles/main.css"). */
function rebuildTree() {
  S.files.sort(byPath);
  const mk = (name, path) => ({ type: "dir", name, path, children: new Map(), count: 0, latest: 0 });
  const root = mk("", ""); S.dirSet = new Set([""]); S.pathSet = new Set();
  for (const f of S.files) {
    S.pathSet.add(f.path);
    const parts = f.path.split("/"), real = !isPlaceholder(f.path), t = Date.parse(f.updated_at);
    let node = root;
    if (real) { node.count++; node.latest = Math.max(node.latest, t) }
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join("/");
      let c = node.children.get(parts[i]);
      if (!c) { c = mk(parts[i], p); node.children.set(parts[i], c); S.dirSet.add(p) }
      if (real) { c.count++; c.latest = Math.max(c.latest, t) }
      node = c;
    }
    if (real) node.children.set(parts.at(-1), { type: "file", name: parts.at(-1), path: f.path, file: f });
  }
  S.tree = root; renderExplorer(); renderDir();
}

const nodeAt = path => path ? path.split("/").reduce((n, s) => n && n.children.get(s), S.tree) : S.tree;
const sortedKids = node => [...node.children.values()].sort((a, b) => a.type === b.type ? nameCmp(a.name, b.name) : a.type === "dir" ? -1 : 1);
function expandTo(filePath) { const p = filePath.split("/"); for (let i = 1; i < p.length; i++) S.expanded.add(p.slice(0, i).join("/")) }

function refreshStats() {                         // mantém contadores locais em dia sem nova consulta
  const real = realFiles();
  S.stats.set(S.repo.id, { repository_id: S.repo.id, file_count: real.length, total_bytes: real.reduce((s, f) => s + f.size_bytes, 0) });
  renderRepoHead(); renderDash();
}

/* ===================== EXPLORADOR (árvore lateral) ===================== */
function dirRow(n, d, open) {
  const sel = !S.cur && S.dir === n.path ? " sel" : "";
  return `<div class="ic-row${sel}" role="treeitem" aria-expanded="${open}" style="--d:${d}" data-path="${esc(n.path)}" data-type="dir">
    <button class="main" data-a="toggle"><i class="fa-solid fa-chevron-right caret${open ? " open" : ""}"></i><i class="fi ${open ? "fa-solid fa-folder-open" : "fa-solid fa-folder"}" data-lang="dir"></i><span class="n">${esc(n.name)}</span></button>
    <span class="ra"><button data-a="newfile" title="Novo arquivo aqui" aria-label="Novo arquivo em ${esc(n.name)}"><i class="fa-solid fa-file-circle-plus"></i></button><button data-a="rename" title="Renomear" aria-label="Renomear ${esc(n.name)}"><i class="fa-solid fa-pen"></i></button><button class="del" data-a="del" title="Excluir" aria-label="Excluir ${esc(n.name)}"><i class="fa-regular fa-trash-can"></i></button></span></div>`;
}
function fileRow(n, d) {
  const sel = S.cur && S.cur.path === n.path ? " sel" : "";
  return `<div class="ic-row${sel}" role="treeitem" aria-selected="${!!sel}" style="--d:${d}" data-path="${esc(n.path)}" data-type="file">
    <button class="main" data-a="open"><i class="caret none fa-solid fa-chevron-right"></i><i class="fi ${fileIcon(n.file.language)}" data-lang="${esc(n.file.language)}"></i><span class="n" title="${esc(n.path)}">${esc(n.name)}</span></button>
    <span class="ra"><button data-a="rename" title="Renomear" aria-label="Renomear ${esc(n.name)}"><i class="fa-solid fa-pen"></i></button><button class="del" data-a="del" title="Excluir" aria-label="Excluir ${esc(n.name)}"><i class="fa-regular fa-trash-can"></i></button></span></div>`;
}
function treeRows(node, depth, q) {
  let out = "";
  for (const c of sortedKids(node)) {
    if (c.type === "dir") {
      const open = q ? true : S.expanded.has(c.path);
      const inner = open ? treeRows(c, depth + 1, q) : "";
      if (q && !inner && !c.path.toLowerCase().includes(q)) continue;
      out += dirRow(c, depth, open) + inner;
    } else if (!q || c.path.toLowerCase().includes(q)) out += fileRow(c, depth);
  }
  return out;
}
function renderExplorer() {
  const host = $("#tree");
  if (S.filesLoading) { host.innerHTML = '<div class="ic-sk-tree">' + "<i></i>".repeat(7) + "</div>"; return }
  if (!S.tree) { host.innerHTML = ""; return }
  const q = S.fileQ.trim().toLowerCase(), html = treeRows(S.tree, 0, q);
  host.innerHTML = html || (q ? `<div class="ic-tree-empty">Nenhum arquivo encontrado para “${esc(S.fileQ.trim())}”.</div>`
    : '<div class="ic-tree-empty">Este repositório ainda não tem arquivos.<br><button class="btn p" data-a="newfile">Novo arquivo</button></div>');
}

/* ===================== LISTAGEM DA PASTA (quando nenhum arquivo está aberto) ===================== */
function showPanelMode() {
  const has = !!S.cur;
  $("#edBar").hidden = !has; $("#edHost").hidden = !has; $("#dirView").hidden = has;
}
function renderDir() {
  if (S.cur) return;
  $("#dirView").hidden = false;
  const host = $("#dirList"), crumb = $("#dirCrumb");
  if (S.filesLoading || !S.tree) { host.innerHTML = '<div class="ic-sk-tree">' + "<i></i>".repeat(6) + "</div>"; crumb.innerHTML = ""; return }
  while (S.dir && !S.dirSet.has(S.dir)) S.dir = parentOf(S.dir);
  const segs = S.dir ? S.dir.split("/") : [];
  let c = segs.length ? `<button data-d="">${esc(S.repo.name)}</button>` : `<span class="cur">${esc(S.repo.name)}</span>`;
  segs.forEach((s, i) => { c += '<i class="fa-solid fa-chevron-right"></i>' + (i === segs.length - 1 ? `<span class="cur">${esc(s)}</span>` : `<button data-d="${esc(segs.slice(0, i + 1).join("/"))}">${esc(s)}</button>`) });
  crumb.innerHTML = c;

  if (!S.tree.children.size) {
    host.innerHTML = `<div class="ic-dir-empty"><div class="ic-empty-ico"><i class="fa-regular fa-file-code"></i></div><h3>Este repositório está vazio</h3><p>Crie o primeiro arquivo ou envie arquivos de texto do seu computador.</p><div class="row"><button class="btn p" data-a="newfile"><i class="fa-solid fa-file-circle-plus"></i>&nbsp;Novo arquivo</button><button class="btn" data-a="upload"><i class="fa-solid fa-upload"></i>&nbsp;Enviar arquivos</button><button class="btn" data-a="newfolder"><i class="fa-regular fa-folder-closed"></i>&nbsp;Nova pasta</button></div></div>`;
    return;
  }
  const kids = sortedKids(nodeAt(S.dir));
  host.innerHTML = kids.length ? kids.map(k => k.type === "dir"
    ? `<button class="ic-dir-row" data-a="dir" data-path="${esc(k.path)}"><span class="nm"><i class="fa-solid fa-folder" data-lang="dir"></i><span>${esc(k.name)}</span></span><span class="sz">${k.count ? plural(k.count, "arquivo", "arquivos") : "vazia"}</span><span class="dt">${k.latest ? esc(relTime(k.latest)) : ""}</span></button>`
    : `<button class="ic-dir-row" data-a="file" data-path="${esc(k.path)}"><span class="nm"><i class="${fileIcon(k.file.language)}" data-lang="${esc(k.file.language)}"></i><span>${esc(k.name)}</span></span><span class="sz">${fmtSize(k.file.size_bytes)}</span><span class="dt" title="${esc(fmtDateTime(k.file.updated_at))}">${esc(relTime(k.file.updated_at))}</span></button>`).join("")
    : '<div class="ic-dir-empty"><p>Esta pasta está vazia.</p><div class="row"><button class="btn p" data-a="newfile"><i class="fa-solid fa-file-circle-plus"></i>&nbsp;Novo arquivo aqui</button></div></div>';
}

function openExplorer(on) { $("#explorer").classList.toggle("open", on); $("#expBackdrop").hidden = !on }

/* ===================== EDITOR ===================== */
function ensureEditor() {
  if (editor) return editor;
  if (!window.InnovvaCM) { toast("❌ Não foi possível carregar o editor de código. Recarregue a página.", "err"); return null }
  editor = InnovvaCM.createEditor({
    parent: $("#edHost"), wrap: S.wrap,
    onDirty: d => { $("#edDirty").hidden = !d; updateTitle() },
    onSave: () => saveFile(),
    onCursor: p => { $("#edPos").textContent = `Ln ${p.line}, Col ${p.col}` }
  });
  return editor;
}
function ensureViewer() {
  if (viewer) return viewer;
  if (!window.InnovvaCM) { toast("❌ Não foi possível carregar o editor de código. Recarregue a página.", "err"); return null }
  viewer = InnovvaCM.createEditor({ parent: $("#hvHost"), readOnly: true, wrap: S.wrap });
  return viewer;
}
function refreshEditors() { requestAnimationFrame(() => { editor?.view.requestMeasure(); viewer?.view.requestMeasure() }) }

function updateEdBar() {
  const f = S.cur; if (!f) return;
  const dir = parentOf(f.path);
  $("#edPath").innerHTML = (dir ? `<span class="dir">${esc(dir)}/</span>` : "") + esc(baseName(f.path));
  $("#edPath").title = f.path;
  $("#edLang").textContent = langLabel(f.language);
  $("#edSaved").textContent = "Salvo em " + fmtDateTime(f.updated_at);
  $("#edSaved").title = fmtSize(f.size_bytes);
  $("#edDirty").hidden = !(editor && editor.isDirty());
}

async function openFile(path) {
  const meta = S.files.find(f => f.path === path);
  if (!meta) { toast("Arquivo não encontrado.", "err"); return false }
  if (S.cur && S.cur.id === meta.id) { openExplorer(false); return true }
  if (!(await guardDirty())) return false;
  openExplorer(false);
  const panel = $("#edPanel"); panel.setAttribute("aria-busy", "true");
  try {
    const { data, error } = await sb.from(T.files).select("id,path,content,language,revision,updated_at,size_bytes").eq("id", meta.id).single();
    if (error) throw error;
    const ed = ensureEditor(); if (!ed) return false;
    S.cur = { id: data.id, path: data.path, language: data.language || detectLanguage(data.path), revision: data.revision, updated_at: data.updated_at, size_bytes: data.size_bytes };
    S.dir = parentOf(data.path); expandTo(data.path);
    if (S.hist.onlyCurrent) { S.hist.loaded = false; resetHistoryView() }   // lista do histórico era do arquivo anterior
    showPanelMode();
    ed.load(data.content, S.cur.language);
    $("#edPos").textContent = "Ln 1, Col 1";
    updateEdBar(); renderExplorer(); syncUrl(); updateTitle();
    if (matchMedia("(min-width: 901px)").matches) ed.focus();   // no celular o teclado não deve abrir sozinho
    return true;
  } catch (e) { handleDataError(e, "Não foi possível abrir o arquivo."); return false }
  finally { panel.removeAttribute("aria-busy") }
}

async function closeFile() {
  if (!S.cur || !(await guardDirty())) return;
  S.dir = parentOf(S.cur.path); S.cur = null;
  if (S.hist.onlyCurrent) { S.hist.onlyCurrent = false; S.hist.loaded = false; resetHistoryView() }
  showPanelMode(); renderDir(); renderExplorer(); syncUrl(); updateTitle();
}

function setSaveState(state) {
  const b = $("#edSave"); b.classList.toggle("saving", state === "saving"); b.classList.toggle("saved", state === "saved");
  b.innerHTML = state === "saving" ? '<i class="fa-solid fa-spinner ic-spin"></i>&nbsp;<span>Salvando…</span>'
    : state === "saved" ? '<i class="fa-solid fa-check"></i>&nbsp;<span>Salvo</span>'
    : '<i class="fa-solid fa-floppy-disk"></i>&nbsp;<span>Salvar</span>';
  if (state === "saved") setTimeout(() => { if (!S.saving) setSaveState("idle") }, 1600);
}

/** Salva no banco. Resolve true se salvou (ou não havia o que salvar). */
async function saveFile() {
  if (!S.cur || !editor || S.saving) return false;
  if (!editor.isDirty()) { toast("Nenhuma alteração para salvar.", "warn"); return true }
  const snap = editor.snapshot(), f = S.cur;
  if (byteLength(snap.text) > LIMITS.fileBytes) { toast("❌ O arquivo passa de 2 MB e não pode ser salvo.", "err"); return false }
  S.saving = true; setSaveState("saving");
  const cols = "id,revision,updated_at,size_bytes";
  try {
    // trava otimista: só grava se ninguém salvou este arquivo em outra aba/dispositivo desde que foi aberto
    let { data, error } = await sb.from(T.files).update({ content: snap.text, language: f.language }).eq("id", f.id).eq("revision", f.revision).select(cols);
    if (error) throw error;
    if (!data.length) {
      const r = await askConfirm({
        title: "Arquivo alterado em outro lugar",
        message: "Este arquivo foi salvo em outra aba ou dispositivo depois que você o abriu. Deseja sobrescrever com a sua versão? A versão que está no banco continuará disponível no histórico.",
        okText: "Sobrescrever", danger: true
      });
      if (r !== "ok") { S.saving = false; setSaveState("idle"); return false }
      ({ data, error } = await sb.from(T.files).update({ content: snap.text, language: f.language }).eq("id", f.id).select(cols));
      if (error) throw error;
      if (!data.length) throw Object.assign(new Error("Este arquivo não existe mais."), { code: "P0001" });
    }
    const d = data[0], meta = S.files.find(x => x.id === f.id);
    Object.assign(f, { revision: d.revision, updated_at: d.updated_at, size_bytes: d.size_bytes });
    if (meta) Object.assign(meta, { revision: d.revision, updated_at: d.updated_at, size_bytes: d.size_bytes, language: f.language });
    S.repo.updated_at = d.updated_at; S.recentStale = true; S.hist.loaded = false;
    editor.markClean(snap.doc);                   // só o que foi enviado fica "salvo"; se digitou depois, continua pendente
    updateEdBar(); rebuildTree(); refreshStats(); updateTitle();
    S.saving = false; setSaveState("saved"); toast("✓ Arquivo salvo");
    return true;
  } catch (e) {
    console.error(e); S.saving = false; setSaveState("idle");
    toast("❌ " + dbMessage(e, "Não foi possível salvar. Suas alterações continuam no editor."), "err");
    return false;
  }
}

function toggleFullscreen(force) {
  const on = typeof force === "boolean" ? force : !S.fullscreen; S.fullscreen = on;
  $("#edPanel").classList.toggle("is-full", on); document.body.classList.toggle("ic-lock", on);
  const b = $("#edFull"); b.innerHTML = `<i class="fa-solid ${on ? "fa-compress" : "fa-expand"}"></i>`;
  b.title = on ? "Sair da tela cheia" : "Tela cheia"; b.setAttribute("aria-label", b.title);
  refreshEditors();
}
function toggleWrap() {
  S.wrap = !S.wrap; store.set("innovva.code.prefs", { wrap: S.wrap });
  $("#edWrap").setAttribute("aria-pressed", S.wrap); editor?.setWrap(S.wrap); viewer?.setWrap(S.wrap);
}

/* ===================== CRIAR / RENOMEAR / EXCLUIR ===================== */
const normalizePath = raw => String(raw).trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");

/** Valida um caminho no cliente (o banco revalida). Retorna { path } ou { error }. */
function checkPath(raw, { kind = "file", from = null } = {}) {
  const path = normalizePath(raw);
  if (!path) return { error: kind === "dir" ? "Informe o nome da pasta." : "Informe o nome do arquivo." };
  if (kind === "file" && /\/\s*$/.test(String(raw).trim())) return { error: "Informe o nome do arquivo depois da pasta (ex.: src/main.js)." };
  if (path.length > 500) return { error: "O caminho pode ter no máximo 500 caracteres." };
  if (/[\u0000-\u001f\u007f]/.test(path)) return { error: "O caminho tem caracteres inválidos." };
  const segs = path.split("/");
  if (segs.some(s => s === "." || s === "..")) return { error: "Os nomes “.” e “..” não são permitidos." };
  if (segs.at(-1) === PLACEHOLDER) return { error: `O nome ${PLACEHOLDER} é reservado para pastas vazias.` };
  for (let i = 1; i < segs.length; i++) {
    const p = segs.slice(0, i).join("/");
    if (S.pathSet.has(p) && p !== from) return { error: `“${p}” é um arquivo, não uma pasta.` };
  }
  if (path !== from && S.pathSet.has(path)) return { error: "Já existe um arquivo com esse caminho." };
  if (path !== from && S.dirSet.has(path)) return { error: "Já existe uma pasta com esse caminho." };
  return { path };
}

const FILE_COLS = "id,path,language,size_bytes,revision,updated_at";
function addLocal(rows) {
  S.files.push(...rows); rebuildTree();
  S.repo.updated_at = rows.reduce((m, r) => r.updated_at > m ? r.updated_at : m, S.repo.updated_at);
  S.recentStale = true; refreshStats();
}

async function promptNewFile(prefix = S.dir ? S.dir + "/" : "") {
  if (!S.repo || !S.filesLoaded) return;
  const raw = await askText({
    title: "Novo arquivo", label: "Caminho do arquivo", value: prefix, okText: "Criar arquivo",
    hint: "Use / para criar dentro de pastas. Ex.: src/components/header.js",
    validate: v => checkPath(v).error || null
  });
  if (raw == null) return;
  const { path } = checkPath(raw);
  try {
    const { data, error } = await sb.from(T.files).insert({ repository_id: S.repo.id, path, content: "", language: detectLanguage(path) }).select(FILE_COLS).single();
    if (error) throw error;
    addLocal([data]); toast(`✓ “${path}” criado`);
    await openFile(path);
  } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível criar o arquivo."), "err") }
}

async function promptNewFolder(prefix = S.dir ? S.dir + "/" : "") {
  if (!S.repo || !S.filesLoaded) return;
  const raw = await askText({
    title: "Nova pasta", label: "Caminho da pasta", value: prefix, okText: "Criar pasta",
    hint: "Ex.: src/components. Pastas vazias ficam guardadas por um marcador invisível.",
    validate: v => checkPath(v, { kind: "dir" }).error || null
  });
  if (raw == null) return;
  const { path } = checkPath(raw, { kind: "dir" });
  try {
    const { data, error } = await sb.from(T.files).insert({ repository_id: S.repo.id, path: path + "/" + PLACEHOLDER, content: "", language: "plaintext" }).select(FILE_COLS).single();
    if (error) throw error;
    expandTo(path + "/x"); if (!S.cur) S.dir = path;
    addLocal([data]); toast(`✓ Pasta “${path}” criada`);
  } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível criar a pasta."), "err") }
}

async function renameItem(path, type) {
  const remap = p => p === path || p.startsWith(path + "/") ? np + p.slice(path.length) : p;
  let np = path;
  const raw = await askText({
    title: type === "dir" ? "Renomear pasta" : "Renomear arquivo", label: "Novo caminho", value: path, okText: "Renomear", selectName: type === "file",
    hint: "Altere o nome ou o caminho para mover o item para outra pasta.",
    validate: v => {
      const r = checkPath(v, { kind: type, from: path }); if (r.error) return r.error;
      return type === "dir" && r.path.startsWith(path + "/") ? "Não é possível mover uma pasta para dentro dela mesma." : null;
    }
  });
  if (raw == null) return;
  np = checkPath(raw, { kind: type, from: path }).path;
  if (np === path) return;
  try {
    if (type === "file") {
      const meta = S.files.find(f => f.path === path), language = detectLanguage(np);
      const { data, error } = await sb.from(T.files).update({ path: np, language }).eq("id", meta.id).select(FILE_COLS).single();
      if (error) throw error;
      Object.assign(meta, data);
      if (S.cur?.id === meta.id) { S.cur.path = np; S.cur.language = language; editor.setLanguage(language); updateEdBar() }
    } else {
      const { error } = await sb.rpc("code_move_path", { p_repository_id: S.repo.id, p_from: path, p_to: np });
      if (error) throw error;
      S.expanded = new Set([...S.expanded].map(remap)); S.dir = remap(S.dir);
      if (S.cur) { S.cur.path = remap(S.cur.path); updateEdBar() }
      await loadFiles();                           // metadados atualizados (datas e revisões) de uma vez
    }
    S.repo.updated_at = new Date().toISOString(); S.recentStale = true;
    if (type === "file") { expandTo(np); rebuildTree() }
    refreshStats(); syncUrl(); toast("✓ Renomeado");
  } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível renomear."), "err") }
}

async function deleteItem(path, type) {
  const n = type === "dir" ? realFiles().filter(f => f.path.startsWith(path + "/")).length : 1;
  const ok = await askConfirm({
    title: type === "dir" ? "Excluir pasta?" : "Excluir arquivo?",
    message: type === "dir"
      ? `A pasta “${path}” e ${plural(n, "arquivo", "arquivos")} dentro dela serão apagados, junto com o histórico de versões. Esta ação não pode ser desfeita.`
      : `“${path}” será apagado, junto com o histórico de versões. Esta ação não pode ser desfeita.`,
    okText: "Excluir", danger: true
  });
  if (ok !== "ok") return;
  try {
    if (type === "file") {
      const { error } = await sb.from(T.files).delete().eq("id", S.files.find(f => f.path === path).id);
      if (error) throw error;
    } else {
      const { error } = await sb.rpc("code_delete_path", { p_repository_id: S.repo.id, p_path: path });
      if (error) throw error;
    }
    const inside = p => p === path || p.startsWith(path + "/");
    if (S.cur && inside(S.cur.path)) { editor.markClean(); S.cur = null; showPanelMode() }
    S.files = S.files.filter(f => !inside(f.path));
    if (inside(S.dir)) S.dir = parentOf(path);
    S.repo.updated_at = new Date().toISOString(); S.recentStale = true; S.hist.loaded = false; resetHistoryView();
    rebuildTree(); refreshStats(); syncUrl(); updateTitle();
    toast(type === "dir" ? "✓ Pasta excluída" : "✓ Arquivo excluído");
  } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível excluir."), "err") }
}

/** Envia arquivos de texto do computador para a pasta atual. */
async function uploadFiles(list) {
  if (!S.repo || !S.filesLoaded) return;
  let files = [...list]; if (!files.length) return;
  if (files.length > LIMITS.uploadFiles) { toast(`⚠️ Envie no máximo ${LIMITS.uploadFiles} arquivos por vez. Os demais foram ignorados.`, "warn"); files = files.slice(0, LIMITS.uploadFiles) }
  const prefix = S.dir ? S.dir + "/" : "", rows = [], skipped = [], seen = new Set();
  for (const f of files) {
    if (f.size > LIMITS.fileBytes) { skipped.push(`${f.name} (maior que 2 MB)`); continue }
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()) } catch { text = null }
    if (text == null || text.includes("\u0000")) { skipped.push(`${f.name} (não é um arquivo de texto)`); continue }
    const c = checkPath(prefix + f.name);
    if (c.error || seen.has(c.path)) { skipped.push(`${f.name} (${c.error ? c.error.replace(/\.$/, "").toLowerCase() : "nome repetido"})`); continue }
    seen.add(c.path); rows.push({ repository_id: S.repo.id, path: c.path, content: text, language: detectLanguage(c.path) });
  }
  if (rows.length) {
    try {
      const { data, error } = await sb.from(T.files).insert(rows).select(FILE_COLS);
      if (error) throw error;
      rows.forEach(r => expandTo(r.path)); addLocal(data);
      toast(`✓ ${plural(data.length, "arquivo enviado", "arquivos enviados")}`);
    } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível enviar os arquivos."), "err"); return }
  }
  if (skipped.length) toast("⚠️ Não enviados: " + skipped.slice(0, 3).join("; ") + (skipped.length > 3 ? ` e mais ${skipped.length - 3}` : ""), "warn");
}

/* ===================== HISTÓRICO DE VERSÕES ===================== */
function resetHistoryView() {
  S.hist.sel = null; S.hist.selItem = null;
  $("#hvBox").hidden = true; $("#hvEmpty").hidden = false; $(".ic-history").classList.remove("show-view");
}

async function loadHistory(append = false) {
  const h = S.hist; if (!S.repo || h.loading) return;
  if (!append && h.loaded) return renderHistory();
  if (!S.cur) h.onlyCurrent = false;
  const only = h.onlyCurrent && S.cur ? S.cur.id : null, repoId = S.repo.id;
  h.loading = true; if (!append) { h.items = []; h.more = false } renderHistory();
  try {
    let q = sb.from(T.versions).select("id,file_id,revision,language,size_bytes,created_at,code_files!inner(path,repository_id)")
      .eq("code_files.repository_id", repoId).order("created_at", { ascending: false }).order("revision", { ascending: false })
      .range(h.items.length, h.items.length + LIMITS.versionsPage - 1);
    if (only) q = q.eq("file_id", only);
    const { data, error } = await q; if (error) throw error;
    if (!S.repo || S.repo.id !== repoId) return;
    h.items = h.items.concat(data.map(v => ({ id: v.id, file_id: v.file_id, revision: v.revision, language: v.language, size_bytes: v.size_bytes, created_at: v.created_at, path: v.code_files.path })));
    h.more = data.length === LIMITS.versionsPage; h.loaded = true;
  } catch (e) { handleDataError(e, "Não foi possível carregar o histórico.") }
  h.loading = false; renderHistory();
}

function renderHistory() {
  const h = S.hist, host = $("#histList"), onlyCur = h.onlyCurrent && S.cur;
  $("#histFilterWrap").hidden = !S.cur; $("#histFilter").checked = !!onlyCur;
  $("#histTitle").textContent = onlyCur ? `Versões de ${baseName(S.cur.path)}` : "Versões anteriores";
  if (h.loading && !h.items.length) { host.innerHTML = '<div class="ic-sk-tree">' + "<i></i>".repeat(6) + "</div>"; return }
  const rows = [];
  if (onlyCur) rows.push({ current: true, file_id: S.cur.id, path: S.cur.path, revision: S.cur.revision, language: S.cur.language, size_bytes: S.cur.size_bytes, created_at: S.cur.updated_at });
  rows.push(...h.items);
  if (!h.items.length) {
    host.innerHTML = (rows.length ? itemsHtml(rows) : "") + emptyBlock({
      icon: "fa-solid fa-clock-rotate-left", title: "Nenhuma versão anterior",
      text: "Quando você salvar um arquivo com conteúdo diferente, a versão anterior fica guardada aqui."
    });
    return;
  }
  host.innerHTML = itemsHtml(rows) + (h.more ? '<div style="padding:12px;text-align:center"><button class="btn" data-a="more">Carregar mais</button></div>' : "");
}
function itemsHtml(rows) {
  return rows.map((v, i) => {
    const key = v.current ? "cur:" + v.file_id : v.id;
    return `<button class="ic-ver${S.hist.sel === key ? " sel" : ""}" data-key="${esc(key)}" data-i="${i}"><b title="${esc(v.path)}">${esc(v.path)}</b><small><span class="tag">${v.current ? "Versão atual · " : "Versão "}${v.revision}</span><span>${esc(fmtDateTime(v.created_at))}</span><span>${fmtSize(v.size_bytes)}</span></small></button>`;
  }).join("");
}

async function selectVersion(key) {
  const h = S.hist, onlyCur = h.onlyCurrent && S.cur;
  const all = (onlyCur ? [{ current: true, file_id: S.cur.id, path: S.cur.path, revision: S.cur.revision, language: S.cur.language, size_bytes: S.cur.size_bytes, created_at: S.cur.updated_at }] : []).concat(h.items);
  const item = all.find(v => (v.current ? "cur:" + v.file_id : v.id) === key); if (!item) return;
  const vw = ensureViewer(); if (!vw) return;
  h.sel = key; h.selItem = item; renderHistory();
  $("#hvEmpty").hidden = true; $("#hvBox").hidden = false; $(".ic-history").classList.add("show-view");
  $("#hvPath").textContent = item.path;
  $("#hvMeta").textContent = `${item.current ? "Versão atual" : "Versão " + item.revision} · ${item.current ? "salva" : "salva originalmente"} em ${fmtDateTime(item.created_at)} · ${fmtSize(item.size_bytes)}`;
  $("#hvRestore").hidden = !!item.current;
  $("#hvBox").setAttribute("aria-busy", "true");
  try {
    const r = item.current ? await sb.from(T.files).select("content,language").eq("id", item.file_id).single()
                           : await sb.from(T.versions).select("content,language").eq("id", item.id).single();
    if (r.error) throw r.error;
    if (h.sel !== key) return;                    // a pessoa já escolheu outra versão
    vw.load(r.data.content, r.data.language || detectLanguage(item.path)); refreshEditors();
  } catch (e) { handleDataError(e, "Não foi possível carregar essa versão.") }
  finally { $("#hvBox").removeAttribute("aria-busy") }
}

async function restoreVersion() {
  const it = S.hist.selItem; if (!it || it.current || !viewer) return;
  const ok = await askConfirm({
    title: "Restaurar esta versão?",
    message: `“${it.path}” voltará ao conteúdo da versão ${it.revision} (${fmtDateTime(it.created_at)}). O conteúdo atual será guardado no histórico, então nada se perde.`,
    okText: "Restaurar versão"
  });
  if (ok !== "ok") return;
  const isOpen = S.cur && S.cur.id === it.file_id;
  if (isOpen && !(await guardDirty())) return;
  const btn = $("#hvRestore"), html = btn.innerHTML; setBusy(btn, true, '<i class="fa-solid fa-spinner ic-spin"></i>&nbsp;Restaurando...');
  try {
    const content = viewer.getValue();            // texto exato da versão que está sendo exibida
    const { data, error } = await sb.from(T.files).update({ content, language: it.language }).eq("id", it.file_id).select("id,revision,updated_at,size_bytes").single();
    if (error) throw error;
    const meta = S.files.find(f => f.id === it.file_id);
    if (meta) Object.assign(meta, data, { language: it.language });
    if (isOpen) { Object.assign(S.cur, data, { language: it.language }); editor.load(content, it.language); updateEdBar() }
    S.repo.updated_at = data.updated_at; S.recentStale = true; S.hist.loaded = false;
    resetHistoryView(); rebuildTree(); refreshStats(); await loadHistory();
    toast("✓ Versão restaurada");
  } catch (e) { console.error(e); toast("❌ " + dbMessage(e, "Não foi possível restaurar a versão."), "err") }
  finally { setBusy(btn, false, html) }
}

/* ===================== EVENTOS ===================== */
const isPlainClick = e => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

function bindEvents() {
  /* tema, menu do usuário, conta */
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-tc]"); if (t) { S.theme = t.dataset.tc; savePrefs(); applyTheme() }
    if (!e.target.closest("#avBtn,#menu")) { $("#menu").hidden = true; $("#avBtn").setAttribute("aria-expanded", "false") }
    if (!e.target.closest("#btnAdd,#addMenu")) { $("#addMenu").hidden = true; $("#btnAdd").setAttribute("aria-expanded", "false") }
  });
  $("#avBtn").onclick = () => { const m = $("#menu"); m.hidden = !m.hidden; $("#avBtn").setAttribute("aria-expanded", String(!m.hidden)) };
  $("[data-acct]").onclick = () => { $("#menu").hidden = true; $("#acct").showModal() };
  $("#acClose").onclick = () => $("#acct").close();
  $("#outBtn").onclick = signOut;
  ["#acct", "#dlgRepo", "#dlgPrompt", "#dlgConfirm"].forEach(s => closeOnBackdrop($(s)));

  /* pesquisa do cabeçalho: repositórios no painel, arquivos dentro do repositório */
  $("#search").addEventListener("input", e => {
    if (S.view === "repo") { S.fileQ = e.target.value; renderExplorer() }
    else { S.q = e.target.value; renderDash() }
  });

  /* navegação interna sem recarregar */
  document.addEventListener("click", e => {
    const a = e.target.closest(".ic-logo,[data-nav=dash]");
    if (a && isPlainClick(e)) { e.preventDefault(); navigate({}) }
  });
  addEventListener("popstate", async () => {
    if (!S.user) return;
    if (!(await guardDirty())) { history.pushState(null, "", lastUrl); return }
    applyRoute();
  });
  addEventListener("beforeunload", e => { if (editor && S.cur && editor.isDirty()) { e.preventDefault(); e.returnValue = "" } });
  $("#btnRetrySetup").onclick = async () => { S.reposLoaded = false; await applyRoute() };

  /* painel */
  $("#btnNewRepo").onclick = openNewRepo;
  $("#filterSeg").onclick = e => { const b = e.target.closest("[data-f]"); if (b) { S.filter = b.dataset.f; renderDash() } };
  $("#repoList").onclick = e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    const row = a.closest(".ic-repo"), repo = row && S.repos.find(r => r.id === row.dataset.id);
    if (a.dataset.a === "open" && repo) navigate({ repo: repo.slug });
    else if (a.dataset.a === "fav" && repo) toggleFavorite(repo);
    else if (a.dataset.a === "new") openNewRepo();
    else if (a.dataset.a === "retry") loadRepos();
  };
  $(".ic-dash-side").onclick = e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    navigate({ repo: a.dataset.slug, file: a.dataset.a === "file" ? a.dataset.path : null });
  };
  $("#nrName").oninput = e => { $("#nrSlug").value = slugify(e.target.value); $("#nrErr").hidden = true };
  $("#nrCancel").onclick = () => $("#dlgRepo").close();
  $("#repoForm").onsubmit = submitNewRepo;

  /* cabeçalho do repositório */
  $("#rFav").onclick = () => S.repo && toggleFavorite(S.repo);
  $("#btnAdd").onclick = () => { const m = $("#addMenu"); m.hidden = !m.hidden; $("#btnAdd").setAttribute("aria-expanded", String(!m.hidden)) };
  $("#btnAddNew").onclick = () => { $("#addMenu").hidden = true; promptNewFile() };
  $("#btnAddUpload").onclick = () => { $("#addMenu").hidden = true; $("#uploadInput").click() };
  $("#uploadInput").onchange = async e => { const files = e.target.files; await uploadFiles(files); e.target.value = "" };
  $("#btnNewFolder").onclick = () => promptNewFolder();
  $("#btnRepoSettings").onclick = () => setTab("settings");
  $("#repoTabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab) };

  /* explorador */
  $("#btnExpNewFile").onclick = () => promptNewFile();
  $("#btnExpNewFolder").onclick = () => promptNewFolder();
  [$("#btnExpClose"), $("#expBackdrop")].forEach(b => b.onclick = () => openExplorer(false));
  [$("#edToggleExp"), $("#dirToggleExp")].forEach(b => b.onclick = () => openExplorer(true));
  $("#tree").onclick = e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    const row = a.closest(".ic-row"), path = row?.dataset.path, type = row?.dataset.type;
    switch (a.dataset.a) {
      case "toggle": S.expanded.has(path) ? S.expanded.delete(path) : S.expanded.add(path); S.dir = path; renderExplorer(); renderDir(); break;
      case "open": openFile(path); break;
      case "newfile": promptNewFile(path ? path + "/" : undefined); break;
      case "rename": renameItem(path, type); break;
      case "del": deleteItem(path, type); break;
    }
  };
  $("#dirList").onclick = e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    const path = a.dataset.path;
    switch (a.dataset.a) {
      case "dir": S.dir = path; expandTo(path + "/x"); renderDir(); renderExplorer(); break;
      case "file": openFile(path); break;
      case "newfile": promptNewFile(); break;
      case "newfolder": promptNewFolder(); break;
      case "upload": $("#uploadInput").click(); break;
    }
  };
  $("#dirCrumb").onclick = e => { const b = e.target.closest("[data-d]"); if (b) { S.dir = b.dataset.d; renderDir(); renderExplorer() } };

  /* barra do editor */
  $("#edSave").onclick = () => saveFile();
  $("#edClose").onclick = closeFile;
  $("#edFull").onclick = () => toggleFullscreen();
  $("#edWrap").onclick = toggleWrap;

  /* histórico */
  $("#histFilter").onchange = e => { S.hist.onlyCurrent = e.target.checked; S.hist.loaded = false; resetHistoryView(); loadHistory() };
  $("#histList").onclick = e => {
    if (e.target.closest("[data-a=more]")) return loadHistory(true);
    const v = e.target.closest(".ic-ver"); if (v) selectVersion(v.dataset.key);
  };
  $("#hvRestore").onclick = restoreVersion;
  $("#hvBack").onclick = () => $(".ic-history").classList.remove("show-view");

  /* configurações */
  $("#setForm").onsubmit = saveSettings;
  $("#setName").oninput = e => { $("#setSlug").value = slugify(e.target.value); $("#setErr").hidden = true };
  $("#btnDeleteRepo").onclick = deleteRepository;

  /* atalhos globais (o CodeMirror trata Ctrl/Cmd+S e Ctrl/Cmd+F quando o editor está em foco) */
  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s" && S.view === "repo" && S.tab === "code" && S.cur) { e.preventDefault(); saveFile(); return }
    if (e.key === "Escape") {
      if (S.fullscreen) toggleFullscreen(false);
      else if ($("#explorer").classList.contains("open")) openExplorer(false);
    }
  });
}

/* ===================== INICIALIZAÇÃO ===================== */
function init() {
  loadPrefs(); S.wrap = !!store.get("innovva.code.prefs", {}).wrap; $("#edWrap").setAttribute("aria-pressed", S.wrap);
  initializeTheme(); bindEvents();
  if (typeof supabaseClient === "undefined" || !window.supabase) { console.error("Cliente Supabase indisponível (login.js)."); showLogin(); return }
  sb = supabaseClient;
  if (typeof showLoadingModal === "function") showLoadingModal("Carregando...", "Verificando sua conta");
  checkAuthentication().catch(e => { console.error(e); hideLoading(); showLogin() });
}
init();
})();
