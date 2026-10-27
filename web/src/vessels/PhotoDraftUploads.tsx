import type { PhotoDraftItem } from "./usePhotoDraftUploads";
import { PhotoUploadList } from "../ui/PhotoUploadList";

export function PhotoDraftUploads({ items, disabled, onCancel, onRemove, onRetry }: {
  items: PhotoDraftItem[]; disabled: boolean; onCancel: (id: string) => void; onRemove: (id: string) => void; onRetry: (id: string) => void;
}) {
  return <PhotoUploadList items={items} label="Photos to send" disabled={disabled} onCancel={onCancel} onRemove={onRemove} onRetry={onRetry} />;
}
