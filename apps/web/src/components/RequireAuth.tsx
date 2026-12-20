import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useMe } from '../api/auth';
import { AiGateGuard, AiGateProvider } from '../features/gate';
import { Notice } from './Notice';

/**
 * Render children only for a signed-in user with a display name; otherwise go to sign-in.
 * When the server cannot be asked, say so and offer a retry instead of signing the user out.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data: me, isPending, isError, refetch, isFetching } = useMe();
  const location = useLocation();
  if (isPending)
    return (
      <div className="h-full">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </div>
    );
  if (me === undefined && isError) {
    return (
      <div className="h-full">
        <Notice
          role="alert"
          title="로그인 상태를 확인하지 못했어요"
          body="네트워크를 확인한 뒤 다시 시도해 주세요."
          action={{
            label: isFetching ? '확인하는 중' : '다시 시도',
            onClick: () => void refetch(),
          }}
        />
      </div>
    );
  }
  if (!me?.displayName) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?next=${next}`} replace />;
  }
  return (
    <AiGateProvider>
      <AiGateGuard>{children}</AiGateGuard>
    </AiGateProvider>
  );
}
