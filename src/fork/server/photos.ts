import "server-only";
// Board photos: phones shrink a photo before sending it (PhotosCard.tsx), and
// the server makes the stored copies with sharp. Re-encoding also drops the
// camera's metadata, location included.
import sharp from "sharp";
import { PhotoMeta } from "./storage";

// The container has 384 MB; one image at a time, no cache.
sharp.concurrency(1);
sharp.cache(false);

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const FULL = 2048;
const THUMB = 480;

export class NotAPhoto extends Error {}

// One photo at a time in the whole process: sharp.concurrency only limits
// libvips' threads, and each decode can take a couple of hundred MB.
let queue: Promise<unknown> = Promise.resolve();
export function makePhotos(input: Buffer) {
  const job = queue.catch(() => {}).then(() => convert(input));
  queue = job;
  return job;
}

async function convert(input: Buffer) {
  let meta: sharp.Metadata;
  try {
    // Refuse decompression bombs: 25 megapixels is past any phone camera's JPEG.
    meta = await sharp(input, { failOn: "error", limitInputPixels: 25_000_000 }).metadata();
  } catch {
    throw new NotAPhoto("The server couldn't read that file as a photo.");
  }
  if (!meta.width || !meta.height || !["jpeg", "png", "webp", "gif", "avif", "tiff", "heif"].includes(meta.format ?? "")) {
    throw new NotAPhoto("That file isn't a photo the server can read.");
  }
  try {
    const { data: full, info } = await sharp(input, { failOn: "error", limitInputPixels: 25_000_000, sequentialRead: true })
      .rotate().resize({ width: FULL, height: FULL, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 84, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    // From the 2048px copy, so the original is decoded once.
    const thumb = await sharp(full).resize({ width: THUMB, height: THUMB, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
    return { full, thumb, width: info.width, height: info.height };
  } catch {
    // e.g. an HEIC photo: sharp's prebuilt binaries can't decode HEVC.
    throw new NotAPhoto("The server couldn't convert that photo. Try a JPEG or PNG.");
  }
}

// At most two uploads in the whole process (MEDIA-2): each holds its form body
// and a copy of it (up to ~30 MB) until it's converted and saved, and the
// container has 384 MB. And at most one per game (review NEW-SEC-4), so one
// game's uploads, or one stalled phone, can't hold both slots and refuse
// photos for every other game. On globalThis because route bundles can load
// this module more than once.
const gu = globalThis as typeof globalThis & { __forkPhotoUploads?: { n: number; games?: Set<string> } };
const uploads = (gu.__forkPhotoUploads ??= { n: 0 });
const busyGames = (uploads.games ??= new Set());
export type UploadSlot = { release: () => void } | { busy: "game" | "server" };
export function startUpload(gameId: string): UploadSlot {
  if (busyGames.has(gameId)) return { busy: "game" };
  if (uploads.n >= 2) return { busy: "server" };
  uploads.n++;
  busyGames.add(gameId);
  let done = false;
  return {
    release: () => {
      if (done) return;
      done = true;
      uploads.n--;
      busyGames.delete(gameId);
    },
  };
}

export function newPhotoId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export type { PhotoMeta };
