package api

import (
	"context"
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// meFrom builds the API Me payload from an internal identity.
func meFrom(id *auth.Identity) Me {
	var dn *string
	if id.DisplayName != "" {
		d := id.DisplayName
		dn = &d
	}
	return Me{
		Id:            id.SubjectID,
		Email:         id.Email,
		Role:          id.Role,
		Realm:         string(id.Realm),
		DisplayName:   dn,
		EmailVerified: id.EmailVerified,
	}
}

// startSession renews the session id (prevents fixation) and stores the principal.
func (s *Server) startSession(ctx context.Context, id *auth.Identity) {
	s.sessions.RenewToken(ctx) //nolint:errcheck
	auth.PutSession(ctx, s.sessions, *id)
	auth.EnsureCSRF(ctx, s.sessions)
}

func (s *Server) GetCsrf(ctx context.Context, _ GetCsrfRequestObject) (GetCsrfResponseObject, error) {
	return GetCsrf200JSONResponse{Token: auth.EnsureCSRF(ctx, s.sessions)}, nil
}

func (s *Server) Register(ctx context.Context, req RegisterRequestObject) (RegisterResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok || req.Body == nil {
		return Register400Response{}, nil // registration is tenant-host only
	}
	var dn string
	if req.Body.DisplayName != nil {
		dn = *req.Body.DisplayName
	}
	id, err := s.auth.Register(ctx, t.ID, hostFrom(ctx), string(req.Body.Email), req.Body.Password, dn)
	if errors.Is(err, auth.ErrEmailTaken) {
		return Register409Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	s.startSession(ctx, id)
	return Register200JSONResponse(meFrom(id)), nil
}

func (s *Server) Login(ctx context.Context, req LoginRequestObject) (LoginResponseObject, error) {
	if req.Body == nil {
		return Login401Response{}, nil
	}
	var (
		id  *auth.Identity
		err error
	)
	if t, ok := tenancy.FromContext(ctx); ok {
		id, err = s.auth.Login(ctx, t.ID, string(req.Body.Email), req.Body.Password)
	} else {
		id, err = s.auth.LoginPlatform(ctx, string(req.Body.Email), req.Body.Password)
	}
	if err != nil {
		// Collapse all login errors to a single 401 (no enumeration).
		return Login401Response{}, nil
	}
	s.startSession(ctx, id)
	return Login200JSONResponse(meFrom(id)), nil
}

func (s *Server) Logout(ctx context.Context, _ LogoutRequestObject) (LogoutResponseObject, error) {
	if err := s.sessions.Destroy(ctx); err != nil {
		return nil, err
	}
	return Logout204Response{}, nil
}

func (s *Server) GetMe(ctx context.Context, _ GetMeRequestObject) (GetMeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return GetMe401Response{}, nil
	}
	return GetMe200JSONResponse(meFrom(id)), nil
}

func (s *Server) VerifyEmail(ctx context.Context, req VerifyEmailRequestObject) (VerifyEmailResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok || req.Body == nil {
		return VerifyEmail400Response{}, nil
	}
	if err := s.auth.VerifyEmail(ctx, t.ID, req.Body.Token); err != nil {
		if errors.Is(err, auth.ErrInvalidToken) {
			return VerifyEmail400Response{}, nil
		}
		return nil, err
	}
	return VerifyEmail204Response{}, nil
}

func (s *Server) ResendVerification(ctx context.Context, req ResendVerificationRequestObject) (ResendVerificationResponseObject, error) {
	if t, ok := tenancy.FromContext(ctx); ok && req.Body != nil {
		if err := s.auth.ResendVerification(ctx, t.ID, hostFrom(ctx), string(req.Body.Email)); err != nil {
			return nil, err
		}
	}
	return ResendVerification204Response{}, nil // always 204, no enumeration
}

func (s *Server) RequestPasswordReset(ctx context.Context, req RequestPasswordResetRequestObject) (RequestPasswordResetResponseObject, error) {
	if req.Body != nil {
		var err error
		if t, ok := tenancy.FromContext(ctx); ok {
			err = s.auth.RequestSetPassword(ctx, t.ID, hostFrom(ctx), string(req.Body.Email))
		} else {
			err = s.auth.RequestSetPasswordPlatform(ctx, hostFrom(ctx), string(req.Body.Email))
		}
		if err != nil {
			return nil, err
		}
	}
	return RequestPasswordReset204Response{}, nil // always 204
}

func (s *Server) SetPassword(ctx context.Context, req SetPasswordRequestObject) (SetPasswordResponseObject, error) {
	if req.Body == nil {
		return SetPassword400Response{}, nil
	}
	var err error
	if t, ok := tenancy.FromContext(ctx); ok {
		err = s.auth.SetPassword(ctx, t.ID, req.Body.Token, req.Body.Password)
	} else {
		err = s.auth.SetPasswordPlatform(ctx, req.Body.Token, req.Body.Password)
	}
	if err != nil {
		if errors.Is(err, auth.ErrInvalidToken) {
			return SetPassword400Response{}, nil
		}
		return nil, err
	}
	return SetPassword204Response{}, nil
}
