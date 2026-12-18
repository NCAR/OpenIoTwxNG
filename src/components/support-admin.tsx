import { useRef, useState } from "react";
import { toast } from "sonner";
import { confirmDialog } from "@/components/confirm-dialog";
import { Notice, btnGhost, btnPrimary } from "@/components/platform-ui";
import { supportAdminDelete, supportAdminList, supportAdminReply, supportAdminSaveEmail, supportAdminSetStatus } from "@/lib/support/api";
import { ATTACHMENT_TYPES, REPLY_LIMITS, SUPPORT_TOPICS, supportMailto, validateReply } from "@/lib/support/info";
import { ago, useAsync } from "@/lib/platform/hooks";
import { cn } from "@/lib/utils";

const input = "min-h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm";
const topicLabel = (id: string) => SUPPORT_TOPICS.find((t) => t.id === id)?.label ?? id;

const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error(`Could not read ${f.name}`));
    r.readAsDataURL(f);
  });

/** The answer box for one message: text, optional files, and a tick to mark the message handled. Sent from the site's no-reply address. */
function ReplyBox({ id, to, from, replyTo, onSent, onClose }: { id: string; to: string; from: string; replyTo: string | null; onSent: () => Promise<void>; onClose: () => void }) {
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [handled, setHandled] = useState(true);
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const problem = body.trim() || files.length ? validateReply(body || "x", files.map((f) => ({ name: f.name, size: f.size }))) : null;

  async function send() {
    const why = validateReply(body, files.map((f) => ({ name: f.name, size: f.size })));
    if (why) return toast.error(why);
    setBusy(true);
    try {
      const encoded = await Promise.all(files.map(async (f) => ({ name: f.name, data: await toBase64(f) })));
      await supportAdminReply({ data: { id, body, markHandled: handled, files: encoded } });
      toast.success(`Answer sent to ${to}`);
      await onSent();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not send");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 grid gap-3 rounded-xl border border-line bg-paper p-3">
      <p className="text-xs text-muted">
        Sent to <strong className="text-ink">{to}</strong> from <strong className="text-ink">{from}</strong>.{" "}
        {replyTo ? <>If they answer, it goes to {replyTo}.</> : <span className="text-copper">No support address is set above, so if they answer, nobody will get it.</span>}
      </p>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={6}
        maxLength={REPLY_LIMITS.bodyMax}
        aria-label="Your answer"
        placeholder="Write your answer. Their own message is quoted underneath it automatically."
        className="w-full rounded-lg border border-line bg-card px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={pick}
          type="file"
          multiple
          hidden
          accept={Object.keys(ATTACHMENT_TYPES).map((e) => `.${e}`).join(",")}
          onChange={(e) => {
            // Take the files out before the field is cleared: the update below runs later.
            const picked = Array.from(e.target.files ?? []);
            e.target.value = "";
            setFiles((cur) => [...cur, ...picked].slice(0, REPLY_LIMITS.files + 1));
          }}
        />
        <button type="button" className={btnGhost} disabled={busy || files.length >= REPLY_LIMITS.files} onClick={() => pick.current?.click()}>
          Attach a file
        </button>
        <span className="text-xs text-muted">Up to {REPLY_LIMITS.files} files, {REPLY_LIMITS.fileBytes / 1024 / 1024} MB each (pdf, images, text, csv, zip, Office).</span>
      </div>
      {files.length ? (
        <ul className="grid gap-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-card px-3 py-1.5 text-sm">
              <span className="min-w-0 truncate">
                {f.name} <span className="text-xs text-muted">{fileSize(f.size)}</span>
              </span>
              <button type="button" className="text-xs text-copper underline" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {problem ? <p role="alert" className="text-xs text-copper">{problem}</p> : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={handled} onChange={(e) => setHandled(e.target.checked)} className="size-4 accent-[var(--color-kelp)]" />
        Mark this message handled when the answer is sent
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={busy || !body.trim() || Boolean(problem)} onClick={() => void send()}>
          {busy ? "Sending…" : "Send answer"}
        </button>
        <button type="button" className={btnGhost} disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The support inbox: messages from /contact, newest first, and the address they are emailed to. */
export function SupportAdmin() {
  const inbox = useAsync(() => supportAdminList(), [], 20000);
  const d = inbox.data;
  const [address, setAddress] = useState<string | null>(null);
  const [replying, setReplying] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      await inbox.reload(); // show the new state first, then say it worked
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work");
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <div>{inbox.error ? <Notice>{inbox.error}</Notice> : <p className="text-muted">Loading…</p>}</div>;
  const shown = address ?? d.address.email ?? "";
  const source = d.address.source === "admin" ? "set here" : d.address.source === "env" ? "from SUPPORT_EMAIL on the server" : null;

  return (
    <div className="grid gap-8">
      <section aria-labelledby="support-address">
        <h2 id="support-address" className="font-display text-2xl">
          Support email address
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Messages from the contact page are saved here and emailed to this address, with the sender as the reply-to. It is shown on the contact page and in the chat.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 basis-64 gap-1 text-sm">
            Address
            <input value={shown} onChange={(e) => setAddress(e.target.value)} placeholder="support@your-domain" className={input} />
          </label>
          <button
            className={btnPrimary}
            disabled={busy || address === null}
            onClick={() => void run(async () => { await supportAdminSaveEmail({ data: { email: shown } }); setAddress(null); }, shown.trim() ? "Saved" : "Cleared")}
          >
            Save
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          {d.address.email ? <>Active: {d.address.email} ({source}).</> : <>No address is set, so no address is shown and nothing is emailed. Messages still arrive below.</>}{" "}
          {d.smtp ? "Email sending is configured." : <span className="text-copper">Email sending is not configured (set SMTP_URL on the server), so messages are only kept here.</span>}
        </p>
      </section>

      <section aria-labelledby="support-inbox">
        <h2 id="support-inbox" className="font-display text-2xl">
          Messages{" "}
          <span className={cn("align-middle rounded-full px-2.5 py-0.5 font-sans text-xs", d.newCount ? "bg-kelp text-paper" : "border border-line text-muted")}>{d.newCount} new</span>
        </h2>
        {d.messages.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing yet. Messages sent from the contact page appear here.</p> : null}
        <ul className="mt-3 grid gap-3">
          {d.messages.map((m) => (
            <li key={m.id} className={cn("rounded-2xl border bg-card p-4", m.status === "new" ? "border-kelp" : "border-line")}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p>
                  <strong>{m.name}</strong>{" "}
                  <a className="text-kelp underline underline-offset-4" href={supportMailto(m.email, `Re: ${topicLabel(m.topic)}`)}>
                    {m.email}
                  </a>
                </p>
                <p className="text-xs text-muted" title={new Date(m.created_at).toLocaleString()}>
                  {ago(m.created_at)}
                </p>
              </div>
              <p className="mt-1 text-xs text-muted">
                {topicLabel(m.topic)}
                {m.page ? ` · from ${m.page}` : ""}
                {m.user_id ? " · signed in" : ""}
                {" · "}
                {m.emailed ? "emailed" : <span className="text-copper">not emailed{m.email_error ? `: ${m.email_error}` : ""}</span>}
              </p>
              <p className="mt-3 whitespace-pre-wrap text-sm">{m.message}</p>
              {m.replies.map((r) => (
                <div key={r.id} className="mt-3 rounded-xl border-l-4 border-kelp bg-paper px-3 py-2 text-sm">
                  <p className="text-xs text-muted" title={new Date(r.created_at).toLocaleString()}>
                    {r.sent_by_name || "An admin"} answered · {ago(r.created_at)}
                    {r.files.length ? ` · ${r.files.length} ${r.files.length === 1 ? "file" : "files"}: ${r.files.map((f) => f.name).join(", ")}` : ""}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{r.body}</p>
                </div>
              ))}
              <div className="mt-3 flex flex-wrap gap-2">
                {m.status === "new" ? (
                  <button className={btnPrimary} disabled={busy} onClick={() => void run(() => supportAdminSetStatus({ data: { id: m.id, status: "handled" } }), "Marked handled")}>
                    Mark handled
                  </button>
                ) : (
                  <button className={btnGhost} disabled={busy} onClick={() => void run(() => supportAdminSetStatus({ data: { id: m.id, status: "new" } }), "Reopened")}>
                    Reopen
                  </button>
                )}
                <button className={btnPrimary} disabled={busy || !d.smtp} title={d.smtp ? undefined : "Email sending is not set up on the server"} onClick={() => setReplying(replying === m.id ? null : m.id)}>
                  {replying === m.id ? "Close reply" : m.replies.length ? "Reply again" : "Reply"}
                </button>
                <button
                  className={btnGhost}
                  disabled={busy}
                  onClick={async () => {
                    if (await confirmDialog({ title: "Delete this message?", message: `The message from ${m.name} is deleted for good.`, confirmLabel: "Delete message", danger: true })) {
                      void run(() => supportAdminDelete({ data: { id: m.id } }), "Deleted");
                    }
                  }}
                >
                  Delete
                </button>
              </div>
              {replying === m.id ? (
                <ReplyBox id={m.id} to={m.email} from={d.from} replyTo={d.address.email} onSent={() => inbox.reload()} onClose={() => setReplying(null)} />
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
