/**
 * Hand a registered station to the browser flasher: its name, this site's address and its key.
 *
 * The flasher is a plain page of its own, so the settings travel inside this browser tab (sessionStorage, which is not sent
 * anywhere and ends with the tab). The key is never put in the address. The flasher then only asks for the Wi-Fi name and
 * password. Returns false when the browser would not keep the settings (nothing is changed then).
 */
export function openFlasherForStation({ slug, key, from }: { slug: string; key: string; from?: "plan" }): boolean {
  try {
    sessionStorage.setItem(
      "iotwx_setup",
      JSON.stringify({
        device: "esp32",
        station: slug,
        config: { id: slug.slice(0, 47), up_mode: "https", up_host: window.location.host, up_path: "/api/ingest", up_key: key },
      }),
    );
  } catch {
    return false;
  }
  window.location.href = `${import.meta.env.BASE_URL}flash-wizard/index.html?device=esp32&link=wifi${from === "plan" ? "&from=plan" : ""}`;
  return true;
}
