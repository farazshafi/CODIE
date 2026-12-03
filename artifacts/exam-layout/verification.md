# Student editor layout fix

Verified on 3 December 2026 using the production classroom page and exam components.

- The classroom reserves its available height for the exam workspace.
- At desktop and tablet widths, the problem occupies the left 40% and the editor the right 60%.
- Long problem descriptions scroll independently without moving the editor out of view.
- Participants default to collapsed during exams and open as an overlay without shrinking the writing area.
- Run and Submit remain above the editor; the test console below it can collapse to increase writing space.
- Phones open to the code editor and provide explicit Problem/Code tabs.

Seven browser checks passed, including 1366×768, 1024×768, 820×700 and 390×844 layouts, real Monaco typing, MongoDB autosave, actual local Piston execution, question switching, console collapse, participant overlay, and mobile view switching. No browser runtime errors or horizontal page overflow were observed. The desktop/tablet checks also verify that the editor remains in the initial viewport and the document does not scroll vertically.

The harness renders the actual classroom route; Next routing and SFU transport are fixtures. Browser regression: `.codex-checks/exam-experience/layout.cjs`. Evidence: `layout-checks.json` and the accompanying screenshots. Client TypeScript checks passed.
