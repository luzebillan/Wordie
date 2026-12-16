import { Copy } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { copyTextToClipboard } from '../boundary/ipc-client/clipboard';

export function CopyDraft({ text }: Readonly<{ text: string }>): ReactElement {
  const [status, setStatus] = useState('Copy');
  const copy = async () => {
    const copied = await copyTextToClipboard(text);
    setStatus(copied ? 'Copied' : 'Copy failed — retry');
  };
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
      onClick={() => void copy()}
    >
      <Copy aria-hidden="true" className="size-3.5" />
      <span aria-live="polite">{status}</span>
    </button>
  );
}
