import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Plus, Save, Trash2, Pencil, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import Odontograma from './Odontograma';
import { pacientesService } from '@/services';
import { TratamientoPrevio } from '@/types';
import { avisarError, useCierreSeguro } from './RegistrarPagoModal';

interface TratamientosPreviosModalProps {
  pacienteId: number;
  initial: TratamientoPrevio[];
  initialEditIndex?: number | null;
  onClose: () => void;
  onSaved: () => void;
}

const OPCIONES_RAPIDAS = [
  'Obturación / Restauración',
  'Endodoncia',
  'Corona',
  'Perno',
  'Implante',
  'Puente',
  'Prótesis',
  'Sellante',
  'Ausente / Extraído',
];

const TratamientosPreviosModal: React.FC<TratamientosPreviosModalProps> = ({
  pacienteId,
  initial,
  initialEditIndex = null,
  onClose,
  onSaved,
}) => {
  const editInicial = initialEditIndex !== null && initial[initialEditIndex] ? initialEditIndex : null;
  const [items, setItems] = useState<TratamientoPrevio[]>(initial);
  const [editing, setEditing] = useState<number | null>(editInicial);
  const [diente, setDiente] = useState<number | null>(editInicial !== null ? initial[editInicial].diente : null);
  const [otro, setOtro] = useState(editInicial !== null ? initial[editInicial].descripcion : '');
  const [saving, setSaving] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const initialRef = useRef(initial);

  useEffect(() => {
    if (editInicial !== null) panelRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  // Hay algo sin guardar si cambió la lista o quedó un texto a medio cargar.
  const textoInicial = editInicial !== null ? initial[editInicial].descripcion : '';
  const intentarCerrar = useCierreSeguro(
    true,
    () => items !== initialRef.current || (otro.trim() !== '' && otro !== textoInicial),
    onClose,
    saving
  );

  const agregar = (descripcion: string) => {
    const texto = descripcion.trim();
    if (!diente || !texto) return;
    if (items.some((t, i) => i !== editing && t.diente === diente && t.descripcion.toLowerCase() === texto.toLowerCase())) {
      toast.error('Ya está cargado en ese diente');
      return;
    }
    if (editing !== null) {
      setItems(items.map((t, i) => (i === editing ? { diente, descripcion: texto } : t)));
      setEditing(null);
    } else {
      setItems([...items, { diente, descripcion: texto }]);
    }
    setOtro('');
  };

  const empezarEdicion = (index: number) => {
    setEditing(index);
    setDiente(items[index].diente);
    setOtro(items[index].descripcion);
  };

  const cancelarEdicion = () => {
    setEditing(null);
    setOtro('');
  };

  const quitar = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
    if (editing === index) cancelarEdicion();
    else if (editing !== null && index < editing) setEditing(editing - 1);
  };

  const handleSave = async () => {
    const texto = otro.trim();
    const aGuardar = editing !== null && diente && texto
      ? items.map((t, i) => (i === editing ? { diente, descripcion: texto } : t))
      : items;
    setSaving(true);
    try {
      await pacientesService.updateTratamientosPrevios(pacienteId, aGuardar);
      toast.success('Tratamientos previos guardados');
      onSaved();
    } catch (error: any) {
      avisarError(error, 'No pudimos guardar los tratamientos previos. Probá de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const ordenados = items
    .map((t, index) => ({ ...t, index }))
    .sort((a, b) => a.diente - b.diente);

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 overflow-y-auto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) intentarCerrar();
      }}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white rounded-2xl max-w-3xl w-full max-h-[calc(100vh-2rem)] overflow-y-auto shadow-2xl"
      >
        <div className="bg-gradient-to-r from-red-500 to-rose-600 text-white p-4 sm:p-6 rounded-t-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">Tratamientos previos</h2>
              <p className="text-sm text-white/90 mt-1">
                Lo que el paciente ya tenía cuando lo viste por primera vez. Se marca en rojo en el
                odontograma y no genera prestaciones ni cobros.
              </p>
            </div>
            <button
              type="button"
              onClick={intentarCerrar}
              className="p-2 hover:bg-white/20 rounded-lg transition-colors"
              aria-label="Cerrar"
              title="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          <div>
            <p className="text-sm font-medium text-gray-700 mb-3">1. Tocá el diente</p>
            <div className="overflow-x-auto pb-2">
              <div className="min-w-[600px]">
                <Odontograma
                  selectable={true}
                  selectedTeeth={diente ? [diente] : []}
                  preexistingTreatments={items}
                  onToothClick={setDiente}
                  showTooltip={false}
                />
              </div>
            </div>
          </div>

          {diente && (
            <div ref={panelRef} className={`border rounded-xl p-4 ${editing !== null ? 'bg-amber-50 border-amber-300' : 'bg-red-50 border-red-200'}`}>
              {editing !== null ? (
                <div className="flex items-start justify-between gap-2 mb-3">
                  <p className="text-sm font-medium text-gray-700">
                    Editando el diente <span className="font-bold text-red-700">#{diente}</span>. Podés tocar otro
                    diente para cambiarlo o corregir el texto.
                  </p>
                  <button
                    type="button"
                    onClick={cancelarEdicion}
                    className="text-xs text-gray-500 hover:text-gray-800 underline whitespace-nowrap"
                  >
                    Cancelar edición
                  </button>
                </div>
              ) : (
                <p className="text-sm font-medium text-gray-700 mb-3">
                  2. ¿Qué tenía el diente <span className="font-bold text-red-700">#{diente}</span>?
                </p>
              )}
              <div className="flex flex-wrap gap-2 mb-3">
                {OPCIONES_RAPIDAS.map(opcion => (
                  <button
                    key={opcion}
                    type="button"
                    onClick={() => agregar(opcion)}
                    className="px-3 py-1.5 bg-white border border-red-200 text-red-700 rounded-full text-xs font-medium hover:bg-red-100 hover:border-red-400 transition-colors"
                  >
                    {opcion}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={otro}
                  onChange={(e) => setOtro(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      agregar(otro);
                    }
                  }}
                  maxLength={200}
                  placeholder="Otro (ej: resina en cara oclusal)"
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-transparent text-sm"
                />
                <button
                  type="button"
                  onClick={() => agregar(otro)}
                  disabled={!otro.trim()}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-sm font-medium flex items-center gap-1"
                >
                  {editing !== null ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  {editing !== null ? 'Aplicar' : 'Agregar'}
                </button>
              </div>
            </div>
          )}

          <div>
            <p className="text-sm font-medium text-gray-700 mb-2">Cargados ({items.length})</p>
            {ordenados.length === 0 ? (
              <p className="text-sm text-gray-500 italic">Todavía no cargaste ningún tratamiento previo.</p>
            ) : (
              <div className="space-y-1.5">
                {ordenados.map(t => (
                  <div
                    key={t.index}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm border ${
                      editing === t.index ? 'bg-amber-50 border-amber-300' : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <span>
                      <span className="font-bold text-red-600 mr-2">#{t.diente}</span>
                      {t.descripcion}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => empezarEdicion(t.index)}
                        className="p-2 text-gray-400 hover:text-blue-600 transition-colors"
                        title="Editar"
                        aria-label={`Editar diente ${t.diente}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => quitar(t.index)}
                        className="p-2 text-gray-400 hover:text-red-600 transition-colors"
                        title="Quitar"
                        aria-label={`Quitar diente ${t.diente}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-gray-200 p-4 sm:p-6 flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 justify-end bg-gray-50 rounded-b-2xl">
          <button
            type="button"
            onClick={intentarCerrar}
            disabled={saving}
            className="px-4 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2.5 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default TratamientosPreviosModal;
