import type { QRCodeToDataURLOptions } from 'qrcode';

/** QR image as a data URL. The QR library loads when the first code is drawn (device panels, system center, citizen card), not at start-up. */
export async function makeQrDataUrl(text: string, options?: QRCodeToDataURLOptions): Promise<string> {
  const QRCode = (await import('qrcode')).default;
  return QRCode.toDataURL(text, options);
}
