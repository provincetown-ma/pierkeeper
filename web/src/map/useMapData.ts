import { useEffect, useState } from "react";
import { api } from "../auth/csrf";

export type MapSettings = {
  centerLng?: number | null;
  centerLat?: number | null;
  defaultZoom: number;
  defaultReservedRadiusM: number;
  ownershipVisibility: string;
  mooringSwingAllowanceM?: number;
  // Under-keel safety margin (m) added to a vessel's draft for the too-shallow check.
  depthSafetyMarginM?: number;
  // Per-municipality depth DISPLAY unit ("ft" default | "m"); depth is stored in meters.
  depthUnit?: string;
  // Whether the tenant has an active bathymetry survey driving depth validation.
  hasDepthSurvey?: boolean;
  // Whether the tenant has an active side-scan sonar imagery survey (display-only backdrop).
  hasSonarSurvey?: boolean;
  // GeoJSON geometry of the active depth survey's extent, or null when none.
  depthCoverage?: unknown;
  // The active survey's MLLW-relative depth range (m, positive-down) for the depth
  // legend, or null/absent when there's no survey.
  depthRange?: { minM: number; maxM: number } | null;
};

// Geometry/collection fields are GeoJSON objects (loosely typed by the contract).
export type MapData = {
  settings: MapSettings;
  harbors?: unknown; // FeatureCollection of named harbor boundary polygons
  approvedWaters?: unknown;
  restrictedAreas: unknown;
  moorings: unknown;
  mooringFields: unknown;
  // Survey display-only layers (FeatureCollections, loosely typed by the contract).
  eelgrass?: unknown; // FeatureCollection of LineStrings (eelgrass beds)
  mooringBlocks?: unknown; // FeatureCollection of Points (mooring blocks, w/ properties)
  // Not part of /map: the harbor map page adds the inventory layers (one marker per placed
  // inventory group, from /inventory/available — see inventory/mapLayer.ts).
  inventoryGroups?: unknown;
  // The unit dots: one point per unit that has its own point (inventory/mapLayer.ts).
  inventoryUnits?: unknown;
  // The inventory trees, one row each in the layer panel (inventory/mapLayer.ts inventoryTrees).
  inventoryTrees?: { rootId: string; name: string }[];
};

export function useMapData() {
  const [data, setData] = useState<MapData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api.GET("/map").then(({ data }) => {
      if (alive) {
        setData((data as MapData) ?? null);
        setLoading(false);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  return { data, loading };
}
