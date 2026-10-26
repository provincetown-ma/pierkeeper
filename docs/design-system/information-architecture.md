# Information architecture

This file says how Harbor Master is organized: the hosts, the areas, the pages, the menus and
the rules that decide where a thing goes. Read it before you add a page, a link or a menu item.

- **The code is the source of truth.** The routes are in `web/src/App.tsx`. The menus are data in
  `web/src/nav/navLinks.ts`. The link-preview titles are in `backend/internal/webui/embed.go`
  (`routeTable`). When this file and the code differ, the code wins. Then fix this file.
- **Keep it current.** A change that adds, renames, moves or removes a page or a menu link updates
  this file in the same change (conventions #12, #20 and #22 in `AGENTS.md`).

## 1. Hosts

Each host is a separate context. Tenancy comes from the hostname only.

| Host | Example | What it is |
| --- | --- | --- |
| The apex | `harbormaster.boats` | The marketing page for a visitor. The platform console for a platform super-admin. A municipality chooser for a signed-in person. |
| A municipality host | `provincetown.harbormaster.boats` | One municipality: its harbor map, its permits, its residents and its harbormasters. |
| Staging | `staging.harbormaster.boats`, `provincetown.staging.harbormaster.boats` | The same shape as production, with a red environment banner. |

A session belongs to one host. To move between hosts, the app uses a one-time handoff link
(`/auth/accept`).

## 2. The two areas

Every page on a municipality host is in one of two areas. **The URL decides the area, never who
the viewer is** (`navAreaForPath`).

| Area | Paths | Who | Frame |
| --- | --- | --- | --- |
| **Resident** | Every path that does not start with `/admin` | Visitors, residents, and admins acting for themselves | `ResidentBar` |
| **Admin** | `/admin` and `/admin/*` | Harbormasters (tenant admins) and platform super-admins | `AdminBar` + `AdminSidebar` |

Rules:

- **A click never moves a person between areas by surprise.** Resident pages link to resident
  URLs. Admin pages link to admin URLs. The only doors are **Manage harbor** (resident bar → admin
  area) and **← Exit admin** (admin bar → the map).
- **A record that both sides read has two URLs**, one per area. The admin URL shows admin data;
  the resident URL shows the person's own data. At a resident URL, an admin who is not the holder
  sees a notice and an "Open it in the admin view →" link, never the admin data.
- **Email follows the same rule.** A harbormaster's email links to an admin URL. A resident's
  email links to a resident URL.
- **One page per kind of record, with a `mode`.** The permit record, the invoice, the person and
  the vessel are each ONE page component with `mode="personal" | "admin"`. Do not write a second
  page for the other area.
- The marketing page (`Landing`) has its own header and uses `useNavArea("none")`.

## 3. Resident area

### 3.1 Resident bar

From left to right: the municipality name (→ the map), the main links, the notification bell, the
balance button, and the account menu. Below 1024px, the links and the account actions move into
the mobile menu.

| Element | Shown to | Destination |
| --- | --- | --- |
| Municipality name | Everyone | `/` |
| **Map** | Everyone | `/` |
| **Available** | Everyone | `/available` |
| **Apply** | Everyone | `/apply` |
| **My permits** | Signed in | `/applications` (also active on `/permits/*` and `/invoices/*`) |
| Bell | Signed in | A drop-down of the person's action items |
| Balance button | Signed in, when money is due or on account | `/account/payments` |
| **Manage harbor** (dark button, open-applications count) | Admins | `/admin/permits?tab=queue` |
| **Sign in** · **Create account** | Visitors | `/login`, `/register` |

### 3.2 Account menu

Shown to a signed-in person on a municipality host, in this order:

1. **My account** — `/account`
2. **Payments** — `/account/payments`
3. **Messages** — `/account/messages` (unread count)
4. **My profile** — `/account/profile`
5. **My vessels** — `/account/vessels`
6. **My insurance** — `/account/insurance`
7. **Sign out**

### 3.3 Resident pages

| Path | Page | Access | Reached from |
| --- | --- | --- | --- |
| `/` | The harbor map (tenant host) or the marketing page / redirect (apex) | Public | Bar, municipality name |
| `/available` | What's available: inventory by permit type | Public | Bar |
| `/inventory/:slug` | One inventory tree's public page | Public | `/available` |
| `/apply` | The quick apply form (also on the map's side box) | Public | Bar |
| `/apply/:slug` | Apply, with one permit type chosen (`?unit=` preselects a place) | Public | Permit-type and inventory links |
| `/applications` | My permits & applications | Signed in | Bar |
| `/permits/:key` | The permit record, personal mode (`:key` = permit number or id) | Holder | My permits, emails |
| `/invoices/:id` | The invoice, personal mode (pays here) | Holder (or a guest purchase token) | Permit record, Payments, emails |
| `/checkout/return` | The landing after a payment that left the app | Holder | Stripe |
| `/account` | My account: permits, invoices, profile, vessels, insurance | Signed in | Account menu |
| `/account/payments` | Everything the person owes, on account and paid | Signed in | Account menu, balance button |
| `/account/messages` | The inbox: permit threads, vessel threads, announcements | Signed in | Account menu, bell |
| `/account/messages/:id` | One announcement | Recipient | Inbox, bell |
| `/account/profile` | My profile | Signed in | Account menu |
| `/account/vessels` | My vessels | Signed in | Account menu |
| `/account/vessels/:id` | The vessel page, personal mode (timeline, photos, reply) | Owner | My vessels, emails |
| `/account/insurance` | My insurance policies | Signed in | Account menu |
| `/login`, `/register`, `/reset`, `/set-password`, `/verify-email` | Authentication | Public | Bar, emails |

## 4. Admin area

### 4.1 Admin bar

"{Municipality} · Management Panel", the notification bell (the municipality's action items),
**+ Issue a permit**, **+ Sell** (with the `sales.record` permission), **← Exit admin** and
**Sign out**.

### 4.2 Admin side menu

The side menu has three sections. The default order is below. An admin can reorder links and
sections with **Arrange menu**; the order is saved on their identity. A link that the admin may
not use (a missing permission, or the apex) is hidden.

**Work** — what the harbormaster does every day:

| Link | Path | Note |
| --- | --- | --- |
| Issue a permit | `/admin/issue` | A walk-in at the counter |
| Sell | `/admin/sell` | `sales.record` permission |
| Live activity | `/admin/activity` | Everything that happens, live |
| Permits & applications | `/admin/permits?tab=queue` | Open-applications count |
| Messages | `/admin/messages` | Unread count; the "Sent to groups" tab needs `messages.send` |
| Accounting | `/admin/accounting` | Money earned, money owed |
| Users | `/admin/users` | |
| Vessels | `/admin/vessels` | |

**Setup** — how the municipality is configured:

| Link | Path |
| --- | --- |
| Harbor settings | `/admin/harbor` |
| Finances | `/admin/finances` |
| Permit types | `/admin/permit-types` |
| Products | `/admin/products` |
| Inventory | `/admin/inventory` |
| Vessel types | `/admin/vessel-types` |
| Applicant fields | `/admin/profile-fields` |

**Platform** — platform super-admins only:

| Link | Path |
| --- | --- |
| Municipalities | `/admin/municipalities` |

### 4.3 Admin pages

| Path | Page | Access |
| --- | --- | --- |
| `/admin/issue` | Issue a permit (`?customer=`, `?mooring=`) | Admin |
| `/admin/sell` | Record a counter sale (`?customer=`) | `sales.record` |
| `/admin/activity` | Live activity (filters in the URL) | Admin |
| `/admin/permits` | The console, tabs **Queue · Permits · Waitlists · Payments** (`?tab=`) | Admin |
| `/admin/permits/:key` | The permit record, admin mode | Admin |
| `/admin/applications/:id` | The same record, reached by application id | Admin |
| `/admin/invoices/:id` | The invoice, admin mode (no payment controls) | Admin |
| `/admin/messages` | Tabs **Conversations · Sent to groups** (`?tab=groups`) | Admin |
| `/admin/messages/new` | Compose a message to a group (`?to=`) | `messages.send` |
| `/admin/messages/:id` | One sent message and its deliveries | `messages.send` |
| `/admin/accounting` | Tabs **Money earned · Money owed** (`?tab=`) | Admin |
| `/admin/users` | The users directory (All · Admins · Members) | Admin |
| `/admin/users/:id` | The person page, admin mode | Admin |
| `/admin/vessels` | All vessels used at this municipality | Admin |
| `/admin/vessels/:id` | The vessel page, admin mode | Admin |
| `/admin/harbor` | Harbor settings and the map editor | Admin |
| `/admin/finances` | Stripe, GL codes, processing fees | Admin |
| `/admin/permit-types`, `/admin/permit-types/:slug` | The permit-type builder | Admin |
| `/admin/products` | Products for counter and online sale | Admin |
| `/admin/inventory` | The inventory trees | Admin |
| `/admin/inventory/:slug` | One tree: tabs **Places · Traits** (`?node=`) | Admin |
| `/admin/inventory/import` | Import places from a spreadsheet | Admin |
| `/admin/vessel-types`, `/admin/vessel-types/:slug` | The vessel-type builder | Admin |
| `/admin/profile-fields` | Applicant fields | Admin |
| `/admin/municipalities`, `/admin/municipalities/:slug` | The platform console | Super-admin (apex) |

### 4.4 Redirects

| Old path | Goes to |
| --- | --- |
| `/admin/applications` | `/admin/permits?tab=queue` |
| `/account/permits/:id` | `/permits/:id` |

## 5. Records that exist in both areas

| Record | Resident URL | Admin URL | Component |
| --- | --- | --- | --- |
| Permit or application | `/permits/:key` | `/admin/permits/:key` | `record/PermitRecord` |
| Invoice | `/invoices/:id` | `/admin/invoices/:id` | `invoice/InvoicePage` |
| Person | `/account` | `/admin/users/:id` | `people/PersonPage` |
| Vessel | `/account/vessels/:id` | `/admin/vessels/:id` | `vessels/VesselPage` |
| Messages | `/account/messages` | `/admin/messages` | `messages/Inbox`, `AdminMessages` |

An application and its permit are ONE record. The same URL follows it from application to granted
permit; the key can be the permit number, the permit id or the application id.

## 6. Page patterns

- **List → detail.** A row click opens the item (`RowLink`, `useListDetail`). The detail has a back
  link to its list. A single-form detail returns to the list on save; a multi-section detail saves
  in place.
- **Tabs** live in the URL (`?tab=`), so a link can open a tab.
- **Filters** that a person may share live in the URL (Live activity, the console).
- **The map pages fill the space under the bar**, with a floating panel for map actions. Every
  other page uses `PageShell` in one centered column.
- **Every page sets a title** with `usePageTitle`. The server's `routeTable` uses the same title for
  link previews; a detail route uses its list's title.

## 7. Where a new thing goes

- **Something a person does for themselves** → the resident area. A main task goes in the bar
  (rare); a personal record or setting goes in the account menu.
- **Something the harbormaster does every day** → the **Work** section.
- **Something the harbormaster configures once or rarely** → the **Setup** section.
- **Something that spans municipalities** → the **Platform** section, at the apex.
- **A detail of an existing record** → a section or tab of that record's page, not a new menu link.
- **A sensitive admin action** → gate it with a permission (`auth.Permissions`) and set
  `permission` on its `NavItem`.
- Add the link in `nav/navLinks.ts`, the route in `App.tsx`, the row in `routeTable`, and a row in
  this file.
