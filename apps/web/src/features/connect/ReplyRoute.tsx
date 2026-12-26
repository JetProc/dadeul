import { useEffect, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { rememberReplyIntent } from '../../api/agents';
import { useMe } from '../../api/auth';
import { Notice } from '../../components/Notice';
import { PublicCard } from '../../components/PublicCard';
import { usePageTitle } from '../../pages/RootLayout';
import { ReplyConfirm } from './ReplyConfirm';

/**
 * Public reply-link gate. A signed-out owner stores the reply reference server-side behind an
 * opaque HttpOnly cookie and continues to sign-in with only `/r` as the internal return path;
 * the reference never appears in the login query, social auth nextPath or browser storage.
 */
export function ReplyRoute() {
  usePageTitle('답장 확인');
  const params = useParams();
  const replyRef = params.replyRef ?? params.reply_ref;
  const { data: me, isPending, isError, refetch, isFetching } = useMe();
  const navigate = useNavigate();
  const stored = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (me === undefined || me?.displayName) return;
    let active = true;
    const go = async () => {
      if (replyRef) {
        // Share the request across effect replays, but never redirect after leaving the card.
        stored.current ??= rememberReplyIntent(replyRef);
        try {
          await stored.current;
        } catch {
          // Continue to sign-in; the owner can reopen the link or use 고급 연결 if storage failed.
        }
      }
      if (active) navigate('/sign-in?next=%2Fr', { replace: true });
    };
    void go();
    return () => {
      active = false;
    };
  }, [me, replyRef, navigate]);

  if (isPending)
    return (
      <PublicCard title="답장 확인" standaloneBackTo="/">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </PublicCard>
    );
  if (me === undefined && isError) {
    return (
      <PublicCard title="답장 확인" standaloneBackTo="/">
        <Notice
          role="alert"
          title="로그인 상태를 확인하지 못했어요"
          body="네트워크를 확인한 뒤 다시 시도해 주세요."
          action={{
            label: isFetching ? '확인하는 중' : '다시 시도',
            onClick: () => void refetch(),
          }}
        />
      </PublicCard>
    );
  }
  if (me?.displayName) return <ReplyConfirm replyRef={replyRef} />;
  if (me?.displayName === null && !replyRef) return <Navigate to="/sign-in?next=%2Fr" replace />;
  return (
    <PublicCard title="답장 확인" standaloneBackTo="/">
      <Notice loading title="로그인으로 이동하는 중이에요" />
    </PublicCard>
  );
}
