import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from 'react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { pagosService } from '@/services';
import { DeudaTratamiento } from '@/types';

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
  const [monto, setMonto] = useState(0);
  const [medioPago, setMedioPago] = useState<'efectivo' | 'transferencia' | 'debito' | 'credito' | 'mercadopago' | 'otro'>('efectivo');
  const [fecha, setFecha] = useState(new Date().toISOString().split('T')[0]);
  const [notas, setNotas] = useState('');

  useEffect(() => {
    if (isOpen && tratamiento) {
      setMonto(tratamiento.saldo);
      setFecha(new Date().toISOString().split('T')[0]);
      setNotas('');
    }
  }, [isOpen, tratamiento]);

  const mutation = useMutation(
    () => pagosService.createPago({
      paciente_id: pacienteId,
      consulta_id: tratamiento?.consulta_id,
      monto,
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
        onClose();
      },
    }
  );

  if (!isOpen || !tratamiento) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[70]"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold">Registrar pago</h3>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
              <X className="h-5 w-5" />
            </button>
          </div>

          <p className="text-sm text-gray-600 mb-4">
            {tratamiento.tratamiento} · Saldo ${tratamiento.saldo.toLocaleString('es-AR')}
          </p>

          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (monto <= 0) {
                toast.error('Ingresá un monto mayor a 0');
                return;
              }
              if (monto > tratamiento.saldo + 0.01) {
                toast.error('El pago no puede superar el saldo');
                return;
              }
              mutation.mutate();
            }}
          >
            <div>
              <label className="text-sm font-medium text-gray-700">Monto abonado</label>
              <input
                type="number"
                min={0.01}
                step="0.01"
                max={tratamiento.saldo}
                value={monto}
                onChange={(e) => setMonto(Number(e.target.value))}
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
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Notas</label>
              <input
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-xl"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={onClose} className="flex-1 py-2 rounded-xl bg-gray-100">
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
