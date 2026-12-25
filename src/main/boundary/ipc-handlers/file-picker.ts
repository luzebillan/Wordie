import { join } from 'node:path';
import { dialog, type BrowserWindow, type FileFilter } from 'electron';
import type { PickFileMode } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

const log = createLogger('boundary/ipc-handlers/file-picker');

type FilePickerRequest = Readonly<{
  mode: PickFileMode;
  defaultPath?: string;
}>;

export type FilePickerFn = (
  req: FilePickerRequest,
) => Promise<Result<Readonly<{ filePath: string | null }>>>;

const BACKUP_FILTERS: FileFilter[] = [
  { name: 'Wordie Backup (*.wordie-backup.zip)', extensions: ['zip'] },
];

const IMAGE_FILTERS: FileFilter[] = [
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
];

const MODE_ERROR_ACTION = {
  'save-backup': 'backup_export',
  'open-backup': 'backup_import',
  'open-image': 'read',
} as const;

const defaultBackupFile = (dir: string): string =>
  join(dir, `wordie-backup-${new Date().toISOString().slice(0, 10)}.wordie-backup.zip`);

async function runSaveDialog(
  win: BrowserWindow | null,
  defaultPath: string,
): Promise<string | null> {
  const opts = { title: 'Export Wordie Backup', defaultPath, filters: BACKUP_FILTERS };
  const res =
    win !== null ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return res.canceled || res.filePath.length === 0 ? null : res.filePath;
}

async function runOpenDialog(
  win: BrowserWindow | null,
  mode: 'open-backup' | 'open-image',
  defaultPath?: string,
): Promise<string | null> {
  const isBackup = mode === 'open-backup';
  const opts = {
    title: isBackup ? 'Select Wordie Backup Archive' : 'Select Image File',
    ...(defaultPath !== undefined ? { defaultPath } : {}),
    filters: isBackup ? BACKUP_FILTERS : IMAGE_FILTERS,
    properties: ['openFile' as const],
  };
  const res =
    win !== null ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : (res.filePaths[0] ?? null);
}

export function createElectronFilePicker(
  getWindow: () => BrowserWindow | null,
  defaultBackupDir: string,
): FilePickerFn {
  return async (req) => {
    const win = getWindow();
    try {
      const filePath =
        req.mode === 'save-backup'
          ? await runSaveDialog(win, req.defaultPath ?? defaultBackupFile(defaultBackupDir))
          : await runOpenDialog(win, req.mode, req.defaultPath);
      return ok({ filePath });
    } catch (cause: unknown) {
      const message = cause instanceof Error ? cause.message : 'File dialog failed';
      log.error('File picker dialog failed', { action: req.mode, message, cause });
      return err({ code: 'FS_ARCHIVE_ERROR', action: MODE_ERROR_ACTION[req.mode], message });
    }
  };
}
