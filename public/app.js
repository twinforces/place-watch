const SYS = ["mailbox", "charity", "dot", "medicare", "ppp"];
const labels = {
  mailbox: "Mailbox",
  charity: "Charity",
  dot: "DOT",
  medicare: "Medicare",
  ppp: "PPP",
};

const map = L.map("map").setView([39.5, -98], 4);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: "&copy; OpenStreetMap",
}).addTo(map);

const cluster = L.markerClusterGroup({ maxClusterRadius: 48 });
map.addLayer(cluster);

const state = { pins: [], byId: new Map(), reasons: {}, active: new Set(SYS) };
const markers = new Map();

function sysChips(systems) {
  return (systems || [])
    .map((s) => `<span class="sys">${labels[s] || s}</span>`)
    .join(" ");
}

function placeLine(p) {
  return [p.street, p.city, p.state, p.zip].filter(Boolean).join(", ");
}

async function openPin(id) {
  const res = await fetch(`/api/pins/${encodeURIComponent(id)}`);
  if (!res.ok) return;
  const data = await res.json();
  const p = data.pin;
  const sheet = document.getElementById("sheet");
  const body = document.getElementById("sheet-body");
  const fun = p.fun_url
    ? `<p><a href="${p.fun_url}" target="_blank" rel="noopener">Open Fun room</a></p>`
    : "";
  const note = p.notes ? `<p>${p.notes}</p>` : "";
  const flags = (data.flags || [])
    .map(
      (f) =>
        `<li><strong>${state.reasons[f.reason] || f.reason}</strong> ${f.note || ""} <span class="meta">${f.created_at?.slice(0, 10) || ""}</span></li>`
    )
    .join("");
  body.innerHTML = `
    <h2>${p.brand ? p.brand + " — " : ""}${placeLine(p)}</h2>
    <p class="meta">${p.colocator} · ${p.n_addresses} addresses · ${p.n_ein} EINs${p.tower ? " · tower" : ""}</p>
    <p>${sysChips(p.systems)}</p>
    ${note}
    ${fun}
    <h3>Flag this place</h3>
    <form id="flag-form">
      <label>Reason
        <select name="reason">
          ${Object.entries(state.reasons)
            .map(([k, v]) => `<option value="${k}">${v}</option>`)
            .join("")}
        </select>
      </label>
      <label>Note
        <textarea name="note" rows="3" maxlength="500" placeholder="What did you see?"></textarea>
      </label>
      <button type="submit">Add flag</button>
    </form>
    <h3>Flags</h3>
    <ul class="flags">${flags || "<li class='meta'>None yet.</li>"}</ul>
  `;
  sheet.hidden = false;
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
  if (m) {
    cluster.zoomToShowLayer(m, () => m.openPopup());
    map.panTo(m.getLatLng());
  }
  history.replaceState(null, "", `#${id}`);
}

function visible(p) {
  const q = document.getElementById("q").value.trim().toLowerCase();
  if (![...state.active].some((s) => (p.systems || []).includes(s))) return false;
  if (!q) return true;
  const hay = `${p.street} ${p.city} ${p.state} ${p.zip} ${p.brand}`.toLowerCase();
  return hay.includes(q);
}

function renderMarkers() {
  cluster.clearLayers();
  markers.clear();
  for (const p of state.pins) {
    if (!visible(p) || p.lat == null) continue;
    const m = L.marker([p.lat, p.lon]);
    m.bindPopup(
      `<strong>${placeLine(p)}</strong><br>${sysChips(p.systems)}<br><button data-id="${p.id}">Open</button>`
    );
    m.on("popupopen", (e) => {
      const btn = e.popup.getElement()?.querySelector("button[data-id]");
      if (btn) btn.onclick = () => openPin(p.id);
    });
    cluster.addLayer(m);
    markers.set(p.id, m);
  }
}

function renderTop(top) {
  const ol = document.getElementById("top");
  ol.innerHTML = top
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
  ol.querySelectorAll("button").forEach((b) => {
    b.onclick = () => openPin(b.dataset.id);
  });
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

document.getElementById("close").onclick = () => {
  document.getElementById("sheet").hidden = true;
};
document.getElementById("q").addEventListener("input", () => renderMarkers());

const boot = await Promise.all([
  fetch("/api/meta").then((r) => r.json()),
  fetch("/api/pins").then((r) => r.json()),
  fetch("/api/top").then((r) => r.json()),
]);
state.reasons = boot[0].reasons;
state.pins = boot[1].pins || [];
state.byId = new Map(state.pins.map((p) => [p.id, p]));
renderFilters();
renderTop(boot[2].top || []);
renderMarkers();
const hash = location.hash.replace(/^#/, "");
if (hash) openPin(hash);
