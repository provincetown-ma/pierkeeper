import type { ReactNode } from "react";
import { PhotoViewer } from "../ui/PhotoViewer";

// The photo manager supplies authorized content and actions. This dialog owns keyboard focus.
export function VesselPhotoViewer({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  return <PhotoViewer name={name} onClose={onClose}>{children}</PhotoViewer>;
}
