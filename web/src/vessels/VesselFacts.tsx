import type { components } from "@harbor/core";
import { DetailGrid, DetailItem } from "../ui/DetailGrid";
import { formatValue } from "../people/display";
import { vesselFieldLabel } from "./VesselHeader";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];

export function VesselFacts({ vessel, type }: { vessel: Vessel; type?: VesselType }) {
  return (
    <div className="[&_dt]:text-slate-500">
      <DetailGrid>
        <DetailItem label="Type">{vessel.typeName}</DetailItem>
        <DetailItem label="Length">{vessel.lengthFt} ft</DetailItem>
        <DetailItem label="Commercial">{vessel.commercial ? "Yes" : "No"}</DetailItem>
        {Object.entries(vessel.fieldValues).map(([key, value]) => (
          <DetailItem key={key} label={vesselFieldLabel(type, key)}>{formatValue(value)}</DetailItem>
        ))}
      </DetailGrid>
    </div>
  );
}
