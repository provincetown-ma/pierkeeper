import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { RowLink } from "../ui/RowLink";
import { useListDetail } from "./useListDetail";

function List() {
  return (
    <ul>
      <RowLink to="/things/1">
        <span>Thing One</span>
      </RowLink>
    </ul>
  );
}

function Detail() {
  const { key } = useListDetail("/things", "id");
  return <div>Detail {key}</div>;
}

describe("useListDetail + RowLink + multi-route harness", () => {
  it("navigates from list row to detail via RowLink click", async () => {
    const { user } = renderWithProviders(<></>, {
      route: "/things",
      routes: [
        { path: "/things", element: <List /> },
        { path: "/things/:id", element: <Detail /> },
      ],
    });

    // List renders and shows the row
    const link = await screen.findByText("Thing One");
    expect(link).toBeInTheDocument();

    // Clicking the row navigates to the detail route
    await user.click(link);

    // Detail route renders with the correct param
    await screen.findByText("Detail 1");
  });
});
