import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { DailyWordsForm } from '../../src/renderer/new-cards/DailyWordsForm';
import { NewCardDraftsProvider } from '../../src/renderer/new-cards/draftStore';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';

type CallRecord = { channel: ipc.IpcChannel; payload: unknown };

function createDailyWordHarness() {
  const calls: CallRecord[] = [];
  const state = {
    pickedImagePath: 'C:\\photos\\mug.png' as string | null,
    droppedPaths: new Map<string, string>(),
    uploadedFilename: 'dw-uploaded.webp',
  };

  const handlers: Partial<Record<ipc.IpcChannel, (payload: unknown) => Result<unknown>>> = {
    'pick-file': () => ok({ filePath: state.pickedImagePath }),
    'upload-local-image': () => ok({ imageFilename: state.uploadedFilename }),
  };

  const noop = () => () => undefined;
  const client: IpcClient = {
    invoke: (channel, ...args) => {
      calls.push({ channel, payload: args[0] });
      const res =
        handlers[channel]?.(args[0]) ??
        err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
      return Promise.resolve(res as Result<ipc.IpcChannelMap[typeof channel]['res']>);
    },
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: noop,
    getPathForFile: (file) => state.droppedPaths.get(file.name) ?? '',
  };

  render(
    <NewCardDraftsProvider>
      <DailyWordsForm
        client={client}
        submitSignal={0}
        clearSignal={0}
        onQueryChange={() => undefined}
        onReportResult={() => undefined}
        onNotify={() => undefined}
        onRefreshStats={() => Promise.resolve()}
      />
    </NewCardDraftsProvider>,
  );

  return { calls, state };
}

const payloadsFor = (calls: readonly CallRecord[], channel: ipc.IpcChannel) =>
  calls.filter((call) => call.channel === channel).map((call) => call.payload);

afterEach(cleanup);

it('uploads a local image immediately via Browse... and ignores cancelled pick-file', async () => {
  const h = createDailyWordHarness();

  h.state.pickedImagePath = null;
  fireEvent.click(screen.getByRole('button', { name: 'Browse local image' }));
  await waitFor(() => {
    expect(payloadsFor(h.calls, 'pick-file')).toEqual([{ mode: 'open-image' }]);
  });
  expect(payloadsFor(h.calls, 'upload-local-image')).toHaveLength(0);

  h.state.pickedImagePath = 'C:\\photos\\mug.png';
  fireEvent.click(screen.getByRole('button', { name: 'Browse local image' }));
  const img = await screen.findByTestId('daily-word-image');
  expect(img.textContent).toContain('dw-uploaded.webp');
  expect(payloadsFor(h.calls, 'upload-local-image')).toEqual([
    { sourcePath: 'C:\\photos\\mug.png' },
  ]);
});

it('supports drag-and-drop image upload and rejects unsupported dropped files', async () => {
  const h = createDailyWordHarness();
  const dropzone = screen.getByTestId('daily-word-image-dropzone');

  const invalidFile = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  h.state.droppedPaths.set('notes.txt', 'C:\\docs\\notes.txt');
  fireEvent.drop(dropzone, { dataTransfer: { files: [invalidFile] } });
  expect(screen.getByRole('alert').textContent).toContain('Drop a PNG, JPEG, or WebP image file.');
  expect(payloadsFor(h.calls, 'upload-local-image')).toHaveLength(0);

  const validFile = new File(['img'], 'kettle.webp', { type: 'image/webp' });
  h.state.droppedPaths.set('kettle.webp', 'C:\\photos\\kettle.webp');
  h.state.uploadedFilename = 'dw-kettle.webp';
  fireEvent.drop(dropzone, { dataTransfer: { files: [validFile] } });

  const img = await screen.findByTestId('daily-word-image');
  expect(img.textContent).toContain('dw-kettle.webp');
  expect(payloadsFor(h.calls, 'upload-local-image')).toEqual([
    { sourcePath: 'C:\\photos\\kettle.webp' },
  ]);
  expect(screen.queryByRole('alert')).toBeNull();

  const secondFile = new File(['img2'], 'teapot.png', { type: 'image/png' });
  h.state.droppedPaths.set('teapot.png', 'C:\\photos\\teapot.png');
  h.state.uploadedFilename = 'dw-teapot.png';
  fireEvent.drop(screen.getByLabelText('Local image path'), {
    dataTransfer: { files: [secondFile] },
  });
  await waitFor(() => {
    expect(screen.getByTestId('daily-word-image').textContent).toContain('dw-teapot.png');
  });
  expect(payloadsFor(h.calls, 'upload-local-image')).toEqual([
    { sourcePath: 'C:\\photos\\kettle.webp' },
    { sourcePath: 'C:\\photos\\teapot.png' },
  ]);
});
