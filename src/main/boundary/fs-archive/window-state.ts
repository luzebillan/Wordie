import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { createLogger } from '../../../shared/logger/index';

const logger = createLogger('window-state');

export const WINDOW_STATE_FILENAME = 'window-state.json';
export const DEFAULT_WINDOW_WIDTH = 1200;
export const DEFAULT_WINDOW_HEIGHT = 800;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 640;

const SAVE_DEBOUNCE_MS = 250;
const MIN_VISIBLE_EDGE_PX = 100;
const TITLEBAR_TOP_TOLERANCE_PX = 20;
const TITLEBAR_BOTTOM_MARGIN_PX = 40;

export interface DisplayWorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowState {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly isMaximized: boolean;
}

export interface TrackableWindow {
  isDestroyed(): boolean;
  isMaximized(): boolean;
  isMinimized(): boolean;
  getNormalBounds(): WindowBounds;
  on(event: 'resize' | 'move' | 'maximize' | 'unmaximize' | 'close', listener: () => void): unknown;
  off(
    event: 'resize' | 'move' | 'maximize' | 'unmaximize' | 'close',
    listener: () => void,
  ): unknown;
}

const persistedWindowStateSchema = z.object({
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  isMaximized: z.boolean(),
});

function defaultWindowState(): WindowState {
  return {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  };
}

function isRectVisibleInArea(rect: WindowBounds, area: DisplayWorkArea): boolean {
  const overlapX = Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x);
  const overlapY = Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y);
  const minX = Math.min(MIN_VISIBLE_EDGE_PX, rect.width, area.width);
  const minY = Math.min(MIN_VISIBLE_EDGE_PX, rect.height, area.height);
  const titlebarReachable =
    rect.y >= area.y - TITLEBAR_TOP_TOLERANCE_PX &&
    rect.y < area.y + area.height - TITLEBAR_BOTTOM_MARGIN_PX;
  return overlapX >= minX && overlapY >= minY && titlebarReachable;
}

export function loadWindowState(
  filePath: string,
  workAreas: readonly DisplayWorkArea[],
): WindowState {
  if (!existsSync(filePath)) return defaultWindowState();
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const validated = persistedWindowStateSchema.safeParse(parsed);
    if (!validated.success) {
      logger.warn('Ignoring invalid window state file', {
        filePath,
        issues: validated.error.issues.length,
      });
      return defaultWindowState();
    }
    const width = Math.max(MIN_WINDOW_WIDTH, Math.round(validated.data.width));
    const height = Math.max(MIN_WINDOW_HEIGHT, Math.round(validated.data.height));
    const { x, y, isMaximized } = validated.data;
    if (x !== undefined && y !== undefined) {
      const rx = Math.round(x);
      const ry = Math.round(y);
      const visible = workAreas.some((area) =>
        isRectVisibleInArea({ x: rx, y: ry, width, height }, area),
      );
      if (visible) {
        return { x: rx, y: ry, width, height, isMaximized };
      }
    }
    return { width, height, isMaximized };
  } catch (err) {
    logger.warn('Failed to load window state; falling back to defaults', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
    return defaultWindowState();
  }
}

export function saveWindowState(filePath: string, state: WindowState): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state), 'utf8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    logger.warn('Failed to save window state', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function attachWindowStatePersistence(
  win: TrackableWindow,
  filePath: string,
  debounceMs = SAVE_DEBOUNCE_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastKnownNormalBounds: WindowBounds | null = null;

  const captureNormalBounds = (): WindowBounds | null => {
    if (win.isDestroyed()) return null;
    if (!win.isMinimized()) {
      const bounds = win.getNormalBounds();
      if (bounds.width >= MIN_WINDOW_WIDTH && bounds.height >= MIN_WINDOW_HEIGHT) {
        lastKnownNormalBounds = bounds;
      }
    }
    return lastKnownNormalBounds;
  };

  const clearPendingTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const persistNow = (): void => {
    clearPendingTimer();
    if (win.isDestroyed()) return;
    const bounds = captureNormalBounds();
    if (bounds === null) return;
    saveWindowState(filePath, {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width)),
      height: Math.max(MIN_WINDOW_HEIGHT, Math.round(bounds.height)),
      isMaximized: win.isMaximized(),
    });
  };

  const scheduleSave = (): void => {
    clearPendingTimer();
    timer = setTimeout(() => {
      timer = null;
      persistNow();
    }, debounceMs);
  };

  captureNormalBounds();

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('maximize', persistNow);
  win.on('unmaximize', persistNow);
  win.on('close', persistNow);

  return () => {
    clearPendingTimer();
    if (win.isDestroyed()) return;
    win.off('resize', scheduleSave);
    win.off('move', scheduleSave);
    win.off('maximize', persistNow);
    win.off('unmaximize', persistNow);
    win.off('close', persistNow);
  };
}
