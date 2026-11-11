/** A real (tiny) WebP filled with one colour, encoded by the test browser. Spec helper only. */
export async function webp(width: number, height: number, color = '#808080'): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return canvas.convertToBlob({ type: 'image/webp', quality: 1 });
}

/** RGBA of one pixel of an encoded image. */
export async function pixelAt(image: Blob, x: number, y: number): Promise<number[]> {
  const bitmap = await createImageBitmap(image);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return [...ctx.getImageData(x, y, 1, 1).data];
}
