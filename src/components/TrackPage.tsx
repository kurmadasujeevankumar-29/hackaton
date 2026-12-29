import React, { useEffect, useState } from 'react';
import {
  Search,
  Loader2,
  AlertCircle,
  ExternalLink,
  CheckCircle2,
  Clock,
  MapPin,
} from 'lucide-react';
import {
  STAGES,
  type ComplaintRecord,
  type PublicTrackingRecord,
  type StatusHistoryEvent,
} from '../shared/constants';
import { fetchCitizenComplaints, trackComplaintByCode } from '../lib/complaintsService';
import { formatUserFacingFirestoreError } from '../lib/firebase';
import type { User } from 'firebase/auth';

interface TrackPageProps {
  user: User | null;
  initialCode: string;
  onReportClick: () => void;
}

export const TrackPage: React.FC<TrackPageProps> = ({
  user,
  initialCode,
  onReportClick,
}) => {
  const [inputCode, setInputCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicRecord, setPublicRecord] = useState<PublicTrackingRecord | null>(null);
  const [fullRecord, setFullRecord] = useState<ComplaintRecord | null>(null);
  const [history, setHistory] = useState<StatusHistoryEvent[]>([]);
  const [hasSearched, setHasSearched] = useState(false);

  const [myComplaints, setMyComplaints] = useState<ComplaintRecord[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  const runLookup = async (codeToTrack: string) => {
    const clean = codeToTrack.trim().toUpperCase();
    if (!clean) {
      setError('Please enter a Complaint ID (example: JSA-2026-AB12CD).');
      return;
    }
    setLoading(true);
    setError(null);
    setHasSearched(true);

    try {
      const res = await trackComplaintByCode(clean);
      setPublicRecord(res.publicRecord);
      setFullRecord(res.fullRecord);
      setHistory(res.history);
    } catch (err) {
      setPublicRecord(null);
      setFullRecord(null);
      setHistory([]);
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : formatUserFacingFirestoreError(err)
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setInputCode(initialCode);
      void runLookup(initialCode);
    }
  }, [initialCode]);

  useEffect(() => {
    if (!user) {
      setMyComplaints([]);
      return;
    }
    let active = true;
    setLoadingMine(true);
    fetchCitizenComplaints(user.uid)
      .then((list) => {
        if (active) setMyComplaints(list);
      })
      .catch(() => {
        if (active) setMyComplaints([]);
      })
      .finally(() => {
        if (active) setLoadingMine(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const activeStageIdx = publicRecord ? STAGES.indexOf(publicRecord.status) : -1;

  return (
    <div className="max-w-6xl mx-auto px-4 py-10 space-y-8">
      <div className="text-center space-y-3">
        <h1 className="text-3xl font-bold text-white">Track Complaint Status</h1>
        <p className="text-sm text-slate-400 max-w-lg mx-auto">
          Enter your unique Complaint ID to view real-time status and department progress.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup(inputCode);
          }}
          className="max-w-lg mx-auto mt-5 flex gap-2 glass-panel p-2 rounded-2xl"
        >
          <input
            type="text"
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value.toUpperCase())}
            placeholder="Enter Complaint ID (e.g. JSA-2026-AB12CD)"
            className="flex-1 bg-transparent px-3 text-sm font-mono text-white placeholder:font-sans placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="glow-btn px-5 py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Track
          </button>
        </form>

        {user && (
          <div className="pt-2 space-y-2">
            <div className="text-xs text-slate-400">
              {loadingMine
                ? 'Loading your submitted complaints...'
                : myComplaints.length > 0
                  ? 'Your recent complaints:'
                  : 'You have not submitted any complaints yet.'}
            </div>
            {myComplaints.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {myComplaints.slice(0, 6).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setInputCode(c.complaintCode);
                      void runLookup(c.complaintCode);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-mono border transition-colors ${
                      inputCode === c.complaintCode
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 text-slate-300 hover:border-cyan-400/50'
                    }`}
                  >
                    {c.complaintCode}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="max-w-xl mx-auto flex items-start gap-2.5 p-4 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-sm text-rose-200"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && hasSearched && !publicRecord && (
        <div className="glass-panel rounded-2xl p-10 text-center max-w-lg mx-auto space-y-4">
          <h2 className="text-lg font-bold text-white">No complaint found</h2>
          <p className="text-sm text-slate-300">
            We could not find a complaint matching <span className="font-mono text-cyan-300">{inputCode}</span>. Please double-check the ID or submit a new report.
          </p>
          <button
            type="button"
            onClick={onReportClick}
            className="glow-btn px-5 py-2.5 rounded-xl text-sm font-semibold text-white"
          >
            Report an Issue
          </button>
        </div>
      )}

      {!loading && publicRecord && (
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800">
              <span className="font-mono text-2xl font-bold text-cyan-300 tabular-nums">
                {publicRecord.complaintCode}
              </span>
              <span
                className={`text-xs font-semibold ${
                  publicRecord.status === 'Issue Resolved' ? 'text-emerald-300' : 'text-cyan-200'
                }`}
              >
                {publicRecord.status}
              </span>
            </div>

            <p className="text-sm text-slate-200 leading-relaxed">{publicRecord.summary}</p>

            <div className="text-xs space-y-2.5 text-slate-300 border-t border-slate-800/80 pt-4">
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Category</span>
                <span className="font-medium text-white text-right">{publicRecord.category}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Department</span>
                <span className="font-medium text-cyan-200 text-right">{publicRecord.department}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Priority</span>
                <span className="font-medium text-amber-300">{publicRecord.priority}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Area</span>
                <span className="text-slate-200 text-right max-w-[65%]">
                  {fullRecord?.locationAddress || publicRecord.locationArea}
                </span>
              </div>
              {publicRecord.createdAt && (
                <div className="flex justify-between gap-4">
                  <span className="text-slate-400">Submitted</span>
                  <span className="tabular-nums">{publicRecord.createdAt.toLocaleString()}</span>
                </div>
              )}
            </div>

            {publicRecord.estimatedResolution && (
              <div className="p-3.5 rounded-xl bg-cyan-500/10 border border-cyan-400/25 text-xs">
                <div className="text-cyan-300 font-semibold">Estimated Resolution</div>
                <div className="text-white mt-0.5">{publicRecord.estimatedResolution}</div>
              </div>
            )}

            {publicRecord.remarks && (
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs">
                <div className="text-slate-400 font-semibold">Department Remarks</div>
                <div className="text-slate-200 mt-0.5">{publicRecord.remarks}</div>
              </div>
            )}

            {fullRecord?.evidenceUrl && (
              <div className="space-y-2 pt-2">
                <div className="text-xs font-semibold text-slate-300">Submitted Photo Evidence</div>
                <img
                  src={fullRecord.evidenceUrl}
                  alt="Complaint evidence photo"
                  className="w-full max-h-56 object-contain rounded-xl border border-slate-700 bg-slate-950"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}

            {fullRecord &&
              typeof fullRecord.latitude === 'number' &&
              typeof fullRecord.longitude === 'number' && (
                <div className="flex items-center justify-between text-xs pt-1 text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    <MapPin className="w-3.5 h-3.5 text-cyan-300" />
                    {fullRecord.latitude.toFixed(5)}, {fullRecord.longitude.toFixed(5)}
                  </span>
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${fullRecord.latitude.toFixed(6)}&mlon=${fullRecord.longitude.toFixed(6)}#map=17/${fullRecord.latitude.toFixed(6)}/${fullRecord.longitude.toFixed(6)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 font-medium"
                  >
                    Map <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
          </div>

          <div className="lg:col-span-7 space-y-6">
            <div className="glass-panel rounded-2xl p-6 space-y-3">
              <h2 className="font-bold text-lg text-white mb-2">Progress Timeline</h2>
              {STAGES.map((stage, idx) => {
                const done =
                  idx < activeStageIdx ||
                  (stage === 'Issue Resolved' && publicRecord.status === 'Issue Resolved');
                const active = idx === activeStageIdx && publicRecord.status !== 'Issue Resolved';
                return (
                  <div
                    key={stage}
                    className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border ${
                      done
                        ? 'border-emerald-500/35 bg-emerald-950/20'
                        : active
                          ? 'border-cyan-400/45 bg-blue-950/35'
                          : 'border-slate-800 bg-slate-950/50'
                    }`}
                  >
                    <span
                      className={`text-sm font-medium inline-flex items-center gap-2 ${
                        done ? 'text-emerald-300' : active ? 'text-cyan-200' : 'text-slate-400'
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : active ? (
                        <Clock className="w-4 h-4 shrink-0" />
                      ) : (
                        <span className="w-4 text-center text-xs tabular-nums">{idx + 1}.</span>
                      )}
                      {stage}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        done ? 'text-emerald-300' : active ? 'text-cyan-300' : 'text-slate-500'
                      }`}
                    >
                      {done ? 'Completed' : active ? 'Active' : 'Pending'}
                    </span>
                  </div>
                );
              })}
            </div>

            {history.length > 0 && (
              <div className="glass-panel rounded-2xl p-6 space-y-3">
                <h3 className="font-bold text-sm text-white">Status History</h3>
                <div className="divide-y divide-slate-800">
                  {history.map((evt) => (
                    <div key={evt.id} className="py-3 first:pt-0 last:pb-0 text-xs space-y-1">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-cyan-200">
                          {evt.status} · {evt.department}
                        </span>
                        <span className="text-slate-400 tabular-nums">
                          {evt.createdAt ? evt.createdAt.toLocaleString() : '—'}
                        </span>
                      </div>
                      <p className="text-slate-300">{evt.remarks}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
