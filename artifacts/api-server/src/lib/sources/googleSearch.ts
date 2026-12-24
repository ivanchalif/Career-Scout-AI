import { ReplitConnectors } from "@replit/connectors-sdk";
import { htmlToPlainText, type OnlineJobCandidate } from "./arbeitnow";
import { validatePublicFeedUrl } from "./customFeed";
import { pacedSearchRequest } from "./sourceRecovery";
import { buildTavilyRequest, cleanTavilyTitle, fetchTavilyResults, filterTavilyResults, type SearchEngine } from "./tavilySearch";

const MAX_RESULTS = 20;

function decodeHtml(value: string): string {
  return htmlToPlainText(value)
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function isGoogleHost(hostname: string): boolean {
  return hostname === "google.com" || hostname.endsWith(".google.com") || /^google\.[a-z]{2,}$/i.test(hostname) || /^www\.google\.[a-z]{2,}$/i.test(hostname);
}

export function isGoogleSearchUrl(rawUrl: string): boolean {
  try {
    const url = validatePublicFeedUrl(rawUrl);
    return isGoogleHost(url.hostname) && url.pathname === "/search" && Boolean(url.searchParams.get("q")?.trim());
  } catch {
    return false;
  }
}

export function validateGoogleSearchUrl(rawUrl: string): URL {
  const url = validatePublicFeedUrl(rawUrl);
  if (!isGoogleHost(url.hostname) || url.pathname !== "/search" || !url.searchParams.get("q")?.trim()) {
    throw new Error("Google source URL must be a Google /search URL with a query.");
  }
  return url;
}

function resultUrl(href: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(href, "https://www.google.com");
  } catch {
    return null;
  }
  if (isGoogleHost(parsed.hostname)) {
    if (parsed.pathname !== "/url" && parsed.pathname !== "/search") return null;
    const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
    if (!target) return null;
    try {
      parsed = new URL(target);
    } catch {
      return null;
    }
  }
  if (!["http:", "https:"].includes(parsed.protocol) || isGoogleHost(parsed.hostname)) return null;
  const knownBoard = /(?:^|\.)greenhouse\.io$/i.test(parsed.hostname)
    || parsed.hostname === "jobs.lever.co"
    || parsed.hostname === "jobs.ashbyhq.com";
  if (!knownBoard && !/\/(?:jobs?|careers?|positions?|openings?)\b/i.test(parsed.pathname)) return null;
  return parsed.toString();
}

function companyFromResult(title: string, url: URL): { title: string; company: string } {
  const cleanedTitle = title.replace(/^\s*job application for\s+/i, "").trim();
  const atMatch = cleanedTitle.match(/^(.+?)\s+at\s+(.+)$/i);
  if (atMatch?.[1] && atMatch[2]) return { title: atMatch[1].trim(), company: atMatch[2].trim() };
  const boardTitle = cleanedTitle.match(/^(.+?)\s+-\s+(.+?)(?:\s+-\s+Application)?$/i);
  if ((url.hostname === "jobs.lever.co" || url.hostname === "jobs.ashbyhq.com") && boardTitle?.[1] && boardTitle[2]) {
    return { title: boardTitle[2].trim(), company: boardTitle[1].trim() };
  }
  const pathParts = url.pathname.split("/").filter(Boolean);
  const boardCompany = url.hostname.includes("greenhouse.io") || url.hostname === "jobs.lever.co" || url.hostname === "jobs.ashbyhq.com"
    ? pathParts[0]
    : "";
  return {
    title: cleanedTitle,
    company: boardCompany ? boardCompany.replace(/[-_]/g, " ") : url.hostname.replace(/^www\./, ""),
  };
}

export function parseGoogleSearchResults(raw: string, searchUrl: string, provider: string): OnlineJobCandidate[] {
  validateGoogleSearchUrl(searchUrl);
  const candidates: OnlineJobCandidate[] = [];
  const seen = new Set<string>();
  const anchorPattern = /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorPattern.exec(raw)) && candidates.length < MAX_RESULTS) {
    const url = resultUrl(decodeHtml(match[2] ?? ""));
    if (!url || seen.has(url)) continue;
    const parsedUrl = new URL(url);
    const anchorText = decodeHtml(match[3] ?? "").replace(/\s+/g, " ").trim();
    if (anchorText.length < 5) continue;
    const { title, company } = companyFromResult(anchorText, parsedUrl);
    if (!title || !company) continue;
    seen.add(url);
    candidates.push({
      provider,
      sourceJobId: url,
      title,
      company,
      description: anchorText.slice(0, 2_000),
      url,
      // Search query terms are not evidence of a listing's location or remote status.
      location: null,
      remote: /\bremote\b/i.test(`${anchorText}`),
      tags: [],
      postedAt: null,
    });
  }
  return candidates;
}

type BraveWebResult = {
  title?: string;
  url?: string;
  description?: string;
  extra_snippets?: string[];
};

type BraveSearchResponse = {
  web?: {
    results?: BraveWebResult[];
  };
};

export function parseBraveSearchResults(
  payload: BraveSearchResponse,
  searchUrl: string,
  provider: string,
): OnlineJobCandidate[] {
  validateGoogleSearchUrl(searchUrl);
  const seen = new Set<string>();
  const candidates: OnlineJobCandidate[] = [];

  for (const result of payload.web?.results ?? []) {
    if (candidates.length >= MAX_RESULTS || !result.url || !result.title) continue;
    const url = resultUrl(result.url);
    if (!url || seen.has(url)) continue;
    const parsedUrl = new URL(url);
    const titleText = decodeHtml(result.title).replace(/\s+/g, " ").trim();
    const { title, company } = companyFromResult(titleText, parsedUrl);
    if (!title || !company) continue;
    const description = [
      result.description,
      ...(result.extra_snippets ?? []),
    ].filter((value): value is string => Boolean(value?.trim()))
      .map((value) => decodeHtml(value))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    seen.add(url);
    candidates.push({
      provider,
      sourceJobId: url,
      title,
      company,
      description: description.slice(0, 2_000) || titleText,
      url,
      // A query's location/remote terms are not listing metadata.
      location: null,
      remote: /\bremote\b/i.test(`${titleText} ${description}`),
      tags: [],
      postedAt: null,
    });
  }
  return candidates;
}

async function fetchBraveResults(
  rawUrl: string, provider: string,
  options: { offset?: number; freshness?: "pw" | "pm"; onRecovery?: (message: string) => void; onRetry?: () => void } = {},
): Promise<OnlineJobCandidate[]> {
  const searchUrl = validateGoogleSearchUrl(rawUrl);
  const query = searchUrl.searchParams.get("q") ?? "";
  const country = /\b(?:canada|toronto|vancouver|montreal|calgary|ottawa|edmonton|winnipeg)\b/i.test(query)
    ? "ca"
    : "us";
  const params = new URLSearchParams({
    q: query,
    count: String(MAX_RESULTS),
    country,
    search_lang: "en",
    safesearch: "moderate",
    extra_snippets: "true",
    offset: String(Math.max(0, Math.min(9, options.offset ?? 0))),
    ...(options.freshness ? { freshness: options.freshness } : {}),
  });
  const connectors = new ReplitConnectors();
  const response = await pacedSearchRequest(() => connectors.proxy("brave", `/res/v1/web/search?${params.toString()}`, {
    method: "GET",
  }), options);
  return parseBraveSearchResults(await response.json() as BraveSearchResponse, rawUrl, provider);
}

// Brave reports a used-up monthly limit as 402, and sustained throttling as 429.
const braveUnavailable = (error: unknown) =>
  error instanceof Error && /Web search request failed \((?:402|429)\)|cooling down/.test(error.message);

async function fetchTavilyCandidates(
  rawUrl: string, provider: string,
  options: { freshness?: "pw" | "pm"; onRecovery?: (message: string) => void; onRetry?: () => void },
): Promise<OnlineJobCandidate[]> {
  const query = validateGoogleSearchUrl(rawUrl).searchParams.get("q") ?? "";
  const { body, path, excluded } = buildTavilyRequest(query, options.freshness);
  const results = filterTavilyResults(await fetchTavilyResults(body, options), path, excluded);
  return parseBraveSearchResults({ web: { results: results.map((result) => ({
    title: cleanTavilyTitle(result.title!), url: result.url, description: result.content,
  })) } }, rawUrl, provider);
}

export async function fetchGoogleSearchResults(
  rawUrl: string, provider: string,
  options: { offset?: number; freshness?: "pw" | "pm"; engine?: SearchEngine;
    onRecovery?: (message: string) => void; onRetry?: () => void } = {},
): Promise<OnlineJobCandidate[]> {
  const engine = options.engine ?? "auto";
  if (engine === "tavily") return fetchTavilyCandidates(rawUrl, provider, options);
  try {
    return await fetchBraveResults(rawUrl, provider, options);
  } catch (error) {
    if (engine !== "auto" || !process.env["TAVILY_API_KEY"] || !braveUnavailable(error)) throw error;
    const results = await fetchTavilyCandidates(rawUrl, provider, options);
    options.onRecovery?.("Brave search was unavailable or out of its limit; used Tavily instead.");
    return results;
  }
}
