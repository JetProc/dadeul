export function reviewAccounts() {
  return [
    {
      userId: process.env.REVIEW_USER_ID,
      roomId: process.env.REVIEW_ROOM_ID,
      hash: process.env.REVIEW_PASSWORD_HASH,
    },
    {
      userId: process.env.CHATGPT_REVIEW_USER_ID,
      roomId: process.env.CHATGPT_REVIEW_ROOM_ID,
      hash: process.env.CHATGPT_REVIEW_PASSWORD_HASH,
    },
  ];
}

export function isReviewer(userId: string) {
  return reviewAccounts().some((account) => account.userId === userId);
}
