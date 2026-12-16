import { Fragment, useId, type ReactElement } from 'react';
import { CopyDraft } from './CopyDraft';
import { categories, essentialRanges, type Essentials, type Note } from './essentialRanges';

function jump(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const group = target.closest('details');
  if (group) group.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

type LinkProps = Readonly<{ prefix: string; note: Note }>;
const focus = ' focus:ring-2 focus:ring-offset-2 focus:ring-current focus:outline-none scroll-my-4';
function Highlight({ prefix, note, text }: LinkProps & { text: string }): ReactElement {
  const suffix = prefix + note.label;
  return (
    <button
      type="button"
      id={'mark' + suffix}
      aria-label={note.label + ' ' + note.category + ' — ' + note.anchor}
      aria-controls={'note' + suffix}
      onClick={() => {
        jump('note' + suffix);
      }}
      data-label={note.label}
      className={
        categories[note.category].color +
        ' inline rounded px-0.5 text-left whitespace-pre-wrap [overflow-wrap:anywhere] [font-size:inherit] [line-height:inherit] cursor-pointer after:content-[attr(data-label)] after:ml-0.5 after:text-[0.65rem] after:font-bold after:align-super' +
        focus
      }
    >
      {text}
    </button>
  );
}

function Explanation({ note, prefix }: LinkProps): ReactElement {
  const suffix = prefix + note.label;
  const linked = note.start >= 0;
  return (
    <li className="py-3">
      <button
        type="button"
        id={'note' + suffix}
        disabled={!linked}
        aria-controls={linked ? 'mark' + suffix : undefined}
        className={
          'flex items-baseline gap-2 text-left text-sm rounded enabled:cursor-pointer enabled:hover:underline' +
          focus
        }
        onClick={() => {
          jump('mark' + suffix);
        }}
      >
        <span
          className={
            'shrink-0 rounded px-1.5 py-0.5 text-xs font-bold ' + categories[note.category].color
          }
        >
          {note.label}
        </span>
        <span className="[overflow-wrap:anywhere]">
          {note.original === note.anchor ? (
            note.original
          ) : (
            <>
              <del className="text-gray-500 dark:text-gray-400">{note.original}</del> →{' '}
              <strong>{note.anchor}</strong>
            </>
          )}
        </span>
      </button>
      <p className="mt-1.5 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
        {note.explanation}
      </p>
      {linked ? null : (
        <p className="mt-1 text-xs text-gray-500">
          Could not locate this passage in the corrected text.
        </p>
      )}
    </li>
  );
}

export function EssentialsFeedback({ result }: Readonly<{ result: Essentials }>): ReactElement {
  const prefix = useId();
  const { notes, ranges } = essentialRanges(result);
  const text = result.correctedText;
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]" data-testid="essentials-result">
      <section className="space-y-3 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 bg-white dark:bg-[#1f2028]">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Corrected draft</h2>
          <CopyDraft key={text} text={text} />
        </div>
        <p
          data-testid="corrected-text"
          className="whitespace-pre-wrap leading-8 text-gray-900 dark:text-gray-100"
        >
          {ranges.map(({ start, end, notes: matches }, i) => (
            <Fragment key={start}>
              {text.slice(ranges[i - 1]?.end ?? 0, start)}
              {matches.map((note, j) => (
                <Highlight
                  key={note.id}
                  note={note}
                  prefix={prefix}
                  text={j === 0 ? text.slice(start, end) : ''}
                />
              ))}
            </Fragment>
          ))}
          {text.slice(ranges.at(-1)?.end ?? 0)}
        </p>
      </section>
      {notes.length === 0 ? (
        <p className="text-sm text-gray-500">
          No tense, reference, article or collocation issues to explain.
        </p>
      ) : null}
      {Object.entries(categories).map(([name, { color, letter }]) => {
        const items = notes.filter((n) => n.category === name);
        if (!items.length) return null;
        return (
          <details
            open
            key={name + text}
            className="rounded-xl border border-gray-200 dark:border-gray-700 px-4"
          >
            <summary className="cursor-pointer py-3 text-sm font-semibold">
              <span className={'mr-2 rounded px-1.5 py-0.5 ' + color}>{letter}</span>
              {name} ({items.length})
            </summary>
            <ol className="list-none divide-y divide-gray-100 dark:divide-gray-800">
              {items.map((note) => (
                <Explanation key={note.id} note={note} prefix={prefix} />
              ))}
            </ol>
          </details>
        );
      })}
    </div>
  );
}
