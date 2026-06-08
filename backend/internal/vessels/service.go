package vessels

import (
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/db"
)

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

var (
	ErrNotOwner          = errors.New("not the owner")
	ErrVesselTypeUnknown = errors.New("vessel type not found")
	ErrInvalidInsurance  = errors.New("insurance policy not found")
)
