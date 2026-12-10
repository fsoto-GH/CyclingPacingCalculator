// Text fields that hold typed text locally (DraftTextarea) register a
// "save now" function here while they're mounted, so the page can push
// every pending edit into the form before it is hidden or closed.

const pending = new Set<() => void>();

export function registerDraft(flush: () => void): () => void {
  pending.add(flush);
  return () => {
    pending.delete(flush);
  };
}

export function flushAllDrafts(): void {
  for (const flush of [...pending]) flush();
}
