import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';
import { RoomLayout } from './pages/RoomLayout';

export const chatRoutes = [
  { path: '/', element: <ChatListPage /> },
  { path: '/rooms/:roomId', element: <ChatRoomPage /> },
];

export const routes = [{ element: <RoomLayout />, children: chatRoutes }];

export const appRoutes = withAuth(routes);

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
