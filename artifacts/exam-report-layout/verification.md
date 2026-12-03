# Submitted-code visibility in reports

Verified on 3 December 2026.

Student results and teacher inspections reuse the same read-only Monaco viewer. On desktop, evaluation details appear on the left and submitted code on the right. Phones show code before the problem and evaluation details. The teacher dialog preserves the code pane's height rather than shrinking it below other content.

The viewer defaults to the first question with submitted code, falls back to persisted answers when a result has no code snapshot, and explicitly labels questions with no submission. During editor loading, the submitted code remains available as formatted text.

Three browser checks passed against the production classroom page: student code visibility and immutability; teacher code visibility, synchronized question selection, and empty submissions; and usable mobile code panes without page overflow. Client TypeScript checks passed. Next routing and SFU transport were fixtures; report data and persistence used the actual local services and MongoDB.

Regression: `.codex-checks/exam-experience/report-layout.cjs`.
