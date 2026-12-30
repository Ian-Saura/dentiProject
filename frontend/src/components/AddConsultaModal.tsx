import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Users, UserPlus, Sparkles, AlertTriangle } from 'lucide-react';
import { consultasService, pacientesService, prestacionesService } from '@/services';
import toast from 'react-hot-toast';
import AddPacienteModal from './AddPacienteModal';
import Odontograma from './Odontograma';
import { dateInputToISO, isoToDateInput } from '../utils/dateUtils';
import { formatMontoAR, formatPesos } from '../utils/dinero';
import { hoyLocalISO } from '../utils/fechas';
import { avisarError, InputMonto, leerMonto, useCierreSeguro } from './RegistrarPagoModal';

interface AddConsultaModalProps {
  isOpen: boolean;
  onClose: () => void;
  preselectedPatientId?: number; // If opened from patient dashboard
  preselectedPatientName?: string;
  editingConsulta?: any | null;
}

const TRATAMIENTOS_COMUNES = [
  'Consulta',
  'Consulta de Urgencia',
  'Limpieza',
  'Operatoria Simple',
  'Operatoria Compleja',
  'Endodoncia',
  'Corona',
  'Extracción Simple',
  'Extracción Compleja',
  'Blanqueamiento',
  'Implante',
  'Prótesis Parcial Removible',
  'Prótesis Total Removible',
  'Placa estabilizadora oclusal',
  'Obra social',
];

const MAX_OBSERVACIONES = 1000; // Límite del backend

const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\./g, '') // DNI escrito con puntos
    .toLowerCase();

const etiquetaPaciente = (p: { dni?: string | null; nombre?: string; apellido?: string }) =>
  [p.dni, `${p.nombre || ''} ${p.apellido || ''}`.trim()].filter(Boolean).join(' - ');

const nombrePrestacion = (consulta: any): string =>
  consulta?.prestacion_usuario?.nombre_personalizado || consulta?.prestacion_usuario?.prestacion?.nombre || '';

interface ConsultaForm {
  paciente_id: number | null;
  paciente_nombre: string;
  paciente_apellido: string;
  paciente_dni: string;
  prestacion_usuario_id: number | null;
  tratamiento: string;
  // Texto tal como se escribe ("10.000,50"); se convierte a número al guardar.
  monto_ars: string;
  monto_abonado: string;
  medio_pago: 'efectivo' | 'transferencia' | 'debito' | 'credito' | 'mercadopago' | 'otro';
  fecha_consulta: string;
  observaciones?: string;
}

// Los montos arrancan vacíos: con un valor puesto de entrada, guardar distraído registraba plata que no entró.
const formularioVacio = (pacienteId?: number): ConsultaForm => ({
  paciente_id: pacienteId || null,
  paciente_nombre: '',
  paciente_apellido: '',
  paciente_dni: '',
  prestacion_usuario_id: null,
  tratamiento: 'Consulta',
  monto_ars: '',
  monto_abonado: '',
  medio_pago: 'efectivo',
  fecha_consulta: hoyLocalISO(),
  observaciones: ''
});

const AddConsultaModal: React.FC<AddConsultaModalProps> = ({
  isOpen,
  onClose,
  preselectedPatientId,
  preselectedPatientName,
  editingConsulta
}) => {
  const queryClient = useQueryClient();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const modalContentRef = useRef<HTMLDivElement>(null);
  
  const [patientSearchTerm, setPatientSearchTerm] = useState('');
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);
  const [showAddPacienteModal, setShowAddPacienteModal] = useState(false);
  const [selectedTeeth, setSelectedTeeth] = useState<number[]>([]);
  const [selectedPatientAlergias, setSelectedPatientAlergias] = useState<string>('');
  
  const [formData, setFormData] = useState<ConsultaForm>(() => formularioVacio(preselectedPatientId));
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const hayCambios = useRef(false);

  const handleToothClick = (toothNumber: number) => {
    hayCambios.current = true;
    setSelectedTeeth(prev => 
      prev.includes(toothNumber) 
        ? prev.filter(t => t !== toothNumber)
        : [...prev, toothNumber]
    );
  };

  // Fetch patients for autocomplete
  const { data: pacientes, isLoading: cargandoPacientes, isError: errorPacientes } = useQuery('pacientes', () => pacientesService.getPacientes({ limit: 5000 }), {
    enabled: isOpen
  });
  
  // Fetch prestaciones for user
  const { data: prestaciones } = useQuery(
    'prestaciones-usuario',
    () => prestacionesService.getPrestacionesUsuario({ limit: 100, unicos: true }),
    { enabled: isOpen }
  );

  const tratamientosSugeridos = useMemo(() => {
    const vistos = new Set<string>();
    const nombres: string[] = [];
    const agregar = (nombre?: string | null) => {
      const limpio = nombre?.trim();
      if (!limpio) return;
      const clave = limpio.toLowerCase();
      if (vistos.has(clave)) return;
      vistos.add(clave);
      nombres.push(limpio);
    };
    prestaciones?.filter((p) => p.activo).forEach((p) => agregar(p.nombre_personalizado));
    TRATAMIENTOS_COMUNES.forEach(agregar);
    return nombres.sort((a, b) => a.localeCompare(b, 'es'));
  }, [prestaciones]);

  // Set preselected patient name and ID on mount
  useEffect(() => {
    if (preselectedPatientId && preselectedPatientName) {
      setPatientSearchTerm(preselectedPatientName);
      setFormData(prev => ({
        ...prev,
        paciente_id: preselectedPatientId
      }));
    }
  }, [preselectedPatientId, preselectedPatientName]);

  // Preparar el formulario cada vez que se abre: el modal queda montado, así que la fecha de hoy
  // tiene que calcularse acá y no una sola vez al cargar la página.
  useEffect(() => {
    if (!isOpen) return;
    hayCambios.current = false;
    if (!editingConsulta) {
      resetForm();
      return;
    }
    const { paciente } = editingConsulta;
    setFormData({
      paciente_id: paciente?.id ?? editingConsulta.paciente_id ?? preselectedPatientId ?? null,
      paciente_nombre: paciente?.nombre || '',
      paciente_apellido: paciente?.apellido || '',
      paciente_dni: paciente?.dni || '',
      prestacion_usuario_id: editingConsulta.prestacion_usuario?.id ?? editingConsulta.prestacion_usuario_id ?? null,
      tratamiento: nombrePrestacion(editingConsulta),
      monto_ars: formatMontoAR(editingConsulta.monto_ars),
      monto_abonado: formatMontoAR(editingConsulta.monto_abonado ?? editingConsulta.monto_ars),
      medio_pago: editingConsulta.medio_pago,
      fecha_consulta: isoToDateInput(editingConsulta.fecha_consulta),
      observaciones: editingConsulta.observaciones || ''
    });
    setPatientSearchTerm(paciente ? etiquetaPaciente(paciente) : '');
    setSelectedTeeth(editingConsulta.dientes_tratados || []);
  }, [editingConsulta, isOpen]);

  // Reset scroll position when modal opens
  useEffect(() => {
    if (isOpen) {
      // Immediate scroll reset
      if (modalContentRef.current) {
        modalContentRef.current.scrollTop = 0;
      }
      
      // Additional resets to ensure it stays at top
      const timer1 = setTimeout(() => {
        if (modalContentRef.current) {
          modalContentRef.current.scrollTo({ top: 0, behavior: 'auto' });
        }
      }, 0);
      
      const timer2 = setTimeout(() => {
        if (modalContentRef.current) {
          modalContentRef.current.scrollTo({ top: 0, behavior: 'auto' });
        }
      }, 100);
      
      return () => {
        clearTimeout(timer1);
        clearTimeout(timer2);
      };
    }
  }, [isOpen]);

  // Handle click outside dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowPatientDropdown(false);
      }
    };

    if (showPatientDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showPatientDropdown]);

  // Texto de búsqueda de cada paciente, armado una sola vez.
  const patientIndex = useMemo(
    () =>
      (pacientes || []).map((paciente) => ({
        paciente,
        dni: normalizar(paciente.dni || ''),
        texto: normalizar(`${paciente.dni || ''} ${paciente.nombre} ${paciente.apellido}`),
      })),
    [pacientes]
  );

  // Filter patients based on search (prioritize DNI). Sin importar tildes ni el orden de las palabras.
  const filteredPatients = useMemo(() => {
    if (preselectedPatientId) return [];
    const palabras = normalizar(patientSearchTerm).split(/[\s,]+/).filter((palabra) => palabra && palabra !== '-');
    if (!palabras.length) return [];

    // Exact DNI match first
    if (palabras.length === 1) {
      const dniMatches = patientIndex.filter((item) => item.dni === palabras[0]);
      if (dniMatches.length > 0) return dniMatches.map((item) => item.paciente);
    }

    return patientIndex
      .filter((item) => palabras.every((palabra) => item.texto.includes(palabra)))
      .slice(0, 5)
      .map((item) => item.paciente);
  }, [patientIndex, patientSearchTerm, preselectedPatientId]);

  // Create mutation
  const createMutation = useMutation(consultasService.createConsulta, {
    onSuccess: () => {
      toast.success('Prestación creada');
      queryClient.invalidateQueries('consultas');
      queryClient.invalidateQueries('patient-consultas');
      queryClient.invalidateQueries('deuda-resumen');
      queryClient.invalidateQueries('analytics-resumen');
      queryClient.invalidateQueries('analytics-kpis');
      queryClient.invalidateQueries('costos-analisis');
      queryClient.invalidateQueries('punto-equilibrio');
      queryClient.invalidateQueries('consultas-financial');
      handleClose();
    },
    onError: (error: any) => avisarError(error, 'No pudimos guardar la prestación. Probá de nuevo.')
  });

  // Update mutation
  const updateMutation = useMutation(
    ({ id, data }: { id: number; data: any }) => consultasService.updateConsulta(id, data),
    {
      onSuccess: () => {
        toast.success('Prestación actualizada');
        queryClient.invalidateQueries('consultas');
        queryClient.invalidateQueries('patient-consultas');
        queryClient.invalidateQueries('deuda-resumen');
        queryClient.invalidateQueries('analytics-resumen');
        queryClient.invalidateQueries('consultas-financial');
        handleClose();
      },
      onError: (error: any) => avisarError(error, 'No pudimos actualizar la prestación. Probá de nuevo.')
    }
  );

  const resetForm = () => {
    setFormData(formularioVacio(preselectedPatientId));
    setPatientSearchTerm(preselectedPatientName || '');
    setShowPatientDropdown(false);
    setSelectedPatientAlergias('');
    setSelectedTeeth([]); // Limpiar dientes seleccionados
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // Con el alta de paciente abierta encima, Escape no tiene que cerrar este modal.
  const intentarCerrar = useCierreSeguro(
    isOpen && !showAddPacienteModal,
    () => hayCambios.current,
    handleClose,
    isSaving
  );

  const selectPatient = (patient: any) => {
    hayCambios.current = true;
    setFormData({
      ...formData,
      paciente_id: patient.id,
      paciente_nombre: patient.nombre,
      paciente_apellido: patient.apellido,
      paciente_dni: patient.dni || ''
    });
    setSelectedPatientAlergias(patient.alergias || '');
    setPatientSearchTerm(etiquetaPaciente(patient));
    setShowPatientDropdown(false);
    setSelectedTeeth([]); // Limpiar dientes seleccionados al cambiar de paciente
  };

  const quitarPaciente = () => {
    setFormData((prev) => ({
      ...prev,
      paciente_id: null,
      paciente_nombre: '',
      paciente_apellido: '',
      paciente_dni: ''
    }));
    setSelectedPatientAlergias('');
  };

  const handlePatientSearchChange = (value: string) => {
    if (preselectedPatientId) return; // Don't allow changing if preselected
    
    setPatientSearchTerm(value);
    setShowPatientDropdown(true);
    // Al cambiar el texto se pierde la selección: si no, se guardaba a nombre del paciente elegido antes.
    quitarPaciente();
  };

  // Devuelve el id de la prestación del usuario con ese nombre; si no existe, la crea.
  const obtenerPrestacionUsuarioId = async (nombreTratamiento: string): Promise<number | null> => {
    // Al editar sin cambiar el tratamiento se mantiene la prestación original
    if (editingConsulta && nombrePrestacion(editingConsulta) === formData.tratamiento) {
      const idOriginal = editingConsulta.prestacion_usuario?.id ?? editingConsulta.prestacion_usuario_id;
      if (idOriginal) return idOriginal;
    }

    const mismoNombre = (lista?: { nombre_personalizado?: string | null; id: number }[]) =>
      lista?.find(
        (p) => (p.nombre_personalizado || '').trim().toLowerCase() === nombreTratamiento.toLowerCase()
      );
    const existente =
      mismoNombre(prestaciones) ||
      mismoNombre(await prestacionesService.getPrestacionesUsuario({ limit: 100, unicos: true }));
    if (existente) return existente.id;

    // Buscar la prestación base en el catálogo; para un tratamiento propio se usa "Consulta" como base
    const catalogo = await prestacionesService.getPrestaciones();
    const base =
      catalogo.find((p) => p.nombre.toLowerCase() === nombreTratamiento.toLowerCase()) ||
      catalogo.find((p) => p.nombre.toLowerCase().includes('consulta')) ||
      catalogo[0];
    if (!base) return null;

    const nueva = await prestacionesService.createPrestacionUsuario({
      prestacion_id: base.id,
      nombre_personalizado: nombreTratamiento,
      margen_ganancia_porcentaje: 50 // Default margin
    });
    queryClient.invalidateQueries('prestaciones-usuario');
    return nueva.id;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // La ref corta el doble clic en el momento; el estado recién se ve en el próximo dibujado.
    if (savingRef.current) return;

    if (!formData.paciente_id) {
      toast.error('Elegí un paciente de la lista o creá uno nuevo');
      return;
    }
    const nombreTratamiento = formData.tratamiento.trim();
    if (!nombreTratamiento) {
      toast.error('Ingresá el tratamiento');
      return;
    }
    const total = leerMonto(formData.monto_ars);
    if (total === null || total <= 0) {
      toast.error('Ingresá el total de la prestación');
      return;
    }
    const abonado = leerMonto(formData.monto_abonado);
    if (!editingConsulta) {
      if (abonado === null || abonado < 0) {
        toast.error('Ingresá cuánto abonó el paciente (0 si todavía no pagó)');
        return;
      }
      if (abonado > total) {
        toast.error('Lo abonado no puede superar el total');
        return;
      }
    }

    savingRef.current = true;
    setIsSaving(true);
    try {
      let prestacionUsuarioId: number | null;
      try {
        prestacionUsuarioId = await obtenerPrestacionUsuarioId(nombreTratamiento);
      } catch (error) {
        avisarError(error, 'No pudimos preparar el tratamiento. Probá de nuevo.');
        return;
      }
      if (!prestacionUsuarioId) {
        toast.error('No hay prestaciones en el catálogo. Contactá a soporte.');
        return;
      }

      const consultaData: any = {
        paciente_id: formData.paciente_id,
        prestacion_usuario_id: prestacionUsuarioId,
        fecha_consulta: dateInputToISO(formData.fecha_consulta) || formData.fecha_consulta,
        monto_ars: total,
        medio_pago: formData.medio_pago,
        dientes_tratados: selectedTeeth,
        observaciones: formData.observaciones?.trim() || null
      };

      try {
        if (editingConsulta) {
          await updateMutation.mutateAsync({ id: editingConsulta.id, data: consultaData });
        } else {
          await createMutation.mutateAsync({ ...consultaData, monto_abonado: abonado });
        }
      } catch {
        // El mensaje ya lo mostró el onError de la mutación.
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const totalEscrito = leerMonto(formData.monto_ars) ?? 0;
  const abonadoEscrito = leerMonto(formData.monto_abonado) ?? 0;
  const largoObservaciones = formData.observaciones?.length || 0;

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={intentarCerrar}
        className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm z-50"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        transition={{ type: 'spring', damping: 25 }}
        className="fixed inset-0 flex items-start justify-center z-50 pointer-events-none overflow-y-auto p-4 sm:pt-16"
      >
        <div ref={modalContentRef} className="glass rounded-2xl sm:rounded-3xl p-0 w-full sm:max-w-4xl sm:my-4 overflow-y-auto overscroll-contain shadow-2xl border border-white/20 pointer-events-auto" style={{ scrollBehavior: 'auto', maxHeight: 'calc(100vh - 8rem)' }}>
          <div className="flex items-center justify-between mb-0 sticky top-0 bg-white/95 backdrop-blur-sm px-4 sm:px-6 md:px-8 py-4 z-30 rounded-t-2xl sm:rounded-t-3xl border-b border-gray-200">
            <h2 className="text-xl sm:text-2xl font-bold gradient-text flex items-center gap-2">
              <Sparkles className="h-5 w-5 sm:h-6 sm:w-6 text-dental-500" />
              <span>{editingConsulta ? 'Editar Prestación' : 'Nueva Prestación'}</span>
            </h2>
            <button
              onClick={intentarCerrar}
              className="text-gray-400 hover:text-gray-600 transition-colors p-2 hover:bg-gray-100 rounded-lg"
              type="button"
              aria-label="Cerrar"
              title="Cerrar"
            >
              <X className="h-5 w-5 sm:h-6 sm:w-6" />
            </button>
          </div>
      
          <form onSubmit={handleSubmit} onChange={() => { hayCambios.current = true; }} className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 px-4 sm:px-6 md:px-8 py-6">
            {/* Patient Autocomplete - Only if not preselected */}
            {!preselectedPatientId ? (
              <div className="relative" ref={dropdownRef}>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  Paciente *
                </label>
                <input
                  type="text"
                  value={patientSearchTerm}
                  onChange={(e) => handlePatientSearchChange(e.target.value)}
                  onFocus={() => !preselectedPatientId && setShowPatientDropdown(true)}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="Buscar por DNI, nombre..."
                  required={!formData.paciente_id}
                  disabled={!!preselectedPatientId}
                />
                
                {/* Dropdown */}
                {showPatientDropdown && !preselectedPatientId && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-60 overflow-y-auto">
                    {filteredPatients.length > 0 ? (
                      <>
                        <div className="p-2 text-xs font-semibold text-gray-500 bg-gray-50">
                          Pacientes existentes
                        </div>
                        {filteredPatients.map(patient => (
                          <button
                            key={patient.id}
                            type="button"
                            onClick={() => selectPatient(patient)}
                            className="w-full text-left px-4 py-3 hover:bg-dental-50 flex items-center gap-3 border-b border-gray-100 transition-colors"
                          >
                            <Users className="w-4 h-4 text-dental-500" />
                            <div>
                              <div className="font-medium text-gray-900">
                                {patient.nombre} {patient.apellido}
                              </div>
                              {patient.dni && (
                                <div className="text-xs text-gray-500">DNI: {patient.dni}</div>
                              )}
                            </div>
                          </button>
                        ))}
                      </>
                    ) : patientSearchTerm && (
                      <div className="p-4 text-gray-500 text-sm">
                        {cargandoPacientes
                          ? 'Cargando pacientes...'
                          : errorPacientes && !pacientes
                            ? 'No pudimos cargar tus pacientes. Cerrá esta ventana y probá de nuevo.'
                            : 'No se encontraron pacientes'}
                      </div>
                    )}
                    
                    {/* Create new patient */}
                    {patientSearchTerm && !formData.paciente_id && (
                      <button
                        type="button"
                        onClick={() => {
                          const texto = patientSearchTerm.trim();
                          const parts = texto.split(/\s+/);
                          // Pre-fill initial data based on search: si buscó por DNI, va al DNI y no al nombre
                          const esDni = /^[\d.]+$/.test(texto);
                          setFormData({
                            ...formData,
                            paciente_nombre: esDni ? '' : parts[0] || '',
                            paciente_apellido: esDni ? '' : parts.slice(1).join(' '),
                            paciente_dni: esDni ? texto.replace(/\./g, '') : ''
                          });
                          setShowPatientDropdown(false);
                          setShowAddPacienteModal(true);
                        }}
                        className="w-full text-left px-4 py-3 bg-green-50 hover:bg-green-100 flex items-center gap-3 border-t-2 border-green-200 transition-colors"
                      >
                        <UserPlus className="w-5 h-5 text-green-600" />
                        <div>
                          <div className="font-medium text-green-900">Crear nuevo paciente</div>
                          <div className="text-xs text-green-700">"{patientSearchTerm}"</div>
                        </div>
                      </button>
                    )}
                  </div>
                )}

                {/* Selected indicator */}
                {formData.paciente_id && (
                  <>
                    <div className="mt-2 px-3 py-2 bg-dental-50 border border-dental-200 rounded-lg flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-dental-600" />
                        <span className="text-sm font-medium text-dental-900">
                          {`${formData.paciente_nombre} ${formData.paciente_apellido}`.trim() || 'Paciente seleccionado'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          hayCambios.current = true;
                          quitarPaciente();
                          setPatientSearchTerm('');
                        }}
                        className="text-dental-600 hover:text-dental-800"
                        aria-label="Quitar paciente"
                        title="Quitar paciente"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    
                    {/* Alergias Alert */}
                    {selectedPatientAlergias && (
                      <div className="mt-3 px-4 py-3 bg-red-50 border border-red-200 rounded-xl">
                        <div className="flex items-start gap-3">
                          <div className="flex-shrink-0 w-8 h-8 bg-red-100 rounded-full flex items-center justify-center">
                            <AlertTriangle className="h-4 w-4 text-red-600" />
                          </div>
                          <div className="flex-1">
                            <h4 className="text-sm font-bold text-red-900 mb-1">ALERGIAS DEL PACIENTE</h4>
                            <p className="text-sm text-red-700 whitespace-pre-line">{selectedPatientAlergias}</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

              </div>
            ) : (
              <div className="px-4 py-3 bg-dental-50 border border-dental-200 rounded-xl">
                <div className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-dental-600" />
                  <span className="font-medium text-dental-900">{preselectedPatientName}</span>
                </div>
              </div>
            )}

            {/* Treatment */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Tratamiento *
              </label>
              <input
                type="text"
                list="tratamientos-list"
                value={formData.tratamiento}
                onChange={(e) => {
                  const selectedTratamiento = e.target.value;
                  const existingPrestacion = prestaciones?.find(p => p.nombre_personalizado === selectedTratamiento);
                  
                  setFormData({ 
                    ...formData, 
                    tratamiento: selectedTratamiento,
                    prestacion_usuario_id: existingPrestacion?.id || null
                  });
                }}
                className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                placeholder="Escribí o elegí un tratamiento..."
                maxLength={150}
                required
              />
              <datalist id="tratamientos-list">
                {tratamientosSugeridos.map((nombre) => (
                  <option key={nombre} value={nombre} />
                ))}
              </datalist>
              <p className="text-xs text-gray-500 mt-1">
                Podés escribir cualquier tratamiento. Si no existe, se crea automáticamente
              </p>
            </div>

            {/* Amount */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Total (ARS) *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-semibold">$</span>
                <InputMonto
                  value={formData.monto_ars}
                  onValueChange={(monto_ars) => setFormData((prev) => ({ ...prev, monto_ars }))}
                  placeholder="0"
                  aria-label="Total en pesos"
                  className="w-full pl-8 pr-3 py-2 sm:pr-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  required
                />
              </div>
            </div>

            {!editingConsulta && (
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Abonado ahora (ARS) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-semibold">$</span>
                  <InputMonto
                    value={formData.monto_abonado}
                    onValueChange={(monto_abonado) => setFormData((prev) => ({ ...prev, monto_abonado }))}
                    placeholder="0 si todavía no pagó"
                    aria-label="Abonado ahora en pesos"
                    required
                    className="w-full pl-8 pr-3 py-2 sm:pr-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  />
                </div>
                <p className="text-xs mt-1 font-medium text-amber-700">
                  Saldo: {formatPesos(Math.max(0, totalEscrito - abonadoEscrito))}
                  {totalEscrito > 0 && abonadoEscrito !== totalEscrito && (
                    <button
                      type="button"
                      onClick={() => {
                        hayCambios.current = true;
                        setFormData((prev) => ({ ...prev, monto_abonado: formatMontoAR(totalEscrito) }));
                      }}
                      className="ml-2 underline text-dental-700 hover:text-dental-900"
                    >
                      Pagó el total
                    </button>
                  )}
                </p>
              </div>
            )}

            {/* Payment method */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Medio de Pago *
              </label>
              <select
                value={formData.medio_pago}
                onChange={(e) => setFormData({ ...formData, medio_pago: e.target.value as any })}
                className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
              >
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="debito">Débito</option>
                <option value="credito">Crédito</option>
                <option value="mercadopago">Mercado Pago</option>
                <option value="otro">Otro</option>
              </select>
            </div>

            {/* Date */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Fecha de la Prestación *
              </label>
              <input
                type="date"
                value={formData.fecha_consulta}
                onChange={(e) => setFormData({ ...formData, fecha_consulta: e.target.value })}
                className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                required
              />
            </div>

            {/* Tooth Selection */}
            <div className="col-span-1 md:col-span-2 mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2 sm:mb-3">
                Dientes Tratados (Opcional)
              </label>
              <div className="bg-gradient-to-br from-cyan-50 to-blue-50 rounded-xl sm:rounded-2xl p-3 sm:p-4 border border-cyan-200">
                <p className="text-xs sm:text-sm text-gray-600 mb-3 text-center">
                  Tocá los dientes para marcar cuáles trataste
                </p>
              <div className="relative overflow-x-auto overflow-y-visible pb-2" style={{ minHeight: '320px' }}>
                <div className="min-w-[800px] scale-75 sm:scale-90 md:scale-100 origin-top">
                  <Odontograma
                    selectedTeeth={selectedTeeth}
                    onToothClick={handleToothClick}
                    selectable={true}
                    showTooltip={true}
                  />
                </div>
              </div>
                {selectedTeeth.length > 0 && (
                  <div className="mt-3 p-2 sm:p-3 bg-blue-100 rounded-lg">
                    <p className="text-xs sm:text-sm font-semibold text-blue-900">
                      ✓ Dientes seleccionados: {[...selectedTeeth].sort((a, b) => a - b).join(', ')}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Observaciones */}
            <div className="col-span-1 md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Observaciones (Opcional)
              </label>
              <textarea
                value={formData.observaciones || ''}
                onChange={(e) => setFormData({ ...formData, observaciones: e.target.value })}
                className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent resize-none"
                rows={3}
                maxLength={MAX_OBSERVACIONES}
                placeholder="Ej: Material utilizado, procedimiento específico, indicaciones al paciente..."
              />
              <p className="text-xs text-gray-500 mt-1">
                Describí características específicas de la prestación por diente
              </p>
              {largoObservaciones >= MAX_OBSERVACIONES - 100 && (
                <p className="text-xs text-amber-700 mt-1" aria-live="polite">
                  {largoObservaciones} de {MAX_OBSERVACIONES} caracteres
                </p>
              )}
            </div>

            {/* Buttons */}
            <div className="col-span-1 md:col-span-2 flex flex-col sm:flex-row gap-2 sm:gap-3 pt-4 sticky bottom-0 bg-white/95 backdrop-blur-md -mx-4 sm:-mx-6 md:-mx-8 px-4 sm:px-6 md:px-8 pb-4 -mb-6 rounded-b-2xl sm:rounded-b-3xl border-t-2 border-gray-300 shadow-xl z-30">
              <button
                type="button"
                onClick={intentarCerrar}
                className="flex-1 px-4 py-2.5 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-lg sm:rounded-xl text-gray-700 font-medium hover:bg-gray-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="flex-1 px-4 py-2.5 sm:py-3 text-sm sm:text-base bg-gradient-to-r from-dental-500 to-dental-600 text-white rounded-lg sm:rounded-xl font-bold hover:from-dental-600 hover:to-dental-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg"
              >
                {isSaving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      </motion.div>

      {/* Sub-modal for creating new patient */}
      <AddPacienteModal
        isOpen={showAddPacienteModal}
        onClose={() => setShowAddPacienteModal(false)}
        initialData={{
          nombre: formData.paciente_nombre,
          apellido: formData.paciente_apellido,
          dni: formData.paciente_dni
        }}
        onSuccess={(newPatient) => {
          // When patient is created, select it in the consulta form
          hayCambios.current = true;
          setFormData((prev) => ({
            ...prev,
            paciente_id: newPatient.id,
            paciente_nombre: newPatient.nombre,
            paciente_apellido: newPatient.apellido,
            paciente_dni: newPatient.dni || ''
          }));
          setSelectedPatientAlergias(newPatient.alergias || '');
          setPatientSearchTerm(etiquetaPaciente(newPatient));
          setShowAddPacienteModal(false);
        }}
      />
    </AnimatePresence>
  );
};

export default AddConsultaModal;
