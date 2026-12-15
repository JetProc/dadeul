import { Outlet, type RouteObject } from 'react-router';
import { RequireAuth } from './components/RequireAuth';
import { SignInPage } from './pages/SignInPage';
import { SignOutPage } from './pages/SignOutPage';

export function withAuth(children: RouteObject[]): RouteObject[] {
  return [
    { path: '/sign-in', element: <SignInPage /> },
    { path: '/sign-out', element: <SignOutPage /> },
    {
      element: (
        <RequireAuth>
          <Outlet />
        </RequireAuth>
      ),
      children,
    },
  ];
}
