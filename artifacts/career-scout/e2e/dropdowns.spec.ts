import { test, expect } from "./support/dismissal-fixture";
test("Deleted shows the saved reason and supports adding and changing it", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  await page.getByTestId(`posting-dismiss-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-done-${dismissal.id}`).click();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  const edit = page.getByTestId(`deleted-edit-reason-${dismissal.id}`);
  await expect(edit).toHaveText("Add dismissal reason");
  await edit.click();
  await page.getByTestId(`dismiss-add-reason-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-reason-wrong_domain-${dismissal.id}`).click();
  await expect(page.getByTestId(`dismiss-dialog-${dismissal.id}`)).toContainText("Reason: Wrong domain");
  await page.getByTestId(`dismiss-done-${dismissal.id}`).click();
  await expect(page.getByTestId(`review-clarification-${dismissal.id}`)).toHaveText("Wrong domain");
  await expect(edit).toHaveText("Change dismissal reason");
  await edit.click();
  await page.getByTestId(`dismiss-add-reason-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-reason-too_junior-${dismissal.id}`).click();
  await expect(page.getByTestId(`dismiss-dialog-${dismissal.id}`)).toContainText("Reason: Too junior");
  await page.getByTestId(`dismiss-done-${dismissal.id}`).click();
  await page.reload();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await expect(page.getByTestId(`review-clarification-${dismissal.id}`)).toHaveText("Too junior");
  await expect(page.getByTestId(`deleted-reason-${dismissal.id}`)).toHaveText("Reason: Too junior");
  expect(dismissal.item.posting.deletedAt).toBeTruthy();
});

test("clarification fields pause auto-dismiss until focus leaves the editor", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  await page.getByTestId(`posting-dismiss-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-add-reason-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-reason-wrong_domain-${dismissal.id}`).click();
  const dialog = page.getByTestId(`dismiss-dialog-${dismissal.id}`);
  const choice = page.getByTestId(`clarify-choice-${dismissal.id}`);
  await expect(choice).toBeVisible();
  // Let the closing reason menu finish restoring focus before entering a field.
  await page.waitForTimeout(150);
  await choice.focus();
  await expect(choice).toBeFocused();
  await expect(dialog).toHaveAttribute("data-auto-dismiss-paused", "true");
  await page.waitForTimeout(4200);
  await expect(dialog).toBeVisible();
  await choice.selectOption("domain:healthcare");
  const note = page.getByTestId(`clarify-note-${dismissal.id}`);
  await note.fill("Still considering the product domain.");
  await expect(note).toBeFocused();
  await expect(dialog).toHaveAttribute("data-auto-dismiss-paused", "true");
  await page.waitForTimeout(4200);
  await expect(dialog).toBeVisible();
  await expect(note).toHaveValue("Still considering the product domain.");
  await page.getByTestId(`clarify-save-${dismissal.id}`).focus();
  await expect(dialog).toHaveAttribute("data-auto-dismiss-paused", "false");
  await expect(dialog).toHaveCount(0, { timeout: 5000 });
  expect(dismissal.clarificationSaves).toEqual([]);
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await page.getByTestId(`review-clarification-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarify-choice-${dismissal.id}`)).toHaveValue("domain:healthcare");
  await expect(page.getByTestId(`clarify-note-${dismissal.id}`)).toHaveValue("Still considering the product domain.");
});

test("optional dismissal clarification saves, reopens and skips without changing the dismissal", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  await page.getByTestId(`posting-dismiss-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-add-reason-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-reason-wrong_domain-${dismissal.id}`).click();
  await page.getByTestId(`clarify-choice-${dismissal.id}`).selectOption("domain:healthcare");
  await page.getByTestId(`clarify-note-${dismissal.id}`).fill("The clinical product area, not AI, was the mismatch.");
  await page.getByTestId(`clarify-save-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarification-saved-${dismissal.id}`)).toContainText("Clarification saved");
  expect(dismissal.clarificationSaves[0]).toMatchObject({ choice: "domain:healthcare", note: "The clinical product area, not AI, was the mismatch." });
  await page.getByTestId(`dismiss-done-${dismissal.id}`).click();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await page.reload();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await page.getByTestId(`review-clarification-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarification-saved-${dismissal.id}`)).toContainText("healthcare");
  await page.getByTestId(`clarify-edit-${dismissal.id}`).click();
  await page.getByTestId(`clarify-skip-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarification-saved-${dismissal.id}`)).toContainText("Follow-up skipped");
  expect(dismissal.item.posting.deletedAt).toBeTruthy();
  expect(dismissal.item.feedback?.kind).toBe("wrong_domain");
  expect(dismissal.mutations.map(m => m.action)).toEqual(["dismiss", "dismissal-reason"]);
});
test("failed clarification preserves the draft across closing and reopening", async ({ page, dismissal }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await page.getByTestId(`posting-dismiss-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-add-reason-${dismissal.id}`).click();
  await page.getByTestId(`dismiss-reason-wrong_domain-${dismissal.id}`).click();
  await page.getByTestId(`clarify-choice-${dismissal.id}`).selectOption("domain:ai");
  await page.screenshot({ path: "../../generated-artifacts/dismissal-clarification-mobile.png" });
  await page.getByTestId(`clarify-note-${dismissal.id}`).fill("I want a different product area.");
  dismissal.failClarificationSave = true;
  await page.getByTestId(`clarify-save-${dismissal.id}`).click();
  await expect(page.getByRole("alert")).toContainText("draft is kept");
  await page.getByTestId(`dismiss-done-${dismissal.id}`).click();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await page.getByTestId(`review-clarification-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarify-choice-${dismissal.id}`)).toHaveValue("domain:ai");
  await expect(page.getByTestId(`clarify-note-${dismissal.id}`)).toHaveValue("I want a different product area.");
  await page.getByTestId(`clarify-save-${dismissal.id}`).click();
  await expect(page.getByTestId(`clarification-saved-${dismissal.id}`)).toContainText("Clarification saved");
  expect(dismissal.item.posting.deletedAt).toBeTruthy();
});

test("scope and domain learning explains evidence, persists disable and resets only learning", async ({ page, dismissal }) => {
  dismissal.item.posting.rolePreference = {
    status: "current", adjustment: -6, updatedAt: new Date().toISOString(),
    reasons: ["scope: 3 independent Too junior responses; high-confidence matching evidence (95%): Own a single feature. Ranking only; remains visible."],
  };
  await page.goto("/dashboard");
  await page.getByTestId(`posting-preference-${dismissal.id}`).click();
  await expect(page.getByText(/3 independent Too junior responses/)).toBeVisible();
  await page.getByTestId("dashboard-notes").locator("summary").click();
  const settings = page.getByTestId("role-learning-settings");
  await expect(settings.getByText(/Uncertain matches stay visible/)).toBeVisible();
  await settings.getByTestId("toggle-role-learning").click();
  await expect(settings.getByTestId("toggle-role-learning")).toHaveText("Learning disabled");
  await expect(page.getByText("Seniority and domain · Learning disabled")).toBeVisible();
  await page.reload();
  await page.getByTestId("dashboard-notes").locator("summary").click();
  await expect(settings.getByTestId("toggle-role-learning")).toHaveText("Learning disabled");
  await settings.getByTestId("reset-role-learning").click();
  await settings.getByTestId("cancel-reset-role-learning").click();
  expect(dismissal.roleLearningSaves).toEqual([{ enabled: false }]);
  await settings.getByTestId("reset-role-learning").click();
  await settings.getByTestId("confirm-reset-role-learning").click();
  await expect(settings.getByText(/Learning from responses made after/)).toBeVisible();
  expect(dismissal.roleLearningSaves).toEqual([{ enabled: false }, { reset: true }]);
  expect(dismissal.item.posting.deletedAt).toBeNull();
  expect(dismissal.item.report?.fitScore).toBe(80);
  expect(dismissal.mutations).toEqual([]);
});

test("onboarding preference reflects loaded data and survives rerender and reload", async ({ page, dismissal }) => {
  await page.goto("/onboarding");
  const trigger = page.getByTestId("remote-select");
  await expect(trigger).toHaveText("Remote");
  for (const choice of ["On-site", "Hybrid", "Remote"]) {
    await trigger.click();
    await expect(page.getByRole("option")).toHaveCount(3);
    await page.getByRole("option", { name: choice, exact: true }).click();
    await expect(trigger).toHaveText(choice);
    await expect(page.getByRole("listbox")).toHaveCount(0);
  }
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.reload();
  await expect(trigger).toHaveText(dismissal.profile.remotePreference === "remote" ? "Remote" : "Hybrid");
  expect(dismissal.profileSaves).toEqual([]);
});

test("Gmail schedule saves every choice including manual and recovers after failure", async ({ page, dismissal }) => {
  dismissal.gmailConnected = true;
  await page.goto("/inbox");
  const trigger = page.getByTestId("sync-schedule-trigger");
  await expect(trigger).toHaveText("Every 6 hours");
  for (const [label, hours] of [
    ["Every 30 minutes", 0.5], ["Every 1 hour", 1], ["Every 12 hours", 12],
    ["Every 24 hours", 24], ["Every 6 hours", 6], ["Manual only", null],
  ] as const) {
    await trigger.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveText(label);
    expect(dismissal.profileSaves.at(-1)).toEqual({ syncScheduleHours: hours });
  }
  await page.reload();
  await expect(trigger).toHaveText("Manual only");
  dismissal.failProfileSave = true;
  await trigger.click();
  await page.getByRole("option", { name: "Every 6 hours", exact: true }).click();
  await expect(trigger).toBeEnabled();
  await expect(trigger).toHaveText("Manual only");
  await trigger.click();
  await page.getByRole("option", { name: "Every 1 hour", exact: true }).click();
  await expect(trigger).toBeEnabled();
  await expect(trigger).toHaveText("Every 1 hour");
});

test("all three filtered-page selectors can select every option and reopen", async ({ page, dismissal }) => {
  expect(dismissal.account.id).toBeTruthy();
  await page.goto("/filtered");
  for (const tab of ["Suppressed", "Skipped during sync", "Sync log"]) {
    await page.getByRole("button", { name: new RegExp(tab, "i") }).click();
    const trigger = page.getByRole("combobox");
    await trigger.click();
    const labels = await page.getByRole("option").allTextContents();
    expect(labels.length).toBeGreaterThan(5);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    for (const label of labels) {
      await trigger.click();
      await page.getByRole("option", { name: label, exact: true }).click();
      await expect(trigger).toHaveText(label);
      await expect(page.getByRole("listbox")).toHaveCount(0);
    }
  }
});

test("dashboard discovery native selectors save each option without reloading", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  await page.getByTestId("toggle-online-discovery-panel").click();
  const schedule = page.getByTestId("discovery-schedule-select");
  for (const value of ["12", "24", "72", "manual"]) {
    await schedule.selectOption(value);
    await expect(schedule).toBeEnabled();
    await expect(schedule).toHaveValue(value);
    expect(dismissal.discoverySaves.at(-1)?.scheduleHours).toBe(value === "manual" ? null : Number(value));
  }
  const freshness = page.getByTestId("discovery-freshness-select");
  for (const value of ["past_month", "any_time", "past_week"]) {
    await freshness.selectOption(value);
    await expect(freshness).toBeEnabled();
    await expect(freshness).toHaveValue(value);
    expect(dismissal.discoverySaves.at(-1)?.freshnessWindow).toBe(value);
  }
});

for (const width of [1280, 390]) {
  test(`job action submenu works by keyboard at ${width}px and leaves the page usable`, async ({ page, dismissal }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/dashboard");
    const trigger = page.getByTestId(`posting-more-actions-${dismissal.id}`);
    for (let attempt = 0; attempt < 2; attempt++) {
      await trigger.focus();
      await page.keyboard.press("Enter");
      const submenu = page.getByTestId(`posting-dismiss-with-reason-${dismissal.id}`);
      await expect(submenu).toBeVisible();
      await submenu.focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("menuitem", { name: "Workday", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await trigger.click();
    await page.getByTestId(`posting-dismiss-with-reason-${dismissal.id}`).hover();
    await page.getByRole("menuitem", { name: "Flag as duplicate", exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    expect(dismissal.mutations[0]).toEqual({ action: "dismiss", body: { reason: "duplicate" } });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => page.locator("body").evaluate(el => getComputedStyle(el).pointerEvents)).not.toBe("none");
    await page.getByTestId("dashboard-tools-button").click();
    await expect(page.getByTestId("dedup-sweep-button")).toBeVisible();
  });
}

test("Active counts leave out jobs hidden by the minimum fit score", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  const badge = page.getByTestId("active-tab-count");
  await expect(badge).toHaveText("1");
  await page.getByRole("button", { name: "Show filters" }).click();
  await page.getByTestId("min-score-input").fill("90");
  await expect(badge).toHaveText("0");
  await expect(page.getByTestId(`posting-card-${dismissal.id}`)).toHaveCount(0);
  // The Active badge stays filtered while another tab is open, including after a reload.
  await page.reload();
  await page.getByTestId("tab-applied").click();
  await expect(badge).toHaveText("0");
  await page.getByTestId("tab-active").click();
  await page.getByRole("button", { name: "Show filters" }).click();
  await page.getByTestId("min-score-input").fill("");
  await expect(badge).toHaveText("1");
});

test("a failed search message can be dismissed and returns for a new failure", async ({ page, dismissal }) => {
  dismissal.discovery.lastError = "Some sources failed: test source.";
  dismissal.discovery.lastRunAt = "2026-01-01T00:00:00.000Z";
  await page.goto("/dashboard");
  const error = page.getByTestId("discovery-error-collapsed");
  await expect(error).toContainText("Some sources failed");
  await page.getByTestId("discovery-error-collapsed-dismiss").click();
  await expect(error).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("online-discovery-panel")).toBeVisible();
  await expect(error).toHaveCount(0);
  dismissal.discovery.lastRunAt = "2026-01-02T00:00:00.000Z";
  await page.reload();
  await expect(error).toContainText("Some sources failed");
});

test("the search service can be chosen from the discovery settings", async ({ page, dismissal }) => {
  await page.goto("/dashboard");
  await page.getByTestId("toggle-online-discovery-panel").click();
  const select = page.getByTestId("discovery-provider-select");
  await expect(select).toHaveValue("auto");
  await select.selectOption("tavily");
  await expect.poll(() => dismissal.discoverySaves.at(-1)?.searchProvider).toBe("tavily");
});
