import { useRef, useState, type DragEvent } from 'react';

type FileDropZoneHandlers<T extends HTMLElement> = Readonly<{
  onDragEnter: (event: DragEvent<T>) => void;
  onDragOver: (event: DragEvent<T>) => void;
  onDragLeave: (event: DragEvent<T>) => void;
  onDrop: (event: DragEvent<T>) => void;
}>;

type FileDropZoneState<T extends HTMLElement> = Readonly<{
  dragActive: boolean;
  handlers: FileDropZoneHandlers<T>;
}>;

function hasFilePayload(dataTransfer: DataTransfer | null | undefined): boolean {
  if (dataTransfer === null || dataTransfer === undefined) return false;
  if (dataTransfer.files.length > 0) return true;
  const types = dataTransfer.types as readonly string[] | undefined;
  return types !== undefined && Array.from(types).includes('Files');
}

export function useFileDropZone<T extends HTMLElement>(
  disabled: boolean,
  onDropFile: (file: File) => void,
): FileDropZoneState<T> {
  const [dragActive, setDragActive] = useState(false);
  const depthRef = useRef(0);

  const onDragEnter = (event: DragEvent<T>): void => {
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    depthRef.current += 1;
    if (!disabled) setDragActive(true);
  };

  const onDragOver = (event: DragEvent<T>): void => {
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
    if (!disabled && !dragActive) setDragActive(true);
  };

  const onDragLeave = (event: DragEvent<T>): void => {
    const related = event.relatedTarget as Node | null;
    if (related !== null && event.currentTarget.contains(related)) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) setDragActive(false);
  };

  const onDrop = (event: DragEvent<T>): void => {
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    depthRef.current = 0;
    setDragActive(false);
    if (disabled) return;
    const file = event.dataTransfer.files[0];
    if (file !== undefined) onDropFile(file);
  };

  return {
    dragActive,
    handlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}
