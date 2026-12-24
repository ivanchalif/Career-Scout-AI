// Email tracking links can be hundreds of characters each, which would push most
// of a digest past the parser's input limit. Swap them for short markers first.
export function shortenEmailLinks(body: string): { text: string; restore: (value?: string) => string | undefined } {
  const links: string[] = [];
  const markers = new Map<string, string>();
  const text = body
    // Invisible preview-text padding used by bulk email senders.
    .replace(/(?:&#847;|&zwnj;|&zwj;|[\u034f\u200b-\u200d\ufeff])(?:\s*(?:&#847;|&zwnj;|&zwj;|[\u034f\u200b-\u200d\ufeff]))*/g, " ")
    .replace(/https?:\/\/[^\s\]<>"]+/g, (url) => {
      let marker = markers.get(url);
      if (!marker) {
        marker = `LINK_${links.push(url)}`;
        markers.set(url, marker);
      }
      return marker;
    });
  return {
    text,
    restore(value) {
      const match = value?.match(/LINK_(\d+)/);
      if (match) return links[Number(match[1]) - 1];
      return value && /^https?:\/\//i.test(value) ? value : undefined;
    },
  };
}

type Named = { title: string; company: string };
// Two readings of one email can differ by "of" or a company's legal suffix.
const key = (value: string) => value.toLowerCase()
  .replace(/,?\s+(?:inc|llc|ltd|corp|corporation)\b\.?/g, "")
  .replace(/\bof\b/g, "")
  .replace(/[^\p{L}\p{N}]+/gu, "");

/** Find a saved job in a re-read email by name; list position is not stable. */
export function findListingUrl(listings: Array<Named & { url?: string }>, posting: Named): string | undefined {
  const title = key(posting.title);
  const matches = listings.filter((listing) => {
    const other = key(listing.title);
    return !!other && key(listing.company) === key(posting.company) && (other === title || other.startsWith(title) || title.startsWith(other));
  });
  const exact = matches.filter((listing) => key(listing.title) === title);
  const urls = new Set((exact.length ? exact : matches).map((listing) => listing.url).filter(Boolean));
  return urls.size === 1 ? [...urls][0] : undefined;
}
