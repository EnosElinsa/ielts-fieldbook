// Pages stores small historical packs together. A hash prefix selects the
// archive, but only an exact public pathname selects a member.
export function vocabularyArchivePath(pathname: string) {
  const match = /^\/vocabulary-resources\/(?:teaching\/)?(?:groups\/[a-f0-9]+-[a-f0-9]+|entries\/\d+)\.([a-f0-9]{2})[a-f0-9]{14}\.json$/.exec(pathname);
  return match ? `/vocabulary-archive/${match[1]}.bin` : undefined;
}

// The first line is a UTF-8 JSON index. Offsets are in bytes after the
// newline, so non-ASCII text and whitespace survive without reserialization.
export function archiveMember(archive: ArrayBuffer, pathname: string) {
  const bytes = new Uint8Array(archive);
  const end = bytes.indexOf(10);
  if (end < 0) return;
  const index: Record<string, [number, number]> = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
  const span = index[pathname];
  if (!span) return;
  const [offset, size] = span;
  const start = end + 1 + offset;
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size <= 0 || start + size > bytes.length) return;
  return bytes.subarray(start, start + size);
}
