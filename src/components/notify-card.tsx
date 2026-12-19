import { useState } from "react";
import { toast } from "sonner";
import { saveNotifyPrefs } from "@/lib/platform/api";

type Prefs = { team: boolean; silent: boolean; signin: boolean };

const CHOICES: { key: keyof Prefs; title: string; text: string }[] = [
  { key: "team", title: "Team news", text: "Someone joins a team you lead, or a station is shared with your team." },
  { key: "silent", title: "Station stopped reporting", text: "One email when a station of yours goes quiet for hours, and one when it is back." },
  { key: "signin", title: "New sign-in", text: "Your account is signed in from a kind of browser or device we have not seen before." },
];

/**
 * The account page's "Emails" card: the optional emails, each on its own switch (saved as soon as it is changed).
 * Security emails (admin rights, suspension, two-step sign-in, a replaced station key, ...) are always sent.
 */
export function NotifyCard({ initial }: { initial: Prefs }) {
  const [prefs, setPrefs] = useState<Prefs>(initial);
  const [busy, setBusy] = useState(false);

  async function change(key: keyof Prefs, on: boolean) {
    const next = { ...prefs, [key]: on };
    setPrefs(next);
    setBusy(true);
    try {
      await saveNotifyPrefs({ data: next });
      toast.success("Saved");
    } catch (e) {
      setPrefs(prefs);
      toast.error(e instanceof Error ? e.message : "Could not save that");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="emails" className="mt-4 rounded-2xl border border-line bg-card p-5" data-testid="notify-card">
      <h2 className="font-display text-xl">Emails</h2>
      <p className="mt-1 text-sm text-muted">Choose which optional emails you get. Emails about your account's security, such as admin rights or a replaced station key, are always sent.</p>
      <ul className="mt-3 grid gap-3">
        {CHOICES.map((c) => (
          <li key={c.key}>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-kelp"
                checked={prefs[c.key]}
                disabled={busy}
                onChange={(e) => void change(c.key, e.target.checked)}
              />
              <span>
                <span className="font-medium">{c.title}</span>
                <span className="block text-muted">{c.text}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
