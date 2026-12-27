export interface DownloadResult {
  savedPath?: string;
  canceled?: boolean;
  error?: string;
}

/** Save a rendered data/blob URL to the user's normal Downloads folder. */
export async function saveMediaToDisk(dataUrl: string, fileName: string): Promise<string | null> {
  const response = await fetch(dataUrl);
  if (!response.ok) throw new Error('Could not read the rendered media before downloading.');
  const blob = await response.blob();
  if (!blob.size) throw new Error('The rendered media is empty. Please render it again.');

  if (window.kalaNode?.saveMediaFile) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const result = await window.kalaNode.saveMediaFile({
      fileName,
      mimeType: blob.type || 'application/octet-stream',
      bytes,
    });
    if (result.canceled) return null;
    if (result.error) throw new Error(result.error);
    if (!result.savedPath) throw new Error('Windows did not confirm where the file was saved.');
    return result.savedPath;
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  return 'your browser Downloads folder';
}
