/**
 * "Chrome on Windows": a short, human description of the browser that signed in, taken from its user-agent text.
 * It is only a label for the "new sign-in" email and for telling devices apart: nothing here identifies a person.
 */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = String(userAgent ?? "");
  if (!ua) return "an unknown device";
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\/|FxiOS\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl\/|python|node|axios|okhttp/i.test(ua) ? "a program" : "a browser";
  const system = /iPhone|iPad|iPod/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "a Mac" : /CrOS/.test(ua) ? "ChromeOS" : /Linux|X11/.test(ua) ? "Linux" : "";
  return system ? `${browser} on ${system}` : browser;
}
