import { useEffect, useState } from "react";
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, type Catalog } from "./catalog";
import { useMe } from "./me";
import { CataloguePage } from "./pages/CataloguePage";
import { CosmeticPage } from "./pages/CosmeticPage";
import { VaultPage } from "./pages/VaultPage";

function PlayerSearch() {
  const [name, setName] = useState("");
  const navigate = useNavigate();
  return (
    <form
      className="player-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const n = name.trim();
        if (n) navigate(`/p/${encodeURIComponent(n)}`);
        setName("");
      }}
    >
      <label htmlFor="player-search" className="visually-hidden">
        Look up a player
      </label>
      <input
        id="player-search"
        aria-label="Look up a player"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Look up a player"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit">Open vault</button>
    </form>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);
  return null;
}

function Shell({ catalog }: { catalog: Catalog | null }) {
  const me = useMe();
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname === "/") document.title = "Mineplex cosmetics";
  }, [pathname]);

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <header className="masthead">
        <Link to="/" className="wordmark">
          Mineplex cosmetics
        </Link>
        <nav className="masthead-nav" aria-label="Main">
          <Link to="/" aria-current={pathname === "/" ? "page" : undefined}>
            Catalogue
          </Link>
          {me && (
            <Link to={`/p/${encodeURIComponent(me)}`} aria-current={pathname.toLowerCase() === `/p/${me.toLowerCase()}` ? "page" : undefined}>
              My vault
            </Link>
          )}
        </nav>
        <PlayerSearch />
      </header>
      <div id="main">
        {catalog ? (
          <Routes>
            <Route path="/" element={<CataloguePage catalog={catalog} />} />
            <Route path="/c/:id" element={<CosmeticPage catalog={catalog} />} />
            <Route path="/p/:name" element={<VaultPage catalog={catalog} />} />
            <Route
              path="*"
              element={
                <main className="sheet narrow">
                  <h1>Nothing here</h1>
                  <p>
                    <Link to="/">Go to the catalogue</Link>
                  </p>
                </main>
              }
            />
          </Routes>
        ) : (
          <main className="sheet" aria-busy="true">
            <div className="album-skeleton" />
          </main>
        )}
      </div>
      <footer className="colophon">
        <p>
          A fan-made viewer, not run by Mineplex. Data comes from the{" "}
          <a href="https://api.mineplex.com" rel="noreferrer">
            Mineplex Public API
          </a>
          ; owner counts refresh every 30 minutes. Minecraft textures belong to Mojang.
        </p>
        <p>
          <a href="https://github.com/BillyDotWS/cosmetics-viewer" rel="noreferrer">
            Source on GitHub
          </a>
        </p>
      </footer>
    </>
  );
}

export default function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    api.catalog().then(setCatalog);
  }, []);
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Shell catalog={catalog} />
    </BrowserRouter>
  );
}
