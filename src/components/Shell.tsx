import { isGuideRoute } from '../features/guides/routes';
import { PageLoadingState, PanelLoadingState, StateMessage } from './AsyncState';
import { cloneElement, isValidElement, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { studyStreak } from '../domain/plans';
import { planningEvidenceView } from '../domain/planningEvidence';
import { useCoreFieldbook } from '../context/useCoreFieldbook';
import type { AccountModule } from '../storage/accountModules';
import { displayName } from '../lib/format';
import { NavIcons } from './ui';
import { useAuthUser } from '../auth/useAuthUser';
import { AccountMark } from '../features/account/AccountMark';
import { ArrowRight, BookOpen, Search, PanelLeftClose, PanelLeftOpen, Upload, UserRound } from 'lucide-react';
import { IconButton, TooltipProvider } from './IconButton';
import { AccountMenu, MobileNavigation } from './WorkbenchNavigation';

const CommandSearch = lazy(() => import('./CommandSearch').then(m => ({ default: m.CommandSearch })));
import { ModalFrame } from './ModalFrame';
import * as Tooltip from '@radix-ui/react-tooltip';
import { navigateWithPracticeGuard } from '../lib/practiceNavigation';
import { moduleFor, studyLinkActive, workspaceModules, type WorkspaceModule } from './workspaceNavigation';
import { useWorkspaceModuleMemory } from './useWorkspaceModuleMemory';
import { accountId } from '../storage/remote';
import { accountSignal } from '../storage/accountIdentity';
import { AccountDataBoundary } from './AccountDataBoundary';
import { OfflineBannerHost, SaveFailureHost, ShellModalHost, ShellToastHost } from './ShellStatusHosts';
import { vocabularyTeachingScope } from './vocabularyTeachingScope';
import { PageErrorBoundary } from './PageErrorBoundary';
import { PageTransition } from './PageTransition';
import { WorkspaceScrollRestoration } from './WorkspaceScrollRestoration';
import { SETTINGS_BACKUP_EVENT, type SettingsBackupAction } from '../features/settings/backupActions';
import { SkipToContent } from './SkipToContent';
import { ensureLegacyVocabularyIdentities } from '../domain/vocabulary/identities';
import { preloadRoute } from '../routePreload';
import { useConfirmationDialog } from './useConfirmationDialog';

/** The loading skeleton follows the layout of the page that replaces it. */
function loadingLayout(pathname: string) {
  if (isGuideRoute(pathname)) return 'document';
  if (pathname === '/planning') return 'planning';
  if (/^\/(today)?$/.test(pathname)) return 'today';
  if (/^\/(reading|listening)$/.test(pathname)) return 'bank';
  if (/^\/(reading|listening)\/review$/.test(pathname)) return 'list';
  if (/^\/(reading|listening)\/source\//.test(pathname)) return 'document';
  if (/^\/(reading|listening)\//.test(pathname)) return 'workbench';
  if (pathname === '/write' || pathname === '/speak') return 'workbench';
  if (['/write/questions', '/speak/questions', '/stories'].includes(pathname) || pathname.startsWith('/vocabulary/wordbooks')) return 'bank';
  if (pathname === '/review' || pathname.startsWith('/vocabulary/history') || pathname.startsWith('/vocabulary/words')) return 'list';
  if (pathname.startsWith('/settings')) return 'form';
  if (pathname.startsWith('/progress') || pathname.startsWith('/review/') || pathname.startsWith('/vocabulary/entry')) return 'document';
  return 'cards';
}

function WorkspaceRoute() {
  const {pathname, search, key} = useLocation();
  const title = pathname === '/planning' ? 'Planning' : /^\/(today)?$/.test(pathname) ? 'Today' : undefined;
  let modules: AccountModule[] = []; let banks: ('writing' | 'speaking')[] = []; let area = 'study data';
  if (isGuideRoute(pathname)) { area = 'lessons'; }
  else if (pathname === '/' || pathname === '/today' || pathname === '/planning') { modules = ['planning', 'vocabularyCore']; area = 'study plan'; }
  else if (pathname.startsWith('/vocabulary')) { modules = [/^\/vocabulary\/(progress|import)(?:\/|$)/.test(pathname)?'vocabulary':'vocabularyCore']; area = 'vocabulary'; }
  else if (/^\/(reading|listening)/.test(pathname)) { modules = new URLSearchParams(search).get('planId') ? ['receptive','planning'] : ['receptive']; area = 'practice records'; }
  else if (pathname.startsWith('/progress')) { modules = ['productive','vocabulary','receptive']; area = 'progress'; }
  else if (pathname.startsWith('/write') && pathname !== '/write/learn') { modules = ['productive']; banks = ['writing']; area = 'writing records'; }
  else if (pathname.startsWith('/speak')) { modules = ['productive']; banks = ['speaking']; area = 'speaking records'; }
  else if (pathname.startsWith('/stories')) {modules=['productive'];banks=['speaking'];area='speaking records';}
  else if (pathname.startsWith('/review')) {modules=['productive','vocabulary'];area='review records';}
  else if (pathname.startsWith('/settings')) {modules=['planning','vocabularyCore'];area='settings';}
  const teachingScope=isGuideRoute(pathname)||pathname==='/'||pathname==='/today'||pathname==='/planning'||pathname.startsWith('/settings')||pathname.startsWith('/vocabulary/history')?[]:vocabularyTeachingScope(pathname,search);
  return <PageErrorBoundary resetKey={`${accountId()}:${key}`}><AccountDataBoundary modules={modules} banks={banks} vocabularyEntryIds={teachingScope} variant={loadingLayout(pathname)} title={title} area={area}><Outlet /></AccountDataBoundary></PageErrorBoundary>;
}

function RailHint({ label, enabled, children }: { label: string; enabled: boolean; children: ReactNode }) {
  return <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger>{enabled ? <Tooltip.Portal><Tooltip.Content className="tooltip rail-tooltip" side="right" sideOffset={10}>{label}<Tooltip.Arrow /></Tooltip.Content></Tooltip.Portal> : null}</Tooltip.Root>;
}

const RAIL_KEY = 'ielts-fieldbook-rail';
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
// The boot failure text set by FieldbookContext; the error state already says the same thing.
const WORKSPACE_LOAD_ERROR = 'Could not load your workspace. Check your connection and retry.';

const learnLink = (path: string) => ({ to: path + '/learn', label: 'Learn', icon: <BookOpen size={18} aria-hidden="true" /> });
const studyLinks: Record<string, { to: string; label: string; icon: ReactNode }[]> = {
  reading: [learnLink('/reading'), {to:'/reading',label:'Questions',icon:NavIcons.questions},{to:'/reading/review',label:'Review',icon:NavIcons.review}],
  listening: [learnLink('/listening'), {to:'/listening',label:'Questions',icon:NavIcons.questions},{to:'/listening/review',label:'Review',icon:NavIcons.review}],
  writing: [
    { to: '/write/learn', label: 'Learn', icon: <BookOpen size={18} aria-hidden="true" /> },
    { to: '/write/questions', label: 'Questions', icon: NavIcons.questions },
    { to: '/write', label: 'Practice', icon: NavIcons.write },
    { to: '/review?skill=writing', label: 'Review', icon: NavIcons.review },
  ],
  speaking: [
    learnLink('/speak'),
    { to: '/speak/questions', label: 'Questions', icon: NavIcons.questions },
    { to: '/stories', label: 'Stories', icon: NavIcons.stories },
    { to: '/speak', label: 'Practice', icon: NavIcons.speaking },
    { to: '/review?skill=speaking', label: 'Review', icon: NavIcons.review },
  ],
};

const EXAM_PATH = /^\/(reading|listening)(?:\/|$)/;

function examTitle(pathname: string, name: string) {
  const [, , section = '', detail = ''] = pathname.split('/');
  if (!section) return name;
  if (section === 'learn') return name + ' lessons';
  if (section === 'review') return detail ? `${name} result` : `${name} review`;
  if (section === 'source') return `${name} source`;
  if (section === 'mock') return `${name} mock test`;
  if (section === 'intensive') return 'Intensive listening';
  return `${name} practice`;
}

function pathTopicId(pathname: string) {
  if (!pathname.startsWith('/speak/topics/')) return '';
  const value = pathname.slice('/speak/topics/'.length).split('/')[0];
  try { return decodeURIComponent(value); } catch { return value; }
}

function chromeFor(pathname: string, activeSkill: string, deskName: string, topicName: string, search = '') {
  const exam = pathname.match(EXAM_PATH);
  if (exam) return examTitle(pathname, exam[1] === 'reading' ? 'Reading' : 'Listening');
  const reviewSkill = new URLSearchParams(search).get('skill');
  const effectiveSkill = reviewSkill === 'speaking' || reviewSkill === 'writing' ? reviewSkill : activeSkill;
  const speaking = effectiveSkill === 'speaking';
  if (pathname.startsWith('/review/')) return 'Score report';
  if (pathname.startsWith('/speak/topics/')) return topicName || 'Speaking topic';
  if (pathname === '/speak/learn') return 'Speaking lessons';
  if (pathname === '/write/learn') return 'Writing lessons';
  if (pathname === '/write/questions') return 'Writing questions';
  if (pathname === '/write') return deskName;
  if (pathname === '/speak/questions') return 'Speaking questions';
  if (pathname === '/stories') return 'Your stories';
  if (pathname === '/speak') return topicName || 'Speaking practice';
  if (pathname === '/review') return speaking ? 'Attempts and scores' : 'Essays and scores';
  if (pathname === '/vocabulary/learn') return 'Vocabulary lessons';
  if (pathname.startsWith('/vocabulary')) return 'Vocabulary';
  if (pathname === '/progress') return 'Progress';
  if (pathname === '/account') return 'Your account';
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname === '/planning') return 'Planning';
  return 'Today';
}


export function Shell() {
  const fb = useCoreFieldbook();
  const accountUser = useAuthUser();
  const location = useLocation();
  const navigate = useNavigate();
  const backupInput = useRef<HTMLInputElement>(null);
  const mainContent = useRef<HTMLElement>(null);
  const exportLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === 'collapsed';
    } catch {
      return false;
    }
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [legalView, setLegalView] = useState<string | null>(null);
  const [draftRecoveryOpen, setDraftRecoveryOpen] = useState(false);
  const { confirm: confirmDraftDiscard, dialog: draftDiscardDialog } = useConfirmationDialog(accountId() || 'anonymous');
  useEffect(() => {
    if (!fb.recoveryDrafts) setDraftRecoveryOpen(false);
  }, [fb.recoveryDrafts]);
  const { planningEvidence, sessions: stateSessions, assessments: stateAssessments } = fb.state;
  const latestStateRef = useRef(fb.state);
  latestStateRef.current = fb.state;
  const hasPendingProductiveAttempts = useMemo(() => {
    const evidence = planningEvidenceView({
      ...latestStateRef.current,
      planningEvidence,
      sessions: stateSessions,
      assessments: stateAssessments,
    });
    const sessions = Array.isArray(evidence.sessions) ? evidence.sessions : [];
    if (!sessions.length) return false;
    const assessedIds = new Set(
      (Array.isArray(evidence.assessments) ? evidence.assessments : [])
        .map((item: { sessionId?: string | null }) => item?.sessionId)
        .filter(Boolean),
    );
    return sessions.some(
      (session: { id?: string; assessmentId?: string | null; skill?: string }) =>
        Boolean(session) &&
        (!session.skill || session.skill === 'writing' || session.skill === 'speaking') &&
        !session.assessmentId &&
        !(session.id && assessedIds.has(session.id)),
    );
  }, [planningEvidence, stateSessions, stateAssessments]);
  const isApplePlatform = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const shortcutHint = isApplePlatform ? '⌘K' : 'Ctrl+K';
  const module = moduleFor(location.pathname, location.search, fb.activeSkill);
  const { selectModule: resumeModule, scrollRestoration } = useWorkspaceModuleMemory({ owner: accountId(), ready: fb.booted, activeSkill: fb.activeSkill, setSkill: fb.setSkill });
  const speaking = module === 'speaking';
  // Account lives under /settings, but it is its own destination: only one rail item may be current.
  const accountRoute = /^\/(?:settings\/)?account(?:\/|$)/.test(location.pathname);
  const isCurrent = (id: string) => module === id && !(id === 'settings' && accountRoute);
  const secondaryLinks = studyLinks[module] || [];
  const vocabularyOwnHeading = location.pathname.startsWith('/vocabulary');
  const ownHeading = isGuideRoute(location.pathname) || /^\/(today)?$/.test(location.pathname) || location.pathname === '/planning' || EXAM_PATH.test(location.pathname) || location.pathname.startsWith('/speak/topics/');
  const streak = useMemo(
    () =>
      !fb.moduleStatus ||
      Array.isArray(fb.state.studyActivityDates) ||
      (fb.moduleStatus.productive === 'ready' &&
        fb.moduleStatus.receptive === 'ready' &&
        (fb.moduleStatus.vocabulary === 'ready' || fb.moduleStatus.vocabularyCore === 'ready'))
        ? studyStreak(fb.state)
        : null,
    [fb.state, fb.moduleStatus],
  );
  // Filters and answer edits stay still; changing the reviewed skill is a new view.
  const transitionKey = location.pathname + (location.pathname === '/review' ? `:${new URLSearchParams(location.search).get('skill') || fb.activeSkill}` : location.pathname === '/progress' ? `:${new URLSearchParams(location.search).get('category') || fb.activeSkill}` : '');
  // The built-in fallback question would flash its raw name before the bank loads.
  const deskName = (!fb.bankStatus || fb.bankStatus.writing === 'ready' ? displayName(fb.selectedQuestion?.name) : '') || 'Writing';
  const topicId = pathTopicId(location.pathname);
  const topicName = topicId ? (fb.state.speakingTopics || []).find((topic) => String(topic.id) === topicId)?.title || 'Speaking topic' : fb.selectedTopic?.title || 'Speaking practice';
  const title = useMemo(
    () => chromeFor(location.pathname, fb.activeSkill, deskName, topicName, location.search),
    [location.pathname, location.search, fb.activeSkill, deskName, topicName],
  );

  useEffect(() => {
    document.title = `${title} · IELTS Fieldbook`;
  }, [title]);

  const toggleRail = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(RAIL_KEY, next ? 'collapsed' : 'open');
      } catch {
        /* keep the choice for this visit */
      }
      return next;
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (document.querySelector('[role="dialog"][aria-busy="true"]')) return;
        event.preventDefault();
        setSearchOpen((current) => !current);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const selectModule = (path: string) => {
    if (path === '/write') fb.setSkill('writing', path);
    else if (path === '/speak') fb.setSkill('speaking', path);
    else if (path === '/reading') fb.setSkill('reading',path);
    else if (path === '/listening') fb.setSkill('listening',path);
    else navigate(path);
  };
  const goFromMore = (path: string) => {
    setMoreOpen(false);
    navigateWithPracticeGuard(path, () => selectModule(path));
  };

  const exportBackup = async () => {
    if (exportLock.current) return;
    exportLock.current = true;
    const exportOwner = accountId();
    try {
      const complete = fb.ensureCompleteAccount ? await fb.ensureCompleteAccount() : fb.state;
      if (!mounted.current || accountId() !== exportOwner) return;
      fb.downloadFile(`ielts-fieldbook-backup-${fb.dateKey(new Date())}.json`, JSON.stringify(Object.assign({}, fb.persistShape(complete), { backupMeta: { origin: window.location.origin, exportedAt: new Date().toISOString() } }), null, 2), 'application/json');
      fb.toast('Backup exported. Recordings stay in your account and are not in the JSON.');
    } catch {
      if (mounted.current && accountId() === exportOwner) {
        fb.toast('Could not load the complete account for backup. Try again.');
      }
    } finally {
      exportLock.current = false;
    }
  };

  const previewBackup = (file: File) => {
    if (file.size > MAX_BACKUP_BYTES) {
      fb.toast('Backup file is too large (50 MB maximum).');
      return;
    }
    const importOwner = accountId();
    const reader = new FileReader();
    reader.onload = async () => {
      if (!mounted.current || accountId() !== importOwner) return;
      try {
        const text = String(reader.result);
        await ensureLegacyVocabularyIdentities(text);
        if (!mounted.current || accountId() !== importOwner) return;
        const payload = JSON.parse(text);
        const { validateBackup } = await import('../domain/backup');
        if (!mounted.current || accountId() !== importOwner) return;
        const validation = (
          'validateBackup' in fb && typeof (fb as { validateBackup?: typeof validateBackup }).validateBackup === 'function'
            ? (fb as { validateBackup: typeof validateBackup }).validateBackup
            : validateBackup
        )(payload);
        if (!validation.valid) {
          fb.toast(`Could not import: ${validation.reason}`);
          return;
        }
        fb.setPendingBackup(payload);
        fb.openModal('backup');
      } catch {
        fb.toast('Could not import: this is not a JSON backup.');
      }
    };
    reader.onerror = () => {
      if (mounted.current && accountId() === importOwner) fb.toast('Could not read the backup.');
    };
    reader.readAsText(file);
  };

  const exportBackupRef = useRef(exportBackup);
  exportBackupRef.current = exportBackup;

  useEffect(() => {
    const requested = (event: Event) => {
      const action = (event as CustomEvent<SettingsBackupAction>).detail;
      if (action === 'export') void exportBackupRef.current();
      if (action === 'import') backupInput.current?.click();
    };
    document.addEventListener(SETTINGS_BACKUP_EVENT, requested);
    return () => document.removeEventListener(SETTINGS_BACKUP_EVENT, requested);
  }, []);

  return (
    <>
      <SkipToContent targetRef={mainContent} />
      <TooltipProvider delayDuration={350}>
      <div className={`${collapsed ? 'shell is-collapsed' : 'shell'}${speaking ? ' skill-speaking' : ''}`}>
        <aside className="rail">
          <div className="mark">
            <div className="mark-box" aria-hidden="true"><img src="/favicon.svg" alt="" width="32" height="32" /></div>
            <div className="mark-copy">
              <div className="mark-name">IELTS Fieldbook</div>
              <span className="mark-sub">Your study workspace</span>
            </div>
          </div>
          <nav className="nav" aria-label="Main navigation">
            {workspaceModules.map((link) => {
              const icon = link.id === 'today' ? NavIcons.today : link.id === 'writing' ? NavIcons.write : link.id === 'speaking' ? NavIcons.speaking : link.id === 'vocabulary' ? NavIcons.vocabulary : link.id === 'progress' ? NavIcons.progress : <link.Icon size={20} aria-hidden="true" />;
              const children = studyLinks[link.id] || [];
              return <div className="nav-group" key={link.to}>
                <RailHint label={link.label} enabled={collapsed}><Link
                  to={link.to} aria-current={isCurrent(link.id) ? 'page' : undefined} aria-label={link.label} data-practice-navigation
                  onMouseEnter={() => void Promise.resolve(preloadRoute(link.to)).catch(() => {})}
                  onFocus={() => void Promise.resolve(preloadRoute(link.to)).catch(() => {})}
                  onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); resumeModule(link.id); }}
                  className={isCurrent(link.id) ? 'active' : undefined}
                ><span className="nav-icon" aria-hidden="true">{icon}</span><span className="nav-label">{link.label}</span></Link></RailHint>
                {module === link.id && children.length ? <div className="nav-children" role="group" aria-label={`${link.label} study`}>
                  {children.map((child) => <RailHint key={child.to} label={child.label} enabled={collapsed}><Link
                    to={child.to} aria-label={child.label} aria-current={studyLinkActive(child.to, location.pathname, location.search, module) ? 'page' : undefined}
                    onMouseEnter={() => void Promise.resolve(preloadRoute(child.to)).catch(() => {})}
                    onFocus={() => void Promise.resolve(preloadRoute(child.to)).catch(() => {})}
                    className={studyLinkActive(child.to, location.pathname, location.search, module) ? 'active' : undefined}
                  >
                    <span className="nav-icon" aria-hidden="true">{child.icon}</span><span className="nav-label">{child.label}</span>
                  </Link></RailHint>)}
                </div> : null}
              </div>;
            })}
          </nav>
          <nav className="nav nav-account" aria-label="Account navigation">
            <RailHint label="Account" enabled={collapsed}><Link
              to="/settings/account" aria-label="Account" aria-current={accountRoute ? 'page' : undefined}
              onMouseEnter={() => void Promise.resolve(preloadRoute('/settings/account')).catch(() => {})}
              onFocus={() => void Promise.resolve(preloadRoute('/settings/account')).catch(() => {})}
              className={accountRoute ? 'active' : undefined}
            >
              <span className="nav-icon" aria-hidden="true">
                <AccountMark user={accountUser} size="nav" />
              </span>
              <span className="nav-label">Account</span>
            </Link></RailHint>
          </nav>
          <RailHint label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} enabled={collapsed}><button
            type="button"
            className="rail-toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleRail}
          >
            <span className="nav-icon" aria-hidden="true">
              {collapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
            </span>
            <span className="rail-toggle-label">{collapsed ? 'Expand' : 'Collapse'}</span>
          </button></RailHint>
          <div className="rail-foot" inert={collapsed || undefined}>
            <span>Streak</span>
            {streak === null ? <Link to="/progress" className="rail-activity-link">View activity<ArrowRight size={14} aria-hidden="true"/></Link> : <strong>{streak} {streak === 1 ? 'day' : 'days'}</strong>}
          </div>
        </aside>
        <main className="main" id="workspace-content" ref={mainContent} tabIndex={-1}>
          <header className={`top${ownHeading || vocabularyOwnHeading ? ' top-compact' : ''}`}>
            {!vocabularyOwnHeading && <div className="page-title">
              <h1 className={ownHeading ? 'sr-only' : 'title'}>{title}</h1>
            </div>}
            <div className="actions">
              <IconButton label="Search workspace" className="search-trigger" onClick={() => setSearchOpen(true)}>
                <Search size={18} aria-hidden="true" />
                <kbd className="search-shortcut-hint" aria-hidden="true">{shortcutHint}</kbd>
              </IconButton>
              <AccountMenu user={accountUser} onImportBackup={() => backupInput.current?.click()} onExportBackup={exportBackup} onLegal={setLegalView} />
              {!['vocabulary', 'account', 'settings', 'planning', 'reading', 'listening', 'progress'].includes(module) && hasPendingProductiveAttempts ? <button className="btn line import-score" type="button" aria-label="Import score" title="Import score" onClick={() => fb.openFeedbackImport()}>
                <Upload size={16} aria-hidden="true" />Import score
              </button> : null}
              <input
                ref={backupInput}
                type="file"
                accept="application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) previewBackup(file);
                  event.target.value = '';
                }}
              />
            </div>
          </header>
          <OfflineBannerHost />
          <SaveFailureHost />
          {fb.loadError && fb.booted ? <div className="recovery-banner" role="alert"><span>{fb.loadError}</span><button type="button" className="btn line" onClick={fb.retryLoad}>Retry</button></div> : null}
          {fb.recoveryDrafts ? <div className="recovery-banner"><span role="status">Unsaved drafts from this browser are available.</span><button type="button" className="btn line" onClick={() => setDraftRecoveryOpen(true)}>Review drafts</button><button type="button" className="btn primary" onClick={() => {
            if (fb.getRecoveryVersions?.().some(row => row.edited || row.otherLocal)) setDraftRecoveryOpen(true);
            else void fb.resolveDraftRecovery(true);
          }}>Restore drafts</button><button type="button" className="btn line" onClick={() => {
            const owner = accountId();
            const scope = accountSignal();
            if (fb.getRecoveryVersions?.().some(row => row.edited || row.otherLocal)) return setDraftRecoveryOpen(true);
            void confirmDraftDiscard({
              title: 'Keep cloud drafts?',
              description: 'Discard unsaved local browser drafts and keep your cloud workspace drafts?',
              confirmLabel: 'Keep cloud drafts',
              destructive: true,
            }).then((accepted) => {
              if (accepted && !scope.aborted && accountId() === owner) {
                if (fb.getRecoveryVersions?.().some(row => row.edited)) return setDraftRecoveryOpen(true);
                void fb.resolveDraftRecovery(false);
              }
            });
          }}>Keep cloud drafts</button></div> : null}
          {fb.loadError && !fb.booted ? <StateMessage kind="error" title="Your workspace could not load" message={<>Check your connection, then retry. Work you already saved is safe.{fb.loadError !== WORKSPACE_LOAD_ERROR ? <small className="async-state-detail">{fb.loadError}</small> : null}</>} onRetry={fb.retryLoad} retryLabel="Retry" /> : null}
          {!fb.booted && !fb.loadError ? <PageLoadingState title={ownHeading ? title : undefined} message="Loading your workspace…" variant={loadingLayout(location.pathname)} onRetry={fb.retryLoad} /> : null}
          <PageTransition transitionKey={transitionKey} focusKey={location.pathname} skipHeadingFocus={Boolean(location.hash)} scrollRestoration={scrollRestoration} key={module === 'settings' ? 'settings' : location.pathname}>
            <WorkspaceScrollRestoration.Provider value={scrollRestoration}><Suspense fallback={<PageLoadingState title={ownHeading ? title : undefined} variant={loadingLayout(location.pathname)} message="Loading page…" />}>{fb.booted ? <WorkspaceRoute /> : null}</Suspense></WorkspaceScrollRestoration.Provider>
          </PageTransition>
        </main>
      </div>
      <MobileNavigation onMore={() => setMoreOpen(true)} onSelectModule={(id) => resumeModule(id as WorkspaceModule)} />
      <ModalFrame open={moreOpen} onClose={() => setMoreOpen(false)} title="More" header={null}>
        <div className="more-modal">
          {secondaryLinks.length > 0 && <div className="mobile-more-links" role="group" aria-labelledby="more-skill-label">
            <p id="more-skill-label">{workspaceModules.find(link => link.id === module)?.label}</p>
            {secondaryLinks.map(link => {
              const current = studyLinkActive(link.to, location.pathname, location.search, module);
              const icon = isValidElement(link.icon) ? cloneElement(link.icon as ReactElement<{ 'aria-hidden'?: boolean }>, { 'aria-hidden': true }) : link.icon;
              return <button type="button" key={link.to} className={current ? 'active' : undefined} aria-current={current ? 'page' : undefined} onClick={() => goFromMore(link.to)}>{icon}{link.label}</button>;
            })}
          </div>}
          <div className="mobile-more-links" role="group" aria-label="Workspace">
            {workspaceModules.filter(link => ['progress', 'settings'].includes(link.id)).map(link => (
              <button type="button" key={link.id} className={isCurrent(link.id) ? 'active' : undefined} aria-current={isCurrent(link.id) ? 'page' : undefined} onClick={() => { setMoreOpen(false); resumeModule(link.id); }}><link.Icon size={20} aria-hidden="true" />{link.label}</button>
            ))}
            <button type="button" className={accountRoute ? 'active' : undefined} aria-current={accountRoute ? 'page' : undefined} onClick={() => goFromMore('/settings/account')}><UserRound size={20} aria-hidden="true" />Account</button>
          </div>
        </div>
      </ModalFrame>
      {searchOpen && (
        <Suspense
          fallback={
            <ModalFrame open={searchOpen} onClose={() => setSearchOpen(false)} title="Search Fieldbook">
              <PanelLoadingState variant="list" message="Loading search…" />
            </ModalFrame>
          }
        >
          <CommandSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
        </Suspense>
      )}
      <ShellModalHost
        legalView={legalView}
        onCloseLegal={() => setLegalView(null)}
        draftRecoveryOpen={draftRecoveryOpen}
        onCloseDraftRecovery={() => setDraftRecoveryOpen(false)}
      />
      <ShellToastHost />
      {draftDiscardDialog}
      </TooltipProvider>
    </>
  );
}
