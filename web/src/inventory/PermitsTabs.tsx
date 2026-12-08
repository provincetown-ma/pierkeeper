import { useNavigate } from "react-router";
import { Tabs } from "../ui/Tabs";

// PermitsTabs joins the two lists of the Permits page: the permits, and every location a
// permit can sell. The menu has one entry, "Permits"; a tab changes the list, not the menu.
export function PermitsTabs({ value, brand }: { value: "permits" | "locations"; brand: string }) {
  const nav = useNavigate();
  return (
    <div className="mb-4">
      <Tabs
        label="Permits and locations"
        brand={brand}
        value={value}
        onChange={(k) => nav(k === "permits" ? "/console/permit-types" : "/console/inventory")}
        tabs={[
          { key: "permits", label: "Permits" },
          { key: "locations", label: "Locations" },
        ]}
      />
    </div>
  );
}
