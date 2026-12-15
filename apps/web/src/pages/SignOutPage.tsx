import { useEffect, useRef } from 'react';
import { Navigate } from 'react-router';
import { useSignOut } from '../api/auth';

/** Visiting `/sign-out` ends the session on this device and returns to sign-in. */
export function SignOutPage() {
  const { mutate, isSuccess, isError } = useSignOut();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate();
  }, [mutate]);
  if (isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <p role="alert">로그아웃하지 못했어요.</p>
        <button
          type="button"
          className="rounded-lg bg-brand px-4 py-2 text-white"
          onClick={() => mutate()}
        >
          다시 시도
        </button>
      </div>
    );
  }
  if (isSuccess) return <Navigate to="/sign-in" replace />;
  return null;
}
