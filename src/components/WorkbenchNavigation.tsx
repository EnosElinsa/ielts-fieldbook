import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { BookOpen, Check, ChevronDown, Download, LogOut, MessageSquare, Monitor, Moon, MoreHorizontal, Settings2, ShieldCheck, Sun, Upload } from 'lucide-react';
import { useTheme, type Theme } from '../context/ThemeContext';
import * as FieldbookModule from '../context/FieldbookContext';
import { useToast } from '../context/ToastContext';
import { AccountMark } from '../features/account/AccountMark';
import { signOut } from '../auth/AuthGate';
import { navigateWithPracticeGuard } from '../lib/practiceNavigation';
import { moduleFor, workspaceModules } from './workspaceNavigation';
import { preloadRoute } from '../routePreload';

export { CommandSearch, examAttemptTitle } from './CommandSearch';

type IconComponent = ComponentType<{ size?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>;

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function AccountMenu({ user, onImportBackup, onExportBackup, onLegal }: { user: { id?: string; email?: string; user_metadata?: { display_name?: string } } | null; onImportBackup: () => void; onExportBackup: () => void; onLegal: (view: string) => void }) {
  const { toast } = useToast();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const themeOptions: [Theme, IconComponent, string][] = [
    ['light', Sun, 'Light'],
    ['dark', Moon, 'Dark'],
    ['system', Monitor, 'System'],
  ];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="account-menu-trigger" aria-label="Account menu"><AccountMark user={user} size="nav" /><ChevronDown size={14} aria-hidden="true" /></DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" sideOffset={8} align="end">
        <DropdownMenu.Label className="dropdown-label">Your workspace</DropdownMenu.Label>
        <DropdownMenu.Item className="dropdown-item" onSelect={() => navigateWithPracticeGuard('/settings/account', () => navigate('/settings/account'))}><BookOpen size={16} aria-hidden="true" />Account</DropdownMenu.Item>
        <DropdownMenu.Item className="dropdown-item" onSelect={() => navigateWithPracticeGuard('/settings', () => navigate('/settings'))}><Settings2 size={16} aria-hidden="true" />Settings</DropdownMenu.Item>
        <DropdownMenu.Separator className="dropdown-separator" />
        <DropdownMenu.Label className="dropdown-label">Appearance</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={theme} onValueChange={(value) => setTheme(value as Theme)}>
          {themeOptions.map(([value, Icon, label]) => <DropdownMenu.RadioItem className="dropdown-item" key={value} value={value}><Icon size={16} aria-hidden="true" />{label}<DropdownMenu.ItemIndicator className="item-check"><Check size={15} aria-hidden="true" /></DropdownMenu.ItemIndicator></DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
        <DropdownMenu.Separator className="dropdown-separator" />
        <DropdownMenu.Item className="dropdown-item" onSelect={onExportBackup}><Download size={16} aria-hidden="true" />Export backup</DropdownMenu.Item>
        <DropdownMenu.Item className="dropdown-item" onSelect={onImportBackup}><Upload size={16} aria-hidden="true" />Import backup</DropdownMenu.Item>
        <DropdownMenu.Item className="dropdown-item" onSelect={() => onLegal('privacy')}><ShieldCheck size={16} aria-hidden="true" />Privacy & terms</DropdownMenu.Item>
        <DropdownMenu.Item className="dropdown-item" onSelect={() => onLegal('feedback')}><MessageSquare size={16} aria-hidden="true" />Send feedback</DropdownMenu.Item>
        <DropdownMenu.Separator className="dropdown-separator" />
        <DropdownMenu.Item className="dropdown-item" onSelect={() => navigateWithPracticeGuard('/sign-out', () => { void Promise.resolve(signOut(user?.id || null)).catch(() => toast('Could not sign out. Try again.')); })}><LogOut size={16} aria-hidden="true" />Sign out</DropdownMenu.Item>
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const MOBILE_LABELS: Record<string, string> = { vocabulary: 'Vocab' };

export function MobileNavigation({ onMore, onSelectModule }: { onMore: () => void; onSelectModule?: (id: string) => void }) {
  const fb = useCoreFieldbook();
  const [studyOpen, setStudyOpen] = useState(false);
  const selectingStudy = useRef(false);
  const studyTrigger = useRef<HTMLButtonElement>(null);
  const [pendingStudy, setPendingStudy] = useState<{ id: string; to: string } | null>(null);
  const { pathname, search } = useLocation();
  const activeModule = moduleFor(pathname, search, fb.activeSkill);
  const navigate = useNavigate();
  const select = (id: string, to: string) => {
    if (onSelectModule) { onSelectModule(id); return; }
    if (activeModule === id) return;
    navigateWithPracticeGuard(to, () => ['writing', 'speaking', 'reading', 'listening'].includes(id) ? fb.setSkill(id, to) : navigate(to));
  };
  const skills = ['listening', 'reading', 'writing', 'speaking'].map(id => workspaceModules.find(link => link.id === id)!);
  const activeSkill = skills.find(link => link.id === activeModule);
  useEffect(() => {
    if (studyOpen || !pendingStudy) return;
    setPendingStudy(null);
    // Restore a stable keyboard destination before a no-op, guard dialog or route can take focus.
    studyTrigger.current?.focus({ preventScroll: true });
    select(pendingStudy.id, pendingStudy.to);
  }, [studyOpen, pendingStudy]);
  const mainLink = (id: string) => {
    const { to, label, Icon } = workspaceModules.find(link => link.id === id)!;
    const preload = () => { void Promise.resolve(preloadRoute(to)).catch(() => {}); };
    return <Link key={id} to={to} aria-current={activeModule === id ? 'page' : undefined} className={activeModule === id ? 'active' : undefined} aria-label={label} data-practice-navigation onMouseEnter={preload} onFocus={preload} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); select(id, to); }}><Icon size={20} aria-hidden="true"/><span>{MOBILE_LABELS[id] || label}</span></Link>;
  };
  return <nav className="mobile-navigation" aria-label="Main navigation">
    {mainLink('today')}{mainLink('planning')}
    <DropdownMenu.Root open={studyOpen} onOpenChange={open => { if (open) selectingStudy.current = false; setStudyOpen(open); }}>
      <DropdownMenu.Trigger ref={studyTrigger} type="button" className={activeSkill ? 'active' : undefined} aria-current={activeSkill ? 'page' : undefined} aria-label={activeSkill ? `Practice: ${activeSkill.label}` : 'Practice'}><BookOpen size={20} aria-hidden="true"/><span>Practice</span></DropdownMenu.Trigger>
      {studyOpen && <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content mobile-study-menu" side="top" align="center" sideOffset={12} collisionPadding={12} onCloseAutoFocus={event => { if (selectingStudy.current) event.preventDefault(); }}>
        {skills.map(({id,to,label,Icon}) => <DropdownMenu.Item key={id} className="dropdown-item" aria-current={activeModule === id ? 'page' : undefined} onSelect={() => { selectingStudy.current = true; setStudyOpen(false); setPendingStudy({id,to}); }}><Icon size={18} aria-hidden="true"/>{label}{activeModule === id && <Check className="item-check" size={16} aria-hidden="true"/>}</DropdownMenu.Item>)}
      </DropdownMenu.Content></DropdownMenu.Portal>}
    </DropdownMenu.Root>
    {mainLink('vocabulary')}
    <button type="button" className={['progress', 'settings', 'account'].includes(activeModule) ? 'active' : undefined} aria-current={['progress', 'settings', 'account'].includes(activeModule) ? 'page' : undefined} onClick={onMore}><MoreHorizontal size={20} aria-hidden="true"/><span>More</span></button>
  </nav>;
}
