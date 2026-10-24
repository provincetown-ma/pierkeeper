The white top bar of the resident area: the municipality name (to the map), the main links, the balance button and the account menu.

- The municipality name is set in `nav-brand` in `brand`. Links are Map · Available · Apply · My permits.
- The balance button shows only when money is due ("$42.00 due", amber).
- An admin also sees the dark **Manage harbor** button with the open-applications count: the only door into the admin area.
- A visitor sees Sign in · Create account. Links are data in `web/src/nav/navLinks.ts`, never in a page.

Hand-written from `web/src/nav/ResidentBar.tsx`.
