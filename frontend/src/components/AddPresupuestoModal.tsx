import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { presupuestosService } from '@/services';
import { useAuth } from '@/contexts/AuthContext';
import { CategoriaPresupuestoItem, Presupuesto, PresupuestoItemCreate } from '@/types';
import { formatMontoAR, formatPesos } from '@/utils/dinero';
import { avisarError, InputMonto, leerMonto, useCierreSeguro } from './RegistrarPagoModal';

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

// En el formulario el precio es el texto que se escribe ("10.000,50"); se convierte al guardar.
type ItemForm = Omit<PresupuestoItemCreate, 'precio_unitario'> & { precio: string };

const emptyItem = (): ItemForm => ({
  categoria: 'prestacion',
  descripcion: '',
  cantidad: 1,
  precio: '',
});

const subtotalItem = (item: ItemForm) => Number(item.cantidad || 0) * (leerMonto(item.precio) ?? 0);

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
  const [items, setItems] = useState<ItemForm[]>([emptyItem()]);
  const [suggestQuery, setSuggestQuery] = useState('');
  const [debouncedSuggest, setDebouncedSuggest] = useState('');
  const [marcarFaltantes, setMarcarFaltantes] = useState(false);
  const hayCambios = useRef(false);

  const { data: ultimosPresupuestos = [] } = useQuery(
    'presupuestos-recientes',
    () => presupuestosService.getPresupuestos({ limit: 5 }),
    { enabled: isOpen && !editingPresupuesto }
  );

  useEffect(() => {
    if (!isOpen) return;
    hayCambios.current = false;
    setMarcarFaltantes(false);
    setSuggestQuery('');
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
          precio: formatMontoAR(Number(item.precio_unitario)),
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

  // Esperar a que deje de escribir: sin esto se hacía un pedido por cada tecla.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSuggest(suggestQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [suggestQuery]);

  const { data: sugerencias = [] } = useQuery(
    ['presupuesto-sugerencias', debouncedSuggest],
    () => presupuestosService.getSugerencias(debouncedSuggest || undefined),
    { enabled: isOpen, keepPreviousData: true }
  );

  const total = useMemo(
    () => items.reduce((sum, item) => sum + subtotalItem(item), 0),
    [items]
  );

  const saveMutation = useMutation(
    async () => {
      const payload = {
        titulo: titulo.trim(),
        dias_validez: diasValidez,
        items: items.map((item) => ({
          categoria: item.categoria,
          descripcion: item.descripcion.trim(),
          cantidad: Number(item.cantidad),
          precio_unitario: leerMonto(item.precio) ?? 0,
        })),
      };
      if (editingPresupuesto) {
        // Al editar no va paciente_id (el backend lo rechaza) y los textos vacíos se mandan
        // igual, para que borrar una observación o la matrícula quede guardado.
        return presupuestosService.updatePresupuesto(editingPresupuesto.id, {
          ...payload,
          observaciones: observaciones.trim(),
          nombre_profesional: nombreProfesional.trim(),
          matricula_profesional: matriculaProfesional.trim(),
        });
      }
      return presupuestosService.createPresupuesto({
        ...payload,
        paciente_id: pacienteId,
        observaciones: observaciones.trim() || undefined,
        nombre_profesional: nombreProfesional.trim() || undefined,
        matricula_profesional: matriculaProfesional.trim() || undefined,
      });
    },
    {
      onSuccess: () => {
        toast.success(editingPresupuesto ? 'Presupuesto actualizado' : 'Presupuesto creado');
        queryClient.invalidateQueries(['patient-presupuestos', pacienteId]);
        queryClient.invalidateQueries('presupuestos-recientes');
        onClose();
      },
      onError: (error: any) => avisarError(error, 'No pudimos guardar el presupuesto. Probá de nuevo.'),
    }
  );

  const intentarCerrar = useCierreSeguro(isOpen, () => hayCambios.current, onClose, saveMutation.isLoading);

  const updateItem = (index: number, patch: Partial<ItemForm>) => {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const applySuggestion = (index: number, descripcion: string) => {
    const match = sugerencias.find((s) => s.descripcion === descripcion);
    updateItem(index, {
      descripcion,
      categoria: (match?.categoria as CategoriaPresupuestoItem) || items[index].categoria,
      precio: match?.precio_unitario != null ? formatMontoAR(match.precio_unitario) : items[index].precio,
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
        onClick={intentarCerrar}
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
            <button
              type="button"
              onClick={intentarCerrar}
              className="p-2 rounded-lg hover:bg-gray-100"
              aria-label="Cerrar"
              title="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form
            className="p-5 space-y-4"
            onChange={() => {
              hayCambios.current = true;
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (saveMutation.isLoading) return;
              if (!titulo.trim()) {
                toast.error('Ingresá el nombre del tratamiento');
                return;
              }
              if (!items.length) {
                toast.error('Agregá al menos un ítem');
                return;
              }
              if (items.some((item) => !item.descripcion.trim())) {
                setMarcarFaltantes(true);
                toast.error(
                  items.length > 1
                    ? 'Completá la descripción de cada ítem o quitá la fila que no uses'
                    : 'Completá la descripción del ítem'
                );
                return;
              }
              if (items.some((item) => item.precio.trim() && leerMonto(item.precio) === null)) {
                toast.error('Revisá los precios: hay un monto que no se entiende');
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
                  maxLength={200}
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
                  maxLength={200}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Matrícula profesional</label>
                <input
                  value={matriculaProfesional}
                  onChange={(e) => setMatriculaProfesional(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-teal-500 bg-white"
                  placeholder="MN 12345 / MP 6789"
                  maxLength={80}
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

              {items.map((item, index) => {
                // Con precio cargado el aviso aparece enseguida; en una fila vacía, recién al guardar.
                const faltaDescripcion = !item.descripcion.trim() && (marcarFaltantes || subtotalItem(item) > 0);
                return (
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
                      className={`w-full px-2 py-2 border rounded-lg text-sm ${
                        faltaDescripcion ? 'border-red-400 bg-red-50' : 'border-gray-300'
                      }`}
                      placeholder="Resina, laboratorio, honorarios..."
                      maxLength={250}
                      aria-label={`Descripción del ítem ${index + 1}`}
                      aria-invalid={faltaDescripcion}
                    />
                    {faltaDescripcion && <p className="text-xs text-red-600 mt-1">Falta la descripción</p>}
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
                    <InputMonto
                      value={item.precio}
                      onValueChange={(precio) => updateItem(index, { precio })}
                      placeholder="0"
                      aria-label={`Precio unitario del ítem ${index + 1}`}
                      className="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-800">
                      {formatPesos(subtotalItem(item))}
                    </span>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          hayCambios.current = true;
                          setItems((prev) => prev.filter((_, i) => i !== index));
                        }}
                        aria-label={`Quitar ítem ${index + 1}`}
                        title="Quitar ítem"
                      >
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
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
                <button type="button" onClick={intentarCerrar} className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700">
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
