import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from 'react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { pagosService } from '@/services';
import { DeudaTratamiento } from '@/types';
import { confirmDialog } from '@/components/ConfirmDialog';
import { formatMontoAR, formatPesos, parseMontoAR } from '@/utils/dinero';
import { mensajeDeError } from '@/utils/errores';
import { hoyLocalISO } from '@/utils/fechas';

/**
 * Muestra el error de un pedido a la API una sola vez. El interceptor de services/api.ts
 * ya avisa por 401, 403 con objeto, 5xx, tiempo agotado y falta de red: acá va solo el resto.
 */
export const avisarError = (error: any, generico: string) => {
  const status = error?.response?.status;
  if (error?.isAxiosError && !status) return;
  if (status === 401 || status >= 500) return;
  const detail = error?.response?.data?.detail;
  if (status === 403 && detail && typeof detail === 'object') return;
  toast.error(mensajeDeError(error, generico));
};

/** Lee un monto escrito a mano, redondeado a centavos. Devuelve null si está vacío o no se entiende. */
export const leerMonto = (texto: string): number | null => {
  const monto = parseMontoAR(texto);
  return monto === null ? null : Math.round(monto * 100) / 100;
};

interface InputMontoProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'type'> {
  value: string;
  onValueChange: (texto: string) => void;
}

/**
 * Campo de monto en formato argentino. Guarda el texto tal como se escribe y recién le pone
 * los puntos al salir del campo: reformatear en cada tecla movía el cursor y perdía la coma.
 */
export const InputMonto: React.FC<InputMontoProps> = ({ value, onValueChange, ...rest }) => (
  <input
    {...rest}
    type="text"
    inputMode="decimal"
    autoComplete="off"
    value={value}
    onChange={(e) => onValueChange(e.target.value.replace(/[^\d.,]/g, ''))}
    onBlur={() => {
      const monto = leerMonto(value);
      if (monto !== null) onValueChange(formatMontoAR(monto));
    }}
  />
);

/**
 * Cierre de un modal con formulario: si hay cambios pregunta antes de descartarlos.
 * Devuelve la función para la X, el fondo y "Cancelar", y maneja la tecla Escape.
 */
export const useCierreSeguro = (
  abierto: boolean,
  hayCambios: () => boolean,
  cerrar: () => void,
  guardando = false
) => {
  const preguntando = useRef(false);

  const intentarCerrar = async () => {
    if (guardando || preguntando.current) return;
    if (hayCambios()) {
      preguntando.current = true;
      const descartar = await confirmDialog({
        title: '¿Descartar los cambios?',
        message: 'Lo que cargaste no se guardó y se va a perder.',
        confirmLabel: 'Descartar',
        cancelLabel: 'Seguir editando',
        tone: 'danger',
      });
      preguntando.current = false;
      if (!descartar) return;
    }
    cerrar();
  };

  const ultimoCierre = useRef(intentarCerrar);
  ultimoCierre.current = intentarCerrar;

  useEffect(() => {
    if (!abierto) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Si el Escape ya lo usó el diálogo de confirmación, no volver a preguntar.
      if (event.key === 'Escape' && !event.defaultPrevented) ultimoCierre.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [abierto]);

  return intentarCerrar;
};

interface RegistrarPagoModalProps {
  isOpen: boolean;
  onClose: () => void;
  pacienteId: number;
  tratamiento?: DeudaTratamiento | null;
}

const RegistrarPagoModal: React.FC<RegistrarPagoModalProps> = ({
  isOpen,
  onClose,
  pacienteId,
  tratamiento,
}) => {
  const queryClient = useQueryClient();
  const [monto, setMonto] = useState('');
  const [medioPago, setMedioPago] = useState<'efectivo' | 'transferencia' | 'debito' | 'credito' | 'mercadopago' | 'otro'>('efectivo');
  const [fecha, setFecha] = useState(hoyLocalISO);
  const [notas, setNotas] = useState('');
  const hayCambios = useRef(false);

  useEffect(() => {
    if (isOpen && tratamiento) {
      setMonto(formatMontoAR(tratamiento.saldo));
      setFecha(hoyLocalISO());
      setNotas('');
      hayCambios.current = false;
    }
  }, [isOpen, tratamiento]);

  const mutation = useMutation(
    (montoPagado: number) => pagosService.createPago({
      paciente_id: pacienteId,
      consulta_id: tratamiento?.consulta_id,
      monto: montoPagado,
      medio_pago: medioPago,
      fecha,
      notas: notas.trim() || undefined,
    }),
    {
      onSuccess: () => {
        toast.success('Pago registrado');
        queryClient.invalidateQueries(['patient-consultas', pacienteId]);
        queryClient.invalidateQueries(['deuda-resumen', pacienteId]);
        queryClient.invalidateQueries('deuda-resumen');
        queryClient.invalidateQueries('consultas');
        queryClient.invalidateQueries('consultas-financial');
        queryClient.invalidateQueries('analytics-resumen');
        queryClient.invalidateQueries('analytics-kpis');
        onClose();
      },
      onError: (error: any) => avisarError(error, 'No pudimos registrar el pago. Probá de nuevo.'),
    }
  );

  const intentarCerrar = useCierreSeguro(
    isOpen && !!tratamiento,
    () => hayCambios.current,
    onClose,
    mutation.isLoading
  );

  if (!isOpen || !tratamiento) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[70]"
        onClick={intentarCerrar}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="bg-white rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold">Registrar pago</h3>
            <button
              type="button"
              onClick={intentarCerrar}
              className="p-2 hover:bg-gray-100 rounded-lg"
              aria-label="Cerrar"
              title="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <p className="text-sm text-gray-600 mb-4">
            {tratamiento.tratamiento} · Saldo {formatPesos(tratamiento.saldo)}
          </p>

          <form
            className="space-y-3"
            onChange={() => {
              hayCambios.current = true;
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (mutation.isLoading) return;
              const montoPagado = leerMonto(monto);
              if (montoPagado === null || montoPagado <= 0) {
                toast.error('Ingresá un monto mayor a 0');
                return;
              }
              if (montoPagado > tratamiento.saldo + 0.01) {
                toast.error('El pago no puede superar el saldo');
                return;
              }
              mutation.mutate(montoPagado);
            }}
          >
            <div>
              <label htmlFor="pago-monto" className="text-sm font-medium text-gray-700">Monto abonado ($)</label>
              <InputMonto
                id="pago-monto"
                value={monto}
                onValueChange={setMonto}
                required
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Medio de pago</label>
              <select
                value={medioPago}
                onChange={(e) => setMedioPago(e.target.value as typeof medioPago)}
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              >
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="debito">Débito</option>
                <option value="credito">Crédito</option>
                <option value="mercadopago">Mercado Pago</option>
                <option value="otro">Otro</option>
              </select>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Fecha</label>
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                required
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Notas</label>
              <input
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                maxLength={500}
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={intentarCerrar} className="flex-1 py-2 rounded-xl bg-gray-100">
                Cancelar
              </button>
              <button
                type="submit"
                disabled={mutation.isLoading}
                className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-50"
              >
                {mutation.isLoading ? 'Guardando...' : 'Registrar'}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default RegistrarPagoModal;
