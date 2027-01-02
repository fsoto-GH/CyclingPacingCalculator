/** Long enough for a slow phone to have read the file. */
const KEEP_MS = 60_000;

/** Downloads a file made in the browser. */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Not right away: iPhone Safari may still be reading it, or asking whether
  // to download it, and the download would fail.
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}
