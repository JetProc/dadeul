import { useEffect, useRef } from 'react';
import { isRouteErrorResponse, Link, Outlet, useLocation, useRouteError } from 'react-router';

const APP_NAME = '다들';

/** Sets the browser tab and screen-reader page title: "채팅 – 다들". */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} – ${APP_NAME}` : APP_NAME;
  }, [title]);
}

/**
 * After an in-app page change, move focus to the new page's heading so screen readers announce
 * the new screen instead of staying on the link that was pressed (WCAG 2.4.3). Waits briefly for
 * headings that render after data loads. The first page load keeps the browser's own focus.
 */
function useFocusPageHeading() {
  const { pathname } = useLocation();
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each route change by design.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const focus = () => {
      const heading = document.querySelector<HTMLElement>('main h1, h1');
      if (!heading) {
        if (tries++ < 20) timer = setTimeout(focus, 50);
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    };
    focus();
    return () => clearTimeout(timer);
  }, [pathname]);
}

export function RootLayout() {
  useFocusPageHeading();
  return <Outlet />;
}

function Fallback({ title, body }: { title: string; body: string }) {
  usePageTitle(title);
  return (
    <main className="felt-screen mx-auto flex min-h-full w-full max-w-[640px] flex-col justify-center gap-4 px-6 py-10">
      <div role="alert" className="flex flex-col gap-2">
        <h1 className="text-xl leading-tight font-bold break-keep text-ink">{title}</h1>
        <p className="text-base leading-relaxed break-keep text-sub">{body}</p>
      </div>
      <Link
        to="/"
        replace
        className="felt-brand felt-press inline-flex w-full items-center justify-center bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
      >
        처음 화면으로
      </Link>
    </main>
  );
}

export function NotFoundPage() {
  return <Fallback title="페이지를 찾을 수 없어요" body="주소가 바뀌었거나 없어진 화면이에요." />;
}

/** Replaces React Router's developer error screen. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <Fallback
      title="화면을 열지 못했어요"
      body="잠시 후 다시 시도해 주세요. 계속되면 처음 화면에서 다시 들어와 주세요."
    />
  );
}
