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

/** Directory review exception: portal synthetic session AND its designated room only. */
export function isDirectoryReviewException(
  auth: { userId: string; reviewPortal?: 'claude' | 'chatgpt' },
  roomId: string | undefined,
): boolean {
  if (!auth.reviewPortal || !roomId) return false;
  const account = reviewAccounts().find((candidate) => candidate.portal === auth.reviewPortal);
  return Boolean(
    account &&
      account.userId &&
      account.userId === auth.userId &&
      account.roomId &&
      account.roomId === roomId,
  );
}
