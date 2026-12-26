import { useEffect, useRef } from 'react';
import { Navigate } from 'react-router';
import { useSignOut } from '../api/auth';
import { Notice } from '../components/Notice';
import { usePageTitle } from './RootLayout';

/** Visiting `/sign-out` ends the session on this device and returns to sign-in. */
export function SignOutPage() {
  usePageTitle('로그아웃');
  const { mutate, isSuccess, isError } = useSignOut();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate();
  }, [mutate]);
  if (isError) {
    return (
      <div className="h-full">
        <Notice
          role="alert"
          title="로그아웃하지 못했어요."
          link={
            window.matchMedia?.('(display-mode: standalone)').matches
              ? { label: '처음 화면으로', to: '/' }
              : undefined
          }
          action={{ label: '다시 시도', onClick: () => mutate() }}
        />
      </div>
    );
  }
  if (isSuccess) return <Navigate to="/sign-in" replace />;
  return (
    <div className="h-full">
      <Notice loading title="로그아웃하는 중이에요" />
    </div>
  );
}
