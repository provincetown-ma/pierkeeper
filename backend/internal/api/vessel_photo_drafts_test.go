package api

import (
	"context"
	"errors"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
	"github.com/google/uuid"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPhotoDraftAuthenticationBoundaries(t *testing.T) {
	server := &Server{}
	tenantCtx := tenancy.WithTenant(context.Background(), &tenancy.Tenant{ID: uuid.New()})
	for _, test := range []struct {
		name string
		ctx  context.Context
		want int
	}{{"no municipality", context.Background(), 404}, {"no identity", tenantCtx, 401}} {
		t.Run(test.name, func(t *testing.T) {
			response, err := server.GetVesselPhotoDraft(test.ctx, GetVesselPhotoDraftRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			w := httptest.NewRecorder()
			if err := response.VisitGetVesselPhotoDraftResponse(w); err != nil {
				t.Fatal(err)
			}
			if w.Code != test.want {
				t.Fatal(w.Code)
			}
			deleted, err := server.DiscardVesselPhotoDraft(test.ctx, DiscardVesselPhotoDraftRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			w = httptest.NewRecorder()
			if err := deleted.VisitDiscardVesselPhotoDraftResponse(w); err != nil {
				t.Fatal(err)
			}
			if w.Code != test.want {
				t.Fatal(w.Code)
			}
			request := httptest.NewRequest(http.MethodPut, "/", nil).WithContext(test.ctx)
			w = httptest.NewRecorder()
			server.handleVesselPhotoDraftUpload(w, request)
			if w.Code != test.want {
				t.Fatal(w.Code)
			}
		})
	}
	memberCtx := auth.WithIdentity(tenantCtx, &auth.Identity{IdentityID: uuid.New(), Role: "user"})
	for _, test := range []struct {
		ctx  context.Context
		want int
	}{{context.Background(), 404}, {tenantCtx, 401}, {memberCtx, 403}} {
		response, err := server.GetAdminVesselPhotoDraft(test.ctx, GetAdminVesselPhotoDraftRequestObject{})
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		if err := response.VisitGetAdminVesselPhotoDraftResponse(w); err != nil {
			t.Fatal(err)
		}
		if w.Code != test.want {
			t.Fatal(w.Code)
		}
		deleted, err := server.DiscardAdminVesselPhotoDraft(test.ctx, DiscardAdminVesselPhotoDraftRequestObject{})
		if err != nil {
			t.Fatal(err)
		}
		w = httptest.NewRecorder()
		if err := deleted.VisitDiscardAdminVesselPhotoDraftResponse(w); err != nil {
			t.Fatal(err)
		}
		if w.Code != test.want {
			t.Fatal(w.Code)
		}
	}
}

func TestPhotoDraftRefusalContract(t *testing.T) {
	for _, test := range []struct {
		err    error
		status int
	}{{vessels.ErrPhotoDraftNotFound, 404}, {vessels.ErrPhotoDraftExpired, 410}, {vessels.ErrPhotoDraftConflict, 409}, {vessels.ErrPhotoDraftQuota, 429}, {vessels.ErrPhotoTooLarge, 413}, {vessels.ErrNotOwner, 403}, {errors.New("storage down"), 0}} {
		status, message := photoDraftRefusal(test.err)
		if status != test.status || (status != 0 && message == "") {
			t.Fatal(test.err, status, message)
		}
	}
	for _, err := range []error{vessels.ErrPhotoDraftExpired, vessels.ErrPhotoDraftNotFound, vessels.ErrPhotoDraftConflict, vessels.ErrTooManyPhotos} {
		status, _, field, ok := chatRefusal(err)
		if !ok || status != 400 || field != "photoDraftIds" {
			t.Fatal(err, status, field, ok)
		}
	}
}
