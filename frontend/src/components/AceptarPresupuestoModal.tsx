import React, { useState } from 'react';
import { useMutation, useQueryClient } from 'react-query';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { presupuestosService } from '@/services';
import { mostrarErrorDeApi } from '@/services/pacientes';
import { Presupuesto } from '@/types';
import { formatPesos, parseMontoAR } from '@/utils/dinero';

interface AceptarPresupuestoModalProps {
  presupuesto: Presupuesto;
  onClose: () => void;
}

/** Montar solo mientras se está aceptando un presupuesto: así arranca siempre vacío. */
const AceptarPresupuestoModal: React.FC<AceptarPresupuestoModalProps> = ({ presupuesto, onClose }) => {
  const queryClient = useQueryClient();
  const [sena, setSena] = useState('');
  const [medioPago, setMedioPago] = useState('efectivo');

  const total = Number(presupuesto.total || 0);
  // Vacío es "no abonó nada"; un texto que no se entiende queda en null y no se puede confirmar.
  const monto = sena.trim() === '' ? 0 : parseMontoAR(sena);
  let problema: string | null = null;
  if (monto === null || monto < 0) problema = 'Ingresá un monto válido, por ejemplo 10.000';
  else if (monto > total + 0.009) problema = 'La seña no puede superar el total del presupuesto';

  const mutation = useMutation(
    (montoAbonado: number) =>
      presupuestosService.aceptarPresupuesto(presupuesto.id, {
        monto_abonado: montoAbonado,
        medio_pago: medioPago,
      }),
    {
      onSuccess: () => {
        toast.success('Presupuesto aceptado y prestación creada');
        queryClient.invalidateQueries('patient-presupuestos');
        queryClient.invalidateQueries('presupuestos-recientes');
        queryClient.invalidateQueries('patient-consultas');
        queryClient.invalidateQueries('consultas');
        queryClient.invalidateQueries('deuda-resumen');
        onClose();
      },
      onError: (error) => mostrarErrorDeApi(error, 'No se pudo aceptar el presupuesto'),
    }
  );

  const handleClose = () => {
    if (!mutation.isLoading) onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mutation.isLoading) return;
    if (problema || monto === null) {
      toast.error(problema ?? 'Ingresá un monto válido');
      return;
    }
    mutation.mutate(monto);
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[70]"
      onClick={handleClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="aceptar-presupuesto-titulo"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 id="aceptar-presupuesto-titulo" className="text-lg font-bold">Aceptar presupuesto</h3>
          <button
            type="button"
            onClick={handleClose}
            disabled={mutation.isLoading}
            aria-label="Cerrar"
            className="p-2 hover:bg-gray-100 rounded-lg disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-gray-600 mb-4">
          {presupuesto.titulo} · Total {formatPesos(total)}
        </p>

        <form className="space-y-3" onSubmit={handleSubmit}>
          <div>
            <label htmlFor="aceptar-presupuesto-sena" className="text-sm font-medium text-gray-700">
              Seña o monto abonado
            </label>
            <input
              id="aceptar-presupuesto-sena"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              value={sena}
              onChange={(e) => setSena(e.target.value)}
              placeholder="0"
              aria-describedby="aceptar-presupuesto-ayuda"
              className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
            />
            <p
              id="aceptar-presupuesto-ayuda"
              className={`text-xs mt-1 ${problema ? 'text-red-600 font-medium' : 'text-gray-500'}`}
            >
              {problema ??
                (monto
                  ? `Se registra un pago de ${formatPesos(monto)}. Queda un saldo de ${formatPesos(Math.max(0, total - monto))}.`
                  : 'Dejalo vacío si todavía no abonó nada.')}
            </p>
          </div>
          <div>
            <label htmlFor="aceptar-presupuesto-medio" className="text-sm font-medium text-gray-700">
              Medio de pago
            </label>
            <select
              id="aceptar-presupuesto-medio"
              value={medioPago}
              onChange={(e) => setMedioPago(e.target.value)}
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
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={mutation.isLoading}
              className="flex-1 py-2 rounded-xl bg-gray-100 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={mutation.isLoading}
              className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-50"
            >
              {mutation.isLoading ? 'Guardando...' : 'Aceptar presupuesto'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};

export default AceptarPresupuestoModal;
