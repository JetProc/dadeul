export function reviewAccounts() {
  return [
    {
      portal: 'claude' as const,
      userId: process.env.REVIEW_USER_ID,
      roomId: process.env.REVIEW_ROOM_ID,
      hash: process.env.REVIEW_PASSWORD_HASH,
    },
    {
      portal: 'chatgpt' as const,
      userId: process.env.CHATGPT_REVIEW_USER_ID,
      roomId: process.env.CHATGPT_REVIEW_ROOM_ID,
      hash: process.env.CHATGPT_REVIEW_PASSWORD_HASH,
    },
  ];
}

export function isReviewer(userId: string) {
  return reviewAccounts().some((account) => account.userId === userId);
}

/**
 * Room IDs the signed-in directory-review portal session may use despite the personal AI gate.
 * Only a synthetic `reviewPortal` session for the configured portal + user gets its single
 * designated room; ordinary sessions and mismatched portals always get no exemptions.
 */
export function reviewExemptRoomIds(auth: {
  userId: string;
  reviewPortal?: 'claude' | 'chatgpt';
}): string[] {
  if (!auth.reviewPortal) return [];
  const account = reviewAccounts().find((candidate) => candidate.portal === auth.reviewPortal);
  if (!account?.userId || !account.roomId || account.userId !== auth.userId) return [];
  return [account.roomId];
}

/** Directory review exception: portal synthetic session AND its designated room only. */
export function isDirectoryReviewException(
  auth: { userId: string; reviewPortal?: 'claude' | 'chatgpt' },
  roomId: string | undefined,
): boolean {
  if (!auth.reviewPortal || !roomId) return false;
  const account = reviewAccounts().find((candidate) => candidate.portal === auth.reviewPortal);
  return Boolean(
    account?.userId &&
      account.userId === auth.userId &&
      account.roomId &&
      account.roomId === roomId,
  );
}
