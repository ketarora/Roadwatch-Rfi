import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Icon, StatusBadge } from '../ui.jsx';

export default function CommandPalette({ open, onClose, ctx, theme, onToggleTheme, onNavigate }) {
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [rfis, setRfis] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    if (ctx.pkgId) {
      api.rfis({ packageId: ctx.pkgId }).then((res) => setRfis(res.rfis ?? [])).catch(() => {});
    }
  }, [open, ctx.pkgId]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const actions = [
      { id: 'nav-register', kind: 'View', label: 'Go to RFI Register', hint: '1', run: () => onNavigate('register') },
      { id: 'nav-strip', kind: 'View', label: 'Go to Strip View & 3D Twin', hint: '2', run: () => onNavigate('strip') },
      { id: 'nav-dashboard', kind: 'View', label: 'Go to Progress Dashboard', hint: '3', run: () => onNavigate('dashboard') },
      ...(ctx.user && ['admin', 'manager'].includes(ctx.user.role)
        ? [{ id: 'nav-admin', kind: 'View', label: 'Go to Admin & Audit Trail', hint: '4', run: () => onNavigate('admin') }]
        : []),
      {
        id: 'act-theme',
        kind: 'Action',
        label: `Switch to ${theme === 'dark' ? 'Light (Studio Contrast)' : 'Dark (Obsidian Telemetry)'} theme`,
        hint: 'T',
        run: onToggleTheme,
      },
      ...(ctx.pkgId
        ? [{
            id: 'act-pdf',
            kind: 'Export',
            label: `Download Weekly Progress PDF (${ctx.pkg?.code ?? 'package'})`,
            hint: 'PDF',
            run: () => window.open(api.weeklyPdfUrl(ctx.pkgId), '_blank', 'noopener'),
          }]
        : []),
      ...ctx.packages
        .filter((p) => p.id !== ctx.pkgId)
        .map((p) => ({
          id: `pkg-${p.id}`,
          kind: 'Package',
          label: `Switch active package to ${p.code} · ${p.name}`,
          hint: 'PKG',
          run: () => ctx.setPkgId(p.id),
        })),
    ];

    const rfiItems = rfis
      .filter((r) => !q || `${r.code} ${r.range} ${r.layer_code} ${r.description} ${r.statusLabel}`.toLowerCase().includes(q))
      .slice(0, 8)
      .map((r) => ({
        id: `rfi-${r.id}`,
        kind: 'RFI',
        label: `${r.code} · ${r.range}`,
        sub: r.description,
        status: r.status,
        run: () => ctx.openRfi(r.id),
      }));

    const filteredActions = actions.filter((a) => !q || `${a.kind} ${a.label}`.toLowerCase().includes(q));
    return [...rfiItems, ...filteredActions].slice(0, 12);
  }, [query, rfis, ctx, theme, onNavigate, onToggleTheme]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter' && items[activeIndex]) {
      event.preventDefault();
      items[activeIndex].run();
      onClose();
    }
  };

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="cmd-modal" role="dialog" aria-modal="true" aria-label="Quick command palette" onKeyDown={onKeyDown}>
        <div className="cmd-input-wrap">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Search RFIs by code or chainage (e.g. 10+500, DBM), or run an action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-sm btn-ghost" onClick={onClose}>Esc</button>
        </div>
        <div className="cmd-list">
          {items.length === 0 && (
            <div className="empty" style={{ padding: 28 }}>
              <strong>No matches</strong>
              <span className="tiny">Try an RFI number, chainage like 10+500, or a screen name.</span>
            </div>
          )}
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`cmd-item ${idx === activeIndex ? 'active' : ''}`}
              onClick={() => { item.run(); onClose(); }}
            >
              <span className="badge slate no-dot">{item.kind}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className={item.kind === 'RFI' ? 'mono' : ''} style={{ fontWeight: 560 }}>{item.label}</div>
                {item.sub && <div className="tiny muted truncate">{item.sub}</div>}
              </div>
              {item.status && <StatusBadge status={item.status} outline />}
              {item.hint && <kbd className="nav-key" style={{ opacity: 1 }}>{item.hint}</kbd>}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

