package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func (s *Server) VerifyMfaLogin(ctx context.Context, req VerifyMfaLoginRequestObject) (VerifyMfaLoginResponseObject, error) {
	if req.Body == nil || req.Body.Code == "" {
		return VerifyMfaLogin400JSONResponse{Message: "Enter your 6-digit verification code.", Field: fieldPtr("code")}, nil
	}
	identityID, method, ok := auth.GetMFAPending(ctx, s.sessions, time.Now())
	if !ok {
		return VerifyMfaLogin401Response{}, nil
	}
	if err := s.auth.VerifyLoginMFA(ctx, identityID, method, req.Body.Code); err != nil {
		if errors.Is(err, auth.ErrInvalidMFACode) || errors.Is(err, auth.ErrMFATooManyAttempts) {
			return VerifyMfaLogin401Response{}, nil
		}
		return nil, err
	}
	if err := s.startSession(ctx, identityID); err != nil {
		return nil, err
	}
	id := s.auth.Resolve(ctx, identityID)
	if id == nil {
		return VerifyMfaLogin401Response{}, nil
	}
	s.recordSignIn(ctx, id, "")
	return VerifyMfaLogin200JSONResponse(s.meFrom(ctx, id)), nil
}

func (s *Server) ResendMfaCode(ctx context.Context, _ ResendMfaCodeRequestObject) (ResendMfaCodeResponseObject, error) {
	identityID, method, ok := auth.GetMFAPending(ctx, s.sessions, time.Now())
	if !ok {
		return ResendMfaCode401Response{}, nil
	}
	if method == auth.MFAMethodTOTP {
		return ResendMfaCode400JSONResponse{Message: "Authenticator apps generate codes without resending."}, nil
	}
	if _, err := s.auth.SendOTP(ctx, identityID, method, requestTenantID(ctx)); err != nil {
		if errors.Is(err, auth.ErrSMSUnavailable) || errors.Is(err, auth.ErrMFANoDestination) {
			return ResendMfaCode400JSONResponse{Message: err.Error()}, nil
		}
		return nil, err
	}
	return ResendMfaCode204Response{}, nil
}

func (s *Server) GetMfaStatus(ctx context.Context, _ GetMfaStatusRequestObject) (GetMfaStatusResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return GetMfaStatus401Response{}, nil
	}
	st, err := s.auth.GetMFAStatus(ctx, id.IdentityID, id.IsAdminHere())
	if err != nil {
		return nil, err
	}
	return GetMfaStatus200JSONResponse(mfaStatusFrom(st)), nil
}

func (s *Server) SetupMfaTotp(ctx context.Context, _ SetupMfaTotpRequestObject) (SetupMfaTotpResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return SetupMfaTotp401Response{}, nil
	}
	secret, err := auth.GenerateTOTPSecret()
	if err != nil {
		return nil, err
	}
	account := id.Email
	if account == "" {
		account = id.Phone
	}
	auth.PutMFASetup(ctx, s.sessions, auth.MFAMethodTOTP, secret)
	return SetupMfaTotp200JSONResponse{
		Secret:     secret,
		OtpauthUrl: auth.BuildOTPAuthURI("PierKeeper", account, secret),
	}, nil
}

func (s *Server) EnableMfaTotp(ctx context.Context, req EnableMfaTotpRequestObject) (EnableMfaTotpResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return EnableMfaTotp401Response{}, nil
	}
	if req.Body == nil || req.Body.Code == "" {
		return EnableMfaTotp400JSONResponse{Message: "Enter the 6-digit code from your authenticator app.", Field: fieldPtr("code")}, nil
	}
	method, secret := auth.GetMFASetup(ctx, s.sessions)
	if method != auth.MFAMethodTOTP || secret == "" {
		return EnableMfaTotp400JSONResponse{Message: "Start authenticator setup before confirming."}, nil
	}
	if err := s.auth.EnableTOTP(ctx, id.IdentityID, secret, req.Body.Code); err != nil {
		if errors.Is(err, auth.ErrInvalidMFACode) {
			return EnableMfaTotp400JSONResponse{Message: "That code did not match. Check your authenticator clock and try again.", Field: fieldPtr("code")}, nil
		}
		if errors.Is(err, auth.ErrMFAKeyMissing) {
			slog.ErrorContext(ctx, "mfa: encryption key missing during totp enrollment", "err", err)
			return nil, err
		}
		return nil, err
	}
	auth.ClearMFASetup(ctx, s.sessions)
	st, err := s.auth.GetMFAStatus(ctx, id.IdentityID, id.IsAdminHere())
	if err != nil {
		return nil, err
	}
	return EnableMfaTotp200JSONResponse(mfaStatusFrom(st)), nil
}

func (s *Server) EnableMfaOtp(ctx context.Context, req EnableMfaOtpRequestObject) (EnableMfaOtpResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return EnableMfaOtp401Response{}, nil
	}
	if req.Body == nil {
		return EnableMfaOtp400JSONResponse{Message: "Choose an authentication method.", Field: fieldPtr("method")}, nil
	}
	method := string(req.Body.Method)
	if _, err := s.auth.SendOTP(ctx, id.IdentityID, method, requestTenantID(ctx)); err != nil {
		if errors.Is(err, auth.ErrSMSUnavailable) {
			return EnableMfaOtp400JSONResponse{Message: "SMS delivery is not configured yet.", Field: fieldPtr("method")}, nil
		}
		if errors.Is(err, auth.ErrMFANoDestination) || errors.Is(err, auth.ErrInvalidMFACode) {
			return EnableMfaOtp400JSONResponse{Message: err.Error(), Field: fieldPtr("method")}, nil
		}
		return nil, err
	}
	auth.PutMFASetup(ctx, s.sessions, method, "")
	return EnableMfaOtp204Response{}, nil
}

func (s *Server) ConfirmMfaOtp(ctx context.Context, req ConfirmMfaOtpRequestObject) (ConfirmMfaOtpResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ConfirmMfaOtp401Response{}, nil
	}
	if req.Body == nil || req.Body.Code == "" {
		return ConfirmMfaOtp400JSONResponse{Message: "Enter your 6-digit verification code.", Field: fieldPtr("code")}, nil
	}
	method, _ := auth.GetMFASetup(ctx, s.sessions)
	if method != auth.MFAMethodEmailOTP && method != auth.MFAMethodSMSOTP {
		return ConfirmMfaOtp400JSONResponse{Message: "Request a verification code first."}, nil
	}
	if err := s.auth.ConfirmEnrollmentOTP(ctx, id.IdentityID, method, req.Body.Code); err != nil {
		if errors.Is(err, auth.ErrInvalidMFACode) || errors.Is(err, auth.ErrMFATooManyAttempts) {
			return ConfirmMfaOtp400JSONResponse{Message: "Invalid or expired verification code.", Field: fieldPtr("code")}, nil
		}
		return nil, err
	}
	auth.ClearMFASetup(ctx, s.sessions)
	st, err := s.auth.GetMFAStatus(ctx, id.IdentityID, id.IsAdminHere())
	if err != nil {
		return nil, err
	}
	return ConfirmMfaOtp200JSONResponse(mfaStatusFrom(st)), nil
}

func (s *Server) DisableMfa(ctx context.Context, req DisableMfaRequestObject) (DisableMfaResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return DisableMfa401Response{}, nil
	}
	if req.Body == nil || req.Body.Password == "" {
		return DisableMfa400JSONResponse{Message: "Enter your current password.", Field: fieldPtr("password")}, nil
	}
	if req.Body.Code == "" {
		return DisableMfa400JSONResponse{Message: "Enter your current verification code.", Field: fieldPtr("code")}, nil
	}
	if err := s.auth.DisableMFA(ctx, id.IdentityID, req.Body.Password, req.Body.Code); err != nil {
		if errors.Is(err, auth.ErrInvalidCredentials) {
			return DisableMfa400JSONResponse{Message: "Current password is incorrect.", Field: fieldPtr("password")}, nil
		}
		if errors.Is(err, auth.ErrInvalidMFACode) || errors.Is(err, auth.ErrMFATooManyAttempts) {
			return DisableMfa400JSONResponse{Message: "Invalid or expired verification code.", Field: fieldPtr("code")}, nil
		}
		if errors.Is(err, auth.ErrMFANotEnabled) {
			return DisableMfa400JSONResponse{Message: "Multi-factor authentication is not enabled."}, nil
		}
		return nil, err
	}
	st, err := s.auth.GetMFAStatus(ctx, id.IdentityID, id.IsAdminHere())
	if err != nil {
		return nil, err
	}
	return DisableMfa200JSONResponse(mfaStatusFrom(st)), nil
}

func (s *Server) RequestMfaReset(ctx context.Context, req RequestMfaResetRequestObject) (RequestMfaResetResponseObject, error) {
	if pendingID, _, ok := auth.GetMFAPending(ctx, s.sessions, time.Now()); ok {
		if err := s.auth.RequestMFAReset(ctx, pendingID, baseFrom(ctx), requestTenantID(ctx)); err != nil {
			slog.ErrorContext(ctx, "mfa: request reset", "err", err)
		}
		return RequestMfaReset202Response{}, nil
	}
	if req.Body != nil && req.Body.Email != nil && req.Body.Password != nil {
		s.auth.RequestMFAResetByCredentials(ctx, string(*req.Body.Email), *req.Body.Password, baseFrom(ctx), requestTenantID(ctx))
	}
	return RequestMfaReset202Response{}, nil
}

func (s *Server) ConfirmMfaReset(ctx context.Context, req ConfirmMfaResetRequestObject) (ConfirmMfaResetResponseObject, error) {
	if req.Body == nil || req.Body.Token == "" {
		return ConfirmMfaReset400JSONResponse{Message: "Missing reset token."}, nil
	}
	resetAt, err := s.auth.ConfirmMFAReset(ctx, req.Body.Token, requestTenantID(ctx))
	if err != nil {
		if errors.Is(err, auth.ErrInvalidToken) || errors.Is(err, auth.ErrMFANotEnabled) {
			return ConfirmMfaReset400JSONResponse{Message: "This reset link is invalid or has expired."}, nil
		}
		return nil, err
	}
	return ConfirmMfaReset200JSONResponse{ResetPendingUntil: resetAt}, nil
}

func (s *Server) CancelMfaReset(ctx context.Context, _ CancelMfaResetRequestObject) (CancelMfaResetResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return CancelMfaReset401Response{}, nil
	}
	if err := s.auth.CancelMFAReset(ctx, id.IdentityID); err != nil {
		return nil, err
	}
	return CancelMfaReset204Response{}, nil
}

func mfaStatusFrom(st auth.MFAStatus) MfaStatusResponse {
	var method *MfaMethod
	if st.Method != "" {
		m := MfaMethod(st.Method)
		method = &m
	}
	return MfaStatusResponse{
		Enabled:           st.Enabled,
		Method:            method,
		RecommendedMethod: MfaMethod(st.RecommendedMethod),
		SmsAvailable:      st.SMSAvailable,
		ResetPendingUntil: st.ResetPendingUntil,
	}
}
