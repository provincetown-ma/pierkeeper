export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
export function photoFileError(file: File): string | null {
  if (!(file.type ? PHOTO_ACCEPT.split(",").includes(file.type) : /\.(jpe?g|png|webp)$/i.test(file.name))) return `${file.name}: use a JPEG, PNG or WebP photo.`;
  if (!file.size) return `${file.name} is empty. Choose another photo.`;
  if (file.size > 20 * 1024 * 1024) return `${file.name}: each photo must be 20 MB or smaller.`;
  return null;
}
