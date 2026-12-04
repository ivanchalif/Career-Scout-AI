import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetDismissalClarificationQueryKey, useGetDismissalClarification, useSaveDismissalClarification } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { reasonLabel } from "@/lib/dismissal-reasons";

export const clarifiableReasons = new Set(["wrong_domain", "too_junior", "not_my_role", "wrong_location"]);
type Draft = { choice: string; note: string; feedbackAt: string };
function readDraft(key: string): Draft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return draft && typeof draft.choice === "string" && typeof draft.note === "string" && typeof draft.feedbackAt === "string" ? draft : null;
  } catch { return null; }
}

/** Shared inline follow-up: never another modal, and never required to dismiss. */
export function DismissalClarification({ id, reason, onBusyChange }: {
  id: number; reason: string; onBusyChange?: (busy: boolean) => void;
}) {
  const { userId } = useAuth();
  const client = useQueryClient();
  const key = `career-scout:clarification:${userId}:${id}:${reason}`;
  const draft = useRef(readDraft(key));
  const [choice, setChoice] = useState(draft.current?.choice ?? "");
  const [note, setNote] = useState(draft.current?.note ?? "");
  const [editing, setEditing] = useState(!!draft.current);
  const [error, setError] = useState<string | null>(null);
  const lastFeedbackAt = useRef<string | null>(null);
  const queryKey = [...getGetDismissalClarificationQueryKey(id), reason];
  const query = useGetDismissalClarification(id, { query: {
    queryKey, enabled: clarifiableReasons.has(reason), retry: 1, staleTime: 0, refetchOnMount: "always",
  } });
  const save = useSaveDismissalClarification();
  useEffect(() => {
    onBusyChange?.(save.isPending);
    return () => onBusyChange?.(false);
  }, [save.isPending, onBusyChange]);
  useEffect(() => {
    if (!query.data || query.isFetching || lastFeedbackAt.current === query.data.feedbackAt) return;
    const sameDraft = !lastFeedbackAt.current && draft.current?.feedbackAt === query.data.feedbackAt;
    if (!sameDraft) {
      setChoice(query.data.answer?.choice ?? ""); setNote(query.data.answer?.note ?? "");
      setEditing(false);
      try { sessionStorage.removeItem(key); } catch { /* Optional draft storage. */ }
    }
    lastFeedbackAt.current = query.data.feedbackAt;
  }, [query.data, query.isFetching, key]);
  function change(nextChoice: string, nextNote: string) {
    setChoice(nextChoice); setNote(nextNote);
    try { sessionStorage.setItem(key, JSON.stringify({ choice: nextChoice, note: nextNote, feedbackAt: query.data?.feedbackAt })); } catch { /* Drafts remain in memory if storage is unavailable. */ }
  }
  async function submit(skip: boolean) {
    const data = query.data;
    if (!data?.question) return;
    setError(null);
    onBusyChange?.(true);
    try {
      const result = await save.mutateAsync({ id, data: {
        contextKey: data.question.contextKey, feedbackAt: data.feedbackAt,
        ...(skip ? { skip: true } : { choice, note }),
      } });
      client.setQueryData(queryKey, result);
      setEditing(false);
      try { sessionStorage.removeItem(key); } catch { /* Optional draft storage. */ }
    } catch (cause) {
      setError((cause as { status?: number }).status === 409
        ? "The job or reason changed. Review the refreshed question before trying again."
        : "Could not save your answer. The dismissal is unchanged; your draft is kept.");
      if ((cause as { status?: number }).status === 409) void query.refetch();
    } finally { onBusyChange?.(false); }
  }
  if (!clarifiableReasons.has(reason)) return null;
  if (query.isLoading || (query.isFetching && !lastFeedbackAt.current)) return <p role="status" className="text-sm text-muted-foreground">Checking whether a follow-up would help…</p>;
  if (query.isError) return <div className="text-sm" role="alert">
    Could not load the optional question. Your job is still dismissed.{" "}
    <button type="button" className="underline" data-testid={`clarify-retry-${id}`} onClick={() => void query.refetch()}>Retry</button>
  </div>;
  if (!query.data?.question) return null;
  if (query.data.reason !== reason) return <p role="status">The reason changed. Reopen this job’s clarification to review it.</p>;
  const { question, answer } = query.data;
  const answered = answer?.status === "answered" || answer?.status === "skipped";
  if (answered && !editing) return <section className="space-y-1 text-sm" data-testid={`clarification-saved-${id}`}>
    <p role="status">{answer.status === "skipped" ? "Follow-up skipped. No extra preference inferred." : "Clarification saved. It will guide future learning when enabled."}</p>
    {answer.choice && <p>{question.choices.find(c => c.value === answer.choice)?.label}</p>}
    {answer.note && <p className="whitespace-pre-wrap text-muted-foreground">{answer.note}</p>}
    <Button size="sm" variant="ghost" data-testid={`clarify-edit-${id}`} onClick={() => setEditing(true)}>
      {answer.status === "skipped" ? "Answer question" : "Change answer"}
    </Button>
  </section>;
  return <section className="space-y-2 rounded-md border border-border p-3 text-sm" aria-label="Optional dismissal clarification" data-testid={`clarification-question-${id}`}>
    <p className="font-medium">Help me understand · optional</p>
    <p className="text-muted-foreground">I’m not certain what this reason should teach future recommendations. You can skip, or answer later in Deleted.</p>
    <label className="block font-medium" htmlFor={`clarify-choice-${id}`}>{question.prompt}</label>
    <select id={`clarify-choice-${id}`} data-testid={`clarify-choice-${id}`} value={choice} disabled={save.isPending}
      onChange={event => change(event.target.value, note)}
      className="w-full rounded-md border border-input bg-background px-2 py-2 text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
      <option value="">Choose an answer</option>
      {question.choices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <label className="block text-muted-foreground" htmlFor={`clarify-note-${id}`}>Additional context (optional)</label>
    <textarea id={`clarify-note-${id}`} data-testid={`clarify-note-${id}`} value={note} maxLength={500} rows={2} disabled={save.isPending}
      onChange={event => change(choice, event.target.value)}
      className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" />
    <p className="text-xs text-muted-foreground">Answers narrow the learning; they do not create company or domain blocks. “Only this job,” “Something else,” and skipped questions stay neutral.</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={!choice || save.isPending} aria-busy={save.isPending} data-testid={`clarify-save-${id}`} onClick={() => void submit(false)}>
        {save.isPending ? "Saving…" : "Save answer"}
      </Button>
      <Button size="sm" variant="ghost" disabled={save.isPending} data-testid={`clarify-skip-${id}`} onClick={() => void submit(true)}>Skip question</Button>
    </div>
  </section>;
}

export function ReviewDismissalClarification({ id, reason }: { id: number; reason: string }) {
  const [open, setOpen] = useState(false);
  if (!clarifiableReasons.has(reason)) return null;
  return <details className="mt-2 text-sm" onToggle={event => setOpen(event.currentTarget.open)} onClick={event => event.stopPropagation()}>
    <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" data-testid={`review-clarification-${id}`}>
      {reasonLabel(reason)}
    </summary>
    {open && <div className="mt-2 max-w-xl"><DismissalClarification key={`${id}-${reason}`} id={id} reason={reason} /></div>}
  </details>;
}
