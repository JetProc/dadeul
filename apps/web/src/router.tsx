import { createBrowserRouter } from 'react-router';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';

export const routes = [
  { path: '/', element: <ChatListPage /> },
  { path: '/rooms/:roomId', element: <ChatRoomPage /> },
];

export function createRouter() {
  return createBrowserRouter(routes);
}
