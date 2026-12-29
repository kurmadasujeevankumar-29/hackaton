import { useEffect, useState } from 'react';
import {
  Bell,
  Camera,
  Globe,
  LogOut,
  MapPin,
  Menu,
  Mic,
  Search,
  ShieldCheck,
  X,
  Activity,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import {
  checkUserIsAdmin,
  fetchUserNotifications,
  markNotificationRead,
} from './lib/complaintsService';
import {
  CATEGORY_TO_DEPT,
  type ComplaintRecord,
  type NotificationRecord,
} from './shared/constants';
import { ReportPage } from './components/ReportPage';
import { TrackPage } from './components/TrackPage';
import { AdminDashboard } from './components/AdminDashboard';

type PageId = 'home' | 'report' | 'track' | 'about' | 'admin';

export default function App() {
  const [page, setPage] = useState<PageId>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [trackCode, setTrackCode] = useState('');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        const adminStatus = await checkUserIsAdmin(
          nextUser.uid,
          nextUser.email,
          nextUser.emailVerified
        );
        setIsAdmin(adminStatus);
        try {
          const notifs = await fetchUserNotifications(nextUser.uid);
          setNotifications(notifs);
        } catch {
          setNotifications([]);
        }
      } else {
        setIsAdmin(false);
        setNotifications([]);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const refreshNotifications = async () => {
    if (!user) return;
    try {
      const notifs = await fetchUserNotifications(user.uid);
      setNotifications(notifs);
    } catch {
      // ignore non-blocking refresh errors
    }
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code !== 'auth/popup-closed-by-user') {
        setAuthError('Sign-in failed. Please allow popups and try again.');
      }
      throw err;
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setNotifOpen(false);
    if (page === 'admin') setPage('home');
  };

  const navigate = (next: PageId) => {
    setPage(next);
    setMobileMenuOpen(false);
    setNotifOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    await Promise.all(unread.map((n) => markNotificationRead(n.id).catch(() => {})));
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleSubmitted = (ticket: ComplaintRecord) => {
    setTrackCode(ticket.complaintCode);
    void refreshNotifications();
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  const navItems: Array<[PageId, string]> = [
    ['home', 'Home'],
    ['report', 'Report Issue'],
    ['track', 'Track Status'],
    ['about', 'Departments'],
  ];

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-cyan-400/20 bg-[#04091a]/92 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            JANASETU <span className="text-cyan-400">AI</span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium" aria-label="Primary navigation">
            {navItems.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                  page === id
                    ? 'text-cyan-300 border-b-2 border-cyan-400'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {user && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    if (!notifOpen) void refreshNotifications();
                  }}
                  aria-label="Notifications"
                  className="relative h-9 w-9 rounded-xl border border-slate-700 bg-slate-900/70 flex items-center justify-center hover:border-cyan-400/50"
                >
                  <Bell className="w-4 h-4 text-slate-200" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-cyan-400 text-slate-950 text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 glass-panel rounded-2xl p-4 z-50">
                    <div className="flex justify-between items-center pb-2 border-b border-slate-700/70 text-xs font-semibold">
                      <span className="text-white">Notifications ({notifications.length})</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllRead()}
                          className="text-cyan-300 hover:text-cyan-200"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="mt-2 max-h-64 overflow-y-auto space-y-2">
                      {notifications.length === 0 ? (
                        <p className="text-xs text-slate-400 py-4 text-center">
                          No notifications yet.
                        </p>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setTrackCode(n.complaintCode);
                              void markNotificationRead(n.id).catch(() => {});
                              setNotifications((prev) =>
                                prev.map((x) => (x.id === n.id ? { ...x, read: true } : x))
                              );
                              navigate('track');
                            }}
                            className={`w-full text-left p-2.5 rounded-xl border text-xs ${
                              n.read
                                ? 'bg-slate-950/60 border-slate-800'
                                : 'bg-slate-900/90 border-cyan-400/35'
                            }`}
                          >
                            <div className="font-semibold text-cyan-300">{n.title}</div>
                            <div className="text-slate-300 mt-0.5">{n.message}</div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => navigate('admin')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-cyan-400/35 bg-blue-600/15 text-xs font-semibold text-cyan-200 hover:border-cyan-300 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {isAdmin ? 'Admin' : 'Admin Login'}
            </button>

            {user && (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                aria-label="Sign out"
                title={`Sign out (${user.email})`}
                className="h-9 w-9 rounded-xl border border-slate-700 bg-slate-900/70 flex items-center justify-center text-slate-300 hover:text-rose-300 hover:border-rose-400/40"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden h-9 w-9 rounded-xl border border-slate-700 bg-slate-900/70 flex items-center justify-center text-slate-200"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <nav
            className="md:hidden border-t border-slate-800 bg-[#04091a] px-4 py-3 flex flex-col gap-1"
            aria-label="Mobile navigation"
          >
            {navItems.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                className={`text-left px-3 py-2.5 rounded-xl text-sm font-medium ${
                  page === id ? 'bg-blue-600/20 text-cyan-300' : 'text-slate-200 hover:bg-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => navigate('admin')}
              className={`text-left px-3 py-2.5 rounded-xl text-sm font-medium ${
                page === 'admin' ? 'bg-blue-600/20 text-cyan-300' : 'text-slate-200 hover:bg-slate-900'
              }`}
            >
              {isAdmin ? 'Admin Dashboard' : 'Admin Login'}
            </button>
          </nav>
        )}
      </header>

      {authError && (
        <div className="max-w-7xl mx-auto w-full px-4 pt-4">
          <div role="alert" className="text-xs text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl px-4 py-2.5 flex justify-between items-center">
            <span>{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} aria-label="Dismiss error">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1">
        {page === 'home' && (
          <div className="max-w-7xl mx-auto px-4 py-14 space-y-16">
            <div className="grid lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-7 space-y-6">
                <p className="text-xs font-medium text-cyan-300 tracking-wide">
                  Public Grievance Platform · English · తెలుగు · हिन्दी
                </p>
                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold leading-tight text-white [text-wrap:balance]">
                  Your Voice. Your Rights.{' '}
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-cyan-300 to-white">
                    Your Solution.
                  </span>
                </h1>
                <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
                  Report civic problems by voice or text, attach a live photo with GPS location, confirm your details, and track resolution progress step by step.
                </p>
                <div className="flex flex-wrap gap-4 pt-1">
                  <button
                    type="button"
                    onClick={() => navigate('report')}
                    className="glow-btn px-7 py-3.5 rounded-2xl font-semibold text-sm text-white inline-flex items-center gap-2.5 whitespace-nowrap"
                  >
                    <Mic className="w-4 h-4" /> Report an Issue
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('track')}
                    className="px-7 py-3.5 rounded-2xl border border-cyan-400/40 bg-slate-900/70 font-semibold text-sm text-cyan-200 inline-flex items-center gap-2.5 hover:border-cyan-300 whitespace-nowrap"
                  >
                    <Search className="w-4 h-4 text-cyan-400" /> Track My Complaint
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 glass-panel rounded-3xl p-8 text-center space-y-5">
                <button
                  type="button"
                  onClick={() => navigate('report')}
                  aria-label="Open voice complaint reporter"
                  className="mx-auto h-32 w-32 rounded-full glow-btn flex items-center justify-center ring-8 ring-cyan-400/15"
                >
                  <Mic className="w-12 h-12 text-white" />
                </button>
                <div className="flex justify-center gap-1.5 h-7 items-center" aria-hidden="true">
                  {[0.4, 0.8, 1, 0.6, 0.9, 0.5, 0.85, 0.45].map((h, i) => (
                    <span
                      key={i}
                      style={{ height: `${h * 26}px`, animationDelay: `${i * 90}ms` }}
                      className="w-1.5 rounded-full bg-cyan-300 animate-wave"
                    />
                  ))}
                </div>
                <div>
                  <p className="text-sm font-semibold text-cyan-200">Click to Report a Civic Issue</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Voice, text, camera evidence, and GPS location supported
                  </p>
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  Icon: Globe,
                  title: 'Multilingual Assistance',
                  desc: 'Understands English, Telugu, and Hindi while responding naturally to greetings and asking clarifying questions.',
                },
                {
                  Icon: Camera,
                  title: 'Live Camera Evidence',
                  desc: 'Capture photos directly with your camera or upload existing images with size and format checks.',
                },
                {
                  Icon: MapPin,
                  title: 'Real-Time GPS Location',
                  desc: 'Detect your coordinates on demand, look up the street address, preview the map, or enter it manually.',
                },
                {
                  Icon: Activity,
                  title: 'Verified Tracking',
                  desc: 'Every confirmed complaint receives a unique ID stored in the database with a 6-stage status timeline.',
                },
              ].map(({ Icon, title, desc }) => (
                <div key={title} className="glass-panel rounded-2xl p-6 space-y-3">
                  <div className="h-10 w-10 rounded-xl bg-blue-600/20 border border-cyan-400/25 flex items-center justify-center text-cyan-300">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h2 className="font-bold text-base text-white">{title}</h2>
                  <p className="text-sm text-slate-300 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {page === 'report' && (
          <ReportPage
            user={user}
            onSignIn={handleSignIn}
            onSubmitted={handleSubmitted}
            onTrackTicket={(code) => {
              setTrackCode(code);
              navigate('track');
            }}
          />
        )}

        {page === 'track' && (
          <TrackPage
            user={user}
            initialCode={trackCode}
            onReportClick={() => navigate('report')}
          />
        )}

        {page === 'about' && (
          <div className="max-w-5xl mx-auto px-4 py-12 space-y-8">
            <div className="text-center space-y-2">
              <h1 className="text-3xl font-bold text-white">Supported Departments</h1>
              <p className="text-sm text-slate-300">
                Confirmed complaints are routed directly to the matching municipal department.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Object.entries(CATEGORY_TO_DEPT).map(([issue, dept]) => (
                <div key={issue} className="glass-panel rounded-2xl p-5 space-y-2">
                  <div className="text-xs text-slate-400">Issue Category</div>
                  <div className="font-bold text-white">{issue}</div>
                  <div className="text-xs text-cyan-300 pt-2 border-t border-slate-800/80">
                    {dept}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {page === 'admin' && (
          <AdminDashboard
            user={user}
            isAdmin={isAdmin}
            authReady={authReady}
            onSignIn={handleSignIn}
            onUpdated={() => void refreshNotifications()}
          />
        )}
      </main>

      <footer className="border-t border-cyan-400/10 py-6 px-4 text-center text-xs text-slate-400 flex flex-wrap items-center justify-center gap-3">
        <span>JANASETU AI — Speak. Report. Track. Get It Resolved.</span>
        <span aria-hidden="true">·</span>
        <a
          href="/janasetu-ai-complete-project.zip"
          download="janasetu-ai-complete-project.zip"
          className="text-cyan-300 hover:text-cyan-200 underline underline-offset-4"
        >
          Download Project ZIP
        </a>
      </footer>
    </div>
  );
}
