import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw/http";
import AdminProducts from "./AdminProducts";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const codes = [
  { id: "gl-ice", code: "4100-ICE", description: "Ice", active: true, permitTypeCount: 0, usedByFee: false, chargeCount: 0 },
  { id: "gl-off", code: "9500-OFF", description: "Old", active: false, permitTypeCount: 0, usedByFee: false, chargeCount: 0 },
];
const ice = { id: "p-ice", name: "Ice", unit: "bag", priceCents: 500, glCodeId: "gl-ice", glCode: "4100-ICE", glCodeUsable: true, active: true, position: 0, saleCount: 3, onlineSale: "off" };
const bait = { id: "p-bait", name: "Bait", unit: "each", priceCents: 300, glCodeId: "gl-ice", glCode: "4100-ICE", glCodeUsable: true, active: true, position: 1, saleCount: 0, onlineSale: "off" };

function mount(products: object[], extra: Parameters<typeof server.use> = []) {
  let list = products;
  server.use(
    http.get("*/api/v1/admin/products", () => HttpResponse.json(list)),
    http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json(codes)),
    ...extra,
  );
  const set = (l: object[]) => (list = l);
  return { ...renderWithProviders(<AdminProducts />), set };
}

describe("Products", () => {
  it("lists products; a sold one has no Delete; an online product says so", async () => {
    mount([{ ...ice, onlineSale: "anyone" }, bait]);
    const list = await screen.findByRole("list", { name: "Products" });
    expect(within(list).getByText("Ice")).toBeInTheDocument();
    expect(within(list).getAllByText("Online")).toHaveLength(1);
    expect(within(list).getByText(/\$5\.00 \/ bag · GL 4100-ICE · sold 3 times/)).toBeInTheDocument();
    expect(within(list).getAllByRole("button", { name: "Delete" })).toHaveLength(1);
  });

  it("creates a product: Active waits for a usable GL code, then the form collapses", async () => {
    let body: Record<string, unknown> | null = null;
    const r = mount([], [
      http.post("*/api/v1/admin/products", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        r.set([ice]);
        return HttpResponse.json(ice);
      }),
    ]);
    const { user } = r;
    await user.click(await screen.findByRole("button", { name: "New product" }));
    const form = screen.getByRole("form", { name: "New product" });
    await user.type(within(form).getByLabelText("Name"), "Ice");
    await user.clear(within(form).getByLabelText("Unit"));
    await user.type(within(form).getByLabelText("Unit"), "bag");
    await user.type(within(form).getByLabelText("Price"), "5");
    const active = within(form).getByRole("checkbox", { name: /Active/ });
    expect(active).toBeDisabled();
    expect(within(form).getByText("Choose a GL code first.")).toBeInTheDocument();
    await user.click(within(form).getByRole("combobox", { name: "GL code" }));
    await user.click(within(form).getByRole("button", { name: /4100-ICE/ }));
    expect(active).toBeEnabled();
    expect(active).toBeChecked();
    // Sell online: off by default; the admin picks who may buy it from the home page.
    const online = within(form).getByRole("combobox", { name: "Sell online" });
    expect(online).toHaveValue("off");
    await user.selectOptions(online, "anyone");
    await user.click(within(form).getByRole("button", { name: "Add product" }));
    await waitFor(() => expect(body).toEqual({ name: "Ice", unit: "bag", priceCents: 500, glCodeId: "gl-ice", active: true, onlineSale: "anyone" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "New product" })).toBeNull());
    expect(await within(await screen.findByRole("list", { name: "Products" })).findByText("Ice")).toBeInTheDocument();
  });

  it("shows a 409 on the name under the name input", async () => {
    const { user } = mount([], [
      http.post("*/api/v1/admin/products", () => HttpResponse.json({ message: "A product named Ice already exists.", field: "name" }, { status: 409 })),
    ]);
    await user.click(await screen.findByRole("button", { name: "New product" }));
    const form = screen.getByRole("form", { name: "New product" });
    await user.type(within(form).getByLabelText("Name"), "Ice");
    await user.type(within(form).getByLabelText("Price"), "5");
    await user.click(within(form).getByRole("combobox", { name: "GL code" }));
    await user.click(within(form).getByRole("button", { name: /4100-ICE/ }));
    await user.click(within(form).getByRole("button", { name: "Add product" }));
    expect(await within(form).findByText("A product named Ice already exists.")).toBeInTheDocument();
  });

  it("shows a refusal on the unit under the Unit input, and flashes one with no input here", async () => {
    let n = 0;
    const { user } = mount([], [
      http.post("*/api/v1/admin/products", () =>
        n++ === 0
          ? HttpResponse.json({ message: "A unit is at most 30 characters.", field: "unit" }, { status: 400 })
          : HttpResponse.json({ message: "The position must be 0 or more.", field: "position" }, { status: 400 }),
      ),
    ]);
    await user.click(await screen.findByRole("button", { name: "New product" }));
    const form = screen.getByRole("form", { name: "New product" });
    await user.type(within(form).getByLabelText("Name"), "Ice");
    await user.type(within(form).getByLabelText("Price"), "5");
    await user.click(within(form).getByRole("combobox", { name: "GL code" }));
    await user.click(within(form).getByRole("button", { name: /4100-ICE/ }));
    await user.click(within(form).getByRole("button", { name: "Add product" }));
    expect(await within(form).findByText("A unit is at most 30 characters.")).toBeInTheDocument();
    expect(within(form).getByLabelText("Unit").className).toContain("border-red-500");
    await user.click(within(form).getByRole("button", { name: "Add product" }));
    expect(await screen.findByText("The position must be 0 or more.")).toBeInTheDocument();
  });

  it("edits in place: the Save button shows the change was kept", async () => {
    let body: Record<string, unknown> | null = null;
    const { user } = mount([ice], [
      http.put("*/api/v1/admin/products/p-ice", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...ice, priceCents: 600 });
      }),
    ]);
    await user.click(await screen.findByRole("button", { name: "Edit Ice" }));
    const form = screen.getByRole("form", { name: "Edit Ice" });
    const save = within(form).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const price = within(form).getByLabelText("Price");
    await user.clear(price);
    await user.type(price, "6");
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await within(form).findByRole("button", { name: "Saved ✓" })).toBeDisabled();
    expect(body).toMatchObject({ priceCents: 600, glCodeId: "gl-ice", active: true });
    expect(await screen.findByText(/\$6\.00 \/ bag/)).toBeInTheDocument();
  });

  it("deletes an unsold product, and says why a delete is refused", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { user } = mount([bait], [
      http.delete("*/api/v1/admin/products/p-bait", () =>
        HttpResponse.json({ message: "Bait has been sold, so it cannot be deleted. Make it inactive instead." }, { status: 409 }),
      ),
    ]);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Bait has been sold, so it cannot be deleted. Make it inactive instead.")).toBeInTheDocument();
  });
});
