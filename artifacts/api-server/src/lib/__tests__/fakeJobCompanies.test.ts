import { describe, expect, it } from "vitest";
import { fakeJobCompanies, workdayCompanies, postingFilterReason } from "../postingFilters";

const posting = { title: "Engineer", company: "Example, Inc.", location: "San Francisco, CA" };
describe("Fake Job and Workday company blocking", () => {
  it("blocks different titles independently of existing include/exclude settings", () => {
    for (const mode of ["off", "include", "exclude"]) {
      const settings = { mode, companies: mode === "include" ? ["Example"] : [], excludeWorkday: false, bayAreaNonRemoteOnly: false };
      expect(postingFilterReason(posting, { fakeJobCompanies: ["EXAMPLE INC"], companyFilterSettings: settings }))
        .toMatchObject({ byCompany: true, companyReason: 'Company blocked by Fake Job dismissal: "EXAMPLE INC"' });
      expect(postingFilterReason(posting, { workdayCompanies: ["EXAMPLE INC"], companyFilterSettings: settings }))
        .toMatchObject({ byCompany: true, companyReason: 'Company blocked by Workday dismissal: "EXAMPLE INC"' });
      expect(settings.mode).toBe(mode);
    }
  });
  it("does not block unrelated or similarly named companies, or unknown companies", () => {
    for (const company of ["Example Labs", "Other", "", "   "]) {
      expect(postingFilterReason({ ...posting, company }, { fakeJobCompanies: ["Example", ""], workdayCompanies: ["Example", ""] })).toBeNull();
    }
  });
  it("keeps a company blocked until all its Fake Job dismissals are undone or changed", () => {
    const jobs: Array<{ company: string; deletedAt: Date | null; dismissalReason: string }> = [
      { company: "Example", deletedAt: new Date(), dismissalReason: "fake_job" },
      { company: "Example", deletedAt: new Date(), dismissalReason: "fake_job" },
      { company: "Other", deletedAt: new Date(), dismissalReason: "not_my_role" },
    ];
    expect(fakeJobCompanies(jobs)).toEqual(["Example"]);
    jobs[0]!.dismissalReason = "duplicate";
    expect(fakeJobCompanies(jobs)).toEqual(["Example"]);
    jobs[1]!.deletedAt = null;
    expect(fakeJobCompanies(jobs)).toEqual([]);
  });
  it("keeps a company blocked until all its Workday dismissals are undone or changed", () => {
    const jobs: Array<{ company: string; deletedAt: Date | null; dismissalReason: string }> = [
      { company: "Example", deletedAt: new Date(), dismissalReason: "workday" },
      { company: "Example", deletedAt: new Date(), dismissalReason: "workday" },
      { company: "Other", deletedAt: new Date(), dismissalReason: "not_my_role" },
    ];
    expect(workdayCompanies(jobs)).toEqual(["Example"]);
    jobs[0]!.dismissalReason = "not_my_role";
    expect(workdayCompanies(jobs)).toEqual(["Example"]);
    jobs[1]!.deletedAt = null;
    expect(workdayCompanies(jobs)).toEqual([]);
  });
});
