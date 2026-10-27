import type { ReactNode } from "react";
import { Dialog } from "../ui/Dialog";

// The photo manager supplies authorized content and actions. This dialog owns keyboard focus.
export function VesselPhotoViewer({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  return <Dialog name={name} wide onClose={onClose}>{children}</Dialog>;
}
