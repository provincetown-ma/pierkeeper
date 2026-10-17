package vessels

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestPhotoVisibleTo(t *testing.T) {
	ptown, glou := uuid.New(), uuid.New()
	owner := Photo{Source: SourceOwner}
	shared := Photo{Source: SourceHarbormaster, TenantID: &ptown, SharedWithOwner: true}
	private := Photo{Source: SourceHarbormaster, TenantID: &ptown, SharedWithOwner: false}

	if !photoVisibleTo(ViewerOwner(), owner) || !photoVisibleTo(ViewerOwner(), shared) || photoVisibleTo(ViewerOwner(), private) {
		t.Fatal("owner: own and shared yes, private no")
	}
	if !photoVisibleTo(ViewerTenant(ptown), owner) || !photoVisibleTo(ViewerTenant(ptown), shared) || !photoVisibleTo(ViewerTenant(ptown), private) {
		t.Fatal("ptown staff: all three")
	}
	if !photoVisibleTo(ViewerTenant(glou), owner) || photoVisibleTo(ViewerTenant(glou), shared) || photoVisibleTo(ViewerTenant(glou), private) {
		t.Fatal("gloucester staff: only the owner's")
	}
}

func TestPhotoSentences(t *testing.T) {
	if s := photoAddedSentence("Sea Breeze", SourceHarbormaster, false); s != "added a photo of Sea Breeze (not shared with the owner)" {
		t.Fatal(s)
	}
	if s := photoAddedSentence("Sea Breeze", SourceOwner, true); s != "added a photo of Sea Breeze" {
		t.Fatal(s)
	}
	if s := photoSharedSentence("Sea Breeze", true); s != "shared a photo of Sea Breeze with the owner" {
		t.Fatal(s)
	}
	if s := photoSharedSentence("Sea Breeze", false); s != "stopped sharing a photo of Sea Breeze with the owner" {
		t.Fatal(s)
	}
}

func TestCheckUpload(t *testing.T) {
	if err := checkUpload(PhotoUpload{ContentType: "image/heic", Data: []byte("x")}); err != ErrPhotoUnsupported {
		t.Fatalf("heic: %v", err)
	}
	if err := checkUpload(PhotoUpload{ContentType: "image/jpeg; charset=binary", Data: []byte("x")}); err != nil {
		t.Fatalf("jpeg with a parameter: %v", err)
	}
	if err := checkUpload(PhotoUpload{ContentType: "image/png", Data: make([]byte, MaxPhotoBytes+1)}); err != ErrPhotoTooLarge {
		t.Fatalf("too large: %v", err)
	}
	long := make([]rune, MaxCaptionLen+1)
	for i := range long {
		long[i] = 'é'
	}
	if err := checkUpload(PhotoUpload{ContentType: "image/png", Data: []byte("x"), Caption: string(long)}); err != ErrCaptionTooLong {
		t.Fatalf("long caption: %v", err)
	}
}

func TestOwnerNoticeText(t *testing.T) {
	subj, body := ownerNoticeText("added", "Provincetown", "Sea Breeze", "Tackle before the storm")
	if subj != "A new photo of Sea Breeze" || !strings.Contains(body, "The Provincetown harbormaster added a photo of your vessel Sea Breeze: “Tackle before the storm”.") {
		t.Fatalf("added: %q / %q", subj, body)
	}
	subj, body = ownerNoticeText("shared", "Provincetown", "Sea Breeze", "")
	if subj != "A photo of Sea Breeze was shared with you" || !strings.Contains(body, "shared a photo of your vessel Sea Breeze with you.") {
		t.Fatalf("shared: %q / %q", subj, body)
	}
	subj, _ = ownerNoticeText("updated", "Provincetown", "Sea Breeze", "x")
	if subj != "A photo of Sea Breeze was updated" {
		t.Fatal(subj)
	}
	subj, body = ownerNoticeText("removed", "Provincetown", "Sea Breeze", "x")
	if subj != "A photo of Sea Breeze was removed" || !strings.Contains(body, "Open My vessels and choose Sea Breeze") {
		t.Fatalf("removed: %q / %q", subj, body)
	}
}
