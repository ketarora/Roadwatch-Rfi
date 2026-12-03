import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { STATUS } from './format.js';

/** A photographic project band: adapts between night (dark) and golden daylight (light) shots. */
export function SiteBanner({ photo, lightPhoto, theme = 'dark', kicker, title, meta, stats = [] }) {
  const src = theme === 'light' && lightPhoto ? lightPhoto : photo;
  return (
    <section className="site-banner">
      <img src={src} alt="" aria-hidden="true" />
      <div className="site-banner-body">
        <div>
          {kicker && <div className="eyebrow site-kicker">{kicker}</div>}
          <h2 className="site-title">{title}</h2>
          {meta && <div className="site-meta mono">{meta}</div>}
        </div>
        {stats.length > 0 && (
          <div className="site-stats">
            {stats.map((stat) => (
              <div className="site-stat" key={stat.label}>
                <span className="site-stat-value">{stat.value}</span>
                <span className="site-stat-label">{stat.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- brand */

export function BrandMark({ size = 38 }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="11" fill="#0f171f" stroke="rgba(255,255,255,0.14)" />
      <path d="M13 33 L18 7" stroke="#f5b82e" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M27 33 L22 7" stroke="#f5b82e" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M20 30v-2.5M20 24.5V22M20 19v-2.5M20 13.5V11" stroke="#f5b82e" strokeWidth="1.8" strokeLinecap="round" opacity="0.8" />
      <path d="M6 33h28" stroke="rgba(255,255,255,0.45)" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

const ICONS = {
  register: 'M4 6h16M4 12h16M4 18h10',
  strip: 'M4 6h16M4 12h16M4 18h16M7 4v4M13 10v4M9 16v4',
  dashboard: 'M4 20V9M10 20V4M16 20v-7M22 20v-4',
  admin: 'M4 7h16M4 12h16M4 17h16',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M4 12l5 5L20 6',
  clock: 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z',
  alert: 'M12 9v4m0 4h.01M10.3 3.9L2.5 18a1.8 1.8 0 001.6 2.7h15.8A1.8 1.8 0 0021.5 18L13.7 3.9a1.8 1.8 0 00-3.4 0z',
  refresh: 'M20 12a8 8 0 10-3 6.2M20 5v7h-7',
  logout: 'M15 12H4m0 0l3.5-3.5M4 12l3.5 3.5M10 4h9a1 1 0 011 1v14a1 1 0 01-1 1h-9',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5',
  cube: 'M12 2l8.5 4.9v10.2L12 22l-8.5-4.9V6.9L12 2zM12 12l8.5-4.9M12 12v10M12 12L3.5 7.1',
  download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
  calendar: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  chevron: 'M9 6l6 6-6 6',
  flag: 'M6 21V4h12l-2 4 2 4H6',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1zM12 17a4 4 0 100-8 4 4 0 000 8z',
  sun: 'M12 17a5 5 0 100-10 5 5 0 000 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20.5 14.6A8.5 8.5 0 019.4 3.5a8.5 8.5 0 1011.1 11.1z',
  file: 'M14 3H7a1 1 0 00-1 1v16a1 1 0 001 1h10a1 1 0 001-1V8l-5-5zM14 3v5h5',
};

export function Icon({ name, size = 16, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.register} />
    </svg>
  );
}

/* ------------------------------------------------------------------ pieces */

export function StatusBadge({ status, outline = false }) {
  const meta = STATUS[status] ?? { label: status, tone: 'muted' };
  return <span className={`badge ${meta.tone} ${outline ? 'outline' : ''}`}>{meta.label}</span>;
}

export function LayerTag({ layer }) {
  if (!layer) return null;
  return (
    <span className="layer-tag" style={{ '--layer': layer.color ?? '#888' }}>
      <i />{layer.code}
    </span>
  );
}

/** Compact chainage bar for one RFI (or any segment list) inside a range. */
export function ChainageBar({ fromM, toM, segments = [], height = 14, labels = false }) {
  const span = Math.max(1, toM - fromM);
  return (
    <div>
      <div className="range-bar" style={{ height }}>
        {segments.map((seg, index) => {
          const segFrom = seg.fromM ?? seg.from_m;
          const segTo = seg.toM ?? seg.to_m;
          const left = ((Math.max(fromM, segFrom) - fromM) / span) * 100;
          const width = ((Math.min(toM, segTo) - Math.max(fromM, segFrom)) / span) * 100;
          if (width <= 0) return null;
          return (
            <div
              key={`${segFrom}-${segTo}-${index}`}
              className={`seg ${seg.status} ${seg.atRisk ? 'at-risk' : ''}`}
              style={{ left: `${left}%`, width: `${width}%` }}
              title={`${seg.range ?? `${seg.fromM}–${seg.toM}`} · ${STATUS[seg.status]?.label ?? seg.status}`}
            />
          );
        })}
      </div>
      {labels && (
        <div className="range-scale mono">
          <span>{`${Math.floor(fromM / 1000)}+${String(fromM % 1000).padStart(3, '0')}`}</span>
          <span>{`${Math.floor(toM / 1000)}+${String(toM % 1000).padStart(3, '0')}`}</span>
        </div>
      )}
    </div>
  );
}

export function Loading({ label = 'Loading' }) {
  return (
    <div className="loading">
      <span className="spinner" />{label}…
    </div>
  );
}

export function EmptyState({ icon = 'file', title, children }) {
  return (
    <div className="empty">
      <Icon name={icon} size={22} />
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="banner danger" style={{ margin: '12px 0' }}>
      <div style={{ flex: 1 }}>
        <strong>{error?.message ?? 'Something went wrong'}</strong>
        {error?.details?.gaps && (
          <div className="tiny" style={{ marginTop: 4 }}>
            Missing: {error.details.gaps.map((gap) => gap.label).join(', ')}
          </div>
        )}
      </div>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, width = 540 }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="drawer" style={{ width: `min(${width}px, 100%)` }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-head">
          <div>
            <div className="card-title">{title}</div>
            {subtitle && <div className="card-sub">{subtitle}</div>}
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="drawer-body">
          {children}
          {footer && <div className="action-row" style={{ marginTop: 4 }}>{footer}</div>}
        </div>
      </div>
    </>
  );
}

export function Field({ label, hint, children, style }) {
  return (
    <label className="field" style={style}>
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/* ------------------------------------------------------------------ toasts */

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, tone = 'ok', title) => {
    const id = Math.random().toString(36).slice(2);
    setItems((list) => [...list, { id, message, tone, title }]);
    setTimeout(() => setItems((list) => list.filter((item) => item.id !== id)), 5200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts">
        {items.map((item) => (
          <div key={item.id} className={`toast ${item.tone}`}>
            {item.title && <strong>{item.title}</strong>}
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext)?.push ?? (() => {});

/* --------------------------------------------------------------- data hook */

export function useApi(loader, deps = [], { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: enabled });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    Promise.resolve()
      .then(loader)
      .then((data) => { if (alive) setState({ data, error: null, loading: false }); })
      .catch((error) => { if (alive) setState({ data: null, error, loading: false }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  return { ...state, reload: () => setTick((value) => value + 1) };
}
