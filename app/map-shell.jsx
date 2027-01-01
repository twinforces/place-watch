"use client";

import { useEffect } from "react";

export default function MapShell() {
  useEffect(() => {
    if (window.__placeWatchBooted) return;
    window.__placeWatchBooted = true;
    const leaflet = document.createElement("script");
    leaflet.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    leaflet.onload = () => {
      const cluster = document.createElement("script");
      cluster.src =
        "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js";
      cluster.onload = () => {
        const app = document.createElement("script");
        app.type = "module";
        app.src = "/app.js";
        document.body.appendChild(app);
      };
      document.body.appendChild(cluster);
    };
    document.body.appendChild(leaflet);
  }, []);

  return (
    <>
      <header className="bar">
        <div>
          <h1>
            <a href="#places" id="home-link">
              Place Watch
            </a>
          </h1>
          <p className="lede">
            Places that show up in more than one public program. Ranking is
            overlap across mailbox, charity, DOT, Medicare, and PPP. Votes mark
            a pin sketchy or ok. This is a watch list, not a fraud determination.
          </p>
          <nav className="views" aria-label="Map view">
            <a href="#places" id="view-places">
              Places
            </a>
            <a href="#votes" id="view-votes">
              Votes
            </a>
            <a href="/visit">Visit</a>
            <button type="button" id="help" className="help" aria-label="How Place Watch works">
              ?
            </button>
          </nav>
        </div>
        <label className="search">
          Search
          <input id="q" type="search" placeholder="street, city, brand" />
        </label>
      </header>
      <main>
        <aside id="list">
          <h2 id="list-title">Top 10 mills</h2>
          <p className="hint" id="list-hint">
            One per metro. Towers (500+ rows) stay on the map.
          </p>
          <nav
            id="board-windows"
            className="windows"
            hidden
            aria-label="Leaderboard period"
          ></nav>
          <ol id="top"></ol>
          <div id="filters"></div>
        </aside>
        <div id="map"></div>
        <section id="sheet" hidden>
          <button id="close" type="button">
            Back
          </button>
          <div id="sheet-body"></div>
        </section>
      </main>
      <div id="tour" hidden>
        <div className="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title">
          <p className="tour-kicker" data-tour-kicker>
            1 of 4
          </p>
          <h2 id="tour-title" data-tour-title>
            What this is
          </h2>
          <p data-tour-body></p>
          <div className="tour-actions">
            <button type="button" className="tour-skip" data-tour-skip>
              Skip
            </button>
            <div className="tour-nav">
              <button type="button" data-tour-back hidden>
                Back
              </button>
              <button type="button" className="tour-next" data-tour-next>
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
