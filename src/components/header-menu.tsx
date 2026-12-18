import { Link, type LinkProps } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type MenuItem = {
  label: string;
  /** A page of this site. */
  to?: LinkProps["to"];
  /** A plain address (the flasher pages are not part of the router). */
  href?: string;
  /** An action instead of a link, for example signing out. */
  onSelect?: () => void;
};

/**
 * A header entry that opens a short list. It opens when the pointer rests on it, and also on a click, a tap, or the keyboard
 * (Enter or Space on the button, then Tab through the list). Escape closes it and returns to the button; so does clicking elsewhere
 * or moving focus out. The list stays attached to the button, so moving the pointer down to it does not close it.
 *
 * It closes the moment the pointer leaves (no waiting), and both ways it moves: it fades in while sliding down from the top, and fades out
 * while sliding back up. While it fades out it no longer takes the pointer, so it never feels stuck.
 *
 * This is the "disclosure" pattern: a button that shows or hides ordinary links. It needs no special arrow-key handling.
 */
const EXIT_MS = 140;

export function NavDropdown({
  label,
  items,
  path,
  align = "left",
  outlined = false,
}: {
  label: string;
  items: MenuItem[];
  path: string;
  align?: "left" | "right";
  /** The account button keeps a visible border; the section buttons are plain text. */
  outlined?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The list stays in the page for the length of the fade-out, then goes.
  const [mounted, setMounted] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useRef<number | null>(null);
  const lastPointer = useRef<string>("");
  const listId = useId();
  const active = items.some((i) => i.to && path === i.to);

  const openNow = () => setOpen(true);
  const closeNow = () => setOpen(false);

  useEffect(() => {
    if (hide.current !== null) window.clearTimeout(hide.current);
    hide.current = null;
    if (open) {
      setMounted(true);
      return;
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) setMounted(false);
    else hide.current = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => {
      if (hide.current !== null) window.clearTimeout(hide.current);
    };
  }, [open]);

  // Close after any navigation.
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const row =
    "flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-white/10 hover:text-white focus-visible:bg-white/10 focus-visible:text-white";

  return (
    <div
      ref={box}
      className="relative"
      onPointerEnter={(e) => e.pointerType === "mouse" && openNow()}
      onPointerLeave={(e) => e.pointerType === "mouse" && closeNow()}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={mounted ? listId : undefined}
        className={cn(
          "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors",
          outlined ? "border border-white/20 text-white hover:bg-white/10" : active ? "text-white" : "text-blue-100/70 hover:bg-white/[0.07] hover:text-white",
          outlined && open && "bg-white/10",
          !outlined && open && "bg-white/[0.07] text-white",
          !outlined && active && "after:absolute after:inset-x-3 after:-bottom-[14px] after:h-0.5 after:rounded-full after:bg-blue-400",
        )}
        onPointerDown={(e) => {
          lastPointer.current = e.pointerType;
        }}
        onClick={(e) => {
          // With a mouse the list is already open from the hover; a click keeps it open instead of flicking it shut.
          if (e.detail > 0 && lastPointer.current === "mouse") return openNow();
          setOpen((v) => !v);
        }}
      >
        {label}
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn("transition-transform", open && "rotate-180")}>
          <path d="M2 3.5 L5 6.5 L8 3.5" />
        </svg>
      </button>
      {mounted ? (
        <div
          data-state={open ? "open" : "closed"}
          className={cn("nav-panel absolute top-full z-40 pt-2", align === "right" ? "right-0" : "left-0", !open && "pointer-events-none")}
        >
          <ul id={listId} className="min-w-48 rounded-xl border border-white/10 bg-header p-1 shadow-xl shadow-black/30">
            {items.map((item) => {
              const here = Boolean(item.to && path === item.to);
              // The page you are on is told apart by a brighter, softly glowing label; the tinted background is only for what the pointer is on.
              const cls = cn(row, here ? "font-semibold text-white [text-shadow:0_0_10px_rgba(147,197,253,0.85),0_0_2px_rgba(255,255,255,0.6)]" : "text-blue-100/70");
              return (
                <li key={item.label}>
                  {item.to ? (
                    <Link to={item.to} className={cls} aria-current={here ? "page" : undefined}>
                      {item.label}
                    </Link>
                  ) : item.href ? (
                    <a href={item.href} className={cls}>
                      {item.label}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className={cls}
                      onClick={() => {
                        setOpen(false);
                        item.onSelect?.();
                      }}
                    >
                      {item.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
