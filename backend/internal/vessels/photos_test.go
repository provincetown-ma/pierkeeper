package vessels

import (
	"math"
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

func TestNormalizePhotoPage(t *testing.T) {
	paged, lim, off, err := NormalizePhotoPage(PhotoPageQuery{})
	if err != nil || paged || lim != 0 || off != 0 {
		t.Fatalf("unpaged: paged=%v lim=%d off=%d err=%v", paged, lim, off, err)
	}
	zero := 0
	neg := -1
	tooBig := MaxPhotoPageLimit + 1
	ten := 10
	twenty := 20

	if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Limit: &zero}); err == nil || err.(*PhotoPageError).Field != "limit" {
		t.Fatalf("limit=0: %v", err)
	}
	if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Limit: &neg}); err == nil || err.(*PhotoPageError).Field != "limit" {
		t.Fatalf("limit=-1: %v", err)
	}
	if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Limit: &tooBig}); err == nil || err.(*PhotoPageError).Field != "limit" {
		t.Fatalf("limit>max: %v", err)
	}
	if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Offset: &neg}); err == nil || err.(*PhotoPageError).Field != "offset" {
		t.Fatalf("offset=-1: %v", err)
	}
	if math.MaxInt > math.MaxInt32 {
		overInt32 := int(math.MaxInt32) + 1
		wrapped := int(1) << 32
		if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Offset: &overInt32}); err == nil || err.(*PhotoPageError).Field != "offset" {
			t.Fatalf("offset=MaxInt32+1: %v", err)
		}
		if _, _, _, err := NormalizePhotoPage(PhotoPageQuery{Offset: &wrapped}); err == nil || err.(*PhotoPageError).Field != "offset" {
			t.Fatalf("offset=1<<32: %v", err)
		}
	}
	paged, lim, off, err = NormalizePhotoPage(PhotoPageQuery{Offset: &ten})
	if err != nil || !paged || lim != DefaultPhotoPageLimit || off != 10 {
		t.Fatalf("offset only: paged=%v lim=%d off=%d err=%v", paged, lim, off, err)
	}
	paged, lim, off, err = NormalizePhotoPage(PhotoPageQuery{Limit: &twenty, Offset: &zero})
	if err != nil || !paged || lim != 20 || off != 0 {
		t.Fatalf("limit+offset: paged=%v lim=%d off=%d err=%v", paged, lim, off, err)
	}
}
