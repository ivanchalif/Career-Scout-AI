import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetRoleLearning, useUpdateRoleLearning, getGetRoleLearningQueryKey, getListPostingsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";

export function RoleLearningSettings() {
  const client = useQueryClient();
  const query = useGetRoleLearning({ query: { queryKey: getGetRoleLearningQueryKey(), staleTime: 0, refetchInterval: 30_000 } });
  const [confirmReset, setConfirmReset] = useState(false);
  const update = useUpdateRoleLearning({
    mutation: { onSuccess: async (data) => {
      client.setQueryData(getGetRoleLearningQueryKey(), data);
      await Promise.all([
        client.invalidateQueries({ queryKey: getListPostingsQueryKey() }),
        client.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/postings/") }),
      ]);
      setConfirmReset(false);
    } },
  });
  return (
    <section aria-label="Seniority and domain learning" className="space-y-2 pt-2" data-testid="role-learning-settings">
      <h3 className="font-medium text-foreground">Learn seniority and domain from your choices</h3>
      <p>Full-posting responsibilities inform ranking, not Profile fit. Uncertain matches stay visible. This learning never hides jobs; your separate filters still apply.</p>
      {query.isLoading ? <p role="status">Loading learning settings…</p> : query.isError ? (
        <p role="alert">Learning settings could not load. <button type="button" data-testid="retry-role-learning-settings" className="underline" onClick={() => void query.refetch()}>Retry</button></p>
      ) : query.data && <>
        <p>Negative patterns require {query.data.minimumExamples} independent examples with at least {Math.round(query.data.confidence * 100)}% evidence confidence. Positive counterexamples keep conflicting patterns neutral.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" data-testid="toggle-role-learning" aria-pressed={query.data.enabled} disabled={update.isPending}
            onClick={() => update.mutate({ data: { enabled: !query.data!.enabled } })}>
            {update.isPending ? "Saving…" : query.data.enabled ? "Learning enabled" : "Learning disabled"}
          </Button>
          <Button size="sm" variant="ghost" data-testid="reset-role-learning" disabled={update.isPending} onClick={() => setConfirmReset(v => !v)}>Reset learned preferences</Button>
        </div>
        {confirmReset && <div className="space-y-2 border-l border-border pl-3">
          <p>Start seniority and domain learning fresh? Earlier responses will no longer train these preferences. Your jobs, dismissal reasons, applications, and other filters will be kept.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" data-testid="confirm-reset-role-learning" disabled={update.isPending} onClick={() => update.mutate({ data: { reset: true } })}>Start fresh</Button>
            <Button size="sm" variant="ghost" data-testid="cancel-reset-role-learning" disabled={update.isPending} onClick={() => setConfirmReset(false)}>Cancel</Button>
          </div>
        </div>}
        {query.data.resetAt && <p>Learning from responses made after {new Date(query.data.resetAt).toLocaleString()}.</p>}
      </>}
      {update.isError && <p role="alert" className="text-destructive">Could not save learning settings. Please try again.</p>}
      {update.isSuccess && <p role="status">Saved. Rankings update in the background; Profile fit is unchanged.</p>}
    </section>
  );
}
