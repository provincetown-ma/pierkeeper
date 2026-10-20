package vessels

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/images"
)

// Vessel conversations (migration 0086). One thread per (vessel, municipality) between the
// harbormaster and the vessel's owner. The harbormaster writes with text and photos (their
// photos become SHARED with the owner); the owner replies with text and their own photos.
// A harbormaster photo shared outside a message becomes a SYSTEM entry in the thread. The
// photos of a message follow the ONE visibility rule (photoVisibleTo): a private photo never
// reaches the owner. Emails go out AFTER the commit through the ChatNotifier, best-effort.

const (
	AuthorStaff  = "staff"
	AuthorOwner  = "owner"
	AuthorSystem = "system"

	MaxMessageLen    = 5000
	MaxMessagePhotos = 10
	// MaxInlinePhotos is the most photos an email shows in place; the rest are counted.
	MaxInlinePhotos = 5
	// InlinePhotoSide and InlinePhotoQuality size an inline photo (JPEG).
	InlinePhotoSide    = 1200
	InlinePhotoQuality = 82
)

var (
	ErrMessageEmpty       = errors.New("write a message or add a photo")
	ErrMessageTooLong     = errors.New("the message is too long")
	ErrMessagePhoto       = errors.New("a photo cannot be sent with this message")
	ErrTooManyMsgPhotos   = errors.New("too many photos in one message")
	ErrOwnerNotMember     = errors.New("the owner of this vessel has no account here")
	ErrVesselRemovedOwner = errors.New("the owner removed this vessel")
)

// ChatNotifier sends the emails of a conversation. applications.Service implements it
// (branding, the tenant host, claim links, tracking, emailActiveAdmins). Called AFTER the
// commit; a failure is logged and never fails the message.
type ChatNotifier interface {
	// SendVesselMessageEmail emails the owner a staff message or a system "shared photos"
	// entry, with the photos inline.
	SendVesselMessageEmail(ctx context.Context, tid uuid.UUID, in VesselMessageEmail) error
	// NotifyAdminsVesselReply emails the active admins that the owner wrote.
	NotifyAdminsVesselReply(ctx context.Context, tid uuid.UUID, in VesselReplyNotice) error
}

// SetChatNotifier wires the notifier (nil = no emails).
func (s *Service) SetChatNotifier(n ChatNotifier) { s.chatNotify = n }

// Email kinds of a VesselMessageEmail.
const (
	EmailKindMessage      = "message"       // a staff message
	EmailKindPhotosShared = "photos_shared" // the system entry: photos shared outside a message
)

// VesselMessageEmail is the owner's email about a staff message or shared photos.
type VesselMessageEmail struct {
	Kind          string // EmailKindMessage | EmailKindPhotosShared
	MessageID     uuid.UUID
	VesselID      uuid.UUID
	VesselName    string
	OwnerMemberID uuid.UUID
	OwnerEmail    string
	OwnerName     string
	AuthorName    string
	Body          string
	AsksReply     bool
	PhotoCount    int                // every photo of the message
	Inline        []auth.InlineImage // at most MaxInlinePhotos, resized; ContentID p1, p2, …
}

// MorePhotos is how many photos the email does not show in place.
func (e VesselMessageEmail) MorePhotos() int {
	if n := e.PhotoCount - len(e.Inline); n > 0 {
		return n
	}
	return 0
}

// VesselReplyNotice tells the active admins that the owner wrote about a vessel.
type VesselReplyNotice struct {
	MessageID     uuid.UUID
	VesselID      uuid.UUID
	VesselName    string
	OwnerMemberID uuid.UUID
	OwnerEmail    string
	OwnerName     string
	Body          string
	PhotoCount    int
}

// ChatViewer is who reads a thread or a timeline: the owner (by identity) or the
// municipality's staff (by membership; nil for a platform super-admin with none here).
type ChatViewer struct {
	staff      bool
	IdentityID uuid.UUID
	MemberID   *uuid.UUID
}

func ChatOwner(identityID uuid.UUID) ChatViewer { return ChatViewer{IdentityID: identityID} }
func ChatStaff(memberID *uuid.UUID) ChatViewer  { return ChatViewer{staff: true, MemberID: memberID} }

// IsStaff reports whether the viewer is the municipality's staff.
func (v ChatViewer) IsStaff() bool { return v.staff }

func (v ChatViewer) photoViewer(tid uuid.UUID) Viewer {
	if v.staff {
		return ViewerTenant(tid)
	}
	return ViewerOwner()
}

// VesselMessage is one entry of a thread.
type VesselMessage struct {
	ID           uuid.UUID
	AuthorRole   string // staff | owner | system
	AuthorUserID *uuid.UUID
	AuthorName   string
	Body         string
	AsksReply    bool
	CreatedAt    time.Time
	Photos       []Photo // only the ones the viewer may see
	Unread       bool    // from the other side, newer than the viewer's read
}

// VesselThread is a vessel's conversation here, as the viewer sees it. ID is nil when no
// message exists yet.
type VesselThread struct {
	ID            *uuid.UUID
	VesselID      uuid.UUID
	VesselName    string
	OwnerMemberID *uuid.UUID
	OwnerName     string
	OwnerEmail    string
	RemovedAt     *time.Time
	AwaitingOwner bool
	ReadAt        *time.Time
	Messages      []VesselMessage
}

// fromOtherSide: for the owner, staff and system entries; for staff, owner messages.
func fromOtherSide(staffViewer bool, role string) bool {
	if staffViewer {
		return role == AuthorOwner
	}
	return role == AuthorStaff || role == AuthorSystem
}

// cleanPhotoIDs drops duplicates, keeping the order.
func cleanPhotoIDs(ids []uuid.UUID) []uuid.UUID {
	seen := map[uuid.UUID]bool{}
	out := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if id == uuid.Nil || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// checkMessage validates the body and the photo count. Pure.
func checkMessage(body string, photoIDs []uuid.UUID) (string, error) {
	body = strings.TrimSpace(body)
	if len([]rune(body)) > MaxMessageLen {
		return "", ErrMessageTooLong
	}
	if body == "" && len(photoIDs) == 0 {
		return "", ErrMessageEmpty
	}
	if len(photoIDs) > MaxMessagePhotos {
		return "", ErrTooManyMsgPhotos
	}
	return body, nil
}

// photosSharedSentence is the body of the system entry. Pure.
func photosSharedSentence(n int) string {
	if n == 1 {
		return "The harbormaster shared 1 photo."
	}
	return "The harbormaster shared " + strconv.Itoa(n) + " photos."
}

// staffMessageSentence is the feed sentence of a staff message. Pure.
func staffMessageSentence(actor, vessel, owner string, photos int, asksReply bool) string {
	s := actor + " sent a message about " + vessel + " to " + owner
	switch {
	case photos == 1:
		s += " with 1 photo"
	case photos > 1:
		s += " with " + strconv.Itoa(photos) + " photos"
	}
	if asksReply {
		s += " and asked for a reply"
	}
	return s
}

// ownerMessageSentence is the feed sentence of an owner message. Pure.
func ownerMessageSentence(owner, vessel, body string, photos int) string {
	s := owner + " wrote about " + vessel
	if body != "" {
		s += ": “" + feed.Excerpt(body, 120) + "”"
	}
	switch {
	case photos == 1:
		s += " (1 photo)"
	case photos > 1:
		s += " (" + strconv.Itoa(photos) + " photos)"
	}
	return s
}

// insertMessage writes the message, its photo links and the thread's new state.
func insertMessage(ctx context.Context, q *gen.Queries, tid uuid.UUID, thread gen.VesselThread, role string, author *uuid.UUID, authorName, body string, asksReply bool, photoIDs []uuid.UUID) (gen.InsertVesselMessageRow, error) {
	m, err := q.InsertVesselMessage(ctx, gen.InsertVesselMessageParams{
		TenantID: tid, ThreadID: thread.ID, AuthorRole: role, AuthorUserID: toPgUUID(author),
		AuthorName: authorName, Body: body, AsksReply: asksReply,
	})
	if err != nil {
		return m, err
	}
	for i, pid := range photoIDs {
		if err := q.InsertVesselMessagePhoto(ctx, gen.InsertVesselMessagePhotoParams{
			TenantID: tid, MessageID: m.ID, PhotoID: pid, Position: int32(i),
		}); err != nil {
			return m, err
		}
	}
	switch role {
	case AuthorStaff:
		err = q.TouchVesselThread(ctx, gen.TouchVesselThreadParams{ID: thread.ID, AwaitingOwner: asksReply})
	case AuthorOwner:
		err = q.TouchVesselThread(ctx, gen.TouchVesselThreadParams{ID: thread.ID, AwaitingOwner: false})
	default:
		err = q.TouchVesselThreadKeepAwaiting(ctx, thread.ID)
	}
	return m, err
}

// pendingEmail is an owner email to send after the commit.
type pendingEmail struct {
	in       VesselMessageEmail
	photoIDs []uuid.UUID
}

// SendFromStaff sends a staff message about a vessel to its owner. Every photo must be THIS
// municipality's harbormaster photo of THIS vessel; it becomes shared with the owner. One
// tenant tx: the usage-link, the thread, the message, the read for the sender, the audit row
// and the feed row. After the commit: the owner's email (best-effort).
func (s *Service) SendFromStaff(ctx context.Context, tid uuid.UUID, actor Actor, vesselID uuid.UUID, body string, photoIDs []uuid.UUID, asksReply bool) (VesselMessage, error) {
	photoIDs = cleanPhotoIDs(photoIDs)
	body, err := checkMessage(body, photoIDs)
	if err != nil {
		return VesselMessage{}, err
	}
	var out VesselMessage
	var pending *pendingEmail
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		if v.RemovedAt != nil {
			return ErrVesselRemovedOwner
		}
		if v.OwnerMemberID == nil {
			return ErrOwnerNotMember
		}
		for _, pid := range photoIDs {
			p, e := s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, pid)
			if errors.Is(e, ErrPhotoNotFound) {
				return ErrMessagePhoto
			}
			if e != nil {
				return e
			}
			if p.Source != SourceHarbormaster || p.TenantID == nil || *p.TenantID != tid {
				return ErrMessagePhoto
			}
			if !p.SharedWithOwner {
				yes := true
				if _, e := q.UpdateVesselPhoto(ctx, gen.UpdateVesselPhotoParams{ID: pid, SharedWithOwner: &yes}); e != nil {
					return e
				}
			}
		}
		memberID, name, e := feed.MemberAndName(ctx, q, actor.UserID, feed.CtxName(ctx, feed.Or(actor.Email, "Staff")))
		if e != nil {
			return e
		}
		thread, e := q.UpsertVesselThread(ctx, gen.UpsertVesselThreadParams{TenantID: tid, VesselID: vesselID, OwnerUserID: *v.OwnerMemberID})
		if e != nil {
			return e
		}
		m, e := insertMessage(ctx, q, tid, thread, AuthorStaff, memberID, name, body, asksReply, photoIDs)
		if e != nil {
			return e
		}
		if memberID != nil {
			if e := q.MarkVesselThreadRead(ctx, gen.MarkVesselThreadReadParams{TenantID: tid, UserID: *memberID, ThreadID: thread.ID}); e != nil {
				return e
			}
		}
		detail := map[string]any{"vesselId": vesselID, "vesselName": v.Name, "photoIds": photoIDs, "asksReply": asksReply}
		b, e := json.Marshal(detail)
		if e != nil {
			return e
		}
		if e := q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
			TenantID: tid, ActorUserID: toPgUUID(actor.UserID), ActorEmail: actor.Email, Action: "vessel.message.send",
			TargetUserID: toPgUUID(v.OwnerMemberID), Detail: b,
		}); e != nil {
			return e
		}
		owner := strOr(v.OwnerName, v.OwnerEmail)
		vid := v.ID
		fd := map[string]any{"messageId": m.ID, "photoIds": photoIDs, "asksReply": asksReply, "excerpt": feed.Excerpt(body, 140)}
		if e := feed.Record(ctx, q, tid, feed.Event{
			Kind: "vessel.message_from_staff", ActorKind: feed.ActorStaff, ActorUserID: memberID, ActorName: name,
			SubjectUserID: v.OwnerMemberID, SubjectName: owner, VesselID: &vid, VesselName: v.Name,
			Summary: staffMessageSentence(name, v.Name, owner, len(photoIDs), asksReply),
			Link:    "/admin/vessels/" + vid.String(), Detail: fd,
		}); e != nil {
			return e
		}
		out = VesselMessage{
			ID: m.ID, AuthorRole: AuthorStaff, AuthorUserID: memberID, AuthorName: name, Body: body,
			AsksReply: asksReply, CreatedAt: m.CreatedAt.Time,
		}
		for _, pid := range photoIDs {
			p, e := s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, pid)
			if e != nil {
				return e
			}
			out.Photos = append(out.Photos, p)
		}
		pending = &pendingEmail{in: VesselMessageEmail{
			Kind: EmailKindMessage, MessageID: m.ID, VesselID: vid, VesselName: v.Name,
			OwnerMemberID: *v.OwnerMemberID, OwnerEmail: v.OwnerEmail, OwnerName: owner,
			AuthorName: name, Body: body, AsksReply: asksReply, PhotoCount: len(photoIDs),
		}, photoIDs: photoIDs}
		return nil
	})
	if err != nil {
		return VesselMessage{}, err
	}
	s.sendOwnerEmail(ctx, tid, pending)
	return out, nil
}

// ReplyFromOwner is the owner's message about their vessel at this municipality. The vessel
// must be the caller's and not removed, used here (else ErrNotFound) and the owner a member
// here (else ErrOwnerNotMember). Photos must be the owner's own photos of this vessel. One
// tenant tx; after the commit, the active admins are emailed (best-effort).
func (s *Service) ReplyFromOwner(ctx context.Context, tid, identityID, vesselID uuid.UUID, body string, photoIDs []uuid.UUID) (VesselMessage, error) {
	photoIDs = cleanPhotoIDs(photoIDs)
	body, err := checkMessage(body, photoIDs)
	if err != nil {
		return VesselMessage{}, err
	}
	if _, err := s.Get(ctx, identityID, vesselID); err != nil {
		return VesselMessage{}, err
	}
	var out VesselMessage
	var notice *VesselReplyNotice
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		if v.OwnerMemberID == nil {
			return ErrOwnerNotMember
		}
		for _, pid := range photoIDs {
			p, e := s.getPhotoTx(ctx, q, ViewerOwner(), vesselID, pid)
			if errors.Is(e, ErrPhotoNotFound) {
				return ErrMessagePhoto
			}
			if e != nil {
				return e
			}
			if p.Source != SourceOwner {
				return ErrMessagePhoto
			}
		}
		owner := strOr(v.OwnerName, v.OwnerEmail)
		thread, e := q.UpsertVesselThread(ctx, gen.UpsertVesselThreadParams{TenantID: tid, VesselID: vesselID, OwnerUserID: *v.OwnerMemberID})
		if e != nil {
			return e
		}
		m, e := insertMessage(ctx, q, tid, thread, AuthorOwner, v.OwnerMemberID, owner, body, false, photoIDs)
		if e != nil {
			return e
		}
		if e := q.MarkVesselThreadRead(ctx, gen.MarkVesselThreadReadParams{TenantID: tid, UserID: *v.OwnerMemberID, ThreadID: thread.ID}); e != nil {
			return e
		}
		vid := v.ID
		if e := feed.Record(ctx, q, tid, feed.Event{
			Kind: "vessel.message_from_owner", ActorKind: feed.ActorResident, ActorUserID: v.OwnerMemberID, ActorName: owner,
			SubjectUserID: v.OwnerMemberID, SubjectName: owner, VesselID: &vid, VesselName: v.Name,
			Summary: ownerMessageSentence(owner, v.Name, body, len(photoIDs)),
			Link:    "/admin/vessels/" + vid.String(),
			Detail:  map[string]any{"messageId": m.ID, "photoIds": photoIDs},
		}); e != nil {
			return e
		}
		out = VesselMessage{
			ID: m.ID, AuthorRole: AuthorOwner, AuthorUserID: v.OwnerMemberID, AuthorName: owner, Body: body,
			CreatedAt: m.CreatedAt.Time,
		}
		for _, pid := range photoIDs {
			p, e := s.getPhotoTx(ctx, q, ViewerOwner(), vesselID, pid)
			if e != nil {
				return e
			}
			out.Photos = append(out.Photos, p)
		}
		notice = &VesselReplyNotice{
			MessageID: m.ID, VesselID: vid, VesselName: v.Name, OwnerMemberID: *v.OwnerMemberID,
			OwnerEmail: v.OwnerEmail, OwnerName: owner, Body: body, PhotoCount: len(photoIDs),
		}
		return nil
	})
	if err != nil {
		return VesselMessage{}, err
	}
	if s.chatNotify != nil && notice != nil {
		if e := s.chatNotify.NotifyAdminsVesselReply(ctx, tid, *notice); e != nil {
			slog.Error("vessel chat: admin reply email", "tenant", tid, "vessel", vesselID, "err", e)
		}
	}
	return out, nil
}

// systemPhotosShared writes the system entry "The harbormaster shared N photos" when a
// harbormaster photo becomes visible to the owner (added shared, or shared later). It runs in
// the photo action's tenant tx. Skipped when the owner has no membership here or the vessel
// is removed. Returns the owner email to send after the commit (nil when skipped). It writes
// no feed row: the photo row covers it.
func (s *Service) systemPhotosShared(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, v TenantVessel, photoIDs []uuid.UUID) (*pendingEmail, error) {
	if v.OwnerMemberID == nil || v.RemovedAt != nil || len(photoIDs) == 0 {
		return nil, nil
	}
	memberID, name, err := feed.MemberAndName(ctx, q, actor.UserID, feed.CtxName(ctx, feed.Or(actor.Email, "Staff")))
	if err != nil {
		return nil, err
	}
	thread, err := q.UpsertVesselThread(ctx, gen.UpsertVesselThreadParams{TenantID: tid, VesselID: v.ID, OwnerUserID: *v.OwnerMemberID})
	if err != nil {
		return nil, err
	}
	body := photosSharedSentence(len(photoIDs))
	m, err := insertMessage(ctx, q, tid, thread, AuthorSystem, memberID, name, body, false, photoIDs)
	if err != nil {
		return nil, err
	}
	return &pendingEmail{in: VesselMessageEmail{
		Kind: EmailKindPhotosShared, MessageID: m.ID, VesselID: v.ID, VesselName: v.Name,
		OwnerMemberID: *v.OwnerMemberID, OwnerEmail: v.OwnerEmail, OwnerName: strOr(v.OwnerName, v.OwnerEmail),
		AuthorName: name, Body: body, PhotoCount: len(photoIDs),
	}, photoIDs: photoIDs}, nil
}

// sendOwnerEmail reads the photos (at most MaxInlinePhotos), resizes them and calls the
// notifier. Everything is best-effort and logged.
func (s *Service) sendOwnerEmail(ctx context.Context, tid uuid.UUID, p *pendingEmail) {
	if p == nil || s.chatNotify == nil {
		return
	}
	in := p.in
	in.Inline = s.inlinePhotos(ctx, in.VesselID, p.photoIDs)
	if err := s.chatNotify.SendVesselMessageEmail(ctx, tid, in); err != nil {
		slog.Error("vessel chat: owner email", "tenant", tid, "vessel", in.VesselID, "kind", in.Kind, "err", err)
	}
}

// inlinePhotos makes the inline images of an email: the first MaxInlinePhotos photos, each
// from the ORIGINAL, at most InlinePhotoSide px on the longest side, JPEG. A photo that cannot
// be read is skipped (logged). ContentIDs are p1, p2, … in the order of the photos.
func (s *Service) inlinePhotos(ctx context.Context, vesselID uuid.UUID, photoIDs []uuid.UUID) []auth.InlineImage {
	if s.blob == nil {
		return nil
	}
	var out []auth.InlineImage
	for _, pid := range photoIDs {
		if len(out) >= MaxInlinePhotos {
			break
		}
		data, ct, err := s.readOriginal(ctx, vesselID, pid)
		if err == nil {
			var th images.Thumb
			th, err = images.Resize(data, ct, InlinePhotoSide, InlinePhotoQuality)
			if err == nil {
				n := len(out) + 1
				out = append(out, auth.InlineImage{
					ContentID: "p" + strconv.Itoa(n), Name: fmt.Sprintf("photo-%d.jpg", n),
					ContentType: "image/jpeg", Data: th.JPEG,
				})
				continue
			}
		}
		slog.Error("vessel chat: inline photo", "vessel", vesselID, "photo", pid, "err", err)
	}
	return out
}

// readOriginal reads a photo's original bytes (the global row; the caller already checked it).
func (s *Service) readOriginal(ctx context.Context, vesselID, photoID uuid.UUID) ([]byte, string, error) {
	r, err := s.store.Queries().GetVesselPhoto(ctx, gen.GetVesselPhotoParams{ID: photoID, VesselID: vesselID})
	if err != nil {
		return nil, "", err
	}
	rc, err := s.blob.Get(ctx, r.StorageKey)
	if err != nil {
		return nil, "", err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, MaxPhotoBytes+1))
	if err != nil {
		return nil, "", err
	}
	return data, r.ContentType, nil
}

// chatVessel resolves the vessel for a viewer inside the tenant tx. The owner: the vessel is
// theirs and not removed (checked with Get before the tx), read here even when not used here
// (no thread then). Staff: the usage-link.
func (s *Service) chatVessel(ctx context.Context, q *gen.Queries, v ChatViewer, vesselID uuid.UUID) (TenantVessel, error) {
	if v.staff {
		return s.tenantVessel(ctx, q, vesselID)
	}
	r, err := q.GetVesselForTenant(ctx, vesselID)
	if errors.Is(err, pgx.ErrNoRows) {
		return TenantVessel{}, ErrNotFound
	}
	if err != nil {
		return TenantVessel{}, err
	}
	return tenantVesselFromRow(r), nil
}

// viewerMember is the membership whose reads count: the owner's membership here, or the
// staff member (nil = no read state).
func viewerMember(v ChatViewer, tv TenantVessel) *uuid.UUID {
	if v.staff {
		return v.MemberID
	}
	return tv.OwnerMemberID
}

// Thread reads a vessel's conversation here as the viewer sees it: messages oldest first,
// each with the photos the viewer may see and its unread flag.
func (s *Service) Thread(ctx context.Context, tid uuid.UUID, viewer ChatViewer, vesselID uuid.UUID) (VesselThread, error) {
	if !viewer.staff {
		if _, err := s.Get(ctx, viewer.IdentityID, vesselID); err != nil {
			return VesselThread{}, err
		}
	}
	var out VesselThread
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		tv, e := s.chatVessel(ctx, q, viewer, vesselID)
		if e != nil {
			return e
		}
		out, e = s.threadTx(ctx, q, tid, viewer, tv)
		return e
	})
	return out, err
}

// threadTx assembles the thread inside a tenant tx.
func (s *Service) threadTx(ctx context.Context, q *gen.Queries, tid uuid.UUID, viewer ChatViewer, tv TenantVessel) (VesselThread, error) {
	out := VesselThread{
		VesselID: tv.ID, VesselName: tv.Name, OwnerMemberID: tv.OwnerMemberID,
		OwnerName: strOr(tv.OwnerName, tv.OwnerEmail), OwnerEmail: tv.OwnerEmail, RemovedAt: tv.RemovedAt,
		Messages: []VesselMessage{},
	}
	th, err := q.GetVesselThreadByVessel(ctx, tv.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	id := th.ID
	out.ID, out.AwaitingOwner = &id, th.AwaitingOwner
	member := viewerMember(viewer, tv)
	if member != nil {
		r, e := q.GetVesselThreadRead(ctx, gen.GetVesselThreadReadParams{UserID: *member, ThreadID: th.ID})
		if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			return out, e
		}
		if e == nil && r.Valid {
			t := r.Time
			out.ReadAt = &t
		}
	}
	rows, err := q.ListVesselThreadMessages(ctx, th.ID)
	if err != nil {
		return out, err
	}
	photoRows, err := q.ListVesselThreadMessagePhotos(ctx, th.ID)
	if err != nil {
		return out, err
	}
	pv := viewer.photoViewer(tid)
	byMsg := map[uuid.UUID][]Photo{}
	for _, r := range photoRows {
		p := Photo{
			ID: r.ID, VesselID: r.VesselID, Source: r.Source, TenantID: fromPgUUID(r.TenantID),
			SharedWithOwner: r.SharedWithOwner, ContentType: r.ContentType, SizeBytes: r.SizeBytes,
			Width: int(r.Width), Height: int(r.Height), Caption: r.Caption, CreatedAt: r.CreatedAt.Time,
			IsHero: tv.HeroPhotoID != nil && *tv.HeroPhotoID == r.ID,
		}
		if photoVisibleTo(pv, p) {
			byMsg[r.MessageID] = append(byMsg[r.MessageID], p)
		}
	}
	for _, r := range rows {
		m := VesselMessage{
			ID: r.ID, AuthorRole: r.AuthorRole, AuthorUserID: fromPgUUID(r.AuthorUserID), AuthorName: r.AuthorName,
			Body: r.Body, AsksReply: r.AsksReply, CreatedAt: r.CreatedAt.Time, Photos: byMsg[r.ID],
		}
		if member != nil && fromOtherSide(viewer.staff, r.AuthorRole) && (out.ReadAt == nil || r.CreatedAt.Time.After(*out.ReadAt)) {
			m.Unread = true
		}
		out.Messages = append(out.Messages, m)
	}
	return out, nil
}

// MarkRead marks the vessel's thread here as read for the viewer. No thread, or a staff
// viewer with no membership here (a platform super-admin) → nothing.
func (s *Service) MarkRead(ctx context.Context, tid uuid.UUID, viewer ChatViewer, vesselID uuid.UUID) error {
	if !viewer.staff {
		if _, err := s.Get(ctx, viewer.IdentityID, vesselID); err != nil {
			return err
		}
	}
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		tv, e := s.chatVessel(ctx, q, viewer, vesselID)
		if e != nil {
			return e
		}
		member := viewerMember(viewer, tv)
		if member == nil {
			return nil
		}
		th, e := q.GetVesselThreadByVessel(ctx, vesselID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		if e != nil {
			return e
		}
		return q.MarkVesselThreadRead(ctx, gen.MarkVesselThreadReadParams{TenantID: tid, UserID: *member, ThreadID: th.ID})
	})
}
