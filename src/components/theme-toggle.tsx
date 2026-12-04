import { Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const KEY = "iotwx_theme";

/** Light or dark, kept in this browser (the flasher pages read the same setting). The page itself is set before it paints (see __root). */
function useDarkMode() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.getAttribute("data-theme") === "dark");
    // Another tab, or the flasher, changed it.
    const sync = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const next = e.newValue === "dark";
      if (next) document.documentElement.setAttribute("data-theme", "dark");
      else document.documentElement.removeAttribute("data-theme");
      setDark(next);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const toggle = useCallback(() => {
    const root = document.documentElement;
    const next = root.getAttribute("data-theme") !== "dark";
    // Fade every color for a moment, so the page changes smoothly, then stop (a permanent transition would slow all hovers).
    root.classList.add("theme-fade");
    if (next) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {
      /* the choice just lasts for this visit */
    }
    setDark(next);
    window.setTimeout(() => root.classList.remove("theme-fade"), 450);
  }, []);
  return { dark, toggle };
}

/**
 * A lever drawn with two lines: a thin vertical line for the track and a short horizontal line for the knob, which slides up (light)
 * or down (dark). The button around it is a little larger than the drawing, so it is easy to hit.
 */
function Switch({ dark, onClick, className }: { dark: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      onClick={onClick}
      className={cn(
        "relative block h-8 w-4 shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors duration-300", dark ? "bg-blue-300/60" : "bg-white/35")}
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-x-0.5 top-1/2 h-0.5 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.5)] transition-transform duration-300 ease-out",
          dark ? "translate-y-2" : "-translate-y-2.5",
        )}
      />
    </button>
  );
}

/**
 * Left of the logo, hidden: it slides in only when the pointer is on the logo (or the toggle itself), or when it has keyboard focus.
 * It sits in the header's left padding, so nothing moves. Its hover area touches the logo (no gap), so moving between the two never loses the hover. Wide screens only; on a phone the same switch is in the menu.
 * Must be placed directly inside the element that also holds the logo link: that element's hover and focus decide when it shows.
 */
export function ThemeToggle() {
  const { dark, toggle } = useDarkMode();
  const zone = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  // Shown the moment the pointer is on the logo or the lever (or the keyboard is on the lever). Hidden only after a short wait, so the
  // fade-in has finished first and the fade-out is always the full, slow one (a CSS reversal in the middle of a fade-in would cut it short).
  useEffect(() => {
    const group = zone.current?.parentElement;
    if (!group) return;
    let timer: number | undefined;
    const on = () => {
      window.clearTimeout(timer);
      setShown(true);
    };
    const off = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShown(false), 350);
    };
    const focusIn = (e: FocusEvent) => {
      if ((e.target as HTMLElement).matches(":focus-visible")) on();
    };
    group.addEventListener("pointerenter", on);
    group.addEventListener("pointerleave", off);
    group.addEventListener("focusin", focusIn);
    group.addEventListener("focusout", off);
    // The pointer may already be there when the page finishes loading (no "enter" is reported then).
    if (group.matches(":hover")) on();
    return () => {
      window.clearTimeout(timer);
      group.removeEventListener("pointerenter", on);
      group.removeEventListener("pointerleave", off);
      group.removeEventListener("focusin", focusIn);
      group.removeEventListener("focusout", off);
    };
  }, []);
  return (
    <div ref={zone} className="absolute right-full top-1/2 hidden h-16 w-4 -translate-y-1/2 items-center justify-start md:flex lg:w-6" data-testid="theme-zone">
      <Switch
        dark={dark}
        onClick={toggle}
        className={cn("transition-opacity ease-in-out", shown ? "pointer-events-auto opacity-100 duration-300" : "pointer-events-none opacity-0 duration-700")}
      />
    </div>
  );
}

/** The same choice inside the phone menu, where there is no hovering: a full-width row with a switch whose knob carries a sun or a moon. */
export function ThemeSwitchRow() {
  const { dark, toggle } = useDarkMode();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      onClick={toggle}
      className="flex min-h-14 w-full items-center gap-3 rounded-lg border-l-2 border-transparent px-3 text-left text-base font-medium text-blue-100/80 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-blue-100">
        {dark ? <Moon className="size-4" aria-hidden="true" /> : <Sun className="size-4 text-amber-300" aria-hidden="true" />}
      </span>
      <span className="grid flex-1 leading-tight">
        <span>Dark mode</span>
        <span className="text-xs font-normal text-blue-100/60">{dark ? "On: very dark blue" : "Off: white pages"}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors duration-300",
          dark ? "border-blue-300/50 bg-blue-500/40" : "border-white/20 bg-white/10",
        )}
      >
        <Sun className={cn("absolute left-2 size-3.5 text-amber-300 transition-opacity duration-300", dark ? "opacity-70" : "opacity-0")} />
        <Moon className={cn("absolute right-2 size-3.5 text-blue-100 transition-opacity duration-300", dark ? "opacity-0" : "opacity-70")} />
        <span
          className={cn(
            "absolute left-0.5 grid size-6 place-items-center rounded-full bg-white text-navy shadow transition-transform duration-300 ease-out",
            dark ? "translate-x-6" : "translate-x-0",
          )}
        >
          {dark ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
        </span>
      </span>
    </button>
  );
}
