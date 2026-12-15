import { createBrowserRouter } from 'react-router';
import { ChatListPage } from './pages/ChatListPage';

export const routes = [{ path: '/', element: <ChatListPage /> }];

export function createRouter() {
  return createBrowserRouter(routes);
}
