import type { ReactNode } from "react";

/** A loading placeholder that keeps roughly the height of the content it stands for, so nothing jumps. */
export function Loading({ label = "Loading", lines = 4, height }: { label?: string; lines?: number; height?: number }) {
  return (
    <div className="loading" role="status" aria-live="polite" style={height ? { minHeight: height } : undefined}>
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton" style={{ width: `${[92, 78, 85, 64, 88, 70][i % 6]}%` }} aria-hidden="true" />
      ))}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", error, onRetry }: { title?: string; error?: Error | string; onRetry?: () => void }) {
  const message = typeof error === "string" ? error : error?.message;
  return (
    <div className="state state--error" role="alert">
      <h3 className="state__title">{title}</h3>
      {message && <p className="state__body">{message}</p>}
      {onRetry && (
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state state--empty">
      <h3 className="state__title">{title}</h3>
      {children && <div className="state__body">{children}</div>}
    </div>
  );
}
