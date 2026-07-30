# LoopBench Dashboard Branding Design

**Status:** Approved for implementation
**Date:** 2026-07-30

## Objective

Update the generated LoopBench results dashboard to use the new wide LoopBench wordmark
without rendering it as a tiny square or repeating the product name beside it.

## Header layout

- Continue referencing the repository-root `logo.png`.
- Render the complete wordmark at approximately 260 pixels wide.
- Keep its height automatic so the source aspect ratio is preserved.
- Remove the adjacent `LoopBench Dashboard` heading because the wordmark already names
  the product.
- Retain `Cross-Harness Long-Tool-Loop Performance Analytics` as the supporting subtitle.
- Keep the import dropzone on the opposite side of the desktop header.

## Responsive behavior

- Allow the wordmark width to shrink with the viewport.
- Stack the brand, subtitle, and import control on narrow screens.
- Do not crop, stretch, regenerate, or otherwise modify the supplied image.

## Compatibility

- Preserve the existing `logo.png` relative URL so exported `results.html` continues to
  work beside the repository-root logo.
- Preserve the current dashboard data, controls, evidence hierarchy, and typography
  changes already present in the working tree.

## Verification

- Add a Bun test that generates the dashboard HTML and verifies:
  - the `logo.png` reference remains;
  - the wide responsive logo rules are present;
  - the duplicate `LoopBench Dashboard` title is absent;
  - the analytics subtitle remains.
- Run the focused generator test.
- Run `bun run selftest` and require all three benchmark tasks to pass.
