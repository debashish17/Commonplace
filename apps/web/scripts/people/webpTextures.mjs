// A body's photos as WebP (quality 88, same size), shared by bake.mjs and webp.mjs.
import { textureCompress } from '@gltf-transform/functions'
import sharp from 'sharp'

/** Turns a body's JPEG and PNG photos into WebP; false when there were none left to turn. */
export async function toWebp(doc) {
  const left = doc.getRoot().listTextures().some((t) => t.getMimeType() !== 'image/webp')
  if (!left) return false
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 88 }))
  return true
}
