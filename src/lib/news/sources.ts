/**
 * Where the news comes from: the publishers' own syndication feeds (RSS or Atom), a fixed list written here. Nothing is fetched from an
 * address anyone typed. To add a source, add it here and say why; to drop one, delete the line.
 */
export type NewsSource = { id: string; name: string; feed: string; home: string; why: string };

export const SOURCES: NewsSource[] = [
  { id: "nasa-eo", name: "NASA Earth Observatory", feed: "https://earthobservatory.nasa.gov/feeds/earth-observatory.rss", home: "https://earthobservatory.nasa.gov", why: "Satellite images and stories of storms, floods, fires and drought, from NASA." },
  { id: "noaa", name: "NOAA", feed: "https://www.noaa.gov/rss.xml", home: "https://www.noaa.gov", why: "The US weather and climate agency's own news." },
  { id: "eos", name: "Eos (American Geophysical Union)", feed: "https://eos.org/feed", home: "https://eos.org", why: "Science news written for Earth and space scientists." },
  { id: "carbon-brief", name: "Carbon Brief", feed: "https://www.carbonbrief.org/feed/", home: "https://www.carbonbrief.org", why: "Climate science reporting that cites the studies behind it." },
  { id: "yale-connections", name: "Yale Climate Connections", feed: "https://yaleclimateconnections.org/feed/", home: "https://yaleclimateconnections.org", why: "Daily plain-language climate and extreme weather reporting from Yale." },
  { id: "inside-climate", name: "Inside Climate News", feed: "https://insideclimatenews.org/feed/", home: "https://insideclimatenews.org", why: "Independent, nonprofit climate journalism." },
  { id: "phys-earth", name: "Phys.org: Earth", feed: "https://phys.org/rss-feed/earth-news/", home: "https://phys.org/earth-news/", why: "Summaries of new research papers and press releases." },
  { id: "sciencedaily-weather", name: "ScienceDaily: weather", feed: "https://www.sciencedaily.com/rss/earth_climate/weather.xml", home: "https://www.sciencedaily.com/news/earth_climate/weather/", why: "Research news about weather." },
];

export const sourceName = (id: string): string => SOURCES.find((s) => s.id === id)?.name ?? id;

export type Topic = "heat" | "flood" | "storm" | "drought" | "fire" | "cold" | "local";

export const TOPICS: { id: Topic; label: string; rule: RegExp }[] = [
  { id: "heat", label: "Heat", rule: /\b(heat ?wave|heatwave|extreme heat|heat dome|heat index|heat stress|heat-related|record[- ]breaking (heat|temperature)s?|dangerous heat|scorching)\b/i },
  { id: "flood", label: "Floods and heavy rain", rule: /\b(flood(s|ing|ed)?|flash flood|heavy rain(fall)?|extreme rain(fall)?|downpour|atmospheric river|storm surge)\b/i },
  { id: "storm", label: "Storms", rule: /\b(hurricane|typhoon|tropical (storm|cyclone)|cyclone|tornado(es)?|derecho|hailstorm|severe (storm|weather|thunderstorm)s?|supercell)\b/i },
  { id: "drought", label: "Drought", rule: /\b(drought|water shortage|dry spell|megadrought|aridification)\b/i },
  { id: "fire", label: "Wildfire and smoke", rule: /\b(wildfire|wildfires|bushfire|fire weather|wildfire smoke|smoke plume)\b/i },
  { id: "cold", label: "Cold and winter storms", rule: /\b(cold snap|polar vortex|deep freeze|winter storm|blizzard|ice storm|extreme cold|arctic outbreak)\b/i },
  { id: "local", label: "Local measurements", rule: /\b(microclimate|micro-climate|urban heat island|heat island|hyperlocal|hyper-local|community weather|citizen science|weather stations?|low-cost sensors?|neighborhood[- ]scale|street[- ]level|mesonet|local (weather|climate) data|ground[- ]based observations?)\b/i },
];

/** Which of the topics a headline and excerpt are about. An empty list means it is not about any of them and is not kept. */
export function classify(title: string, summary: string): Topic[] {
  const text = `${title}. ${summary}`;
  return TOPICS.filter((t) => t.rule.test(text)).map((t) => t.id);
}
