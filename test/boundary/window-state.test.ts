import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  WINDOW_STATE_FILENAME,
  attachWindowStatePersistence,
  loadWindowState,
  saveWindowState,
  type DisplayWorkArea,
  type TrackableWindow,
  type WindowBounds,
} from '../../src/main/boundary/fs-archive/window-state';

const PRIMARY_DISPLAY: DisplayWorkArea = { x: 0, y: 0, width: 1920, height: 1040 };

type WindowEvent = 'resize' | 'move' | 'maximize' | 'unmaximize' | 'close';

interface FakeWindowControl {
  win: TrackableWindow;
  emit(event: WindowEvent): void;
  setNormalBounds(bounds: WindowBounds): void;
  setMaximized(value: boolean): void;
  setMinimized(value: boolean): void;
  setDestroyed(value: boolean): void;
}

function createFakeWindow(initial: WindowBounds): FakeWindowControl {
  let normalBounds = initial;
  let maximized = false;
  let minimized = false;
  let destroyed = false;
  const listeners = new Map<WindowEvent, Set<() => void>>();

  const win: TrackableWindow = {
    isDestroyed: () => destroyed,
    isMaximized: () => maximized,
    isMinimized: () => minimized,
    getNormalBounds: () => normalBounds,
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return win;
    },
    off: (event, listener) => {
      listeners.get(event)?.delete(listener);
      return win;
    },
  };

  return {
    win,
    emit: (event) => {
      for (const fn of listeners.get(event) ?? []) {
        fn();
      }
    },
    setNormalBounds: (bounds) => {
      normalBounds = bounds;
    },
    setMaximized: (value) => {
      maximized = value;
    },
    setMinimized: (value) => {
      minimized = value;
    },
    setDestroyed: (value) => {
      destroyed = value;
    },
  };
}

describe('window-state boundary', () => {
  let tempDir: string;
  let statePath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'wordie-window-state-'));
    statePath = join(tempDir, WINDOW_STATE_FILENAME);
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('returns default dimensions when state file does not exist', () => {
    const state = loadWindowState(statePath, [PRIMARY_DISPLAY]);
    expect(state).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    });
  });

  it('falls back to defaults when state file is corrupt or fails schema validation', () => {
    writeFileSync(statePath, '{not valid json', 'utf8');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    });

    writeFileSync(statePath, JSON.stringify({ width: -100, height: 800 }), 'utf8');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    });
  });

  it('restores valid saved bounds and rounds fractional DPI coordinates', () => {
    saveWindowState(statePath, {
      x: 120.4,
      y: 80.6,
      width: 1440.2,
      height: 900.8,
      isMaximized: true,
    });

    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 120,
      y: 81,
      width: 1440,
      height: 901,
      isMaximized: true,
    });
  });

  it('clamps saved width and height to minimum window dimensions', () => {
    saveWindowState(statePath, {
      x: 50,
      y: 50,
      width: 400,
      height: 300,
      isMaximized: false,
    });

    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 50,
      y: 50,
      width: MIN_WINDOW_WIDTH,
      height: MIN_WINDOW_HEIGHT,
      isMaximized: false,
    });
  });

  it('drops saved coordinates when they fall off-screen on current displays', () => {
    saveWindowState(statePath, {
      x: 2400,
      y: 100,
      width: 1360,
      height: 860,
      isMaximized: false,
    });

    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      width: 1360,
      height: 860,
      isMaximized: false,
    });

    // Titlebar pushed far above the display top edge should also be recentered.
    saveWindowState(statePath, {
      x: 100,
      y: -300,
      width: 1360,
      height: 860,
      isMaximized: false,
    });
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      width: 1360,
      height: 860,
      isMaximized: false,
    });
  });

  it('debounces resize/move saves and flushes immediately on close', () => {
    vi.useFakeTimers();
    const fake = createFakeWindow({ x: 100, y: 100, width: 1200, height: 800 });
    const detach = attachWindowStatePersistence(fake.win, statePath, 200);

    fake.setNormalBounds({ x: 150, y: 120, width: 1400, height: 900 });
    fake.emit('resize');
    vi.advanceTimersByTime(100);
    // Not written yet before debounce elapses.
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY]).width).toBe(DEFAULT_WINDOW_WIDTH);

    fake.setNormalBounds({ x: 180, y: 140, width: 1500, height: 920 });
    fake.emit('move');
    vi.advanceTimersByTime(200);
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 180,
      y: 140,
      width: 1500,
      height: 920,
      isMaximized: false,
    });

    // Pending debounced move is flushed immediately when closing.
    fake.setNormalBounds({ x: 220, y: 160, width: 1600, height: 960 });
    fake.emit('resize');
    fake.emit('close');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 220,
      y: 160,
      width: 1600,
      height: 960,
      isMaximized: false,
    });

    detach();
  });

  it('persists normal bounds on maximize/unmaximize and ignores minimized bounds on close', () => {
    const fake = createFakeWindow({ x: 80, y: 60, width: 1300, height: 850 });
    const detach = attachWindowStatePersistence(fake.win, statePath, 200);

    fake.setMaximized(true);
    fake.emit('maximize');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 80,
      y: 60,
      width: 1300,
      height: 850,
      isMaximized: true,
    });

    fake.setMaximized(false);
    fake.emit('unmaximize');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY]).isMaximized).toBe(false);

    // Simulate OS reporting tiny bounds when minimized before closing from taskbar.
    fake.setMinimized(true);
    fake.setNormalBounds({ x: -32000, y: -32000, width: 160, height: 28 });
    fake.emit('close');
    expect(loadWindowState(statePath, [PRIMARY_DISPLAY])).toEqual({
      x: 80,
      y: 60,
      width: 1300,
      height: 850,
      isMaximized: false,
    });

    detach();
  });

  it('cancels pending timers and stops persisting after detach', () => {
    vi.useFakeTimers();
    const fake = createFakeWindow({ x: 100, y: 100, width: 1200, height: 800 });
    const detach = attachWindowStatePersistence(fake.win, statePath, 200);

    fake.setNormalBounds({ x: 300, y: 200, width: 1500, height: 900 });
    fake.emit('resize');
    detach();
    vi.advanceTimersByTime(500);

    expect(loadWindowState(statePath, [PRIMARY_DISPLAY]).width).toBe(DEFAULT_WINDOW_WIDTH);
  });
});
