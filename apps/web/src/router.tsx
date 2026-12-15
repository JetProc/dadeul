import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { ChatListPage } from './pages/ChatListPage';

export const routes = [{ path: '/', element: <ChatListPage /> }];

export const appRoutes = withAuth(routes);

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
