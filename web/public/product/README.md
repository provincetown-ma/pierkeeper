# Product screenshots

These images show the actual HarborMaster pages. All people, permits, invoices, and mooring records are fictional.
The map screen shows Gloucester's inner harbor (Massachusetts) as the example; the fixtures are in the capture script.
The map uses the app's OpenStreetMap basemap. Preserve its attribution when displaying the image.

To refresh the images:

1. Start the local web app with `pnpm --filter web dev`.
2. Make Playwright and Chromium available on your machine.
3. Run `node scripts/capture-product.cjs` from the repository root.

The capture script defaults to `http://127.0.0.1:5179`. Set `PRODUCT_PREVIEW_URL` if Vite uses another local port.
Set `PLAYWRIGHT_MODULE` to a Playwright module path if it is not installed in the project.
Set `CHROMIUM_PATH` to a Chromium executable path if needed (for example a browser under `~/Library/Caches/ms-playwright`).
The script prints `no fixture for <path>` for each API path a page asked for that the fixtures do not serve.

The script serves fictional API responses in the browser. It blocks API mutations and rejects remote app URLs.
Public map tiles still load from OpenStreetMap. It does not read municipal records or change the database.
