# #472 — Phone Inspector sheet, mock for approval

Open [the paired gallery](index.html). Left = current Console, right = proposal. Seven states: Decisions, Outputs, Work idle, Work running, and Thread at three matched scroll offsets (349, 780, 1207 CSS px). Each pair uses the same 390 × 844 CSS px Chrome touch viewport (DPR 2), synthetic owner, current main `c8d6fd04d`, and real Console/PanelTabs/Section/WorkSheet renderers. BEFORE is unmodified; AFTER applies a capture-only override to the shared phone WorkSheet. No production code, installed service, real account, or physical phone is involved.

**Proposal:** anchor the existing large sheet to the bottom of the phone, with a single stable height across tabs and room for the safe area. Reuse the existing 80dvh maximum as the mock height, not as an iOS measurement; don't add swipe-to-dismiss, drag handles, or a second detent. Leave the tabs, sections, counts, and content unchanged. The existing sheet body is the only overflowing region in the long Thread examples; retain the header and native scrolling (including OS-managed scrollbar presentation), not a forced hidden indicator or a new sticky tab bar. Compact desktop and other WorkSheet uses are not shown or changed.

**Focus and tooltip:** touch opens with Close focused but without a keyboard focus ring or visible tooltip in both sets. Keep the design system's visible keyboard focus ring, close control, accessible name, and existing focus return. Keep tooltips supplementary and available on keyboard focus or pointer hover; do not add tap-triggered or auto-show tooltips. These are preservation decisions, not assertions about native competitor behavior. PNGs cannot qualify focus traversal or dismiss/return behavior.

## Source list

Checked 2026-12-14. The public competitor material below establishes mobile workflow context, not exact Inspector equivalents or hidden interaction states. None justifies copying an app-specific scrollbar, focus ring or tooltip.

- Anthropic, [Claude iOS launch](https://www.anthropic.com/news/team-plan-and-ios), 2024-05-01. Shows the mobile conversation workflow; no comparable pinned Inspector or evidence of its keyboard or scroll-indicator behavior.
- OpenAI, [Introducing the ChatGPT app for iOS](https://openai.com/index/introducing-the-chatgpt-app-for-ios/), 2023-05-18. Mobile conversation and voice entry; not a spec for a tabbed modal or its focus treatment.
- OpenAI, [Work with Codex from anywhere](https://openai.com/index/work-with-codex-from-anywhere/), 2026-05-14. Closest task context: monitor, steer and approve coding tasks in ChatGPT mobile. The public article does not establish an equivalent sheet or how keyboard focus and tooltips behave.
- Apple, [Human Interface Guidelines: Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets) (undated; accessed 2026-12-14). iPhone sheet pattern and large detent; retain room for long content rather than adding intermediate chrome. The recommendation against bottom-emerging sheets under macOS does not apply to the phone proposal.
- W3C, [WCAG 2.2: Focus Visible](https://www.w3.org/TR/WCAG22/#focus-visible), 2023-10-05 Recommendation; [ARIA APG: Tooltip Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/) (undated draft, accessed 2026-12-14). Keep keyboard focus visible and tooltip behavior separate from touch activation.
