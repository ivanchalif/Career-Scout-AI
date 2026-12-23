// Shared by the visibility filter and the automatic, restorable location rejection.
// Use listing fields, never company headquarters or search-query text.
const BAY_AREA = /\b(?:san francisco|sf bay area|s\.f\. bay area|san francisco bay area|bay area|san jose|oakland|berkeley|emeryville|alameda|albany|el cerrito|richmond|san pablo|pinole|hercules|fremont|newark|union city|hayward|san leandro|san lorenzo|castro valley|pleasanton|dublin|livermore|sunnyvale|santa clara|mountain view|palo alto|menlo park|redwood city|redwood shores|san mateo|foster city|belmont|san carlos|burlingame|millbrae|san bruno|south san francisco|daly city|brisbane|pacifica|half moon bay|east palo alto|cupertino|campbell|los gatos|saratoga|milpitas|morgan hill|gilroy|los altos(?: hills)?|portola valley|woodside|atherton|san rafael|novato|mill valley|sausalito|tiburon|larkspur|corte madera|san anselmo|fairfax|walnut creek|concord|pleasant hill|lafayette|orinda|moraga|san ramon|danville|martinez|pittsburg|antioch|brentwood|oakley|vallejo|benicia|fairfield|suisun city|vacaville|dixon|rio vista|napa|yountville|st\.? helena|calistoga|american canyon|santa rosa|petaluma|rohnert park|cotati|sebastopol|sonoma|windsor|healdsburg|cloverdale|san francisco county|san mateo county|santa clara county|alameda county|contra costa county|marin county|solano county|napa county|sonoma county)\b/i;
const OTHER_STATE = /,\s*(?:AL|AK|AZ|AR|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b/i;
const OTHER_REGION = /\b(?:alabama|alaska|arizona|arkansas|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|ireland|united kingdom|canada|australia)\b/i;
const EUROPE = /\b(?:europe|european union|emea|united kingdom|uk|ireland|germany|france|spain|portugal|italy|netherlands|belgium|poland|sweden|norway|denmark|finland|switzerland|austria|romania|greece|london|paris|berlin|munich|amsterdam|madrid|barcelona|lisbon|warsaw|stockholm|zurich)\b/i;
const VAGUE_LOCATION = /\b(?:remote|hybrid|on[- ]?site|in[- ]?office|united states(?: of america)?|u\.s\.a?\.?|usa|us|north america|california|ca|unknown|not (?:specified|provided|available)|unspecified|n\/a|null|various|multiple|locations?|offices?|anywhere|worldwide|global|nationwide|flexible|or|and|in|the)(?![\p{L}])/giu;
// Time-zone abbreviations are case-sensitive; bare ET/CT only counts next to hours.
const TIED_ABBREVIATION = /\b(?:EST|EDT|CST|CDT|CET|CEST|BST)\b|(?:\d\s*(?:[ap]\.?m\.?)?\s*|\b(?:in|on) )(?:ET|CT)\b|\b(?:ET|CT) (?:hours|time ?zone|business|working|overlap)/;
const TIED_PHRASE = /\b(?:eastern|central)(?: european)?(?: standard| daylight)? (?:time|hours|time ?zone)\b|\b(?:east coast|european|europe|emea|uk)(?: (?:business|working|core))? (?:hours|time ?zones?)\b/i;
const EASTERN_ONLY = /\b(?:east(?:ern)? (?:coast|us|u\.s\.)|central us)\b/i;
const FLEXIBLE_ZONE = /\bpacific (?:standard |daylight )?(?:time|hours)|\b(?:PST|PDT)\b|\bPT (?:hours|time ?zone)|\bany time ?zone|\ball (?:us |u\.s\. )?time ?zones/i;
const DESCRIPTION_REMOTE = /\b(?:fully remote|100% remote|remote[- ](?:first|friendly)|this is a (?:fully )?remote (?:position|role|job|opportunity)|(?:open to|will consider|can be) (?:fully )?remote|remote (?:is )?(?:ok|okay|considered|welcome)|work remotely from anywhere)\b/i;
const ADDITIONAL_BAY_CITIES = /\b(?:stanford|silicon valley|south bay|east bay|colma|clayton|monte sereno|belvedere|ross|fairfield|suisun|san geronimo|point reyes|kensington|el sobrante|discovery bay)\b/i;

const OPEN_TO_REMOTE = /\bopen to remote\b/i;
// Job boards such as Wellfound show the company's address as the location and
// list where they actually hire remotely.
const US_REMOTE_HIRING = /\bhires remotely in\b(?:(?!remote work policy)[\s\S]){0,300}?\bunited states\b/i;

// German-language listing conventions mark a European-market role.
const GERMAN_MARKET = /\b(?:vollzeit|teilzeit)\b|\((?:m\/w\/d|all genders)\)/i;

export const OUTSIDE_REASON = "Outside SF Bay Area; remote eligibility not confirmed";
export const TIMEZONE_REASON = "Outside SF Bay Area; remote role tied to European, Eastern or Central time";

export function bayAreaFilterReason(
  posting: { location?: string | null; remoteType?: string | null; title?: string | null; fullDescription?: string | null; deletedBy?: string | null },
  settings?: { bayAreaNonRemoteOnly?: boolean } | null,
): string | null {
  // Retain the existing persisted key so current saved preferences still work.
  // Unknown or country/California-wide locations pass. A restored job stays restored.
  if (settings?.bayAreaNonRemoteOnly === false || posting.deletedBy === "location_override") return null;
  const location = posting.location?.trim() ?? "";
  if (!location) return null;
  // Check separate office alternatives independently; San Francisco + New York
  // is eligible, but Richmond, VA must not match Richmond in the East Bay.
  const offices = location.split(/\s*(?:;|\||\/|\bor\b)\s*/i);
  if (offices.some((office) =>
    (BAY_AREA.test(office) || ADDITIONAL_BAY_CITIES.test(office) || /^sf(?:,\s*(?:ca|california))?$/i.test(office.trim())) &&
    !OTHER_STATE.test(office) && !OTHER_REGION.test(office),
  )) return null;
  // Anything left after removing vague wording names a specific place.
  if (!location.replace(VAGUE_LOCATION, "").replace(/[^\p{L}]/gu, "")) return null;

  const withoutRemoteNegations = (value: string) =>
    value.replace(/\b(?:not|no|non[- ]?)\s*(?:(?:open to|a)\s+)?(?:(?:fully|100%|100 percent)\s*)?remote\b/gi, "");
  const workArrangement = posting.remoteType ?? "";
  const fields = [workArrangement, location, posting.title ?? ""].map(withoutRemoteNegations);
  const description = withoutRemoteNegations(posting.fullDescription ?? "");
  // Structured hybrid/on-site metadata is not made fully remote by "2 days
  // remote" elsewhere in the listing. Fully remote evidence always qualifies.
  const requiresOffice = /\bhybrid\b|\bon[- ]?site\b|\bin[- ]?person\b|\b(?:not|no|non[- ]?)\s*remote\b/i.test(workArrangement);
  const usRemoteHiring = !requiresOffice && US_REMOTE_HIRING.test(description);
  const remoteOk = usRemoteHiring || OPEN_TO_REMOTE.test(description) || fields.some((value) => /\b(?:fully|100%|100 percent)\s*remote\b|\bremote[- ]only\b/i.test(value))
    || (!requiresOffice && (fields.some((value) => /\bremote\b|\bwork\s+from\s+home\b|\bwfh\b/i.test(value))
      || DESCRIPTION_REMOTE.test(description)));
  if (!remoteOk) return OUTSIDE_REASON;
  const text = [location, posting.title ?? "", posting.fullDescription ?? ""].join("\n");
  if (FLEXIBLE_ZONE.test(text)) return null;
  const tied = EUROPE.test(posting.title ?? "") || (EUROPE.test(location) && (!usRemoteHiring || GERMAN_MARKET.test(description))) || EASTERN_ONLY.test(`${location} ${posting.title ?? ""}`)
    || TIED_ABBREVIATION.test(text) || TIED_PHRASE.test(text);
  return tied ? TIMEZONE_REASON : null;
}
