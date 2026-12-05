package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// SendFeedback is the feedback button (#25): any signed-in person, at the root or in a town.
// The municipality comes from the resolved path only (tenancy.FromContext), never from the
// body. The route sits behind auth.RequireAuth; the handler checks the identity again.
func (s *Server) SendFeedback(ctx context.Context, req SendFeedbackRequestObject) (SendFeedbackResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok || s.tracker == nil {
		return SendFeedback401Response{}, nil
	}
	if req.Body == nil {
		return SendFeedback400JSONResponse{Message: "Send a message."}, nil
	}
	f := tracker.Feedback{
		Kind: string(req.Body.Kind), Message: req.Body.Message, PageURL: req.Body.PageUrl,
		ScreenWidth: req.Body.ScreenWidth, ScreenHeight: req.Body.ScreenHeight,
	}
	if req.Body.Browser != nil {
		f.Browser = *req.Body.Browser
	}
	if t, ok := tenancy.FromContext(ctx); ok {
		f.TenantID = &t.ID
	}
	_, err := s.tracker.SendFeedback(ctx, tracker.Sender{IdentityID: id.IdentityID, Email: id.Email, DisplayName: id.DisplayName}, f)
	if e, ok := trackerRefusal(err); ok {
		var r *tracker.Refusal
		if errors.As(err, &r) && r.Status == http.StatusTooManyRequests {
			return SendFeedback429JSONResponse(e), nil
		}
		return SendFeedback400JSONResponse(e), nil
	}
	if err != nil {
		return nil, err
	}
	return SendFeedback204Response{}, nil
}
