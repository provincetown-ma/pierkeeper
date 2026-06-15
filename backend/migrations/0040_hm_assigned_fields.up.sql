-- HM-assigned permit-type fields: a custom field the applicant does NOT fill — the
-- harbormaster fills it when granting the permit, and the applicant sees the value
-- afterward on their granted permit (e.g. a "Sticker color" or "Slip letter"). This is
-- distinct from the dedicated permit number (a separate, universal mechanism).
ALTER TABLE permit_type_fields ADD COLUMN hm_assigned boolean NOT NULL DEFAULT false;
