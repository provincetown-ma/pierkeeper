# Design handoff

A design starts as a Claude Design canvas on claude.ai or as an interactive HTML mockup built with an agent. All designs and mockups that an issue builds live in this repository under `docs/designs/<feature>/` (`README.md`, `mockup.html`, `screens/` at 1440 px and 390 px, and `canvas/` when exported from Claude Design). That folder is the build copy, and every related GitHub issue names its `docs/designs/<feature>/` path.

A new design follows the design brief, `docs/design-system/brief.md`.

Add a design through a pull request into `staging`, like any other change. A change that touches only `docs/`
runs only the secrets scan in CI, and it does not deploy.

## The folder

```
docs/designs/<feature>/
  README.md                       the brief: read it first
  screens/                        one picture for each screen and each state
    <screen>-desktop.png          1440 px wide
    <screen>-phone.png            390 px wide
    <screen>-<state>-desktop.png  for example main-no-photo-desktop.png
  canvas/                         a copy of the canvas source files
    canvas.json
    <Artboard>.dc.html
  mockup.html                     optional: a standalone HTML export of the canvas
```

`<feature>` is lowercase with hyphens, and it names the page or the feature, for example
`vessel-details`.

## screens/

The builder builds what it sees, so the pictures are the most important part of the folder.

- Make one picture of each artboard at 1440 px wide and one at 390 px wide.
- Make one more picture for each state that the issue builds: empty, error, long text,
  no permission. When a state has no picture, the builder invents it.
- Name each picture `<screen>-<state>-<desktop|phone>.png`. Leave out `<state>` for the
  normal state.
- Export the pictures from the canvas (Export, then PNG), or render `mockup.html` with
  Playwright.
- Keep each picture under about 500 KB. Compress it with `oxipng` or `pngquant`. Do not use
  Git LFS.
- List each picture in the README, with what it shows.

## canvas/

- Copy every file under the canvas's `project/` folder except `ds/`, with the same names.
  The design system has its own folder, `docs/design-system/`.
- These files do not open outside the canvas: they load a script that only the canvas has.
  Read them for exact values: colors, sizes and words.
- Build with the shared controls in `web/src/ui/` and with the design system. Never copy the
  inline styles from a canvas file into `web/`.
- Copy each file exactly as the canvas serves it. Never retype a file from memory or from
  tool output, because long output gets cut off. After the copy, compare the sizes and the
  checksums with the files that the canvas served.

## README.md

Start with these lines:

- **Canvas (live, private until shared):** the canvas link
- **Date:** the date of the latest export
- **Status:** for example "Draft for review", and whether application code changed
- **Input:** what the design was based on, such as a brief, a staging page or a
  requirements file
- **Design system:** Harbor Master (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D) and
  `docs/design-system/`

Then this line: "The `canvas/` folder holds a copy of the canvas source files. The live
canvas is the working copy. Edit and comment there."

Then these sections:

1. **The screens:** a table with one row for each picture in `screens/`: the file, the
   artboard, the width, the state and what it shows.
2. **Main design decisions:** numbered, from the canvas's notes.
3. **Tweaks:** the levers that each artboard offers, such as a brand color or an empty state.
4. **Fits with:** how the design relates to the information architecture and the other
   briefs, with any differences.
5. **Not designed yet.**
6. **Data in the mockups:** what is sample data or made up.
7. **Changes:** one dated line for each export, with what changed and the canvas version.

`docs/designs/vessel-details/README.md` is an example.

## Change a design

- Copy every canvas file again and export the pictures again. Overwrite the old copies.
- When an artboard is removed from the canvas, remove its files from `canvas/` and
  `screens/`.
- Update **Date** and the sections that changed. Add a line under **Changes**.
- When an issue in **ready to build** or **in progress** builds this design, say what changed in one
  comment on that issue. Update the issue when the change makes its text incorrect.

## After the build

- When the issue moves to **staging review** or **done**, add a status line at the top of the README:
  "On staging since Oct 30, 2026 (#123)" or "In production since Nov 4, 2026 (#123)".
- After that, the code is the source of truth for the page. A later change to the page
  starts a new design from the page on staging.

## The shared drive

The `designs/` folder on the hmdb shared drive is for concepts that no issue builds yet,
and for browsing. When a design gets an issue, its build copy is here, and the drive's
README links here. When the two copies differ, this folder wins.
