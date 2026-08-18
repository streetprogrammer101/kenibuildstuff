# KeniBuildStuff Mail App Phases

## Phase 1: Reliable Mailbox Core
- Offline inbox cache with cache freshness and sync status.
- Pull-to-refresh and foreground/background refresh.
- Draft autosave and recovery.
- Read/unread synchronization through IMAP.
- Session expiry handling and logout-all-devices support.

## Phase 2: Email Productivity
- Conversation threading.
- Swipe actions for archive, delete, spam, and mark read.
- Contact autocomplete from prior recipients.
- Scheduled send and undo send.
- Templates and signatures.
- Labels, custom folders, and full drawer synchronization.
- Attachment gallery, preview, secure download, and sharing.
- Print/export to PDF.
- Calendar invite detection.
- Follow-up and deadline reminders.
- Server-side sorting rules.

## Phase 3: AI Assistance
- Inbox priority scoring.
- Attention dashboard.
- Suggested replies requiring user approval.
- Email-to-task conversion.
- Thread summaries.
- Scam and phishing warnings.
- Language detection and translation.
- Voice commands for reading and mailbox actions.

## Phase 4: Admin Operations
- Authenticated user and mailbox management.
- Scheduled and targeted broadcasts.
- Audit log.
- Delivery and failure reports.
- Mailbox health dashboard.
- Remote app configuration.
- Forced session revocation.

## Phase 5: Release Quality
- Light theme alongside the blue dark theme.
- Accessibility settings and larger text.
- Tablet layout.
- Custom notification sounds.
- App lock timeout and biometric unlock.
- Crash reporting with message content excluded.
- Automated security, offline, expired-session, and device tests.
- Internal APK/EAS signing and release metadata.

## Constraints
- Mailbox passwords stay out of the Android app and are not persisted for background IMAP workers.
- True remote push requires a mail-provider webhook or a separately secured worker. Foreground refresh remains the safe fallback until that provider is selected.
- No AI usage dashboard is included, per request.
