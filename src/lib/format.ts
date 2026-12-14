export const chartLabels: Record<string, string> = {
  折线图: 'Line graph',
  柱状图: 'Bar chart',
  饼状图: 'Pie chart',
  表格: 'Table',
  地图: 'Map',
  流程图: 'Process',
  混合图: 'Mixed charts',
  '文化/生活类': 'Culture and lifestyle',
  社会类: 'Society',
  教育类: 'Education',
  环境类: 'Environment',
  技术类: 'Technology',
  政府类: 'Government',
};

export function displayName(value: unknown): string {
  return Object.keys(chartLabels)
    .sort((a, b) => b.length - a.length)
    .reduce((text, key) => text.split(key).join(chartLabels[key]), String(value || ''));
}

export function formatLabel(value: unknown): string {
  const key = String(value || '');
  return chartLabels[key] || key || 'Question';
}

export function formatDate(value: Date | string | number, withTime?: boolean): string {
  return new Date(value).toLocaleString(
    'en-GB',
    withTime
      ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' },
  );
}

export function formatDateTime(value: Date | string | number): string {
  return formatDate(value, true);
}

export function formatCount(n: unknown): string {
  return Number(n || 0).toLocaleString('en-US');
}

export function plural(n: unknown, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${Number(n) === 1 ? one : many}`;
}

export function formatAccountDate(value: Date | string | number | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return formatDate(value);
}

export function dayLabel(value: Date | string | number): string {
  return new Date(value).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', weekday: 'short' });
}

export function formatDateKey(key: unknown, today = new Date()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ''))) return String(key || '');
  const date = new Date(`${key}T00:00:00`);
  const [year, month, day] = String(key).split('-').map(Number);
  if (date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day) return String(key);
  return `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${date.getFullYear() === today.getFullYear() ? '' : ` ${date.getFullYear()}`}`;
}

export function formatClock(total: unknown): string {
  const value = Math.max(0, Number(total) || 0);
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

export function safeSource(value: unknown): string {
  try {
    const url = new URL(String(value || ''));
    return /^https?:$/.test(url.protocol) ? url.href : '#';
  } catch {
    return '#';
  }
}

export function safeImage(value: unknown): string {
  const text = String(value || '');
  if (/^(question-assets|sample\/assets)\/[A-Za-z0-9._-]+$/.test(text)) return `/${text}`;
  try {
    const url = new URL(text);
    const allowedHost = url.hostname === '127.0.0.1' || url.hostname.endsWith('.supabase.co');
    const publicAsset = url.pathname.startsWith('/storage/v1/object/public/question-assets/');
    if (allowedHost && publicAsset && /^https?:$/.test(url.protocol)) return url.href;
  } catch {
    /* relative paths are handled above */
  }
  return '';
}

export function sessionSkill(session?: { skill?: string } | null): 'speaking' | 'writing' {
  return session && session.skill === 'speaking' ? 'speaking' : 'writing';
}

export function typeName(item?: { skill?: string; part?: string | number; type?: string | number } | null): string {
  if (sessionSkill(item) === 'speaking') return `Part ${item?.part || item?.type || ''}`.trim();
  return String(item && item.type) === '1' ? 'Task 1' : 'Task 2';
}

export function attemptLabel(session?: { skill?: string; attemptKind?: string } | null): string {
  if (sessionSkill(session) === 'speaking') return session?.attemptKind === 'rewrite' ? 'Retake' : 'Spoken';
  return session?.attemptKind === 'rewrite' ? 'Rewrite' : 'First draft';
}

export function vocabularyItemSkill(item?: { skill?: string } | null): 'speaking' | 'writing' {
  return item && item.skill === 'speaking' ? 'speaking' : 'writing';
}

export function speakingKinds(): string[] {
  return ['speaking-p1', 'speaking-p2', 'speaking-p3', 'stories', 'speaking-mock'];
}

export function planPillClass(kind?: string): 'blue' | 'red' | 'green' {
  if (kind === '1' || kind === 'speaking-p1') return 'blue';
  if (kind === '2' || kind === 'speaking-p2') return 'red';
  return 'green';
}

export const vocabularyLabels: Record<string, string> = { word: 'Word', phrase: 'Phrase', sentence: 'Pattern' };
export const vocabularyStatusLabels: Record<string, string> = { new: 'New', learning: 'Learning', mastered: 'Known' };

const COVERAGE_LABELS: Record<string, string> = {
  unseen: 'Not seen',
  prepared: 'Has a story',
  practiced: 'Practised',
  assessed: 'Marked',
};

const COVERAGE_CLASSES: Record<string, string> = {
  unseen: '',
  prepared: 'blue',
  practiced: 'green',
  assessed: 'green',
};

export function coverageLabel(status: string): string {
  return COVERAGE_LABELS[status] || status;
}

export function coverageClass(status: string): string {
  return COVERAGE_CLASSES[status] || '';
}

export function markdownLines(text: string): string[] {
  return String(text || '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/^\s*\d+\.\s+/gm, '• ')
    .split('\n');
}
