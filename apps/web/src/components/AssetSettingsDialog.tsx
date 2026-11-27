// Asset settings: visibility, shares (user/team, permission, expiry),
// row/field-level policies for datasets, "view as" preview and file storage.
import { Building2, Globe2, Lock, Paperclip, User, Users, X } from 'lucide-react';
import { getLocale, tx } from '../i18n';
import { SchemaEditor } from './SchemaEditor';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  createPolicy,
  deletePolicy,
  deleteShare,
  downloadUrl,
  effectiveAccess,
  fetchAsset,
  fetchMembers,
  fetchTeams,
  listPolicies,
  listShares,
  putShare,
  updateAsset,
  uploadAssetFile,
  withToken,
  type EffectiveAccess,
} from '../services/api';
import { useAuth } from '../auth';
import { can, type AssetPolicy, type AssetShare, type OrgMember, type PolicyRule, type PortalAsset, type PortalTeam } from '../types/portal';

export type Tab = 'access' | 'schema' | 'policies' | 'file';

const OPS: { op: string; label: string }[] = [
  { op: 'eq', label: '=' },
  { op: 'ne', label: '≠' },
  { op: 'in', get label() { return tx('salah satu dari', 'is any of'); } },
  { op: 'contains', get label() { return tx('mengandung', 'contains'); } },
  { op: 'gt', label: '>' },
  { op: 'gte', label: '≥' },
  { op: 'lt', label: '<' },
  { op: 'lte', label: '≤' },
];

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error)?.message ?? tx('Gagal', 'Failed'));

function describeRule(r: PolicyRule): string {
  const who =
    r.principal.kind === 'any'
      ? tx('Semua yang punya akses', 'Everyone with access')
      : r.principal.kind === 'authenticated'
        ? tx('Semua pengguna login', 'All signed-in users')
        : r.principal.kind === 'role'
          ? tx('Peran ≥ {r}', 'Role ≥ {r}', { r: r.principal.role })
          : `${r.principal.kind === 'team' ? tx('Tim', 'Team') : tx('Pengguna', 'User')} ${r.principal.id.slice(0, 8)}`;
  const f = r.row_filter as Record<string, unknown> | null | undefined;
  const rows = f ? `${tx('baris', 'rows')}: ${String(f.field ?? '')} ${String(f.op)} ${JSON.stringify(f.value ?? f.values ?? '')}` : tx('semua baris', 'all rows');
  const fields = r.fields ? `${tx('kolom', 'columns')}: ${r.fields.join(', ') || tx('(tidak ada)', '(none)')}` : tx('semua kolom', 'all columns');
  return `${who} · ${rows} · ${fields}${r.editable ? tx(' · boleh edit', ' · can edit') : ''}`;
}

export function AssetSettingsDialog({
  asset: initial,
  onClose,
  onChanged,
  initialTab = 'access'
}: {
  asset: PortalAsset;
  onClose: () => void;
  onChanged: () => void;
  initialTab?: Tab;
}) {
  const { user } = useAuth();
  const [asset, setAsset] = useState(initial);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [shares, setShares] = useState<AssetShare[]>([]);
  const [policies, setPolicies] = useState<AssetPolicy[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [teams, setTeams] = useState<PortalTeam[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isDataset = asset.type === 'dataset' || asset.type === 'form';
  const manage = asset.permission === 'manage';

  const refresh = useCallback(async () => {
    try {
      const a = await fetchAsset(initial.id);
      setAsset(a);
      if (a.permission === 'manage') {
        setShares(await listShares(a.id));
        if (a.type === 'dataset' || a.type === 'form') setPolicies(await listPolicies(a.id));
      }
    } catch (e) {
      setError(errMsg(e));
    }
  }, [initial.id]);

  useEffect(() => {
    void refresh();
    fetchMembers().then(setMembers).catch(() => {});
    fetchTeams().then(setTeams).catch(() => {});
  }, [refresh]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      await refresh();
      onChanged();
      if (ok) setNotice(ok);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const nameOf = (s: AssetShare) => s.principal_name ?? s.principal_id.slice(0, 8);

  return (
    <div className="gh-modal-backdrop" onClick={onClose}>
      <div className="gh-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={tx('Pengaturan aset', 'Item settings')}>
        <div className="gh-modal-head">
          <div>
            <div className="gh-modal-title">{asset.title}</div>
            <div className="gh-muted">
              {asset.type} · {tx('pemilik', 'owner')} {asset.owner} · {tx('izin Anda', 'your permission')}: <b>{asset.permission ?? '—'}</b>
            </div>
          </div>
          <button className="ui-icon-btn" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <div className="gh-tabs">
          <button className={tab === 'access' ? 'active' : ''} onClick={() => setTab('access')}>
            {tx('Akses & berbagi', 'Access & sharing')}
          </button>
          {isDataset && manage && (
            <button className={tab === 'schema' ? 'active' : ''} onClick={() => setTab('schema')}>
              {tx('Skema data', 'Data schema')}
            </button>
          )}
          {isDataset && (
            <button className={tab === 'policies' ? 'active' : ''} onClick={() => setTab('policies')}>
              {tx('Keamanan data', 'Data security')}
            </button>
          )}
          <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
            File
          </button>
        </div>

        {error && <div className="gh-alert err">{error}</div>}
        {notice && <div className="gh-alert">{notice}</div>}

        <div className="gh-modal-body">
          {tab === 'access' && (
            <AccessTab
              asset={asset}
              manage={manage}
              canPublic={can(user, 'share:public')}
              canOrg={can(user, 'share:org')}
              shares={shares}
              members={members.filter((m) => m.id !== asset.ownerId && m.status === 'active')}
              teams={teams}
              nameOf={nameOf}
              onVisibility={(v) => run(() => updateAsset(asset.id, { access: v }), tx('Visibilitas diperbarui.', 'Visibility updated.'))}
              onShare={(s) => run(() => putShare(asset.id, s), tx('Akses dibagikan.', 'Access shared.'))}
              onUnshare={(s) => run(() => deleteShare(asset.id, s.principal_type, s.principal_id), tx('Akses dicabut.', 'Access revoked.'))}
            />
          )}
          {tab === 'schema' && isDataset && manage && <SchemaEditor assetId={asset.id} onSaved={() => void refresh().then(onChanged)} />}
          {tab === 'policies' && isDataset && (
            <PoliciesTab
              asset={asset}
              manage={manage}
              policies={policies}
              members={members}
              teams={teams}
              onCreate={(name, rule) => run(() => createPolicy(asset.id, name, rule), tx('Kebijakan ditambahkan.', 'Policy added.'))}
              onDelete={(p) => run(() => deletePolicy(asset.id, p.id), tx('Kebijakan dihapus.', 'Policy deleted.'))}
            />
          )}
          {tab === 'file' && <FileTab asset={asset} onUploaded={() => run(async () => {}, tx('File tersimpan di object storage.', 'File saved to object storage.'))} />}
        </div>
      </div>
    </div>
  );
}

function AccessTab(props: {
  asset: PortalAsset;
  manage: boolean;
  canPublic: boolean;
  canOrg: boolean;
  shares: AssetShare[];
  members: OrgMember[];
  teams: PortalTeam[];
  nameOf: (s: AssetShare) => string;
  onVisibility: (v: PortalAsset['access']) => void;
  onShare: (s: { principal_type: 'user' | 'team'; principal_id: string; permission: string; expires_at?: string | null }) => void;
  onUnshare: (s: AssetShare) => void;
}) {
  const { asset, manage } = props;
  const [ptype, setPtype] = useState<'user' | 'team'>('team');
  const [pid, setPid] = useState('');
  const [perm, setPerm] = useState('view');
  const [expires, setExpires] = useState('');

  if (!manage) return <p className="gh-muted">{tx('Hanya pemilik atau pengelola yang dapat mengubah akses aset ini.', 'Only the owner or a manager can change access to this item.')}</p>;
  const options = ptype === 'team' ? props.teams.map((t) => ({ id: t.id, label: t.name })) : props.members.map((m) => ({ id: m.id, label: `${m.name} (@${m.username})` }));

  return (
    <>
      <h4>{tx('Visibilitas dasar', 'Base visibility')}</h4>
      <div className="gh-seg">
        {(['private', 'org', 'public'] as const).map((v) => (
          <button
            key={v}
            className={asset.access === v ? 'active' : ''}
            disabled={(v === 'public' && !props.canPublic) || (v === 'org' && !props.canOrg)}
            title={v === 'public' && !props.canPublic ? tx('Butuh hak share:public (peran publisher)', 'Requires the share:public privilege (publisher role)') : undefined}
            onClick={() => props.onVisibility(v)}
          >
            {v === 'private' ? <><Lock size={14} strokeWidth={1.75} /> {tx('Privat', 'Private')}</> : v === 'org' ? <><Building2 size={14} strokeWidth={1.75} /> {tx('Organisasi', 'Organization')}</> : <><Globe2 size={14} strokeWidth={1.75} /> {tx('Publik', 'Public')}</>}
          </button>
        ))}
      </div>

      <h4>{tx('Dibagikan kepada', 'Shared with')}</h4>
      {props.shares.length === 0 && <p className="gh-muted">{tx('Belum dibagikan ke pengguna atau tim tertentu.', 'Not shared with specific users or teams yet.')}</p>}
      <table className="gh-table">
        <tbody>
          {props.shares.map((s) => (
            <tr key={s.principal_type + s.principal_id}>
              <td><span className="cell-title">{s.principal_type === 'team' ? <Users size={15} strokeWidth={1.75} /> : <User size={15} strokeWidth={1.75} />} {props.nameOf(s)}</span></td>
              <td>{s.permission}</td>
              <td className="gh-muted">{s.expires_at ? tx('s.d. {d}', 'until {d}', { d: new Date(s.expires_at).toLocaleDateString(getLocale()) }) : tx('tanpa batas', 'no expiry')}</td>
              <td>
                <button className="gh-btn ghost small" onClick={() => props.onUnshare(s)}>
                  {tx('Cabut', 'Revoke')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="gh-row">
        <select value={ptype} onChange={(e) => (setPtype(e.target.value as 'user' | 'team'), setPid(''))}>
          <option value="team">{tx('Tim', 'Team')}</option>
          <option value="user">{tx('Pengguna', 'User')}</option>
        </select>
        <select value={pid} onChange={(e) => setPid(e.target.value)}>
          <option value="">{tx('— pilih —', '— choose —')}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <select value={perm} onChange={(e) => setPerm(e.target.value)}>
          <option value="view">{tx('Lihat', 'View')}</option>
          <option value="edit">Edit</option>
          <option value="manage">{tx('Kelola', 'Manage')}</option>
        </select>
        <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} title={tx('Kedaluwarsa (opsional)', 'Expires (optional)')} />
        <button
          className="gh-btn"
          disabled={!pid}
          onClick={() => props.onShare({ principal_type: ptype, principal_id: pid, permission: perm, expires_at: expires ? new Date(expires + 'T23:59:59').toISOString() : null })}
        >
          {tx('Bagikan', 'Share')}
        </button>
      </div>
      <p className="gh-muted small">{tx('Berbagi tidak pernah melintasi organisasi. Akses yang kedaluwarsa otomatis tidak berlaku.', 'Sharing never crosses organizations. Expired access stops working automatically.')}</p>
    </>
  );
}

function PoliciesTab(props: {
  asset: PortalAsset;
  manage: boolean;
  policies: AssetPolicy[];
  members: OrgMember[];
  teams: PortalTeam[];
  onCreate: (name: string, rule: PolicyRule) => void;
  onDelete: (p: AssetPolicy) => void;
}) {
  const schema = useMemo(
    () => ((Array.isArray(props.asset.config?.schema) ? props.asset.config!.schema : []) as { name: string; alias?: string }[]).map((s) => s.name),
    [props.asset.config],
  );
  const [name, setName] = useState('');
  const [kind, setKind] = useState<PolicyRule['principal']['kind']>('team');
  const [pid, setPid] = useState('');
  const [role, setRole] = useState<'viewer' | 'member' | 'publisher' | 'admin'>('member');
  const [field, setField] = useState('');
  const [op, setOp] = useState('eq');
  const [value, setValue] = useState('');
  const [viewerRef, setViewerRef] = useState('');
  const [fields, setFields] = useState<string[] | null>(null);
  const [editable, setEditable] = useState(false);
  const [previewUser, setPreviewUser] = useState('');
  const [preview, setPreview] = useState<EffectiveAccess | null>(null);

  if (!props.manage) return <p className="gh-muted">{tx('Hanya pengelola dataset yang dapat mengatur kebijakan.', 'Only dataset managers can configure policies.')}</p>;

  const build = (): PolicyRule => {
    const principal: PolicyRule['principal'] =
      kind === 'team' || kind === 'user' ? { kind, id: pid } : kind === 'role' ? { kind: 'role', role } : { kind };
    let row_filter: Record<string, unknown> | null = null;
    if (field) {
      const operand = viewerRef ? { $viewer: viewerRef } : ['gt', 'gte', 'lt', 'lte'].includes(op) ? Number(value) : value;
      row_filter =
        op === 'in'
          ? { op: 'in', field, values: viewerRef ? [{ $viewer: viewerRef }] : value.split(',').map((v) => v.trim()).filter(Boolean) }
          : op === 'contains'
            ? { op, field, value }
            : { op, field, value: operand };
    }
    return { principal, row_filter, fields, editable };
  };

  const doPreview = async () => {
    if (!previewUser) return;
    try {
      setPreview(await effectiveAccess(props.asset.id, previewUser));
    } catch (e) {
      setPreview({ permission: 'none', can_read: false, can_write: false, fields: [] });
      console.warn(e);
    }
  };

  return (
    <>
      <p className="gh-muted small">
        {tx(
          'Kebijakan membatasi baris dan kolom yang terlihat/diedit, ditegakkan di API, vector tile, ekspor dan sinkron offline. Setelah ada satu kebijakan, pengguna tanpa kebijakan yang cocok tidak melihat baris apa pun (deny by default). Pemilik & pengelola tidak dibatasi.',
          'Policies limit which rows and columns are visible/editable, enforced in the API, vector tiles, exports and offline sync. Once a policy exists, users without a matching policy see no rows at all (deny by default). Owners & managers are not restricted.'
        )}
      </p>
      <h4>{tx('Kebijakan aktif', 'Active policies')}</h4>
      {props.policies.length === 0 && <p className="gh-muted">{tx('Tidak ada — semua yang punya akses melihat seluruh data.', 'None — everyone with access sees all data.')}</p>}
      {props.policies.map((p) => (
        <div key={p.id} className="gh-policy">
          <div>
            <b>{p.name}</b>
            <div className="gh-muted small">{describeRule(p.rule)}</div>
          </div>
          <button className="gh-btn ghost small" onClick={() => props.onDelete(p)}>
            {tx('Hapus', 'Delete')}
          </button>
        </div>
      ))}

      <h4>{tx('Tambah kebijakan', 'Add policy')}</h4>
      <div className="gh-grid">
        <label>
          {tx('Nama', 'Name')}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('mis. Tim Cikarang', 'e.g. Cikarang team')} />
        </label>
        <label>
          {tx('Berlaku untuk', 'Applies to')}
          <select value={kind} onChange={(e) => (setKind(e.target.value as PolicyRule['principal']['kind']), setPid(''))}>
            <option value="team">{tx('Tim', 'Team')}</option>
            <option value="user">{tx('Pengguna', 'User')}</option>
            <option value="role">{tx('Peran minimal', 'Minimum role')}</option>
            <option value="authenticated">{tx('Semua pengguna login', 'All signed-in users')}</option>
            <option value="any">{tx('Semua (termasuk publik)', 'Everyone (including public)')}</option>
          </select>
        </label>
        {(kind === 'team' || kind === 'user') && (
          <label>
            {kind === 'team' ? tx('Tim', 'Team') : tx('Pengguna', 'User')}
            <select value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="">{tx('— pilih —', '— choose —')}</option>
              {(kind === 'team' ? props.teams.map((t) => ({ id: t.id, l: t.name })) : props.members.map((m) => ({ id: m.id, l: m.name }))).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.l}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === 'role' && (
          <label>
            {tx('Peran', 'Role')}
            <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
              <option value="viewer">viewer</option>
              <option value="member">member</option>
              <option value="publisher">publisher</option>
              <option value="admin">admin</option>
            </select>
          </label>
        )}
      </div>

      <div className="gh-grid">
        <label>
          {tx('Filter baris: kolom', 'Row filter: column')}
          <input list="gh-schema" value={field} onChange={(e) => setField(e.target.value)} placeholder={tx('(kosong = semua baris)', '(empty = all rows)')} />
          <datalist id="gh-schema">
            {schema.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <label>
          Operator
          <select value={op} onChange={(e) => setOp(e.target.value)} disabled={!field}>
            {OPS.map((o) => (
              <option key={o.op} value={o.op}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tx('Nilai', 'Value')}
          <input value={value} onChange={(e) => setValue(e.target.value)} disabled={!field || !!viewerRef} placeholder={op === 'in' ? 'a, b, c' : ''} />
        </label>
        <label>
          {tx('…atau nilai dinamis', '…or a dynamic value')}
          <select value={viewerRef} onChange={(e) => setViewerRef(e.target.value)} disabled={!field}>
            <option value="">—</option>
            <option value="username">{tx('username penonton', 'viewer username')}</option>
            <option value="id">{tx('id penonton', 'viewer id')}</option>
            <option value="teams">{tx('tim penonton (untuk “salah satu dari”)', 'viewer teams (for “is any of”)')}</option>
          </select>
        </label>
      </div>

      <label className="gh-check">
        <input type="checkbox" checked={fields !== null} onChange={(e) => setFields(e.target.checked ? [] : null)} /> {tx('Batasi kolom yang terlihat', 'Limit visible columns')}
      </label>
      {fields !== null && (
        <div className="gh-chips">
          {schema.length === 0 && <span className="gh-muted small">{tx('Skema tidak diketahui — ketik nama kolom dipisah koma:', 'Schema unknown — type column names separated by commas:')}</span>}
          {schema.length === 0 ? (
            <input onChange={(e) => setFields(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} />
          ) : (
            schema.map((s) => (
              <label key={s} className="gh-chip">
                <input type="checkbox" checked={fields.includes(s)} onChange={(e) => setFields(e.target.checked ? [...fields, s] : fields.filter((x) => x !== s))} /> {s}
              </label>
            ))
          )}
        </div>
      )}
      <label className="gh-check">
        <input type="checkbox" checked={editable} onChange={(e) => setEditable(e.target.checked)} /> {tx('Boleh mengedit baris ini (tetap butuh izin edit)', 'May edit these rows (edit permission still required)')}
      </label>
      <button
        className="gh-btn"
        disabled={!name.trim() || ((kind === 'team' || kind === 'user') && !pid)}
        onClick={() => {
          props.onCreate(name.trim(), build());
          setName('');
        }}
      >
        {tx('Tambah kebijakan', 'Add policy')}
      </button>

      <h4>{tx('Pratinjau sebagai pengguna', 'Preview as user')}</h4>
      <div className="gh-row">
        <select value={previewUser} onChange={(e) => setPreviewUser(e.target.value)}>
          <option value="">{tx('— pilih pengguna —', '— choose user —')}</option>
          {props.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button className="gh-btn ghost" disabled={!previewUser} onClick={() => void doPreview()}>
          {tx('Cek akses', 'Check access')}
        </button>
      </div>
      {preview && (
        <div className="gh-alert">
          {tx('Izin', 'Permission')}: <b>{preview.permission}</b> · {tx('baca', 'read')}: {preview.can_read ? tx('ya', 'yes') : tx('tidak', 'no')} · edit: {preview.can_write ? tx('ya', 'yes') : tx('tidak', 'no')} · {tx('kolom', 'columns')}:{' '}
          {preview.fields ? preview.fields.join(', ') || tx('(tidak ada)', '(none)') : tx('semua', 'all')}
        </div>
      )}
    </>
  );
}

function FileTab({ asset, onUploaded }: { asset: PortalAsset; onUploaded: () => void }) {
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const canEdit = asset.permission === 'edit' || asset.permission === 'manage';
  return (
    <>
      <p className="gh-muted small">
        {tx(
          'File disimpan di object storage (S3-compatible). Unggah/unduh langsung ke storage memakai URL bertanda tangan berumur pendek; API hanya memeriksa izin.',
          'Files are stored in object storage (S3-compatible). Uploads/downloads go straight to storage with short-lived signed URLs; the API only checks permissions.'
        )}
      </p>
      {asset.hasFile ? (
        <p>
          <Paperclip size={14} strokeWidth={1.75} /> {String(asset.config?.filename ?? 'file')} · {((asset.sizeBytes ?? 0) / 1024 / 1024).toFixed(2)} MB ·{' '}
          <a href={withToken(downloadUrl(asset.id))} target="_blank" rel="noreferrer">
            {tx('Unduh', 'Download')}
          </a>
        </p>
      ) : (
        <p className="gh-muted">{tx('Belum ada file.', 'No file yet.')}</p>
      )}
      {canEdit && (
        <label className="gh-upload">
          <input
            type="file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setErr(null);
              setPct(0);
              try {
                await uploadAssetFile(asset.id, f, setPct);
                onUploaded();
              } catch (x) {
                setErr(errMsg(x));
              } finally {
                setPct(null);
              }
            }}
          />
          {pct !== null ? tx('Mengunggah… {p}%', 'Uploading… {p}%', { p: pct }) : asset.hasFile ? tx('Ganti file', 'Replace file') : tx('Unggah file', 'Upload file')}
        </label>
      )}
      {err && <div className="gh-alert err">{err}</div>}
    </>
  );
}
