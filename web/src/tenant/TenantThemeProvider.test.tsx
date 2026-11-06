import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@testing-library/react";
import { server } from "../test/server";
import { TenantThemeProvider, useTenant } from "./TenantThemeProvider";

function TownName() {
  const tenant = useTenant();
  return <p>{tenant ? tenant.name : "no town"}</p>;
}

describe("TenantThemeProvider", () => {
  it("loads the town named by the path", async () => {
    render(<TenantThemeProvider><TownName /></TenantThemeProvider>);
    expect(await screen.findByText("Provincetown Harbor")).toBeInTheDocument();
  });

  it("shows one page for an unknown town (the server answers 404)", async () => {
    // The provider asks the API of the town it names: "/nowhere/api/v1/tenant".
    server.use(http.get("*/nowhere/api/v1/tenant", () => new HttpResponse(null, { status: 404 })));
    render(<TenantThemeProvider slug="nowhere"><TownName /></TenantThemeProvider>);
    expect(await screen.findByRole("heading", { name: "No such municipality" })).toBeInTheDocument();
    expect(screen.getByText("/nowhere")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the HarborMaster home page" })).toHaveAttribute("href", "/");
    // usePageTitle sets the title in an effect, which can run after the heading shows.
    await waitFor(() => expect(document.title).toBe("No such municipality · HarborMaster"));
    expect(screen.queryByText("no town")).not.toBeInTheDocument();
  });

  it("sends no request at the root and has no town", async () => {
    let asked = false;
    server.use(http.get("*/api/v1/tenant", () => { asked = true; return HttpResponse.json({}); }));
    render(<TenantThemeProvider slug={null}><TownName /></TenantThemeProvider>);
    expect(screen.getByText("no town")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(false);
  });

  it("resets the brand color at the root", () => {
    document.documentElement.style.setProperty("--brand", "#123456");
    render(<TenantThemeProvider slug={null}><TownName /></TenantThemeProvider>);
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe("");
  });

  it("keeps the page when the server fails (not a 404)", async () => {
    server.use(http.get("*/api/v1/tenant", () => HttpResponse.json({ message: "boom" }, { status: 500 })));
    render(<TenantThemeProvider><TownName /></TenantThemeProvider>);
    expect(await screen.findByText("no town")).toBeInTheDocument();
  });

  it("renders the page with no town when the network fails", async () => {
    server.use(http.get("*/api/v1/tenant", () => HttpResponse.error()));
    render(<TenantThemeProvider><TownName /></TenantThemeProvider>);
    expect(await screen.findByText("no town")).toBeInTheDocument();
  });
});
