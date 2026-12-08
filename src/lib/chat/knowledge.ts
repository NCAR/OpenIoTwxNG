import type { NavId } from "./navigation.ts";

/**
 * Approved answers to "what is ...?" questions.
 *
 * The chat does not make these up. Every answer here is written text with its source: either the owner's own wording on a page of NSF NCAR (for
 * GDEX and the organisations behind it), or this site's own description of how it works. The language model, when there is one, can only point
 * at an entry by its id; it never writes an answer. A question that matches nothing here gets "I don't have an approved answer for that" and a way
 * to ask a person, not a guess.
 *
 * Sources used for the NSF NCAR wording (read 2026-12-04):
 *   GDEX, "About GDEX" (https://gdex.ucar.edu/about-gdex/): the definition of GDEX, why use it, who can access it, DECS and CoreTrustSeal, as given by
 *     the project owner from that page. Quoted as written.
 *   CISL news, "The Geoscience Data Exchange: Unifying Earth System Science Data at NSF NCAR", and CISL, "The NSF NCAR Data Commons Initiative".
 * The GDEX submission pages could not be opened by the tool used to prepare this list, so what is said about submitting, DOIs and how long data is
 * kept follows NSF NCAR's search summaries of those pages, says so, and points to the help desk. Have NSF NCAR confirm that wording.
 */

export type KnowledgeSource = { label: string; url: string };

export type KnowledgeEntry = {
  id: string;
  /** A few words, for the list of topics the chat can explain. */
  title: string;
  /** What a question about it looks like: the words that name it. */
  match: RegExp[];
  answer: string;
  source?: KnowledgeSource;
  /** A place to open for more (or to do it). */
  go?: { id: NavId | "station"; label: string };
};

const CISL_NEWS: KnowledgeSource = {
  label: "NSF NCAR CISL: The Geoscience Data Exchange",
  url: "https://www.cisl.ucar.edu/news/geoscience-data-exchange-unifying-earth-system-science-data-nsf-ncar",
};
const DATA_COMMONS: KnowledgeSource = {
  label: "NSF NCAR CISL: The Data Commons Initiative",
  url: "https://www.cisl.ucar.edu/projects/nsf-ncar-data-commons-initiative",
};
const GDEX_SITE: KnowledgeSource = { label: "GDEX (gdex.ucar.edu)", url: "https://gdex.ucar.edu/" };
const GDEX_ABOUT: KnowledgeSource = { label: "About GDEX (gdex.ucar.edu)", url: "https://gdex.ucar.edu/about-gdex/" };
const GDEX_SUBMIT: KnowledgeSource = { label: "GDEX: dataset submission", url: "https://gdex.ucar.edu/resources/daas/" };
const OPENIOTWX_DOCS: KnowledgeSource = { label: "OpenIoTwx guide", url: "https://ncar.github.io/openiotwx/guide/" };

export const KNOWLEDGE: KnowledgeEntry[] = [
  // ── NSF NCAR and GDEX ──────────────────────────────────────────────────────────────────────────────────────────────
  {
    id: "gdex",
    title: "GDEX",
    match: [/\bgdex\b/i, /\bgeoscience data exchange\b/i],
    answer:
      "The Geoscience Data Exchange (GDEX) is NSF NCAR's Findable, Accessible, Interoperable, and Reusable (FAIR) and CoreTrustSeal certified data commons for Earth System Science. It brings together datasets, model output, and analysis tools in one platform designed to help researchers, students, and collaborators easily find, access, and work with scientific data. (That is GDEX's own description of itself.)",
    source: GDEX_ABOUT,
  },
  {
    id: "gdex-why",
    title: "Why use GDEX",
    match: [/\bwhy\b.*\bgdex\b/i, /\bgdex\b.*\b(good for|benefits?|advantages?|useful|worth)\b/i, /\bwhat (does|can) gdex (do|offer|give)\b/i],
    answer:
      "GDEX describes itself as helping you focus on science, not setup: explore analysis-ready datasets and models; connect directly to NSF NCAR's computing systems (Derecho, Casper and CIRRUS) for faster analysis; use standardized, well-documented data; search richly described, curated datasets; collaborate and share findings in an open, trusted environment; and train and test machine learning models for Earth System Science. It says every dataset and model in GDEX meets rigorous standards for quality, transparency, and long-term preservation.",
    source: GDEX_ABOUT,
  },
  {
    id: "gdex-access",
    title: "Who can use GDEX",
    match: [/\b(who|how)\b.*\b(access|use|get into|log ?in|allocation)\b.*\bgdex\b/i, /\bgdex\b.*\b(access|allocations?|who can)\b/i],
    answer:
      "GDEX says it is accessible to US researchers through a range of allocations opportunities. Finding and using the data is open to researchers, students and collaborators. For the details of access and allocations, ask the NSF NCAR Research Data Help Desk: datahelp@ucar.edu.",
    source: GDEX_ABOUT,
  },
  {
    id: "coretrustseal",
    title: "CoreTrustSeal",
    match: [/\bcore ?trust ?seal\b/i, /\bworld data system\b/i, /\bcertified repository\b/i],
    answer:
      "GDEX says it is a CoreTrustSeal Certified Repository and a regular member of the World Data System. CoreTrustSeal is an international, community-based, non-governmental, non-profit organization promoting sustainable and trustworthy data infrastructures. For transparency it publishes a public version of each certified repository's application, including GDEX's.",
    source: GDEX_ABOUT,
  },
  {
    id: "gdex-here",
    title: "Publishing to GDEX from this site",
    match: [/\b(publish|publishing|send|share|sharing|submit)\b.*\bgdex\b/i, /\bgdex\b.*\b(opt[- ]?in|consent|steward|release|monthly|publish)\b/i],
    answer:
      "On this site, GDEX is an opt-in and it is off until you turn it on. A station can go in only when it is in the NCAR research network, has a location, and its owner has named a steward and chosen a licence. Releases are built from the readings of consenting stations, and anything you keep back from NCAR is left out. Every consent and every change is added to the station's sharing record, and you can withdraw at any time.",
    go: { id: "gdex", label: "Open the GDEX page" },
  },
  {
    id: "fair",
    title: "FAIR data",
    match: [/\bfair\b(?!\s*(?:enough|share|play))/i],
    answer:
      "FAIR stands for Findable, Accessible, Interoperable, and Reusable. It is a set of aims for research data: that people can find it, get at it, combine it with other data, and use it again. GDEX describes itself as a FAIR and CoreTrustSeal certified data commons, and NSF NCAR says its overarching goal is to make Earth system science data more FAIR.",
    source: GDEX_ABOUT,
  },
  {
    id: "gdex-submit",
    title: "How data gets into GDEX",
    match: [/\b(how|can|do|where)\b.*\b(submit|deposit|add|put|upload)\b.*\b(dataset|data)\b.*\bgdex\b/i, /\bgdex\b.*\b(submission|deposit agreement|dda)\b/i, /\b(submit|deposit)\b.*\bgdex\b/i],
    answer:
      "NSF NCAR's GDEX pages describe a submission request, a Data Deposit Agreement that must be signed before data is taken in, and a review of each dataset (submitting does not guarantee it is accepted). They also say smaller datasets can go to NSF NCAR's Zenodo community instead. That process has been changing, so for the current steps ask the NSF NCAR Research Data Help Desk: datahelp@ucar.edu. Data from your stations on this site goes through the opt-in on the GDEX page here.",
    source: GDEX_SUBMIT,
    go: { id: "gdex", label: "Open the GDEX page" },
  },
  {
    id: "gdex-doi",
    title: "DOIs for datasets",
    match: [/\bdois?\b/i, /\bdigital object identifier\b/i, /\bcite\b.*\b(dataset|data)\b/i],
    answer:
      "A DOI (digital object identifier) is a permanent address for a dataset, used to cite it. NSF NCAR's GDEX pages say that after a dataset is taken in, a specialist checks its metadata and a DOI is minted through DataCite, and the DOI is in the confirmation email. For questions about DOIs ask datahelp@ucar.edu.",
    source: GDEX_SITE,
  },
  {
    id: "gdex-retention",
    title: "How long GDEX keeps data",
    match: [/\bhow long\b.*\b(gdex|keep|kept|preserve|stored|archive)\b/i, /\b(retention|preserved? for)\b/i],
    answer:
      "GDEX says every dataset in it meets rigorous standards for quality, transparency, and long-term preservation. The pages I know of give different figures for the minimum number of years a dataset is kept, so I won't quote a number. The NSF NCAR Research Data Help Desk can tell you the current commitment: datahelp@ucar.edu.",
    source: GDEX_ABOUT,
  },
  {
    id: "gdex-help",
    title: "Contacting GDEX help",
    match: [/\b(contact|reach|email|e-mail|help ?desk|who do i (ask|call|write))\b.*\b(gdex|data ?help|research data)\b/i, /\bdata ?help\b/i, /\bresearch data help ?desk\b/i],
    answer:
      "The NSF NCAR Research Data Help Desk handles GDEX questions: datahelp@ucar.edu, or datahelp.ucar.edu. It is monitored by NSF NCAR's Data Engineering and Curation Services staff. For questions about this site, use Contact support.",
    source: DATA_COMMONS,
  },
  {
    id: "nsf-ncar",
    title: "NSF NCAR",
    match: [/\b(nsf )?ncar\b(?!\s*(network|research network))/i, /\bucar\b/i],
    answer:
      "NSF NCAR is the U.S. National Science Foundation National Center for Atmospheric Research, a center for studying the atmosphere and the Earth system. GDEX is its research data platform, and OpenIoTwx is an open source NSF NCAR community project for building and sharing low-cost environmental sensing stations.",
    source: DATA_COMMONS,
  },
  {
    id: "cisl",
    title: "CISL",
    match: [/\bcisl\b/i, /\bcomputational and information systems lab/i],
    answer:
      "CISL is NSF NCAR's Computational and Information Systems Lab. A united team from CISL built GDEX, and CISL also runs the on-premises cloud, CIRRUS, that this site runs on.",
    source: CISL_NEWS,
  },
  {
    id: "decs",
    title: "DECS",
    match: [/\bdecs\b/i, /\bdata engineering and curation\b/i],
    answer:
      "GDEX is maintained by the Data Engineering and Curation Services (DECS) team of the Computational and Information Systems Laboratory at the NSF National Center for Atmospheric Research. Its mission is to support atmospheric and related sciences research by maintaining and developing GDEX and reinforcing its utility with expert consulting: managing an archive built over 60+ years, supporting long-term preservation of irreplaceable data, acquiring data that extends essential ongoing datasets, expanding GDEX with new community reference datasets, improving how people discover and access data, and supporting NCAR researchers' data management.",
    source: GDEX_ABOUT,
  },
  {
    id: "data-commons",
    title: "NSF NCAR Data Commons Initiative",
    match: [/\bdata commons\b/i],
    answer:
      "The NSF NCAR Data Commons Initiative advances FAIR data access by establishing shared infrastructure, standardized formats, and metadata-rich services. Its overarching goal is to enable scalable, analysis-ready access to scientific data, and GDEX is the platform built as part of its Phase 2.",
    source: DATA_COMMONS,
  },
  {
    id: "cirrus",
    title: "CIRRUS",
    match: [/\bcirrus\b/i],
    answer:
      "CIRRUS is NSF NCAR's on-premises cloud, run by CISL. This site runs on it, and the Forecast page can run the CREDIT model on it.",
    source: CISL_NEWS,
  },
  {
    id: "credit",
    title: "CREDIT forecasts",
    match: [/\bcredit\b(?!\s*card)/i],
    answer:
      "CREDIT is NSF NCAR's AI Earth-system model. The Forecast page runs it for the point your station stands on and draws the result next to what the station recorded. You don't need to be a modeler: pick where the run happens, ask for a run, and read the cards.",
    go: { id: "forecast", label: "Open the forecast" },
  },
  // ── this site ──────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    id: "openiotwx",
    title: "OpenIoTwx",
    match: [/\bopeniotwx\b/i, /\bopen iotwx\b/i, /\bthis (site|project|platform)\b/i],
    answer:
      "OpenIoTwx is an open source NSF NCAR community project for building low-cost weather and environment stations. This site takes you from a short survey to a plan, a station you flash and register, its data, an analysis of the place, and a forecast, and lets you share what you choose with the NCAR research network and GDEX.",
    source: { label: "OpenIoTwx", url: "https://ncar.github.io/openiotwx/" },
  },
  {
    id: "roadmap",
    title: "The steps from idea to data",
    match: [/\b(roadmap|road map|the steps|all the steps|how does (this|it) work|where do i start|how do i get started|get started|what('s| is) the process)\b/i],
    answer:
      "The road from an idea to data has ten steps: 1. Survey (the questions). 2. Plan. 3. Order the parts. 4. Print the housing. 5. Put the parts in their housing. 6. Flash the microcontroller. 7. Deploy and Publish: register the device and see its data (sharing with NCAR is optional). 8. Publish to GDEX (optional). 9. Look at the analysis of your data. 10. Look at the forecast. Your plan page shows where you are and saves your progress, and you can tell me what you've done and ask what's next.",
    go: { id: "plan", label: "Open my plan" },
  },
  {
    id: "plan",
    title: "What a plan is",
    match: [/\b(what('s| is) (a|the|my) )?(draft )?plan\b(?!\s*(a|my|to|for))/i],
    answer:
      "Your plan is what the survey writes for you: the station that fits your place, its sensors and wiring, a checklist, goal posts you can edit, and the known add-on prices. You can save it (each save is a plan of its own, private until you share it) and share any saved plan with a link or QR code.",
    go: { id: "plan", label: "Open my plan" },
  },
  {
    id: "station",
    title: "Station",
    match: [/\bwhat('s| is) (a )?station\b(?! ?key)/i, /\bstations?\b.*\bmean\b/i],
    answer:
      "A station is one weather or environment sensor setup (a microcontroller board with its sensors in a housing) registered on this site. Registering gives it a page for its readings and a secret key it uses to send them.",
    go: { id: "stations", label: "Open My system" },
  },
  {
    id: "station-key",
    title: "Station key (API key)",
    match: [/\b(station|api|upload) ?key\b/i, /\bwhat('s| is) (the |my )?key\b/i],
    answer:
      "The station key is the secret that lets one board send readings to its station. The flasher puts it on the board for you, so there is nothing to copy. It is shown only when it is made. If you make a new one, the old one stops working, and the board has to be flashed again.",
  },
  {
    id: "flasher",
    title: "The flasher",
    match: [/\b(flasher|flashing)\b/i, /\bwhat does flash(ing)? mean\b/i],
    answer:
      "The flasher is a page that writes the firmware and your settings to the Atom Lite from your browser, over a USB cable. You need Chrome or Edge on a computer and a cable that carries data, not only power. You name the station, type the Wi-Fi name and password, connect the board and press Flash. A slow flash is normal: it takes a few minutes.",
    go: { id: "flash", label: "Open the flasher" },
  },
  {
    id: "atom-lite",
    title: "M5Stack Atom Lite",
    match: [/\batom ?lite\b/i, /\bm5 ?stack\b/i, /\besp32\b/i],
    answer:
      "The M5Stack Atom Lite is the small ESP32 microcontroller board that new stations use. It reads the sensors and sends the readings over Wi-Fi (or a cable with the PoE base). Stations already in the field on the RP2040 radio board keep their classic firmware.",
    source: OPENIOTWX_DOCS,
  },
  {
    id: "mqtt",
    title: "MQTT",
    match: [/\bmqtt\b/i, /\bdevice id\b/i],
    answer:
      "MQTT is a light messaging protocol that small devices use to send readings through a broker. New Atom Lite stations upload over HTTPS with their station key instead, so most people never need MQTT. A Raspberry Pi gateway does not need it either: it sends the radio stations' readings over HTTPS with a station key. MQTT is only for boards that publish to a broker, and the MQTT device ID, under Advanced on the station page, links such a board to its station.",
  },
  {
    id: "pi-gateway",
    title: "Raspberry Pi gateway",
    match: [/\b(raspberry pi|pi gateway|gateway)\b/i, /\blora\b/i],
    answer:
      "LoRa is a long-range radio. Radio stations have no network of their own: a Raspberry Pi gateway hears their packets and forwards the readings to this site. Only the radio build needs one.",
    go: { id: "wizard", label: "Open the Wizard" },
  },
  {
    id: "poe",
    title: "Power over Ethernet",
    match: [/\bpoe\b/i, /\bpower over ethernet\b/i],
    answer:
      "Power over Ethernet (PoE) brings power and network to a station over one network cable, using the PoE base. If you use Wi-Fi and a wall plug or solar panel, you don't need it.",
  },
  {
    id: "ncar-network",
    title: "The NCAR research network",
    match: [/\bncar (research )?network\b/i, /\bresearch network\b/i, /\bjoin(ing)? (the )?(ncar|network)\b/i],
    answer:
      "Joining the NCAR research network shares a station's readings and position openly, so it also becomes public, and it appears on the network map next to the other stations. It is optional and you can leave any time (data already shared stays shared). You choose which variables to keep back, and every join, leave and change goes into the station's sharing record with the date.",
    go: { id: "stations", label: "Open My system" },
  },
  {
    id: "sharing-record",
    title: "The sharing record",
    match: [/\bsharing record\b/i, /\bwhat (am i|have i) shar(ing|ed)\b/i],
    answer:
      "Each station keeps a record of what its owner agreed to share with the NCAR network and with GDEX, which variables were shared and which were kept back, and when. It is added to every time something changes and nothing is removed. You find it on the station page, for stations you own.",
    go: { id: "stations", label: "Open My system" },
  },
  {
    id: "view-link",
    title: "Share a station or a plan",
    match: [/\b(view[- ]only|share)\b.*\b(link|qr)\b/i, /\bqr code\b/i, /\bshare (my )?(plan|station)\b/i],
    answer:
      "You can give anyone a link, or a QR code, to a saved plan (press Share plan) or to one of your stations (Share a view-only link on its page). They don't need an account, and a station link lets them see it but not change anything. A saved plan or a station is private until you turn sharing on, and you can turn it off, or make a new link, whenever you like.",
    go: { id: "plan", label: "Open my plan" },
  },
  {
    id: "analysis",
    title: "The Analysis page",
    match: [/\banalysis\b/i],
    answer:
      "Analysis puts three things side by side: who lives around your station (the CDC social vulnerability index), what they already breathe (EPA's environmental justice screening data), and what your station is recording now. Decision cards then say where each concern you named stands.",
    go: { id: "analysis", label: "Open Analysis" },
  },
  {
    id: "forecast",
    title: "The Forecast page",
    match: [/\bforecast\b/i],
    answer:
      "Forecast runs a short forecast for the point your station stands on, with NSF NCAR's CREDIT model or a built-in stand-in, and draws it against what the station recorded. You pick where it runs, ask for a run and read the cards.",
    go: { id: "forecast", label: "Open the forecast" },
  },
  {
    id: "svi",
    title: "Social vulnerability index",
    match: [/\bsvi\b/i, /\bsocial vulnerability\b/i],
    answer:
      "The social vulnerability index (SVI) is a public measure, from the CDC, of how well the people in an area could cope with a hazard such as heat or smoke. The Analysis page shows it for the tract your station is in.",
    go: { id: "analysis", label: "Open Analysis" },
  },
  {
    id: "ejscreen",
    title: "EJScreen",
    match: [/\bej ?screen\b/i, /\benvironmental justice\b/i],
    answer:
      "EJScreen is a public environmental justice screening dataset from the U.S. EPA. The Analysis page uses its figures for the area around your station, next to the social vulnerability index.",
    go: { id: "analysis", label: "Open Analysis" },
  },
  {
    id: "chords",
    title: "CHORDS",
    match: [/\bchords\b/i],
    answer:
      "CHORDS (Cloud-Hosted Real-time Data Services) is a system for sharing real-time geoscience data. This site can serve your station's data in a CHORDS-style format, and can show instruments from a CHORDS portal, so tools and stations that already speak CHORDS work with it.",
  },
  {
    id: "licence",
    title: "Licences",
    match: [/\b(licen[cs]e|cc by|cc0|odbl)\b/i],
    answer:
      "When you consent to GDEX you choose how others may use your data: CC BY 4.0 (use it freely, with credit), CC0 1.0 (no restrictions) or ODbL 1.0 (open database licence). The default is CC BY 4.0 and the choice is kept in the sharing record.",
    go: { id: "gdex", label: "Open the GDEX page" },
  },
  {
    id: "print-housing",
    title: "Printing the housing",
    match: [/\b(print|printing|3d print)\b.*\b(housing|case|enclosure|orb)\b/i, /\bhow (do|can) i print\b/i, /\bstl\b/i],
    answer:
      "The housing is 3D printed. The print files (STL) are in the OpenIoTwx repository, and your plan says how many hours the printing takes and what to print for your build. Print with the settings in the guide, and wait until you have the parts before you close it up.",
    source: { label: "OpenIoTwx print files", url: "https://ncar.github.io/openiotwx/print/" },
    go: { id: "library", label: "Open the Library" },
  },
  {
    id: "parts",
    title: "Ordering the parts",
    match: [/\b(order|buy|purchase|get|source)\b.*\b(parts|items|sensors|board|components)\b/i, /\bwhere (do|can) i (buy|order|get)\b/i, /\bparts list\b/i],
    answer:
      "Your plan's Parts checklist lists what to order for the station it recommends, and the sidebar adds up the known prices of the bases and sensors. Microcontrollers, filament, masts and most small connectors are extra. Mark the step done on your roadmap when everything is on its way.",
    go: { id: "plan", label: "Open my plan" },
  },
  {
    id: "assemble",
    title: "Putting the parts in the housing",
    match: [/\b(assemble|assembly|put together|wire|wiring|build)\b.*\b(station|housing|parts|sensors|it)\b/i, /\bhow (do|can) i (assemble|build|wire)\b/i],
    answer:
      "Once the housing is printed and the parts have arrived, the assembly guide shows how each part sits in the housing, and your plan lists which sensor goes on which port. Check each sensor works before you close the housing.",
    source: { label: "OpenIoTwx: assemble", url: "https://ncar.github.io/openiotwx/assemble/core/" },
    go: { id: "library", label: "Open the Library" },
  },
  {
    id: "dark-mode",
    title: "Dark mode",
    match: [/\bdark mode\b/i, /\bnight mode\b/i, /\bdark theme\b/i],
    answer: "Move the pointer over the logo at the top left and a small lever appears. Click it to switch between light and dark. On a phone, open the menu: the Dark mode switch is in it. The choice is remembered, and the flasher follows it.",
  },
  {
    id: "help",
    title: "What I can do",
    match: [/\bwhat can you (do|help)\b/i, /\bhow can you help\b/i, /\bwhat do you (do|know)\b/i, /\bwhat (can|should) i ask\b/i],
    answer:
      "I can plan a station with you, step by step; take you to any page (say \"I want analysis\" or \"take me to the map\"); tell you what to do next on the roadmap and note what you've done; and explain terms like GDEX, FAIR, MQTT, a station key, the NCAR network or the flasher. If I don't have an approved answer, I'll say so and you can write to support.",
  },
];

export const KNOWLEDGE_BY_ID: Record<string, KnowledgeEntry> = Object.fromEntries(KNOWLEDGE.map((e) => [e.id, e]));
export const KNOWLEDGE_IDS = KNOWLEDGE.map((e) => e.id);

/** Words that make a message a question or a request to explain. */
const ASKING = /\?|\b(what|what's|whats|who|whom|why|how|when|where|which|explain|define|definition|meaning|mean|means|stand for|tell me|describe|difference|can you|could you|do you know|is there)\b/i;

export function isAsking(text: string): boolean {
  return ASKING.test(text);
}

/**
 * Which approved entry does this question name? The most specific match wins (the longest matching words). Null when it asks about nothing that is
 * listed, or is not a question.
 */
export function readKnowledge(text: string): KnowledgeEntry | null {
  const t = text.trim().slice(0, 300);
  if (!t || !isAsking(t)) return null;
  let best: { entry: KnowledgeEntry; len: number } | null = null;
  for (const entry of KNOWLEDGE) {
    for (const re of entry.match) {
      const m = re.exec(t);
      if (m && (!best || m[0].length > best.len)) best = { entry, len: m[0].length };
    }
  }
  return best?.entry ?? null;
}

/** The topics that can be explained, for a question that matched none of them. */
export function topicList(): string {
  const titles = KNOWLEDGE.filter((e) => e.id !== "help").map((e) => e.title);
  return titles.slice(0, 14).join(", ");
}

export const NO_ANSWER =
  "I don't have an approved answer for that, and I would rather not guess. I can explain things like GDEX, FAIR data, the NCAR research network, a station key, MQTT or the flasher. For anything else, you can write to support and a person will answer.";
