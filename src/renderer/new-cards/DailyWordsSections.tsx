import { Download, FolderOpen, Image, Plus, Trash2, Upload, X } from 'lucide-react';
import { useState, type ChangeEvent, type DragEvent, type ReactElement } from 'react';
import type { DailyDraft, DailyRow } from './draftStore';
import {
  FORM_ADD_BTN_CLS,
  FORM_INPUT_CLS,
  FORM_LABEL_CLS,
  FORM_REMOVE_BTN_CLS,
  FORM_SECTION_CLS,
} from './formHelpers';

export type DailyStrField = 'promptZh' | 'context' | 'localPath' | 'imageUrl';
type ImageMode = 'upload' | 'download';

type SectionsProps = Readonly<{
  draft: DailyDraft;
  busy: string | null;
  allocId: () => number;
  patch: (p: Partial<DailyDraft>) => void;
  onField: (f: DailyStrField) => (e: ChangeEvent<HTMLInputElement>) => void;
  attachImage: (mode: ImageMode) => void;
  browseLocalImage: () => void;
  dropLocalImage: (file: File) => void;
}>;

const IMAGE_MODES = [
  ['upload', 'Local image path', 'localPath', 'Upload Local Image', 'Uploading...'],
  ['download', 'Remote image URL', 'imageUrl', 'Download Image', 'Downloading...'],
] as const;
const IMG_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#1f2028] text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 hover:border-purple-400 hover:text-purple-700 dark:hover:text-purple-300 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0';

function CandidateRowItem(
  p: Readonly<{
    row: DailyRow;
    index: number;
    disableRemove: boolean;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    onRemove: () => void;
  }>,
): ReactElement {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 shrink-0">
          {p.index + 1}
        </span>
        <input
          className={FORM_INPUT_CLS}
          aria-label={`Candidate ${String(p.index + 1)}`}
          placeholder="English counterpart"
          value={p.row.expression}
          onChange={p.onChange}
        />
        <button
          type="button"
          className={FORM_REMOVE_BTN_CLS}
          aria-label={`Remove candidate ${String(p.index + 1)}`}
          disabled={p.disableRemove}
          onClick={p.onRemove}
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      {p.row.nuance.length > 0 ? (
        <small className="block text-xs text-gray-500 dark:text-gray-400 pl-8">
          {p.row.nuance}
        </small>
      ) : null}
    </div>
  );
}

export function CandidatesSection({
  draft,
  busy,
  allocId,
  patch,
}: Pick<SectionsProps, 'draft' | 'busy' | 'allocId' | 'patch'>): ReactElement {
  const setRow = (id: number) => (e: ChangeEvent<HTMLInputElement>) => {
    patch({
      rows: draft.rows.map((r) => (r.id === id ? { ...r, expression: e.target.value } : r)),
    });
  };
  const delRow = (id: number) => () => {
    patch({ rows: draft.rows.filter((r) => r.id !== id) });
  };
  const addRow = () => {
    patch({ rows: [...draft.rows, { id: allocId(), expression: '', nuance: '' }] });
  };
  return (
    <fieldset className="border-0 p-0 m-0 space-y-2">
      <legend className={FORM_LABEL_CLS}>English candidates</legend>
      <div className={FORM_SECTION_CLS}>
        {draft.rows.map((row, i) => (
          <CandidateRowItem
            key={row.id}
            row={row}
            index={i}
            disableRemove={busy !== null || draft.rows.length <= 1}
            onChange={setRow(row.id)}
            onRemove={delRow(row.id)}
          />
        ))}
        <button
          type="button"
          className={FORM_ADD_BTN_CLS}
          disabled={busy !== null}
          onClick={addRow}
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add Candidate
        </button>
      </div>
    </fieldset>
  );
}

function ImagePreviewBox(
  p: Readonly<{
    filename: string | null;
    disabled: boolean;
    onClear: () => void;
    onDropFile: (file: File) => void;
  }>,
): ReactElement {
  const [dragActive, setDragActive] = useState(false);

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (!p.disabled) setDragActive(true);
  };
  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragActive(false);
    if (p.disabled) return;
    const file = event.dataTransfer.files[0];
    if (file !== undefined) p.onDropFile(file);
  };

  const borderCls = dragActive
    ? 'border-purple-500 bg-purple-50/40 dark:bg-purple-950/20'
    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1f2028]';

  return (
    <div
      className={`border-2 border-dashed rounded-xl p-3.5 transition-colors ${borderCls}`}
      data-testid="daily-word-image-dropzone"
      onDragOver={handleDragOver}
      onDragLeave={() => {
        setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {p.filename !== null ? (
        <div className="space-y-2.5" data-testid="daily-word-image">
          <div className="flex items-center justify-center rounded-lg bg-gray-50 dark:bg-[#171820] border border-gray-100 dark:border-gray-800 p-2 min-h-[120px]">
            <img
              src={`local-asset://${p.filename}`}
              alt="Daily word visual"
              className="max-h-40 max-w-full rounded-md object-contain"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 text-xs text-gray-600 dark:text-gray-300">
              <Image
                className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">
                Attached image: <strong>{p.filename}</strong>
              </span>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
              disabled={p.disabled}
              onClick={p.onClear}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              Clear Image
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-center gap-2 py-2 text-xs text-gray-400 dark:text-gray-500">
          <Image className="w-4 h-4" aria-hidden="true" />
          <span>Drop a PNG, JPEG, or WebP image here or click Browse</span>
        </div>
      )}
    </div>
  );
}

export function ImageSection({
  draft,
  busy,
  patch,
  onField,
  attachImage,
  browseLocalImage,
  dropLocalImage,
}: Pick<
  SectionsProps,
  'draft' | 'busy' | 'patch' | 'onField' | 'attachImage' | 'browseLocalImage' | 'dropLocalImage'
>): ReactElement {
  return (
    <fieldset className="border-0 p-0 m-0 space-y-2">
      <legend className={FORM_LABEL_CLS}>Visual image (optional)</legend>
      <div className={FORM_SECTION_CLS}>
        {IMAGE_MODES.map(([mode, label, field, idleText, busyText]) => (
          <div key={mode} className="flex items-center gap-2">
            <input
              className={FORM_INPUT_CLS}
              aria-label={label}
              placeholder={mode === 'upload' ? 'Path to local image file' : 'Paste image URL'}
              value={draft[field]}
              onChange={onField(field)}
            />
            {mode === 'upload' ? (
              <button
                type="button"
                aria-label="Browse local image"
                className={IMG_BTN_CLS}
                disabled={busy !== null}
                onClick={browseLocalImage}
              >
                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                Browse...
              </button>
            ) : null}
            <button
              type="button"
              className={IMG_BTN_CLS}
              disabled={draft[field].trim().length === 0 || busy !== null}
              onClick={() => {
                attachImage(mode);
              }}
            >
              {mode === 'upload' ? (
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {busy === mode ? busyText : idleText}
            </button>
          </div>
        ))}
        <ImagePreviewBox
          filename={draft.imageFilename}
          disabled={busy !== null}
          onClear={() => {
            patch({ imageFilename: null });
          }}
          onDropFile={dropLocalImage}
        />
      </div>
    </fieldset>
  );
}
