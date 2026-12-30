import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, Plus, Settings, Link as LinkIcon, Clock, Sliders, X, Menu, User, Edit, AlertTriangle, RefreshCw } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { motion, AnimatePresence } from 'framer-motion';
import { useAppMode } from '../contexts/AppModeContext';
import CalendarioTurnos from '../components/turnos/CalendarioTurnos';
import QuickTurnoModal from '../components/turnos/QuickTurnoModal';
import ConfiguracionAvanzada from '../components/turnos/ConfiguracionAvanzada';
import { EstadoTurno, Turno, ConfiguracionTurnos } from '../types/turnos';
import * as turnosService from '../services/turnos';
import { avisarError } from '../services/turnos';
import { confirmDialog } from '@/components/ConfirmDialog';
import { fechaLocalISO, hoyLocalISO } from '@/utils/fechas';
import { formatDateToDDMMYYYY } from '@/utils/dateFormat';
import { mensajeDeError } from '@/utils/errores';

const ETIQUETAS_ESTADO: Record<EstadoTurno, string> = {
  disponible: 'Disponible',
  reservado: 'Reservado',
  confirmado: 'Confirmado',
  cancelado: 'Cancelado',
  completado: 'Completado',
  no_asistio: 'No asistió',
};

const INTERVALO_ACTUALIZACION = 30000; // 30 segundos

/** Cierra con Escape, salvo que haya una confirmación abierta adelante (Escape es para ella). */
function useCerrarConEscape(cerrar: () => void, activo = true) {
  useEffect(() => {
    if (!activo) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="alertdialog"]')) return;
      cerrar();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });
}

export default function TurnosPage() {
  const navigate = useNavigate();
  const { mode } = useAppMode();
  const [turnos, setTurnos] = useState<Turno[]>([]);
  // Mes ('YYYY-MM') al que corresponden `turnos`: si no es el que se está viendo, la agenda no se dibuja.
  const [mesCargado, setMesCargado] = useState<string | null>(null);
  const [errorCarga, setErrorCarga] = useState<{ mes: string; mensaje: string } | null>(null);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [showConfiguracion, setShowConfiguracion] = useState(false);
  const [showConfigAvanzada, setShowConfigAvanzada] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const [configuracion, setConfiguracion] = useState<ConfiguracionTurnos | null>(null);
  const [turnoSeleccionado, setTurnoSeleccionado] = useState<Turno | null>(null);
  const [quickTurnoData, setQuickTurnoData] = useState<{ fecha: string; hora: string } | null>(null);
  const [editingTurno, setEditingTurno] = useState<Turno | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [accionEnCurso, setAccionEnCurso] = useState(false);

  const mesVisible = fechaLocalISO(selectedDate).slice(0, 7);
  const mesVisibleRef = useRef(mesVisible);
  mesVisibleRef.current = mesVisible;
  const ultimoPedido = useRef(0);
  const fallaLaCarga = useRef(false);

  const turnosCargados = mesCargado === mesVisible;
  const mensajeErrorCarga = errorCarga?.mes === mesVisible ? errorCarga.mensaje : null;

  const loadTurnos = useCallback(async (manual = false) => {
    const pedido = ++ultimoPedido.current;
    const mesPedido = mesVisibleRef.current;
    const [anio, mes] = mesPedido.split('-').map(Number);
    if (manual) setIsRefreshing(true);

    try {
      const { turnos: data } = await turnosService.getTurnos({
        fecha_desde: `${mesPedido}-01`,
        fecha_hasta: fechaLocalISO(new Date(anio, mes, 0)),
        limit: 500,
      });
      // Si mientras tanto se pidió otra cosa (otro mes, otra actualización), esta respuesta ya es vieja.
      if (pedido !== ultimoPedido.current) return;
      fallaLaCarga.current = false;
      setTurnos(data);
      setMesCargado(mesPedido);
      setErrorCarga(null);
      if (manual) toast.success('Turnos actualizados');
    } catch (error: any) {
      if (pedido !== ultimoPedido.current) return;
      fallaLaCarga.current = true;
      const generico = 'Revisá tu conexión a internet y probá de nuevo en unos minutos.';
      setErrorCarga({
        mes: mesPedido,
        mensaje: error.response?.status < 500 ? mensajeDeError(error, generico) : generico,
      });
    } finally {
      if (manual) setIsRefreshing(false);
    }
  }, []);

  const loadConfiguracion = useCallback(async (): Promise<ConfiguracionTurnos | null> => {
    try {
      const config = await turnosService.getConfiguracion();
      setConfiguracion(config);
      return config;
    } catch (error) {
      avisarError(error, 'No pudimos cargar la configuración de turnos');
      return null;
    }
  }, []);

  useEffect(() => {
    loadTurnos();
  }, [mesVisible, loadTurnos]);

  useEffect(() => {
    loadConfiguracion();
  }, [loadConfiguracion]);

  // Actualización automática para mostrar los turnos que reservan los pacientes.
  // Se detiene con la pestaña oculta y después de un error (si no, el aviso se repetiría cada 30 segundos);
  // vuelve a arrancar con "Reintentar" o al volver a la pestaña.
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden && !fallaLaCarga.current) loadTurnos();
    }, INTERVALO_ACTUALIZACION);
    const alCambiarVisibilidad = () => {
      if (!document.hidden) loadTurnos();
    };
    document.addEventListener('visibilitychange', alCambiarVisibilidad);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
    };
  }, [loadTurnos]);

  const actualizar = () => {
    loadTurnos(true);
    if (!configuracion) loadConfiguracion();
  };

  const reintentar = () => {
    setErrorCarga(null);
    loadTurnos();
    if (!configuracion) loadConfiguracion();
  };

  // Sin la configuración real estos modales mostrarían valores por defecto, y guardarlos pisaría los del usuario.
  const abrirConConfiguracion = async (abrir: () => void) => {
    setShowMobileMenu(false);
    if (configuracion || (await loadConfiguracion())) abrir();
  };

  const handleTurnoClick = (turno: Turno) => {
    setTurnoSeleccionado(turno);
  };

  const cambiarTurno = async (accion: () => Promise<unknown>, exito: string, errorGenerico: string) => {
    setAccionEnCurso(true);
    try {
      await accion();
      toast.success(exito);
      loadTurnos();
      setTurnoSeleccionado(null);
    } catch (error) {
      avisarError(error, errorGenerico);
    } finally {
      setAccionEnCurso(false);
    }
  };

  const handleCancelarTurno = async (turnoId: number) => {
    if (!(await confirmDialog({
      title: '¿Cancelar este turno?',
      message: 'El horario vuelve a quedar disponible. Si el paciente tiene un teléfono cargado, le avisamos por WhatsApp que se canceló.',
      confirmLabel: 'Cancelar turno',
      cancelLabel: 'Volver',
      tone: 'danger',
    }))) return;

    await cambiarTurno(() => turnosService.cancelarTurno(turnoId), 'Turno cancelado', 'No pudimos cancelar el turno');
  };

  const handleCompletarTurno = (turnoId: number) =>
    cambiarTurno(
      () => turnosService.updateTurno(turnoId, { estado: 'completado' }),
      'Turno marcado como completado',
      'No pudimos actualizar el turno'
    );

  const handleNoAsistio = async (turnoId: number) => {
    if (!(await confirmDialog({
      title: '¿Marcar que el paciente no asistió?',
      message: 'El turno queda registrado como ausencia. No se le envía ningún aviso al paciente.',
      confirmLabel: 'No asistió',
      cancelLabel: 'Volver',
    }))) return;

    await cambiarTurno(
      () => turnosService.updateTurno(turnoId, { estado: 'no_asistio' }),
      'Ausencia registrada',
      'No pudimos actualizar el turno'
    );
  };

  // Propone el día que se está mirando; la hora actual solo tiene sentido si ese día es hoy.
  const handleQuickNewTurno = () => {
    const fecha = fechaLocalISO(selectedDate);
    const hora = fecha === hoyLocalISO()
      ? `${String(new Date().getHours()).padStart(2, '0')}:00`
      : configuracion?.hora_inicio_dia || '08:00';
    setQuickTurnoData({ fecha, hora });
    setShowMobileMenu(false);
  };

  const hayModalAbierto = showConfiguracion || showConfigAvanzada || showLinks || !!quickTurnoData || !!editingTurno;
  useCerrarConEscape(() => setTurnoSeleccionado(null), !!turnoSeleccionado && !hayModalAbierto);

  const handleGoToPatientDashboard = () => {
    if (turnoSeleccionado?.paciente_id) {
      navigate(`/${mode}/pacientes/${turnoSeleccionado.paciente_id}/dashboard`);
    }
  };

  const handleEditarTurno = () => {
    if (turnoSeleccionado) {
      setEditingTurno(turnoSeleccionado);
    }
  };

  const estaPendiente = turnoSeleccionado?.estado === 'reservado' || turnoSeleccionado?.estado === 'confirmado';

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header mejorado con gradiente */}
      <div className="bg-gradient-to-r from-blue-600 via-cyan-600 to-teal-600 text-white shadow-lg rounded-2xl mx-4 mt-4 sm:mx-6 sm:mt-6">
        <div className="container mx-auto px-4 py-4 sm:py-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-xl sm:text-2xl md:text-3xl font-bold flex items-center gap-2">
                <Calendar className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8" />
                Gestión de Turnos
              </h1>
              <p className="text-white/90 mt-1 text-xs sm:text-sm md:text-base hidden sm:block">
                Administrá tus turnos y reservas de forma eficiente
              </p>
            </div>

            {/* Desktop buttons */}
            <div className="hidden md:flex gap-2">
              <button
                onClick={actualizar}
                disabled={isRefreshing}
                className="flex items-center gap-2 px-3 py-2 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm text-sm font-medium disabled:opacity-50"
                title="Actualizar turnos"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                Actualizar
              </button>
              <button
                onClick={() => abrirConConfiguracion(() => setShowLinks(true))}
                className="flex items-center gap-2 px-3 py-2 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm text-sm font-medium"
              >
                <LinkIcon className="w-4 h-4" />
                Enlaces
              </button>
              <button
                onClick={() => abrirConConfiguracion(() => setShowConfiguracion(true))}
                className="flex items-center gap-2 px-3 py-2 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm text-sm font-medium"
              >
                <Settings className="w-4 h-4" />
                Configuración
              </button>
              <button
                onClick={handleQuickNewTurno}
                className="flex items-center gap-2 px-4 py-2 bg-white text-blue-600 rounded-lg hover:bg-blue-50 transition-all font-bold shadow-lg text-sm"
              >
                <Plus className="w-4 h-4" />
                Nuevo Turno
              </button>
            </div>

            {/* Botones en celular: crear un turno queda siempre a la vista */}
            <div className="flex flex-shrink-0 items-center gap-1 md:hidden">
              <button
                onClick={handleQuickNewTurno}
                aria-label="Nuevo turno"
                className="flex items-center gap-1 px-3 py-2 bg-white text-blue-600 rounded-lg hover:bg-blue-50 transition-all font-bold shadow-lg text-sm"
              >
                <Plus className="w-4 h-4" />
                Turno
              </button>
              <button
                onClick={() => setShowMobileMenu(!showMobileMenu)}
                aria-label={showMobileMenu ? 'Cerrar menú de turnos' : 'Abrir menú de turnos'}
                aria-expanded={showMobileMenu}
                className="p-2 hover:bg-white/20 rounded-lg transition-colors"
              >
                {showMobileMenu ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
              </button>
            </div>
          </div>

          {/* Mobile menu */}
          <AnimatePresence>
            {showMobileMenu && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-4 space-y-2 md:hidden overflow-hidden"
              >
                <button
                  onClick={() => abrirConConfiguracion(() => setShowLinks(true))}
                  className="w-full flex items-center gap-2 px-4 py-3 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm font-medium"
                >
                  <LinkIcon className="w-5 h-5" />
                  Enlaces de Reserva
                </button>
                <button
                  onClick={() => abrirConConfiguracion(() => setShowConfiguracion(true))}
                  className="w-full flex items-center gap-2 px-4 py-3 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm font-medium"
                >
                  <Settings className="w-5 h-5" />
                  Configuración
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="container mx-auto px-4 py-4 sm:py-6">
        {/* Alert si sistema inactivo */}
        {configuracion && !configuracion.activo && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-4 sm:mb-6 bg-gradient-to-r from-yellow-50 to-orange-50 border-l-4 border-yellow-400 rounded-lg p-3 sm:p-4 shadow-md"
          >
            <div className="flex items-start gap-2 sm:gap-3">
              <Clock className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-yellow-900 text-sm sm:text-base">
                  Sistema de turnos desactivado
                </p>
                <p className="text-yellow-800 text-xs sm:text-sm mt-1">
                  Configurá tus horarios de atención y activá el sistema para empezar a recibir reservas.
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {/* Hay turnos en pantalla, pero no se pudieron actualizar */}
        {turnosCargados && mensajeErrorCarga && (
          <div role="alert" className="mb-4 sm:mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-50 border border-amber-300 rounded-lg p-3 sm:p-4">
            <div className="flex items-start gap-2 text-amber-900">
              <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold">No pudimos actualizar la agenda: puede haber cambios que no estás viendo.</p>
                <p className="mt-0.5">{mensajeErrorCarga}</p>
              </div>
            </div>
            <button
              onClick={reintentar}
              className="flex-shrink-0 px-4 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-700 text-sm font-medium transition-colors"
            >
              Reintentar
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
          {/* Calendario principal */}
          <div className="lg:col-span-2">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
            >
              <CalendarioTurnos
                turnos={turnos}
                selectedDate={selectedDate}
                onDateChange={setSelectedDate}
                onTurnoClick={handleTurnoClick}
                onSlotClick={(fecha, hora) => setQuickTurnoData({ fecha, hora })}
                horaInicio={configuracion?.hora_inicio_dia || "08:00"}
                horaFin={configuracion?.hora_fin_dia || "20:00"}
                diasBloqueados={configuracion?.dias_bloqueados || []}
                cargando={!turnosCargados && !mensajeErrorCarga}
                error={turnosCargados ? null : mensajeErrorCarga}
                onReintentar={reintentar}
              />
            </motion.div>
          </div>

          {/* Panel lateral */}
          <div className="space-y-4 sm:space-y-6">
            {/* Turno seleccionado: panel al costado en pantallas grandes, hoja desde abajo en el celular */}
            <AnimatePresence>
              {turnoSeleccionado && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setTurnoSeleccionado(null);
                  }}
                  className="fixed inset-0 z-50 flex items-end bg-black/60 lg:static lg:z-auto lg:block lg:bg-transparent"
                >
                  <div className="w-full max-h-[85vh] overflow-y-auto bg-white rounded-t-2xl lg:max-h-none lg:rounded-xl shadow-lg p-4 sm:p-6 border border-gray-100">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-bold text-gray-900">Detalles del Turno</h3>
                      <button
                        onClick={() => setTurnoSeleccionado(null)}
                        aria-label="Cerrar detalles"
                        title="Cerrar"
                        className="lg:hidden p-2 hover:bg-gray-100 rounded-lg transition-colors"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                  
                    <div className="space-y-3">
                      <div className="bg-gray-50 rounded-lg p-3">
                        <label className="text-xs text-gray-500 uppercase font-medium">Fecha y Hora</label>
                        <p className="font-semibold text-gray-900 mt-1">
                          {formatDateToDDMMYYYY(turnoSeleccionado.fecha)} • {turnoSeleccionado.hora_inicio.substring(0, 5)}
                        </p>
                      </div>

                      <div className="bg-gray-50 rounded-lg p-3">
                        <div className="flex items-center justify-between">
                          <div className="flex-1">
                            <label className="text-xs text-gray-500 uppercase font-medium">Paciente</label>
                            <p className="font-semibold text-gray-900 mt-1">
                              {turnoSeleccionado.nombre_paciente} {turnoSeleccionado.apellido_paciente}
                            </p>
                          </div>
                          {turnoSeleccionado.paciente_id && (
                            <button
                              onClick={handleGoToPatientDashboard}
                              className="ml-2 px-3 py-1.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 text-xs font-medium transition-colors flex items-center gap-1.5"
                            >
                              <User className="w-3.5 h-3.5" />
                              Ver ficha
                            </button>
                          )}
                        </div>
                      </div>

                      {turnoSeleccionado.telefono_paciente && (
                        <div className="bg-gray-50 rounded-lg p-3">
                          <label className="text-xs text-gray-500 uppercase font-medium">Teléfono</label>
                          <p className="font-semibold text-gray-900 mt-1">{turnoSeleccionado.telefono_paciente}</p>
                        </div>
                      )}

                      {turnoSeleccionado.motivo_consulta && (
                        <div className="bg-gray-50 rounded-lg p-3">
                          <label className="text-xs text-gray-500 uppercase font-medium">Motivo</label>
                          <p className="font-semibold text-gray-900 mt-1">{turnoSeleccionado.motivo_consulta}</p>
                        </div>
                      )}

                      <div className="bg-gray-50 rounded-lg p-3">
                        <label className="text-xs text-gray-500 uppercase font-medium">Estado</label>
                        <p className="font-semibold text-gray-900 mt-1">{ETIQUETAS_ESTADO[turnoSeleccionado.estado]}</p>
                      </div>

                      {turnoSeleccionado.creado_por_publico && (
                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                          <p className="text-sm text-blue-800 font-medium">
                            Reservado por el paciente
                          </p>
                        </div>
                      )}
                    
                      {/* DNI Temporal Warning */}
                      {turnoSeleccionado.dni_paciente && turnoSeleccionado.dni_paciente.startsWith('CSV-') && (
                        <div className="bg-amber-50 border border-amber-500 rounded-lg p-3">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
                            <div className="flex-1">
                              <p className="text-xs font-bold text-amber-900 mb-1">Falta el DNI real</p>
                              <p className="text-xs text-amber-700 mb-2">
                                Este paciente fue importado sin DNI (<code className="bg-amber-100 px-1 py-0.5 rounded text-xs">{turnoSeleccionado.dni_paciente}</code>).
                              </p>
                              <p className="text-xs text-amber-700">
                                <strong>Recomendación:</strong> Actualizá el DNI desde la ficha del paciente.
                              </p>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-col gap-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          onClick={handleEditarTurno}
                          className="flex-1 px-4 py-2.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 text-sm font-medium transition-colors flex items-center justify-center gap-2"
                        >
                          <Edit className="w-4 h-4" />
                          Editar
                        </button>
                        {estaPendiente && (
                          <button
                            onClick={() => handleCompletarTurno(turnoSeleccionado.id)}
                            disabled={accionEnCurso}
                            className="flex-1 px-4 py-2.5 bg-green-500 text-white rounded-lg hover:bg-green-600 text-sm font-medium transition-colors disabled:opacity-50"
                          >
                            ✓ Completar
                          </button>
                        )}
                      </div>
                      {estaPendiente && (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            onClick={() => handleNoAsistio(turnoSeleccionado.id)}
                            disabled={accionEnCurso}
                            className="flex-1 px-4 py-2.5 bg-orange-500 text-white rounded-lg hover:bg-orange-600 text-sm font-medium transition-colors disabled:opacity-50"
                          >
                            No asistió
                          </button>
                          <button
                            onClick={() => handleCancelarTurno(turnoSeleccionado.id)}
                            disabled={accionEnCurso}
                            className="flex-1 px-4 py-2.5 bg-red-500 text-white rounded-lg hover:bg-red-600 text-sm font-medium transition-colors disabled:opacity-50"
                          >
                            ✕ Cancelar turno
                          </button>
                        </div>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          onClick={() => setTurnoSeleccionado(null)}
                          className="flex-1 lg:flex-none px-4 py-2.5 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 text-sm font-medium transition-colors"
                        >
                          Cerrar
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Resumen del día */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.1 }}
              className="hidden lg:block bg-white rounded-xl shadow-lg p-4 sm:p-6 border border-gray-100"
            >
              <h3 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Clock className="w-5 h-5 text-blue-500" />
                Resumen del Día
              </h3>
              {(() => {
                const fechaVista = fechaLocalISO(selectedDate);
                const turnosDelDia = turnos.filter(t => t.fecha === fechaVista);

                const confirmados = turnosDelDia.filter(t => t.estado === 'confirmado').length;
                const reservados = turnosDelDia.filter(t => t.estado === 'reservado').length;
                const completados = turnosDelDia.filter(t => t.estado === 'completado').length;
                const ausentes = turnosDelDia.filter(t => t.estado === 'no_asistio').length;

                return (
                  <div className="space-y-3">
                    <div className="flex justify-between items-center p-3 bg-gray-50 rounded-lg">
                      <span className="text-gray-600 font-medium">Total turnos</span>
                      <span className="text-2xl font-bold text-gray-900">{turnosCargados ? turnosDelDia.length : '–'}</span>
                    </div>
                    <dl className="divide-y divide-gray-100 text-sm">
                      {[
                        { etiqueta: 'Confirmados', valor: confirmados, punto: 'bg-green-500' },
                        { etiqueta: 'Reservados', valor: reservados, punto: 'bg-blue-500' },
                        { etiqueta: 'Completados', valor: completados, punto: 'bg-purple-500' },
                        { etiqueta: 'No asistieron', valor: ausentes, punto: 'bg-orange-500' },
                      ].map((fila) => (
                        <div key={fila.etiqueta} className="flex items-center justify-between py-2.5">
                          <dt className="flex items-center gap-2 text-gray-600">
                            <span className={`h-2 w-2 rounded-full ${fila.punto}`} />
                            {fila.etiqueta}
                          </dt>
                          <dd className="font-semibold tabular-nums text-gray-900">{turnosCargados ? fila.valor : '–'}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                );
              })()}
            </motion.div>
          </div>
        </div>
      </div>

      {/* Modal de configuración */}
      {showConfiguracion && (
        <ConfiguracionModal
          configuracion={configuracion}
          onClose={() => {
            setShowConfiguracion(false);
            loadConfiguracion();
          }}
          onOpenAvanzada={() => {
            setShowConfiguracion(false);
            loadConfiguracion();
            setShowConfigAvanzada(true);
          }}
        />
      )}

      {/* Modal de configuración avanzada */}
      {showConfigAvanzada && (
        <ConfiguracionAvanzada
          configuracion={configuracion}
          onClose={() => setShowConfigAvanzada(false)}
          onSave={() => {
            loadConfiguracion();
            loadTurnos();
          }}
        />
      )}

      {/* Modal de enlaces */}
      {showLinks && (
        <LinksModal
          configuracion={configuracion}
          onClose={() => setShowLinks(false)}
        />
      )}

      {/* Quick Turno Modal */}
      {quickTurnoData && (
        <QuickTurnoModal
          isOpen={true}
          onClose={() => setQuickTurnoData(null)}
          fecha={quickTurnoData.fecha}
          hora={quickTurnoData.hora}
          onSuccess={() => {
            loadTurnos();
            setQuickTurnoData(null);
          }}
        />
      )}

      {/* Edit Turno Modal */}
      {editingTurno && (
        <QuickTurnoModal
          isOpen={true}
          onClose={() => {
            setEditingTurno(null);
            setTurnoSeleccionado(null);
          }}
          fecha={editingTurno.fecha}
          hora={editingTurno.hora_inicio}
          editingTurno={editingTurno}
          onSuccess={() => {
            loadTurnos();
            setEditingTurno(null);
            setTurnoSeleccionado(null);
          }}
        />
      )}
    </div>
  );
}

// Modal de configuración (simplificado y responsive)
function ConfiguracionModal({ configuracion, onClose, onOpenAvanzada }: { configuracion: ConfiguracionTurnos | null; onClose: () => void; onOpenAvanzada: () => void }) {
  const [activo, setActivo] = useState(configuracion?.activo || false);
  const [duraciones, setDuraciones] = useState<number[]>(configuracion?.duraciones_permitidas || [30, 60]);
  const [customDuration, setCustomDuration] = useState<number | ''>('');
  const [loading, setLoading] = useState(false);

  const hayCambios =
    activo !== (configuracion?.activo || false) ||
    duraciones.join() !== (configuracion?.duraciones_permitidas || [30, 60]).join();

  /** Devuelve si se pudo guardar. */
  const guardar = async (): Promise<boolean> => {
    try {
      setLoading(true);
      await turnosService.updateConfiguracion({
        activo,
        duraciones_permitidas: duraciones,
      });
      toast.success('Configuración actualizada');
      return true;
    } catch (error) {
      avisarError(error, 'No pudimos guardar la configuración');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (await guardar()) onClose();
  };

  const abrirAvanzada = async () => {
    if (loading) return;
    if (hayCambios) {
      const seguir = await confirmDialog({
        title: 'Tenés cambios sin guardar',
        message: 'Antes de abrir la configuración avanzada, guardamos los cambios que hiciste acá.',
        confirmLabel: 'Guardar y continuar',
        cancelLabel: 'Volver',
      });
      if (!seguir || !(await guardar())) return;
    }
    onOpenAvanzada();
  };

  const intentarCerrar = async () => {
    if (loading) return;
    if (
      hayCambios &&
      !(await confirmDialog({
        title: '¿Descartar los cambios?',
        message: 'La configuración que modificaste no se guardó.',
        confirmLabel: 'Descartar',
        cancelLabel: 'Seguir editando',
        tone: 'danger',
      }))
    ) {
      return;
    }
    onClose();
  };
  useCerrarConEscape(intentarCerrar);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        role="dialog"
        aria-modal="true"
        aria-label="Configuración de Turnos"
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
      >
        <div className="bg-gradient-to-r from-blue-600 to-cyan-600 text-white p-4 sm:p-6 rounded-t-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
              <Settings className="w-6 h-6" />
              Configuración de Turnos
            </h2>
            <button
              onClick={intentarCerrar}
              aria-label="Cerrar"
              title="Cerrar"
              className="p-2 hover:bg-white/20 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-6">
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={activo}
                onChange={(e) => setActivo(e.target.checked)}
                className="w-5 h-5 rounded border-gray-300"
              />
              <div>
                <span className="font-semibold text-gray-900">Sistema de turnos activo</span>
                <p className="text-xs text-gray-600 mt-1">Permite que los pacientes reserven turnos</p>
              </div>
            </label>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-3 text-gray-900">
              Duraciones permitidas
            </label>
            <div className="grid grid-cols-2 gap-2 mb-3">
              {[30, 60].map(dur => (
                <label key={dur} className="flex items-center gap-2 p-3 border-2 rounded-lg cursor-pointer hover:border-blue-500 transition-colors">
                  <input
                    type="checkbox"
                    checked={duraciones.includes(dur)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setDuraciones([...duraciones, dur].sort((a, b) => a - b));
                      } else {
                        setDuraciones(duraciones.filter(d => d !== dur));
                      }
                    }}
                    className="w-4 h-4"
                  />
                  <span className="font-medium">{dur} min</span>
                </label>
              ))}
            </div>
            
            {/* Opción de duración personalizada */}
            <div className="bg-gradient-to-r from-blue-50 to-cyan-50 border border-blue-200 rounded-lg p-4">
              <label className="block text-sm font-semibold mb-2 text-gray-900">
                Duración personalizada
              </label>
              <div className="flex gap-2 items-center">
                <input
                  type="number"
                  min="5"
                  max="240"
                  step="5"
                  value={customDuration}
                  onChange={(e) => setCustomDuration(e.target.value ? parseInt(e.target.value) : '')}
                  placeholder="Ej: 45, 90, 120..."
                  className="flex-1 px-3 py-2 border border-blue-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (customDuration && customDuration >= 5 && customDuration <= 240) {
                      if (!duraciones.includes(customDuration)) {
                        setDuraciones([...duraciones, customDuration].sort((a, b) => a - b));
                      }
                      setCustomDuration('');
                    }
                  }}
                  disabled={!customDuration || customDuration < 5 || customDuration > 240}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed font-medium text-sm"
                >
                  Agregar
                </button>
              </div>
              <p className="text-xs text-gray-600 mt-2">
                Agregá duraciones personalizadas de 5 a 240 minutos
              </p>
              
              {/* Mostrar duraciones personalizadas agregadas */}
              {duraciones.filter(d => d !== 30 && d !== 60).length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {duraciones.filter(d => d !== 30 && d !== 60).map(dur => (
                    <div key={dur} className="flex items-center gap-2 bg-white px-3 py-1 rounded-full border border-blue-300">
                      <span className="text-sm font-medium">{dur} min</span>
                      <button
                        type="button"
                        onClick={() => setDuraciones(duraciones.filter(d => d !== dur))}
                        aria-label={`Quitar la duración de ${dur} minutos`}
                        className="text-red-500 hover:text-red-700"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200 rounded-xl p-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex-1">
                <p className="text-sm font-bold text-gray-900 mb-1 flex items-center gap-2">
                  <Sliders className="w-4 h-4" />
                  Configuración Avanzada
                </p>
                <p className="text-xs text-gray-600">
                  Personalizá horarios por día, bloqueá fechas específicas y más opciones
                </p>
              </div>
              <button
                type="button"
                onClick={abrirAvanzada}
                disabled={loading}
                className="w-full sm:w-auto px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 font-medium text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <Sliders className="w-4 h-4" />
                Abrir
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-gray-200 p-4 sm:p-6 flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 justify-end bg-gray-50 rounded-b-2xl">
          <button
            onClick={onClose}
            className="px-4 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium transition-colors"
            disabled={loading}
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium transition-colors disabled:opacity-50"
            disabled={loading}
          >
            {loading ? 'Guardando...' : 'Guardar Cambios'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

// Modal de enlaces de reserva - Mejorado y responsive
function LinksModal({ configuracion, onClose }: { configuracion: ConfiguracionTurnos | null; onClose: () => void }) {
  const [links, setLinks] = useState<{ duracion: number; url: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [fallo, setFallo] = useState(false);
  useCerrarConEscape(onClose);

  useEffect(() => {
    generateLinks();
  }, []);

  const generateLinks = async () => {
    if (!configuracion?.activo) {
      return;
    }

    try {
      setLoading(true);
      setFallo(false);
      const generatedLinks = await Promise.all(
        (configuracion.duraciones_permitidas || []).map(async (duracion) => {
          const link = await turnosService.generarLink(duracion);
          return { duracion, url: link.url };
        })
      );
      setLinks(generatedLinks);
    } catch (error) {
      setFallo(true);
      avisarError(error, 'No pudimos generar los enlaces de reserva');
    } finally {
      setLoading(false);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Enlace copiado');
    } catch {
      toast.error('No pudimos copiar el enlace. Seleccionalo y copialo a mano.');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        role="dialog"
        aria-modal="true"
        aria-label="Enlaces de Reserva"
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
      >
        <div className="bg-gradient-to-r from-purple-600 to-pink-600 text-white p-4 sm:p-6 rounded-t-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
              <LinkIcon className="w-6 h-6" />
              Enlaces de Reserva
            </h2>
            <button
              onClick={onClose}
              aria-label="Cerrar"
              title="Cerrar"
              className="p-2 hover:bg-white/20 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-6">
          {!configuracion?.activo ? (
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-yellow-800">
              <p className="font-semibold mb-2">Sistema inactivo</p>
              <p className="text-sm">
                Activá el sistema de turnos y configurá tus horarios de atención antes de compartir enlaces.
              </p>
            </div>
          ) : loading ? (
            <div className="text-center py-8">
              <div className="inline-block w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
              <p className="mt-4 text-gray-600">Generando enlaces...</p>
            </div>
          ) : fallo ? (
            <div className="text-center py-8">
              <p className="text-gray-700">No pudimos generar los enlaces de reserva.</p>
              <button
                onClick={generateLinks}
                className="mt-4 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 text-sm font-medium transition-colors"
              >
                Reintentar
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-gray-600">
                Compartí estos enlaces con tus pacientes para que reserven turnos:
              </p>
              {links.map(({ duracion, url }) => (
                <div key={duracion} className="border border-gray-200 rounded-xl p-4 hover:border-purple-300 transition-colors">
                  <div className="flex items-center justify-between mb-3">
                    <span className="font-bold text-gray-900 flex items-center gap-2">
                      <Clock className="w-5 h-5 text-purple-500" />
                      Turnos de {duracion} minutos
                    </span>
                    <button
                      onClick={() => copyLink(url)}
                      className="px-3 py-1.5 bg-purple-600 text-white rounded-lg hover:bg-purple-700 text-sm flex items-center gap-1.5 font-medium transition-colors"
                    >
                      <LinkIcon className="w-4 h-4" />
                      Copiar
                    </button>
                  </div>
                  <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-lg break-all font-mono text-xs">
                    {url}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-gray-200 p-4 sm:p-6 bg-gray-50 rounded-b-2xl">
          <button
            onClick={onClose}
            className="w-full sm:w-auto px-6 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium transition-colors"
          >
            Cerrar
          </button>
        </div>
      </motion.div>
    </div>
  );
}
