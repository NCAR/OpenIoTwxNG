/** Team rules that need no database (shared by the server and the pages, and tested in teams.test.ts). */
export type TeamRole = "leader" | "member";

/** What a person can do for a team. Shown beside their name so the leader knows who to ask. */
export const SKILLS = [
  { id: "print", label: "Has a 3D printer" },
  { id: "build", label: "Builds and solders" },
  { id: "install", label: "Can install outdoors" },
  { id: "data", label: "Works with the data" },
] as const;

export type SkillId = (typeof SKILLS)[number]["id"];

export const skillLabel = (id: string): string => SKILLS.find((s) => s.id === id)?.label ?? id;

/** Only known skills, once each, in the usual order. Anything else is dropped. */
export function cleanSkills(input: unknown): SkillId[] {
  const asked = new Set(Array.isArray(input) ? input.map(String) : []);
  return SKILLS.filter((s) => asked.has(s.id)).map((s) => s.id);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The address as it is stored and compared: trimmed and lower case. Null when it is not an email address. */
export function normalizeEmail(input: string): string | null {
  const e = input.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

/** "ma***@asu.edu": enough for the person to recognise their own address, not enough for anyone else to learn it. */
export function maskEmail(email: string): string {
  const [local, domain = ""] = email.split("@");
  return `${local.slice(0, 2)}${"*".repeat(Math.max(1, Math.min(local.length - 2, 5)))}@${domain}`;
}

/** Tasks that call for a particular skill, so the board can point the leader at the right people. */
export function skillForTask(taskId: string): SkillId | null {
  if (taskId === "build-print" || taskId === "build-collective") return "print";
  return null;
}

/** Leaders hand out tasks; anyone in the team can take one that has nobody yet. */
export const canAssign = (role: TeamRole): boolean => role === "leader";

/** Who may tick a task: a leader, or the person it is given to. */
export const canTick = (i: { role: TeamRole; userId: string; assignee: string | null }): boolean =>
  i.role === "leader" || i.assignee === i.userId;

/** Who may take an unassigned task for themselves. */
export const canClaim = (i: { assignee: string | null }): boolean => i.assignee === null;

export const INVITE_DAYS = 14;
export const MAX_PENDING_INVITES = 50;
export const MAX_MEMBERS = 100;
export const TASK_ID = /^[a-z0-9_-]{1,60}$/;
