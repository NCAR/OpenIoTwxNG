import { useDraft } from "@/lib/wizard/store";

/**
 * What this browser tab keeps about one person, and must not hand to the next: the settings the flasher was given (including the station key), the
 * conversation with the chat, which suggestions were made, and which saved plan their progress belongs to. The plan draft is different: it is made
 * signed out too and belongs to the device, so signing out keeps it. It is only cleared when a different person signs in on the same device.
 */
const SESSION_KEYS = ["iotwx_setup", "iotwx_chat_v1", "iotwx_chat_seen"];
const LOCAL_KEYS = ["openiotwx-plan-id"];
const LAST_USER = "iotwx_last_user";

export function forgetSessionData() {
  try {
    for (const k of SESSION_KEYS) window.sessionStorage.removeItem(k);
    for (const k of LOCAL_KEYS) window.localStorage.removeItem(k);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

/**
 * Called with who is signed in. If it is a different person from the last one on this device, everything kept about the last one goes, the plan draft
 * included. The same person coming back keeps everything.
 */
export function noteSignedInUser(id: string) {
  try {
    const last = window.localStorage.getItem(LAST_USER);
    if (last && last !== id) {
      forgetSessionData();
      useDraft.getState().reset();
    }
    window.localStorage.setItem(LAST_USER, id);
  } catch {
    /* storage unavailable: nothing to compare */
  }
}
