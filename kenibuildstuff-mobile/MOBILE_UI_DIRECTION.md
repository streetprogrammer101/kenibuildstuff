# KeniBuildStuff Mail Mobile UI Direction

## Product Shape
- Treat the app as a focused mobile mail workspace, not a scaled desktop layout.
- Major sections use bottom navigation: Inbox, Files, AI, Settings.
- Secondary folders and account actions use a slide-out drawer.
- Keep one primary action visible per screen.
- Use full-screen flows for complex work and bottom-sheet modals for short actions.

## Visual System
- Use neutral soft surfaces with the KeniBuildStuff blue as an accent.
- Keep cards restrained: subtle border, 12-16px radius, limited shadow.
- Use an 8px spacing rhythm and comfortable 14-16px body text.
- Preserve the supplied logo and blue/cyan brand identity without blue-filling every card.
- Support both light and dark themes through shared design tokens.

## Mail Screens
- Inbox: greeting/status, search, compact message cards, contextual actions.
- Reader: subject, sender identity, message body, attachments, reply actions.
- Files: upload, preview, share, download, delete, storage status.
- AI: attention queue first, then analysis and approved compose actions.
- Settings: notification, security, mailbox, accessibility, and session controls.

## Motion and Accessibility
- Use 150-250ms transitions, card entrance, drawer/modal motion, and press feedback.
- Respect reduced-motion preferences by disabling nonessential animation.
- Keep touch targets large, labels descriptive, and status visible in text as well as color.
- Empty states must explain the next useful action.
- Avoid horizontal scrolling, crowded permanent panels, and decorative motion behind controls.
