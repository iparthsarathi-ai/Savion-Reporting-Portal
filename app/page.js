import Script from "next/script";

export default function Portal() {
  return <>
    <header className="top"><div className="shell top-row">
      <a className="brand" href="/" aria-label="Savion Reporting Portal home">
        <span aria-hidden="true">S</span> Savion Reporting Portal
      </a>
      <button id="logout" className="quiet" hidden>Sign out</button>
    </div></header>
    <main className="shell">
      <p id="notice" role="status" aria-live="polite" />
      <div id="app" aria-busy="true" />
    </main>
    <Script src="/portal.js" strategy="afterInteractive" />
  </>;
}
