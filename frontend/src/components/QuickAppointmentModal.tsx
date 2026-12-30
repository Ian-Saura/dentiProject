import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Calendar, Clock, User, Save } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { pacientesService, turnosService } from '../services';
import toast from 'react-hot-toast';
import { dateInputToISO } from '../utils/dateUtils';
import { hoyLocalISO } from '../utils/fechas';
import { mensajeDeError } from '../utils/errores';
import { confirmDialog } from './ConfirmDialog';

interface QuickAppointmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  patientId: number;
  patientName: string;
  onSuccess?: () => void;
}

const QuickAppointmentModal: React.FC<QuickAppointmentModalProps> = ({
  isOpen,
  onClose,
  patientId,
  patientName,
  onSuccess
}) => {
  const queryClient = useQueryClient();
  
  const [formData, setFormData] = useState({
    fecha: '',
    hora: '',
    duracion: '30',
    notas: ''
  });

  const hoy = hoyLocalISO();
  const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(formData.fecha) && formData.fecha >= hoy;

  // Misma clave que usa la ficha del paciente: normalmente ya está en caché.
  const { data: paciente } = useQuery(
    ['paciente', patientId],
    () => pacientesService.getPaciente(patientId),
    { enabled: isOpen, staleTime: 60000 }
  );

  // Horario de atención y turnos ya dados ese día: lo mismo que muestra la agenda.
  const agenda = useQuery(
    ['turnos-dia', formData.fecha],
    async () => {
      const [configuracion, { turnos }] = await Promise.all([
        turnosService.getConfiguracion(),
        turnosService.getTurnos({ fecha_desde: formData.fecha, fecha_hasta: formData.fecha, limit: 500 }),
      ]);
      return { configuracion, turnos };
    },
    { enabled: isOpen && fechaValida, retry: false, cacheTime: 0 }
  );

  const duracion = parseInt(formData.duracion);
  const superposicionPermitida = !!agenda.data?.configuracion.permitir_superposicion;
  const horarios = agenda.data
    ? turnosService
        .horariosDelDia(formData.fecha, duracion, agenda.data.configuracion, agenda.data.turnos)
        .filter((horario) => superposicionPermitida || !horario.ocupado)
    : [];
  const diaBloqueado = !!agenda.data?.configuracion.dias_bloqueados?.includes(formData.fecha);
  // Al cambiar la fecha o la duración, la hora elegida puede dejar de estar libre.
  const hora = horarios.some((horario) => horario.hora === formData.hora) ? formData.hora : '';

  const createMutation = useMutation(
    (data: any) => turnosService.createTurno(data),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('turnos-dia');
        queryClient.invalidateQueries('patient-consultas');
        toast.success('Turno agendado');
        if (onSuccess) {
          onSuccess();
        }
        handleClose();
      },
      onError: (error: any) => {
        turnosService.avisarError(error, 'No pudimos agendar el turno');
        // Puede que el horario se haya ocupado mientras tanto.
        queryClient.invalidateQueries('turnos-dia');
      }
    }
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.fecha) {
      toast.error('Ingresá la fecha del turno');
      return;
    }
    
    if (!hora) {
      toast.error('Elegí un horario');
      return;
    }

    const fechaCorregida = dateInputToISO(formData.fecha) || formData.fecha;
    
    const dataToSend = {
      paciente_id: patientId,
      // La agenda muestra los datos guardados en el turno: sin esto aparece sin nombre.
      nombre_paciente: paciente?.nombre || patientName,
      apellido_paciente: paciente?.apellido || undefined,
      telefono_paciente: paciente?.telefono || undefined,
      fecha: fechaCorregida,
      hora_inicio: hora,
      duracion_minutos: duracion,
      motivo_consulta: formData.notas || undefined,
    };

    createMutation.mutate(dataToSend);
  };

  const handleClose = () => {
    setFormData({
      fecha: '',
      hora: '',
      duracion: '30',
      notas: ''
    });
    onClose();
  };

  const hayCambios = !!(formData.fecha || formData.notas.trim());

  const intentarCerrar = async () => {
    if (createMutation.isLoading) return;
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

  const textoSinHora = !formData.fecha
    ? 'Elegí la fecha'
    : agenda.isLoading
      ? 'Buscando...'
      : horarios.length > 0 || agenda.isError || !fechaValida
        ? 'Seleccionar'
        : 'Sin horarios';

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-[60]">
        <motion.div
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.9, opacity: 0, y: 20 }}
          role="dialog"
          aria-modal="true"
          aria-label="Agendar Turno"
          className="bg-white rounded-2xl w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto shadow-2xl"
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white p-6 rounded-t-2xl flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="bg-white/20 p-2 rounded-lg">
                <Calendar className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-2xl font-bold">Agendar Turno</h2>
                <p className="text-sm opacity-90">Asignación rápida</p>
              </div>
            </div>
            <button
              onClick={intentarCerrar}
              aria-label="Cerrar"
              title="Cerrar"
              className="p-2 hover:bg-white/20 rounded-lg transition-colors"
              type="button"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Body */}
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {/* Patient Info */}
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-blue-800">
                <User className="w-5 h-5" />
                <div>
                  <p className="text-xs font-medium text-blue-600">Paciente</p>
                  <p className="font-bold text-lg">{patientName}</p>
                </div>
              </div>
            </div>

            {/* Date */}
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-2 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Fecha *
              </label>
              <input
                type="date"
                value={formData.fecha}
                onChange={(e) => setFormData({ ...formData, fecha: e.target.value })}
                min={hoy}
                className="w-full px-4 py-3 text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
              />
            </div>

            {/* Time and Duration */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 mb-2 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600" />
                  Hora *
                </label>
                <select
                  value={hora}
                  disabled={horarios.length === 0}
                  onChange={(e) => setFormData({ ...formData, hora: e.target.value })}
                  className="w-full px-4 py-3 text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  required
                >
                  <option value="">{textoSinHora}</option>
                  {horarios.map(({ hora: opcion, ocupado }) => (
                    <option key={opcion} value={opcion}>{ocupado ? `${opcion} (ocupado)` : opcion}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-bold text-gray-700 mb-2">
                  Duración
                </label>
                <select
                  value={formData.duracion}
                  onChange={(e) => setFormData({ ...formData, duracion: e.target.value })}
                  className="w-full px-4 py-3 text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                >
                  <option value="15">15 min</option>
                  <option value="30">30 min</option>
                  <option value="45">45 min</option>
                  <option value="60">1 hora</option>
                  <option value="90">1 hora y media</option>
                  <option value="120">2 horas</option>
                </select>
              </div>
            </div>

            {/* Por qué no hay horarios para elegir */}
            {formData.fecha && !fechaValida && (
              <p role="alert" className="text-sm text-red-700">Elegí una fecha a partir de hoy.</p>
            )}
            {fechaValida && agenda.isError && (
              <div role="alert" className="flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl p-3">
                <p className="text-sm text-red-800">
                  {(agenda.error as any)?.response?.status < 500
                    ? mensajeDeError(agenda.error, 'No pudimos cargar los horarios.')
                    : 'No pudimos cargar los horarios.'}
                </p>
                <button
                  type="button"
                  onClick={() => agenda.refetch()}
                  className="flex-shrink-0 px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700 text-sm font-medium transition-colors"
                >
                  Reintentar
                </button>
              </div>
            )}
            {fechaValida && agenda.data && horarios.length === 0 && (
              <p className="text-sm text-amber-800">
                {diaBloqueado
                  ? 'Ese día está bloqueado en la configuración de turnos. Elegí otra fecha.'
                  : 'No quedan horarios libres para esa duración. Probá con otra fecha u otra duración.'}
              </p>
            )}

            {/* Notes */}
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-2">
                Notas <span className="text-gray-500 text-xs font-normal">(opcional)</span>
              </label>
              <textarea
                value={formData.notas}
                onChange={(e) => setFormData({ ...formData, notas: e.target.value })}
                className="w-full px-4 py-3 text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                placeholder="Motivo de la consulta, observaciones..."
                rows={3}
              />
            </div>

            {/* Info Box */}
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <p className="text-sm text-amber-800">
                <strong>Turno rápido:</strong> Después podés agregar las prestaciones y los detalles desde la ficha del paciente. Si tiene un teléfono cargado, le avisamos del turno por WhatsApp.
              </p>
            </div>

            {/* Buttons */}
            <div className="flex gap-3 pt-4">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 px-6 py-3 text-base border border-gray-300 rounded-xl text-gray-700 font-medium hover:bg-gray-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={createMutation.isLoading}
                className="flex-1 px-6 py-3 text-base bg-gradient-to-r from-blue-500 to-indigo-600 text-white rounded-xl font-bold hover:from-blue-600 hover:to-indigo-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg"
              >
                {createMutation.isLoading ? (
                  <>
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Guardando...
                  </>
                ) : (
                  <>
                    <Save className="w-5 h-5" />
                    Agendar Turno
                  </>
                )}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default QuickAppointmentModal;
