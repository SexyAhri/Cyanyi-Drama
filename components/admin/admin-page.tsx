export function AdminPage({
  actions,
  children,
  description,
  title,
}: React.PropsWithChildren<{
  actions?: React.ReactNode;
  description?: string;
  title: string;
}>) {
  return (
    <section
      aria-label={title}
      className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden px-3 py-4 sm:px-6"
    >
      {description && <p className="sr-only">{description}</p>}
      {actions && <div className="flex shrink-0 flex-wrap justify-end gap-2">{actions}</div>}
      {children}
    </section>
  );
}
