import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Area } from 'react-easy-crop';
import type { PersonTone } from '../api';
import { type Me, meQueryKey } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { ActionSheet } from './ActionSheet';
import { Avatar } from './Avatar';
import { ProfilePhoto } from './ProfilePhoto';

const Cropper = lazy(() => import('react-easy-crop'));

const LOCKED_TEXT = '이 계정에서는 사진을 바꿀 수 없어요.';

/**
 * The server's bare 403 for an account whose photo cannot change (053 US1.5). Origin and CSRF
 * refusals carry an `error` code instead, and stay a retryable failure.
 */
export function isPhotoLockedError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 403) return false;
  const body = error.body;
  return (
    typeof body === 'object' &&
    body !== null &&
    !('error' in body) &&
    'message' in body &&
    body.message === 'Forbidden'
  );
}

async function cropPhoto(source: string, area: Area) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 512, 512);
  ctx.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, 512, 512);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Crop failed'))),
      'image/jpeg',
      0.94,
    ),
  );
}

export function ProfilePhotoEditor({
  name,
  photoId,
  tone,
  locked = false,
}: {
  name: string;
  photoId?: string;
  tone: PersonTone;
  /** The server refuses photo changes for this account (directory review session). */
  locked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  return (
    <>
      <button
        type="button"
        aria-label="프로필 사진 수정"
        aria-haspopup="dialog"
        className="relative grid size-20 shrink-0 place-items-center rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        onClick={() => {
          setNotice('');
          setOpen(true);
        }}
      >
        <Avatar name={name} tone={tone} size="profile" decorative />
        {photoId && <ProfilePhoto photoId={photoId} />}
        <span className="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full border-2 border-surface bg-brand text-on-brand">
          <Camera aria-hidden size={16} />
        </span>
      </button>
      <span role="status" className="sr-only">
        {notice}
      </span>
      {open && (
        <PhotoSheet
          hasPhoto={!!photoId}
          locked={locked}
          close={() => setOpen(false)}
          saved={setNotice}
        />
      )}
    </>
  );
}

function PhotoSheet({
  hasPhoto,
  locked: lockedByAccount,
  close,
  saved,
}: {
  hasPhoto: boolean;
  locked: boolean;
  close: () => void;
  saved: (text: string) => void;
}) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState('');
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area>();
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(false);
  const locked = lockedByAccount || refused;
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );
  const update = useMutation({
    mutationFn: async (operation: 'save' | 'remove') => {
      if (operation === 'remove') {
        await apiFetch('/auth/me/photo', { method: 'DELETE' });
        return undefined;
      }
      if (!area) throw new Error('No crop');
      const body = new FormData();
      body.append('photo', await cropPhoto(source, area), 'profile.jpg');
      return (await apiFetch<{ photoId: string }>('/auth/me/photo', { method: 'PUT', body }))
        .photoId;
    },
    onSuccess: (photoId) => {
      client.setQueryData<Me | null>(meQueryKey, (me) => (me ? { ...me, photoId } : me));
      void client.invalidateQueries({ queryKey: ['chat'] });
      saved(photoId ? '프로필 사진을 저장했어요.' : '기본 이미지로 변경했어요.');
      close();
    },
    onError: (failure) => {
      if (!isPhotoLockedError(failure)) {
        setError('사진을 변경하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      setError('');
      setSource('');
      setRefused(true);
    },
  });
  const busy = update.isPending;
  function select(file: File) {
    setError('');
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 10 * 1024 * 1024
    ) {
      setError('10MB 이하의 JPG, PNG, WebP 사진을 선택해 주세요.');
      return;
    }
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setArea(undefined);
    setSource(URL.createObjectURL(file));
  }
  return (
    <ActionSheet title={source ? '사진 편집' : '프로필 사진'} busy={busy} onDismiss={close}>
      <div className="flex flex-col gap-3">
        <input
          ref={input}
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="사진 파일"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) select(file);
          }}
        />
        {locked ? (
          <p role="status" className="text-sm leading-relaxed text-sub">
            {LOCKED_TEXT}
          </p>
        ) : source ? (
          <>
            <div className="relative mx-auto aspect-square w-full max-w-[min(40dvh,340px)] overflow-hidden rounded-action bg-ink">
              <Suspense fallback={<p className="p-4 text-white">사진을 불러오고 있어요</p>}>
                <Cropper
                  key={source}
                  image={source}
                  crop={crop}
                  zoom={zoom}
                  aspect={1}
                  objectFit="cover"
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropAreaChange={(_, pixels) => setArea(pixels)}
                  mediaProps={{
                    alt: '프로필 사진 미리보기',
                    onError: () => {
                      setSource('');
                      setError('사진을 열 수 없어요. 다른 사진을 선택해 주세요.');
                    },
                  }}
                />
              </Suspense>
            </div>
            <label className="flex min-h-12 items-center gap-4 text-sm font-medium">
              확대
              <input
                type="range"
                className="min-w-0 flex-1 accent-brand"
                min={1}
                max={3}
                step={0.01}
                value={zoom}
                disabled={busy}
                onChange={(e) => setZoom(Number(e.target.value))}
              />
            </label>
            <p className="text-sm text-sub">사진을 움직여 표시할 부분을 맞춰 주세요.</p>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={busy}
                className="felt-control felt-press min-h-12 flex-1 font-semibold"
                onClick={() => input.current?.click()}
              >
                다시 선택
              </button>
              <button
                type="button"
                disabled={busy || !area}
                className="felt-brand felt-press min-h-12 flex-1 font-semibold"
                onClick={() => update.mutate('save')}
              >
                {busy ? '저장 중' : '사진 저장'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-sub">
              같은 채팅방에 있는 사람들에게 보여요.
            </p>
            <p className="text-meta text-sub-chip">
              JPG, PNG, WebP 파일을 10MB까지 올릴 수 있어요.
            </p>
            <button
              type="button"
              data-initial-focus=""
              disabled={busy}
              className="felt-brand felt-press flex min-h-12 items-center justify-center gap-2 font-semibold"
              onClick={() => input.current?.click()}
            >
              <ImagePlus aria-hidden size={19} />
              사진 선택
            </button>
            {hasPhoto && (
              <button
                type="button"
                disabled={busy}
                className="felt-control felt-press flex min-h-12 items-center justify-center gap-2 text-sm font-semibold text-danger"
                onClick={() => update.mutate('remove')}
              >
                <Trash2 aria-hidden size={17} />
                기본 이미지로 변경
              </button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-brand-ink">
            {error}
          </p>
        )}
      </div>
    </ActionSheet>
  );
}
