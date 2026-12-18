import type { JobPosting } from "@workspace/api-client-react";
import { preferenceAdjustment } from "@/lib/preference-adjustment";

export function PreferenceBadge({ posting }: { posting: JobPosting }) {
  if (!posting.preferenceReasons?.length && !posting.rolePreference) return null;
  const adjustment = preferenceAdjustment(posting);
  return (
    <details className="relative max-w-full" onClick={event => event.stopPropagation()}>
      <summary
        className="sem-badge cursor-pointer select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
        data-tone="neutral"
        title="Explain how your choices affect ranking"
        aria-label={`Explain ranking from your choices: ${adjustment > 0 ? "+" : ""}${adjustment}`}
        data-testid={`posting-preference-${posting.id}`}
      >
        Your choices <span className="tabular-nums">{adjustment > 0 ? "+" : ""}{adjustment}</span>
      </summary>
      <div className="mt-2 max-w-sm rounded-lg border border-border bg-popover p-3 text-xs leading-relaxed text-popover-foreground shadow-md">
        <p className="font-semibold text-foreground">
          {adjustment > 0 ? "Higher priority" : adjustment < 0 ? "Lower priority" : "Balanced signals"} from your choices
        </p>
        <p className="mt-1">This is a ranking adjustment in points, not your Profile fit score or a judgment of your abilities.</p>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          {posting.preferenceReasons?.map((reason, index) => <li key={`${index}-${reason}`}>{reason}</li>)}
        </ul>
        {posting.rolePreference && <div className="mt-2 space-y-1 border-t border-border pt-2">
          <p className="font-medium">Seniority and domain · {({
            pending: "Analysis pending", uncertain: "Uncertain · no negative inference",
            current: "Current analysis", disabled: "Learning disabled",
          })[posting.rolePreference.status]}</p>
          <ul className="list-disc space-y-1 pl-4">
            {posting.rolePreference.reasons.map((reason, i) => <li key={i}>{reason}</li>)}
          </ul>
          {posting.rolePreference.status === "current" && !posting.rolePreference.reasons.length && <p>No sufficiently supported preference pattern. This job remains eligible.</p>}
          <p>Updated {new Date(posting.rolePreference.updatedAt).toLocaleString()}. Uncertain scope or domain stays neutral. This learning never hides a job.</p>
        </div>}
        <p className="mt-2 text-muted-foreground">
          General choice signals above were recorded at import. Seniority and domain learning refreshes in the background after responses change.
          Applied is a moderate positive signal; More like this is stronger. Duplicates, closed jobs, and dismissals without a reason do not teach dislike of a role.
        </p>
      </div>
    </details>
  );
}
