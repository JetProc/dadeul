import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { useSignOut } from '../api/auth';

/** Visiting `/sign-out` ends the session on this device and returns to sign-in. */
export function SignOutPage() {
  const { mutate, isSuccess, isError } = useSignOut();
  useEffect(() => mutate(), [mutate]);
  if (isSuccess || isError) return <Navigate to="/sign-in" replace />;
  return null;
}
