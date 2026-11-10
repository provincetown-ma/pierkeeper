package auth

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
	"github.com/arelenglish/harbor_master/backend/internal/phone"
)

// ContactInput is what a town admin changes on a person. A nil field is left alone. Phone ""
// removes the phone. Email adds an email to a person who has none.
type ContactInput struct {
	Email *string
	Phone *string
}

const emailTakenMessage = "That email already belongs to an account. Ask the person to sign in with it. Accounts are not merged."

// SetPersonContact adds an email to the person, or changes the phone, in ONE tenant
// transaction. The email is set only while the account has none (SetIdentityEmail): changing
// an email is out of scope, because it could hand an account to someone else. An email that
// belongs to another account is refused and nothing changes. After the commit, one
// set-password email goes to the new address. Each change writes a member.contact audit row
// and its Logbook row (conventions 11 and 21). A refusal is a *PersonError.
func (s *Service) SetPersonContact(ctx context.Context, actor *Identity, tid uuid.UUID, base string, memberID uuid.UUID, in ContactInput) error {
	if in.Email == nil && in.Phone == nil {
		return personBad("email", "Enter an email address or a phone number.")
	}
	var addr, e164 string
	if in.Email != nil {
		a, err := parseEmail(strings.TrimSpace(*in.Email))
		if err != nil {
			return err
		}
		addr = a
	}
	if in.Phone != nil && strings.TrimSpace(*in.Phone) != "" {
		p, err := phone.Normalize(*in.Phone)
		if err != nil {
			return personBad("phone", err.Error())
		}
		e164 = p
	}
	var rawToken string
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		row, e := q.GetUserByID(ctx, memberID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrMemberNotFound
		}
		if e != nil {
			return e
		}
		ident, e := q.GetIdentityByID(ctx, row.IdentityID)
		if e != nil {
			return e
		}
		hasEmail := ident.Email != ""
		if in.Email != nil {
			if hasEmail {
				return personBad("email", "This person already has an email. It cannot be changed here.")
			}
			if other, e := q.GetIdentityByEmail(ctx, addr); e == nil && other.ID != row.IdentityID {
				return &PersonError{Status: 409, Field: "email", Message: emailTakenMessage}
			} else if e != nil && !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			n, e := q.SetIdentityEmail(ctx, gen.SetIdentityEmailParams{ID: row.IdentityID, Email: &addr})
			if pgerr.IsConstraint(e, "identities_email_key") {
				return &PersonError{Status: 409, Field: "email", Message: emailTakenMessage}
			}
			if e != nil {
				return e
			}
			if n == 0 {
				return personBad("email", "This person already has an email. It cannot be changed here.")
			}
			hasEmail = true
			if e := auditMember(ctx, q, tid, actor, "member.contact", memberID, map[string]any{"field": "email", "added": addr}); e != nil {
				return e
			}
			raw, e := s.issueIdentityToken(ctx, q, row.IdentityID, kindSetPassword)
			if e != nil {
				return e
			}
			rawToken = raw
		}
		if in.Phone != nil && e164 != ident.Phone {
			if e164 == "" && !hasEmail {
				return personBad("phone", "A person needs a phone number or an email address.")
			}
			if e := q.SetIdentityPhone(ctx, gen.SetIdentityPhoneParams{ID: row.IdentityID, Phone: ptrOrNil(e164)}); e != nil {
				return e
			}
			return auditMember(ctx, q, tid, actor, "member.contact", memberID, map[string]any{"field": "phone", "from": ident.Phone, "to": e164})
		}
		return nil
	})
	if err != nil {
		return err
	}
	if rawToken != "" {
		s.email(ctx, &tid, base, addr, kindSetPassword, rawToken)
	}
	return nil
}
