---
applyTo: "app/kids-discipleship/**"
---
# Kids Discipleship UI Guidance

- Page structure: tabs per child (from household `prayerMember` with `isChild: true`), each tab shows 5 sections.
- Sections (in order): AnnualPlanSection, MonthlyVisionSection, LogsSection, PrayerFocusSection, MonthlyReviewSection.
- Wrap each section in `SectionErrorBoundary` for graceful error handling.
- Use progression state (`/api/kids-discipleship/progression-state`) to show guided setup flow for new users.
- LogsSection streams AI reflection progressively; display `entry_created` immediately, then update with `call1_complete` and `call2_complete`.
- When a saved log has no AI reflection, show an inline retry state. Allow every log to be deleted through a confirmation dialog, and disable retry/delete while that log is processing.
- Keep the LogsSection header and actions visible while the editor scrolls. Cap auto-growing textareas to the viewport. Allow the whole dialog to scroll when enlarged text or a short screen leaves too little room for the editor.
- Filter logs client-side after fetching all (avoids extra network calls when switching Nurture/Admonition/All tabs).
- Use per-filter pagination state to preserve page position when switching filters.
- Age utilities in `utils/ageUtils.ts` provide `formatAge`, `getAgeBracket`, and `AGE_BRACKET_CONFIG` for age-appropriate display.
- On neutral or lightly tinted surfaces, use `text-success` for Nurture and `text-warning` for Admonition. Pair solid `bg-success` and `bg-warning` fills with their respective `text-success-foreground` and `text-warning-foreground` colors. Keep the category name visible.
- Follow the standard pagination pattern from copilot-instructions.md with chevron icons and "X-Y of Z" display.
- TanStack Query keys follow pattern: `["kids-discipleship", "<endpoint>", memberId]` for cache invalidation.
