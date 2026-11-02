-- The first offboarding record (#266): Seth Webster's access, November 2, 2026. Only the
-- steps that were checked are marked; the others stay open until a super user confirms them.
INSERT INTO compliance_offboarding (person_name, person_email, steps, notes, started_on, recorded_by_email)
VALUES ('Seth Webster', '',
 '{"app_account":"open","super_user":"open","railway":"not_applicable","github":"done","postmark":"open","stripe":"open","anthropic":"open","secrets":"open","devices":"open"}',
 'GitHub: removed from the arelplane organization (he was an owner) on November 2, 2026, at Arel''s request; the repository has no Actions secrets and no deploy keys. Railway: not a member of the Harbor Master project on November 2, 2026. Still to check: a Harbor Master account (search the Super users page), the Postmark, Stripe and Anthropic dashboards, the organization-level GitHub secrets, and any copies of data or devices.',
 '2026-11-02', 'review of November 2, 2026');
