import express from 'express';
import { z } from 'zod';
import { newId, nowIso } from './db.js';
import {
  HttpError, canAccessPackage, canSeeRfi, createRfi, decideRfi, getLayer, getRfi, inspectRfi,
  listLayers, listPackages, resubmitRfi, revokeApproval, scheduleRfi, submitRfi, updateDraft,
} from './lib/domain.js';
import {
  authenticate, clearFailures, createSession, destroySession, hashPassword, isLockedOut, noteFailure,
  parseCookies, publicUser, userForToken,
} from './lib/auth.js';
import {
  dashboard, exportRfisCsv, listRfis, packageProgress, rfiDetail, stripView,
} from './lib/reporting.js';
import { buildWeeklyReportPdf } from './lib/pdf.js';
import { parseChainage } from './lib/chainage.js';
import { addEvidence, evidenceFile, removeEvidence } from './lib/evidence.js';

const COOKIE = 'sid';

const chainage = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const metres = typeof value === 'number' ? Math.round(value) : parseChainage(value);
  if (!Number.isFinite(metres)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Chainage must look like 12+300' });
    return z.NEVER;
  }
  return metres;
});

const handshake = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
    }
    if (error?.issues) {
      return res.status(400).json({
        error: error.issues[0]?.message ?? 'Invalid request',
        code: 'VALIDATION',
        details: error.issues,
      });
    }
    next(error);
  }
};

const body = (schema) => (req) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw parsed.error;
  return parsed.data;
};

const query = (schema) => (req) => {
  const parsed = schema.safeParse(req.query ?? {});
  if (!parsed.success) throw parsed.error;
  return parsed.data;
};

const idParam = (req) => {
  const parsed = z.string().uuid().safeParse(req.params.id);
  if (!parsed.success) throw new HttpError(400, 'BAD_ID', 'Malformed id');
  return parsed.data;
};

const requireRole = (user, ...roles) => {
  if (!roles.includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN_ROLE', `This action is for ${roles.join(' / ')} accounts`);
  }
};

export function createApi(store, { demoMode = true } = {}) {
  const api = express.Router();
  api.use(express.json({ limit: '256kb' }));

  api.use((req, res, next) => {
    const cookies = parseCookies(req.headers.cookie ?? '');
    req.user = userForToken(store, cookies[COOKIE]);
    req.sessionToken = cookies[COOKIE] ?? null;
    next();
  });

  // Mutations must come from our own origin (cookie sessions + no CSRF token).
  api.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin) return next(); // curl / server-to-server
    try {
      if (new URL(origin).host === req.headers.host) return next();
    } catch { /* malformed origin */ }
    return res.status(403).json({ error: 'Cross-origin request refused', code: 'BAD_ORIGIN' });
  });

  const requireAuth = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Sign in first', code: 'UNAUTHENTICATED' });
    next();
  };

  /* ------------------------------------------------------------------- auth */

  api.post('/auth/login', handshake(async (req, res) => {
    const input = body(z.object({ email: z.string().email(), password: z.string().min(1) }))(req);
    const key = `${input.email.toLowerCase()}|${req.ip}`;
    if (isLockedOut(key)) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait 30 seconds and try again.');
    }
    let user;
    try {
      user = authenticate(store, input.email, input.password);
    } catch (error) {
      noteFailure(key);
      throw error;
    }
    clearFailures(key);
    const session = createSession(store, user.id);
    res.cookie(COOKIE, session.token, {
      httpOnly: true, sameSite: 'lax', path: '/', expires: new Date(session.expiresAt),
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    });
    res.json({ user: publicUser(user, packageIdsOf(store, user)) });
  }));

  api.post('/auth/logout', handshake(async (req, res) => {
    destroySession(store, req.sessionToken);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  }));

  api.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in', code: 'UNAUTHENTICATED' });
    res.set('Cache-Control', 'private, no-store');
    res.json({ user: publicUser(req.user, packageIdsOf(store, req.user)) });
  });

  api.get('/demo-accounts', (req, res) => {
    if (!demoMode) return res.json({ accounts: [] });
    res.json({
      accounts: store.all(
        `SELECT name, email, role, org FROM users WHERE active = 1
         ORDER BY CASE role WHEN 'contractor' THEN 1 WHEN 'engineer' THEN 2 WHEN 'manager' THEN 3 ELSE 4 END`,
      ),
    });
  });

  api.use(requireAuth);

  /* ------------------------------------------------------------------- meta */

  api.get('/meta', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({
      user: publicUser(req.user, packageIdsOf(store, req.user)),
      packages: listPackages(store).map((pkg) => ({
        ...pkg, assigned: canAccessPackage(store, req.user, pkg.id),
      })),
      layers: listLayers(store),
      users: req.user.role === 'contractor' ? undefined : store.all(
        'SELECT id, name, email, role, org FROM users WHERE active = 1 ORDER BY role, name',
      ),
    });
  });

  /* -------------------------------------------------------------------- RFIs */

  api.get('/rfis', handshake(async (req, res) => {
    const filters = query(z.object({
      packageId: z.string().uuid().optional(),
      layerId: z.string().uuid().optional(),
      status: z.string().optional(),
      q: z.string().max(80).optional(),
      overdue: z.enum(['1', 'true']).optional(),
      atRisk: z.enum(['1', 'true']).optional(),
    }))(req);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      rfis: listRfis(store, req.user, {
        packageId: filters.packageId,
        layerId: filters.layerId,
        status: filters.status,
        q: filters.q,
        overdue: Boolean(filters.overdue),
        atRisk: Boolean(filters.atRisk),
      }),
    });
  }));

  api.get('/rfis/export.csv', handshake(async (req, res) => {
    const filters = query(z.object({
      packageId: z.string().uuid().optional(),
      layerId: z.string().uuid().optional(),
      status: z.string().optional(),
      q: z.string().max(80).optional(),
      overdue: z.enum(['1', 'true']).optional(),
      atRisk: z.enum(['1', 'true']).optional(),
    }))(req);
    if (filters.packageId && !canAccessPackage(store, req.user, filters.packageId)) {
      throw new HttpError(403, 'FORBIDDEN_PACKAGE', 'You are not assigned to this package');
    }
    const csv = exportRfisCsv(store, req.user, {
      packageId: filters.packageId,
      layerId: filters.layerId,
      status: filters.status,
      q: filters.q,
      overdue: Boolean(filters.overdue),
      atRisk: Boolean(filters.atRisk),
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Disposition', 'attachment; filename="roadwatch-rfis.csv"');
    res.send(csv);
  }));

  api.get('/rfis/:id', handshake(async (req, res) => {
    const rfi = getRfi(store, idParam(req));
    if (!canSeeRfi(store, req.user, rfi)) {
      throw new HttpError(403, 'FORBIDDEN', 'You cannot see this RFI');
    }
    res.set('Cache-Control', 'private, no-store');
    res.json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis', handshake(async (req, res) => {
    const input = body(z.object({
      packageId: z.string().uuid(),
      layerId: z.string().uuid(),
      from: chainage,
      to: chainage,
      description: z.string().max(600).optional().default(''),
    }))(req);
    const rfi = createRfi(store, req.user, {
      packageId: input.packageId, layerId: input.layerId, fromM: input.from, toM: input.to,
      description: input.description,
    });
    res.status(201).json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.patch('/rfis/:id', handshake(async (req, res) => {
    const input = body(z.object({
      from: chainage.optional(), to: chainage.optional(), description: z.string().max(600).optional(),
    }))(req);
    const rfi = updateDraft(store, req.user, idParam(req), {
      fromM: input.from, toM: input.to, description: input.description,
    });
    res.json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis/:id/submit', handshake(async (req, res) => {
    const rfi = submitRfi(store, req.user, idParam(req));
    res.json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis/:id/schedule', handshake(async (req, res) => {
    const input = body(z.object({ scheduledAt: z.string().datetime().optional() }))(req);
    const rfi = scheduleRfi(store, req.user, idParam(req), input);
    res.json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis/:id/inspect', handshake(async (req, res) => {
    const input = body(z.object({ notes: z.string().max(600).optional() }))(req);
    const rfi = inspectRfi(store, req.user, idParam(req), input);
    res.json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis/:id/decide', handshake(async (req, res) => {
    const input = body(z.object({
      decision: z.enum(['approved', 'rejected', 'partial']),
      reason: z.string().max(600).optional(),
      approvedFrom: chainage.optional(),
      approvedTo: chainage.optional(),
      version: z.number().int().optional(),
    }))(req);
    const rfi = decideRfi(store, req.user, idParam(req), {
      decision: input.decision,
      reason: input.reason,
      approvedFromM: input.approvedFrom,
      approvedToM: input.approvedTo,
      version: input.version,
    });
    res.json({ rfi: rfiDetail(store, rfi.id), childRevision: rfi.childRevision ?? null });
  }));

  api.post('/rfis/:id/resubmit', handshake(async (req, res) => {
    const input = body(z.object({
      from: chainage.optional(), to: chainage.optional(), description: z.string().max(600).optional(),
    }))(req);
    const rfi = resubmitRfi(store, req.user, idParam(req), {
      fromM: input.from, toM: input.to, description: input.description,
    });
    res.status(201).json({ rfi: rfiDetail(store, rfi.id) });
  }));

  api.post('/rfis/:id/revoke', handshake(async (req, res) => {
    const input = body(z.object({
      from: chainage, to: chainage, reason: z.string().min(4).max(600),
    }))(req);
    const result = revokeApproval(store, req.user, idParam(req), {
      fromM: input.from, toM: input.to, reason: input.reason,
    });
    res.json({
      rfi: rfiDetail(store, result.rfi.id),
      revokedMetres: result.revokedMetres,
      flagged: result.flagged,
    });
  }));
  /* --------------------------------------------------------------- evidence */

  // The photo arrives as raw bytes with its real content type, so there is no
  // base64 padding to inflate it and no JSON limit to raise for every route.
  api.post('/rfis/:id/evidence', express.raw({ type: 'image/*', limit: '3mb' }), handshake(async (req, res) => {
    const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    let filename = 'site-photo.jpg';
    try {
      filename = decodeURIComponent(String(req.headers['x-filename'] ?? ''));
    } catch { /* keep the fallback */ }
    const evidence = addEvidence(store, req.user, idParam(req), { filename, mime, data: req.body });
    res.status(201).json({ evidence, rfi: rfiDetail(store, evidence.rfi_id) });
  }));

  const safeDispositionFilename = (name, fallback = 'download') => {
    const cleaned = String(name ?? '')
      .replace(/[\r\n\x00-\x1f\x7f"\\/;]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    return cleaned || fallback;
  };

  api.get('/evidence/:id', handshake(async (req, res) => {
    const row = evidenceFile(store, req.user, idParam(req));
    res.set('Content-Type', row.mime);
    res.set('Content-Length', String(row.bytes));
    res.set('Cache-Control', 'private, max-age=300');
    res.set('Content-Disposition', `inline; filename="${safeDispositionFilename(row.filename, 'site-evidence')}"`);
    res.end(Buffer.from(row.data));
  }));

  api.delete('/evidence/:id', handshake(async (req, res) => {
    removeEvidence(store, req.user, idParam(req));
    res.status(204).end();
  }));

  /* -------------------------------------------------------------- reporting */

  const packageReportQuery = (req) => {
    const parsed = query(z.object({
      packageId: z.string().uuid(),
      asOf: z.string().max(40).optional(),
    }))(req);
    if (!canAccessPackage(store, req.user, parsed.packageId)) {
      throw new HttpError(403, 'FORBIDDEN_PACKAGE', 'You are not assigned to this package');
    }
    return parsed;
  };

  api.get('/progress', handshake(async (req, res) => {
    const { packageId, asOf } = packageReportQuery(req);
    res.set('Cache-Control', 'private, no-store');
    res.json(packageProgress(store, packageId, asOf));
  }));

  api.get('/strip', handshake(async (req, res) => {
    const { packageId, asOf } = packageReportQuery(req);
    res.set('Cache-Control', 'private, no-store');
    res.json(stripView(store, packageId, asOf));
  }));

  api.get('/dashboard', handshake(async (req, res) => {
    const { packageId, asOf } = packageReportQuery(req);
    res.set('Cache-Control', 'private, no-store');
    res.json(dashboard(store, packageId, new Date(), asOf));
  }));

  api.get('/reports/weekly.pdf', handshake(async (req, res) => {
    const { packageId, asOf } = packageReportQuery(req);
    const data = dashboard(store, packageId, new Date(), asOf);
    const pdf = buildWeeklyReportPdf(data, { asOf: data.asOf });
    const stamp = data.now.slice(0, 10);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Length', String(pdf.length));
    res.set('Cache-Control', 'private, no-store');
    const reportName = safeDispositionFilename(`roadwatch-${data.package.code}-weekly-${stamp}.pdf`, 'roadwatch-weekly.pdf');
    res.set('Content-Disposition', `attachment; filename="${reportName}"`);
    res.end(pdf);
  }));

  api.get('/plan', handshake(async (req, res) => {
    const { packageId } = packageReportQuery(req);
    res.json({
      plan: store.all(
        `SELECT p.id, p.month, p.km, p.layer_id AS layerId, l.code AS layerCode
         FROM plan_entries p JOIN layers l ON l.id = p.layer_id
         WHERE p.package_id = ? ORDER BY p.month, l.seq`, packageId,
      ),
    });
  }));

  /** The project manager loads (or replaces) the monthly plan for a package. */
  api.put('/plan', handshake(async (req, res) => {
    requireRole(req.user, 'manager', 'admin');
    const input = body(z.object({
      packageId: z.string().uuid(),
      entries: z.array(z.object({
        layerId: z.string().uuid(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        km: z.number().min(0).max(200),
      })).max(400),
    }))(req);
    if (!canAccessPackage(store, req.user, input.packageId)) {
      throw new HttpError(403, 'FORBIDDEN_PACKAGE', 'You are not assigned to this package');
    }
    store.tx(() => {
      store.run('DELETE FROM plan_entries WHERE package_id = ?', input.packageId);
      for (const entry of input.entries) {
        if (!entry.km) continue;
        store.run(
          'INSERT INTO plan_entries (id, package_id, layer_id, month, km, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          newId(), input.packageId, entry.layerId, entry.month, entry.km, nowIso(),
        );
      }
      store.run(
        `INSERT INTO audit_log (at, actor_id, actor_name, actor_role, entity, entity_id, action, detail)
         VALUES (?, ?, ?, ?, 'plan', ?, 'plan_loaded', ?)`,
        nowIso(), req.user.id, req.user.name, req.user.role, input.packageId,
        `${input.entries.filter((e) => e.km).length} plan rows replaced`,
      );
    });
    res.json({ ok: true });
  }));

  /* ------------------------------------------------------------------ admin */

  api.get('/admin/audit', handshake(async (req, res) => {
    requireRole(req.user, 'admin', 'manager');
    const filters = query(z.object({
      entity: z.string().optional(),
      entityId: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }))(req);
    const where = [];
    const params = [];
    if (filters.entity) { where.push('entity = ?'); params.push(filters.entity); }
    if (filters.entityId) { where.push('entity_id = ?'); params.push(filters.entityId); }
    const rows = store.all(
      `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY id DESC LIMIT ?`, ...params, filters.limit ?? 120,
    );
    res.set('Cache-Control', 'private, no-store');
    res.json({ entries: rows });
  }));

  api.post('/admin/users', handshake(async (req, res) => {
    requireRole(req.user, 'admin');
    const input = body(z.object({
      name: z.string().min(2).max(80),
      email: z.string().email(),
      role: z.enum(['contractor', 'engineer', 'manager', 'admin']),
      org: z.string().max(80).optional(),
      password: z.string().min(8).max(120),
      packageIds: z.array(z.string().uuid()).max(20).optional().default([]),
    }))(req);
    if (store.get('SELECT 1 AS ok FROM users WHERE email = ?', input.email.toLowerCase())) {
      throw new HttpError(409, 'EMAIL_TAKEN', 'That email already has an account');
    }
    const id = newId();
    store.tx(() => {
      const { salt, hash } = hashPassword(input.password);
      store.run(
        `INSERT INTO users (id, name, email, role, org, password_salt, password_hash, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        id, input.name, input.email.toLowerCase(), input.role, input.org ?? null, salt, hash, nowIso(),
      );
      for (const packageId of input.packageIds) {
        if (!store.get('SELECT 1 AS ok FROM packages WHERE id = ?', packageId)) continue;
        store.run('INSERT INTO user_packages (user_id, package_id) VALUES (?, ?)', id, packageId);
      }
      store.run(
        `INSERT INTO audit_log (at, actor_id, actor_name, actor_role, entity, entity_id, action, detail)
         VALUES (?, ?, ?, ?, 'user', ?, 'user_created', ?)`,
        nowIso(), req.user.id, req.user.name, req.user.role, id,
        `${input.name} (${input.role}) for ${input.packageIds.length} package(s)`,
      );
    });
    res.status(201).json({ user: { id, name: input.name, email: input.email.toLowerCase(), role: input.role } });
  }));

  api.post('/admin/packages', handshake(async (req, res) => {
    requireRole(req.user, 'admin');
    const input = body(z.object({
      code: z.string().min(2).max(16),
      name: z.string().min(3).max(120),
      from: chainage,
      to: chainage,
    }))(req);
    if (store.get('SELECT 1 AS ok FROM packages WHERE code = ?', input.code)) {
      throw new HttpError(409, 'CODE_TAKEN', 'That package code already exists');
    }
    if (input.to <= input.from) {
      throw new HttpError(400, 'BAD_CHAINAGE', 'Package end must be after its start');
    }
    const id = newId();
    store.tx(() => {
      store.run('INSERT INTO packages (id, code, name, start_m, end_m) VALUES (?, ?, ?, ?, ?)',
        id, input.code, input.name, input.from, input.to);
      store.run(
        `INSERT INTO audit_log (at, actor_id, actor_name, actor_role, entity, entity_id, action, detail)
         VALUES (?, ?, ?, ?, 'package', ?, 'package_created', ?)`,
        nowIso(), req.user.id, req.user.name, req.user.role, id, `${input.code} · ${input.name}`,
      );
    });
    const pkg = getPackageRow(store, id);
    res.status(201).json({ package: pkg });
  }));

  // An oversized upload must read as a size problem, not a 500.
  api.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'That photo is over the 2.5 MB limit. Take it again at a smaller size.',
        code: 'EVIDENCE_TOO_LARGE',
      });
    }
    return next(error);
  });

  return api;
}

function packageIdsOf(store, user) {
  return store.all('SELECT package_id FROM user_packages WHERE user_id = ?', user.id).map((r) => r.package_id);
}

function getPackageRow(store, id) {
  const pkg = store.get('SELECT * FROM packages WHERE id = ?', id);
  if (!pkg) throw new HttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found');
  return pkg;
}
