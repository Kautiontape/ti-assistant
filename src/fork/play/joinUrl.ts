// The address that opens a game's /play screen, for share links and QR codes.
// Also used by upstream's QR button on its game pages (seam S10,
// src/components/QRCode/QRCodeButtonWrapper.tsx), which passes its own base
// address (seam S3). English has no locale in the path, as in upstream's links.
export function forkJoinUrl(base: string, gameId: string, locale?: string) {
  return `${base}${locale && locale !== "en" ? `/${locale}` : ""}/play/${gameId}`;
}
