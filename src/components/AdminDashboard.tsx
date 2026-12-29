import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Loader2,
  AlertCircle,
  X,
  RefreshCw,
  Search,
  ExternalLink,
  LogIn,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  ALL_DEPARTMENTS,
  ALL_PRIORITIES,
  LIMITS,
  STAGES,
  type ComplaintRecord,
  type ComplaintStatus,
  type Department,
  type Priority,
} from '../shared/constants';
import {
  fetchAllComplaintsForAdmin,
  updateComplaintAsAdmin,
} from '../lib/complaintsService';
import { formatUserFacingFirestoreError } from '../lib/firebase';
import type { User } from 'firebase/auth';

interface AdminDashboardProps {
  user: User | null;
  isAdmin: boolean;
  authReady: boolean;
  onSignIn: () => Promise<void>;
  onUpdated: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  isAdmin,
  authReady,
  onSignIn,
  onUpdated,
}) => {
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | ComplaintStatus>('All');

  const [editing, setEditing] = useState<ComplaintRecord | null>(null);
  const [editStatus, setEditStatus] = useState<ComplaintStatus>('Work in Progress');
  const [editDept, setEditDept] = useState<Department>('Municipal Administration');
  const [editPriority, setEditPriority] = useState<Priority>('Medium');
  const [editEst, setEditEst] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadComplaints = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAllComplaintsForAdmin();
      setComplaints(list);
    } catch (err) {
      setError(formatUserFacingFirestoreError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authReady && isAdmin) {
      void loadComplaints();
    }
  }, [authReady, isAdmin]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.complaintCode.toLowerCase().includes(q) ||
        c.citizenName.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q) ||
        c.locationAddress.toLowerCase().includes(q)
      );
    });
  }, [complaints, searchQuery, statusFilter]);

  const openEditor = (c: ComplaintRecord) => {
    setEditing(c);
    setEditStatus(c.status);
    setEditDept(c.department);
    setEditPriority(c.priority);
    setEditEst(c.estimatedResolution || '');
    setEditRemarks(c.remarks || '');
    setSaveError(null);
  };

  const handleSave = async (forceResolve = false) => {
    if (!editing || !user || saving) return;
    setSaving(true);
    setSaveError(null);
    const nextStatus: ComplaintStatus = forceResolve ? 'Issue Resolved' : editStatus;
    try {
      await updateComplaintAsAdmin({
        complaint: editing,
        adminUid: user.uid,
        status: nextStatus,
        department: editDept,
        priority: editPriority,
        estimatedResolution: editEst,
        remarks: editRemarks,
      });
      setEditing(null);
      await loadComplaints();
      onUpdated();
    } catch (err) {
      setSaveError(formatUserFacingFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center text-slate-300 flex items-center justify-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-cyan-300" />
        Checking authentication...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="glass-panel rounded-3xl p-8 space-y-5 text-center">
          <ShieldCheck className="w-10 h-10 text-cyan-300 mx-auto" />
          <div>
            <h1 className="text-2xl font-bold text-white">Department Admin Portal</h1>
            <p className="text-sm text-slate-400 mt-1.5">
              Sign in with your authorized Google account to review complaints, inspect evidence, and update resolution statuses.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="glow-btn w-full py-3 rounded-xl font-semibold text-sm text-white inline-flex items-center justify-center gap-2"
          >
            <LogIn className="w-4 h-4" /> Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="glass-panel rounded-3xl p-8 space-y-4 text-center border-amber-400/35">
          <AlertCircle className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-xl font-bold text-white">Admin Access Required</h1>
          <p className="text-sm text-slate-300">
            Signed in as <strong className="text-white">{user.email}</strong>. This account is not listed as an administrator.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">Admin Dashboard</h1>
          <p className="text-sm text-slate-400 mt-1">
            Review verified civic complaints, photo evidence, and update live tracking statuses.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadComplaints()}
          disabled={loading}
          className="px-4 py-2 rounded-xl border border-cyan-400/35 bg-slate-900/80 text-xs font-semibold text-cyan-200 hover:border-cyan-300 inline-flex items-center gap-2 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-sm text-rose-200"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          ['Total', complaints.length],
          [
            'Pending',
            complaints.filter((c) =>
              ['Complaint Submitted', 'AI Verified', 'Forwarded to Department'].includes(c.status)
            ).length,
          ],
          [
            'In Progress',
            complaints.filter((c) => ['Department Reviewing', 'Work in Progress'].includes(c.status))
              .length,
          ],
          ['Resolved', complaints.filter((c) => c.status === 'Issue Resolved').length],
          ['Critical', complaints.filter((c) => c.priority === 'Critical').length],
        ].map(([label, val]) => (
          <div key={String(label)} className="glass-panel rounded-2xl p-5">
            <div className="text-xs text-slate-400">{label} Complaints</div>
            <div className="text-3xl font-bold mt-1.5 text-white tabular-nums">{val}</div>
          </div>
        ))}
      </div>

      {/* Category & Status Breakdown */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="glass-panel rounded-2xl p-5 space-y-2.5">
          <h2 className="font-bold text-sm text-white">By Category</h2>
          {ALL_CATEGORIES.map((cat) => {
            const cnt = complaints.filter((c) => c.category === cat).length;
            const pct = (cnt / Math.max(complaints.length, 1)) * 100;
            return (
              <div key={cat} className="text-xs">
                <div className="flex justify-between mb-1">
                  <span className="text-slate-300">{cat}</span>
                  <span className="text-cyan-300 tabular-nums">{cnt}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-cyan-400" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-2.5">
          <h2 className="font-bold text-sm text-white">By Status</h2>
          {STAGES.map((st) => {
            const cnt = complaints.filter((c) => c.status === st).length;
            const pct = (cnt / Math.max(complaints.length, 1)) * 100;
            return (
              <div key={st} className="text-xs">
                <div className="flex justify-between mb-1">
                  <span className="text-slate-300">{st}</span>
                  <span className="text-emerald-300 tabular-nums">{cnt}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-blue-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filters & Table */}
      <div className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID, citizen, location..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | ComplaintStatus)}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:border-cyan-400 focus:outline-none"
          >
            <option value="All">All Statuses</option>
            {STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-300" />
              Loading complaints...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              No complaints match your current filter.
            </div>
          ) : (
            <table className="w-full text-left text-sm min-w-[760px]">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-3 pr-3 font-medium">Complaint ID</th>
                  <th className="py-3 pr-3 font-medium">Citizen</th>
                  <th className="py-3 pr-3 font-medium">Category</th>
                  <th className="py-3 pr-3 font-medium">Department</th>
                  <th className="py-3 pr-3 font-medium">Priority</th>
                  <th className="py-3 pr-3 font-medium">Status</th>
                  <th className="py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-900/40">
                    <td className="py-3 pr-3 font-mono text-xs text-cyan-300 font-semibold tabular-nums">
                      {c.complaintCode}
                    </td>
                    <td className="py-3 pr-3 text-slate-200">{c.citizenName}</td>
                    <td className="py-3 pr-3 text-slate-200">{c.category}</td>
                    <td className="py-3 pr-3 text-slate-300">{c.department}</td>
                    <td className="py-3 pr-3 text-xs text-amber-300">{c.priority}</td>
                    <td className="py-3 pr-3 text-xs font-medium text-cyan-200">{c.status}</td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEditor(c)}
                        className="px-3 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/10 text-xs font-semibold text-cyan-200 hover:border-cyan-300 whitespace-nowrap"
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Manage Complaint Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="glass-panel rounded-3xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-center gap-3 pb-2 border-b border-slate-800">
              <div>
                <h3 className="font-bold text-lg text-white font-mono">{editing.complaintCode}</h3>
                <p className="text-xs text-slate-400">{editing.category} · {editing.citizenName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close dialog"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs space-y-2 text-slate-300 bg-slate-950/70 p-3.5 rounded-xl border border-slate-800">
              <p className="text-slate-200 leading-relaxed">{editing.description}</p>
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-slate-400">
                <span>Location: {editing.locationAddress}</span>
                {typeof editing.latitude === 'number' && typeof editing.longitude === 'number' && (
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${editing.latitude.toFixed(6)}&mlon=${editing.longitude.toFixed(6)}#map=17/${editing.latitude.toFixed(6)}/${editing.longitude.toFixed(6)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                  >
                    Open Map <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>

            {editing.evidenceUrl && (
              <div className="space-y-1.5">
                <div className="text-xs text-slate-400">Evidence Photo</div>
                <img
                  src={editing.evidenceUrl}
                  alt="Citizen uploaded evidence"
                  className="max-h-52 w-full object-contain rounded-xl border border-slate-700 bg-slate-950"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-slate-300">Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ComplaintStatus)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-sm text-white"
                >
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300">Priority</label>
                <select
                  value={editPriority}
                  onChange={(e) => setEditPriority(e.target.value as Priority)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-sm text-white"
                >
                  {ALL_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300">Assigned Department</label>
              <select
                value={editDept}
                onChange={(e) => setEditDept(e.target.value as Department)}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-sm text-white"
              >
                {ALL_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300">Estimated Resolution</label>
              <input
                type="text"
                maxLength={LIMITS.estimatedResolutionMax}
                value={editEst}
                onChange={(e) => setEditEst(e.target.value)}
                placeholder="e.g., Within 24 hours"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-sm text-white placeholder:text-slate-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300">Department Remarks</label>
              <textarea
                rows={3}
                maxLength={LIMITS.remarksMax}
                value={editRemarks}
                onChange={(e) => setEditRemarks(e.target.value)}
                placeholder="Add field inspection notes or resolution summary..."
                className="w-full rounded-xl bg-slate-950 border border-slate-700 p-2.5 text-sm text-white placeholder:text-slate-500"
              />
            </div>

            {saveError && (
              <div role="alert" className="text-xs text-rose-200 bg-rose-950/50 border border-rose-500/40 rounded-xl p-3">
                {saveError}
              </div>
            )}

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleSave(false)}
                disabled={saving}
                className="glow-btn flex-1 py-2.5 px-4 rounded-xl font-semibold text-sm text-white inline-flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save Update
              </button>
              <button
                type="button"
                onClick={() => void handleSave(true)}
                disabled={saving}
                className="px-4 py-2.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 text-emerald-200 text-sm font-semibold hover:bg-emerald-500/25 disabled:opacity-50"
              >
                Mark Resolved
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
