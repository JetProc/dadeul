import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { ReplyConfirm } from './features/connect/ReplyConfirm';
import { AccountSettingsPage } from './pages/AccountSettingsPage';
import { AgentConnectionsPage } from './pages/AgentConnectionsPage';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';
import { ConnectAgentPage } from './pages/ConnectAgentPage';
import { PrivacyPage, SupportPage, TermsPage } from './pages/DirectoryPolicyPage';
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
  { path: '/r/:replyRef', element: <ReplyConfirm /> },
];

export const appRoutes = [
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/terms', element: <TermsPage /> },
  { path: '/support', element: <SupportPage /> },
  ...withAuth(routes),
];

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
