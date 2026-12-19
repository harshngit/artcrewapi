// Every 30 seconds: index the faces in newly added gallery photos (up to BATCH per run), and delete the face
// collection of galleries that have expired (privacy: face data lives only as long as the gallery).
// Runs in the API process (single PM2 instance); one run at a time. Correctness never depends on it: photos are
// viewable at once, they just aren't found by face search until indexed.
const logger = require('../utils/logger');
const GalleryModel = require('../models/gallery.model');
const FaceService = require('../services/face.service');

const INTERVAL_MS = 30 * 1000;
const BATCH = 20;
let timer = null;
let running = false;

const run = async () => {
  let indexed = 0;
  if (FaceService.enabled()) {
    for (const media of await GalleryModel.pendingFaces(BATCH)) {
      try {
        await GalleryModel.saveFaces(media, await FaceService.indexMedia(media));
        indexed += 1;
      } catch (err) {
        logger.error(`[faces] media ${media.id}:`, err.message);
        await GalleryModel.faceFailed(media.id, err.message);
      }
    }
  }
  let expired = 0;
  for (const galleryId of await GalleryModel.expiredWithFaces()) {
    try {
      await FaceService.deleteCollection(galleryId);
      await GalleryModel.markFacesDeleted(galleryId);
      expired += 1;
    } catch (err) {
      logger.error(`[faces] delete collection ${galleryId}:`, err.message);
    }
  }
  return { indexed, expired };
};

const tick = async () => {
  if (running) return;
  running = true;
  try {
    const { indexed, expired } = await run();
    if (indexed || expired) logger.info(`[faces] indexed ${indexed} photo(s), cleared ${expired} expired gallery face set(s)`);
  } catch (err) {
    logger.error('[faces] run failed:', err.message);
  } finally {
    running = false;
  }
};

const start = () => {
  if (!timer) timer = setInterval(tick, INTERVAL_MS);
  return timer;
};

const stop = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

module.exports = { start, stop, tick, run };
