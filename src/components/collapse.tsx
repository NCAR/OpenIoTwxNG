import { useEffect, useState, type ReactNode } from "react";

/**
 * A part of a page that opens and closes smoothly: its height grows from nothing to its own height while it fades in (and back).
 * Closed, it takes no room and cannot be tabbed to or read. The content is only made the first time it is opened, so a list of these
 * costs nothing until one is used. Once fully open it is no longer clipped, so focus rings and shadows inside are not cut off.
 */
export function Collapse({ open, children, className = "" }: { open: boolean; children: ReactNode; className?: string }) {
  const [made, setMade] = useState(false);
  // `ready` flips a moment after the content is on the page in its closed state, so the opening is seen as a change (not as a part that
  // simply appears). Closing starts at once.
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!open) {
      setReady(false);
      setSettled(false);
      return;
    }
    setMade(true);
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setReady(true));
    });
    const id = window.setTimeout(() => setSettled(true), 400);
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
      window.clearTimeout(id);
    };
  }, [open]);
  if (!made) return null;
  const visible = open && ready;
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${visible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"} ${className}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className={`-mx-1.5 min-h-0 px-1.5 ${settled && visible ? "overflow-visible" : "overflow-hidden"}`}>{children}</div>
    </div>
  );
}
