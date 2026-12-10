package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/compliance"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// meFrom builds the API Me payload from an internal identity. Id is the membership user-id at
// this host when present (the acting town record), else the global identity id. Realm follows
// the request: "tenant" at a town path, "platform" at the root.
func (s *Server) meFrom(ctx context.Context, id *auth.Identity) Me {
	insuranceExtraction := s.extraction != nil
	smsAvailable := s.auth.SMSAvailable()
	var dn *string
	if id.DisplayName != "" {
		d := id.DisplayName
		dn = &d
	}
	who := id.MembershipID
	if who == uuid.Nil {
		who = id.IdentityID
	}
	// The realm follows the request: a town path is "tenant", the root is "platform". A
	// person with no record in the town is still at the town.
	realm := "platform"
	if _, atTown := tenancy.FromContext(ctx); atTown {
		realm = "tenant"
	}
	order := append([]string{}, id.AdminNavigationOrder...)
	perms := id.EffectivePermissions()
	var mfaMethod *MfaMethod
	if id.MFAMethod != "" {
		m := MfaMethod(id.MFAMethod)
		mfaMethod = &m
	}
	mfaEnabled := id.MFAMethod != ""
	var pendingEmail *string
	if pending, err := s.auth.PendingEmail(ctx, id.IdentityID); err != nil {
		slog.ErrorContext(ctx, "auth: load pending email", "err", err)
	} else if pending != "" {
		pendingEmail = &pending
	}
	out := Me{
		AdminNavigationOrder: &order,
		PhotoUpdatedAt:       id.PhotoUpdatedAt,
		Permissions:          &perms,
		Id:                   who,
		Email:                id.Email,
		PendingEmail:         pendingEmail,
		Role:                 id.Role,
		Realm:                realm,
		DisplayName:          dn,
		EmailVerified:        id.EmailVerified,
		IsPlatformAdmin:      id.IsPlatformAdmin,
		MfaEnabled:           &mfaEnabled,
		MfaMethod:            mfaMethod,
		MfaResetPendingUntil: id.MFAResetScheduledAt,
		MfaSmsAvailable:      &smsAvailable,
		Features:             MeFeatures{InsuranceExtraction: insuranceExtraction},
	}
	if id.Impersonator != nil {
		impName := feed.PersonName(id.Impersonator.DisplayName, id.Impersonator.Email, id.Impersonator.Phone)
		targetName := feed.PersonName(id.DisplayName, id.Email, id.Phone)
		out.Impersonation = &Impersonation{
			ImpersonatorId:    id.Impersonator.IdentityID,
			ImpersonatorName:  impName,
			ImpersonatorEmail: id.Impersonator.Email,
			TargetName:        targetName,
			ExpiresAt:         id.Impersonator.ExpiresAt,
		}
	}
	return out
}

// startSession renews the session id (prevents fixation) and stores the global identity.
func (s *Server) startSession(ctx context.Context, identityID uuid.UUID) error {
	if err := s.sessions.RenewToken(ctx); err != nil {
		return err
	}
	s.sessions.Remove(ctx, auth.TestLoginGrantKey)
	s.sessions.Remove(ctx, auth.TestLoginUntilKey)
	auth.ClearImpersonation(ctx, s.sessions)
	auth.ClearMFAPending(ctx, s.sessions)
	auth.ClearMFASetup(ctx, s.sessions)
	auth.PutSession(ctx, s.sessions, identityID)
	auth.EnsureCSRF(ctx, s.sessions)
	return nil
}

func (s *Server) GetCsrf(ctx context.Context, _ GetCsrfRequestObject) (GetCsrfResponseObject, error) {
	return GetCsrf200JSONResponse{Token: auth.EnsureCSRF(ctx, s.sessions)}, nil
}

func (s *Server) Register(ctx context.Context, req RegisterRequestObject) (RegisterResponseObject, error) {
	if req.Body == nil {
		return Register400JSONResponse{Message: "Enter your email and password."}, nil
	}
	var dn string
	if req.Body.DisplayName != nil {
		dn = *req.Body.DisplayName
	}
	id, err := s.auth.Register(ctx, requestTenantID(ctx), baseFrom(ctx), string(req.Body.Email), req.Body.Password, dn)
	if errors.Is(err, auth.ErrWeakPassword) {
		return Register400JSONResponse{Message: "Use at least 10 characters for your password.", Field: fieldPtr("password")}, nil
	}
	if errors.Is(err, auth.ErrEmailTaken) {
		return Register409Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	if err := s.startSession(ctx, id.IdentityID); err != nil {
		return nil, err
	}
	return Register200JSONResponse(s.meFrom(ctx, id)), nil
}

func (s *Server) Login(ctx context.Context, req LoginRequestObject) (LoginResponseObject, error) {
	if req.Body == nil {
		return Login401Response{}, nil
	}
	// One global credential authenticates at any host.
	identityID, err := s.auth.LoginIdentity(ctx, string(req.Body.Email), req.Body.Password)
	if err != nil {
		var locked *auth.LockedOutError
		if errors.As(err, &locked) {
			s.recordLockout(ctx, locked.IdentityID, locked.Lock)
		}
		// Collapse all login errors to a single 401 (no enumeration).
		return Login401Response{}, nil
	}
	ch, err := s.auth.CheckLoginMFA(ctx, identityID, requestTenantID(ctx))
	if err != nil {
		return nil, err
	}
	if ch.Required {
		if err := s.sessions.RenewToken(ctx); err != nil {
			return nil, err
		}
		s.sessions.Remove(ctx, auth.TestLoginGrantKey)
		s.sessions.Remove(ctx, auth.TestLoginUntilKey)
		auth.ClearImpersonation(ctx, s.sessions)
		auth.ClearMFASetup(ctx, s.sessions)
		auth.PutMFAPending(ctx, s.sessions, identityID, ch.Method, time.Now().Add(auth.MFAPendingTTL))
		auth.EnsureCSRF(ctx, s.sessions)
		var masked *string
		if ch.MaskedDestination != "" {
			m := ch.MaskedDestination
			masked = &m
		}
		return Login202JSONResponse{
			MfaRequired:       true,
			Method:            MfaMethod(ch.Method),
			MaskedDestination: masked,
			ResetPendingUntil: ch.ResetPendingUntil,
		}, nil
	}
	if err := s.startSession(ctx, identityID); err != nil {
		return nil, err
	}
	// Re-resolve the principal for THIS host so the response reflects role-here.
	id := s.auth.Resolve(ctx, identityID)
	if id == nil {
		return Login401Response{}, nil
	}
	s.recordSignIn(ctx, id, "")
	return Login200JSONResponse(s.meFrom(ctx, id)), nil
}

func (s *Server) Logout(ctx context.Context, _ LogoutRequestObject) (LogoutResponseObject, error) {
	if err := s.sessions.Destroy(ctx); err != nil {
		return nil, err
	}
	return Logout204Response{}, nil
}

func (s *Server) StopImpersonation(ctx context.Context, _ StopImpersonationRequestObject) (StopImpersonationResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return StopImpersonation401Response{}, nil
	}
	if id.Impersonator == nil {
		return StopImpersonation403JSONResponse{Message: "You are not signed in as another person."}, nil
	}
	impID := id.Impersonator.IdentityID
	if s.compliance != nil {
		actor := compliance.Actor{
			ID:    impID,
			Email: id.Impersonator.Email,
			Name:  id.Impersonator.DisplayName,
		}
		if err := s.compliance.EndImpersonation(ctx, actor, id.IdentityID); err != nil {
			if r, ok := refusal(err); ok {
				_ = s.sessions.Destroy(ctx)
				return StopImpersonation403JSONResponse(errBody(r)), nil
			}
			return nil, err
		}
	}
	if err := auth.EndImpersonation(ctx, s.sessions, impID); err != nil {
		return nil, err
	}
	restored := s.auth.Resolve(ctx, impID)
	if restored == nil || !restored.IsPlatformAdmin {
		_ = s.sessions.Destroy(ctx)
		return StopImpersonation403JSONResponse{Message: "Only an active super user can return to their account."}, nil
	}
	return StopImpersonation200JSONResponse(s.meFrom(ctx, restored)), nil
}

func (s *Server) GetMe(ctx context.Context, _ GetMeRequestObject) (GetMeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return GetMe401Response{}, nil
	}
	return GetMe200JSONResponse(s.meFrom(ctx, id)), nil
}

func (s *Server) VerifyEmail(ctx context.Context, req VerifyEmailRequestObject) (VerifyEmailResponseObject, error) {
	if req.Body == nil {
		return VerifyEmail400Response{}, nil
	}
	// Tokens are identity-wide — verifying works at any host (apex or tenant).
	if err := s.auth.VerifyEmail(ctx, req.Body.Token); err != nil {
		if errors.Is(err, auth.ErrInvalidToken) {
			return VerifyEmail400Response{}, nil
		}
		return nil, err
	}
	return VerifyEmail204Response{}, nil
}

func (s *Server) ResendVerification(ctx context.Context, req ResendVerificationRequestObject) (ResendVerificationResponseObject, error) {
	if req.Body != nil {
		if err := s.auth.ResendVerification(ctx, requestTenantID(ctx), baseFrom(ctx), string(req.Body.Email)); err != nil {
			return nil, err
		}
	}
	return ResendVerification204Response{}, nil // always 204, no enumeration
}

func (s *Server) RequestPasswordReset(ctx context.Context, req RequestPasswordResetRequestObject) (RequestPasswordResetResponseObject, error) {
	if req.Body != nil {
		// Identity-wide reset: one link covers every municipality. Works at any host.
		if err := s.auth.RequestSetPassword(ctx, requestTenantID(ctx), baseFrom(ctx), string(req.Body.Email)); err != nil {
			return nil, err
		}
	}
	return RequestPasswordReset204Response{}, nil // always 204
}

func (s *Server) SetPassword(ctx context.Context, req SetPasswordRequestObject) (SetPasswordResponseObject, error) {
	if req.Body == nil {
		return SetPassword400JSONResponse{Message: "Send the link token and your new password."}, nil
	}
	identityID, claimed, err := s.auth.SetPasswordFor(ctx, req.Body.Token, req.Body.Password)
	if err != nil {
		if errors.Is(err, auth.ErrWeakPassword) {
			return SetPassword400JSONResponse{Message: "Use at least 10 characters for your password.", Field: fieldPtr("password")}, nil
		}
		if errors.Is(err, auth.ErrInvalidToken) {
			return SetPassword400JSONResponse{Message: "This link is invalid or has expired. Request a new one.", Field: fieldPtr("token")}, nil
		}
		return nil, err
	}
	// The page signs the person in next (POST /auth/login), which records person.signed_in;
	// here only the first password is news.
	if claimed {
		s.recordClaimed(ctx, identityID)
	}
	return SetPassword204Response{}, nil
}

func (s *Server) RequestEmailChange(ctx context.Context, req RequestEmailChangeRequestObject) (RequestEmailChangeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return RequestEmailChange401Response{}, nil
	}
	if req.Body == nil {
		return RequestEmailChange400JSONResponse{Message: "Enter your current password and new email address."}, nil
	}
	if req.Body.CurrentPassword == "" {
		return RequestEmailChange400JSONResponse{Message: "Enter your current password.", Field: fieldPtr("currentPassword")}, nil
	}
	pending, err := s.auth.RequestEmailChange(ctx, id.IdentityID, requestTenantID(ctx), baseFrom(ctx), req.Body.CurrentPassword, string(req.Body.NewEmail))
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrNoPassword):
			return RequestEmailChange400JSONResponse{Message: "Set a password before changing your email.", Field: fieldPtr("currentPassword")}, nil
		case errors.Is(err, auth.ErrInvalidCredentials):
			return RequestEmailChange400JSONResponse{Message: "Current password is incorrect.", Field: fieldPtr("currentPassword")}, nil
		case errors.Is(err, auth.ErrInvalidEmail):
			return RequestEmailChange400JSONResponse{Message: "Enter a valid email address.", Field: fieldPtr("email")}, nil
		case errors.Is(err, auth.ErrSameEmail):
			return RequestEmailChange400JSONResponse{Message: "That is already your current email address.", Field: fieldPtr("email")}, nil
		case errors.Is(err, auth.ErrEmailTaken):
			return RequestEmailChange409JSONResponse{Message: "That email is already in use by another account.", Field: fieldPtr("email")}, nil
		default:
			return nil, err
		}
	}
	return RequestEmailChange200JSONResponse{
		PendingEmail: openapi_types.Email(pending.NewEmail),
		ExpiresAt:    pending.ExpiresAt,
	}, nil
}

func (s *Server) ResendEmailChange(ctx context.Context, _ ResendEmailChangeRequestObject) (ResendEmailChangeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ResendEmailChange401Response{}, nil
	}
	pending, err := s.auth.ResendEmailChange(ctx, id.IdentityID, requestTenantID(ctx), baseFrom(ctx))
	if err != nil {
		if errors.Is(err, auth.ErrNoPendingEmailChange) {
			return ResendEmailChange400JSONResponse{Message: "There is no pending email change."}, nil
		}
		return nil, err
	}
	return ResendEmailChange200JSONResponse{
		PendingEmail: openapi_types.Email(pending.NewEmail),
		ExpiresAt:    pending.ExpiresAt,
	}, nil
}

func (s *Server) CancelEmailChange(ctx context.Context, _ CancelEmailChangeRequestObject) (CancelEmailChangeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return CancelEmailChange401Response{}, nil
	}
	if err := s.auth.CancelEmailChange(ctx, id.IdentityID); err != nil {
		return nil, err
	}
	return CancelEmailChange204Response{}, nil
}

func (s *Server) ConfirmEmailChange(ctx context.Context, req ConfirmEmailChangeRequestObject) (ConfirmEmailChangeResponseObject, error) {
	if req.Body == nil {
		return ConfirmEmailChange400JSONResponse{Message: "Send the verification token."}, nil
	}
	if err := s.auth.ConfirmEmailChange(ctx, req.Body.Token); err != nil {
		switch {
		case errors.Is(err, auth.ErrInvalidToken):
			return ConfirmEmailChange400JSONResponse{Message: "This link is invalid or has expired."}, nil
		case errors.Is(err, auth.ErrEmailTaken):
			return ConfirmEmailChange409JSONResponse{Message: "That email is already in use by another account.", Field: fieldPtr("email")}, nil
		default:
			return nil, err
		}
	}
	return ConfirmEmailChange204Response{}, nil
}

// requestTenantID is the id of the request's town, for the email brand. It is nil at the root.
func requestTenantID(ctx context.Context) *uuid.UUID {
	if t, ok := tenancy.FromContext(ctx); ok {
		return &t.ID
	}
	return nil
}
