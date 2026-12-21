import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { ReplyRoute } from './features/connect/ReplyRoute';
import { AccountSettingsPage } from './pages/AccountSettingsPage';
import { AgentChangePage } from './pages/AgentChangePage';
import { AgentConnectionsPage } from './pages/AgentConnectionsPage';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';
import { ConnectAgentPage } from './pages/ConnectAgentPage';
import { PrivacyPage, TermsPage } from './pages/DirectoryPolicyPage';
import { RoomLayout } from './pages/RoomLayout';
import { RoomPrivacySettingsPage } from './pages/RoomPrivacySettingsPage';
import { NotFoundPage, RootLayout, RouteErrorPage } from './pages/RootLayout';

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
  { path: '/settings/agents/change', element: <AgentChangePage /> },
];

export const appRoutes = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/r', element: <ReplyRoute /> },
      { path: '/r/:replyRef', element: <ReplyRoute /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      ...withAuth(routes),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
