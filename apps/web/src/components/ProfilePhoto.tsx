import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiFetchBlob } from '../api/http';

// Keep the initial underneath until the authenticated request and image decode succeed.
export function ProfilePhoto({
  photoId,
  thumbnail = false,
}: {
  photoId: string;
  thumbnail?: boolean;
}) {
  const { data, isError } = useQuery({
    queryKey: ['profile-photo', photoId, thumbnail],
    queryFn: () =>
      apiFetchBlob(
        `/profile-photos/${encodeURIComponent(photoId)}${thumbnail ? '?size=thumb' : ''}`,
      ),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: 'always',
  });
  const [image, setImage] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!data) return;
    const url = URL.createObjectURL(data);
    setImage({ blob: data, url });
    return () => URL.revokeObjectURL(url);
  }, [data]);
  return image && image.blob === data && !isError ? (
    <img
      alt=""
      src={image.url}
      className="absolute inset-0 size-full rounded-[inherit] bg-surface object-cover"
      onError={() => setImage(undefined)}
    />
  ) : null;
}
