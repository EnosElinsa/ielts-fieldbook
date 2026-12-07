export function audioFileExtension(mimeType?: string): string {
  const baseType = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (baseType.includes('mp4') || baseType.includes('m4a') || baseType.includes('aac')) return '.m4a';
  if (baseType.includes('ogg')) return '.ogg';
  if (baseType.includes('wav') || baseType.includes('wave')) return '.wav';
  return '.webm';
}
