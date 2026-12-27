import React, { useState } from 'react';
import { Film, ImageIcon } from 'lucide-react';

interface MediaThumbProps {
  src?: string;
  poster?: string;
  alt: string;
  type: 'image' | 'video';
  className?: string;
}

export const MediaThumb: React.FC<MediaThumbProps> = ({
  src,
  poster,
  alt,
  type,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const displaySrc = type === 'video' ? poster || src : src;

  if (!displaySrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#1C2029] via-[#151820] to-[#0F1115] text-[#788291] ${className}`}
        role="img"
        aria-label={alt}
      >
        {type === 'video' ? <Film className="h-6 w-6 opacity-70" /> : <ImageIcon className="h-6 w-6 opacity-70" />}
        <span className="px-3 text-center text-xs text-[#9CA6B4] line-clamp-2">{alt}</span>
      </div>
    );
  }

  if (type === 'video' && !poster && src?.startsWith('data:video')) {
    return (
      <video
        src={src}
        muted
        playsInline
        preload="metadata"
        className={`object-cover ${className}`}
        aria-label={alt}
      />
    );
  }

  return (
    <img
      src={displaySrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
};
