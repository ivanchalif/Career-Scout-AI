import { describe, expect, it } from "vitest";
import { bayAreaFilterReason } from "../bayAreaFilter";

describe("recoverable Bay Area or remote filter", () => {
  it.each(["San Francisco, CA", "San Jose, California", "Oakland", "Palo Alto", "SF Bay Area", "San Francisco Bay Area", "Walnut Creek", "Santa Rosa, CA", "San Mateo County", "Colma, CA", "Clayton, CA", "Monte Sereno, CA", "San Francisco, CA / New York, NY"])("keeps every local work arrangement: %s", (location) => {
    expect(bayAreaFilterReason({ location, remoteType: "hybrid" })).toBeNull();
    expect(bayAreaFilterReason({ location, remoteType: "onsite" })).toBeNull();
    expect(bayAreaFilterReason({ location, remoteType: "remote" })).toBeNull();
  });
  it.each(["New York, NY", "Austin, TX", "Richmond, VA", "Richmond, Virginia", "Newark, NJ", "Dublin, OH", "Dublin, Ireland", "Los Angeles, CA", "Seattle", "Boston"])("requires explicit remote eligibility for known outside locations: %s", (location) => {
    expect(bayAreaFilterReason({ location, remoteType: "onsite" })).not.toBeNull();
    expect(bayAreaFilterReason({ location, remoteType: "hybrid" })).not.toBeNull();
    const remoteReason = bayAreaFilterReason({ location, remoteType: "remote" });
    // Remote in Europe still means European working hours.
    if (location === "Dublin, Ireland") expect(remoteReason).toMatch(/tied to/);
    else expect(remoteReason).toBeNull();
    expect(bayAreaFilterReason({ location })).not.toBeNull();
    expect(bayAreaFilterReason({ location, remoteType: "unknown" })).not.toBeNull();
  });
  it.each([
    { company: "IQVIA Digital", title: "Director of Product- Media OS Activation", location: "Washington, DC", remoteType: null },
    { company: "Quantinuum", title: "Director of Operations and Special Projects, Product Technologies", location: "Broomfield, CO", remoteType: null },
  ])("hides reported non-local examples without remote eligibility: $company", (posting) => {
    expect(bayAreaFilterReason(posting)).toBe("Outside SF Bay Area; remote eligibility not confirmed");
    expect(bayAreaFilterReason({ ...posting, remoteType: "remote" })).toBeNull();
    expect(bayAreaFilterReason(posting, { bayAreaNonRemoteOnly: false })).toBeNull();
  });
  it.each(["not remote", "not fully remote", "non-remote"])("does not treat negated remote eligibility as permission: %s", (remoteType) => {
    expect(bayAreaFilterReason({ location: "Broomfield, CO", remoteType })).not.toBeNull();
  });
  it.each([
    { location: "San Francisco, CA", remoteType: "remote" },
    { location: "San Francisco, CA (Remote)" },
    { location: "San Jose", title: "Engineer - Remote" },
    { location: "San Mateo", remoteType: "work from home" },
    { location: "New York, NY", remoteType: "remote" },
    { location: "Austin, TX (100% Remote)" },
    { location: "United States - Remote" },
    { location: null, title: "Engineer - Fully Remote" },
  ])("allows remote regardless of location: %j", (posting) => {
    expect(bayAreaFilterReason(posting)).toBeNull();
  });
  it.each(["California", "United States", "Unknown", "Not specified", "Various offices", "Remote - US", "", null])("allows uncertain locations, even for office work: %s", (location) => {
    expect(bayAreaFilterReason({ location, remoteType: "onsite" })).toBeNull();
    expect(bayAreaFilterReason({ location, remoteType: null })).toBeNull();
  });
  it.each(["Bethesda", "Scottsdale", "Vaud", "Montreal", "Unrecognized town"])("rejects any other specific place without remote: %s", (location) => {
    expect(bayAreaFilterReason({ location, remoteType: "onsite" })).not.toBeNull();
  });
  it("does not mistake partial remote days for a fully remote role", () => {
    expect(bayAreaFilterReason({ location: "New York, NY (2 remote days)", remoteType: "hybrid" })).not.toBeNull();
  });
  it("allows conflicting fully remote evidence rather than guessing", () => {
    expect(bayAreaFilterReason({ location: "New York, NY - fully remote option", remoteType: "hybrid" })).toBeNull();
  });
  it("does not treat explicit non-remote as remote", () => {
    expect(bayAreaFilterReason({ location: "San Francisco, CA (non-remote)" })).toBeNull();
  });
  it("can be disabled without modifying job history", () => {
    const posting = { location: "New York, NY", remoteType: "remote", appliedAt: new Date(), deletedAt: null };
    const before = { ...posting };
    expect(bayAreaFilterReason(posting, { bayAreaNonRemoteOnly: false })).toBeNull();
    expect(posting).toEqual(before);
  });
});

describe("remote roles outside the Bay Area", () => {
  const remote = { location: "Austin, TX", remoteType: "remote" };
  it.each(["Must work Eastern Time hours.", "Overlap 9-5 EST is required.", "Work 9am to 5pm CT.", "Core hours follow Central Time.", "We work European business hours.", "Candidates on the East Coast hours only."])("rejects a tied time zone: %s", (fullDescription) => {
    expect(bayAreaFilterReason({ ...remote, fullDescription })).toMatch(/tied to/);
  });
  it.each(["London, UK", "Berlin, Germany", "Europe"])("rejects remote roles based in Europe: %s", (location) => {
    expect(bayAreaFilterReason({ location, remoteType: "remote" })).toMatch(/tied to/);
  });
  it.each(["Work from any time zone.", "Eastern or Pacific Time hours are fine.", "Our headquarters are in Texas.", "We value a central, collaborative team."])("keeps flexible or untied roles: %s", (fullDescription) => {
    expect(bayAreaFilterReason({ ...remote, fullDescription })).toBeNull();
  });
  it("accepts remote permission stated only in the description", () => {
    expect(bayAreaFilterReason({ location: "Austin, TX", fullDescription: "This is a fully remote position." })).toBeNull();
    expect(bayAreaFilterReason({ location: "Austin, TX", fullDescription: "This role is not open to remote." })).not.toBeNull();
  });
  it("never applies time zones to Bay Area roles and respects a restore", () => {
    expect(bayAreaFilterReason({ location: "San Jose, CA", remoteType: "remote", fullDescription: "Eastern Time hours" })).toBeNull();
    expect(bayAreaFilterReason({ location: "New York, NY", deletedBy: "location_override" })).toBeNull();
  });
});

describe("remote evidence in the description", () => {
  const usHiring = "Hires remotely in Canada - United States Remote Work Policy Remote only Company Location London";
  it("honors Open to Remote on a hybrid-tagged job", () => {
    expect(bayAreaFilterReason({ location: "Bozeman, MT", remoteType: "hybrid", fullDescription: "Missoula, Montana; Open to Remote" })).toBeNull();
    expect(bayAreaFilterReason({ location: "Bozeman, MT", remoteType: "hybrid", fullDescription: "Not open to remote." })).not.toBeNull();
  });
  it("prefers listed US remote hiring over a European company address", () => {
    expect(bayAreaFilterReason({ location: "London, UK", remoteType: "remote", fullDescription: usHiring })).toBeNull();
  });
  it("still rejects European titles and preferred Eastern time", () => {
    expect(bayAreaFilterReason({ location: "München, Germany", title: "Engineer", remoteType: "remote", fullDescription: usHiring + " Vollzeit (all genders)" })).toMatch(/tied to/);
    expect(bayAreaFilterReason({ location: "Maryland", remoteType: "remote", fullDescription: usHiring + " Preferred Timezones Eastern Time" })).toMatch(/tied to/);
  });
});
