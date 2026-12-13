import { Save, Sparkles, X } from 'lucide-react';
import { useEffect, type ReactElement } from 'react';
import { REGISTER_STYLES } from '../library/cardEditModel';
import {
  MODAL_BACKDROP_CLS,
  MODAL_CLOSE_BTN_CLS,
  MODAL_HEADER_CLS,
  MODAL_ICON_BADGE_CLS,
  MODAL_PRIMARY_BTN_CLS,
  MODAL_SURFACE_CLS,
} from '../library/modalStyles';
import { useBackdropDismiss } from '../library/useBackdropDismiss';
import { useNewCardModalForm, type NewCardModalProps } from '../library/useNewCardModalForm';
import {
  AiAssistButton,
  FORM_ALERT_CLS,
  FORM_INPUT_CLS,
  FORM_TEXTAREA_CLS,
  FormField,
  SelectField,
} from '../new-cards/formHelpers';

type FormModel = ReturnType<typeof useNewCardModalForm>;

function BackFields({ f }: Readonly<{ f: FormModel }>): ReactElement {
  return (
    <>
      <FormField label="Definition">
        <textarea
          rows={3}
          className={FORM_TEXTAREA_CLS}
          placeholder="AI explanation or your own definition"
          value={f.values.definition}
          onChange={f.onText('definition')}
        />
      </FormField>
      <FormField label="Nuance (optional)">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Tone, register, or usage nuance"
          value={f.values.nuance}
          onChange={f.onText('nuance')}
        />
      </FormField>
      <FormField label="Examples (one per line)">
        <textarea
          rows={2}
          className={FORM_TEXTAREA_CLS}
          placeholder="One example sentence per line"
          value={f.values.examplesText}
          onChange={f.onText('examplesText')}
        />
      </FormField>
    </>
  );
}

function NewCardForm({ f }: Readonly<{ f: FormModel }>): ReactElement {
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        void f.onSubmit(e);
      }}
    >
      <FormField label="Expression">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Enter target word or phrase"
          value={f.values.expression}
          onChange={f.onText('expression')}
        />
      </FormField>
      <FormField label="Context (optional)">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Enter context or sentence"
          value={f.values.context}
          onChange={f.onText('context')}
        />
      </FormField>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.values.expression.trim().length === 0 || f.busy !== null}
          idleLabel="AI Fill"
          busyLabel="Generating..."
          onClick={() => {
            void f.onAiFill();
          }}
        />
        <div className="min-w-[180px] flex-1 max-w-xs">
          <SelectField
            label="Register style"
            value={f.values.style}
            options={REGISTER_STYLES.map((item) => ({ value: item, label: item }))}
            onChange={f.onStyle}
          />
        </div>
      </div>
      <BackFields f={f} />
      <div className="flex justify-end pt-3 border-t border-gray-100 dark:border-gray-800/80">
        <button type="submit" className={MODAL_PRIMARY_BTN_CLS} disabled={f.busy !== null}>
          <Save className="w-4 h-4" aria-hidden="true" />
          {f.busy === 'save' ? 'Saving...' : 'Save Card'}
        </button>
      </div>
    </form>
  );
}

export function NewCardModal(props: NewCardModalProps): ReactElement {
  const f = useNewCardModalForm(props);
  const { onClose } = props;
  const backdropHandlers = useBackdropDismiss(onClose, !f.isDirty && f.busy === null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className={MODAL_BACKDROP_CLS}
      role="dialog"
      aria-modal="true"
      aria-label="New expression card"
      {...backdropHandlers}
    >
      <div className={MODAL_SURFACE_CLS}>
        <header className={MODAL_HEADER_CLS}>
          <div className="flex items-center gap-3 min-w-0">
            <div className={MODAL_ICON_BADGE_CLS}>
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="text-base font-bold text-gray-900 dark:text-white m-0 truncate">
              New Useful Expression
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            title="Close (Esc)"
            onClick={onClose}
            className={MODAL_CLOSE_BTN_CLS}
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {f.formError !== null ? (
            <div className={FORM_ALERT_CLS} role="alert">
              {f.formError}
            </div>
          ) : null}
          <NewCardForm f={f} />
        </div>
      </div>
    </div>
  );
}
