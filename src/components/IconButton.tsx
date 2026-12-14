import * as Tooltip from '@radix-ui/react-tooltip';
import { Fragment, cloneElement, createContext, isValidElement, useContext, type ButtonHTMLAttributes, type ReactNode } from 'react';

const TooltipProviderPresent = createContext(false);

export function TooltipProvider({ delayDuration = 350, children }: { delayDuration?: number; children: ReactNode }) {
  const present = useContext(TooltipProviderPresent);
  if (present) return <>{children}</>;
  return (
    <TooltipProviderPresent.Provider value={true}>
      <Tooltip.Provider delayDuration={delayDuration}>{children}</Tooltip.Provider>
    </TooltipProviderPresent.Provider>
  );
}

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  const hasProvider = useContext(TooltipProviderPresent);
  const icon =
    isValidElement<{ 'aria-hidden'?: boolean | 'true' | 'false'; 'aria-label'?: string; role?: string }>(children) &&
    children.type !== Fragment &&
    !children.props['aria-label'] &&
    children.props.role !== 'img' &&
    children.props['aria-hidden'] === undefined
      ? cloneElement(children, { 'aria-hidden': true })
      : children;
  const content = (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" aria-label={label} className={`icon-button ${className}`} {...props}>{icon}</button>
      </Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="tooltip" sideOffset={6}>{label}<Tooltip.Arrow /></Tooltip.Content></Tooltip.Portal>
    </Tooltip.Root>
  );
  return hasProvider ? content : <TooltipProvider delayDuration={350}>{content}</TooltipProvider>;
}
