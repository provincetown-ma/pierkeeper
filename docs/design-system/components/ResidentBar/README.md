The sea-green top bar of the resident area: the municipality name (to the map), the main links, the balance button and the account menu.

- `OceanBar` shares the static waves, shadow and focus outline. The resident gradient uses `resident-sea-start`, `resident-sea-mid` and `resident-sea-end`; the Management Panel stays blue. The waves stay within the 56px top row when the mobile menu opens. The municipality name is white.
- Links are Map · Available · Apply · My permits, in `sky-100`. The active link has a 10% white ground and 30% white inset ring to keep the text readable.
- The balance button shows only when money is owed. Due balances stay amber.
- An admin also sees the dark **Manage harbor** button with the open-applications count.
- A visitor sees Sign in · Create account. Create account is a white button with dark text.
- Below 1024px, links and account actions move into a labeled mobile menu. The bell stays visible and its menu fits the screen.
- The account dropdown stays white with dark text. Links are data in `web/src/nav/navLinks.ts`.

Hand-written from `web/src/nav/ResidentBar.tsx`, `web/src/nav/OceanBar.tsx` and `web/src/nav/AdminNav.css`.
