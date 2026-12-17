import { AiProfile } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AgentConnection } from '../api/agents';
import { apiFetch } from '../api/http';
import { AiAvatar, AiBadge, colors, icons, names } from './AiAvatar';
export function ProfileEditor({
  connection: c,
  refresh,
}: {
  connection: AgentConnection;
  refresh: () => Promise<unknown>;
}) {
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
        <AiAvatar profile={profile} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <strong className="min-w-0 break-all">{profile.name}</strong>
          <AiBadge />
        </div>
        <button
          type="button"
          className="ml-auto min-h-11 shrink-0 px-1 text-sm font-semibold text-brand-ink"
          onClick={() => setStep(1)}
        >
          프로필 수정
        </button>
      </div>
    );
  return (
    <div className="mb-4 space-y-4 border-b border-line pb-5">
      <p className="text-sm font-semibold tabular-nums text-brand">연동 완료 · {step} / 3</p>
      <h2 className="text-title font-semibold break-keep">
        {['', '연동한 AI의 프로필 만들기', '어떤 이름으로 부를까요?', '이 모습으로 보여요'][step]}
      </h2>
      <p className="text-sm leading-relaxed text-sub break-keep">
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
              {(key === 'color' ? names : icons).map((label, j) => (
                <button
                  type="button"
                  key={label}
                  aria-label={label}
                  aria-pressed={profile[key] === j}
                  className="flex min-h-12 items-center justify-center rounded-xl border border-line aria-pressed:bg-brand-soft aria-pressed:ring-2 aria-pressed:ring-brand-ink"
                  onClick={() => set({ ...profile, [key]: j })}
                >
                  {key === 'color' ? (
                    <span className="size-8 rounded-full" style={{ backgroundColor: colors[j] }} />
                  ) : (
                    <AiAvatar profile={{ color: profile.color, face: j }} size={40} />
                  )}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      {step === 2 && (
        <label className="block text-sm">
          다들에서 쓸 이름
          <input
            value={profile.name}
            maxLength={20}
            onChange={(e) => set({ ...profile, name: e.target.value })}
            className="mt-2 block min-h-11 w-full rounded-xl bg-fill px-3 text-base"
          />
          <small className="text-meta text-sub">1~20자, @ 제외</small>
        </label>
      )}
      {step === 3 && (
        <div className="flex items-center gap-2 rounded-xl bg-fill p-3">
          <AiAvatar profile={profile} />
          <strong className="break-all">{profile.name}</strong>
          <small className="text-meta text-sub">내 AI</small>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-sm text-brand-ink">
          저장하지 못했어요. 연결을 확인해 주세요.
        </p>
      )}
      <div className="flex gap-3">
        {step > 1 && (
          <button
            type="button"
            disabled={saving}
            onClick={() => setStep(step - 1)}
            className="min-h-12 min-w-12 rounded-xl px-3 text-base font-semibold text-sub disabled:opacity-50"
          >
            이전
          </button>
        )}
        <button
          type="button"
          className="min-h-12 flex-1 rounded-xl bg-brand px-4 text-base font-semibold text-on-brand disabled:opacity-50"
          disabled={saving || (step > 1 && !valid.success)}
          onClick={() => (step === 3 ? void save() : setStep(step + 1))}
        >
          {['', '이름 정하기', '미리 보기', '프로필 저장'][step]}
        </button>
      </div>
    </div>
  );
}
