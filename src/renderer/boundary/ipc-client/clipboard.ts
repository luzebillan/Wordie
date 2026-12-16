import { createLogger } from '../../../shared/logger/index';

type LegacyCopyDoc = Readonly<{
  body: HTMLElement;
  createElement: (tag: 'textarea') => HTMLTextAreaElement;
  execCommand?: (cmd: string) => boolean;
}>;

type ClipboardHost = Readonly<{
  navigator?: Readonly<{
    clipboard?: Readonly<{
      writeText?: (data: string) => Promise<void>;
    }>;
  }>;
  document?: LegacyCopyDoc;
}>;

const logger = createLogger('renderer/clipboard');

function copyViaTextarea(doc: LegacyCopyDoc, text: string): boolean {
  if (doc.execCommand === undefined) return false;
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  doc.body.appendChild(area);
  try {
    area.focus();
    area.select();
    return doc.execCommand('copy');
  } catch (cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    logger.warn('Fallback textarea copy failed', { detail });
    return false;
  } finally {
    area.remove();
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const host = globalThis as unknown as ClipboardHost;
  const clipboard = host.navigator?.clipboard;
  if (clipboard?.writeText !== undefined) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch (cause: unknown) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      logger.warn('Async clipboard write failed; falling back to textarea copy', { detail });
    }
  }
  if (host.document !== undefined) return copyViaTextarea(host.document, text);
  return false;
}
