export const parseChainage = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const text = String(value ?? '').trim();
  const m = /^(\d{1,3})\s*\+\s*(\d{1,3})$/.exec(text);
  if (m) {
    const metres = Number(m[2]);
    return metres < 1000 ? Number(m[1]) * 1000 + metres : NaN;
  }
  return /^\d+$/.test(text) ? Number(text) : NaN;
};

export const daysAgoDateStr = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);

export const fmtChainage = (metres) => {
  if (metres === null || metres === undefined || Number.isNaN(Number(metres))) return '—';
  const value = Math.round(Number(metres));
  const km = Math.floor(Math.abs(value) / 1000);
  const m = Math.abs(value) % 1000;
  return `${value < 0 ? '-' : ''}${km}+${String(m).padStart(3, '0')}`;
};

export const fmtRange = (fromM, toM) => `${fmtChainage(fromM)}–${fmtChainage(toM)}`;

export const fmtKm = (km, digits = 3) =>
  `${Number(km ?? 0).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })} km`;

export const fmtKmShort = (km) => `${Number(km ?? 0).toFixed(Number(km) >= 10 ? 1 : 2)}`;

export const fmtDate = (iso) => {
  if (!iso) return '—';
  const date = new Date(iso);
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const date = new Date(iso);
  return `${date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}, ${date.toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit',
  })}`;
};

export const fromNow = (iso) => {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 0) return 'scheduled';
  const hours = diff / 36e5;
  if (hours < 1) return `${Math.max(1, Math.round(diff / 6e4))} min ago`;
  if (hours < 24) return `${Math.round(hours)} h ago`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)} d ago`;
  const months = Math.round(days / 30);
  return months < 12 ? `${months} mo ago` : `${(months / 12).toFixed(1)} y ago`;
};

export const STATUS = {
  draft: { label: 'Draft', tone: 'slate' },
  submitted: { label: 'Submitted', tone: 'steel' },
  scheduled: { label: 'Scheduled', tone: 'violet' },
  inspected: { label: 'Inspected', tone: 'blue' },
  approved: { label: 'Approved', tone: 'green' },
  partly_approved: { label: 'Partly approved', tone: 'amber' },
  rejected: { label: 'Rejected', tone: 'red' },
  revoked: { label: 'Approval revoked', tone: 'red' },
  not_started: { label: 'Not started', tone: 'muted' },
};

export const ROLE_LABEL = {
  contractor: 'Contractor',
  engineer: 'Engineer',
  manager: 'Project manager',
  admin: 'Administrator',
};
