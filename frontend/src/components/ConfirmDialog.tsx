import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, HelpCircle } from 'lucide-react';

export interface ConfirmOptions {
  title: string;
  /** Texto de apoyo. Admite saltos de línea. */
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" para acciones que borran o no se pueden deshacer. */
  tone?: 'default' | 'danger';
}

type Opener = (options: ConfirmOptions) => Promise<boolean>;

let opener: Opener | null = null;

/**
 * Reemplazo del confirm() del navegador.
 *
 *   if (!(await confirmDialog({ title: '¿Eliminar paciente?', tone: 'danger' }))) return;
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (!opener) {
    // El host todavía no está montado: caer al diálogo nativo antes que no preguntar.
    return Promise.resolve(window.confirm(options.title));
  }
  return opener(options);
}

interface DialogState {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

/** Montar una sola vez, cerca de la raíz de la app. */
export const ConfirmDialogHost: React.FC = () => {
  const [state, setState] = useState<DialogState | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    opener = (options) =>
      new Promise<boolean>((resolve) => {
        setState((current) => {
          current?.resolve(false);
          return { options, resolve };
        });
      });
    return () => {
      opener = null;
    };
  }, []);

  const close = useCallback(
    (value: boolean) => {
      state?.resolve(value);
      setState(null);
    },
    [state]
  );

  const isDanger = state?.options.tone === 'danger';

  useEffect(() => {
    if (!state) return;
    // En acciones destructivas el foco arranca en "Cancelar".
    (isDanger ? cancelRef : confirmRef).current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state, isDanger, close]);

  return (
    <AnimatePresence>
      {state && (
        <motion.div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          <div
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
            onClick={() => close(false)}
            aria-hidden="true"
          />
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            <div className="flex items-start gap-4">
              <div
                className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${
                  isDanger ? 'bg-red-50 text-red-600' : 'bg-primary-50 text-primary-600'
                }`}
              >
                {isDanger ? <AlertTriangle className="h-5 w-5" /> : <HelpCircle className="h-5 w-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="confirm-dialog-title" className="text-base font-semibold text-slate-900">
                  {state.options.title}
                </h2>
                {state.options.message && (
                  <div className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                    {state.options.message}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                ref={cancelRef}
                type="button"
                onClick={() => close(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
              >
                {state.options.cancelLabel ?? 'Cancelar'}
              </button>
              <button
                ref={confirmRef}
                type="button"
                onClick={() => close(true)}
                className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                  isDanger
                    ? 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-500'
                    : 'bg-primary-600 hover:bg-primary-700 focus-visible:ring-primary-500'
                }`}
              >
                {state.options.confirmLabel ?? 'Confirmar'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ConfirmDialogHost;
