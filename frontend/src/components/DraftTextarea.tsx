import { useEffect, useRef, useState } from "react";
import type { TextareaHTMLAttributes } from "react";
import { registerDraft } from "../hooks/pendingDrafts";

type Props = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "defaultValue" | "onChange"
> & {
  value: string;
  /** Receives the text after a pause in typing, on blur and on unmount. */
  onCommit: (next: string) => void;
  delayMs?: number;
  /** When set, a "length/maxLength" counter with this class follows the box. */
  countClassName?: string;
};

/**
 * A textarea that keeps what is typed locally and passes it up only after a
 * pause or on blur. Free-text fields (notes, description) would otherwise
 * re-render the whole course form on every keystroke.
 */
export default function DraftTextarea({
  value,
  onCommit,
  delayMs = 400,
  countClassName,
  onBlur,
  ...rest
}: Props) {
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<string | null>(null);

  // The last value sent up. A new `value` prop equal to it is our own echo,
  // and typing done since is kept; anything else (plan load, undo) replaces
  // the draft and drops the pending edit, which belongs to the old value.
  // Dropped here rather than in an effect, so no timeout, blur or page-save
  // flush in between can commit it into the new value.
  const [lastSent, setLastSent] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== lastSent) {
      setDraft(value);
      setLastSent(value);
      pendingRef.current = null;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
  }
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const flush = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = pendingRef.current;
    if (next === null) return;
    pendingRef.current = null;
    setLastSent(next);
    onCommitRef.current(next);
  };
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  // Let the page save pending text before it is hidden or closed, and don't
  // lose a pending edit when the field unmounts (split collapsed, tab
  // switched) before the pause elapses.
  useEffect(() => {
    const unregister = registerDraft(() => flushRef.current());
    return () => {
      unregister();
      flushRef.current();
    };
  }, []);

  return (
    <>
      <textarea
        {...rest}
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          pendingRef.current = next;
          if (timerRef.current !== null) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(flush, delayMs);
        }}
        onBlur={(e) => {
          flush();
          onBlur?.(e);
        }}
      />
      {countClassName && rest.maxLength != null && (
        <span className={countClassName}>
          {draft.length}/{rest.maxLength}
        </span>
      )}
    </>
  );
}
