import { createBrowserRouter } from 'react-router';
import { RequireAuth } from './components/RequireAuth';
import { ChatListPage } from './pages/ChatListPage';
import { SignInPage } from './pages/SignInPage';
import { SignOutPage } from './pages/SignOutPage';

export const routes = [
  { path: '/sign-in', element: <SignInPage /> },
  { path: '/sign-out', element: <SignOutPage /> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <ChatListPage />
      </RequireAuth>
    ),
  },
];

export function createRouter() {
  return createBrowserRouter(routes);
}
