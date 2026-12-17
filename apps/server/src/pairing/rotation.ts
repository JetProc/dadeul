import type { Prisma } from '../generated/prisma/client.js';

/** Lock before reading token state again. Grant deletion also takes a conflicting row lock. */
export async function lockPairingGrant(tx: Prisma.TransactionClient, grantId: string) {
  const [grant] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM agent_grants WHERE id = ${grantId} FOR NO KEY UPDATE
  `;
  return grant !== undefined;
}

/** Must hold the grant lock. At most one pending pair exists for the entire grant. */
export async function confirmPairingRotation(
  tx: Prisma.TransactionClient,
  grantId: string,
  now: Date,
): Promise<void> {
  await tx.oAuthToken.updateMany({
    where: { grantId, pairingState: null, revokedAt: null },
    data: { revokedAt: now },
  });
  await tx.oAuthToken.updateMany({
    where: { grantId, pairingState: 'pending' },
    data: { pairingState: null },
  });
}
