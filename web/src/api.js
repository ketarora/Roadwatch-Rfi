export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.error ?? `Request failed (${status})`);
    this.status = status;
    this.code = payload?.code;
    this.details = payload?.details;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = { error: text }; }
  if (!response.ok) throw new ApiError(response.status, payload);
  return payload;
}

async function upload(path, file) {
  const response = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': file.type, 'x-filename': encodeURIComponent(file.name) },
    body: file,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = { error: text }; }
  if (!response.ok) throw new ApiError(response.status, payload);
  return payload;
}

const qs = (params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/me'),
  meta: () => request('/meta'),
  demoAccounts: () => request('/demo-accounts'),
  rfis: (params) => request(`/rfis${qs(params)}`),
  rfi: (id) => request(`/rfis/${id}`),
  createRfi: (body) => request('/rfis', { method: 'POST', body }),
  updateDraft: (id, body) => request(`/rfis/${id}`, { method: 'PATCH', body }),
  submit: (id) => request(`/rfis/${id}/submit`, { method: 'POST' }),
  schedule: (id) => request(`/rfis/${id}/schedule`, { method: 'POST' }),
  inspect: (id, body) => request(`/rfis/${id}/inspect`, { method: 'POST', body }),
  decide: (id, body) => request(`/rfis/${id}/decide`, { method: 'POST', body }),
  resubmit: (id, body) => request(`/rfis/${id}/resubmit`, { method: 'POST', body }),
  revoke: (id, body) => request(`/rfis/${id}/revoke`, { method: 'POST', body }),
  uploadEvidence: (id, file) => upload(`/rfis/${id}/evidence`, file),
  deleteEvidence: (id) => request(`/evidence/${id}`, { method: 'DELETE' }),
  progress: (packageId, asOf) => request(`/progress${qs({ packageId, asOf })}`),
  strip: (packageId, asOf) => request(`/strip${qs({ packageId, asOf })}`),
  dashboard: (packageId, asOf) => request(`/dashboard${qs({ packageId, asOf })}`),
  weeklyPdfUrl: (packageId, asOf) => `/api/reports/weekly.pdf${qs({ packageId, asOf })}`,
  exportCsvUrl: (params) => `/api/rfis/export.csv${qs(params)}`,
  plan: (packageId) => request(`/plan${qs({ packageId })}`),
  savePlan: (body) => request('/plan', { method: 'PUT', body }),
  audit: (params) => request(`/admin/audit${qs(params)}`),
  createUser: (body) => request('/admin/users', { method: 'POST', body }),
  createPackage: (body) => request('/admin/packages', { method: 'POST', body }),
};
