import { SelectField } from './SelectField';
import { House, Library, PencilLine, RotateCcw, ChartNoAxesCombined, NotebookTabs, CircleUserRound, Mic2, Settings2 } from 'lucide-react';
export { DateField } from './DateField';

export function FilterMenu({ id, label, value, options, onChange, disabled }: {
  id?: string; label:string; value:string; options:{value:string;label:string;disabled?:boolean}[];
  onChange:(value:string)=>void; disabled?:boolean;
}) {
  // A value from the URL that is not an option still names itself instead of leaving a blank trigger.
  const unknown = value != null && value !== '' && !options.some(option => option.value === value);
  const choices = unknown ? [...options, { value, label: `${label}: ${value}`, disabled: true }] : options;
  return <div className="filter-menu"><SelectField id={id} aria-label={label} value={value} options={choices} onValueChange={onChange} disabled={disabled}/></div>;
}

export function Empty({
  message,
  label,
  onAction,
}: {
  message: string;
  label?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty">
      <p>{message}</p>
      {label && onAction ? (
        <button type="button" className="btn line" onClick={onAction}>
          {label}
        </button>
      ) : null}
    </div>
  );
}

export { Toast } from './Toast';

export const NavIcons = {
  today: <House size={18} aria-hidden="true" />,
  questions: <Library size={18} aria-hidden="true" />,
  write: <PencilLine size={18} aria-hidden="true" />,
  speaking: <Mic2 size={18} aria-hidden="true" />,
  settings: <Settings2 size={18} aria-hidden="true" />,
  review: <RotateCcw size={18} aria-hidden="true" />,
  vocabulary: <NotebookTabs size={18} aria-hidden="true" />,
  progress: <ChartNoAxesCombined size={18} aria-hidden="true" />,
  stories: <NotebookTabs size={18} aria-hidden="true" />,
  account: <CircleUserRound size={18} aria-hidden="true" />,
};
