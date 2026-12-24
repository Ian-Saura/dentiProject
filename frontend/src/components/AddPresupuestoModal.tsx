import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { presupuestosService } from '@/services';
import { useAuth } from '@/contexts/AuthContext';
import { CategoriaPresupuestoItem, Presupuesto, PresupuestoItemCreate } from '@/types';

interface AddPresupuestoModalProps {
  isOpen: boolean;
  onClose: () => void;
  pacienteId: number;
  editingPresupuesto?: Presupuesto | null;
}

const CATEGORIAS: { value: CategoriaPresupuestoItem; label: string }[] = [
  { value: 'prestacion', label: 'Prestación' },
  { value: 'material', label: 'Materiales' },
  { value: 'mano_obra', label: 'Mano de obra' },
  { value: 'laboratorio', label: 'Laboratorio' },
  { value: 'otro', label: 'Otros' },
];

const emptyItem = (): PresupuestoItemCreate => ({
  categoria: 'prestacion',
  descripcion: '',
  cantidad: 1,
  precio_unitario: 0,
});

const AddPresupuestoModal: React.FC<AddPresupuestoModalProps> = ({
  isOpen,
  onClose,
  pacienteId,
  editingPresupuesto,
}) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const defaultNombre = [user?.nombre, user?.apellido].filter(Boolean).join(' ');
  const [titulo, setTitulo] = useState('');
  const [diasValidez, setDiasValidez] = useState(15);
  const [observaciones, setObservaciones] = useState('');
  const [nombreProfesional, setNombreProfesional] = useState('');
  const [matriculaProfesional, setMatriculaProfesional] = useState('');
  const [items, setItems] = useState<PresupuestoItemCreate[]>([emptyItem()]);
  const [suggestQuery, setSuggestQuery] = useState('');

  const { data: ultimosPresupuestos = [] } = useQuery(
    'presupuestos-recientes',
    () => presupuestosService.getPresupuestos({ limit: 5 }),
    { enabled: isOpen && !editingPresupuesto }
  );

  useEffect(() => {
    if (!isOpen) return;
    if (editingPresupuesto) {
      setTitulo(editingPresupuesto.titulo);
      setDiasValidez(editingPresupuesto.dias_validez);
      setObservaciones(editingPresupuesto.observaciones || '');
      setNombreProfesional(editingPresupuesto.nombre_profesional || defaultNombre);
      setMatriculaProfesional(editingPresupuesto.matricula_profesional || '');
      setItems(
        editingPresupuesto.items.map((item) => ({
          categoria: (item.categoria as CategoriaPresupuestoItem) || 'otro',
          descripcion: item.descripcion,
          cantidad: Number(item.cantidad),
          precio_unitario: Number(item.precio_unitario),
        }))
      );
      return;
    }
    setTitulo('');
    setDiasValidez(15);
    setObservaciones('');
    setNombreProfesional(defaultNombre);
    setMatriculaProfesional('');
    setItems([emptyItem()]);
  }, [isOpen, editingPresupuesto, defaultNombre]);

  useEffect(() => {
    if (!isOpen || editingPresupuesto || !ultimosPresupuestos.length) return;
    const ultimo = ultimosPresupuestos.find((p) => p.nombre_profesional || p.matricula_profesional);
    if (!ultimo) return;
    setNombreProfesional((prev) => prev || ultimo.nombre_profesional || defaultNombre);
    setMatriculaProfesional((prev) => prev || ultimo.matricula_profesional || '');
  }, [isOpen, editingPresupuesto, ultimosPresupuestos, defaultNombre]);

  const { data: sugerencias = [] } = useQuery(
    ['presupuesto-sugerencias', suggestQuery],
    () => presupuestosService.getSugerencias(suggestQuery || undefined),
    { enabled: isOpen }
  );

  const total = useMemo(
    () => items.reduce((sum, item) => sum + Number(item.cantidad || 0) * Number(item.precio_unitario || 0), 0),
    [items]
  );

  const saveMutation = useMutation(
    async () => {
      const payload = {
        paciente_id: pacienteId,
        titulo: titulo.trim(),
        dias_validez: diasValidez,
        observaciones: observaciones.trim() || undefined,
        nombre_profesional: nombreProfesional.trim() || undefined,
        matricula_profesional: matriculaProfesional.trim() || undefined,
        items: items
          .filter((item) => item.descripcion.trim())
          .map((item) => ({
            ...item,
            cantidad: Number(item.cantidad),
            precio_unitario: Number(item.precio_unitario),
          })),
      };
      if (editingPresupuesto) {
        return presupuestosService.updatePresupuesto(editingPresupuesto.id, payload);
      }
      return presupuestosService.createPresupuesto(payload);
    },
    {
      onSuccess: () => {
        toast.success(editingPresupuesto ? 'Presupuesto actualizado' : 'Presupuesto creado');
        queryClient.invalidateQueries(['patient-presupuestos', pacienteId]);
        queryClient.invalidateQueries('presupuestos-recientes');
        onClose();
      },
    }
  );

  const updateItem = (index: number, patch: Partial<PresupuestoItemCreate>) => {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const applySuggestion = (index: number, descripcion: string) => {
    const match = sugerencias.find((s) => s.descripcion === descripcion);
    updateItem(index, {
      descripcion,
      categoria: (match?.categoria as CategoriaPresupuestoItem) || items[index].categoria,
      precio_unitario: match?.precio_unitario ?? items[index].precio_unitario,
    });
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[70]"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0, y: 16 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between p-5 border-b">
            <h3 className="text-xl font-bold text-gray-900">
              {editingPresupuesto ? 'Editar presupuesto' : 'Nuevo presupuesto'}
            </h3>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100">
              <X className="h-5 w-5" />
            </button>
          </div>

          <form
            className="p-5 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!titulo.trim()) {
                toast.error('Ingresá el nombre del tratamiento');
                return;
              }
              if (!items.some((item) => item.descripcion.trim())) {
                toast.error('Agregá al menos un ítem');
                return;
              }
              saveMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-1">Tratamiento *</label>
                <input
                  value={titulo}
                  onChange={(e) => setTitulo(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-teal-500"
                  placeholder="Ej. Corona sobre implante"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Días de validez *</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={diasValidez}
                  onChange={(e) => setDiasValidez(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 bg-teal-50 rounded-xl border border-teal-100">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nombre en el PDF</label>
                <input
                  value={nombreProfesional}
                  onChange={(e) => setNombreProfesional(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-teal-500 bg-white"
                  placeholder="Dr. Juan Pérez"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Matrícula profesional</label>
                <input
                  value={matriculaProfesional}
                  onChange={(e) => setMatriculaProfesional(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-teal-500 bg-white"
                  placeholder="MN 12345 / MP 6789"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-gray-700">Ítems de costo</label>
                <button
                  type="button"
                  onClick={() => setItems((prev) => [...prev, emptyItem()])}
                  className="text-sm font-medium text-teal-700 hover:text-teal-800 flex items-center gap-1"
                >
                  <Plus className="h-4 w-4" /> Agregar ítem
                </button>
              </div>

              {items.map((item, index) => (
                <div key={index} className="grid grid-cols-12 gap-2 items-end bg-slate-50 p-3 rounded-xl">
                  <div className="col-span-12 sm:col-span-3">
                    <label className="text-xs text-gray-500">Categoría</label>
                    <select
                      value={item.categoria}
                      onChange={(e) => updateItem(index, { categoria: e.target.value as CategoriaPresupuestoItem })}
                      className="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm"
                    >
                      {CATEGORIAS.map((cat) => (
                        <option key={cat.value} value={cat.value}>{cat.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-12 sm:col-span-4">
                    <label className="text-xs text-gray-500">Descripción</label>
                    <input
                      list="presupuesto-sugerencias"
                      value={item.descripcion}
                      onChange={(e) => {
                        setSuggestQuery(e.target.value);
                        applySuggestion(index, e.target.value);
                      }}
                      className="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm"
                      placeholder="Resina, laboratorio, honorarios..."
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-1">
                    <label className="text-xs text-gray-500">Cant.</label>
                    <input
                      type="number"
                      min={0.01}
                      step="0.01"
                      value={item.cantidad}
                      onChange={(e) => updateItem(index, { cantidad: Number(e.target.value) })}
                      className="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="col-span-5 sm:col-span-2">
                    <label className="text-xs text-gray-500">P. unitario</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={item.precio_unitario}
                      onChange={(e) => updateItem(index, { precio_unitario: Number(e.target.value) })}
                      className="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-800">
                      ${(Number(item.cantidad || 0) * Number(item.precio_unitario || 0)).toLocaleString('es-AR')}
                    </span>
                    {items.length > 1 && (
                      <button type="button" onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}>
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <datalist id="presupuesto-sugerencias">
                {sugerencias.map((s) => (
                  <option key={`${s.origen}-${s.descripcion}`} value={s.descripcion} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Observaciones</label>
              <textarea
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl resize-none"
                rows={2}
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <p className="text-lg font-bold text-teal-700">
                Total: ${total.toLocaleString('es-AR', { minimumFractionDigits: 2 })}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isLoading}
                  className="px-4 py-2 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-50"
                >
                  {saveMutation.isLoading ? 'Guardando...' : 'Guardar presupuesto'}
                </button>
              </div>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default AddPresupuestoModal;
