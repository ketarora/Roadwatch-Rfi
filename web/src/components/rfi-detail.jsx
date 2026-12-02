import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import {
  ChainageBar, Field, Icon, LayerTag, Loading, StatusBadge, useApi, useToast,
} from '../ui.jsx';
import { fmtDateTime, fmtKm } from '../format.js';

const DOT_TONE = {
  status_change: 'blue',
  decision: 'green',
  partial_approval: 'amber',
  approval_revoked: 'red',
  flagged_at_risk: 'amber',
  rejection: 'red',
};

export default function RfiDetail({ rfiId, ctx, onClose, onChanged }) {
  const toast = useToast();
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const detail = useApi(() => api.rfi(rfiId), [rfiId, tick]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rfi = detail.data?.rfi;
  const user = ctx.user;

  const run = async (action, message) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast(message, 'ok');
      setMode(null);
      setTick((value) => value + 1);
      onChanged();
    } catch (requestError) {
      setError(requestError);
      if (requestError.code === 'CONCURRENT_UPDATE') toast(requestError.message, 'err', 'Another engineer moved first');
    } finally {
      setBusy(false);
    }
  };

  const isOwner = rfi && user.role === 'contractor' && rfi.contractor_id === user.id;
  const isEngineer = user.role === 'engineer';

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="RFI detail">
        <div className="drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="mono" style={{ fontSize: 13.5, fontWeight: 600 }}>{rfi?.code ?? '…'}</span>
              {rfi && <StatusBadge status={rfi.status} />}
              {rfi?.atRisk && <span className="badge amber no-dot">at risk</span>}
            </div>
            <div className="card-sub" style={{ marginTop: 4 }}>
              {rfi ? `${rfi.range} · ${fmtKm(rfi.lengthKm)} · ${rfi.package?.code}` : 'Loading'}
            </div>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="drawer-body">
          {detail.loading && <Loading label="Loading RFI" />}
          {detail.error && <div className="banner danger">{detail.error.message}</div>}

          {rfi && (
            <>
              {rfi.atRisk && (
                <div className="banner">
                  <Icon name="alert" size={15} />
                  <div><b>At risk.</b> {rfi.at_risk_reason}</div>
                </div>
              )}

              {rfi.rejection_reason && (
                <div className="banner danger">
                  <Icon name="flag" size={15} />
                  <div><b>{rfi.status === 'partly_approved' ? 'Partly rejected:' : 'Rejected:'}</b> {rfi.rejection_reason}</div>
                </div>
              )}

              <div>
                <div className="section-title">Stretch</div>
                <ChainageBar fromM={rfi.from_m} toM={rfi.to_m} segments={rfi.segments} labels height={14} />
                <div className="list" style={{ marginTop: 8 }}>
                  {rfi.segments.map((seg) => (
                    <div className="list-item" key={seg.id}>
                      <span className="mono" style={{ fontSize: 12 }}>{seg.range}</span>
                      <span className="muted tiny">{fmtKm(seg.lengthKm)}</span>
                      <span className="spacer" />
                      <StatusBadge status={seg.status === 'pending' ? rfi.status : seg.status} outline />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="section-title">Request</div>
                <p style={{ fontSize: 13.5, color: 'var(--text)' }}>{rfi.description || 'No description given.'}</p>
                <dl className="meta-grid" style={{ marginTop: 14 }}>
                  <div><dt>Layer</dt><dd><LayerTag layer={rfi.layer} /></dd></div>
                  <div><dt>Contractor</dt><dd>{rfi.contractor?.org}<div className="cell-sub">{rfi.contractor?.name}</div></dd></div>
                  <div><dt>Engineer</dt><dd>{rfi.engineer_name ?? 'Not assigned yet'}</dd></div>
                  <div><dt>Revision</dt><dd className="mono">R{rfi.revision_no}</dd></div>
                  <div><dt>Submitted</dt><dd>{rfi.submitted_at ? fmtDateTime(rfi.submitted_at) : '—'}</dd></div>
                  <div><dt>Inspected</dt><dd>{rfi.inspected_at ? fmtDateTime(rfi.inspected_at) : '—'}</dd></div>
                </dl>
              </div>

              <EvidenceSection
                rfi={rfi}
                user={user}
                onChanged={() => { setTick((value) => value + 1); onChanged(); }}
              />

              {error && (
                <div className="banner danger" style={{ flexDirection: 'column', gap: 4 }}>
                  <strong>{error.code === 'CONCURRENT_UPDATE' ? 'Someone else got there first' : 'That did not go through'}</strong>
                  <span>{error.message}</span>
                </div>
              )}

              <ActionPanel
                rfi={rfi}
                user={user}
                isOwner={isOwner}
                isEngineer={isEngineer}
                mode={mode}
                setMode={setMode}
                busy={busy}
                run={run}
              />

              {rfi.revisions.length > 1 && (
                <div>
                  <div className="section-title">Revisions of this RFI</div>
                  <div className="list">
                    {rfi.revisions.map((rev) => (
                      <button
                        key={rev.id}
                        className="list-item"
                        style={{ background: 'none', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.05)', textAlign: 'left', cursor: rev.id === rfi.id ? 'default' : 'pointer', padding: '8px 0', width: '100%' }}
                        onClick={() => rev.id !== rfi.id && ctx.openRfi(rev.id)}
                      >
                        <span className="mono" style={{ fontSize: 12 }}>{rev.code}</span>
                        <span className="muted tiny mono">{rev.range}</span>
                        <span className="spacer" />
                        <StatusBadge status={rev.status} outline />
                        {rev.id === rfi.id && <span className="tiny muted">this one</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="section-title">Audit trail <span className="muted tiny">· append only</span></div>
                <div className="timeline">
                  {rfi.history.map((entry) => (
                    <div className="tl-item" key={entry.id}>
                      <span className={`tl-dot ${DOT_TONE[entry.action] ?? ''}`} />
                      <div>
                        <div className="tl-head">
                          <span className="tl-actor">{entry.actor_name}</span>
                          <span className="tl-action">{String(entry.action).replace(/_/g, ' ')}</span>
                          <span className="tl-time">{fmtDateTime(entry.at)}</span>
                        </div>
                        {entry.field && entry.old_value !== null && (
                          <div className="values"><s>{entry.old_value}</s> → {entry.new_value}</div>
                        )}
                        {entry.detail && <div className="tl-detail">{entry.detail}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}

const EVIDENCE_LOCKED = ['approved', 'partly_approved', 'revoked'];
const MAX_PHOTOS = 8;

function EvidenceSection({ rfi, user, onChanged }) {
  const toast = useToast();
  return <EvidenceBody rfi={rfi} user={user} onChanged={onChanged} toast={toast} />;
}

function EvidenceBody({ rfi, user, onChanged, toast }) {
  const photos = rfi.evidence ?? [];
  const fileInput = React.useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState(null);

  const locked = EVIDENCE_LOCKED.includes(rfi.status);
  const canAdd = !locked && photos.length < MAX_PHOTOS;
  const canRemove = (photo) => rfi.status === 'draft' && (photo.uploaded_by === user.id || user.role === 'admin');

  const send = async (files) => {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of files) await api.uploadEvidence(rfi.id, file);
      toast(files.length > 1 ? `${files.length} photos attached` : 'Site photo attached', 'ok');
      onChanged();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const remove = async (photo) => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteEvidence(photo.id);
      toast('Photo removed from the draft', 'ok');
      onChanged();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  const drop = (event) => {
    event.preventDefault();
    setDragging(false);
    if (!canAdd) return;
    send([...event.dataTransfer.files].filter((file) => file.type.startsWith('image/')));
  };

  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="section-title" style={{ margin: 0 }}>Site evidence</div>
        <span className="tiny muted">{photos.length} of {MAX_PHOTOS}</span>
        <div className="spacer" />
        {canAdd && (
          <button className="btn btn-sm" disabled={busy} onClick={() => fileInput.current?.click()}>
            <Icon name="camera" size={13} /> {busy ? 'Uploading…' : 'Add photo'}
          </button>
        )}
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(event) => send([...event.target.files])}
      />

      <div
        className={`evidence-grid ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(event) => { if (canAdd) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        {photos.map((photo) => (
          <figure className="evidence" key={photo.id}>
            <button
              type="button"
              className="evidence-thumb"
              onClick={() => setViewing(photo)}
              aria-label={`View ${photo.filename}`}
            >
              <img src={`/api/evidence/${photo.id}`} alt={photo.filename} loading="lazy" />
            </button>
            <figcaption>
              <span className="truncate">{photo.filename}</span>
              <span className="tiny muted">{Math.max(1, Math.round(photo.bytes / 1024))} KB · {photo.uploaded_by_name}</span>
            </figcaption>
            {canRemove(photo) && (
              <button
                type="button"
                className="evidence-remove"
                onClick={() => remove(photo)}
                disabled={busy}
                aria-label={`Remove ${photo.filename}`}
              >
                ×
              </button>
            )}
          </figure>
        ))}

        {canAdd && photos.length === 0 && (
          <button type="button" className="evidence-drop" onClick={() => fileInput.current?.click()}>
            <Icon name="camera" size={20} />
            <b>Drop site photos here</b>
            <span className="tiny muted">JPEG, PNG or WebP · up to 2.5 MB each</span>
          </button>
        )}
      </div>

      {locked && (
        <div className="notice" style={{ marginTop: 8 }}>
          <Icon name="layers" size={12} /> Evidence is locked once an approval is recorded.
        </div>
      )}
      {!locked && photos.length > 0 && (
        <div className="notice" style={{ marginTop: 8 }}>
          <Icon name="camera" size={12} /> Photos are kept with the RFI and shown to the engineer.
        </div>
      )}
      {error && <div className="banner danger" style={{ marginTop: 10 }}>{error.message}</div>}

      {viewing && (
        <div className="evidence-lightbox" role="dialog" aria-modal="true" aria-label={viewing.filename} onClick={() => setViewing(null)}>
          <img src={`/api/evidence/${viewing.id}`} alt={viewing.filename} onClick={(event) => event.stopPropagation()} />
          <div className="evidence-lightbox-bar" onClick={(event) => event.stopPropagation()}>
            <span className="mono tiny">{viewing.filename}</span>
            <span className="tiny muted">{viewing.uploaded_by_name} · {fmtDateTime(viewing.created_at)}</span>
            <button className="btn btn-sm btn-ghost" onClick={() => setViewing(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ActionPanel({ rfi, user, isOwner, isEngineer, mode, setMode, busy, run }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [description, setDescription] = useState(rfi.description ?? '');

  useEffect(() => {
    setFrom(rfi.from_m ? `${Math.floor(rfi.from_m / 1000)}+${String(rfi.from_m % 1000).padStart(3, '0')}` : '');
    setTo(rfi.to_m ? `${Math.floor(rfi.to_m / 1000)}+${String(rfi.to_m % 1000).padStart(3, '0')}` : '');
    setReason('');
    setNotes('');
    setDescription(rfi.description ?? '');
  }, [rfi.id, rfi.from_m, rfi.to_m, rfi.description]);

  const midpoint = Math.round(((rfi.from_m + rfi.to_m) / 2) / 50) * 50;
  const midLabel = `${Math.floor(midpoint / 1000)}+${String(midpoint % 1000).padStart(3, '0')}`;

  const post = (fn) => ({ preventDefault: (event) => event.preventDefault(), ...fn });

  if (!isOwner && !isEngineer) {
    return (
      <div className="action-panel">
        <div className="section-title">Actions</div>
        <div className="notice"><Icon name="layers" size={13} /> Read-only view for your role. Engineers decide, contractors raise and correct.</div>
      </div>
    );
  }

  const decide = (body) => run(() => api.decide(rfi.id, { ...body, version: rfi.version }), 'Decision recorded');

  return (
    <div className="action-panel">
      <div className="section-title">Actions</div>

      {!mode && (
        <div className="action-row">
          {isOwner && rfi.status === 'draft' && (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.submit(rfi.id), 'Submitted for inspection')}>
                Submit for inspection
              </button>
              <button className="btn" disabled={busy} onClick={() => setMode('edit')}>Edit draft</button>
            </>
          )}
          {isOwner && ['rejected', 'partly_approved', 'approved'].includes(rfi.status) && (
            <button className="btn btn-primary" disabled={busy} onClick={() => setMode('resubmit')}>
              Raise revision R{rfi.revision_no + 1}
            </button>
          )}
          {isEngineer && rfi.status === 'submitted' && (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.schedule(rfi.id), 'Inspection scheduled')}>
                Schedule inspection
              </button>
              <button className="btn" disabled={busy} onClick={() => setMode('inspect')}>Inspect now</button>
            </>
          )}
          {isEngineer && rfi.status === 'scheduled' && (
            <button className="btn btn-primary" disabled={busy} onClick={() => setMode('inspect')}>
              Record inspection
            </button>
          )}
          {isEngineer && rfi.status === 'inspected' && (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={() => setMode('approve')}>Approve</button>
              <button className="btn" disabled={busy} onClick={() => setMode('partial')}>Partly approve</button>
              <button className="btn btn-danger" disabled={busy} onClick={() => setMode('reject')}>Reject</button>
            </>
          )}
          {isEngineer && ['approved', 'partly_approved'].includes(rfi.status) && (
            <button className="btn btn-danger" disabled={busy} onClick={() => setMode('revoke')}>
              <Icon name="alert" size={13} /> Revoke approval
            </button>
          )}
          {isEngineer && rfi.status === 'draft' && (
            <span className="notice">The contractor has not submitted this yet.</span>
          )}
        </div>
      )}

      {mode === 'approve' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => decide({ decision: 'approved' }))}>
          <div className="notice"><Icon name="check" size={13} /> Approves {rfi.range} and counts it as progress immediately.</div>
          <div className="action-row">
            <button className="btn btn-primary" disabled={busy} onClick={post(() => decide({ decision: 'approved' }))}>Confirm approval</button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'partial' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => decide({ decision: 'partial', approvedFrom: from, approvedTo: to, reason }))}>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <Field label="Approve from" style={{ flex: 1 }}>
              <input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} required />
            </Field>
            <Field label="Approve to" style={{ flex: 1 }}>
              <input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} required />
            </Field>
          </div>
          <div className="hint">
            The approved part stays on this RFI. Everything else comes back as revision R{rfi.revision_no + 1} for the contractor.
            Try approving {`${Math.floor(rfi.from_m / 1000)}+${String(rfi.from_m % 1000).padStart(3, '0')}`} to {midLabel}.
          </div>
          <Field label="Reason for the rejected part">
            <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} required
              placeholder="Surface irregular between 10+350 and 10+500" />
          </Field>
          <div className="action-row">
            <button className="btn btn-primary" disabled={busy} onClick={post(() => decide({ decision: 'partial', approvedFrom: from, approvedTo: to, reason }))}>
              Split and record
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'reject' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => decide({ decision: 'rejected', reason }))}>
          <Field label="Why is it rejected?" hint="The contractor sees this reason and can raise a corrected revision.">
            <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} required
              placeholder="Compaction 96.8% against the specified 98% minimum" />
          </Field>
          <div className="action-row">
            <button className="btn btn-danger" disabled={busy} onClick={post(() => decide({ decision: 'rejected', reason }))}>Reject RFI</button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'inspect' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => run(() => api.inspect(rfi.id, { notes }), 'Inspection recorded'))}>
          <Field label="Site notes" hint="Levels checked, density results, anything the decision should reflect.">
            <textarea className="textarea" value={notes} onChange={(event) => setNotes(event.target.value)}
              placeholder="Levels within ±8 mm, field density 98.4% at 10+140." />
          </Field>
          <div className="action-row">
            <button className="btn btn-primary" disabled={busy} onClick={post(() => run(() => api.inspect(rfi.id, { notes }), 'Inspection recorded'))}>
              Mark inspected
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'resubmit' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => run(() => api.resubmit(rfi.id, { from, to, description }), 'Revision created'))}>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <Field label="From" style={{ flex: 1 }}>
              <input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} required />
            </Field>
            <Field label="To" style={{ flex: 1 }}>
              <input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} required />
            </Field>
          </div>
          <Field label="What changed">
            <textarea className="textarea" value={description} onChange={(event) => setDescription(event.target.value)} />
          </Field>
          <div className="action-row">
            <button className="btn btn-primary" disabled={busy} onClick={post(() => run(() => api.resubmit(rfi.id, { from, to, description }), 'Revision created'))}>
              Create revision R{rfi.revision_no + 1}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'edit' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => run(() => api.updateDraft(rfi.id, { from, to, description }), 'Draft updated'))}>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <Field label="From" style={{ flex: 1 }}>
              <input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} required />
            </Field>
            <Field label="To" style={{ flex: 1 }}>
              <input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} required />
            </Field>
          </div>
          <Field label="Description">
            <textarea className="textarea" value={description} onChange={(event) => setDescription(event.target.value)} />
          </Field>
          <div className="action-row">
            <button className="btn btn-primary" disabled={busy} onClick={post(() => run(() => api.updateDraft(rfi.id, { from, to, description }), 'Draft updated'))}>
              Save draft
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'revoke' && (
        <form className="stack" style={{ gap: 12 }} onSubmit={post(() => run(() => api.revoke(rfi.id, { from, to, reason }), 'Approval revoked, upper layers flagged'))}>
          <div className="banner">
            <Icon name="alert" size={15} />
            <div>Variant B: a revoked approval stops counting towards progress and flags every upper-layer RFI on that stretch as at risk.</div>
          </div>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <Field label="Revoke from" style={{ flex: 1 }}>
              <input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} required />
            </Field>
            <Field label="Revoke to" style={{ flex: 1 }}>
              <input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} required />
            </Field>
          </div>
          <Field label="Lab test reference" hint="This reason is shown to the contractor and on every flagged RFI.">
            <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} required
              placeholder="Lab test DBM-114 failed: density 96.1% against 98% required" />
          </Field>
          <div className="action-row">
            <button className="btn btn-danger" disabled={busy} onClick={post(() => run(() => api.revoke(rfi.id, { from, to, reason }), 'Approval revoked, upper layers flagged'))}>
              Revoke this stretch
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
