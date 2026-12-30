import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Phone, Clock, Save, Search } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { dateInputToISO } from '../../utils/dateUtils';
import api from '../../services/api';
import { avisarError } from '../../services/turnos';
import { Turno } from '../../types/turnos';
import { confirmDialog } from '@/components/ConfirmDialog';

interface Paciente {
  id: number;
  nombre: string;
  apellido: string;
  dni: string;
  telefono?: string;
  email?: string;
}

interface QuickTurnoModalProps {
  isOpen: boolean;
  onClose: () => void;
  fecha: string;
  hora: string;
  onSuccess: () => void;
  editingTurno?: Turno;
}

const DURACION_MINIMA = 5;
const DURACION_MAXIMA = 480;

export default function QuickTurnoModal({
  isOpen,
  onClose,
  fecha,
  hora,
  onSuccess,
  editingTurno,
}: QuickTurnoModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [dni, setDni] = useState('');
  const [telefono, setTelefono] = useState('');
  const [duracion, setDuracion] = useState('30');
  const [fechaSeleccionada, setFechaSeleccionada] = useState(fecha);
  const [horaSeleccionada, setHoraSeleccionada] = useState(hora.substring(0, 5));
  const [loading, setLoading] = useState(false);
  const [pacientes, setPacientes] = useState<Paciente[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedPaciente, setSelectedPaciente] = useState<Paciente | null>(null);
  const [searching, setSearching] = useState(false);
  const [errorBusqueda, setErrorBusqueda] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [loadedTurnoId, setLoadedTurnoId] = useState<number | null>(null);

  useEffect(() => {
    if (editingTurno && editingTurno.id !== loadedTurnoId) {
      setNombre(editingTurno.nombre_paciente || '');
      setApellido(editingTurno.apellido_paciente || '');
      setDni(editingTurno.dni_paciente || '');
      setTelefono(editingTurno.telefono_paciente || '');
      setDuracion(String(editingTurno.duracion_minutos));
      if (editingTurno.paciente_id) {
        const paciente = {
          id: editingTurno.paciente_id,
          nombre: editingTurno.nombre_paciente || '',
          apellido: editingTurno.apellido_paciente || '',
          dni: editingTurno.dni_paciente || '',
        };
        setSelectedPaciente(paciente);
        setSearchTerm(`${paciente.nombre} ${paciente.apellido}`.trim() || 'Paciente vinculado');
      }
      setLoadedTurnoId(editingTurno.id);
    }
  }, [editingTurno, loadedTurnoId]);

  // Buscar pacientes mientras escribe. Con un paciente elegido el texto es su nombre: no se busca.
  useEffect(() => {
    const termino = searchTerm.trim();
    if (selectedPaciente || !termino) {
      setPacientes([]);
      setShowDropdown(false);
      setSearching(false);
      return;
    }

    // Si el texto cambia antes de que llegue la respuesta, esa respuesta ya no sirve.
    let vigente = true;
    const debounce = setTimeout(async () => {
      setSearching(true);
      setErrorBusqueda(false);
      setShowDropdown(true);
      try {
        const response = await api.get('/pacientes/', {
          params: { q: termino, limit: 5 },
        });
        if (vigente) setPacientes(response.data);
      } catch (error) {
        if (!vigente) return;
        setPacientes([]);
        setErrorBusqueda(true);
      } finally {
        if (vigente) setSearching(false);
      }
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(debounce);
    };
  }, [searchTerm, selectedPaciente]);

  // Cerrar dropdown al hacer click fuera
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectPaciente = (paciente: Paciente) => {
    setSelectedPaciente(paciente);
    setSearchTerm(`${paciente.nombre} ${paciente.apellido}`.trim());
    setNombre(paciente.nombre);
    setApellido(paciente.apellido);
    setDni(paciente.dni || '');
    setTelefono(paciente.telefono || '');
    setShowDropdown(false);
  };

  // Los datos cargados eran del paciente elegido: si se lo quita, se van con él.
  const quitarPaciente = (nuevaBusqueda = '') => {
    setSelectedPaciente(null);
    setNombre('');
    setApellido('');
    setDni('');
    setTelefono('');
    setSearchTerm(nuevaBusqueda);
  };

  const handleSearchChange = (valor: string) => {
    if (selectedPaciente) {
      quitarPaciente(valor);
    } else {
      setSearchTerm(valor);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!fechaSeleccionada) {
      toast.error('Ingresá la fecha del turno');
      return;
    }

    if (!horaSeleccionada) {
      toast.error('Ingresá la hora del turno');
      return;
    }

    // Con un paciente ya vinculado sus datos no se editan acá (puede no tener DNI cargado).
    if (!selectedPaciente) {
      if (!nombre.trim() || !apellido.trim() || !dni.trim()) {
        toast.error('Completá nombre, apellido y DNI, o elegí un paciente existente');
        return;
      }

      if (dni.trim().length < 7) {
        toast.error('El DNI tiene que tener al menos 7 caracteres');
        return;
      }
    }

    const duracionMinutos = Number(duracion);
    if (
      !Number.isInteger(duracionMinutos) ||
      duracionMinutos < DURACION_MINIMA ||
      duracionMinutos > DURACION_MAXIMA
    ) {
      toast.error(`La duración tiene que ser de ${DURACION_MINIMA} a ${DURACION_MAXIMA} minutos`);
      return;
    }

    setLoading(true);
    try {
      const cambioPaciente =
        !!editingTurno && (selectedPaciente?.id ?? null) !== (editingTurno.paciente_id ?? null);
      const turnoData = {
        fecha: dateInputToISO(fechaSeleccionada) || fechaSeleccionada,
        hora_inicio: horaSeleccionada,
        duracion_minutos: duracionMinutos,
        // Al editar, null borra el dato anterior: si se omitiera, el turno seguiría vinculado al
        // paciente que se quitó o los avisos saldrían a su teléfono.
        paciente_id: selectedPaciente?.id ?? (editingTurno ? null : undefined),
        nombre_paciente: nombre.trim() || undefined,
        apellido_paciente: apellido.trim() || undefined,
        dni_paciente: dni.trim() || undefined,
        telefono_paciente: telefono.trim() || (editingTurno ? null : undefined),
        ...(cambioPaciente && { email_paciente: selectedPaciente?.email || null }),
      };

      if (editingTurno) {
        await api.patch(`/turnos/${editingTurno.id}`, turnoData);
      } else {
        await api.post('/turnos/', turnoData);
      }

      toast.success(editingTurno ? 'Turno actualizado' : 'Turno creado');
      onSuccess();
      handleClose();
    } catch (error) {
      avisarError(error, editingTurno ? 'No pudimos guardar los cambios del turno' : 'No pudimos crear el turno');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setNombre('');
    setApellido('');
    setDni('');
    setTelefono('');
    setDuracion('30');
    setSearchTerm('');
    setSelectedPaciente(null);
    setShowDropdown(false);
    setLoadedTurnoId(null);
    onClose();
  };

  const hayCambios =
    fechaSeleccionada !== fecha ||
    horaSeleccionada !== hora.substring(0, 5) ||
    duracion !== String(editingTurno?.duracion_minutos ?? 30) ||
    nombre !== (editingTurno?.nombre_paciente || '') ||
    apellido !== (editingTurno?.apellido_paciente || '') ||
    dni !== (editingTurno?.dni_paciente || '') ||
    telefono !== (editingTurno?.telefono_paciente || '') ||
    (selectedPaciente?.id ?? null) !== (editingTurno?.paciente_id ?? null);

  // Cierre por X, Escape o clic afuera: puede ser sin querer, así que avisa si se pierde algo.
  const intentarCerrar = async () => {
    if (loading) return;
    if (
      hayCambios &&
      !(await confirmDialog({
        title: '¿Descartar los datos del turno?',
        message: 'Lo que cargaste no se guardó.',
        confirmLabel: 'Descartar',
        cancelLabel: 'Seguir editando',
        tone: 'danger',
      }))
    ) {
      return;
    }
    handleClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Si hay una confirmación abierta, Escape es para ella.
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="alertdialog"]')) return;
      intentarCerrar();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 overflow-y-auto"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) intentarCerrar();
        }}
      >
        <motion.div
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.9, opacity: 0, y: 20 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-turno-titulo"
          className="bg-white rounded-2xl max-w-md w-full max-h-[calc(100vh-2rem)] overflow-y-auto p-4 sm:p-6 shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-4">
            <div className="flex-1">
              <h3 id="quick-turno-titulo" className="text-lg sm:text-xl font-bold text-gray-900 flex items-center gap-2">
                <Clock className="w-5 h-5 text-blue-500" />
                {editingTurno ? 'Editar Turno' : 'Nuevo Turno Rápido'}
              </h3>
            </div>
            <button
              onClick={intentarCerrar}
              className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
              type="button"
              aria-label="Cerrar"
              title="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Fecha y Hora Editables */}
          <div className="mb-4 grid grid-cols-2 gap-3 bg-blue-50 p-3 rounded-lg border border-blue-200">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Fecha *
              </label>
              <input
                type="date"
                value={fechaSeleccionada}
                onChange={(e) => setFechaSeleccionada(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Hora *
              </label>
              <input
                type="time"
                value={horaSeleccionada}
                onChange={(e) => setHoraSeleccionada(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                required
              />
            </div>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate className="space-y-3 sm:space-y-4">
            {/* Búsqueda de paciente */}
            <div className="relative" ref={dropdownRef}>
              <label htmlFor="quick-turno-busqueda" className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                <Search className="w-4 h-4" />
                Buscar Paciente Existente
              </label>
              <div className="relative">
                <input
                  id="quick-turno-busqueda"
                  type="text"
                  value={searchTerm}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onFocus={(e) => {
                    if (selectedPaciente) {
                      e.target.select();
                    } else if (searchTerm.trim()) {
                      setShowDropdown(true);
                    }
                  }}
                  className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
                    selectedPaciente ? 'border-green-400 bg-green-50 pr-10 font-medium' : 'border-gray-300'
                  }`}
                  placeholder="Ej: Juan, JP, 12345678..."
                  autoComplete="off"
                  autoFocus={!editingTurno}
                />
                {selectedPaciente && (
                  <button
                    type="button"
                    onClick={() => quitarPaciente()}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-gray-800"
                    aria-label="Quitar paciente"
                    title="Quitar paciente"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                {selectedPaciente
                  ? 'Para elegir otro paciente, tocá la X o escribí otro nombre.'
                  : 'También podés buscar por iniciales (ej: "JP" para Juan Pérez)'}
              </p>
              
              {/* Dropdown de resultados */}
              {showDropdown && (
                <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-60 overflow-y-auto">
                  {searching ? (
                    <div className="px-3 py-4 text-center text-gray-500">
                      <div className="inline-block w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                      <span className="ml-2">Buscando...</span>
                    </div>
                  ) : errorBusqueda ? (
                    <p className="px-3 py-4 text-center text-sm text-red-700">
                      No pudimos buscar pacientes. Probá de nuevo en un momento.
                    </p>
                  ) : pacientes.length > 0 ? (
                    pacientes.map((paciente) => (
                      <button
                        key={paciente.id}
                        type="button"
                        onClick={() => handleSelectPaciente(paciente)}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-gray-100 last:border-b-0 transition-colors"
                      >
                        <div className="font-medium text-gray-900">
                          {paciente.nombre} {paciente.apellido}
                        </div>
                        {paciente.dni && (
                          <div className="text-xs text-gray-500">DNI: {paciente.dni}</div>
                        )}
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-4 text-center text-gray-500">
                      <p className="text-sm">No se encontraron pacientes</p>
                      <p className="text-xs mt-1">Completá los datos de abajo para crear uno nuevo</p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Separador */}
            {!selectedPaciente && (
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-300"></div>
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="px-2 bg-white text-gray-500">o crear nuevo</span>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Nombre *
                  </label>
                  <input
                    type="text"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="Juan"
                    required
                    disabled={!!selectedPaciente}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Apellido *
                  </label>
                  <input
                    type="text"
                    value={apellido}
                    onChange={(e) => setApellido(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="Pérez"
                    required
                    disabled={!!selectedPaciente}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  DNI *
                </label>
                <input
                  type="text"
                  value={dni}
                  onChange={(e) => setDni(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  placeholder="12345678"
                  required
                  disabled={!!selectedPaciente}
                  minLength={7}
                  maxLength={20}
                />
                <p className="text-xs text-gray-500 mt-1">
                  {selectedPaciente 
                    ? '✓ Paciente existente: el turno queda en su ficha'
                    : 'Se buscará o creará el paciente con este DNI'}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-1">
                <Phone className="w-4 h-4" />
                Teléfono (opcional)
              </label>
              <input
                type="tel"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                placeholder="+54 9 11 1234-5678"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Duración *
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="5"
                  max="480"
                  step="5"
                  value={duracion}
                  onChange={(e) => setDuracion(e.target.value)}
                  aria-label="Duración en minutos"
                  className="w-28 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm font-medium"
                  placeholder="minutos"
                />
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) setDuracion(e.target.value);
                  }}
                  aria-label="Duraciones frecuentes"
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                >
                  <option value="">O elegí una...</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                  <option value={45}>45 min</option>
                  <option value={60}>1 hora</option>
                  <option value={90}>1 hora y media</option>
                  <option value={120}>2 horas</option>
                  <option value={180}>3 horas</option>
                </select>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                En minutos, de {DURACION_MINIMA} a {DURACION_MAXIMA}
              </p>
            </div>

            {/* Info box */}
            {!editingTurno && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                <p className="text-xs sm:text-sm text-blue-800">
                  Para un paciente nuevo alcanza con nombre, apellido y DNI. Al crear el turno le avisamos al
                  paciente por WhatsApp, si tiene un teléfono cargado.
                </p>
              </div>
            )}

            {/* Buttons */}
            <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-gray-700 font-medium hover:bg-gray-50 transition-colors"
                disabled={loading}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-1 px-4 py-2.5 bg-gradient-to-r from-blue-500 to-blue-600 text-white rounded-lg font-bold hover:from-blue-600 hover:to-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>{editingTurno ? 'Guardando...' : 'Creando...'}</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>{editingTurno ? 'Guardar Cambios' : 'Crear Turno'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
