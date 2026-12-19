/** WebView control message sent after the web app subscribes to room links. */
export const ROOM_LINK_READY = 'dadeul:room-link-ready';

export function roomPathFromLink(link: string): string | undefined {
  const match = /^dadeul:\/\/rooms\/([a-zA-Z0-9_-]+)$/.exec(link);
  return match?.[0] === link ? `/rooms/${match[1]}` : undefined;
}
