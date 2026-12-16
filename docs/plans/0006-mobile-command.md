# 0006 Command on a phone

Design review, 2026-12-16. Awaiting a layout choice. Desktop stays unchanged.

## Where the space goes

Read-only Playwright Chromium captures of the deployed HTTPS page after ACP connected, touch emulation, CSS pixels. These are layout measurements, not tests of a physical iPhone, its keyboard, or an installed PWA. No open decisions existed. For drafts only, a fresh browser received one completed CC-211 design card as open in memory. The historical file copy previews depict a retired confirmation design. The current direct-transfer flow has no pending File copy entries in Command. Do not add an approval action back.

| View | 390 × 844 | 430 × 932 | 844 × 390 landscape |
|---|---|---|---|
| Gordon | Two header rows below global nav consume the top 146 px. Orbit 438 px. Short labels overlap in motion. | Orbit 526 px. Every extra pixel of height goes here. | Desktop navigation returns. Orbit flattens to 75 px with overlapping butterflies. |
| Reply and composer | 298 × 130 transcript, 236 px text entry. A reply starts mid-line. | 338 × 130 transcript, 276 px text entry. Extra width helps wrapping only. | Just 66 px of transcript before the keyboard. |
| History | Full thread gets 508 px, but entry shrinks to 214 px. | 596 px for chat, 254 px for entry. Still a second identity header. | History gains just 15 px over Gordon. |
| Capacity | 74 px beside Send for one window. Detail needs 1,701 px in a 717 px viewport. | The allowance panel still needs two screens. | 1,332 px in 332 px. Long account details separate meters. |
| Pulse | Nested scrolling, 1,422 px in 628 px. Composer still reserved. | 1,364 px in 716 px. Lower charts require scrolling. | 330 × 201 overlay clips the conversation behind it. |
| Decisions | Filters wrap. Three previews alone take 785 px, more than the 760 px dialog. | Previews grow to 848 px in 839 px. Full image needs zoom. | Three abreast, but little text fits above or below. |
| Answer draft | Four 40 px high actions share 326 px. Choosing duplicates the answer in a text box. | Same row in 366 px. Question has scrolled away. | Options and question cannot be compared in one view. |

## Choices

- [A · Four focused tabs](0006-mobile-command/A.png). Switch Gordon, Chat, Decisions and Pulse with a bottom bar. Preserve each scroll position and draft. Maximum room for orbit and history separately, an extra tap to start talking. Hide tabs while typing. Put capacity on Gordon and in Pulse.
- [B · One conversation](0006-mobile-command/B.png). Recommended for working through Gordon. Start with a smaller orbit above the latest conversation, then scroll it away. Keep one transcript and a full-width composer. A compact allowance label opens capacity. Reach Decisions and Pulse beside each other just above the composer. Pulse opens as an expandable sheet. Hide orbit and shortcuts during typing. Return to the previous anchor on dismissal. Trade-off is less permanent room for the orbit and no simultaneous chart and chat.
- [C · Decisions first](0006-mobile-command/C.png). Start on open work, with a small Gordon header opening the orbit. Go directly to chat when clear. Chat and Pulse are bottom actions. Maximizes throughput on a decision backlog, adds a tap to converse while decisions are waiting. Show the keyboard only in chat or for a custom answer.

## Shared review and reach

Use C's second screen for every direction. Lead with the question and short context, expand sources, keep two compact comparison previews with zoom, and show selection without automatically opening a keyboard. Stick Record and Later above the safe area. Keep decline explicit under the secondary menu. Record only on tap and advance after confirmation. Preserve a draft on conflict, discussion or dismissal. Tool permissions retain exact native choices and their independent guards.

Keep a workspace menu, coordinator picker, live prompts, wakes, pause and refresh available from the header, with blocked counts visible. No extra toolbar row. Offer named agents from the agent count instead of permanent orbit labels. Use at least 44 px touch targets, bottom thumb actions and safe insets on all edges. In landscape default to chat or the focused decision with one compact header, no orbit strip or overlaid charts. Size against the visible viewport and apply the bottom inset once. With a keyboard, pin the active editor above it, collapse secondary navigation, keep the caret visible and preserve history position. Verify on iPhone Safari and installed PWA before shipping.

## Round two · Combine the favorites

[Tab placement](0006-mobile-command/R2-01.png) and [orbit height](0006-mobile-command/R2-02.png) are independent choices. Both variants open Decisions on entry when there is pending work. Recommend bottom tabs for reach and the 66 px landscape-inspired band for reading room. The 166 px alternative keeps the eye more prominent. Tap the band or Gordon tab for the full orbit. Keep the limiting allowance in the header with detail in Pulse.

[Review and keyboard](0006-mobile-command/R2-03.png) retain the full-screen review. Keep the composer immediately above the keyboard with the decision count visible. [Empty inbox](0006-mobile-command/R2-04.png) stays put after the last answer and offers Chat. On the next visit with nothing pending, start in Chat. New arrivals badge the tab without switching away from a draft. All illustrated content and keyboard states are examples.
