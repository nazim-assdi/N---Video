import React, { useMemo, useRef, useState } from 'react';
import { Download, Film, Search, Trash2, Upload, X } from 'lucide-react';
import type { MediaAsset } from '../types/studio';
import { MediaThumb } from './MediaThumb';
import { saveMediaToDisk } from '../utils/mediaDownload';

interface GalleryViewProps {
  assets: MediaAsset[];
  onDeleteAsset: (id: string) => void;
  onAnimateImage: (imageUrl: string, prompt: string) => void;
  onGoCreate: () => void;
  onAssetCreated: (asset: MediaAsset) => void;
}

export const GalleryView: React.FC<GalleryViewProps> = ({
  assets,
  onDeleteAsset,
  onAnimateImage,
  onGoCreate,
  onAssetCreated,
}) => {
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MediaAsset | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const [importingVideo, setImportingVideo] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleDownload = async (asset: MediaAsset) => {
    setDownloadingId(asset.id);
    setDownloadMessage(null);
    const safeTitle = asset.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'kalanode-media';
    const extension = asset.type === 'video'
      ? (asset.dataUrl.startsWith('data:video/mp4') ? 'mp4' : 'webm')
      : asset.dataUrl.startsWith('data:image/jpeg')
        ? 'jpg'
        : asset.dataUrl.startsWith('data:image/webp') ? 'webp' : 'png';
    try {
      const savedPath = await saveMediaToDisk(asset.dataUrl, safeTitle + '.' + extension);
      setDownloadMessage(savedPath ? 'Saved to ' + savedPath : 'Download canceled.');
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : 'Could not download this media.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleImportVideo = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const extension = file.name.toLowerCase().split('.').pop();
    const mimeType = file.type || (extension === 'mp4' ? 'video/mp4' : extension === 'webm' ? 'video/webm' : '');
    if (!['video/mp4', 'video/webm'].includes(mimeType)) {
      setDownloadMessage('Import an MP4 or WebM video file.');
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setDownloadMessage('This import is larger than 100 MB. Export a smaller MP4 and try again.');
      return;
    }

    setImportingVideo(true);
    setDownloadMessage('Reading video metadata...');
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const width = video.videoWidth || 832;
      const height = video.videoHeight || 480;
      const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
      URL.revokeObjectURL(objectUrl);
      const reader = new FileReader();
      reader.onerror = () => {
        setImportingVideo(false);
        setDownloadMessage('Could not read this video file.');
      };
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          setImportingVideo(false);
          setDownloadMessage('The imported video could not be converted for Gallery.');
          return;
        }
        const ratio = width / Math.max(1, height);
        const aspectRatio: MediaAsset['aspectRatio'] = ratio > 1.55 ? '16:9' : ratio < 0.78 ? '9:16' : ratio > 0.92 && ratio < 1.08 ? '1:1' : '4:3';
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Imported Wan video';
        const asset: MediaAsset = {
          id: 'imported_' + Date.now(),
          title,
          type: 'video',
          prompt: 'Imported video · Wan 2.1 Kaggle notebook',
          createdAt: new Date().toISOString(),
          aspectRatio,
          width,
          height,
          durationSec,
          seed: 0,
          modelName: 'Wan 2.1 · Imported MP4',
          dataUrl: reader.result,
          blob: file,
          source: 'uploaded',
        };
        onAssetCreated(asset);
        setFilter('video');
        setSearch('');
        setImportingVideo(false);
        setDownloadMessage('Video imported into Gallery.');
      };
      reader.readAsDataURL(file);
    };
    video.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setImportingVideo(false);
      setDownloadMessage('This MP4/WebM video could not be opened.');
    };
    video.src = objectUrl;
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (filter !== 'all' && a.type !== filter) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.prompt.toLowerCase().includes(q) ||
        a.modelName.toLowerCase().includes(q)
      );
    });
  }, [assets, filter, search]);

  return (
    <div className="mx-auto max-w-[1440px] px-6 py-8 space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between border-b border-[#2A303B] pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F2F4F7]">Local Gallery</h1>
          <p className="mt-1.5 text-sm text-[#9CA6B4]">
            Images and WebM videos saved privately on this device via IndexedDB for instant offline access.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-[#9CA6B4]">
          {assets.filter((a) => a.type === 'image').length} images · {assets.filter((a) => a.type === 'video').length} videos
        </div>
      </div>

      {downloadMessage && (
        <p role="status" className="rounded-md border border-[#39414F] bg-[#16191F] px-4 py-2 text-xs text-[#D8DEE7]">
          {downloadMessage}
        </p>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          ref={importInputRef}
          type="file"
          accept="video/mp4,video/webm,.mp4,.webm"
          className="hidden"
          onChange={handleImportVideo}
        />
        <button
          type="button"
          onClick={() => importInputRef.current?.click()}
          disabled={importingVideo}
          className="inline-flex w-fit items-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] disabled:opacity-60"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          {importingVideo ? 'Importing...' : 'Import Video'}
        </button>
        <div className="flex items-center gap-1 rounded-md border border-[#2A303B] bg-[#16191F] p-1 w-fit">
          {(['all', 'image', 'video'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab
                  ? 'bg-[#1D2129] text-[#F2F4F7]'
                  : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
              }`}
            >
              {tab === 'all' ? 'All Media' : `${tab}s`}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#788291]"
            aria-hidden="true"
          />
          <label htmlFor="gallery-search" className="sr-only">
            Search gallery
          </label>
          <input
            id="gallery-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search prompts or titles..."
            className="w-full rounded-md border border-[#2A303B] bg-[#16191F] pl-9 pr-3 py-2 text-sm text-[#F2F4F7] placeholder:text-[#788291] focus:border-[#E59A2B]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#2A303B] bg-[#16191F] p-14 text-center">
          <p className="text-sm text-[#9CA6B4]">No saved renders match this view yet.</p>
          <button
            type="button"
            onClick={onGoCreate}
            className="mt-4 rounded-md bg-[#E59A2B] px-4 py-2 text-xs font-semibold text-[#121212] hover:bg-[#F0AB42] cursor-pointer"
          >
            Create New Image
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((asset) => (
            <article
              key={asset.id}
              className="group overflow-hidden rounded-lg border border-[#2A303B] bg-[#16191F] transition-colors hover:border-[#39414F]"
            >
              <button
                type="button"
                onClick={() => setSelected(asset)}
                className="block w-full overflow-hidden bg-[#0B0D11] cursor-pointer"
              >
                <MediaThumb
                  src={asset.dataUrl}
                  poster={asset.posterUrl}
                  alt={asset.title}
                  type={asset.type}
                  className="aspect-[16/10] w-full transition-transform duration-300 group-hover:scale-[1.02]"
                />
              </button>
              <div className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-medium text-[#F2F4F7] truncate">{asset.title}</h2>
                  <button
                    type="button"
                    aria-label={`Delete '${asset.title}'`}
                    onClick={() => onDeleteAsset(asset.id)}
                    className="rounded p-1 text-[#788291] hover:text-[#F07D7D] cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#9CA6B4]">
                  <span>{asset.type === 'video' ? `Video · ${asset.durationSec ?? 4}s` : 'Image'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{asset.width}×{asset.height}</span>
                </div>
                <button
                  type="button"
                  disabled={downloadingId === asset.id}
                  onClick={() => void handleDownload(asset)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] disabled:opacity-60 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {downloadingId === asset.id ? 'Saving...' : 'Download'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Lightbox Modal */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full max-w-4xl overflow-hidden rounded-lg border border-[#2A303B] bg-[#16191F]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-[#2A303B] px-5 py-3">
              <h3 className="text-sm font-semibold text-[#F2F4F7] truncate">{selected.title}</h3>
              <button
                type="button"
                aria-label="Close preview dialog"
                onClick={() => setSelected(null)}
                className="rounded p-1 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[65vh] items-center justify-center bg-[#0B0D11] p-4">
              {selected.type === 'video' ? (
                <video
                  src={selected.dataUrl}
                  poster={selected.posterUrl}
                  controls
                  autoPlay
                  loop
                  className="max-h-[60vh] w-auto rounded"
                />
              ) : (
                <MediaThumb
                  src={selected.dataUrl}
                  alt={selected.title}
                  type="image"
                  className="max-h-[60vh] w-auto rounded object-contain"
                />
              )}
            </div>
            <div className="flex flex-col gap-4 border-t border-[#2A303B] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="text-xs leading-relaxed text-[#D8DEE7] line-clamp-2">{selected.prompt}</p>
                <p className="font-mono text-[11px] tabular-nums text-[#9CA6B4]">
                  {selected.width}×{selected.height} · Seed {selected.seed} · {selected.modelName}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selected.type === 'image' && (
                  <button
                    type="button"
                    onClick={() => {
                      const url = selected.dataUrl;
                      const p = selected.prompt;
                      setSelected(null);
                      onAnimateImage(url, p);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#E59A2B] px-3 py-2 text-xs font-semibold text-[#121212] hover:bg-[#F0AB42] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5" aria-hidden="true" />
                    Animate
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloadingId === selected.id}
                  onClick={() => void handleDownload(selected)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] disabled:opacity-60 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {downloadingId === selected.id ? 'Saving...' : 'Download'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
