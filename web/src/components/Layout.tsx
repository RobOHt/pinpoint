import { useEffect, useState, type ReactNode } from "react";
import { href, useRoute } from "../lib/router.ts";
import { IconClose, IconMenu } from "./icons.tsx";

export const NAV: Array<{ path: string; label: string }> = [
  { path: "", label: "Overview" },
  { path: "charts", label: "Charts" },
  { path: "faults", label: "Faults" },
  { path: "evals", label: "Evals" },
  { path: "try", label: "Try it" },
  { path: "method", label: "Method" },
  { path: "skill", label: "Skill" },
];

export const REPO_URL = "https://github.com/RobOHt/pinpoint";
export const FINE_URL = "https://github.com/boschresearch/fine-patents";
export const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="mark">
      <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
      <circle cx="12" cy="12" r="1.9" fill="currentColor" />
    </svg>
  );
}

function focusMain() {
  const main = document.getElementById("main");
  main?.focus();
  main?.scrollIntoView();
}

export function Header() {
  const route = useRoute();
  const current = route.path[0] ?? "";
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [route.raw]);

  return (
    <header className="site-header">
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          focusMain();
        }}
      >
        Skip to content
      </a>
      <div className="wrap site-header__inner">
        <a className="brand" href={href("")} aria-label="Pinpoint, overview">
          <Mark />
          <span className="brand__name">Pinpoint</span>
        </a>
        <button
          type="button"
          className="nav-toggle icon-btn"
          aria-expanded={open}
          aria-controls="site-nav"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <IconClose size={18} /> : <IconMenu size={18} />}
          <span className="visually-hidden">{open ? "Close the menu" : "Open the menu"}</span>
        </button>
        <nav id="site-nav" className={`site-nav${open ? " is-open" : ""}`} aria-label="Main">
          <ul>
            {NAV.map((item) => (
              <li key={item.path}>
                <a href={href(item.path)} aria-current={current === item.path ? "page" : undefined}>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap site-footer__inner">
        <div className="site-footer__brand">
          <Mark size={18} />
          <span>Pinpoint</span>
        </div>
        <p>
          Cases, claims and examiner citations come from{" "}
          <a href={FINE_URL} target="_blank" rel="noopener noreferrer">
            FiNE-Patents
          </a>{" "}
          (Knappich et al., SIGIR 2026), used under{" "}
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">
            CC BY 4.0
          </a>
          . Pinpoint is an independent prototype on public data and is not affiliated with any company.
        </p>
        <p>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            Source code on GitHub
          </a>
        </p>
      </div>
    </footer>
  );
}

export function Page({ title, lede, children, narrow = false, actions }: { title: string; lede?: ReactNode; children: ReactNode; narrow?: boolean; actions?: ReactNode }) {
  return (
    <div className={`page wrap${narrow ? " wrap--narrow" : ""}`}>
      <header className="page__head">
        <div>
          <h1 className="page__title" tabIndex={-1} data-page-heading>
            {title}
          </h1>
          {lede && <p className="page__lede">{lede}</p>}
        </div>
        {actions && <div className="page__actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
