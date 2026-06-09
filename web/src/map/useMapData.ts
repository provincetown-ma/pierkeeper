import { useEffect, useState } from "react";
import { api } from "../auth/csrf";

export type MapSettings = {
  centerLng?: number | null;
  centerLat?: number | null;
  defaultZoom: number;
  defaultReservedRadiusM: number;
  ownershipVisibility: string;
  mooringSwingAllowanceM?: number;
};

// Geometry/collection fields are GeoJSON objects (loosely typed by the contract).
export type MapData = {
  settings: MapSettings;
  harbors?: unknown; // FeatureCollection of named harbor boundary polygons
  approvedWaters?: unknown;
  restrictedAreas: unknown;
  moorings: unknown;
  mooringFields: unknown;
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
