-- The first compliance records (#266), from the review of November 2, 2026: the five
-- providers (17.03(2)(f)), the check of Arel's Mac (17.04(5)-(7)), and who can reach
-- production data (17.04(2)). Each is editable on the console afterwards.

INSERT INTO compliance_providers (name, purpose, data_shared, certifications, terms_state, terms_notes, incident_terms, actions, links, reviewed_on, next_review_on) VALUES
('Railway',
 'Hosting: the web service, the PostgreSQL database and the document buckets.',
 'All application data: residents, vessels, documents (including license scans), payments references.',
 'SOC 2 Type II, SOC 3 (public) and a HIPAA report. SOC 2, HIPAA and pentest reports on request (Trust Center, "Get access"). AES-256 at rest for volumes, backups, buckets and variables; TLS 1.2/1.3 in transit; WireGuard on the private network.',
 'action_needed',
 'The DPA is NOT automatic: it binds only after you submit the DocuSign form and Railway signs it (DPA section 7.2: appropriate technical and organizational measures). At the end, Railway returns or deletes the data (section 12).',
 'Notice "without undue delay" (DPA section 8.1); no hour limit. Contact: privacy@railway.com. Railway reported a security incident on October 20-21, 2026 in which secrets were exposed.',
 'Sign the DPA (DocuSign) and add the signed copy to Evidence. Request the SOC 2 Type II report. Record that the secrets exposed in October 2026 were rotated (production: database, Postmark, Stripe).',
 '[{"label":"DPA","url":"https://railway.com/legal/dpa"},{"label":"Trust Center","url":"https://trust.railway.com/"},{"label":"Security","url":"https://docs.railway.com/enterprise/security"},{"label":"Subprocessors","url":"https://trust.railway.com/item/subprocessors"}]',
 '2026-11-02', '2027-11-02'),
('Postmark',
 'Transactional email: verification and reset links, messages and notices to residents.',
 'Recipient email addresses and message content (which can contain personal information).',
 'Postmark has no SOC audit of its own. Its data center (Deft) has SOC 2 Type 2; the report is available under NDA. TLS in transit. Message content is not encrypted at rest.',
 'accepted',
 'The DPA is part of the Terms of Service (no signature needed). Section 6: Postmark implements and maintains the measures in Schedule 2. Sent messages are kept 45 days by default (7-365 days with the Retention add-on).',
 'Notice "without undue delay" (DPA section 8); no hour limit. No security email is published: use the responsible disclosure page.',
 'Postmark itself has no SOC 2: record this as an accepted risk or choose another provider. Request the Deft SOC 2 under NDA. Shorten the message retention if message bodies hold personal information. Subscribe to the subprocessor notices.',
 '[{"label":"DPA","url":"https://postmarkapp.com/dpa"},{"label":"Security","url":"https://postmarkapp.com/support/article/917-is-postmark-secure-and-redundant"},{"label":"Subprocessors","url":"https://postmarkapp.com/eu-privacy#sub-processors"},{"label":"Disclosure","url":"https://postmarkapp.com/support/article/779-responsible-disclosure-policy"}]',
 '2026-11-02', '2027-11-02'),
('Stripe',
 'Payments (Stripe Connect). Stripe collects the card and bank details; the app keeps references only.',
 'Payer names and emails, amounts, invoice references. Card numbers never reach Harbor Master.',
 'PCI DSS Service Provider Level 1. SOC 1 and SOC 2 Type II on request; SOC 3 public. TLS 1.2+ with HSTS; card numbers AES-256 at rest in a separate vault.',
 'accepted',
 'The DPA is incorporated by reference (section 1). Section 2: a written information security program and the security exhibit. Deletion or return after termination (section 3.1(h)).',
 'Notice "without undue delay" (DPA section 3.1(f)). Vulnerability reports: HackerOne.',
 'Request the SOC 2 Type II report from Stripe support and download the PCI Attestation of Compliance. Subscribe to the subprocessor notices.',
 '[{"label":"DPA","url":"https://stripe.com/legal/dpa"},{"label":"Security","url":"https://docs.stripe.com/security"},{"label":"Service providers","url":"https://stripe.com/legal/service-providers"}]',
 '2026-11-02', '2027-11-02'),
('Anthropic',
 'The Claude API reads uploaded insurance certificates.',
 'The content of uploaded insurance certificates (names, addresses, policy numbers).',
 'SOC 2 Type II, ISO 27001:2022 and ISO/IEC 42001:2023 (reports through the Trust Center). AES-256 at rest; TLS 1.2+ in transit.',
 'accepted',
 'The DPA is incorporated into the Commercial Terms (section C). Anthropic may not train models on customer content (section B). API inputs and outputs are deleted within 30 days; zero data retention is available after Sales approves it.',
 'Written notice within 48 hours (DPA section G.1).',
 'Request the SOC 2 and ISO reports. Confirm that the API key belongs to a Commercial organization, not a consumer plan. Decide whether to ask for zero data retention. Do not keep documents in the Files API.',
 '[{"label":"Commercial Terms","url":"https://www.anthropic.com/legal/commercial-terms"},{"label":"DPA","url":"https://www.anthropic.com/legal/data-processing-addendum"},{"label":"Retention","url":"https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data"},{"label":"Subprocessors","url":"https://www.anthropic.com/subprocessors"}]',
 '2026-11-02', '2027-11-02'),
('GitHub',
 'Source code hosting.',
 'Source code only. No production personal data. Secrets may sit in GitHub Actions settings.',
 'SOC 1 Type 2, SOC 2 Type 2 and ISO 27001 (DPA Annex II). The SOC 3 and the ISO certificate are in the organization settings (Security, Compliance). The SOC 2 report may need an Enterprise plan.',
 'action_needed',
 'The DPA is part of the GitHub Customer Agreement (Team and Enterprise). It does NOT cover Free plans.',
 'Notice "without undue delay" (DPA section 6.A).',
 'Confirm that the arelplane organization is on a plan the DPA covers (Team or Enterprise). Download the SOC 3 and ISO reports. Keep production personal data out of the repository. The organization is on the Free plan, which the DPA does not cover: move to Team or record the accepted risk. Access on November 2, 2026: arelenglish (admin), petergene (write); sethwebster removed.',
 '[{"label":"DPA","url":"https://github.com/customer-terms/github-data-protection-agreement"},{"label":"Compliance reports","url":"https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/accessing-compliance-reports-for-your-organization"},{"label":"Subprocessors","url":"https://github.com/subprocessors"}]',
 '2026-11-02', '2027-11-02')
ON CONFLICT (name) DO NOTHING;

-- Arel's Mac, checked on November 2, 2026 with fdesetup, softwareupdate, socketfilterfw and
-- the install history (the development computer that can reach production through Railway).
INSERT INTO compliance_devices (owner_identity_id, name, operating_system, disk_encrypted, automatic_updates, firewall_on, malware_protection, notes, checked_on, next_check_on)
SELECT id, 'Arel''s Mac', 'macOS 26.5.1', true, true, false, true,
       'FileVault is on. Automatic checking is on, and macOS updates install automatically. The macOS firewall is OFF: turn it on in System Settings, Network, Firewall. XProtect (Apple''s built-in malware protection) is installed, definitions version 5368.',
       '2026-11-02', '2027-11-02'
FROM identities WHERE lower(email) = 'arelenglish@gmail.com';

-- Who can reach production data, November 2, 2026 (17.04(2)(a), 17.03(2)(e)).
INSERT INTO compliance_evidence (requirement, title, notes, recorded_on, recorded_by_email, next_review_on)
VALUES ('17.04(2)', 'Who can reach production data (November 2, 2026)',
 'Railway project "Harbor Master" (database, buckets, variables): Arel English (workspace owner) and Pete Whinn (VIEWER). GitHub arelplane/harbormaster (code, no production personal data): arelenglish (admin), petergene (write). sethwebster (organization owner) was removed from the arelplane organization on November 2, 2026; the repository has no Actions secrets and no deploy keys. Organization-level Actions secrets were not checked (needs the admin:org permission). Super users of the console: Arel English and Pete Whinn.',
 '2026-11-02', 'review of November 2, 2026', '2027-11-02');
