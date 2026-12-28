export const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Compresses and resizes a user-selected JPEG, PNG, or WebP photo into a
 * compact JPEG data URL safe for storing in PostgreSQL and displaying inline.
 */
export async function compressImageToDataUrl(
  file: File,
  options: { maxDimension?: number; quality?: number; maxBytes?: number } = {}
): Promise<string> {
  if (!ALLOWED_PHOTO_MIMES.has(file.type)) {
    throw new Error('Please choose a JPEG, PNG, or WebP image.');
  }

  const maxDimension = options.maxDimension ?? 960;
  const quality = options.quality ?? 0.82;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;
        const largest = Math.max(naturalW, naturalH);
        const scale = largest > maxDimension ? maxDimension / largest : 1;
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Your browser could not process that image.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length > maxBytes * 1.37) {
          encoded = canvas.toDataURL('image/jpeg', 0.65);
        }
        resolve(encoded);
      } catch {
        reject(new Error('Could not process the selected image.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not load the selected image file.'));
    };
    img.src = objectUrl;
  });

  if (dataUrl.length > maxBytes * 1.37) {
    throw new Error('Photo is still too large after compression. Please pick a smaller image.');
  }

  return dataUrl;
}
