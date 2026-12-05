import type { NavId } from "./navigation.ts";
import type { ChatAction } from "./nudge.ts";

/**
 * What the chat says when it has taken someone to a page: a few lines on what to do there, and buttons. It does not repeat the planning question it was
 * on; the person can carry on with the questions with one button. Written text only (nothing is generated), and only for pages whose content is known.
 */
export type PageGuide = { text: string; actions: ChatAction[] };

export function pageGuide(id: NavId | "station"): PageGuide | null {
  switch (id) {
    case "flash":
      return {
        text:
          "You're in the flasher. Here's how it goes:\n" +
          "1. At the top, name your station. That registers it and makes its key, so there is nothing to copy.\n" +
          "2. Type your Wi-Fi name and password.\n" +
          "3. Plug the board into the computer with a USB cable that carries data (Chrome or Edge), press Connect device, then Flash firmware.\n" +
          "4. Wait for the green message. It takes a few minutes, and the slow part is normal. Then power the board where it will live.\n" +
          "Tell me when it's flashed and I'll take you to the next step.",
        actions: [{ label: "I've flashed the board", mark: "flash" }],
      };
    case "deploy":
      return {
        text:
          "This is Deploy and Publish. Your station shows \"Reporting\" as soon as its first reading arrives, a couple of minutes after the board is powered on. Below that you choose who can see it, and you can join the NCAR research network if you want to (it's optional).",
        actions: [],
      };
    case "analysis":
      return {
        text: "This is Analysis. It puts who lives around your station, what they already breathe, and your station's readings side by side, with decision cards for the concerns you named. Tell me when you've looked at it and I'll tick it.",
        actions: [{ label: "I've looked at it", mark: "analysis" }],
      };
    case "forecast":
      return {
        text: "This is the forecast. It runs a short forecast for your station's point and draws it next to what the station recorded. Tell me when you've looked at it and I'll tick it.",
        actions: [{ label: "I've looked at it", mark: "forecast" }],
      };
    case "track":
      return {
        text: "This is Track and Forecast. Watch the station's history and latest readings, then look a day ahead.",
        actions: [],
      };
    case "plan":
      return {
        text: "This is your plan. \"Your road to data\" at the top shows where you are: tick the steps you've done, or just tell me. Save the plan when you're happy with it, and Share plan gives you a link and a QR code.",
        actions: [],
      };
    case "map":
      return {
        text: "This is the network map. It shows the stations that are shared with the NCAR research network. Yours appears here once it has a location and has joined the network.",
        actions: [],
      };
    case "library":
      return {
        text: "This is the Library: the manuals, the print files for the housing, and the assembly guide. Use it for printing the housing and putting the parts in it.",
        actions: [],
      };
    case "wizard":
      return {
        text: "This is the Wizard, the survey page by page. I can ask you the same questions here in the chat if you'd rather talk it through.",
        actions: [],
      };
    case "gdex":
      return {
        text: "This is the GDEX page. It shows how a station on a roof can get its data into NSF NCAR's GDEX archive, and you opt in from your own station's page. It's optional.",
        actions: [],
      };
    case "stations":
      return {
        text: "This is My system: your stations and your saved plans. Open a saved plan to carry on with it, or press Share on one to get its link and QR code.",
        actions: [],
      };
    default:
      return null;
  }
}
