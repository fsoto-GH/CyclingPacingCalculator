/** The store rejects with a message meant for the rider. */
export function messageOf(err: unknown): string {
  return err instanceof Error && err.message
    ? err.message
    : "Something went wrong. Check your connection and try again.";
}
