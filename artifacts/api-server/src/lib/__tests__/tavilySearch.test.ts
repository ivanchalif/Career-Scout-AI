import { afterEach, describe, expect, it, vi } from "vitest";

const proxy = vi.fn();
vi.mock("@replit/connectors-sdk", () => ({ ReplitConnectors: class { proxy = proxy; } }));

import { fetchGoogleSearchResults } from "../sources/googleSearch";
import { buildTavilyRequest, cleanTavilyTitle, filterTavilyResults } from "../sources/tavilySearch";

const searchUrl = (query: string) => `https://www.google.com/search?q=${encodeURIComponent(query)}`;

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); proxy.mockReset(); });

describe("Tavily search", () => {
  it("translates site paths, exclusions, freshness and country", () => {
    const { body, path, excluded } = buildTavilyRequest('site:linkedin.com/jobs/view "VP of Product" Toronto -intern', "pm");
    expect(body).toMatchObject({ query: '"VP of Product" Toronto', include_domains: ["linkedin.com"], time_range: "month", country: "canada" });
    expect(path).toBe("/jobs/view");
    expect(excluded).toEqual(["intern"]);
    expect(filterTavilyResults([
      { title: "VP", url: "https://linkedin.com/jobs/view/1" },
      { title: "Intern", url: "https://linkedin.com/jobs/view/2" },
      { title: "List", url: "https://linkedin.com/jobs/viewing-jobs" },
    ], path, excluded)).toHaveLength(1);
  });

  it.each([
    ["Acme hiring VP of Product in Austin, TX | LinkedIn", "VP of Product at Acme"],
    ["VP of Product at Alura — San Francisco Bay Area | LinkedIn Jobs", "VP of Product at Alura"],
    ["VP of Product @ Ambient.ai | Jobright.ai", "VP of Product at Ambient.ai"],
  ])("cleans the heading %s", (title, expected) => {
    expect(cleanTavilyTitle(title)).toBe(expected);
  });

  it("takes over only when Brave is out of its limit and the setting allows it", async () => {
    vi.stubEnv("TAVILY_API_KEY", "test-key");
    proxy.mockResolvedValue({ ok: false, status: 402 });
    const tavily = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: [
      { title: "VP of Product at Acme", url: "https://example.com/jobs/1", content: "Remote role" },
    ] }) });
    vi.stubGlobal("fetch", tavily);
    const notes: string[] = [];
    const url = searchUrl("site:example.com/jobs fallback");

    await expect(fetchGoogleSearchResults(url, "brave:1", { engine: "brave" })).rejects.toThrow("(402)");
    expect(tavily).not.toHaveBeenCalled();

    const jobs = await fetchGoogleSearchResults(url, "brave:1", { onRecovery: (note) => notes.push(note) });
    expect(jobs).toMatchObject([{ title: "VP of Product", company: "Acme" }]);
    expect(notes[0]).toContain("Tavily");

    // The same request again is answered from memory, without spending a credit.
    await fetchGoogleSearchResults(url, "brave:1", { engine: "tavily" });
    expect(tavily).toHaveBeenCalledTimes(1);
  });
});
