import type { ReactNode } from 'react';
export function PublicCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col">
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-[max(env(safe-area-inset-top),20px)] pb-[max(env(safe-area-inset-bottom),24px)]">
        <h1 className="text-headline font-semibold break-keep [overflow-wrap:anywhere] text-ink">
          {title}
        </h1>
        <section className="felt-surface flex w-full [overflow-wrap:anywhere] flex-col gap-4 rounded-card border border-line p-4">
          {children}
        </section>
      </main>
    </div>
  );
}
