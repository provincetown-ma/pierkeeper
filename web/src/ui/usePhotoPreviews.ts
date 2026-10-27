import { useEffect, useRef, useState } from "react";

/** Local thumbnails only; choosing a file does not publish it. */
export function usePhotoPreviews(files: File[]) {
  const cached = useRef(new Map<File, { id: string; preview: string }>());
  const [previews, setPreviews] = useState<{ id: string; file: File; preview: string }[]>([]);
  useEffect(() => {
    for (const [file, entry] of cached.current) if (!files.includes(file)) { URL.revokeObjectURL(entry.preview); cached.current.delete(file); }
    for (const file of files) if (!cached.current.has(file)) cached.current.set(file, { id: crypto.randomUUID(), preview: URL.createObjectURL(file) });
    setPreviews(files.map((file, index) => ({ file, ...cached.current.get(file)!, id: `${cached.current.get(file)!.id}-${index}` })));
  }, [files]);
  useEffect(() => () => { for (const entry of cached.current.values()) URL.revokeObjectURL(entry.preview); cached.current.clear(); }, []);
  return previews;
}
