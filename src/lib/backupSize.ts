export const MAX_BACKUP_BYTES = 4 * 1024 * 1024;
export const BACKUP_WARNING_BYTES = 3 * 1024 * 1024;
// Marge pour les métadonnées portables, comme les dates d’export ICS.
export const BACKUP_GROWTH_BYTES = MAX_BACKUP_BYTES - 64 * 1024;

export function utf8Size(value: string): number {
  let size = value.length;
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit < 0x80) continue;
    if (unit < 0x800) size++;
    else if (unit >= 0xd800 && unit <= 0xdbff && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
      size += 2;
      index++;
    } else size += 2;
  }
  return size;
}
