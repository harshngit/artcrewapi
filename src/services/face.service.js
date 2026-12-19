// Face search for galleries (AWS Rekognition).
//   - Each gallery has its own face collection: artcrew-gallery-{gallery_id}. Faces never mix across events.
//   - Photos are indexed in the background (jobs/faceIndexer.js); ExternalImageId = the gallery_media id.
//   - A selfie is sent as bytes for one search and never stored.
//   - The collection is deleted when the gallery expires (or is removed).
// FACE_MODE=mock (tests / development): every indexed photo gets one fake face and every search matches all of them.
const pool = require('../config/db');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const StorageService = require('./storage.service');

// Rekognition reads JPEG and PNG only (bytes ≤ 5 MB, S3 objects ≤ 15 MB).
const INDEXABLE = ['image/jpeg', 'image/png'];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_S3_BYTES = 15 * 1024 * 1024;

const collectionId = (galleryId) => `artcrew-gallery-${galleryId}`;
const enabled = () => env.face.mode !== 'off';
const canIndex = (media) => media.kind === 'image' && INDEXABLE.includes(media.content_type);

let client = null;
const rek = () => {
  if (!client) {
    const { RekognitionClient } = require('@aws-sdk/client-rekognition');
    client = new RekognitionClient({
      region: env.face.region,
      credentials: { accessKeyId: env.storage.s3.accessKeyId, secretAccessKey: env.storage.s3.secretAccessKey },
    });
  }
  return client;
};
const cmd = (name, input) => {
  const Commands = require('@aws-sdk/client-rekognition');
  return rek().send(new Commands[`${name}Command`](input));
};

const ensureCollection = async (galleryId) => {
  try {
    await cmd('CreateCollection', { CollectionId: collectionId(galleryId) });
  } catch (err) {
    if (err.name !== 'ResourceAlreadyExistsException') throw err;
  }
};

// Indexes the faces in one gallery photo. Returns the new face ids ([] = no faces found).
const indexMedia = async (media) => {
  if (env.face.mode === 'mock') return [`mock-${media.id}`];
  await ensureCollection(media.gallery_id);
  let image;
  if (env.storage.driver === 's3' && (!media.size_bytes || media.size_bytes <= MAX_S3_BYTES)) {
    image = { S3Object: { Bucket: env.storage.s3.bucket, Name: media.storage_key } };
  } else {
    const bytes = await StorageService.readObject(media.storage_key);
    if (!bytes) throw new Error('File not found');
    if (bytes.length > MAX_BYTES) throw new Error('Photo too large for face search');
    image = { Bytes: bytes };
  }
  const res = await cmd('IndexFaces', {
    CollectionId: collectionId(media.gallery_id),
    Image: image,
    ExternalImageId: media.id,
    MaxFaces: 25,
    QualityFilter: 'AUTO',
    DetectionAttributes: [],
  });
  return (res.FaceRecords || []).map((r) => r.Face.FaceId);
};

// Photos in the gallery that contain the selfie's face: [{ media_id, similarity }], best first.
const search = async (galleryId, selfie) => {
  if (!enabled()) throw new AppError(503, 'Face search is not available yet', { code: 'FACE_SEARCH_DISABLED' });
  if (selfie.length > MAX_BYTES) throw new AppError(413, 'The selfie must be under 5 MB', { code: 'FILE_TOO_LARGE' });
  const type = StorageService.detectType(selfie);
  if (!INDEXABLE.includes(type)) {
    throw new AppError(422, 'Send the selfie as a JPEG or PNG', { code: 'INVALID_IMAGE', detected_type: type });
  }
  if (env.face.mode === 'mock') {
    const { rows } = await pool.query('SELECT DISTINCT media_id FROM gallery_faces WHERE gallery_id = $1', [galleryId]);
    return rows.map((r) => ({ media_id: r.media_id, similarity: 99 }));
  }
  let res;
  try {
    res = await cmd('SearchFacesByImage', {
      CollectionId: collectionId(galleryId),
      Image: { Bytes: selfie },
      FaceMatchThreshold: env.face.matchThreshold,
      MaxFaces: 4096,
      QualityFilter: 'AUTO',
    });
  } catch (err) {
    if (err.name === 'InvalidParameterException') {
      throw new AppError(422, 'No face found in the selfie. Try again in good light, facing the camera.', { code: 'NO_FACE_DETECTED' });
    }
    if (err.name === 'ResourceNotFoundException') return []; // nothing indexed yet
    throw err;
  }
  const best = new Map();
  for (const m of res.FaceMatches || []) {
    const id = m.Face.ExternalImageId;
    best.set(id, Math.max(best.get(id) || 0, m.Similarity));
  }
  return [...best.entries()]
    .map(([id, s]) => ({ media_id: id, similarity: Math.round(s * 10) / 10 }))
    .sort((a, b) => b.similarity - a.similarity);
};

const deleteFaces = async (galleryId, faceIds) => {
  if (env.face.mode !== 'rekognition' || !faceIds.length) return;
  for (let i = 0; i < faceIds.length; i += 4096) {
    try {
      await cmd('DeleteFaces', { CollectionId: collectionId(galleryId), FaceIds: faceIds.slice(i, i + 4096) });
    } catch (err) {
      if (err.name !== 'ResourceNotFoundException') throw err;
    }
  }
};

// Removes every face of the gallery (expiry / deletion).
const deleteCollection = async (galleryId) => {
  if (env.face.mode !== 'rekognition') return;
  try {
    await cmd('DeleteCollection', { CollectionId: collectionId(galleryId) });
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') throw err;
  }
};

module.exports = { INDEXABLE, enabled, canIndex, indexMedia, search, deleteFaces, deleteCollection, collectionId };
