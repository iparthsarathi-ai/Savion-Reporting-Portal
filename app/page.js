import Script from "next/script";

export default function Portal() {
  return <>
    <header className="top">
      <div className="shell top-row">
        <a className="brand" href="/" aria-label="Savion Reporting Portal home">
          <img src="/savion-mark.png" alt="" width="117" height="245" /> Savion Reporting Portal
        </a>
        <div className="account">
          <span id="who" />
          <button id="logout" className="quiet" hidden>Sign out</button>
        </div>
      </div>
      <nav id="nav" className="shell" aria-label="Portal sections" hidden />
    </header>
    <main className="shell">
      <div id="app" aria-busy="true"><p className="loading">Loading your portal…</p></div>
    </main>
    <p id="notice" role="status" aria-live="polite" />
    <Script src="/portal.js" strategy="afterInteractive" />
  </>;
}
