import { describe, expect, it } from "vitest";
import { findListingUrl, shortenEmailLinks } from "../emailLinks";

const url = (n: number) => `https://tracker.example.com/ls/click?upn=${"x".repeat(700)}${n}`;

describe("email tracking links", () => {
  const body = "&#847;&zwnj; ".repeat(60) + Array.from({ length: 24 }, (_, n) => `Role ${n} [${url(n)}]`).join(" ");

  it("fits every link of a long digest within the parser limit and restores it", () => {
    const { text, restore } = shortenEmailLinks(body);
    expect(body.length).toBeGreaterThan(16_000);
    expect(text.length).toBeLessThan(1_000);
    expect(text).toContain("Role 23 [LINK_24]");
    expect(restore("LINK_24")).toBe(url(23));
    expect(restore("[LINK_1]")).toBe(url(0));
  });

  it("never invents a link", () => {
    const { restore } = shortenEmailLinks(body);
    expect(restore("LINK_99")).toBeUndefined();
    expect(restore("not found")).toBeUndefined();
    expect(restore(undefined)).toBeUndefined();
  });

  it("matches a saved job by name rather than list position", () => {
    const listings = [
      { title: "Director of Product", company: "Acme", url: "https://a.example" },
      { title: "Director, Digital Product", company: "Beta", url: "https://b.example" },
    ];
    expect(findListingUrl(listings, { title: "Director, Digital Product…", company: "Beta" })).toBe("https://b.example");
    expect(findListingUrl(listings, { title: "Director Product", company: "Acme, Inc." })).toBe("https://a.example");
    expect(findListingUrl(listings, { title: "Director of Product", company: "Other" })).toBeUndefined();
  });
});
