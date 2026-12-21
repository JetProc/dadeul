import { AiProfile } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { AgentConnection } from '../api/agents';
import { apiFetch } from '../api/http';
import { AiAvatar, AiBadge, colors, icons, names } from './AiAvatar';
import { FeltColorSwatch, FeltInput, FeltToast } from './FeltControls';
export function ProfileEditor({
  connection: c,
  refresh,
}: {
  connection: AgentConnection;
  refresh: () => Promise<unknown>;
}) {
  const nameId = useId();
  const [step, setStep] = useState(c.profile ? 0 : 1);
  const [profile, set] = useState(c.profile ?? { name: '', color: 0, face: 0 });
  const [saving, busy] = useState(false),
    [failed, fail] = useState(false);
  const client = useQueryClient();
  const valid = AiProfile.safeParse(profile);
  async function save() {
    if (!valid.success || saving) return;
    busy(true);
    fail(false);
    try {
      await apiFetch(`/agent-connections/${encodeURIComponent(c.id)}/profile`, {
        method: 'PUT',
        body: valid.data,
      });
      await refresh();
      await client.invalidateQueries({ queryKey: ['chat'] });
      setStep(0);
    } catch {
      fail(true);
    } finally {
      busy(false);
    }
  }
  if (!step)
    return (
      <div className="flex items-center gap-3">
        <AiAvatar profile={profile} size={44} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <strong className="min-w-0 text-base font-semibold break-all text-ink">
            {profile.name}
          </strong>
          <AiBadge />
        </div>
        <button
          type="button"
          className="felt-control felt-press felt-compact ml-auto inline-flex shrink-0 items-center justify-center border border-ai-line px-4 text-sm font-semibold text-brand-ink"
          onClick={() => setStep(1)}
        >
          프로필 수정
        </button>
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-meta font-semibold text-brand tabular-nums">
        <span>연동 완료</span>
        <span className="room-tag room-tag-ai">
          <span className="sr-only">단계 </span>
          {step} / 3
        </span>
      </p>
      <h2 className="font-title text-title font-bold break-keep text-ink">
        {['', '연동한 AI의 프로필 만들기', '어떤 이름으로 부를까요?', '이 모습으로 보여요'][step]}
      </h2>
      <p className="text-sm leading-relaxed text-sub-chip break-keep">
        이미 쓰던 AI가 다들에서 어떻게 보일지 정해요. 연결은 그대로 유지돼요.
      </p>
      <div className="flex justify-center">
        <AiAvatar profile={profile} size={108} />
      </div>
      {step === 1 &&
        (['color', 'face'] as const).map((key) => (
          <fieldset key={key}>
            <legend className="text-sm font-semibold">{key === 'color' ? '배경색' : '표정'}</legend>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {(key === 'color' ? names : icons).map((label, j) =>
                key === 'color' ? (
                  <div key={label} className="flex min-h-12 items-center justify-center">
                    <FeltColorSwatch
                      color={colors[j] ?? colors[0] ?? '#B52462'}
                      label={label}
                      selected={profile[key] === j}
                      onClick={() => set({ ...profile, [key]: j })}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    key={label}
                    aria-label={label}
                    aria-pressed={profile[key] === j}
                    className="felt-control felt-press flex min-h-12 items-center justify-center rounded-md border border-line aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:ring-2 aria-pressed:ring-brand-ink"
                    onClick={() => set({ ...profile, [key]: j })}
                  >
                    <AiAvatar profile={{ color: profile.color, face: j }} size={40} />
                  </button>
                ),
              )}
            </div>
          </fieldset>
        ))}
      {step === 2 && (
        <label htmlFor={nameId} className="block text-sm">
          다들에서 쓸 이름
          <FeltInput
            id={nameId}
            value={profile.name}
            maxLength={20}
            onChange={(e) => set({ ...profile, name: e.target.value })}
            className="mt-2"
          />
          <small className="text-meta text-sub-chip">1~20자, @ 제외</small>
        </label>
      )}
      {step === 3 && (
        <div className="felt-control felt-card flex items-center gap-2 rounded-card border border-ai-line p-3">
          <AiAvatar profile={profile} />
          <strong className="break-all">{profile.name}</strong>
          <small className="text-meta text-sub-chip">내 AI</small>
        </div>
      )}
      {failed && (
        <FeltToast role="alert" tone="alert">
          저장하지 못했어요. 연결을 확인해 주세요.
        </FeltToast>
      )}
      <div className="flex gap-3">
        {step > 1 && (
          <button
            type="button"
            disabled={saving}
            onClick={() => setStep(step - 1)}
            className="felt-control felt-press min-h-12 min-w-12 rounded-md px-3 text-base font-semibold text-sub-chip disabled:opacity-50"
          >
            이전
          </button>
        )}
        <button
          type="button"
          className="felt-brand felt-press min-h-12 flex-1 rounded-md bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
          disabled={saving || (step > 1 && !valid.success)}
          onClick={() => (step === 3 ? void save() : setStep(step + 1))}
        >
          {['', '이름 정하기', '미리 보기', '프로필 저장'][step]}
        </button>
      </div>
    </div>
  );
}
