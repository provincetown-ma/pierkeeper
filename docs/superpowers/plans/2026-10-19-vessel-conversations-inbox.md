# Vessel Conversations, Unified Inbox, Vessel Timeline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The harbormaster sends a message with photos about a vessel; the owner gets it by email (photos inline), under the bell and in one inbox, and replies with text and photos; each vessel has one timeline both sides see; staff have an admin inbox of every resident conversation.

**Architecture:** Migration 0086 adds four tenant-scoped tables (threads, messages, message photos, reads). The thread code lives in `internal/vessels` (`chat.go`, `timeline.go`); emails go through exported methods on `applications.Service` injected as a notifier; the inbox is a read model (`internal/inbox`, UNION over application threads, vessel threads, announcements).

**Spec:** `docs/superpowers/specs/2026-10-19-vessel-conversations-inbox-design.md` — READ ALL OF IT, especially "Review decisions" at the end, which override the text above it. Background in CLAUDE.md: conventions (#1, #2, #3, #9, #11, #15, #17, #18, #19, #20, #21), "Vessel photos…", "Messages to customers", "Action items", "Live activity feed", "Auth → Email", "Email delivery tracking".

**Commands/rules:** OpenAPI first + `PATH=$(go env GOPATH)/bin:$PATH make generate`; SQL in `backend/queries` + `cd backend && sqlc generate`; add 0086 to `backend/sqlc.yaml`. Backend tests: `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' go test ./internal/<pkg> -count=1` (full: `./internal/... -p 2 -timeout 1500s`). Never run `cmd/migrate` against the shared local server. Web: `pnpm --filter web test`, `pnpm --filter web build`. Simplified Technical English. Commit per task with only your files by path; message ends with `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`. Do not push.

---

### Task 1: Data, images, mailer, chat core (backend)

**Files:** `backend/migrations/0086_vessel_conversations.{up,down}.sql`, `backend/sqlc.yaml`, `backend/queries/vessel_chat.sql`, `backend/internal/vessels/{chat.go,timeline.go,chat_test.go,timeline_test.go}`, `backend/internal/images/image.go` (+test), `backend/internal/auth/{mailer types,postmark.go,logmailer}` (+tests), `backend/internal/email` (template + test), `backend/internal/db/migrate_vessel_conversations_test.go`.

- [ ] Migration per spec + Review decision 1 (copy the RLS block and composite-FK style from 0083/0076/0064; grant any sequence if a bigserial is used — prefer uuid ids).
- [ ] `images.Resize(data, contentType, longestSide, quality)`; `Thumbnail` calls it. Tests: sizes, orientation kept.
- [ ] `auth.Email.Inline []InlineImage{ContentID, Name, ContentType, Data}`; Postmark `Attachments` with `ContentID: "cid:<id>"` (contract test against an in-process server like `postmark_test.go`); LogMailer logs names/sizes; AllowlistMailer passes through (test).
- [ ] `internal/email`: `Message.Images []Image{ContentID, Alt, Width}` rendered as `<img src="cid:{{.ContentID}}" …>` (literal `cid:`); plaintext "(N photos attached)". Test the HTML contains `src="cid:p1"`.
- [ ] `vessels/chat.go`: `SendFromStaff`, `ReplyFromOwner`, `systemPhotosShared` (called from `AddPhotoForTenant`/`UpdatePhotoForTenant` per Review decision 5), `MarkRead`, `Thread`; feed rows (`vessel.message_from_staff|from_owner` added to `feed.Kinds`, category messages, major); audit `vessel.message.send`; a `ChatNotifier` interface (`SendVesselMessageEmail`, `NotifyAdminsVesselReply`) set by `SetChatNotifier`, called after commit with the inline images (read originals from the blob store, `images.Resize(…,1200,82)`, at most 5). Remove `OwnerNotice`/`ownerNoticeText`/`SetOwnerNotifier` and their test.
- [ ] `vessels/timeline.go`: entries per spec + Review decision 10; pure `timelineVisibleTo` (unit-tested).
- [ ] Service-level DB tests for send/reply/visibility/removed/non-member. Commit.

### Task 2: API, emails, inbox, action items, feed (backend)

**Files:** `openapi/openapi.yaml`, `backend/internal/api/{vessel_chat_handlers.go,inbox_handlers.go,router.go}`, `backend/internal/inbox/*`, `backend/queries/inbox.sql`, `backend/internal/applications/{vessel_email.go,action_items.go}`, `backend/queries/action_items.sql`, `backend/cmd/server/main.go`, `backend/internal/api/map_e2e_test.go`, `backend/internal/api/{vessel_conversations_e2e_test.go,inbox_e2e_test.go}`, update `vessel_photos_e2e_test.go` and `activity_feed_e2e_test.go`.

- [ ] OpenAPI: `GET/POST /vessels/{id}/messages` (owner read thread / reply `{body, photoIds}`), `POST /vessels/{id}/messages/read`, `GET /vessels/{id}/timeline`; admin: `GET/POST /admin/vessels/{id}/messages` (`{body, photoIds, asksReply}`), `POST …/read`, `GET /admin/vessels/{id}/timeline`; `GET /me/inbox`, `GET /me/inbox/count`, `GET /admin/inbox`, `GET /admin/inbox/count`; schemas `VesselMessage`, `VesselThread`, `TimelineEntry`, `Conversation`, `InboxPage`; `ActionItem.kind` += `vessel_message`. `make generate`.
- [ ] Handlers (owner `RequireAuth`; admin `RequireAdmin`; apex 404); errors → `ErrorResponse` with `field`.
- [ ] `applications.Service.SendVesselMessageEmail` (tracked, kind `vessel_message`, recorded with the owner; claim link for an unclaimed owner, untracked) and `NotifyAdminsVesselReply` (through `emailActiveAdmins`, "View and reply" → `/admin/vessels/{id}`); thread `Inline` through `sendMessage`/`sendRendered`. Wire `SetChatNotifier` in `main.go` and the e2e env.
- [ ] Action items: resident + admin `vessel_message` per spec.
- [ ] `internal/inbox`: me + admin pages and counts per spec + Review decision 8.
- [ ] e2e: the walk-through in the spec's Tests section, the inbox e2e, the updated photo e2e (system entry, no announcement), the feed kinds. Full backend suite. Commit.

### Task 3: Web

**Files:** `web/src/vessels/{VesselTimeline.tsx,VesselComposer.tsx,…}`, `web/src/vessels/VesselPage.tsx`, `web/src/messages/{Inbox.tsx (rewrite),ConversationRow.tsx,AdminMessages.tsx (tabs)}`, `web/src/App.tsx` (admin messages guard → `RequireAdmin`), `web/src/nav/{navLinks.ts,ResidentBar.tsx,AdminNav.tsx}` (badges), `web/src/test/server.ts`, tests.

- [ ] Vessel page timeline + composer in both modes (spec Web section + Review decisions 3, 12, 13); marks read on open + `actionItemsChanged()`.
- [ ] Resident inbox `/account/messages`; account-menu unread badge.
- [ ] Admin `/admin/messages` tabs Conversations / Sent to groups (permission-aware); nav without permission; unread badge.
- [ ] Tests (MSW + RTL): composer sends ids with `shared=false` uploads, timeline renders entries per mode, inbox filters + unread + needs-reply, admin tabs with and without `messages.send`, badges. Full web suite + build. Commit.

### Task 4: Docs, review, gate, push

- [ ] CLAUDE.md: a "Vessel conversations, the inbox and the vessel timeline" section; update convention #20 (Messages for every admin), the "owner is told" paragraph in Vessel photos, Action items kinds, Messages to customers (tabs).
- [ ] Code review (money/privacy: a private photo never reaches the owner; a feed/email failure never fails the send).
- [ ] Full backend suite + web suite + build. Push `staging`; verify the deploy.
