/** Recognize authentication documents, not incidental sign-in links on a job page.
 * Keep this independent of fetching so legacy saved text is checked too.
 */
export function isAuthenticationPageText(text: string): boolean {
  const sample = text.slice(0, 1000).replace(/\s+/g, " ").trim();
  return /^(?:linkedin login,? sign in\s*\|\s*linkedin|sign in\s*\|\s*linkedin)/i.test(sample)
    && /\b(?:password|passkey|one-time link|sign in with apple)\b/i.test(sample);
}

export function hasComparableJobDescription(text?: string | null): text is string {
  return !!text && text.length >= 250 && !isAuthenticationPageText(text);
}
