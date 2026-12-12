# Authority research procedure

> External agents follow this procedure to gather and submit harbor facts for New England towns ([#425](https://github.com/Town-of-Provincetown/pierkeeper/issues/425)).

## 1. Authenticate at the platform root

1. Send every request to the platform root, such as `https://pierkeeper.com/api/v1/research/queue`.
2. Do not send requests to a town path like `/provincetown/api/v1/research/...`. The server returns `404` on town paths.
3. Send a `research`-scoped key in the header `Authorization: Bearer pkt_...`.
4. Do not send a session cookie or a CSRF token.

## 2. Read the next town from the queue

1. Call `GET /api/v1/research/queue?limit=20` (default `20`, maximum `100`).
2. Pick the first town in the list.
3. The server excludes customer Authorities and hidden towns.
4. The server puts towns with changed sources first, then coastal Massachusetts towns, then other coastal New England towns, then inland towns.
5. Within each group, the server puts never-researched towns before oldest-researched towns.

## 3. Read current facts and the field registry

1. Call `GET /api/v1/research/authorities/{slug}/facts` with the town `slug` from the queue.
2. Review `town` metadata (`officialDomain`, `website`, `coastal`, `isCustomer`).
3. Review existing approved `facts` and their `id` values.
4. Review `fields` in the registry so every submitted fact uses an exact `fieldKey` and `valueType`.

## 4. Gather facts from allowed sources

Follow the four rules from the Wellfleet pilot:

1. **Start from the harbor department page.** Read the town official website and find the harbor department or harbormaster page first.
2. **Record fees as rates plus links.** Store each fee as a typed `rate` object and also submit the matching fee schedule page as a `link` fact.
3. **Omit personal data.** Record generic department emails (such as `harbormaster@...` or `office@...`) and office phone numbers only. Never submit named staff emails, personal titles (`Mr.`, `Capt.`), contact prefixes (`Attn:`, `C/O`), or mobile numbers.
4. **Use approved source domains only.** Use the town official domain, an allowed state or federal domain (`mass.gov`, `ct.gov`, `maine.gov`, `nh.gov`, `ri.gov`, `vermont.gov`, `noaa.gov`, `uscg.mil`), or an allowlisted vendor portal (`dockwa.com`, `lynxlog.com`, `onlinemooring.com`, `ecode360.com`, `municode.com`, `civicplus.com`, `opengov.com`, `viewpointcloud.com`, `unipaygold.unibank.com`, `cityhallsystems.com`).
5. **Link every vendor portal.** When `sourceUrl` uses an allowlisted vendor portal, set `linkedFromUrl` to the official or state page that links to it.

If the town has no `officialDomain` yet (bootstrap mode), propose `office.official_website` in `proposedFacts` and cite that domain or a state domain on the other facts.

## 5. Build and send the submission

1. Build a JSON object that matches [openapi/research-submission-v1.schema.json](../../openapi/research-submission-v1.schema.json).
2. Add unchanged approved fact IDs to `confirmedFactIds`. The server updates `last_confirmed_at` without changing values.
3. Add new or changed facts to `proposedFacts` with `fieldKey`, `value`, `sourceUrl`, optional `qualifiers`, optional `linkedFromUrl`, `quote` (at most `300` characters), `readAt`, and `confidence`.
4. Add missing field definitions to `proposedFields` only when no built-in field fits.
5. Add checked but absent field keys to `notFoundFields`.
6. Add concise, non-personal context to `notes`.
7. Send `POST /api/v1/research/authorities/{slug}/submissions`.
8. Check the response:
   - `201`: The server stored the submission in `proposed` state for review.
   - `400`: Fix the input named in `ErrorResponse.field` using `ErrorResponse.message`, then submit again.
   - `409`: The town is already a PierKeeper customer and does not accept research submissions.

## 6. Upload an official Authority logo

1. Send `POST /api/v1/research/authorities/{slug}/logo` as `multipart/form-data` at the platform root.
2. Include the image in `file` (PNG, JPEG, WebP, or SVG, up to `2` MB).
3. Include `sourceUrl` from an allowed official, state, or linked vendor portal source.
4. Set `linkedFromUrl` to the official or state page when `sourceUrl` uses an allowlisted vendor portal.
5. Check the response:
   - `201`: The server stored the sanitized logo in `proposed` state for Console review.
   - `400`: Fix the invalid image or untrusted source named in `ErrorResponse.field`.
   - `409`: The town is already a PierKeeper customer.
