import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

/** One suggested place, from the free Open-Meteo place service (it also knows the elevation). */
export type PlaceHit = {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
  elevation?: number;
  postcodes?: string[];
};

export const placeLabel = (h: PlaceHit) => [h.name, h.admin1, h.country].filter(Boolean).join(", ");

/** Looks like coordinates (digits, a comma, a dot): nothing to suggest. */
const looksLikeCoordinates = (q: string) => /^[\s\d.,+-]+$/.test(q);

async function search(q: string, signal: AbortSignal): Promise<PlaceHit[]> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(q)}`, { signal });
  if (!r.ok) return [];
  const data = (await r.json()) as { results?: PlaceHit[] };
  return (data.results ?? []).filter((h) => Number.isFinite(Number(h.latitude)) && Number.isFinite(Number(h.longitude)));
}

/**
 * A text box that suggests places as you type, letter by letter, in a dropdown under the box (towns and postal codes; a street address
 * is still looked up with the Find / Search button). Choosing a suggestion calls `onPick`. Enter with nothing chosen calls `onEnter`.
 */
export function PlaceInput({
  id,
  value,
  onChange,
  onPick,
  onEnter,
  placeholder,
  className,
}: {
  id?: string;
  value: string;
  onChange: (text: string) => void;
  onPick: (hit: PlaceHit) => void;
  onEnter?: () => void;
  placeholder?: string;
  className?: string;
}) {
  const listId = useId();
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const ctl = useRef<AbortController | null>(null);
  const typed = useRef(false); // suggestions only for what the person typed, not for a value set by code

  useEffect(() => {
    window.clearTimeout(timer.current);
    const q = value.trim();
    if (!typed.current || q.length < 2 || looksLikeCoordinates(q)) {
      setHits([]);
      setOpen(false);
      return;
    }
    timer.current = window.setTimeout(async () => {
      const mine = ++seq.current;
      ctl.current?.abort();
      ctl.current = new AbortController();
      try {
        const found = await search(q, ctl.current.signal);
        if (mine !== seq.current) return; // a newer search is already under way
        setHits(found);
        setOpen(found.length > 0);
        setActive(-1);
      } catch {
        /* a cancelled or failed search just shows no list */
      }
    }, 300);
    return () => window.clearTimeout(timer.current);
  }, [value]);

  function choose(hit: PlaceHit) {
    typed.current = false;
    setOpen(false);
    setActive(-1);
    onPick(hit);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0 && hits[active]) choose(hits[active]);
      else {
        setOpen(false);
        onEnter?.();
      }
    }
  }

  return (
    <div className="relative min-w-0 flex-1">
      <input
        id={id}
        value={value}
        onChange={(e) => {
          typed.current = true;
          onChange(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        placeholder={placeholder}
        className={className}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-line bg-card p-1.5 shadow-[0_12px_28px_rgba(7,21,48,0.22)]"
        >
          {hits.map((h, i) => (
            <li
              key={`${h.latitude},${h.longitude},${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(h);
              }}
              onMouseMove={() => setActive(i)}
              className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-ink", i === active && "bg-brand-soft")}
            >
              <span>{placeLabel(h)}</span>
              {h.postcodes?.length ? <span className="shrink-0 text-xs text-muted">{h.postcodes[0]}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
