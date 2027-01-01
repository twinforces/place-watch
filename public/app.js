const SYS = ["mailbox", "charity", "dot", "medicare", "ppp"];
const labels = {
  mailbox: "Mailbox",
  charity: "Charity",
  dot: "DOT",
  medicare: "Medicare",
  ppp: "PPP",
};

const US_VIEW = { center: [39.5, -98], zoom: 4 };
const map = L.map("map").setView(US_VIEW.center, US_VIEW.zoom);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: "&copy; OpenStreetMap",
}).addTo(map);
let savedView = null;

function resetMap() {
  savedView = null;
  map.setView(US_VIEW.center, US_VIEW.zoom);
}

function rememberView() {
  if (!savedView) savedView = { center: map.getCenter(), zoom: map.getZoom() };
}

const ResetControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd() {
    const b = L.DomUtil.create("button", "leaflet-bar map-reset");
    b.type = "button";
    b.title = "Back to US map";
    b.setAttribute("aria-label", "Back to US map");
    b.textContent = "US";
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => {
      closeSheet();
      resetMap();
    };
    return b;
  },
});
map.addControl(new ResetControl());

const cluster = L.markerClusterGroup({ maxClusterRadius: 48 });
const voteLayer = L.layerGroup();
map.addLayer(cluster);

const VOTED_KEY = "place-watch-voted";
const HANDLE_KEY = "place-watch-handle";
const HIDE_OK_KEY = "place-watch-hide-ordinary";
const TOUR_KEY = "place-watch-walkthrough-v2";
const SHEET_HINT_KEY = "place-watch-sheet-hint-v2";
const ANON = "Anonymous";
const TOUR_STEPS = [
  {
    title: "What this is",
    body: "These pins are addresses that show up in more than one public program. Overlap is a watch list, not a fraud finding.",
  },
  {
    title: "How to find places",
    body: "Open one of the Top 10, or click your state to find places near you. After you zoom in, look for pins with many kinds of addresses. Those are the most interesting.",
  },
  {
    title: "How to read a pin",
    body: "The Google Maps button opens that street address. Showing sketchy hides ordinary mailbox rows. Tap it if you want to see everything at the pin.",
  },
  {
    title: "What you can do",
    body: "Vote a place sketchy or ok, and flag what you saw. Use ? in the header if you want these notes again.",
  },
];
let tourStep = 0;
const WINDOWS = [
  { id: "all", label: "Overall" },
  { id: "month", label: "This month" },
  { id: "week", label: "This week" },
];
const WINDOW_IDS = new Set(WINDOWS.map((w) => w.id));
const PODIUM = ["🥇", "🥈", "🥉"];
const state = {
  pins: [],
  byId: new Map(),
  reasons: {},
  active: new Set(SYS),
  view: "places",
  voteWindow: "all",
  hideOrdinary: localStorage.getItem(HIDE_OK_KEY) !== "0",
  millsTop: [],
  boards: {},
};
const markers = new Map();

function votedMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(VOTED_KEY) || "{}");
    if (Array.isArray(raw)) {
      return Object.fromEntries(raw.map((id) => [id, { sketchy: true }]));
    }
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function markVoted(id, kind) {
  const m = votedMap();
  m[id] = { ...(m[id] || {}), [kind]: true };
  localStorage.setItem(VOTED_KEY, JSON.stringify(m));
}

function voterName() {
  try {
    const s = (localStorage.getItem(HANDLE_KEY) || "").trim();
    return s || ANON;
  } catch {
    return ANON;
  }
}

function saveVoterName(raw) {
  const s = String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  const name = s || ANON;
  try {
    localStorage.setItem(HANDLE_KEY, name);
  } catch {
    /* ignore */
  }
  return name;
}

function voterLabel(name) {
  const n = String(name || ANON);
  const m = n.match(/^@?([A-Za-z0-9_]{1,15})$/);
  if (m && m[1].toLowerCase() !== "anonymous") {
    const handle = m[1];
    const shown = n.startsWith("@") ? n : "@" + handle;
    return `<a href="https://x.com/${esc(handle)}" target="_blank" rel="noopener">${esc(shown)}</a>`;
  }
  return esc(n);
}

function voteLog(votes) {
  const rows = (votes || [])
    .map(
      (v) =>
        `<li>${voterLabel(v.name)} voted <strong>${esc(v.kind)}</strong> <span class="meta">${esc((v.created_at || "").slice(0, 10))}</span></li>`
    )
    .join("");
  return `<h3>Votes</h3><ul class="flags">${rows || "<li class='meta'>None yet.</li>"}</ul>`;
}

function parseHash() {
  const raw = (location.hash || "").replace(/^#/, "").replace(/^\/+/, "");
  const parts = raw.split("/").filter(Boolean);
  if (parts[0] === "votes") {
    if (WINDOW_IDS.has(parts[1])) {
      return { view: "votes", window: parts[1], id: parts[2] || "" };
    }
    return { view: "votes", window: "all", id: parts[1] || "" };
  }
  if (parts[0] === "places") {
    return { view: "places", window: state.voteWindow, id: parts[1] || "" };
  }
  if (parts[0] && parts[0].startsWith("ll-")) {
    return { view: state.view, window: state.voteWindow, id: parts[0] };
  }
  return { view: "places", window: "all", id: "" };
}

function setHash(view, id) {
  let next;
  if (view === "votes") {
    const w = state.voteWindow && state.voteWindow !== "all" ? state.voteWindow : "";
    next = "#" + ["votes", w, id].filter(Boolean).join("/");
  } else {
    next = id ? `#places/${id}` : "#places";
  }
  if (location.hash !== next) history.replaceState(null, "", next);
}

function closeSheet() {
  document.getElementById("sheet").hidden = true;
  setHash(state.view, "");
  if (savedView) {
    map.setView(savedView.center, savedView.zoom);
    savedView = null;
  }
}

function sysChips(systems) {
  return (systems || [])
    .map((s) => `<span class="sys">${labels[s] || s}</span>`)
    .join(" ");
}

function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  return "$" + Math.round(x).toLocaleString("en-US");
}

function mapsHref(p) {
  // Street View at the census point snaps to the nearest panorama, which can
  // be the next door number (2451 Cumberland opened as 2401). Search the address.
  const q = [p.brand, placeLine(p)].filter(Boolean).join(", ");
  if (q) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`;
  }
  return "https://www.google.com/maps";
}

function mapsIcon() {
  return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path fill="currentColor" d="M12 2c3.9 0 7 3 7 6.9 0 5.2-7 13.1-7 13.1S5 14.1 5 8.9C5 5 8.1 2 12 2zm0 4.6A2.4 2.4 0 1 0 12 11a2.4 2.4 0 0 0 0-4.4z"/>
  </svg>`;
}

function isOrdinary(group, it) {
  const roles = itemRoles(it);
  if (roles.length && roles.every((r) => r === "mailing")) return true;
  if (group === "medicare" && it.who === "aide") return true;
  if (group === "ppp" && (it.jobs === 0 || it.sole)) return true;
  return false;
}

function jumpChips(p, entities) {
  const counts = {
    mailbox: 1,
    charity: entities?.charity?.total || 0,
    dot: entities?.dot?.total || 0,
    medicare: entities?.medicare?.total || 0,
    ppp: entities?.ppp?.total || 0,
    grant: entities?.grant?.total || 0,
  };
  const keys = ["mailbox", "charity", "dot", "medicare", "ppp", "grant"];
  const jumps = keys
    .filter((s) => counts[s] > 0 || (p.systems || []).includes(s))
    .map((s) => {
      const n = counts[s] || 0;
      const items = entities?.[s]?.items || [];
      const sketchy = items.filter((it) => !isOrdinary(s, it)).length;
      const label = s === "grant" ? "Grants" : labels[s] || s;
      const num =
        state.hideOrdinary && s !== "mailbox" && items.length
          ? `${sketchy}/${n}`
          : String(n);
      return `<a class="sys jump" href="#sec-${s}">${label} ${num}</a>`;
    });
  jumps.unshift(`<a class="sys jump" href="#sec-visit">Visit</a>`);
  jumps.unshift(`<a class="sys jump" href="#sheet-top">Top</a>`);
  return jumps.join("");
}

function visitGuide() {
  return `<div id="visit-panel" hidden>
    <button type="button" id="visit-close">Back</button>
    <h2>What to do on a visit</h2>
    <p class="visit-rule">Stay on the public side of the counter. Do not open mail, do not shoot other people’s packages or IDs, and do not go in the back.</p>
    <h3>What I want on video</h3>
    <ol>
      <li>The whole storefront, with the street number in frame, then a slow pan of the neighbors so it is obvious what kind of building this is. Street View already has a still of this block. A person filming it is a different level of evidence: it shows the sign, the hours, and the neighbors as they are that day, not whenever the car last drove by. If a parking lot sits over the building, film that so it is obvious there are no secret offices.</li>
      <li>The door sign: hours, “private mailbox,” CMRA, or Form 1583. If none of that is posted, film the door so that absence is clear.</li>
      <li>Whether the lights are on and someone is actually working the counter. Say the date and time out loud.</li>
      <li>The box wall, from the customer side. Count the boxes and show the numbering: real suite doors, or a grid of boxes labeled suite, unit, or PMB.</li>
      <li>A close pan of whether those boxes look used. Mail in them, or a wall of empty slots.</li>
      <li>Any posted directory of business names. That is the list to compare with the filings.</li>
      <li>The counter itself: scale, tape, carrier drop boxes, or a title-loan appraisal setup. Film what is there.</li>
      <li>One wide shot of the whole room, so you can see it is one counter and a box wall, not a hallway of offices.</li>
    </ol>
    <p>The question is simple. Do the suite numbers in the filings exist as rooms, or are they slots on a mailbox wall?</p>
    <p>That footage is what lets us match the filings to the room and tee the sketchy ones up for the government to investigate. I have a couple of ways to escalate after that.</p>
  </div>`;
}

function ensureVisitPanel() {
  if (document.getElementById("visit-panel")) return;
  document.body.insertAdjacentHTML("beforeend", visitGuide());
  document.getElementById("visit-close").onclick = () => {
    document.getElementById("visit-panel").hidden = true;
  };
}

function openVisit() {
  ensureVisitPanel();
  const panel = document.getElementById("visit-panel");
  panel.hidden = false;
  panel.scrollTop = 0;
}

function placeLine(p) {
  return [p.street, p.city, p.state, p.zip].filter(Boolean).join(", ");
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const GROUP_LABELS = {
  charity: "Charity / BMF",
  dot: "DOT",
  medicare: "Medicare / NPPES",
  ppp: "PPP loans",
  grant: "Grants",
};

const DEST = {
  charity: { icon: "🕸️", label: "DataRepublican browse" },
  grant: { icon: "🕸️", label: "DataRepublican browse" },
  dot: { icon: "🚚", label: "Search Carriers" },
  medicare: { icon: "🩺", label: "NPI registry" },
  ppp: { icon: "🏦", label: "ProPublica PPP bailouts" },
};

function entityHref(group, it) {
  if (group === "ppp" && it.loan) {
    return (
      "https://projects.propublica.org/coronavirus/bailouts/search?q=" +
      encodeURIComponent(it.loan) +
      "&v=1"
    );
  }
  if (group === "dot" && it.dot) {
    const digits = String(it.dot).replace(/\D/g, "");
    if (digits) return "https://searchcarriers.com/company/" + encodeURIComponent(digits);
  }
  return it.href || "";
}

const ROLE_LABEL = {
  mailing: "mailing address",
  practice: "practice address",
  physical: "physical address",
  business: "business address",
  contact: "contact address",
  custodian: "custodian address",
  officer: "officer address",
  contractor: "contractor address",
};

function itemRoles(it) {
  if (Array.isArray(it.roles) && it.roles.length) return it.roles;
  if (it.role === "both") return ["mailing", "practice"];
  if (it.role) return [it.role];
  return [];
}

function extraBits(it) {
  const bits = [];
  if (it.dot) bits.push(`USDOT ${esc(it.dot)}`);
  if (it.npi) bits.push(`NPI ${esc(it.npi)}`);
  for (const r of itemRoles(it)) {
    const label = ROLE_LABEL[r] || `${r} address`;
    const cls = r === "mailing" ? "addr-type mailing" : "addr-type";
    bits.push(`<span class="${cls}">${esc(label)}</span>`);
  }
  if (it.who === "aide") bits.push(`<span class="plausible">in-home aide</span>`);
  if (it.loan) bits.push(`loan ${esc(it.loan)}`);
  if (it.amount != null && it.amount !== "") bits.push(money(it.amount));
  if (it.jobs === 0 || it.sole) bits.push(`<span class="plausible">sole prop · 0 jobs</span>`);
  else if (it.jobs != null && it.jobs !== "") bits.push(`${esc(String(it.jobs))} jobs`);
  if (it.status) bits.push(esc(it.status));
  return bits.length ? ` <span class="meta">${bits.join(" · ")}</span>` : "";
}

function entityBlock(entities) {
  const parts = [];
  for (const [key, title] of Object.entries(GROUP_LABELS)) {
    const g = entities?.[key];
    const items = g?.items || [];
    const total = g?.total || 0;
    if (!total && !items.length) continue;
    const shown = state.hideOrdinary ? items.filter((it) => !isOrdinary(key, it)) : items;
    const hidden = items.length - shown.length;
    const more =
      total > items.length
        ? `<li class="meta">${total - items.length} more</li>`
        : "";
    const hiddenNote = hidden
      ? `<li class="meta">${hidden} ordinary hidden</li>`
      : "";
    const lis = shown
      .map((it) => {
        const href = entityHref(key, it);
        const dest = href ? DEST[key] : null;
        const name = href
          ? `<a href="${esc(href)}" target="_blank" rel="noopener" title="${esc(dest ? dest.label : "")}">${
              dest ? `<span class="dest" aria-hidden="true">${dest.icon}</span>` : ""
            }${esc(it.name)}</a>`
          : esc(it.name);
        const ein = it.ein ? ` <span class="meta">${esc(it.ein)}</span>` : "";
        const line = it.line ? `<br><span class="meta">${esc(it.line)}</span>` : "";
        return `<li>${name}${ein}${extraBits(it)}${line}</li>`;
      })
      .join("");
    parts.push(
      `<h3 id="sec-${key}">${title} <span class="meta">${state.hideOrdinary ? shown.length + "/" + total : total}</span></h3><ul class="ents">${lis}${hiddenNote}${more}</ul>`
    );
  }
  return (
    parts.join("") ||
    `<p class="meta">No named Charity, DOT, Medicare, PPP, or grant rows at this pin yet.</p>`
  );
}

async function openPin(id) {
  const res = await fetch(`/api/pins/${encodeURIComponent(id)}`);
  if (!res.ok) return;
  const data = await res.json();
  const p = data.pin;
  const sheet = document.getElementById("sheet");
  const body = document.getElementById("sheet-body");
  const fun = p.fun_url
    ? `<p><a href="${esc(p.fun_url)}" target="_blank" rel="noopener">Open the full report for this address</a></p>`
    : "";
  const note = p.notes ? `<p>${esc(p.notes)}</p>` : "";
  const flags = (data.flags || [])
    .map(
      (f) =>
        `<li><strong>${esc(state.reasons[f.reason] || f.reason)}</strong> ${esc(f.note || "")} <span class="meta">${esc((f.created_at || "").slice(0, 10))}</span></li>`
    )
    .join("");
  const viewLabel = state.view === "votes" ? "Leaderboard" : "Places";
  const mine = votedMap()[id] || {};
  const sketchy = p.sketchy_count || 0;
  const ok = p.ok_count || 0;
  body.innerHTML = `
    <div class="sheet-sticky">
      <nav class="crumb">
        <a href="#${state.view}" id="crumb-back">← ${esc(viewLabel)}</a>
        <span> / ${esc(p.city ? p.city + ", " + p.state : placeLine(p))}</span>
      </nav>
      <div class="sheet-title" id="sec-mailbox">
        <h2>${p.brand ? esc(p.brand) + " — " : ""}${esc(placeLine(p))}
          <a class="maps" href="${esc(mapsHref(p))}" target="_blank" rel="noopener" title="Open this address in Google Maps" aria-label="Open this address in Google Maps">${mapsIcon()}<span>Google Maps</span></a>
        </h2>
      </div>
      <p class="meta">${esc(p.colocator)} · ${p.n_addresses} addresses · ${p.n_ein} EINs${p.tower ? " · tower" : ""} · ${sketchy} sketchy · ${ok} ok</p>
      <div class="sheet-hint" id="sheet-hint" hidden>
        <div>
          <strong>How to read this pin</strong>
          <p>Places with many kinds of addresses are the most interesting. Google Maps opens this street address. Showing sketchy hides ordinary mailbox rows; tap it to see everything.</p>
        </div>
        <button type="button" id="sheet-hint-dismiss">Got it</button>
      </div>
      <p class="jumps">${jumpChips(p, data.entities)}
        <button type="button" class="sys jump${state.hideOrdinary ? " on" : ""}" id="hide-ordinary">${state.hideOrdinary ? "Showing sketchy" : "Show sketchy only"}</button>
      </p>
      <div class="vote-block">
        <label class="voter">Voting as
          <input id="voter-name" type="text" maxlength="32" value="${esc(voterName())}" placeholder="Anonymous" autocomplete="nickname" />
        </label>
        <div class="vote-row">
          <button type="button" class="vote-btn" id="vote-sketchy" ${mine.sketchy ? "disabled" : ""}>
            ${mine.sketchy ? "You voted sketchy" : "Vote this place sketchy"}
          </button>
          <button type="button" class="vote-btn ok" id="vote-ok" ${mine.ok ? "disabled" : ""}>
            ${mine.ok ? "You voted ok" : "Vote this place ok"}
          </button>
        </div>
      </div>
      <form id="flag-form" class="flag-float">
        <div class="flag-head">Flag this place</div>
        <select name="reason" aria-label="Flag reason">
          ${Object.entries(state.reasons)
            .map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`)
            .join("")}
        </select>
        <textarea name="note" rows="2" maxlength="500" placeholder="What did you see?"></textarea>
        <button type="submit">Add flag</button>
      </form>
    </div>
    <div class="sheet-scroll" id="sheet-top">
      ${note}
      ${fun}
      ${entityBlock(data.entities)}
      ${voteLog(data.votes)}
      <h3>Flags</h3>
      <ul class="flags">${flags || "<li class='meta'>None yet.</li>"}</ul>
    </div>
  `;
  sheet.hidden = false;
  document.getElementById("crumb-back").onclick = (ev) => {
    ev.preventDefault();
    closeSheet();
  };
  document.getElementById("hide-ordinary").onclick = () => {
    state.hideOrdinary = !state.hideOrdinary;
    try {
      localStorage.setItem(HIDE_OK_KEY, state.hideOrdinary ? "1" : "0");
    } catch {
      /* ignore */
    }
    openPin(id);
  };
  const hintDismiss = document.getElementById("sheet-hint-dismiss");
  if (hintDismiss) {
    hintDismiss.onclick = () => {
      markSheetHintSeen();
      const hint = document.getElementById("sheet-hint");
      if (hint) hint.hidden = true;
    };
  }
  maybeShowSheetHint();
  const nameInput = document.getElementById("voter-name");
  nameInput.addEventListener("change", () => {
    nameInput.value = saveVoterName(nameInput.value);
  });
  async function castVote(kind) {
    const name = saveVoterName(nameInput.value);
    nameInput.value = name;
    const r = await fetch(`/api/pins/${encodeURIComponent(id)}/vote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, name }),
    });
    if (!r.ok) return;
    const row = await r.json();
    markVoted(id, kind);
    const pin = state.byId.get(id);
    if (pin) {
      pin.sketchy_count = row.sketchy;
      pin.ok_count = row.ok;
      pin.vote_count = row.vote_count;
      pin.net = row.net;
    }
    state.boards = await fetch("/api/boards").then((x) => x.json());
    renderList();
    if (state.view === "votes") renderMarkers();
    openPin(id);
  }
  document.getElementById("vote-sketchy").onclick = () => castVote("sketchy");
  document.getElementById("vote-ok").onclick = () => castVote("ok");
  body.querySelectorAll("a.jump").forEach((a) => {
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      const href = a.getAttribute("href");
      if (href === "#sec-visit") {
        openVisit();
        return;
      }
      const target = body.querySelector(href);
      const scroller = body.querySelector(".sheet-scroll");
      if (target && scroller) {
        const top =
          href === "#sheet-top"
            ? 0
            : target.getBoundingClientRect().top -
              scroller.getBoundingClientRect().top +
              scroller.scrollTop;
        scroller.scrollTo({ top, behavior: "auto" });
      }
    });
  });
  document.getElementById("flag-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const r = await fetch(`/api/pins/${encodeURIComponent(id)}/flags`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: fd.get("reason"), note: fd.get("note") }),
    });
    if (r.ok) openPin(id);
  });
  const m = markers.get(id);
  if (m) rememberView();
  if (m && state.view === "places") {
    try {
      cluster.zoomToShowLayer(m, () => m.openPopup());
    } catch {
      map.panTo(m.getLatLng());
      m.openPopup();
    }
  } else if (m) {
    map.panTo(m.getLatLng());
    m.openPopup();
  }
  setHash(state.view, id);
}

function visible(p) {
  const q = document.getElementById("q").value.trim().toLowerCase();
  if (state.view === "places") {
    if (![...state.active].some((s) => (p.systems || []).includes(s))) return false;
  }
  if (!q) return true;
  const hay = `${p.street} ${p.city} ${p.state} ${p.zip} ${p.brand}`.toLowerCase();
  return hay.includes(q);
}

function bindPopup(m, p) {
  const sketchy = p.sketchy_count || 0;
  const ok = p.ok_count || 0;
  m.bindPopup(
    `<strong>${placeLine(p)}</strong><br>${sysChips(p.systems)}<br>${sketchy} sketchy · ${ok} ok<br><button data-id="${p.id}">Open</button>`
  );
  m.on("popupopen", (e) => {
    const btn = e.popup.getElement()?.querySelector("button[data-id]");
    if (btn) btn.onclick = () => openPin(p.id);
  });
}

function renderMarkers() {
  cluster.clearLayers();
  voteLayer.clearLayers();
  markers.clear();
  const votesView = state.view === "votes";
  if (votesView) {
    if (map.hasLayer(cluster)) map.removeLayer(cluster);
    if (!map.hasLayer(voteLayer)) map.addLayer(voteLayer);
  } else {
    if (map.hasLayer(voteLayer)) map.removeLayer(voteLayer);
    if (!map.hasLayer(cluster)) map.addLayer(cluster);
  }
  const windowCounts = votesView ? state.boards[state.voteWindow]?.counts || {} : null;
  for (const p of state.pins) {
    if (!visible(p) || p.lat == null) continue;
    const win = windowCounts ? windowCounts[p.id] : null;
    const sketchy = votesView ? win?.sketchy || 0 : p.sketchy_count || 0;
    const ok = votesView ? win?.ok || 0 : p.ok_count || 0;
    if (votesView && sketchy < 1 && ok < 1) continue;
    let m;
    if (votesView) {
      const total = sketchy + ok;
      const net = sketchy - ok;
      const r = Math.min(28, 8 + Math.sqrt(total) * 5);
      const color = net > 0 ? "#8b1e1e" : net < 0 ? "#2f6b3a" : "#6b5a2e";
      m = L.circleMarker([p.lat, p.lon], {
        radius: r,
        color,
        weight: 1,
        fillColor: color,
        fillOpacity: Math.min(0.85, 0.35 + total / 10),
      });
      voteLayer.addLayer(m);
    } else {
      m = L.marker([p.lat, p.lon]);
      cluster.addLayer(m);
    }
    bindPopup(m, p);
    markers.set(p.id, m);
  }
}

function renderWindows() {
  const el = document.getElementById("board-windows");
  const onVotes = state.view === "votes";
  el.hidden = !onVotes;
  if (!onVotes) return;
  el.innerHTML = WINDOWS.map(
    (w) =>
      `<button type="button" class="${state.voteWindow === w.id ? "on" : ""}" data-w="${w.id}">${esc(w.label)}</button>`
  ).join("");
  el.querySelectorAll("button").forEach((b) => {
    b.onclick = () => {
      state.voteWindow = b.dataset.w;
      const open = document.getElementById("sheet").hidden
        ? ""
        : parseHash().id;
      applyView("votes", open);
    };
  });
}

function renderList() {
  const title = document.getElementById("list-title");
  const hint = document.getElementById("list-hint");
  const ol = document.getElementById("top");
  const filters = document.getElementById("filters");
  renderWindows();
  if (state.view === "votes") {
    const board = state.boards[state.voteWindow] || { top: [] };
    const period =
      WINDOWS.find((w) => w.id === state.voteWindow)?.label || "Overall";
    title.textContent = `Top 10 ${period.toLowerCase()}`;
    hint.textContent =
      "Ranked by net sketchy (sketchy minus ok). Map follows this period. Red is net sketchy, green is net ok.";
    filters.hidden = true;
    const rows = board.top || [];
    ol.innerHTML = rows.length
      ? rows
          .map((p, i) => {
            const rank = i < 3 ? PODIUM[i] : `${i + 1}.`;
            const net = p.net > 0 ? `+${p.net}` : String(p.net);
            return `<li class="${i < 3 ? "podium" : ""}">
        <button type="button" data-id="${p.id}">
          <strong><span class="board-rank">${rank}</span> ${esc(p.city)}, ${esc(p.state)}</strong><br>
          ${esc(p.street)}<br>
          <span class="meta">net ${net} · ${p.sketchy_count || 0} sketchy · ${p.ok_count || 0} ok</span>
        </button>
      </li>`;
          })
          .join("")
      : `<li class="meta">No votes ${state.voteWindow === "all" ? "yet" : "in this period"}. Open a place and vote it sketchy or ok.</li>`;
  } else {
    title.textContent = "Top 10 mills";
    hint.textContent = "One per metro. Towers (500+ rows) stay on the map.";
    filters.hidden = false;
    ol.innerHTML = state.millsTop
      .map(
        (p, i) => `<li>
        <button type="button" data-id="${p.id}">
          <strong>${i + 1}. ${p.city}, ${p.state}</strong><br>
          ${p.street}<br>
          <span class="meta">${(p.systems || []).length} systems · ${p.n_addresses} addresses${p.flag_count ? " · " + p.flag_count + " flags" : ""}</span>
        </button>
      </li>`
      )
      .join("");
  }
  ol.querySelectorAll("button").forEach((b) => {
    b.onclick = () => openPin(b.dataset.id);
  });
}

function renderViewNav() {
  document.getElementById("view-places").classList.toggle("on", state.view === "places");
  document.getElementById("view-votes").classList.toggle("on", state.view === "votes");
}

function applyView(view, id) {
  state.view = view === "votes" ? "votes" : "places";
  renderViewNav();
  renderList();
  renderMarkers();
  if (id) openPin(id);
  else closeSheet();
}

function renderFilters() {
  const el = document.getElementById("filters");
  el.innerHTML = SYS.map(
    (s) =>
      `<button type="button" class="chip ${state.active.has(s) ? "on" : ""}" data-s="${s}">${labels[s]}</button>`
  ).join("");
  el.querySelectorAll("button").forEach((b) => {
    b.onclick = () => {
      const s = b.dataset.s;
      if (state.active.has(s)) state.active.delete(s);
      else state.active.add(s);
      renderFilters();
      renderMarkers();
    };
  });
}

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function tourSeen() {
  return storageGet(TOUR_KEY) === "1";
}

function markTourSeen() {
  storageSet(TOUR_KEY, "1");
}

function sheetHintSeen() {
  return storageGet(SHEET_HINT_KEY) === "1";
}

function markSheetHintSeen() {
  storageSet(SHEET_HINT_KEY, "1");
}

function renderTour() {
  const tour = document.getElementById("tour");
  const step = TOUR_STEPS[tourStep];
  tour.hidden = false;
  tour.querySelector("[data-tour-kicker]").textContent = `${tourStep + 1} of ${TOUR_STEPS.length}`;
  tour.querySelector("[data-tour-title]").textContent = step.title;
  tour.querySelector("[data-tour-body]").textContent = step.body;
  tour.querySelector("[data-tour-back]").hidden = tourStep === 0;
  tour.querySelector("[data-tour-next]").textContent =
    tourStep === TOUR_STEPS.length - 1 ? "Got it" : "Next";
}

function openTour() {
  tourStep = 0;
  renderTour();
}

function closeTour() {
  document.getElementById("tour").hidden = true;
  markTourSeen();
  maybeShowSheetHint();
}

function maybeShowSheetHint() {
  const hint = document.getElementById("sheet-hint");
  if (!hint) return;
  const tourOpen = !document.getElementById("tour").hidden;
  hint.hidden = tourOpen || sheetHintSeen() || document.getElementById("sheet").hidden;
}

function bindTour() {
  const tour = document.getElementById("tour");
  document.getElementById("help").onclick = () => openTour();
  tour.querySelector("[data-tour-skip]").onclick = () => closeTour();
  tour.querySelector("[data-tour-back]").onclick = () => {
    if (tourStep === 0) return;
    tourStep -= 1;
    renderTour();
  };
  tour.querySelector("[data-tour-next]").onclick = () => {
    if (tourStep >= TOUR_STEPS.length - 1) {
      closeTour();
      return;
    }
    tourStep += 1;
    renderTour();
  };
  tour.addEventListener("click", (ev) => {
    if (ev.target === tour) closeTour();
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !tour.hidden) closeTour();
  });
}

bindTour();
document.getElementById("close").onclick = () => closeSheet();
document.getElementById("q").addEventListener("input", () => renderMarkers());
document.getElementById("home-link").onclick = (ev) => {
  ev.preventDefault();
  applyView("places");
  resetMap();
};
document.getElementById("view-places").onclick = (ev) => {
  ev.preventDefault();
  applyView("places");
};
document.getElementById("view-votes").onclick = (ev) => {
  ev.preventDefault();
  applyView("votes");
};
window.addEventListener("hashchange", () => {
  const { view, id, window } = parseHash();
  const windowChanged = Boolean(window) && window !== state.voteWindow;
  if (window) state.voteWindow = window;
  if (
    view !== state.view ||
    windowChanged ||
    Boolean(id) !== !document.getElementById("sheet").hidden
  ) {
    applyView(view, id);
  } else if (id) openPin(id);
  else closeSheet();
});

const boot = await Promise.all([
  fetch("/api/meta").then((r) => r.json()),
  fetch("/api/pins").then((r) => r.json()),
  fetch("/api/top").then((r) => r.json()),
  fetch("/api/boards").then((r) => r.json()),
]);
state.reasons = boot[0].reasons;
if (Array.isArray(boot[0].windows) && boot[0].windows.length) {
  WINDOWS.splice(0, WINDOWS.length, ...boot[0].windows);
  WINDOW_IDS.clear();
  for (const w of WINDOWS) WINDOW_IDS.add(w.id);
}
state.pins = boot[1].pins || [];
state.byId = new Map(state.pins.map((p) => [p.id, p]));
state.millsTop = boot[2].top || [];
state.boards = boot[3] || {};
renderFilters();
const start = parseHash();
state.view = start.view;
state.voteWindow = start.window || "all";
renderViewNav();
renderList();
renderMarkers();
if (start.id) openPin(start.id);
else setHash(state.view, "");
if (!tourSeen()) openTour();
