/**
 * Map and token thumbnails.
 *
 * Lifted out of the upload route so the UVTT import can make them the same
 * way. It could not before, and its maps were the only ones in the asset
 * library with no preview.
 *
 * A thumbnail is a convenience, not part of the asset: if sharp cannot read
 * the image, or the file is not a PNG, JPEG, WebP or GIF picture (which
 * sharp is never given; see sharpInput.ts), the caller still gets its file
 * and a null here. Anything that must reject an unreadable image has to say
 * so itself.
 */

import path from 'path';
import logger from './logger';
import { bytesUnpackedWhole } from './pictureUnpacked';
import { NoPlaceInTime, placesFor } from './places';
import { openPicture, NotAPictureError } from './sharpInput';
import { NotInTime } from './within';

export const THUMBNAILS = {
  /** Longest edge of a generated thumbnail, in pixels. */
  size: 512,
  /**
   * How much of a picture may be unpacked at once to make one, in bytes, where
   * the image library cannot read it in parts (pictureUnpacked.ts): a lossless
   * WebP of 4,000 pixels by 4,000, or a progressive JPEG of 4,600 by 4,600 as
   * most are saved. A larger one of those is shown in full where its thumbnail
   * would be. Those read in parts get one whatever their size.
   */
  unpackedAtMost: 64_000_000,
  /** How many are made at once: for one person, and in all. */
  ofOwner: 1,
  inAll: 1,
  /** How long an upload waits to have its made, in milliseconds, unless its caller has less, and how long making it may take. After either it has none. */
  waitMs: 20_000,
  makeSeconds: 20,
};

const places = placesFor(THUMBNAILS);

/** The picture would take more memory than there is for it. */
class TooLargeUnpacked extends Error {}

/**
 * Write a thumbnail beside the image it came from.
 *
 * @param imagePath the image already on disk
 * @param uploadedBy whose upload it is: with several waiting, people go by turns
 * @param waitMs how long it may wait for its turn
 * @returns the thumbnail's path, or null if one could not be made
 */
export async function generateThumbnail(imagePath: string, uploadedBy: string, waitMs = THUMBNAILS.waitMs): Promise<string | null> {
  const thumbnailPath = path.join(
    path.dirname(imagePath),
    `thumb_${path.basename(imagePath)}`
  );

  let leave: (() => void) | undefined;
  try {
    leave = await places.wait(uploadedBy, waitMs);
    const bytes = await bytesUnpackedWhole(imagePath);
    if (bytes > THUMBNAILS.unpackedAtMost) throw new TooLargeUnpacked(`It comes to ${bytes} bytes unpacked`);
    const image = await openPicture(imagePath);
    await image
      .resize(THUMBNAILS.size, THUMBNAILS.size, {
        fit: 'inside',          // Maintain aspect ratio
        withoutEnlargement: true, // Don't upscale small images
      })
      .timeout({ seconds: THUMBNAILS.makeSeconds })
      .toFile(thumbnailPath);
    return thumbnailPath.replace(/\\/g, '/');
  } catch (error) {
    if (error instanceof NotAPictureError) {
      logger.warn('No thumbnail made: the file is not a PNG, JPEG, WebP or GIF picture', { imagePath, reason: error.message });
    } else if (error instanceof TooLargeUnpacked || error instanceof NotInTime || error instanceof NoPlaceInTime) {
      logger.warn('No thumbnail made: the picture is shown in full in its place', { imagePath, reason: error.message });
    } else {
      logger.error('Error generating thumbnail', { err: error });
    }
    return null;
  } finally {
    leave?.();
  }
}
