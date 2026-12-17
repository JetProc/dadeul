import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { AccountSettingsPage } from './pages/AccountSettingsPage';
import { AgentConnectionsPage } from './pages/AgentConnectionsPage';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';
import { ConnectAgentPage } from './pages/ConnectAgentPage';
import { RoomLayout } from './pages/RoomLayout';
import { RoomPrivacySettingsPage } from './pages/RoomPrivacySettingsPage';

export const chatRoutes = [
  { path: '/', element: <ChatListPage /> },
  { path: '/rooms/:roomId', element: <ChatRoomPage /> },
];

export const routes = [
  { path: '/rooms/:roomId/privacy', element: <RoomPrivacySettingsPage /> },
  { element: <RoomLayout />, children: chatRoutes },
  { path: '/connect-agent', element: <ConnectAgentPage /> },
  { path: '/settings/account', element: <AccountSettingsPage /> },
  { path: '/settings/agents', element: <AgentConnectionsPage /> },
];

export const appRoutes = withAuth(routes);

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
