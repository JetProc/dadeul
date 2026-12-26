import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, apiFetch } from '../../api/http';
import { ActionSheet } from '../../components/ActionSheet';
import { FeltSegment } from '../../components/FeltControls';
import { Icon } from '../../components/Icon';
import { type AnswerBasis, usedText, withheldText } from './answer-basis';
import {
  type DisclosureItem,
  type DisclosureLevels,
  disclosureField,
  editedLevels,
  levelLabel,
  levelRank,
  type Privacy,
  privacyKey,
  privacyPath,
} from './fields';
import { pendingText, useDisclosurePreview } from './use-disclosure-preview';

/** Under the owner's own AI answer, for the owner only (spec 051 US2). */
export function AnswerBasisLine({
  roomId,
  text,
  basis,
  readOnly,
}: {
  roomId: string;
  text: string;
  basis: AnswerBasis;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="felt-press mt-1.5 flex min-h-12 w-full max-w-[420px] items-center gap-2 rounded-action border border-line bg-surface py-1.5 pr-2 pl-3 text-left text-footnote text-sub hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
      >
        <Icon name="lock" size={14} />
        <span className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">
          <b className="font-semibold text-ink">{usedText(basis.used)}</b>
          {basis.used.length > 1 ? '의 공개 설정으로 답했어요' : ' 설정으로 답했어요'}
        </span>
        <Icon name="chevron-right" size={18} />
      </button>
      {open ? (
        <AnswerBasisSheet
          roomId={roomId}
          text={text}
          basis={basis}
          readOnly={readOnly}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function AnswerBasisSheet({
  roomId,
  text,
  basis,
  readOnly,
  onClose,
}: {
  roomId: string;
  text: string;
  basis: AnswerBasis;
  readOnly: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const queryKey = privacyKey(roomId);
  const privacy = useQuery({
    queryKey,
    queryFn: () => apiFetch<Privacy>(privacyPath(roomId)),
    gcTime: 0,
    retry: false,
  });
  const preview = useDisclosurePreview(roomId);
  const [draft, setDraft] = useState<{ initial: DisclosureLevels; chosen: DisclosureLevels }>();
  const saved = draft?.initial ?? privacy.data?.levels;
  const chosen = draft?.chosen ?? {};
  const edits = saved && editedLevels(saved, chosen, false);
  const save = useMutation({
    mutationFn: (body: NonNullable<typeof edits>) =>
      apiFetch<Privacy>(privacyPath(roomId), { method: 'POST', body }),
    onSuccess: async (data) => {
      client.setQueryData(queryKey, data);
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: [...queryKey, 'preview'] });
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setDraft(undefined);
        await client.resetQueries({ queryKey });
      }
    },
  });
  const levelOf = (item: DisclosureItem) => chosen[item] ?? saved?.[item] ?? 'none';
  const blocked =
    readOnly &&
    basis.used.some(({ item }) => levelRank(item, levelOf(item)) > levelRank(item, saved?.[item]));
  const withheld = withheldText(basis.withheld);
  // Only the list question names food; the yes-or-no rule always leaves the list out.
  const listed =
    basis.used.some(({ item }) => item === 'food') && !basis.withheld.includes('food_list');
  const waiting = basis.used.some(
    ({ item }) => preview.data?.items[item]?.[levelOf(item)]?.pending,
  );

  return (
    <ActionSheet
      title="내 AI가 이렇게 답했어요"
      focusTitle
      busy={save.isPending}
      onDismiss={onClose}
    >
      <p className="-mt-3 mb-3 flex items-center gap-1.5 text-footnote text-sub-chip">
        <Icon name="lock" size={14} />
        나에게만 보여요
      </p>
      <dl className="flex flex-col gap-2 text-sm break-keep [overflow-wrap:anywhere]">
        <div className="rounded-xl bg-brand-soft px-3.5 py-3">
          <dt className="text-meta font-semibold text-brand-ink">전한 내용</dt>
          <dd className="mt-0.5 whitespace-pre-wrap font-semibold text-ink">{text}</dd>
        </div>
        {withheld ? (
          <div className="rounded-xl bg-guard-soft px-3.5 py-3 text-guard-chip">
            <dt className="text-meta font-semibold">전하지 않은 항목</dt>
            <dd className="mt-0.5">{withheld}</dd>
          </div>
        ) : null}
        <div className="rounded-xl bg-ai-surface px-3.5 py-3">
          <dt className="text-meta font-semibold text-sub">
            {basis.made_by === 'rule' ? '답할 때 쓴 정보' : 'AI가 볼 수 있던 정보'}
          </dt>
          <dd className="mt-0.5 text-ink">
            <ul>
              {basis.used.map(({ item, level }) => (
                <li key={item}>
                  {disclosureField(item).label}, {levelLabel(item, level)}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-footnote text-sub-chip">
              {basis.made_by === 'model'
                ? '이 중 어떤 정보가 문장에 쓰였는지는 알 수 없어요.'
                : listed
                  ? '공개한 못 먹는 음식을 전했어요.'
                  : '되는지 안 되는지만 계산해서 전했어요.'}
            </p>
          </dd>
        </div>
      </dl>

      <form
        aria-label="다음 답의 공개 설정"
        className="mt-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!edits || blocked || save.isPending) return;
          save.mutate(edits);
        }}
      >
        <h3 className="text-base font-semibold text-ink">다음 답부터 공개할 정보</h3>
        {saved ? (
          <fieldset disabled={save.isPending} className="min-w-0 divide-y divide-line">
            <legend className="sr-only">항목별 공개 단계</legend>
            {basis.used.map(({ item, level }) => {
              const { label, options } = disclosureField(item);
              const pending = preview.data?.items[item]?.[levelOf(item)]?.pending;
              return (
                <fieldset key={item} className="min-w-0 py-3">
                  <legend className="float-left w-full pb-2 text-sm font-semibold text-ink">
                    {label}
                  </legend>
                  <div className="felt-segmented clear-both">
                    {Object.entries(options).map(([value, name]) => (
                      <FeltSegment
                        key={value}
                        name={`basis-${item}`}
                        value={value}
                        label={name}
                        checked={levelOf(item) === value}
                        onChange={() => {
                          save.reset();
                          setDraft({ initial: saved, chosen: { ...chosen, [item]: value } });
                        }}
                      />
                    ))}
                  </div>
                  {level !== (saved[item] ?? 'none') ? (
                    <p className="mt-1.5 text-footnote text-sub-chip">
                      답할 때는 ‘{levelLabel(item, level)}’, 지금은 ‘{levelLabel(item, saved[item])}
                      ’이에요.
                    </p>
                  ) : null}
                  {pending ? (
                    <p className="mt-1.5 text-footnote text-sub-chip">{pendingText[pending]}</p>
                  ) : null}
                </fieldset>
              );
            })}
          </fieldset>
        ) : privacy.isError ? (
          <div
            role="alert"
            className="my-3 flex flex-wrap items-center gap-2 text-sm text-brand-ink"
          >
            <span>지금 공개 설정을 불러오지 못했어요.</span>
            <button
              type="button"
              onClick={() => void privacy.refetch()}
              className="felt-control felt-press min-h-12 rounded-action bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill"
            >
              다시 시도
            </button>
          </div>
        ) : (
          <p role="status" className="my-3 text-sm text-sub-chip">
            지금 공개 설정을 불러오는 중이에요.
          </p>
        )}
        <p className="mb-3 text-footnote text-sub">
          이 방에만 적용돼요. 이미 보낸 답은 바뀌지 않아요.
        </p>
        {blocked ? (
          <p role="status" className="mb-3 text-footnote text-brand-ink">
            AI 연결이 끊겨 지금은 공개 범위를 좁히는 방향으로만 바꿀 수 있어요.
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" className="mb-3 text-footnote text-brand-ink">
            저장하지 못했어요. 다시 시도해 주세요.
          </p>
        ) : null}
        {save.isSuccess ? (
          <p role="status" className="mb-3 text-footnote font-semibold text-ink">
            {waiting ? '저장했어요.' : '저장했어요. 다음 답부터 적용돼요.'}
          </p>
        ) : null}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={save.isPending}
            onClick={onClose}
            className="felt-control felt-press min-h-12 flex-1 rounded-action bg-surface px-4 text-base font-semibold text-ink hover:bg-fill disabled:opacity-50"
          >
            닫기
          </button>
          <button
            type="submit"
            disabled={!edits || blocked || save.isPending}
            className="felt-brand felt-press min-h-12 flex-1 rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
          >
            저장
          </button>
        </div>
      </form>
    </ActionSheet>
  );
}
