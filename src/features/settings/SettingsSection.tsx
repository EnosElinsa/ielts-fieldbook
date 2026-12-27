import type { ReactNode } from 'react';

export function SettingsSection({ title, description, children }: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return <section className="settings-group" aria-label={title}>
    <header className="settings-group-heading">
      <h3>{title}</h3>
      {description && <p>{description}</p>}
    </header>
    {children}
  </section>;
}
