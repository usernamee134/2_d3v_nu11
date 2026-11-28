/*
 * 2_d3v_nu11 — plain site
 * БЕЗОПАСНОСТЬ: данные из JSON и API выводятся через textContent.
 * innerHTML — только для markdown райтапов, после DOMPurify.
 * Райтап грузится только если slug есть в writeups.json.
 */
"use strict";

if (window.top !== window.self) { document.documentElement.style.display = "none"; throw new Error("framed"); }

const CATS = ["pwn", "web", "rev", "crypto", "forensics", "misc"];
const S = { site: {}, team: { members: [] }, ctfs: [], writeups: [], widget: null, lanyard: {}, filter: "all" };
const $ = (id) => document.getElementById(id);

/* ---------- helpers ---------- */

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "href") n.setAttribute("href", safeUrl(v));
    else if (k === "src") { const s = safeImg(v); if (s) n.setAttribute("src", s); }
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
function safeUrl(u) {
  try {
    if (typeof u !== "string") return "#";
    if (u.startsWith("#")) return u;
    const url = new URL(u, location.href);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "#";
  } catch { return "#"; }
}
function safeImg(u) {
  try {
    const url = new URL(u, location.href);
    if (url.origin === location.origin) return url.href;
    return url.protocol === "https:" && url.hostname === "cdn.discordapp.com" ? url.href : "";
  } catch { return ""; }
}
function isInvite(u) {
  try { const x = new URL(u); return x.protocol === "https:" && ["discord.com", "discord.gg"].includes(x.hostname); }
  catch { return false; }
}
const isSnowflake = (s) => typeof s === "string" && /^\d{15,21}$/.test(s);
const isSlug = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,80}$/.test(s);
const byDateDesc = (a, b) => String(b.date).localeCompare(String(a.date));
const ext = (label, url) => el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: label });

async function getJSON(url) {
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function tryJSON(url, fallback) {
  try { return await getJSON(url); } catch { return fallback; }
}

/* ---------- discord ---------- */

function memberStatus(m) {
  const l = S.lanyard[m.id];
  if (l && typeof l.discord_status === "string") return l.discord_status;
  const hit = (S.widget?.members || []).find((x) => String(x.username).toLowerCase() === String(m.nick).toLowerCase());
  return hit && ["online", "idle", "dnd"].includes(hit.status) ? hit.status : "offline";
}
function avatarUrl(m) {
  const u = S.lanyard[m.id]?.discord_user;
  return u?.avatar && /^(a_)?[0-9a-f]{32}$/.test(u.avatar) ? `https://cdn.discordapp.com/avatars/${m.id}/${u.avatar}.png?size=96` : null;
}
function inviteUrl() {
  if (S.widget && isInvite(S.widget.instant_invite)) return S.widget.instant_invite;
  return isInvite(S.site.invite_fallback) ? S.site.invite_fallback : null;
}
async function loadDiscord() {
  const jobs = [];
  if (isSnowflake(S.team.server_id)) {
    jobs.push(tryJSON(`https://discord.com/api/guilds/${S.team.server_id}/widget.json`, null).then((w) => { S.widget = w; }));
  }
  for (const m of S.team.members || []) {
    if (!isSnowflake(m.id)) continue;
    jobs.push(tryJSON(`https://api.lanyard.rest/v1/users/${m.id}`, null).then((j) => { S.lanyard[m.id] = j?.success ? j.data : null; }));
  }
  await Promise.all(jobs);
  renderJoin(); renderStats(); renderTeam();
}

/* ---------- render ---------- */

function renderJoin() {
  const inv = inviteUrl();
  for (const a of document.querySelectorAll(".join-link")) {
    if (inv) { a.setAttribute("href", safeUrl(inv)); a.hidden = false; } else a.hidden = true;
  }
}

function renderStats() {
  const on = S.widget ? Number(S.widget.presence_count) || 0 : null;
  const items = [[S.ctfs.length, "CTFs"], [S.writeups.length, "writeups"], [S.team.members?.length || 0, "members"]];
  if (on != null) items.push([on, "online"]);
  $("stats").replaceChildren(...items.map(([n, k]) => el("li", {}, el("b", { text: String(n) }), el("span", { text: k }))));
}

function renderAbout() {
  $("tagline").textContent = S.site.tagline || "";
  const lines = Array.isArray(S.site.about) ? S.site.about : [];
  $("about-text").replaceChildren(...lines.map((t) => el("p", { text: String(t) })));
}

function renderTeam() {
  const ms = S.team.members || [];
  if (!ms.length) { $("team-list").replaceChildren(el("p", { class: "empty", text: "no members listed." })); return; }
  $("team-list").replaceChildren(...ms.map((m) => {
    const st = memberStatus(m), av = avatarUrl(m), l = S.lanyard[m.id];
    const nick = String(m.nick || "?");
    const card = el("div", { class: "card" },
      el("div", { class: "card-h" },
        av ? el("img", { class: "av", src: av, alt: "" }) : el("div", { class: "av av-ph", text: nick[0].toUpperCase() }),
        el("div", {}, el("h3", { text: nick }), el("span", { class: `status ${st}`, text: st }))));
    const act = (l?.activities || []).find((a) => a.type === 4 && a.state) || (l?.activities || []).find((a) => a.type === 0 && a.name);
    if (act) card.append(el("p", { class: "act", text: act.type === 4 ? act.state : `playing ${act.name}` }));
    if (m.bio) card.append(el("p", { text: String(m.bio) }));
    const links = (m.links || []).filter((x) => x && x.label && x.url);
    if (links.length) card.append(el("div", { class: "links" }, ...links.map((x) => ext(String(x.label), x.url))));
    return card;
  }));
}

function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th";
  return `${n}${s}`;
}
function placeCell(c) {
  const p = Number(c.place), t = Number(c.total);
  if (!Number.isInteger(p) || p < 1) return el("td", { class: "num", text: "—" });
  return el("td", { class: "place" },
    el("b", { class: p <= 3 ? "podium" : "", text: ordinal(p) }),
    Number.isInteger(t) && t > 0 ? el("span", { class: "of", text: ` of ${t}` }) : null);
}

function renderRating() {
  const r = S.site.rating;
  const box = $("rating");
  const ok = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
  if (!r || !ok(r.global)) { box.hidden = true; return; }
  const items = [[`#${r.global}`, "global"]];
  if (ok(r.country)) items.push([`#${r.country}`, String(r.country_name || "country")]);
  if (ok(r.points)) items.push([String(r.points), "rating pts"]);
  const src = el("p", { class: "rating-src" }, `CTFtime ${r.year || ""} · `,
    S.site.ctftime ? ext("profile →", S.site.ctftime) : "");
  box.replaceChildren(el("ul", {}, ...items.map(([n, k]) => el("li", {}, el("b", { text: n }), el("span", { text: k })))), src);
  box.hidden = false;
}

function renderCtfs() {
  const rows = [...S.ctfs].sort(byDateDesc);
  if (!rows.length) {
    $("ctf-list").replaceChildren(el("tr", {}, el("td", { colspan: "4", class: "empty", text: "soon™" })));
    return;
  }
  $("ctf-list").replaceChildren(...rows.map((c) => el("tr", {},
    el("td", {}, c.url ? ext(String(c.name), c.url) : String(c.name)),
    el("td", { class: "num", text: String(c.date || "") }),
    placeCell(c),
    el("td", { class: "num", text: c.points != null ? String(c.points) : "—" }))));
}

function renderFilters() {
  const used = CATS.filter((c) => S.writeups.some((w) => w.category === c));
  const opts = ["all", ...used];
  $("filters").replaceChildren(...opts.map((c) => el("button", {
    type: "button", "aria-pressed": String(S.filter === c), text: c,
    onclick: () => { S.filter = c; renderFilters(); renderWriteups(); },
  })));
}

function renderWriteups() {
  const list = [...S.writeups].sort(byDateDesc).filter((w) => S.filter === "all" || w.category === S.filter);
  if (!list.length) { $("wu-list").replaceChildren(el("li", { class: "empty", text: "none yet." })); return; }
  $("wu-list").replaceChildren(...list.map((w) => el("li", {},
    el("a", { href: `#/writeups/${w.slug}` },
      el("span", { class: "tag", text: String(w.category || "misc") }),
      el("span", { class: "wu-title", text: String(w.title) }),
      el("span", { class: "wu-sub", text: [w.ctf, w.date, w.author && `by ${w.author}`].filter(Boolean).join(" · ") })))));
}

/* ---------- writeup view ---------- */

DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A" && n.getAttribute("href") && !n.getAttribute("href").startsWith("#")) {
    n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer");
  }
});

async function showWriteup(slug) {
  const w = S.writeups.find((x) => x.slug === slug);
  $("home").hidden = true; $("article").hidden = false;
  window.scrollTo(0, 0);
  if (!w || !isSlug(w.slug)) {
    $("wu-meta").textContent = "";
    $("wu-body").replaceChildren(el("p", { text: "writeup not found." }));
    return;
  }
  document.title = `${w.title} — 2_d3v_nu11`;
  $("wu-meta").textContent = [w.ctf, w.category, w.date, w.author && `by ${w.author}`].filter(Boolean).join(" · ");
  $("wu-body").replaceChildren(el("p", { class: "empty", text: "loading…" }));
  try {
    const r = await fetch(`writeups/${w.slug}.md`, { credentials: "omit" });
    if (!r.ok) throw new Error(r.status);
    const html = marked.parse(await r.text(), { gfm: true });
    $("wu-body").innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input"] });
  } catch {
    $("wu-body").replaceChildren(el("p", { text: "failed to load writeup." }));
  }
}

function showHome() {
  document.title = "2_d3v_nu11 — CTF team";
  const wasArticle = !$("article").hidden;
  $("article").hidden = true; $("home").hidden = false;
  const id = location.hash.slice(1);
  const target = id && /^[a-z]+$/.test(id) ? document.getElementById(id) : null;
  if (target) target.scrollIntoView();
  else if (wasArticle) window.scrollTo(0, 0);
}

function route() {
  const m = decodeURIComponent(location.hash).match(/^#\/writeups\/([a-z0-9_-]+?)(?:\.md)?$/);
  if (m) showWriteup(m[1]); else showHome();
}

/* ---------- boot ---------- */

async function boot() {
  const [site, team, ctfs, writeups] = await Promise.all([
    tryJSON("data/site.json", {}), tryJSON("data/team.json", { members: [] }),
    tryJSON("data/ctfs.json", []), tryJSON("data/writeups.json", []),
  ]);
  S.site = site || {};
  S.team = team && Array.isArray(team.members) ? team : { members: [] };
  S.ctfs = Array.isArray(ctfs) ? ctfs : [];
  S.writeups = (Array.isArray(writeups) ? writeups : []).filter((w) => w && isSlug(w.slug) && w.title);

  renderAbout(); renderJoin(); renderRating(); renderStats(); renderTeam(); renderCtfs(); renderFilters(); renderWriteups();
  window.addEventListener("hashchange", route);
  route();
  loadDiscord();
}
boot();
