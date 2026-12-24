import { createBrowserRouter } from 'react-router';
import { withAuth } from './auth-routes';
import { ReplyRoute } from './features/connect/ReplyRoute';
import { AccountSettingsPage } from './pages/AccountSettingsPage';
import { AgentChangePage } from './pages/AgentChangePage';
import { AgentConnectionsPage } from './pages/AgentConnectionsPage';
import { ChatListPage } from './pages/ChatListPage';
import { ChatRoomPage } from './pages/ChatRoomPage';
import { ConnectAgentPage } from './pages/ConnectAgentPage';
import { PrivacyPage, SupportPage, TermsPage } from './pages/DirectoryPolicyPage';
import { InvitePage } from './pages/InvitePage';
import { MemoryBookPage, MemoryCategoryPage, MemoryQueuePage } from './pages/MemoryBookPage';
import { ReviewPage } from './pages/ReviewPage';
import { RoomLayout } from './pages/RoomLayout';
import { RoomPrivacySettingsPage } from './pages/RoomPrivacySettingsPage';
import { NotFoundPage, RootLayout, RouteErrorPage } from './pages/RootLayout';
import { SituationCardPage } from './pages/SituationCardPage';

export const chatRoutes = [
  { path: '/', element: <ChatListPage /> },
  { path: '/rooms/:roomId', element: <ChatRoomPage /> },
];

export const routes = [
  { path: '/rooms/:roomId/situation-card', element: <SituationCardPage /> },
  { path: '/rooms/:roomId/privacy', element: <RoomPrivacySettingsPage /> },
  { element: <RoomLayout />, children: chatRoutes },
  { path: '/connect-agent', element: <ConnectAgentPage /> },
  { path: '/settings/account', element: <AccountSettingsPage /> },
  { path: '/settings/agents', element: <MemoryBookPage /> },
  { path: '/settings/agents/connect', element: <AgentConnectionsPage /> },
  { path: '/settings/agents/change', element: <AgentChangePage /> },
  { path: '/settings/agents/memory/:category', element: <MemoryCategoryPage /> },
  { path: '/settings/agents/queue', element: <MemoryQueuePage /> },
  { path: '/settings/agents/review', element: <ReviewPage /> },
];

export const appRoutes = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/invite', element: <InvitePage /> },
      { path: '/invite/:code', element: <InvitePage /> },
      { path: '/r', element: <ReplyRoute /> },
      { path: '/r/:replyRef', element: <ReplyRoute /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      { path: '/support', element: <SupportPage /> },
      ...withAuth(routes),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createRouter() {
  return createBrowserRouter(appRoutes);
}
