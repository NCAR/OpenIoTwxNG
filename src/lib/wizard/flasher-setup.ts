/**
 * Has the person already done the flasher's first page? The flasher (a plain page of its own) keeps what it was given in this
 * browser tab, under `iotwx_setup`, and its flashing page needs it. Browser only; false when the browser would not say.
 */
export function hasFlasherSetup(): boolean {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem("iotwx_setup") || "null") as { device?: unknown; config?: unknown } | null;
    return Boolean(saved && saved.device && saved.config && typeof saved.config === "object");
  } catch {
    return false;
  }
}
