import { htmlToPlainText, type OnlineJobCandidate } from "./arbeitnow";
import { createSearchRequestQueue } from "./sourceRecovery";

// Tavily has its own limits, so a Brave cooldown must not hold up these requests.
const tavilyRequest = createSearchRequestQueue({ intervalMs: 700, label: "Tavily search request failed" });
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; results: TavilyResult[] }>();

export type SearchEngine = "auto" | "brave" | "tavily";

/** The saved setting; anything unrecognised means Brave with Tavily as backup. */
export function toSearchEngine(value: string | null | undefined): SearchEngine {
  return value === "brave" || value === "tavily" ? value : "auto";
}

export type TavilyResult = { title?: string; url?: string; content?: string };

/** Tavily has no site: operator, result paging or exclusions, so translate them. */
export function buildTavilyRequest(query: string, freshness?: "pw" | "pm") {
  let path = "";
  let domain = "";
  const excluded: string[] = [];
  const text = query
    .replace(/(?:^|\s)site:(\S+)/gi, (_match, site: string) => {
      const [host, ...rest] = site.replace(/^https?:\/\//i, "").split("/");
      domain = (host ?? "").replace(/^www\./i, "").toLowerCase();
      path = rest.filter(Boolean).length ? `/${rest.filter(Boolean).join("/")}` : "";
      return " ";
    })
    .replace(/(?:^|\s)-(?:"([^"]+)"|([^\s"]+))/g, (_match, phrase?: string, word?: string) => {
      excluded.push((phrase ?? word ?? "").toLowerCase());
      return " ";
    })
    .replace(/\s+/g, " ").trim();
  return {
    body: {
      query: text || "jobs",
      max_results: 20,
      search_depth: "basic",
      country: /\b(?:canada|toronto|vancouver|montreal|calgary|ottawa|edmonton|winnipeg)\b/i.test(query) ? "canada" : "united states",
      ...(domain ? { include_domains: [domain] } : {}),
      ...(freshness ? { time_range: freshness === "pw" ? "week" : "month" } : {}),
    },
    path,
    excluded,
  };
}

/** Turn a search page heading such as "Acme hiring VP in Austin | LinkedIn" into "VP at Acme". */
export function cleanTavilyTitle(value: string): string {
  const title = htmlToPlainText(value).replace(/\s+/g, " ")
    .replace(/\s*\|\s*(?:LinkedIn(?: Jobs)?|Jobright(?:\.ai)?|HiringCafe|Y Combinator's Work at a Startup)\s*$/i, "")
    .trim();
  const hiring = title.match(/^(.+?) hiring (.+?)(?: in [^|]+)?$/i);
  if (hiring?.[1] && hiring[2]) return `${hiring[2].trim()} at ${hiring[1].trim()}`;
  return title.replace(/\s+@\s+/, " at ").replace(/\s+—\s+[^—]+$/, "").trim();
}

/** Keep only what the query's site path and exclusions allow. */
export function filterTavilyResults(results: TavilyResult[], path: string, excluded: string[]): TavilyResult[] {
  return results.filter((result) => {
    if (!result.url || !result.title) return false;
    let pathname: string;
    try { pathname = new URL(result.url).pathname; } catch { return false; }
    if (path && pathname !== path && !pathname.startsWith(`${path}/`)) return false;
    const title = result.title.toLowerCase();
    return !excluded.some((term) => title.includes(term));
  });
}

export async function fetchTavilyResults(
  body: ReturnType<typeof buildTavilyRequest>["body"],
  options: { onRecovery?: (message: string) => void; onRetry?: () => void } = {},
): Promise<TavilyResult[]> {
  const key = process.env["TAVILY_API_KEY"];
  if (!key) throw new Error("Tavily search is not set up: add a TAVILY_API_KEY secret.");
  const payload = JSON.stringify(body);
  const cached = cache.get(payload);
  // Without result pages a repeat request returns the same list; don't pay twice.
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.results;
  const response = await tavilyRequest(() => fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: payload,
    signal: AbortSignal.timeout(30_000),
  }), options);
  const results = ((await response.json()) as { results?: TavilyResult[] }).results ?? [];
  for (const [entry, value] of cache) if (Date.now() - value.at >= CACHE_MS) cache.delete(entry);
  cache.set(payload, { at: Date.now(), results });
  return results;
}
