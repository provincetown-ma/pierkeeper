package applications

import (
	"context"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/fields"
)

// fieldDefs loads a permit type's field schema (RLS-scoped) and maps it to the pure
// fields.FieldDef shape fields.ValidateFieldValues consumes.
func (s *Service) fieldDefs(ctx context.Context, q *gen.Queries, permitTypeID uuid.UUID) ([]fields.FieldDef, error) {
	rows, err := q.ListFieldsForPermitType(ctx, permitTypeID)
	if err != nil {
		return nil, err
	}
	defs := make([]fields.FieldDef, 0, len(rows))
	for _, r := range rows {
		defs = append(defs, fields.FieldDef{
			ID:       r.ID.String(),
			Type:     r.FieldType,
			Required: r.Required,
			Options:  fields.DecodeOptions(r.Options),
		})
	}
	return defs, nil
}
