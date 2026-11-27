/*
 * 2_d3v_nu11 site
 * ПРАВИЛО БЕЗОПАСНОСТИ: данные извне (Discord, Lanyard, JSON) выводятся ТОЛЬКО
 * через textContent / el(). innerHTML используется в одном месте — для markdown,
 * и только после DOMPurify.
 */
"use strict";

// защита от встраивания сайта в чужой iframe (clickjacking)
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  throw new Error("framed");
}

const LANYARD_POLL_MS = 30_000;
const WIDGET_POLL_MS = 60_000;
const CATEGORIES = ["pwn", "web", "rev", "crypto", "forensics", "misc"];

const state = { site: null, team: null, ctfs: [], writeups: [], widget: null, lanyard: {} };

/* ---------- helpers ---------- */

// безопасное создание элементов: текст всегда через textContent
function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "href") n.setAttribute("href", safeUrl(v));
    else if (k === "src") n.setAttribute("src", safeImg(v));
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

// пропускаем только http(s) и локальные #/относительные ссылки — никаких javascript:
function safeUrl(u) {
  try {
    if (typeof u !== "string") return "#";
    if (u.startsWith("#")) return u;
    const url = new URL(u, location.href);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "#";
  } catch { return "#"; }
}

// картинки только с доверенных хостов (совпадает с CSP)
const IMG_HOSTS = ["cdn.discordapp.com", "i.scdn.co"];
function safeImg(u) {
  try {
    const url = new URL(u, location.href);
    if (url.origin === location.origin) return url.href;
    return url.protocol === "https:" && IMG_HOSTS.includes(url.hostname) ? url.href : "";
  } catch { return ""; }
}

const isDiscordInvite = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && ["discord.com", "discord.gg"].includes(url.hostname);
  } catch { return false; }
};

const isSnowflake = (id) => typeof id === "string" && /^\d{15,21}$/.test(id);
const isSlug = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,80}$/.test(s);

async function getJSON(url) {
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

function prompt(path = "~") {
  return el("span", { class: "prompt" }, "root@2_d3v_nu11:", el("b", { text: path }), "$");
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- home: терминал с печатью ---------- */

async function runTerminal() {
  const term = document.getElementById("term");
  term.replaceChildren();
  const s = state.site;
  const script = [
    ["whoami", s.tagline],
    ["cat stats.txt", `ctfs_played: ${state.ctfs.length}   writeups: ${state.writeups.length}   members: ${state.team.members.length}`],
  ];
  for (const [cmd, out] of script) {
    const cmdSpan = el("span");
    term.append(el("div", { class: "ln" }, prompt(), " ", cmdSpan));
    if (reducedMotion) cmdSpan.textContent = cmd;
    else for (const ch of cmd) { cmdSpan.textContent += ch; await sleep(45); }
    await sleep(reducedMotion ? 0 : 200);
    term.append(el("div", { class: "out", text: out }));
  }
  term.append(el("div", { class: "ln" }, prompt(), " ", el("span", { class: "cur" })));
}

/* ---------- Discord widget ---------- */

async function loadWidget() {
  try {
    state.widget = await getJSON(`https://discord.com/api/guilds/${state.team.server_id}/widget.json`);
  } catch (e) {
    console.warn("widget:", e);
    state.widget = null;
  }
  renderServerCard();
  renderMembers();
  renderJoin();
}

function inviteUrl() {
  const w = state.widget;
  if (w && isDiscordInvite(w.instant_invite)) return w.instant_invite;
  if (isDiscordInvite(state.site.invite_fallback)) return state.site.invite_fallback;
  return null;
}

function renderServerCard() {
  const card = document.getElementById("server-card");
  const w = state.widget;
  const kids = [el("h4", { text: "// discord.server" })];
  if (!w) {
    kids.push(el("div", { class: "mut", text: "> widget unavailable" }));
  } else {
    const online = Array.isArray(w.members) ? w.members : [];
    kids.push(
      el("div", { class: "row" },
        el("div", { class: "srv", text: String(w.name || "?").charAt(0).toUpperCase() }),
        el("div", {},
          el("div", { class: "name", text: w.name }),
          el("div", { class: "st" },
            el("span", { class: "c-online", text: "● " }), `${Number(w.presence_count) || 0} online`))),
      el("div", { class: "act" },
        el("div", {}, "> online: ", el("span", { text: online.map((m) => m.username).slice(0, 6).join(", ") || "nobody" }))),
    );
  }
  const inv = inviteUrl();
  if (inv) kids.push(el("a", { class: "btn f", href: inv, target: "_blank", rel: "noopener noreferrer", text: "join server →" }));
  card.replaceChildren(...kids);
}

/* ---------- Lanyard (live-профили) ---------- */

async function loadLanyard() {
  await Promise.all(state.team.members.map(async (m) => {
    if (!isSnowflake(m.id)) return;
    try {
      const j = await getJSON(`https://api.lanyard.rest/v1/users/${m.id}`);
      state.lanyard[m.id] = j.success ? j.data : null;
    } catch { state.lanyard[m.id] = null; }
  }));
  renderMembers();
}

// статус: Lanyard → иначе ищем ник в списке онлайн из виджета → иначе offline
function memberStatus(m) {
  const l = state.lanyard[m.id];
  if (l && typeof l.discord_status === "string") return l.discord_status;
  const online = state.widget?.members || [];
  const hit = online.find((x) => String(x.username).toLowerCase() === m.nick.toLowerCase());
  return hit && ["online", "idle", "dnd"].includes(hit.status) ? hit.status : "offline";
}

function avatarFor(m) {
  const l = state.lanyard[m.id];
  const u = l?.discord_user;
  if (u?.avatar && /^(a_)?[0-9a-f]{32}$/.test(u.avatar)) {
    return `https://cdn.discordapp.com/avatars/${m.id}/${u.avatar}.png?size=128`;
  }
  return null;
}

function activityLines(m) {
  const l = state.lanyard[m.id];
  const out = [];
  if (!l) {
    out.push(el("div", {}, "> ", el("span", { class: "mut", text: "live status: off" })));
    return out;
  }
  for (const a of l.activities || []) {
    if (a.type === 4 && a.state) out.push(el("div", {}, "> status: ", el("span", { text: a.state })));
    else if (a.type === 0 && a.name) {
      out.push(el("div", {}, "> playing: ", el("span", { text: a.name })));
      if (a.details) out.push(el("div", {}, "> ", el("span", { text: a.details })));
    }
  }
  if (l.listening_to_spotify && l.spotify) {
    const s = l.spotify;
    const img = safeImg(s.album_art_url) ? el("img", { src: s.album_art_url, alt: "" }) : null;
    out.push(el("div", { class: "spot" }, img,
      el("div", {}, el("div", {}, "♪ ", el("span", { text: s.song })), el("div", { text: s.artist }))));
  }
  if (!out.length) out.push(el("div", {}, "> ", el("span", { class: "mut", text: "idle" })));
  return out;
}

function memberCard(m, idx, full = false) {
  const st = memberStatus(m);
  const av = avatarFor(m);
  const avatar = el("div", { class: "av" },
    av ? el("img", { src: av, alt: "" }) : m.nick.charAt(0).toUpperCase(),
    el("i", { class: `st-dot s-${st}` }));
  const kids = [
    el("h4", { text: `// member[${idx}]` }),
    el("div", { class: "row" }, avatar,
      el("div", { class: "minw0" },
        el("div", { class: "name", text: m.nick }),
        el("div", { class: `st c-${st}`, text: `${st === "offline" ? "○" : "●"} ${st}` }))),
    el("div", { class: "act" }, ...activityLines(m)),
  ];
  if (full) {
    if (m.bio) kids.push(el("div", { class: "out", text: m.bio }));
    const links = (m.links || []).filter((x) => x && x.label && x.url);
    if (links.length) kids.push(el("div", { class: "links" },
      links.map((x) => el("a", { href: x.url, target: "_blank", rel: "noopener noreferrer", text: `[${x.label}]` }))));
  }
  return kids;
}

function renderMembers() {
  if (!state.team) return;
  document.querySelectorAll("#page-home .member-card").forEach((c) => {
    const i = Number(c.dataset.idx);
    const m = state.team.members[i];
    if (m) c.replaceChildren(...memberCard(m, i)); else c.remove();
  });
  const grid = document.getElementById("team-grid");
  grid.replaceChildren(...state.team.members.map((m, i) => el("div", { class: "card" }, ...memberCard(m, i, true))));
}

/* ---------- writeups ---------- */

let currentFilter = "all";

function renderWriteupList() {
  const flt = document.getElementById("flt");
  flt.replaceChildren(...["all", ...CATEGORIES].map((c) =>
    el("button", { class: c === currentFilter ? "on" : "", text: c, onclick: () => { currentFilter = c; renderWriteupList(); } })));
  document.getElementById("flt-cur").textContent = currentFilter;

  const list = state.writeups
    .filter((w) => currentFilter === "all" || w.category === currentFilter)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const tbody = document.getElementById("wu-list");
  if (!list.length) {
    tbody.replaceChildren(el("tr", {}, el("td", { colspan: "4", class: "mut", text: "total 0" })));
    return;
  }
  tbody.replaceChildren(...list.map((w) => {
    const cat = CATEGORIES.includes(w.category) ? w.category : "misc";
    return el("tr", { class: "click", onclick: () => { location.hash = `#writeups/${w.slug}`; } },
      el("td", {}, el("span", { class: `tag t-${cat}`, text: cat })),
      el("td", { class: "mut", text: w.date }),
      el("td", {}, el("a", { href: `#writeups/${w.slug}`, text: `${w.ctf} / ${w.title}` })),
      el("td", { class: "mut hide-sm", text: w.author || "" }));
  }));
}

async function showWriteup(slug) {
  const body = document.getElementById("wu-body");
  const meta = state.writeups.find((w) => w.slug === slug);
  // грузим только файлы, которые есть в writeups.json — никаких произвольных путей
  if (!meta || !isSlug(slug)) {
    document.getElementById("wu-file").textContent = "???";
    body.replaceChildren(el("p", { class: "mut", text: "cat: no such file or directory" }));
    return;
  }
  document.getElementById("wu-file").textContent = `${slug}.md`;
  body.replaceChildren(el("p", { class: "mut", text: "loading..." }));
  try {
    const r = await fetch(`writeups/${slug}.md`, { credentials: "omit" });
    if (!r.ok) throw new Error(r.status);
    const md = await r.text();
    const html = marked.parse(md, { gfm: true });
    // DOMPurify вырезает <script>, on*-обработчики, javascript: ссылки и т.д.
    body.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input"] });
    body.prepend(el("p", { class: "meta", text: `ctf: ${meta.ctf} · cat: ${meta.category} · date: ${meta.date}${meta.author ? " · by " + meta.author : ""}` }));
  } catch (e) {
    body.replaceChildren(el("p", { class: "mut", text: `cat: ${slug}.md: read error` }));
  }
}

// внешние ссылки в райтапах открываем в новой вкладке без доступа к opener
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.getAttribute("href") && !node.getAttribute("href").startsWith("#")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

/* ---------- CTFs ---------- */

function renderCtfs() {
  const tbody = document.getElementById("ctf-list");
  const list = [...state.ctfs].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!list.length) {
    tbody.replaceChildren(el("tr", {}, el("td", { colspan: "5", class: "mut", text: "no results yet. soon™" })));
  } else {
    tbody.replaceChildren(...list.map((c) => {
      const wus = state.writeups.filter((w) => w.ctf === c.name);
      return el("tr", {},
        el("td", {}, c.url ? el("a", { href: c.url, target: "_blank", rel: "noopener noreferrer", text: c.name }) : c.name),
        el("td", { class: "mut", text: c.date }),
        el("td", { class: "place", text: c.place && c.total ? `${c.place}/${c.total}` : (c.place || "-") }),
        el("td", { text: c.points ?? "-" }),
        el("td", { class: "hide-sm" }, wus.length
          ? el("a", { href: "#writeups", text: `[${wus.length}]`, onclick: () => { currentFilter = "all"; } })
          : el("span", { class: "mut", text: "-" })));
    }));
  }
  const ct = document.getElementById("ctftime-link");
  ct.replaceChildren();
  if (state.site.ctftime) {
    ct.append(el("div", { class: "ln" }, el("a", { class: "btn", href: state.site.ctftime, target: "_blank", rel: "noopener noreferrer", text: "ctftime profile →" })));
  }
}

/* ---------- join ---------- */

function renderJoin() {
  if (!state.site) return;
  document.getElementById("join-text").textContent = (state.site.join || []).map((l) => `> ${l}`).join("\n");
  const box = document.getElementById("join-btn");
  const inv = inviteUrl();
  box.replaceChildren(inv
    ? el("a", { class: "btn f", href: inv, target: "_blank", rel: "noopener noreferrer", text: "apply via discord →" })
    : el("span", { class: "mut", text: "> invite link unavailable" }));
}

/* ---------- роутинг ---------- */

const PAGES = ["home", "team", "writeups", "writeup", "ctfs", "join"];
const TITLES = { home: "~", team: "~/team", writeups: "~/writeups", writeup: "~/writeups", ctfs: "~/ctfs", join: "~" };

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  let page = "home", arg = null;
  if (h.startsWith("writeups/")) { page = "writeup"; arg = h.slice(9); }
  else if (PAGES.includes(h) && h !== "writeup") page = h;

  for (const p of PAGES) document.getElementById(`page-${p}`).hidden = p !== page;
  const navKey = page === "writeup" ? "writeups" : page;
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.route === navKey));
  document.getElementById("win-title").textContent = `root@2_d3v_nu11: ${TITLES[page]}`;

  if (page === "writeups") renderWriteupList();
  if (page === "writeup") showWriteup(arg);
  window.scrollTo(0, 0);
}

/* ---------- старт ---------- */

async function init() {
  document.getElementById("year").textContent = new Date().getFullYear();
  try {
    [state.site, state.team, state.ctfs, state.writeups] = await Promise.all([
      getJSON("data/site.json"), getJSON("data/team.json"), getJSON("data/ctfs.json"), getJSON("data/writeups.json"),
    ]);
  } catch (e) {
    document.getElementById("term").replaceChildren(el("div", { class: "out", text: `error: ${e.message}` }));
    return;
  }
  state.writeups = state.writeups.filter((w) => isSlug(w.slug));

  window.addEventListener("hashchange", route);
  route();
  renderMembers();
  renderCtfs();
  renderJoin();
  runTerminal();

  await loadWidget();
  await loadLanyard();
  setInterval(loadLanyard, LANYARD_POLL_MS);
  setInterval(loadWidget, WIDGET_POLL_MS);
}

init();
