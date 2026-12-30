import React, { useEffect, useMemo, useState } from 'react';
import { formatMontoAR } from '@/utils/dinero';
import { useQuery } from 'react-query';
import { useLocation, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { pacientesService, consultasService, presupuestosService, pagosService, turnosService } from '@/services';
import LoadingSpinner from '@/components/LoadingSpinner';
import AnimatedCard from '@/components/AnimatedCard';
import Odontograma from '@/components/Odontograma';
import { motion } from 'framer-motion';
import { ArrowLeft, Calendar, Activity, CreditCard, FileText, Plus, Sparkles, User, Edit, Phone, Mail, MessageCircle, MapPin, Hash, CalendarPlus, CalendarCheck, AlertTriangle, X, Download, Check, Ban, Wallet } from 'lucide-react';
import ClinicalNotesModal from '@/components/ClinicalNotesModal';
import AddConsultaModal from '@/components/AddConsultaModal';
import AddPacienteModal from '@/components/AddPacienteModal';
import AddPresupuestoModal from '@/components/AddPresupuestoModal';
import RegistrarPagoModal from '@/components/RegistrarPagoModal';
import TratamientosPreviosModal from '@/components/TratamientosPreviosModal';
import AceptarPresupuestoModal from '@/components/AceptarPresupuestoModal';
import { Consulta, DeudaTratamiento, Presupuesto } from '@/types';
import QuickAppointmentModal from '@/components/QuickAppointmentModal';
import toast from 'react-hot-toast';
import { formatDateToDDMMYYYY, calculateAge, formatDateToShortLocal, formatDateToLongLocal } from '@/utils/dateFormat';
import { confirmDialog } from '@/components/ConfirmDialog';
import { useAppMode } from '@/contexts/AppModeContext';
import { mostrarErrorDeApi } from '@/services/pacientes';
import { hoyLocalISO, parseFechaLocal } from '@/utils/fechas';

// Cuántas prestaciones se muestran de entrada y cuántas suma cada "Mostrar más".
const HISTORIAL_POR_TANDA = 20;

const SIN_CONSULTAS: Consulta[] = [];

// El mismo corte que las clases md: de Tailwind.
const PANTALLA_ANCHA = '(min-width: 768px)';

const usePantallaAncha = (): boolean => {
  const [ancha, setAncha] = useState(() => window.matchMedia(PANTALLA_ANCHA).matches);
  useEffect(() => {
    const media = window.matchMedia(PANTALLA_ANCHA);
    const actualizar = () => setAncha(media.matches);
    actualizar();
    media.addEventListener('change', actualizar);
    return () => media.removeEventListener('change', actualizar);
  }, []);
  return ancha;
};

/** Enter o espacio sobre el elemento enfocado, sin contar los botones que tenga adentro. */
const alActivarConTeclado = (accion: () => void) => (e: React.KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  accion();
};

/**
 * Número para wa.me. Los argentinos van como 549 + código de área + número; si no se puede
 * armar con seguridad (por ejemplo, falta el código de área) se dejan los dígitos como están.
 */
const numeroWhatsApp = (telefono: string): string => {
  const digitos = telefono.replace(/\D/g, '');
  let nacional = digitos.replace(/^00/, '');
  if (nacional.startsWith('54') && nacional.length >= 12) nacional = nacional.slice(2);
  else if (telefono.trim().startsWith('+') || digitos.startsWith('00')) return nacional;

  if (nacional.startsWith('9') && nacional.length >= 11) nacional = nacional.slice(1);
  nacional = nacional.replace(/^0/, '');

  // "11 15 2345-6789": el 15 va después del código de área (11, o 3 o 4 cifras en el resto del país).
  if (nacional.length === 12) {
    const largosDeArea = nacional.startsWith('11') ? [2] : [3, 4];
    const area = largosDeArea.find((largo) => nacional.slice(largo, largo + 2) === '15');
    if (area) nacional = nacional.slice(0, area) + nacional.slice(area + 2);
  }

  return /^(11|2\d|3\d)\d{8}$/.test(nacional) ? `549${nacional}` : digitos;
};

const PatientDashboardPage: React.FC = () => {
  const { patientId: patientIdParam } = useParams<{ patientId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { mode } = useAppMode();
  const pantallaAncha = usePantallaAncha();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedPeriod, setSelectedPeriod] = useState('all');
  const [showClinicalModal, setShowClinicalModal] = useState(false);
  const [showAddConsultaModal, setShowAddConsultaModal] = useState(false);
  const [showQuickAppointmentModal, setShowQuickAppointmentModal] = useState(false);
  const [showEditPacienteModal, setShowEditPacienteModal] = useState(false);
  const [showConsultaDetailsModal, setShowConsultaDetailsModal] = useState(false);
  const [editingConsulta, setEditingConsulta] = useState<any>(null);
  const [selectedConsulta, setSelectedConsulta] = useState<any>(null);
  const [selectedConsultationId, setSelectedConsultationId] = useState<number | null>(null);
  const [clinicalNotes, setClinicalNotes] = useState<any[]>([]);
  const [showPresupuestoModal, setShowPresupuestoModal] = useState(false);
  const [editingPresupuesto, setEditingPresupuesto] = useState<Presupuesto | null>(null);
  const [presupuestoAAceptar, setPresupuestoAAceptar] = useState<Presupuesto | null>(null);
  const [descargandoPdfId, setDescargandoPdfId] = useState<number | null>(null);
  const [rechazandoId, setRechazandoId] = useState<number | null>(null);
  const [showPagoModal, setShowPagoModal] = useState(false);
  const [pagoTratamiento, setPagoTratamiento] = useState<DeudaTratamiento | null>(null);
  const [showTratamientosPreviosModal, setShowTratamientosPreviosModal] = useState(false);
  const [tratamientoPrevioEditIndex, setTratamientoPrevioEditIndex] = useState<number | null>(null);

  const patientId = patientIdParam ? parseInt(patientIdParam, 10) : null;

  const volverALaLista = () => {
    const listaSearch = (location.state as { listaSearch?: string } | null)?.listaSearch;
    navigate(`/${mode}/pacientes${listaSearch ? `?${listaSearch}` : ''}`);
  };

  // Fetch patient by ID directly
  const { data: currentPatient, refetch: refetchPatients, isLoading: loadingPatients, error: patientError } = useQuery(
    ['paciente', patientId],
    () => pacientesService.getPaciente(patientId!),
    {
      enabled: !!patientId && !isNaN(patientId),
    }
  );

  const patientName = currentPatient ? `${currentPatient.nombre} ${currentPatient.apellido}` : null;

  // Fetch patient consultations by ID
  const { data: consultas = SIN_CONSULTAS, isLoading: loadingConsultas, isError: consultasError, refetch: refetchConsultas } = useQuery(
    ['patient-consultas', patientId],
    () => {
      if (patientId) {
        return consultasService.getConsultasByPacienteId(patientId);
      }
      return Promise.resolve([]);
    },
    { 
      enabled: !!patientId,
    }
  );

  const { data: presupuestos = [], isError: presupuestosError, refetch: refetchPresupuestos } = useQuery(
    ['patient-presupuestos', patientId],
    () => presupuestosService.getPresupuestos({ paciente_id: patientId!, limit: 100 }),
    { enabled: !!patientId }
  );

  // Turnos de hoy en adelante, para mostrar el próximo en la ficha
  const { data: turnosFuturos, refetch: refetchTurnos } = useQuery(
    ['turnos-paciente', patientId],
    () => turnosService.getTurnos({ paciente_id: patientId!, fecha_desde: hoyLocalISO(), limit: 50 }),
    { enabled: !!patientId }
  );

  const { data: deudaResumen } = useQuery(
    ['deuda-resumen', patientId],
    () => pagosService.getResumen(patientId!),
    { enabled: !!patientId }
  );

  useEffect(() => {
    if (searchParams.get('nuevoPresupuesto') === '1') {
      setEditingPresupuesto(null);
      setShowPresupuestoModal(true);
      searchParams.delete('nuevoPresupuesto');
      // Conservar el state: ahí viene la búsqueda de la lista a la que hay que volver.
      setSearchParams(searchParams, { replace: true, state: location.state });
    }
  }, [searchParams, setSearchParams, location.state]);

  // Próximo turno agendado que sigue en pie (la lista ya viene ordenada por fecha y hora)
  const nextAppointment = useMemo(
    () => turnosFuturos?.turnos.find((t) => t.estado === 'reservado' || t.estado === 'confirmado'),
    [turnosFuturos]
  );

  // Prestaciones del período, de la más nueva a la más vieja. Se arma una sola vez y la usan todas las secciones.
  const filteredConsultas = useMemo(() => {
    const now = new Date();
    const quarterStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);

    return consultas
      .filter((consulta) => {
        if (selectedPeriod === 'all') return true;
        const consultaDate = parseFechaLocal(consulta.fecha_consulta);
        if (!consultaDate) return false;

        switch (selectedPeriod) {
          case 'month':
            return consultaDate.getMonth() === now.getMonth() && consultaDate.getFullYear() === now.getFullYear();
          case 'quarter':
            return consultaDate >= quarterStart;
          case 'year':
            return consultaDate.getFullYear() === now.getFullYear();
          default:
            return true;
        }
      })
      // Las fechas son YYYY-MM-DD: ordenarlas como texto da el orden cronológico.
      .sort((a, b) => b.fecha_consulta.localeCompare(a.fecha_consulta));
  }, [consultas, selectedPeriod]);

  // Cuántas prestaciones se muestran en cada sección; vuelve a la primera tanda al cambiar de período o de paciente.
  const historialKey = `${patientId}|${selectedPeriod}`;
  const [tandas, setTandas] = useState({ key: historialKey, linea: HISTORIAL_POR_TANDA, historial: HISTORIAL_POR_TANDA });
  const tandasActuales =
    tandas.key === historialKey
      ? tandas
      : { key: historialKey, linea: HISTORIAL_POR_TANDA, historial: HISTORIAL_POR_TANDA };
  const consultasLinea = filteredConsultas.slice(0, tandasActuales.linea);
  const consultasHistorial = filteredConsultas.slice(0, tandasActuales.historial);
  const mostrarMas = (seccion: 'linea' | 'historial') =>
    setTandas({ ...tandasActuales, [seccion]: tandasActuales[seccion] + HISTORIAL_POR_TANDA });

  const botonMostrarMas = (seccion: 'linea' | 'historial') =>
    filteredConsultas.length > tandasActuales[seccion] && (
      <div className="mt-4 flex flex-col items-center gap-2">
        <p className="text-sm text-gray-600">
          Mostrando {tandasActuales[seccion]} de {filteredConsultas.length} prestaciones
        </p>
        <button
          onClick={() => mostrarMas(seccion)}
          className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
        >
          Mostrar más
        </button>
      </div>
    );

  const abrirDetalle = (consulta: Consulta) => {
    setSelectedConsulta(consulta);
    setShowConsultaDetailsModal(true);
  };

  // Calculate statistics (for charts)
  const totalConsultas = filteredConsultas.length;

  // Clinical notes handlers
  // const handleAddClinicalNote = (consultationId: number) => {
  //   setSelectedConsultationId(consultationId);
  //   setShowClinicalModal(true);
  // };

  const handleQuitarTratamientoPrevio = async (index: number) => {
    const lista = currentPatient?.tratamientos_previos || [];
    const item = lista[index];
    if (!patientId || !item) return;
    if (!(await confirmDialog({ title: `¿Eliminar "${item.descripcion}"?`, message: `Se quita del diente #${item.diente}.`, confirmLabel: 'Eliminar', tone: 'danger' }))) return;
    try {
      await pacientesService.updateTratamientosPrevios(patientId, lista.filter((_, i) => i !== index));
      toast.success('Tratamiento previo eliminado');
      refetchPatients();
    } catch (error) {
      mostrarErrorDeApi(error, 'No se pudo eliminar el tratamiento previo');
    }
  };

  const handleDescargarPdf = async (presupuesto: Presupuesto) => {
    setDescargandoPdfId(presupuesto.id);
    try {
      await presupuestosService.downloadPdf(presupuesto.id, presupuesto.titulo);
    } catch (error) {
      mostrarErrorDeApi(error, 'No se pudo descargar el PDF. Probá de nuevo.');
    } finally {
      setDescargandoPdfId(null);
    }
  };

  const handleRechazarPresupuesto = async (presupuesto: Presupuesto) => {
    const confirmed = await confirmDialog({
      title: `¿Rechazar el presupuesto "${presupuesto.titulo}"?`,
      message: 'Queda guardado como rechazado y ya no se puede editar ni aceptar.',
      confirmLabel: 'Rechazar',
      tone: 'danger',
    });
    if (!confirmed) return;
    setRechazandoId(presupuesto.id);
    try {
      await presupuestosService.updatePresupuesto(presupuesto.id, { estado: 'rechazado' });
      toast.success('Presupuesto rechazado');
      refetchPresupuestos();
    } catch (error) {
      mostrarErrorDeApi(error, 'No se pudo rechazar el presupuesto');
    } finally {
      setRechazandoId(null);
    }
  };

  const handleSaveClinicalNote = (note: any) => {
    // In a real app, this would save to the backend
    const newNote = {
      ...note,
      id: Date.now(),
      created_at: new Date().toISOString()
    };
    setClinicalNotes([...clinicalNotes, newNote]);
  };
  
  // Get treatment frequency
  const tratamientos = useMemo(() => filteredConsultas.reduce((acc, consulta) => {
    const tratamiento = consulta.prestacion_usuario?.nombre_personalizado || 'Sin especificar';
    acc[tratamiento] = (acc[tratamiento] || 0) + 1;
    return acc;
  }, {} as Record<string, number>), [filteredConsultas]);


  // Get treated teeth from all consultations
  const treatedTeeth = useMemo(() => {
    const teeth = new Set<number>();
    filteredConsultas.forEach(consulta => {
      if (consulta.dientes_tratados && Array.isArray(consulta.dientes_tratados)) {
        consulta.dientes_tratados.forEach((tooth: number) => teeth.add(tooth));
      }
    });
    return Array.from(teeth);
  }, [filteredConsultas]);

  // Get payment methods
  const mediosPago = useMemo(() => filteredConsultas.reduce((acc, consulta) => {
    acc[consulta.medio_pago] = (acc[consulta.medio_pago] || 0) + 1;
    return acc;
  }, {} as Record<string, number>), [filteredConsultas]);

  // Early returns AFTER all hooks
  if (loadingPatients || loadingConsultas) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!currentPatient) {
    // Un id que no es un número tampoco es un paciente: la consulta ni se llega a hacer.
    const noExiste = !patientError || (patientError as { response?: { status?: number } }).response?.status === 404;
    return (
      <div className="text-center py-12">
        <h3 className="text-lg font-medium text-gray-900 mb-2">
          {noExiste ? 'Paciente no encontrado' : 'No se pudo cargar el paciente'}
        </h3>
        {!noExiste && <p className="text-gray-600 mb-4">Revisá tu conexión y probá de nuevo.</p>}
        <div className="flex flex-wrap justify-center gap-3">
          {!noExiste && (
            <button
              onClick={() => {
                refetchPatients();
                if (consultasError) refetchConsultas();
              }}
              className="btn-primary"
            >
              Reintentar
            </button>
          )}
          <button
            onClick={volverALaLista}
            className={
              noExiste
                ? 'btn-primary'
                : 'px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors'
            }
          >
            Volver a Pacientes
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Premium Header */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden bg-gradient-dental rounded-3xl p-8 text-white shadow-glow-dental"
      >
        <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full blur-3xl"></div>
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-white/5 rounded-full blur-2xl"></div>
        <div className="relative">
          <div className="flex items-center space-x-4 mb-6">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={volverALaLista}
              aria-label="Volver a Pacientes"
              title="Volver a Pacientes"
              className="p-2 bg-white/20 hover:bg-white/30 rounded-xl transition-colors backdrop-blur-sm"
            >
              <ArrowLeft className="h-5 w-5" />
            </motion.button>
            <div>
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 }}
                className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
              >
                <User className="h-8 w-8" />
                {patientName}
              </motion.h1>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="text-white/90 mt-1 text-lg"
              >
                Ficha del paciente
              </motion.p>
            </div>
          </div>
          
          <div className="flex items-center space-x-3">
            <select
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              aria-label="Período"
              className="form-input bg-white/20 border-white/30 text-white backdrop-blur-sm"
            >
              <option value="all" className="text-gray-900">Todos los períodos</option>
              <option value="month" className="text-gray-900">Este mes</option>
              <option value="quarter" className="text-gray-900">Este trimestre</option>
              <option value="year" className="text-gray-900">Este año</option>
            </select>
          </div>
        </div>
      </motion.div>

      {/* DNI Temporal Alert */}
      {currentPatient && currentPatient.dni && currentPatient.dni.startsWith('CSV-') && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="bg-amber-50 border-l-4 border-amber-500 rounded-lg p-4 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <h4 className="text-sm font-bold text-amber-900 mb-1">
                DNI Temporal Detectado
              </h4>
              <p className="text-sm text-amber-800 mb-3">
                Este paciente fue importado desde un archivo CSV sin DNI. 
                Se generó un DNI temporal (<code className="bg-amber-100 px-1.5 py-0.5 rounded text-xs">{currentPatient.dni}</code>) para identificarlo.
              </p>
              <p className="text-sm text-amber-800 mb-3">
                <strong>Recomendación:</strong> Actualizá el DNI real del paciente para mantener registros precisos y evitar duplicados.
              </p>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setShowEditPacienteModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
              >
                <Edit className="h-4 w-4" />
                Actualizar DNI Ahora
              </motion.button>
            </div>
          </div>
        </motion.div>
      )}

      {/* Quick Info & Actions Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Patient Quick Info */}
        <AnimatedCard delay={0.05}>
          <div className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm h-full">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <User className="h-4 w-4 text-blue-600" />
                Información del Paciente
              </h3>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  if (!currentPatient) {
                    toast.error('Esperando datos del paciente...');
                    return;
                  }
                  setShowEditPacienteModal(true);
                }}
                className="text-blue-600 hover:text-blue-700 p-1.5 hover:bg-blue-50 rounded-lg transition-colors"
                title="Editar información del paciente"
              >
                <Edit className="h-4 w-4" />
              </motion.button>
            </div>
            
            {currentPatient && (
              <div className="grid grid-cols-2 gap-2">
                {currentPatient.dni && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
                    <Hash className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">DNI</p>
                      <p className="text-sm font-bold text-gray-900 truncate">{currentPatient.dni}</p>
                    </div>
                  </div>
                )}
                {currentPatient.fecha_nacimiento && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
                    <Calendar className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">Nacimiento</p>
                      <p className="text-sm font-bold text-gray-900">
                        {formatDateToDDMMYYYY(currentPatient.fecha_nacimiento)}
                      </p>
                      <p className="text-xs text-gray-500">
                        {calculateAge(currentPatient.fecha_nacimiento)} años
                      </p>
                    </div>
                  </div>
                )}
                {(currentPatient.obra_social || currentPatient.numero_afiliado) && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg col-span-2">
                    <CreditCard className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">Obra Social</p>
                      <p className="text-sm font-bold text-gray-900 truncate">
                        {currentPatient.obra_social}
                        {currentPatient.numero_afiliado && (
                          <span className="text-xs text-gray-500 ml-2">
                            N° {currentPatient.numero_afiliado}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                )}
                {currentPatient.telefono && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
                    <Phone className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">Teléfono</p>
                      <p className="text-sm font-bold text-gray-900 truncate">{currentPatient.telefono}</p>
                    </div>
                  </div>
                )}
                {currentPatient.email && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg col-span-2">
                    <Mail className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">Email</p>
                      <p className="text-sm font-bold text-gray-900 truncate">{currentPatient.email}</p>
                    </div>
                  </div>
                )}
                {currentPatient.direccion && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg col-span-2">
                    <MapPin className="h-4 w-4 text-gray-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">Dirección</p>
                      <p className="text-sm font-bold text-gray-900 truncate">{currentPatient.direccion}</p>
                    </div>
                  </div>
                )}
                {currentPatient.contacto_emergencia && (
                  <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg col-span-2">
                    <Phone className="h-4 w-4 text-red-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-red-500">Contacto de Emergencia</p>
                      <p className="text-sm font-bold text-gray-900 truncate">{currentPatient.contacto_emergencia}</p>
                    </div>
                  </div>
                )}
                {currentPatient.observaciones_medicas && (
                  <div className="flex items-center gap-2 p-2 bg-yellow-50 rounded-lg col-span-2">
                    <FileText className="h-4 w-4 text-yellow-600" />
                    <div className="min-w-0">
                      <p className="text-xs text-yellow-600 font-semibold">Observaciones Médicas</p>
                      <p className="text-sm text-yellow-900">{currentPatient.observaciones_medicas}</p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </AnimatedCard>

        {/* Quick Actions & Next Appointment */}
        <AnimatedCard delay={0.15}>
          <div className="bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl p-4 text-white shadow-lg h-full">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Sparkles className="h-4 w-4" />
                Acciones Rápidas
              </h3>
              {nextAppointment && (
                <span className="text-xs bg-white/20 px-2 py-1 rounded-full flex items-center gap-1 whitespace-nowrap">
                  <CalendarCheck className="h-3 w-3" />
                  Próximo turno: {formatDateToShortLocal(nextAppointment.fecha)} {nextAppointment.hora_inicio.slice(0, 5)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  setEditingPresupuesto(null);
                  setShowPresupuestoModal(true);
                }}
                className="bg-white/20 hover:bg-white/30 backdrop-blur-sm p-3 rounded-lg flex flex-col items-center justify-center gap-1 transition-all border border-white/30"
              >
                <FileText className="h-5 w-5" />
                <p className="font-bold text-xs">Presupuesto</p>
              </motion.button>

              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setShowQuickAppointmentModal(true)}
                className="bg-white/20 hover:bg-white/30 backdrop-blur-sm p-3 rounded-lg flex flex-col items-center justify-center gap-1 transition-all border border-white/30"
              >
                <CalendarPlus className="h-5 w-5" />
                <p className="font-bold text-xs">Agendar</p>
              </motion.button>

              {currentPatient?.telefono && (
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => window.open(`tel:${currentPatient.telefono}`)}
                  className="bg-white/20 hover:bg-white/30 backdrop-blur-sm p-3 rounded-lg flex flex-col items-center justify-center gap-1 transition-all border border-white/30"
                >
                  <Phone className="h-5 w-5" />
                  <p className="font-bold text-xs">Llamar</p>
                </motion.button>
              )}

              {currentPatient?.telefono && (
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => window.open(`https://wa.me/${numeroWhatsApp(currentPatient.telefono || '')}`)}
                  className="bg-white/20 hover:bg-white/30 backdrop-blur-sm p-3 rounded-lg flex flex-col items-center justify-center gap-1 transition-all border border-white/30"
                >
                  <MessageCircle className="h-5 w-5" />
                  <p className="font-bold text-xs">WhatsApp</p>
                </motion.button>
              )}

              {currentPatient?.email && (
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => window.open(`mailto:${currentPatient.email}`)}
                  className="bg-white/20 hover:bg-white/30 backdrop-blur-sm p-3 rounded-lg flex flex-col items-center justify-center gap-1 transition-all border border-white/30"
                >
                  <Mail className="h-5 w-5" />
                  <p className="font-bold text-xs">Email</p>
                </motion.button>
              )}
            </div>
          </div>
        </AnimatedCard>
      </div>

      {/* Medical Info Alert - Alergias y Medicamentos */}
      {currentPatient && (currentPatient.alergias || currentPatient.medicamentos_actuales) && (
        <AnimatedCard delay={0.15}>
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-gradient-to-r from-red-50 to-orange-50 border border-red-300 rounded-xl p-3 shadow-sm"
          >
            <div className="flex items-start gap-2">
              <div className="bg-red-500 p-1.5 rounded-lg flex-shrink-0">
                <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-bold text-red-900 mb-2 flex items-center gap-2">
                  Información Médica Importante
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {currentPatient.alergias && (
                    <div className="bg-white/60 rounded-lg p-2 border border-red-200">
                      <p className="text-xs font-bold text-red-800 mb-1 flex items-center gap-1">
                        Alergias
                      </p>
                      <p className="text-xs text-red-900">{currentPatient.alergias}</p>
                    </div>
                  )}
                  {currentPatient.medicamentos_actuales && (
                    <div className="bg-white/60 rounded-lg p-2 border border-orange-200">
                      <p className="text-xs font-bold text-orange-800 mb-1 flex items-center gap-1">
                        Medicamentos
                      </p>
                      <p className="text-xs text-orange-900">{currentPatient.medicamentos_actuales}</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatedCard>
      )}

      {deudaResumen && deudaResumen.total_por_cobrar > 0 && (
        <AnimatedCard delay={0.12}>
          <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-amber-900 flex items-center gap-2">
                <Wallet className="h-4 w-4" />
                Saldo pendiente
              </h3>
              <span className="text-2xl font-bold text-amber-700">
                ${deudaResumen.total_por_cobrar.toLocaleString('es-AR', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="space-y-2">
              {deudaResumen.por_tratamiento.map((item) => (
                <div key={item.consulta_id} className="flex items-center justify-between bg-white/70 rounded-lg p-2 text-sm">
                  <div>
                    <p className="font-semibold text-gray-900">{item.tratamiento}</p>
                    <p className="text-xs text-gray-500">
                      Total ${formatMontoAR(item.monto_total)} · Abonado ${formatMontoAR(item.monto_abonado)}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setPagoTratamiento(item);
                      setShowPagoModal(true);
                    }}
                    className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-semibold"
                  >
                    Registrar pago
                  </button>
                </div>
              ))}
            </div>
          </div>
        </AnimatedCard>
      )}

      {/* Odontograma Visual */}
      <AnimatedCard delay={0.3}>
        <div className="relative z-30 bg-gradient-to-br from-cyan-50 via-blue-50 to-indigo-50 rounded-xl p-4 border border-cyan-200 shadow-sm overflow-visible">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-base font-bold bg-gradient-to-r from-cyan-600 to-blue-600 bg-clip-text text-transparent flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-600" />
              Odontograma
            </h3>
            <button
              onClick={() => {
                setTratamientoPrevioEditIndex(null);
                setShowTratamientosPreviosModal(true);
              }}
              className="px-3 py-1.5 bg-red-500 text-white rounded-lg hover:bg-red-600 text-xs font-medium transition-colors flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Tratamientos previos
            </button>
          </div>
          <div className="overflow-visible">
            <Odontograma 
              treatedTeeth={treatedTeeth} 
              consultations={filteredConsultas}
              preexistingTreatments={currentPatient?.tratamientos_previos || []}
            />
          </div>
          <div className="flex flex-wrap justify-center gap-4 mt-4 text-xs text-gray-600">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-red-500"></span>
              Ya lo tenía al llegar
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-green-500"></span>
              Tratado en el consultorio
            </span>
          </div>
          {(currentPatient?.tratamientos_previos?.length ?? 0) > 0 && (
            <div className="mt-4 bg-white/70 border border-red-200 rounded-lg p-3">
              <p className="text-xs font-semibold text-red-700 uppercase mb-2">
                Estado al llegar (primera visita)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(currentPatient?.tratamientos_previos || [])
                  .map((t, index) => ({ ...t, index }))
                  .sort((a, b) => a.diente - b.diente)
                  .map(t => (
                    <span key={t.index} className="flex items-center gap-1 pl-2 pr-1 py-0.5 bg-red-50 border border-red-200 rounded-md text-xs text-gray-800">
                      <span>
                        <span className="font-bold text-red-600">#{t.diente}</span> {t.descripcion}
                      </span>
                      <button
                        onClick={() => {
                          setTratamientoPrevioEditIndex(t.index);
                          setShowTratamientosPreviosModal(true);
                        }}
                        className="p-1.5 text-gray-400 hover:text-blue-600 transition-colors"
                        title="Editar"
                        aria-label={`Editar el tratamiento previo del diente ${t.diente}`}
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleQuitarTratamientoPrevio(t.index)}
                        className="p-1.5 text-gray-400 hover:text-red-600 transition-colors"
                        title="Eliminar"
                        aria-label={`Eliminar el tratamiento previo del diente ${t.diente}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
              </div>
            </div>
          )}
        </div>
      </AnimatedCard>

      {/* Historia Clínica Visual */}
      {filteredConsultas.length > 0 && (
        <AnimatedCard delay={0.25}>
          <div className="glass rounded-xl shadow-sm p-4 border border-white/20">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Activity className="h-4 w-4 text-pink-500" />
                <span className="gradient-text">Historia Clínica</span>
              </h3>
            </div>

            {/* Timeline de Tratamientos */}
            <div className="relative">
              {/* Línea vertical */}
              <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-gradient-to-b from-pink-500 via-purple-500 to-blue-500"></div>
              
              <div className="space-y-3">
                {consultasLinea.map((consulta, index) => (
                    <motion.div
                      key={consulta.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      // Con tope: con 100 prestaciones la última tardaba 5 segundos en aparecer.
                      transition={{ delay: Math.min(index % HISTORIAL_POR_TANDA, 8) * 0.05 }}
                      className="relative pl-12"
                    >
                      {/* Punto en la línea */}
                      <div className="absolute left-3 top-2 w-3 h-3 rounded-full bg-gradient-to-br from-pink-500 to-purple-600 border-2 border-white shadow-md z-10"></div>
                      
                      {/* Card del tratamiento */}
                      <motion.div
                        whileHover={{ scale: 1.01, x: 3 }}
                        onClick={() => abrirDetalle(consulta)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={alActivarConTeclado(() => abrirDetalle(consulta))}
                        className="bg-white rounded-lg p-3 border border-gray-200 shadow-sm hover:shadow-md transition-all cursor-pointer"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span className="text-xs font-bold text-gray-500 whitespace-nowrap">
                                {formatDateToShortLocal(consulta.fecha_consulta)}
                              </span>
                              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                                consulta.estado === 'completada' ? 'bg-green-100 text-green-700' :
                                consulta.estado === 'pendiente' ? 'bg-yellow-100 text-yellow-700' :
                                'bg-red-100 text-red-700'
                              }`}>
                                {consulta.estado}
                              </span>
                              <h4 className="text-sm font-bold text-gray-900 truncate">
                                {consulta.prestacion_usuario?.nombre_personalizado || 'Sin especificar'}
                              </h4>
                            </div>
                            <div className="flex items-center gap-3 text-xs text-gray-600">
                              {consulta.dientes_tratados && consulta.dientes_tratados.length > 0 && (
                                <span className="flex items-center gap-1">
                                  {[...consulta.dientes_tratados].sort((a, b) => a - b).join(', ')}
                                </span>
                              )}
                              <span className="flex items-center gap-1 font-bold text-sm">
                                ${consulta.monto_ars.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                              <span className="text-xs">
                                {consulta.medio_pago}
                              </span>
                            </div>
                          </div>
                          {consulta.observaciones && (
                            <div className="text-xs text-gray-600 bg-blue-50 border border-blue-200 rounded px-2 py-1">
                              <span className="line-clamp-1">{consulta.observaciones}</span>
                              <span className="text-blue-600 text-xs ml-1">→ Tocá para ver más</span>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    </motion.div>
                  ))}
              </div>
            </div>
            {botonMostrarMas('linea')}
          </div>
        </AnimatedCard>
      )}

      {/* Treatment Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <AnimatedCard delay={0.35}>
          <div className="glass rounded-2xl shadow-soft p-6 border border-white/20 h-full">
            <h3 className="text-xl font-bold mb-5 flex items-center gap-2">
              <div className="bg-gradient-to-r from-blue-500 to-cyan-500 p-2 rounded-xl">
                <Activity className="h-5 w-5 text-white" />
              </div>
              <span className="gradient-text">Tratamientos Realizados</span>
            </h3>
            <div className="space-y-4">
              {Object.entries(tratamientos)
                .sort(([,a], [,b]) => b - a)
                .slice(0, 5)
                .map(([tratamiento, cantidad], index) => (
                  <motion.div
                    key={tratamiento}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.1 }}
                    className="bg-white/50 p-4 rounded-xl border border-gray-100 hover:shadow-md transition-all"
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm font-semibold text-gray-800 truncate flex-1 mr-3">{tratamiento}</span>
                      <div className="flex items-center gap-2">
                        <span className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-sm font-bold">{cantidad}</span>
                      </div>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-2.5">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${(cantidad / Math.max(...Object.values(tratamientos))) * 100}%` }}
                        transition={{ duration: 0.5, delay: index * 0.1 + 0.2 }}
                        className="bg-gradient-to-r from-blue-500 to-cyan-500 h-2.5 rounded-full"
                      ></motion.div>
                    </div>
                  </motion.div>
                ))}
            </div>
          </div>
        </AnimatedCard>

        <AnimatedCard delay={0.4}>
          <div className="glass rounded-2xl shadow-soft p-6 border border-white/20 h-full">
            <h3 className="text-xl font-bold mb-5 flex items-center gap-2">
              <div className="bg-gradient-to-r from-green-500 to-emerald-500 p-2 rounded-xl">
                <CreditCard className="h-5 w-5 text-white" />
              </div>
              <span className="gradient-text">Medios de Pago Utilizados</span>
            </h3>
            <div className="space-y-4">
              {Object.entries(mediosPago)
                .sort(([,a], [,b]) => b - a)
                .map(([medio, cantidad], index) => (
                  <motion.div
                    key={medio}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.1 }}
                    className="bg-white/50 p-4 rounded-xl border border-gray-100 hover:shadow-md transition-all"
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm font-semibold text-gray-800 capitalize">{medio}</span>
                      <div className="flex items-center gap-2">
                        <span className="bg-green-100 text-green-800 px-3 py-1 rounded-full text-sm font-bold">{cantidad}</span>
                      </div>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-2.5">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${(cantidad / totalConsultas) * 100}%` }}
                        transition={{ duration: 0.5, delay: index * 0.1 + 0.2 }}
                        className="bg-gradient-to-r from-green-500 to-emerald-500 h-2.5 rounded-full"
                      ></motion.div>
                    </div>
                  </motion.div>
                ))}
            </div>
          </div>
        </AnimatedCard>
      </div>

      <AnimatedCard delay={0.4}>
        <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-2xl font-bold flex items-center gap-3">
              <div className="bg-gradient-to-r from-teal-500 to-emerald-500 p-3 rounded-xl">
                <FileText className="h-6 w-6 text-white" />
              </div>
              <span className="gradient-text">Presupuestos</span>
            </h3>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                setEditingPresupuesto(null);
                setShowPresupuestoModal(true);
              }}
              className="btn-premium flex items-center gap-2 shadow-lg"
            >
              <Plus className="h-5 w-5" />
              <span className="hidden sm:inline">Nuevo presupuesto</span>
            </motion.button>
          </div>

          {presupuestosError && presupuestos.length === 0 ? (
            <div className="text-center py-6">
              <p className="text-gray-600 mb-3">No se pudieron cargar los presupuestos.</p>
              <button onClick={() => refetchPresupuestos()} className="btn-primary">
                Reintentar
              </button>
            </div>
          ) : presupuestos.length === 0 ? (
            <p className="text-gray-500 text-center py-6">Todavía no hay presupuestos para este paciente.</p>
          ) : (
            <div className="space-y-3">
              {presupuestos.map((presupuesto) => (
                <div key={presupuesto.id} className="bg-white rounded-xl border border-gray-200 p-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-gray-900">{presupuesto.titulo}</p>
                      <p className="text-sm text-gray-500">
                        Válido hasta {formatDateToDDMMYYYY(presupuesto.fecha_vencimiento)} · {presupuesto.dias_validez} días
                      </p>
                      <p className="text-lg font-bold text-teal-700 mt-1">
                        ${Number(presupuesto.total || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-1 rounded-full text-xs font-semibold capitalize ${
                        presupuesto.estado === 'aceptado' ? 'bg-green-100 text-green-800' :
                        presupuesto.estado === 'vencido' ? 'bg-red-100 text-red-800' :
                        presupuesto.estado === 'rechazado' ? 'bg-gray-100 text-gray-700' :
                        'bg-teal-100 text-teal-800'
                      }`}>
                        {presupuesto.estado}
                      </span>
                      <button
                        onClick={() => handleDescargarPdf(presupuesto)}
                        disabled={descargandoPdfId !== null}
                        className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg text-xs font-medium flex items-center gap-1 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" /> {descargandoPdfId === presupuesto.id ? 'Descargando...' : 'PDF'}
                      </button>
                      {presupuesto.estado !== 'aceptado' && presupuesto.estado !== 'rechazado' && (
                        <>
                          <button
                            onClick={() => {
                              setEditingPresupuesto(presupuesto);
                              setShowPresupuestoModal(true);
                            }}
                            className="px-3 py-1.5 bg-blue-50 text-blue-700 rounded-lg text-xs font-medium flex items-center gap-1"
                          >
                            <Edit className="h-3 w-3" /> Editar
                          </button>
                          <button
                            onClick={() => setPresupuestoAAceptar(presupuesto)}
                            disabled={rechazandoId === presupuesto.id}
                            className="px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-medium flex items-center gap-1 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" /> Aceptar
                          </button>
                          <button
                            onClick={() => handleRechazarPresupuesto(presupuesto)}
                            disabled={rechazandoId === presupuesto.id}
                            className="px-3 py-1.5 bg-red-50 text-red-700 rounded-lg text-xs font-medium flex items-center gap-1 disabled:opacity-50"
                          >
                            <Ban className="h-3 w-3" /> Rechazar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </AnimatedCard>

      {/* Consultation History */}
      <AnimatedCard delay={0.45}>
        <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-2xl font-bold flex items-center gap-3">
              <div className="bg-gradient-to-r from-purple-500 to-pink-500 p-3 rounded-xl">
                <FileText className="h-6 w-6 text-white" />
              </div>
              <span className="gradient-text">Historial de Prestaciones</span>
            </h3>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowAddConsultaModal(true)}
              className="btn-premium flex items-center gap-2 shadow-lg"
            >
              <Plus className="h-5 w-5" />
              <span className="hidden sm:inline">Nueva Prestación</span>
            </motion.button>
          </div>
        
        {filteredConsultas.length > 0 ? (
          <>
          {/* Desktop Table View */}
          {pantallaAncha ? (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tratamiento</th>
                  <th>Monto</th>
                  <th>Abonado</th>
                  <th>Saldo</th>
                  <th>Medio de Pago</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {consultasHistorial.map((consulta) => (
                    <tr 
                      key={consulta.id}
                      className="cursor-pointer hover:bg-blue-50 transition-colors"
                      onClick={() => abrirDetalle(consulta)}
                      tabIndex={0}
                      aria-label={`Ver la prestación del ${formatDateToDDMMYYYY(consulta.fecha_consulta)}`}
                      onKeyDown={alActivarConTeclado(() => abrirDetalle(consulta))}
                    >
                      <td>
                        {formatDateToDDMMYYYY(consulta.fecha_consulta)}
                      </td>
                      <td>
                        {consulta.prestacion_usuario?.nombre_personalizado || 'Sin especificar'}
                      </td>
                      <td className="font-medium">
                        ${formatMontoAR(consulta.monto_ars)} ARS
                      </td>
                      <td>
                        ${formatMontoAR(consulta.monto_abonado ?? consulta.monto_ars)}
                      </td>
                      <td className={(consulta.saldo || 0) > 0 ? 'font-bold text-amber-700' : 'text-gray-500'}>
                        ${formatMontoAR(consulta.saldo ?? 0)}
                      </td>
                      <td>
                        <span className="capitalize">{consulta.medio_pago}</span>
                      </td>
                      <td>
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                          consulta.estado === 'completada' ? 'bg-green-100 text-green-800' :
                          consulta.estado === 'pendiente' ? 'bg-yellow-100 text-yellow-800' :
                          'bg-red-100 text-red-800'
                        }`}>
                          {consulta.estado}
                        </span>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="flex gap-2">
                          <motion.button
                            whileHover={{ scale: 1.01 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={() => {
                              setEditingConsulta(consulta);
                              setShowAddConsultaModal(true);
                            }}
                            className="flex items-center gap-1 bg-gradient-to-r from-blue-500 to-indigo-500 hover:from-blue-600 hover:to-indigo-600 text-white px-3 py-1.5 rounded-lg text-sm font-medium shadow-sm transition-all"
                          >
                            <Edit className="h-4 w-4" />
                            <span>Editar</span>
                          </motion.button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          ) : (
          /* Mobile Card View */
          <div className="space-y-4">
            {consultasHistorial.map((consulta) => (
                <motion.div
                  key={consulta.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-white rounded-2xl p-4 border border-gray-200 shadow-sm cursor-pointer hover:border-blue-400 hover:shadow-lg transition-all"
                  onClick={() => abrirDetalle(consulta)}
                  tabIndex={0}
                  onKeyDown={alActivarConTeclado(() => abrirDetalle(consulta))}
                >
                  <div className="flex justify-between items-start mb-3">
                    <div>
                      <p className="text-sm text-gray-500 mb-1">
                        {formatDateToDDMMYYYY(consulta.fecha_consulta)}
                      </p>
                      <h4 className="font-bold text-gray-900">
                        {consulta.prestacion_usuario?.nombre_personalizado || 'Sin especificar'}
                      </h4>
                    </div>
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                      consulta.estado === 'completada' ? 'bg-green-100 text-green-800' :
                      consulta.estado === 'pendiente' ? 'bg-yellow-100 text-yellow-800' :
                      'bg-red-100 text-red-800'
                    }`}>
                      {consulta.estado}
                    </span>
                  </div>
                  
                  <div className="space-y-2 mb-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Monto:</span>
                      <span className="font-bold text-gray-900">${formatMontoAR(consulta.monto_ars)}</span>
                    </div>
                    {(consulta.saldo || 0) > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-600">Saldo:</span>
                        <span className="font-bold text-amber-700">${formatMontoAR(consulta.saldo)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Pago:</span>
                      <span className="capitalize text-gray-900">{consulta.medio_pago}</span>
                    </div>
                    {consulta.observaciones && (
                      <div className="pt-2 border-t border-gray-200">
                        <span className="text-gray-600 text-sm font-medium block mb-1">Vista previa:</span>
                        <p className="text-gray-700 text-xs bg-blue-50 rounded-lg p-2 border border-blue-200 line-clamp-2">
                          {consulta.observaciones}
                        </p>
                        <p className="text-xs text-blue-600 mt-1 font-medium">Tocá para ver más →</p>
                      </div>
                    )}
                  </div>
                  
                  <motion.button
                    whileTap={{ scale: 0.98 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingConsulta(consulta);
                      setShowAddConsultaModal(true);
                    }}
                    className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-blue-500 to-indigo-500 text-white px-4 py-2 rounded-xl text-sm font-medium shadow-sm"
                  >
                    <Edit className="h-4 w-4" />
                    <span>Editar</span>
                  </motion.button>
                </motion.div>
              ))}
          </div>
          )}
          {botonMostrarMas('historial')}
          </>
        ) : consultasError ? (
          <div className="text-center py-8">
            <AlertTriangle className="h-12 w-12 text-amber-500 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">No se pudieron cargar las prestaciones</h3>
            <p className="text-gray-600 mb-4">Revisá tu conexión y probá de nuevo.</p>
            <button onClick={() => refetchConsultas()} className="btn-primary">
              Reintentar
            </button>
          </div>
        ) : (
          <div className="text-center py-8">
            <Calendar className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">No hay prestaciones</h3>
            <p className="text-gray-600">
              {selectedPeriod === 'all' 
                ? 'Este paciente no tiene prestaciones registradas'
                : 'No hay prestaciones en el período seleccionado'
              }
            </p>
          </div>
        )}
        </div>
      </AnimatedCard>

      {/* Clinical Notes Modal */}
      {showClinicalModal && selectedConsultationId && (
        <ClinicalNotesModal
          isOpen={showClinicalModal}
          onClose={() => {
            setShowClinicalModal(false);
            setSelectedConsultationId(null);
          }}
          consultationId={selectedConsultationId}
          patientName={patientName || 'Paciente'}
          onSave={handleSaveClinicalNote}
        />
      )}

      {/* Add Consulta Modal */}
      <AddConsultaModal
        isOpen={showAddConsultaModal}
        onClose={() => {
          setShowAddConsultaModal(false);
          // Al guardar, el propio modal actualiza las prestaciones y la deuda.
          setEditingConsulta(null);
        }}
        editingConsulta={editingConsulta}
        preselectedPatientId={patientId || undefined}
        preselectedPatientName={patientName || undefined}
      />

      {patientId && (
        <AddPresupuestoModal
          isOpen={showPresupuestoModal}
          onClose={() => {
            setShowPresupuestoModal(false);
            setEditingPresupuesto(null);
          }}
          pacienteId={patientId}
          editingPresupuesto={editingPresupuesto}
        />
      )}

      {presupuestoAAceptar && (
        <AceptarPresupuestoModal
          presupuesto={presupuestoAAceptar}
          onClose={() => setPresupuestoAAceptar(null)}
        />
      )}

      {patientId && (
        <RegistrarPagoModal
          isOpen={showPagoModal}
          onClose={() => {
            setShowPagoModal(false);
            setPagoTratamiento(null);
          }}
          pacienteId={patientId}
          tratamiento={pagoTratamiento}
        />
      )}

      {patientId && showTratamientosPreviosModal && (
        <TratamientosPreviosModal
          pacienteId={patientId}
          initial={currentPatient?.tratamientos_previos || []}
          initialEditIndex={tratamientoPrevioEditIndex}
          onClose={() => setShowTratamientosPreviosModal(false)}
          onSaved={() => {
            setShowTratamientosPreviosModal(false);
            refetchPatients();
          }}
        />
      )}

      {/* Quick Appointment Modal */}
      {patientId && patientName ? (
        <QuickAppointmentModal
          isOpen={showQuickAppointmentModal}
          onClose={() => setShowQuickAppointmentModal(false)}
          patientId={patientId}
          patientName={patientName}
          onSuccess={() => {
            setShowQuickAppointmentModal(false);
            refetchTurnos();
          }}
        />
      ) : showQuickAppointmentModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[60]">
          <div className="bg-white rounded-2xl p-6 text-center">
            <p className="text-gray-600 mb-4">Cargando información del paciente...</p>
            <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
          </div>
        </div>
      )}

      {/* Edit Paciente Modal */}
      <AddPacienteModal
        isOpen={showEditPacienteModal}
        onClose={() => setShowEditPacienteModal(false)}
        editingPatientId={patientId || undefined}
        initialData={currentPatient ? {
          nombre: currentPatient.nombre,
          apellido: currentPatient.apellido,
          dni: currentPatient.dni,
          email: currentPatient.email,
          telefono: currentPatient.telefono,
          fecha_nacimiento: currentPatient.fecha_nacimiento,
          obra_social: currentPatient.obra_social,
          numero_afiliado: currentPatient.numero_afiliado,
          direccion: currentPatient.direccion,
          contacto_emergencia: currentPatient.contacto_emergencia,
          alergias: currentPatient.alergias,
          medicamentos_actuales: currentPatient.medicamentos_actuales,
          observaciones_medicas: currentPatient.observaciones_medicas
        } : undefined}
        onSuccess={() => setShowEditPacienteModal(false)}
      />

      {/* Consulta Details Modal */}
      {showConsultaDetailsModal && selectedConsulta && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[60]" onClick={() => setShowConsultaDetailsModal(false)}>
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.9, opacity: 0, y: 20 }}
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-6 pb-4 border-b-2 border-gray-200">
              <div>
                <h3 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
                  <FileText className="h-6 w-6 text-blue-600" />
                  Detalles de la Prestación
                </h3>
                <p className="text-sm text-gray-500 mt-1">
                  {formatDateToLongLocal(selectedConsulta.fecha_consulta)}
                </p>
              </div>
              <button
                onClick={() => setShowConsultaDetailsModal(false)}
                aria-label="Cerrar"
                className="text-gray-400 hover:text-gray-600 transition-colors p-2 hover:bg-gray-100 rounded-lg"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            {/* Content */}
            <div className="space-y-4">
              {/* Tratamiento */}
              <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl p-4 border border-blue-200">
                <label className="text-sm font-semibold text-blue-800 block mb-1">Tratamiento</label>
                <p className="text-lg font-bold text-blue-900">
                  {selectedConsulta.prestacion_usuario?.nombre_personalizado || 'Sin especificar'}
                </p>
              </div>

              {/* Info Grid */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
                  <label className="text-xs font-semibold text-gray-600 block mb-1">Total</label>
                  <p className="text-xl font-bold text-gray-900">
                    ${formatMontoAR(selectedConsulta.monto_ars)}
                  </p>
                </div>
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
                  <label className="text-xs font-semibold text-gray-600 block mb-1">Abonado / Saldo</label>
                  <p className="text-xl font-bold text-gray-900">
                    ${formatMontoAR(selectedConsulta.monto_abonado ?? selectedConsulta.monto_ars)}
                    {(selectedConsulta.saldo ?? 0) > 0 && (
                      <span className="text-sm font-medium text-amber-700 ml-2">
                        debe ${formatMontoAR(selectedConsulta.saldo)}
                      </span>
                    )}
                  </p>
                </div>
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
                  <label className="text-xs font-semibold text-gray-600 block mb-1">Medio de Pago</label>
                  <p className="text-xl font-bold text-gray-900 capitalize">
                    {selectedConsulta.medio_pago}
                  </p>
                </div>
              </div>

              {/* Estado */}
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
                <label className="text-xs font-semibold text-gray-600 block mb-2">Estado</label>
                <span className={`inline-flex px-3 py-1 rounded-full text-sm font-semibold ${
                  selectedConsulta.estado === 'completada' ? 'bg-green-100 text-green-800' :
                  selectedConsulta.estado === 'pendiente' ? 'bg-yellow-100 text-yellow-800' :
                  'bg-red-100 text-red-800'
                }`}>
                  {selectedConsulta.estado}
                </span>
              </div>

              {/* Dientes Tratados */}
              {selectedConsulta.dientes_tratados && selectedConsulta.dientes_tratados.length > 0 && (
                <div className="bg-purple-50 rounded-xl p-4 border border-purple-200">
                  <label className="text-sm font-semibold text-purple-800 block mb-2">Dientes Tratados</label>
                  <div className="flex flex-wrap gap-2">
                    {selectedConsulta.dientes_tratados.map((diente: number) => (
                      <span key={diente} className="bg-purple-200 text-purple-900 px-3 py-1 rounded-full text-sm font-bold">
                        {diente}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Observaciones */}
              {selectedConsulta.observaciones && (
                <div className="bg-green-50 rounded-xl p-4 border border-green-200">
                  <label className="text-sm font-semibold text-green-800 block mb-2">Observaciones del Tratamiento</label>
                  <p className="text-gray-800 whitespace-pre-wrap">
                    {selectedConsulta.observaciones}
                  </p>
                </div>
              )}

              {/* Descuento */}
              {selectedConsulta.descuento_aplicado > 0 && (
                <div className="bg-orange-50 rounded-xl p-4 border border-orange-200">
                  <label className="text-xs font-semibold text-orange-600 block mb-1">Descuento Aplicado</label>
                  <p className="text-lg font-bold text-orange-900">
                    {selectedConsulta.descuento_aplicado}%
                  </p>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-3 mt-6 pt-4 border-t-2 border-gray-200">
              {(selectedConsulta.saldo || 0) > 0 && (
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setPagoTratamiento({
                      consulta_id: selectedConsulta.id,
                      paciente_id: selectedConsulta.paciente_id,
                      paciente_nombre: patientName || '',
                      tratamiento: selectedConsulta.prestacion_usuario?.nombre_personalizado || 'Tratamiento',
                      fecha_consulta: selectedConsulta.fecha_consulta,
                      monto_total: selectedConsulta.monto_ars,
                      monto_abonado: selectedConsulta.monto_abonado ?? selectedConsulta.monto_ars,
                      saldo: selectedConsulta.saldo || 0,
                    });
                    setShowConsultaDetailsModal(false);
                    setShowPagoModal(true);
                  }}
                  className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-amber-500 to-orange-500 text-white px-4 py-3 rounded-xl font-semibold shadow-lg"
                >
                  <Wallet className="h-5 w-5" />
                  Registrar pago
                </motion.button>
              )}
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  setEditingConsulta(selectedConsulta);
                  setShowConsultaDetailsModal(false);
                  setShowAddConsultaModal(true);
                }}
                className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-blue-500 to-indigo-500 text-white px-4 py-3 rounded-xl font-semibold shadow-lg hover:shadow-xl transition-all"
              >
                <Edit className="h-5 w-5" />
                Editar Prestación
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setShowConsultaDetailsModal(false)}
                className="px-6 py-3 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-semibold transition-colors"
              >
                Cerrar
              </motion.button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};

export default PatientDashboardPage;
