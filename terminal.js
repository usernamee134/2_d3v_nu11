/*
 * 2_d3v_nu11 — web shell
 * БЕЗОПАСНОСТЬ: всё, что ввёл пользователь или пришло из API, выводится через textContent.
 * Никакого eval. innerHTML — только для markdown райтапов, после DOMPurify.
 * Файловая система виртуальная: путь из ввода никогда не превращается в URL напрямую.
 */
"use strict";

if (window.top !== window.self) { document.documentElement.style.display = "none"; throw new Error("framed"); }

const HOME = "/home/guest";
const CATS = ["pwn", "web", "rev", "crypto", "forensics", "misc"];
const S = { site: null, team: null, ctfs: [], writeups: [], widget: null, lanyard: {}, cwd: HOME, hist: [], hpos: 0, busy: false, fs: null };

const $ = (id) => document.getElementById(id);
const OUT = $("out"), INPUT = $("cmd"), TERM = $("term");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= helpers ================= */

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
const IMG_HOSTS = ["cdn.discordapp.com", "i.scdn.co"];
function safeImg(u) {
  try {
    const url = new URL(u, location.href);
    if (url.origin === location.origin) return url.href;
    return url.protocol === "https:" && IMG_HOSTS.includes(url.hostname) ? url.href : "";
  } catch { return ""; }
}
function isInvite(u) {
  try { const x = new URL(u); return x.protocol === "https:" && ["discord.com", "discord.gg"].includes(x.hostname); }
  catch { return false; }
}
const isSnowflake = (s) => typeof s === "string" && /^\d{15,21}$/.test(s);
const isSlug = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,80}$/.test(s);
async function getJSON(url) {
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
const extLink = (label, url) => el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: label });

/* ================= output ================= */

let SINK = null;
function line(...kids) { const d = el("div", { class: "ln" }, ...kids); (SINK || OUT).append(d); return d; }
function txt(s, cls = "") { return line(el("span", { class: cls, text: s })); }
function err(s) { txt(s, "err"); return false; }
function cl(label, cmd, cls = "") {
  return el("a", { class: `cl ${cls}`, href: "#", text: label, onclick: (e) => { e.preventDefault(); typeAndRun(cmd); } });
}
function scrollDown() { TERM.scrollTop = TERM.scrollHeight; }

const disp = (abs) => abs === HOME ? "~" : abs.startsWith(HOME + "/") ? "~" + abs.slice(HOME.length) : abs;
function ps1Node() {
  return el("span", { class: "ps1" }, el("span", { class: "u", text: "guest@2_d3v_nu11" }), ":", el("span", { class: "p", text: disp(S.cwd) }), "$ ");
}
function updatePrompt() {
  $("ps1").replaceChildren(...ps1Node().childNodes);
  $("title").textContent = `guest@2_d3v_nu11: ${disp(S.cwd)}`;
}

/* ================= virtual FS ================= */

const F = (content, extra = {}) => ({ type: "file", content, ...extra });
const D = (children, extra = {}) => ({ type: "dir", children, ...extra });

function buildFS() {
  const team = {};
  for (const m of S.team.members) team[`${m.nick}.txt`] = F(() => memberText(m));
  const wu = {};
  for (const w of S.writeups) wu[`${w.slug}.md`] = F(() => renderWriteup(w), { writeup: w.slug });
  const home = D({
    "about.txt": F(aboutText),
    "ctfs.txt": F(ctfText),
    "join.sh": F(() => "#!/bin/sh\n# run it: ./join.sh", { exec: joinRun }),
    ".secret": F(secretText),
    "team": D(team),
    "writeups": D(wu),
  });
  return D({
    home: D({ guest: home }),
    etc: D({ passwd: F(passwdText), motd: F(() => "be nice. hack legally.") }),
    root: D({}, { locked: true }),
    tmp: D({}),
  });
}
function norm(p) {
  if (!p || p === "~") return HOME;
  if (p.startsWith("~/")) p = HOME + p.slice(1);
  if (!p.startsWith("/")) p = S.cwd + "/" + p;
  const parts = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return "/" + parts.join("/");
}
function lookup(abs) {
  let n = S.fs;
  if (abs === "/") return n;
  for (const seg of abs.slice(1).split("/")) {
    if (n.type !== "dir" || n.locked || !Object.hasOwn(n.children, seg)) return null;
    n = n.children[seg];
  }
  return n;
}
function expandGlob(tok) {
  if (!tok.includes("*")) return [tok];
  const i = tok.lastIndexOf("/");
  const dirPart = i >= 0 ? (tok.slice(0, i) || "/") : ".";
  const pat = tok.slice(i + 1);
  const re = new RegExp("^" + pat.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
  const n = lookup(norm(dirPart));
  if (!n || n.type !== "dir") return [tok];
  const names = Object.keys(n.children).filter((x) => !x.startsWith(".") && re.test(x)).sort();
  return names.length ? names.map((x) => (i >= 0 ? tok.slice(0, i + 1) : "") + x) : [tok];
}
function entry(name, node, abs) {
  if (node.type === "dir") return cl(name + "/", `cd ${disp(abs)} && ls`, "dir");
  if (node.exec) return cl(name, disp(abs), "exe");
  return cl(name, `cat ${disp(abs)}`, name.startsWith(".") ? "hid" : "");
}
const perms = (n) => n.type === "dir" ? (n.locked ? "drwx------" : "drwxr-xr-x") : n.exec ? "-rwxr-xr-x" : "-rw-r--r--";

/* ================= file contents ================= */

function aboutText() {
  const s = S.site;
  return [s.tagline, "", ...(s.about || []), "", "→ ./join.sh"].join("\n");
}
function ctfText() {
  if (!S.ctfs.length) return "no ctfs yet. soon™";
  const rows = [...S.ctfs].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const wrap = el("div");
  wrap.append(el("div", { class: "ln mut", text: `${"CTF".padEnd(22)}${"DATE".padEnd(13)}${"PLACE".padEnd(11)}POINTS` }));
  for (const c of rows) {
    const name = String(c.name).slice(0, 20).padEnd(22);
    const place = c.place && c.total ? `${c.place}/${c.total}` : String(c.place ?? "-");
    const wus = S.writeups.filter((w) => w.ctf === c.name);
    wrap.append(el("div", { class: "ln" },
      c.url ? extLink(name, c.url) : name,
      el("span", { class: "mut", text: String(c.date).padEnd(13) }),
      el("span", { class: "acc", text: place.padEnd(11) }),
      String(c.points ?? "-"),
      wus.length ? el("span", {}, "   ", cl(`[${wus.length} writeup${wus.length > 1 ? "s" : ""}]`, "cd ~/writeups && ls -l")) : ""));
  }
  if (S.site.ctftime) wrap.append(el("div", { class: "ln" }, "\n→ ", extLink("ctftime profile", S.site.ctftime)));
  return wrap;
}
const FLAG = "flag{y0u_r34d_th3_d0tf1l3s}";
function secretText() {
  const b64 = btoa(FLAG);
  return el("div", {}, el("div", { class: "ln", text: b64 }),
    el("div", { class: "ln mut" }, "# hint: try ", cl(`base64 -d ${b64}`, `base64 -d ${b64}`)));
}
function passwdText() {
  return ["root:x:0:0:root:/root:/bin/nope", "guest:x:1000:1000:visitor:/home/guest:/bin/2sh",
    ...S.team.members.map((m, i) => `${m.nick}:x:${1001 + i}:${1001 + i}:2_d3v_nu11:/home/${m.nick}:/bin/zsh`)].join("\n");
}

/* ---- discord / lanyard ---- */

function memberStatus(m) {
  const l = S.lanyard[m.id];
  if (l && typeof l.discord_status === "string") return l.discord_status;
  const hit = (S.widget?.members || []).find((x) => String(x.username).toLowerCase() === m.nick.toLowerCase());
  return hit && ["online", "idle", "dnd"].includes(hit.status) ? hit.status : "offline";
}
function avatarUrl(m) {
  const u = S.lanyard[m.id]?.discord_user;
  return u?.avatar && /^(a_)?[0-9a-f]{32}$/.test(u.avatar) ? `https://cdn.discordapp.com/avatars/${m.id}/${u.avatar}.png?size=64` : null;
}
function memberText(m) {
  const st = memberStatus(m), l = S.lanyard[m.id], av = avatarUrl(m);
  const w = el("div");
  w.append(el("div", { class: "ln" }, av ? el("img", { class: "av", src: av, alt: "" }) : "", el("span", { class: "bold acc", text: m.nick })));
  w.append(el("div", { class: "ln" }, "status:   ", el("span", { class: `s-${st}`, text: `● ${st}` })));
  if (l) {
    for (const a of l.activities || []) {
      if (a.type === 4 && a.state) w.append(el("div", { class: "ln" }, "custom:   ", a.state));
      if (a.type === 0 && a.name) w.append(el("div", { class: "ln" }, "playing:  ", a.name, a.details ? ` — ${a.details}` : ""));
    }
    if (l.listening_to_spotify && l.spotify) w.append(el("div", { class: "ln" }, "spotify:  ♪ ", l.spotify.song, " — ", l.spotify.artist));
  } else w.append(el("div", { class: "ln mut", text: "live:     off (join discord.gg/lanyard)" }));
  if (m.bio) w.append(el("div", { class: "ln" }, "bio:      ", m.bio));
  for (const x of (m.links || []).filter((x) => x && x.label && x.url)) w.append(el("div", { class: "ln" }, `${String(x.label).padEnd(10)}`, extLink(x.url, x.url)));
  return w;
}
function inviteUrl() {
  if (S.widget && isInvite(S.widget.instant_invite)) return S.widget.instant_invite;
  return isInvite(S.site.invite_fallback) ? S.site.invite_fallback : null;
}

async function loadWidget() {
  try { S.widget = await getJSON(`https://discord.com/api/guilds/${S.team.server_id}/widget.json`); }
  catch { S.widget = null; }
  renderSide();
}
async function loadLanyard() {
  await Promise.all(S.team.members.map(async (m) => {
    if (!isSnowflake(m.id)) return;
    try { const j = await getJSON(`https://api.lanyard.rest/v1/users/${m.id}`); S.lanyard[m.id] = j.success ? j.data : null; }
    catch { S.lanyard[m.id] = null; }
  }));
  renderSide();
}
function renderSide() {
  if (!S.team) return;
  const box = (title, ...kids) => el("section", { class: "sbox" }, el("h3", { class: "sbox-t", text: title }), ...kids);
  const row = (...k) => el("div", { class: "srow" }, ...k);
  const w = S.widget, inv = inviteUrl();

  const discord = box("discord",
    w ? row(el("span", { class: "s-online", text: "● " }), `${Number(w.presence_count) || 0} online`)
      : row(el("span", { class: "mut", text: "widget blocked / offline" })),
    inv ? el("a", { class: "side-btn", href: inv, target: "_blank", rel: "noopener noreferrer", text: "[ join → ]" }) : null);

  const team = box("team", ...S.team.members.map((m) => {
    const st = memberStatus(m);
    return row(el("span", { class: `s-${st}`, text: st === "offline" ? "○ " : "● " }), cl(m.nick, `cat ~/team/${m.nick}.txt`), el("span", { class: "mut", text: ` ${st}` }));
  }));

  const latest = [...S.writeups].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 4);
  const wu = box("latest writeups",
    ...(latest.length ? latest.map((x) => row(el("span", { class: "mut", text: `[${x.category}] ` }), cl(x.title, `cat ~/writeups/${x.slug}.md`)))
                      : [row(el("span", { class: "mut", text: "none yet" }))]),
    row(cl("all →", "writeups", "mut")));

  const last = [...S.ctfs].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  const ctf = box("last ctf", last
    ? row(cl(String(last.name), "cat ~/ctfs.txt"), el("span", { class: "acc", text: last.place && last.total ? `  ${last.place}/${last.total}` : "" }))
    : row(el("span", { class: "mut", text: "soon™" })));

  const cmd = el("div", { class: "side-cmd" }, el("div", {}, ps1Node(), "watch -n 30 status"), el("div", { class: "mut", text: "Every 30.0s: status" }));
  $("side").replaceChildren(cmd, discord, team, wu, ctf);
  renderExtras();
}

/* ---- панели разных дизайнов: hero / menubar / explorer / statusbar ---- */

const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function renderExtras() {
  if (!S.team || !S.fs) return;
  const on = S.widget ? Number(S.widget.presence_count) || 0 : "?";
  $("hero").replaceChildren(
    el("div", { class: "hero-k", text: "// ctf team · est. 2026" }),
    el("h1", { class: "hero-name", text: "2_d3v_nu11" }),
    el("p", { class: "hero-tag", text: S.site.tagline }),
    el("div", { class: "hero-stats" },
      ...[[S.ctfs.length, "ctfs"], [S.writeups.length, "writeups"], [on, "online"]].map(([n, k]) => el("div", {}, el("b", { text: String(n) }), el("span", { text: k })))),
    el("div", { class: "hero-team" }, ...S.team.members.map((m) => {
      const st = memberStatus(m);
      return el("div", {}, el("span", { class: `s-${st}`, text: "● " }), cl(m.nick, `cat ~/team/${m.nick}.txt`), el("span", { class: "mut", text: `  ${st}` }));
    })));
  $("menubar").replaceChildren(
    el("div", { class: "mb-l" }, el("b", { text: "◆ 2_d3v_nu11" }), ...["File", "Edit", "View", "Go"].map((x) => el("span", { text: x })), cl("Help", "help")),
    el("div", { class: "mb-r" }, el("span", { class: "s-online", text: "●" }), el("span", { text: `${on} online` }), el("span", { text: clock() })));
  const tree = el("div", { class: "ex-tree" });
  const walk = (node, base, d) => {
    const names = Object.keys(node.children).filter((x) => !x.startsWith(".")).sort((a, b) => {
      const da = node.children[a].type === "dir", db = node.children[b].type === "dir";
      return da === db ? a.localeCompare(b) : da ? -1 : 1;
    });
    for (const x of names) {
      const c = node.children[x], p = base + "/" + x;
      tree.append(el("div", { class: `ex-i d${Math.min(d, 3)}${p === S.cwd ? " cur-dir" : ""}` }, el("span", { class: "ex-ic", text: c.type === "dir" ? "▾ " : "  " }), entry(x, c, p)));
      if (c.type === "dir" && !c.locked) walk(c, p, d + 1);
    }
  };
  walk(lookup(HOME), HOME, 0);
  $("explorer").replaceChildren(el("div", { class: "ex-h", text: "EXPLORER" }), el("div", { class: "ex-root", text: "▾ 2_D3V_NU11" }), tree);
  $("statusbar").replaceChildren(
    el("div", {}, el("span", { text: "⎇ main" }), el("span", {}, el("span", { class: "s-online", text: "● " }), `${on} online`), el("span", { text: disp(S.cwd) })),
    el("div", {}, el("span", { text: `${S.writeups.length} writeups` }), el("span", { text: "2sh" }), el("span", { text: "UTF-8" })));
}

/* ---- writeups ---- */

async function renderWriteup(w) {
  if (!isSlug(w.slug)) return "cat: invalid file";
  const r = await fetch(`writeups/${w.slug}.md`, { credentials: "omit" });
  if (!r.ok) return `cat: ${w.slug}.md: read error`;
  const html = marked.parse(await r.text(), { gfm: true });
  const box = el("div", { class: "md" });
  box.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input"] });
  const meta = el("div", { class: "ln mut", text: `ctf: ${w.ctf} · cat: ${w.category} · ${w.date}${w.author ? " · by " + w.author : ""}` });
  return el("div", {}, meta, box);
}
DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A" && n.getAttribute("href") && !n.getAttribute("href").startsWith("#")) {
    n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer");
  }
});

/* ---- join ---- */

function joinRun() {
  txt("[*] checking skills..... ok", "mut");
  txt("[*] checking motivation. ok", "mut");
  txt("[+] access granted", "acc");
  const inv = inviteUrl();
  if (inv) line("discord: ", extLink(inv, inv)); else err("invite unavailable right now");
}

/* ================= commands ================= */

const HELP = [
  ["help", "this message"], ["ls [-la] [dir]", "list files"], ["cd <dir>", "change directory"], ["cat <file>", "read file"],
  ["tree", "show everything"], ["neofetch", "team info"], ["status", "who's online on discord"], ["./join.sh", "join the team"],
  ["writeups [cat]", "list writeups (pwn/web/rev/...)"], ["history", "command history"], ["clear", "clear screen"],
];

const CMD = Object.assign(Object.create(null), {
  help() {
    txt("available commands:", "mut");
    for (const [c, d] of HELP) line("  ", cl(c.padEnd(18), c.split(" ")[0], "acc"), el("span", { class: "mut", text: d }));
    txt("\ntips: Tab = autocomplete, ↑/↓ = history, click on anything green/blue.", "mut");
  },
  man() { return CMD.help(); },
  ls(args) {
    const flags = args.filter((a) => a.startsWith("-")).join("");
    const target = args.find((a) => !a.startsWith("-")) || ".";
    const abs = norm(target), n = lookup(abs);
    const parent = lookup(norm(target + "/.."));
    if (!n && parent?.locked) return err(`ls: cannot open directory '${target}': Permission denied`);
    if (!n) return err(`ls: cannot access '${target}': No such file or directory`);
    if (n.locked) return err(`ls: cannot open directory '${target}': Permission denied`);
    if (n.type === "file") { line(entry(target, n, abs)); return; }
    const all = flags.includes("a"), long = flags.includes("l");
    const names = Object.keys(n.children).filter((x) => all || !x.startsWith(".")).sort((a, b) => {
      const da = n.children[a].type === "dir", db = n.children[b].type === "dir";
      return da === db ? a.localeCompare(b) : da ? -1 : 1;
    });
    const child = (x) => (abs === "/" ? "" : abs) + "/" + x;
    if (!names.length) return;
    if (long) {
      txt(`total ${names.length}`, "mut");
      for (const x of names) line(el("span", { class: "mut", text: `${perms(n.children[x])}  guest  guest  Nov 27 13:37  ` }), entry(x, n.children[x], child(x)));
    } else line(...names.flatMap((x) => [entry(x, n.children[x], child(x)), "   "]));
  },
  cd(args) {
    const t = args[0] || "~", abs = norm(t), n = lookup(abs);
    if (abs === "/root" || abs.startsWith("/root/")) return err(`cd: ${t}: Permission denied`);
    if (!n) return err(`cd: ${t}: No such file or directory`);
    if (n.type !== "dir") return err(`cd: ${t}: Not a directory`);
    S.cwd = abs;
  },
  pwd() { txt(S.cwd); },
  async cat(args) {
    if (!args.length) return err("cat: missing file operand");
    for (const a of args) {
      const abs = norm(a), n = lookup(abs);
      if (abs.startsWith("/root")) return err(`cat: ${a}: Permission denied`);
      if (!n) return err(`cat: ${a}: No such file or directory`);
      if (n.type === "dir") return err(`cat: ${a}: Is a directory`);
      if (args.length > 1) txt(`==> ${a} <==`, "mut");
      const c = await n.content();
      if (c instanceof Node) line(c); else txt(String(c));
      if (n.writeup) history.replaceState(null, "", `#/writeups/${n.writeup}.md`);
    }
  },
  tree(args) {
    const abs = norm(args[0] || "."), n = lookup(abs);
    if (!n || n.type !== "dir") return err(`tree: ${args[0]}: not a directory`);
    line(cl(disp(abs), `cd ${disp(abs)} && ls`, "dir"));
    let dirs = 0, files = 0;
    const walk = (node, base, pre) => {
      const names = Object.keys(node.children).filter((x) => !x.startsWith(".")).sort();
      names.forEach((x, i) => {
        const c = node.children[x], last = i === names.length - 1, p = (base === "/" ? "" : base) + "/" + x;
        line(el("span", { class: "mut", text: pre + (last ? "└── " : "├── ") }), entry(x, c, p));
        if (c.type === "dir") { dirs++; if (!c.locked) walk(c, p, pre + (last ? "    " : "│   ")); } else files++;
      });
    };
    walk(n, abs, "");
    txt(`\n${dirs} directories, ${files} files`, "mut");
  },
  writeups(args) {
    const cat = args[0];
    if (cat && !CATS.includes(cat)) return err(`writeups: unknown category '${cat}'. use: ${CATS.join(" ")}`);
    const list = S.writeups.filter((w) => !cat || w.category === cat).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    line(el("span", { class: "mut", text: "filter: " }), ...["all", ...CATS].flatMap((c) => [cl(c, c === "all" ? "writeups" : `writeups ${c}`, c === (cat || "all") ? "acc bold" : "mut"), " "]));
    if (!list.length) return txt("total 0", "mut");
    for (const w of list) line(el("span", { class: "mut", text: `${String(w.date).padEnd(12)}${`[${w.category}]`.padEnd(12)}` }), cl(`${w.ctf} / ${w.title}`, `cat ~/writeups/${w.slug}.md`, "dir"));
  },
  neofetch() {
    const on = S.widget ? Number(S.widget.presence_count) || 0 : null;
    const kv = (k, v) => el("div", {}, el("span", { class: "k", text: k }), ": ", v);
    const info = el("div", {},
      el("div", { class: "k", text: "guest@2_d3v_nu11" }), el("div", { class: "mut", text: "----------------" }),
      kv("team", "2_d3v_nu11"), kv("type", "CTF team"),
      kv("members", el("span", {}, ...S.team.members.flatMap((m, i) => [i ? ", " : "", cl(m.nick, `cat ~/team/${m.nick}.txt`)]))),
      kv("ctfs", String(S.ctfs.length)), kv("writeups", String(S.writeups.length)),
      on !== null ? kv("discord", `${on} online`) : null, kv("shell", "2sh 1.0"));
    line(el("div", { class: "nf" }, info));
  },
  async status() {
    await loadWidget();
    const w = S.widget;
    if (!w) return err("status: discord widget unavailable");
    line(el("span", { class: "bold", text: w.name }), el("span", { class: "s-online", text: `  ● ${Number(w.presence_count) || 0} online` }));
    for (const m of w.members || []) line("  ", el("span", { class: `s-${["online", "idle", "dnd"].includes(m.status) ? m.status : "offline"}`, text: "● " }), String(m.username));
    const inv = inviteUrl();
    if (inv) line("invite: ", extLink(inv, inv));
  },
  whoami() { txt("guest"); txt("# want to be more than a guest? → ./join.sh", "mut"); },
  join() { joinRun(); },
  history() { S.hist.forEach((h, i) => line(el("span", { class: "mut", text: String(i + 1).padStart(4) + "  " }), cl(h, h))); },
  clear() {
    OUT.replaceChildren();
    if (SINK) { const b = el("div", { class: "blk-b" }); OUT.append(el("div", { class: "blk" }, b)); SINK = b; }
  },
  echo(args) { txt(args.join(" ")); },
  date() { txt(new Date().toString()); },
  base64(args) {
    const d = args.includes("-d"), s = args.filter((a) => a !== "-d").join(" ");
    if (!s) return err("base64: missing input (usage: base64 [-d] <text>)");
    try {
      if (d) txt(new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
      else txt(btoa(String.fromCharCode(...new TextEncoder().encode(s))));
    } catch { return err("base64: invalid input"); }
  },
  sudo() { return err("guest is not in the sudoers file. This incident will be reported."); },
  su() { return err("su: Authentication failure"); },
  rm(args) { return err(args.some((a) => a.includes("r")) ? "rm: nice try :)" : "rm: read-only file system"); },
  vim() { txt("you are now stuck in vim forever. jk, this is a fake shell. try 'help'"); },
  exit() { txt("there is no exit. only 'clear'."); },
  ssh() { return err("network tools are disabled in this sandbox"); },
  flag(args) {
    if (args.join(" ") === FLAG) txt("[+] correct! you're our kind of person → ./join.sh", "acc");
    else return err("[-] wrong flag. usage: flag <flag{...}>");
  },
});
for (const a of ["vi", "nvim", "nano", "emacs"]) CMD[a] = CMD.vim;
for (const a of ["logout", "quit"]) CMD[a] = CMD.exit;
for (const a of ["nc", "curl", "wget", "ping", "nmap"]) CMD[a] = CMD.ssh;
CMD.dir = CMD.ls; CMD.cls = CMD.clear; CMD.ll = (a) => CMD.ls(["-la", ...a]);

/* ================= parser / runner ================= */

function tokenize(s) {
  const out = []; let cur = "", q = null, has = false;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { q = ch; has = true; }
    else if (/\s/.test(ch)) { if (cur || has) { out.push(cur); cur = ""; has = false; } }
    else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

async function runFile(path) {
  const abs = norm(path), n = lookup(abs);
  if (!n) return err(`2sh: ${path}: No such file or directory`);
  if (n.type === "dir") return err(`2sh: ${path}: Is a directory`);
  if (!n.exec) return err(`2sh: ${path}: Permission denied`);
  return n.exec();
}

async function execLine(raw) {
  const body = el("div", { class: "blk-b" });
  OUT.append(el("div", { class: "blk" }, el("div", { class: "blk-h ln" }, ps1Node(), el("span", { text: raw })), body));
  SINK = body;
  const trimmed = raw.trim();
  if (trimmed) { S.hist.push(trimmed); if (S.hist.length > 200) S.hist.shift(); }
  S.hpos = S.hist.length;
  if (trimmed.includes("|")) { err("2sh: pipes are not supported (yet)"); return finish(); }
  for (const part of trimmed.split(/&&|;/)) {
    const toks = tokenize(part.trim());
    if (!toks.length) continue;
    const [c, ...rest] = toks;
    const args = rest.flatMap(expandGlob);
    let ok;
    if (c.startsWith("./") || c.startsWith("/") || c.startsWith("~/")) ok = await runFile(c);
    else if (c === "bash" || c === "sh") ok = args[0] ? await runFile(args[0]) : err(`${c}: interactive shells are disabled`);
    else if (Object.hasOwn(CMD, c)) ok = await CMD[c](args);
    else ok = err(`2sh: command not found: ${c}. try 'help'`);
    if (ok === false) break;
  }
  finish();
}
function finish() {
  if (SINK && !SINK.childNodes.length) SINK.classList.add("empty");
  SINK = null; updatePrompt(); renderExtras(); scrollDown();
}

async function typeAndRun(cmd) {
  if (S.busy) return;
  S.busy = true;
  INPUT.value = "";
  if (!reduced) for (const ch of cmd) { INPUT.value += ch; await sleep(14); }
  else INPUT.value = cmd;
  INPUT.value = "";
  await execLine(cmd);
  S.busy = false;
  INPUT.focus({ preventScroll: true });
}

/* ================= autocomplete ================= */

function complete() {
  const v = INPUT.value, toks = v.split(/\s+/), last = toks[toks.length - 1];
  let cands;
  if (toks.length === 1 && !last.includes("/")) {
    cands = Object.keys(CMD).filter((c) => c.startsWith(last));
  } else {
    const i = last.lastIndexOf("/");
    const dirPart = i >= 0 ? last.slice(0, i + 1) : "";
    const n = lookup(norm(dirPart || "."));
    if (!n || n.type !== "dir") return;
    const pre = last.slice(i + 1);
    cands = Object.keys(n.children).filter((x) => x.startsWith(pre) && (pre.startsWith(".") || !x.startsWith(".")))
      .map((x) => dirPart + x + (n.children[x].type === "dir" ? "/" : ""));
  }
  if (!cands.length) return;
  if (cands.length === 1) { toks[toks.length - 1] = cands[0]; INPUT.value = toks.join(" ") + (cands[0].endsWith("/") ? "" : " "); return; }
  let p = cands[0];
  for (const c of cands) while (!c.startsWith(p)) p = p.slice(0, -1);
  if (p.length > last.length) { toks[toks.length - 1] = p; INPUT.value = toks.join(" "); return; }
  line(ps1Node(), el("span", { text: v }));
  txt(cands.map((c) => c.split("/").filter(Boolean).pop() || c).join("   "), "mut");
  scrollDown();
}

/* ================= input ================= */

INPUT.addEventListener("keydown", (e) => {
  if (S.busy) { e.preventDefault(); return; }
  if (e.key === "Enter") { e.preventDefault(); const v = INPUT.value; INPUT.value = ""; execLine(v); }
  else if (e.key === "Tab") { e.preventDefault(); complete(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); if (S.hpos > 0) INPUT.value = S.hist[--S.hpos]; }
  else if (e.key === "ArrowDown") { e.preventDefault(); S.hpos = Math.min(S.hpos + 1, S.hist.length); INPUT.value = S.hist[S.hpos] || ""; }
  else if (e.key === "l" && e.ctrlKey) { e.preventDefault(); CMD.clear(); }
  else if (e.key === "c" && e.ctrlKey && !getSelection().toString()) { e.preventDefault(); line(ps1Node(), INPUT.value + "^C"); INPUT.value = ""; scrollDown(); }
});
TERM.addEventListener("click", (e) => {
  if (e.target.closest("a") || getSelection().toString()) return;
  INPUT.focus({ preventScroll: true });
});

/* ================= buttons ================= */

const BUTTONS = [
  ["help", "help"], ["~ home", "cd ~ && clear && neofetch"], ["ls", "ls -la"], ["team", "cat ~/team/*"],
  ["writeups", "writeups"], ["ctfs", "cat ~/ctfs.txt"], ["status", "status"], ["join", "~/join.sh"], ["clear", "clear"],
];

/* ================= boot ================= */

async function boot() {
  try {
    [S.site, S.team, S.ctfs, S.writeups] = await Promise.all(["site", "team", "ctfs", "writeups"].map((f) => getJSON(`data/${f}.json`)));
  } catch (e) { err(`boot: failed to load data (${e.message})`); return; }
  S.writeups = S.writeups.filter((w) => isSlug(w.slug));
  S.fs = buildFS();

  $("btns").replaceChildren(...BUTTONS.map(([label, cmd]) => el("button", { type: "button", text: label, title: cmd, onclick: () => typeAndRun(cmd) })));
  renderSide();
  updatePrompt();

  if (!reduced) {
    for (const m of ["Started 2sh web shell", "Mounted /home/guest/writeups", "Loaded team profiles", "Reached target CTF mode"]) {
      line(el("span", { class: "mut", text: "[  " }), el("span", { class: "acc", text: "OK" }), el("span", { class: "mut", text: "  ] " }), m); await sleep(120);
    }
    line("");
  }
  txt("2sh 1.0 — 2_d3v_nu11 web shell", "mut");
  await loadWidget();
  await execLine("neofetch");
  line(el("span", { class: "mut", text: "type " }), cl("help", "help", "acc"), el("span", { class: "mut", text: " or click the buttons. Tab autocompletes." }));
  line("");

  const h = decodeURIComponent(location.hash);
  // deep link только вида #/writeups/<slug>.md — никакого произвольного ввода из URL
  const m = h.match(/^#\/writeups\/([a-z0-9][a-z0-9_-]{0,80})\.md$/);
  if (m) await execLine(`cat ~/writeups/${m[1]}.md`);
  scrollDown();
  INPUT.focus({ preventScroll: true });

  loadLanyard();
  setInterval(loadLanyard, 30_000);
  setInterval(loadWidget, 60_000);
  setInterval(renderExtras, 30_000);
}
boot();
