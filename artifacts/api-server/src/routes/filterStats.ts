import { Router, type IRouter } from "express";
import { eq, desc, sql, gte, lte, and } from "drizzle-orm";
import { db, userProfilesTable, syncEventsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { loadDismissalBlockedCompanies } from "../lib/fakeJobCompanies";
import { fakeJobCompanyMatch } from "../lib/postingFilters";

const router: IRouter = Router();

router.get("/filter-stats", requireAuth, async (req, res): Promise<void> => {
  const userId = req.userId;
  const safeId = userId.replace(/[^a-zA-Z0-9_]/g, "");

  const [profile] = await db
    .select({
      companyFilterSettings: userProfilesTable.companyFilterSettings,
      titleExcludeKeywords: userProfilesTable.titleExcludeKeywords,
    })
    .from(userProfilesTable)
    .where(eq(userProfilesTable.userId, userId));

  const companyFilter = (profile?.companyFilterSettings as {
    mode: "off" | "include" | "exclude";
    companies: string[];
  } | null) ?? { mode: "off" as const, companies: [] };

  const titleKeywords: string[] = (profile?.titleExcludeKeywords as string[] | null) ?? [];

  // Build SQL fragments mirroring the real postings filter:
  // company.includes(entry) || entry.includes(company) → bidirectional LIKE
  const buildCompanyMatchSql = (companies: string[]): string => {
    if (companies.length === 0) return "FALSE";
    const escaped = companies.map((c) =>
      `'${c.toLowerCase().replace(/'/g, "''")}'`
    );
    const arrayLiteral = `ARRAY[${escaped.join(",")}]`;
    return `EXISTS (
      SELECT 1 FROM unnest(${arrayLiteral}) AS entry
      WHERE lower(company) LIKE '%' || entry || '%'
         OR entry LIKE '%' || lower(company) || '%'
    )`;
  };

  const buildTitleMatchSql = (keywords: string[]): string => {
    if (keywords.length === 0) return "FALSE";
    return keywords
      .map((kw) => `lower(title) LIKE '%${kw.toLowerCase().replace(/'/g, "''")}%'`)
      .join(" OR ");
  };

  const companyMatchSql = buildCompanyMatchSql(companyFilter.companies);
  const titleMatchSql = buildTitleMatchSql(titleKeywords);

  const hiddenByCompanySql =
    companyFilter.mode === "exclude"
      ? companyMatchSql
      : companyFilter.mode === "include" && companyFilter.companies.length > 0
      ? `NOT (${companyMatchSql})`
      : "FALSE";

  const hiddenByEitherSql =
    hiddenByCompanySql === "FALSE" && titleMatchSql === "FALSE"
      ? "FALSE"
      : hiddenByCompanySql === "FALSE"
      ? titleMatchSql
      : titleMatchSql === "FALSE"
      ? hiddenByCompanySql
      : `(${hiddenByCompanySql}) OR (${titleMatchSql})`;

  const statsResult = await db.execute(sql.raw(`
    SELECT
      COUNT(*)                                          AS raw_active,
      COUNT(*) FILTER (WHERE ${hiddenByCompanySql})     AS hidden_by_company,
      COUNT(*) FILTER (WHERE ${titleMatchSql})          AS hidden_by_title,
      COUNT(*) FILTER (WHERE ${hiddenByEitherSql})      AS hidden_total,
      json_agg(json_build_object(
        'company', company, 'byCompany', (${hiddenByCompanySql}),
        'byTitle', (${titleMatchSql})
      )) AS visibility_rows
    FROM job_postings
    WHERE user_id = '${safeId}'
      AND deleted_at IS NULL AND closed_at IS NULL AND applied_at IS NULL
  `));

  const row = statsResult.rows[0] as Record<string, unknown>;
  const { fakeJobCompanies: blockedFake, workdayCompanies: blockedWorkday } = await loadDismissalBlockedCompanies(userId);
  const blockedCompanies = [...blockedFake, ...blockedWorkday];
  const visibilityRows = (row.visibility_rows ?? []) as Array<{ company: string; byCompany: boolean; byTitle: boolean }>;
  const companyBlockedRows = visibilityRows.filter(posting => fakeJobCompanyMatch(posting.company, blockedCompanies));
  const rawActive       = Number(row.raw_active ?? 0);
  const hiddenByCompany = Number(row.hidden_by_company ?? 0) + companyBlockedRows.filter(posting => !posting.byCompany).length;
  const hiddenByTitle   = Number(row.hidden_by_title ?? 0);
  const hiddenTotal     = Number(row.hidden_total ?? 0) + companyBlockedRows.filter(posting => !posting.byCompany && !posting.byTitle).length;

  // Parse optional date range params
  const fromStr = typeof req.query.from === "string" ? req.query.from : undefined;
  const toStr   = typeof req.query.to   === "string" ? req.query.to   : undefined;
  const fromDate = fromStr ? new Date(fromStr) : undefined;
  const toDate   = toStr   ? new Date(toStr)   : undefined;

  const dateConditions = [
    eq(syncEventsTable.userId, userId),
    ...(fromDate ? [gte(syncEventsTable.syncedAt, fromDate)] : []),
    ...(toDate   ? [lte(syncEventsTable.syncedAt, toDate)]   : []),
  ];

  // Recent sync events (filtered by date range if provided)
  const syncHistory = await db
    .select()
    .from(syncEventsTable)
    .where(and(...dateConditions))
    .orderBy(desc(syncEventsTable.syncedAt))
    .limit(100);

  const totals = syncHistory.reduce(
    (acc, e) => ({
      totalEmailsPreFilter:      acc.totalEmailsPreFilter      + (e.emailsPreFilter       ?? 0),
      totalEmailsFetched:        acc.totalEmailsFetched        + e.emailsFetched,
      totalJobsExtracted:        acc.totalJobsExtracted        + e.jobsExtracted,
      totalJobsImported:         acc.totalJobsImported         + e.jobsImported,
      totalJobsSkippedDedup:     acc.totalJobsSkippedDedup     + e.jobsSkippedDedup,
      totalSkippedActiveDup:     acc.totalSkippedActiveDup     + (e.jobsSkippedActiveDup  ?? 0),
      totalSkippedUserDeleted:   acc.totalSkippedUserDeleted   + (e.jobsSkippedUserDeleted ?? 0),
      totalSkippedApplied:       acc.totalSkippedApplied       + (e.jobsSkippedApplied    ?? 0),
    }),
    {
      totalEmailsPreFilter: 0, totalEmailsFetched: 0, totalJobsExtracted: 0,
      totalJobsImported: 0, totalJobsSkippedDedup: 0, totalSkippedActiveDup: 0,
      totalSkippedUserDeleted: 0, totalSkippedApplied: 0,
    },
  );

  res.json({
    profileFilters: {
      rawActive,
      shownOnDashboard: rawActive - hiddenTotal,
      hiddenByCompany,
      hiddenByTitleKeywords: hiddenByTitle,
      companyFilterMode: companyFilter.mode,
      companyFilterCount: companyFilter.companies.length,
      titleKeywordCount: titleKeywords.length,
    },
    syncHistory: syncHistory.map((e) => ({
      id: e.id,
      source: e.source,
      syncedAt: e.syncedAt.toISOString(),
      emailsPreFilter:        e.emailsPreFilter       ?? 0,
      emailsFetched:          e.emailsFetched,
      jobsExtracted:          e.jobsExtracted,
      jobsImported:           e.jobsImported,
      jobsSkippedDedup:       e.jobsSkippedDedup,
      jobsSkippedActiveDup:   e.jobsSkippedActiveDup  ?? 0,
      jobsSkippedUserDeleted: e.jobsSkippedUserDeleted ?? 0,
      jobsSkippedApplied:     e.jobsSkippedApplied    ?? 0,
    })),
    totalSyncs: syncHistory.length,
    ...totals,
  });
});

export default router;
