import React, { useState } from 'react';
import { Calendar, Clock, User, Phone, AlertCircle, CheckCircle, XCircle, Plus, Ban } from 'lucide-react';
import { Turno } from '../../types/turnos';
import { aMinutos, ocupaHorario } from '../../services/turnos';
import { fechaLocalISO } from '../../utils/fechas';

interface CalendarioTurnosProps {
  turnos: Turno[];
  selectedDate: Date;
  onDateChange: (date: Date) => void;
  onTurnoClick?: (turno: Turno) => void;
  onSlotClick?: (date: string, hora: string) => void;
  horaInicio?: string;
  horaFin?: string;
  diasBloqueados?: string[];
  /** Los turnos del mes todavía no llegaron: no se dibuja la agenda, para que no parezca libre. */
  cargando?: boolean;
  /** No se pudieron cargar los turnos del mes. */
  error?: string | null;
  onReintentar?: () => void;
}

const DIAS_SEMANA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

type EstadoTurno = 'disponible' | 'reservado' | 'confirmado' | 'cancelado' | 'completado' | 'no_asistio';

const estadoConfig: Record<EstadoTurno, { color: string; icon: React.ReactNode; label: string }> = {
  disponible: { color: 'bg-gray-100 border-gray-300 text-gray-700', icon: <Calendar className="w-3 h-3" />, label: 'Disponible' },
  reservado: { color: 'bg-blue-100 border-blue-300 text-blue-700', icon: <Clock className="w-3 h-3" />, label: 'Reservado' },
  confirmado: { color: 'bg-green-100 border-green-300 text-green-700', icon: <CheckCircle className="w-3 h-3" />, label: 'Confirmado' },
  cancelado: { color: 'bg-red-100 border-red-300 text-red-700', icon: <XCircle className="w-3 h-3" />, label: 'Cancelado' },
  completado: { color: 'bg-purple-100 border-purple-300 text-purple-700', icon: <CheckCircle className="w-3 h-3" />, label: 'Completado' },
  no_asistio: { color: 'bg-orange-100 border-orange-300 text-orange-700', icon: <AlertCircle className="w-3 h-3" />, label: 'No asistió' },
};

/** Primero los que ocupan el horario; los cancelados, al final. */
const activosPrimero = (a: Turno, b: Turno) => Number(!ocupaHorario(a)) - Number(!ocupaHorario(b));

/** Para que un div que se puede tocar también responda a Enter y a la barra espaciadora. */
const alTeclear = (accion: () => void) => (event: React.KeyboardEvent) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  accion();
};

const nombreCompleto = (turno: Turno) =>
  [turno.nombre_paciente, turno.apellido_paciente].filter(Boolean).join(' ') || 'Sin nombre';

export default function CalendarioTurnos({
  turnos,
  onTurnoClick,
  onSlotClick,
  selectedDate,
  onDateChange,
  horaInicio = "08:00",
  horaFin = "20:00",
  diasBloqueados = [],
  cargando = false,
  error = null,
  onReintentar,
}: CalendarioTurnosProps) {
  const [viewMode, setViewMode] = useState<'calendar' | 'agenda'>('agenda');

  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startingDayOfWeek = firstDay.getDay();

    return { daysInMonth, startingDayOfWeek };
  };

  const { daysInMonth, startingDayOfWeek } = getDaysInMonth(selectedDate);

  const prevMonth = () => {
    onDateChange(new Date(selectedDate.getFullYear(), selectedDate.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    onDateChange(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 1));
  };

  const prevDay = () => {
    const newDate = new Date(selectedDate);
    newDate.setDate(selectedDate.getDate() - 1);
    onDateChange(newDate);
  };

  const nextDay = () => {
    const newDate = new Date(selectedDate);
    newDate.setDate(selectedDate.getDate() + 1);
    onDateChange(newDate);
  };

  const isToday = (day: number) => {
    const today = new Date();
    return (
      day === today.getDate() &&
      selectedDate.getMonth() === today.getMonth() &&
      selectedDate.getFullYear() === today.getFullYear()
    );
  };

  const getTurnosForDate = (date: Date) => {
    const dateStr = fechaLocalISO(date);
    return turnos.filter(t => t.fecha === dateStr);
  };

  const getTurnosForDay = (day: number) =>
    getTurnosForDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), day));

  const isDayBlocked = (day: number): boolean =>
    diasBloqueados.includes(fechaLocalISO(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), day)));

  const renderCalendarView = () => {
    const days = [];
    for (let i = 0; i < startingDayOfWeek; i++) {
      days.push(<div key={`empty-${i}`} className="h-24 bg-gray-50"></div>);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const turnosDay = getTurnosForDay(day).sort(
        (a, b) => activosPrimero(a, b) || a.hora_inicio.localeCompare(b.hora_inicio)
      );
      const isCurrentDay = isToday(day);
      const isBlocked = isDayBlocked(day);
      // Un día bloqueado que ya tenía turnos se puede abrir: si no, esos turnos quedan escondidos.
      const sePuedeAbrir = !isBlocked || turnosDay.length > 0;
      const cantidadTurnos = `${turnosDay.length} ${turnosDay.length === 1 ? 'turno' : 'turnos'}`;
      const abrirDia = () => {
        const newDate = new Date(selectedDate);
        newDate.setDate(day);
        onDateChange(newDate);
        setViewMode('agenda');
      };

      days.push(
        <div
          key={day}
          className={`h-24 border border-gray-200 p-1 relative ${
            isBlocked 
              ? `bg-red-50 border-red-300 ${sePuedeAbrir ? 'cursor-pointer hover:bg-red-100' : 'cursor-not-allowed opacity-75'}`
              : isCurrentDay 
                ? 'bg-blue-50 border-blue-300 cursor-pointer hover:bg-gray-50' 
                : 'cursor-pointer hover:bg-gray-50'
          }`}
          role="button"
          tabIndex={sePuedeAbrir ? 0 : -1}
          aria-disabled={!sePuedeAbrir}
          aria-label={`${day} de ${MESES[selectedDate.getMonth()]}, ${cantidadTurnos}${isBlocked ? ', día bloqueado' : ''}`}
          onClick={sePuedeAbrir ? abrirDia : undefined}
          onKeyDown={sePuedeAbrir ? alTeclear(abrirDia) : undefined}
        >
          <div className={`text-sm font-medium ${isCurrentDay ? 'text-blue-600' : isBlocked ? 'text-red-600' : ''}`}>
            {day}
          </div>
          {isBlocked ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="bg-red-100 border border-red-300 rounded-lg px-2 py-1">
                <span className="text-xs font-semibold text-red-700">Bloqueado</span>
                {turnosDay.length > 0 && (
                  <span className="block text-center text-xs text-red-700">{cantidadTurnos}</span>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-1 space-y-0.5">
              {turnosDay.slice(0, 3).map(turno => (
                <div
                  key={turno.id}
                  className={`text-xs px-1 py-0.5 rounded border ${estadoConfig[turno.estado].color} ${
                    turno.estado === 'cancelado' ? 'line-through opacity-60' : ''
                  }`}
                >
                  {turno.hora_inicio.substring(0, 5)}
                </div>
              ))}
              {turnosDay.length > 3 && (
                <div className="text-xs text-gray-500">+{turnosDay.length - 3}</div>
              )}
            </div>
          )}
        </div>
      );
    }

    return days;
  };

  const renderAgendaView = () => {
    const turnosDelDia = getTurnosForDate(selectedDate).sort((a, b) => 
      a.hora_inicio.localeCompare(b.hora_inicio)
    );

    // Check if the selected day is blocked
    const selectedDateStr = fechaLocalISO(selectedDate);
    const isDayBlockedInAgenda = diasBloqueados.includes(selectedDateStr);

    // Generar slots de tiempo cada 30 minutos usando el rango configurado
    const defaultTimeSlots: string[] = [];
    const [startHour, startMinute] = horaInicio.split(':').map(Number);
    const [endHour, endMinute] = horaFin.split(':').map(Number);
    
    for (let hour = startHour; hour <= endHour; hour++) {
      const startMin = (hour === startHour) ? startMinute : 0;
      const endMin = (hour === endHour) ? endMinute : 60;
      
      for (let minute = startMin; minute < endMin; minute += 30) {
        const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        defaultTimeSlots.push(timeStr);
      }
    }

    // Agregar horarios de turnos que no coincidan con los slots por defecto
    const customTimes = turnosDelDia
      .map(t => t.hora_inicio.substring(0, 5))
      .filter(hora => !defaultTimeSlots.includes(hora));
    
    // Combinar y ordenar todos los slots
    const timeSlots = [...new Set([...defaultTimeSlots, ...customTimes])].sort();

    return (
      <div className="space-y-1">
        {isDayBlockedInAgenda && (
          <div className="bg-red-50 border border-red-300 rounded-lg p-4 mb-4">
            <div className="flex items-center gap-3">
              <Ban className="h-7 w-7 text-red-500 flex-shrink-0" />
              <div>
                <h3 className="font-bold text-red-900 text-lg">Día Bloqueado</h3>
                <p className="text-red-700 text-sm">Este día está marcado como no disponible para turnos.</p>
              </div>
            </div>
          </div>
        )}
        {timeSlots.map((timeSlot) => {
          const turnosEnSlot = turnosDelDia.filter(t => t.hora_inicio.substring(0, 5) === timeSlot);
          const cancelados = turnosEnSlot.filter(t => t.estado === 'cancelado');
          const vigentes = turnosEnSlot.filter(t => t.estado !== 'cancelado').sort(activosPrimero);
          const isCustomSlot = !defaultTimeSlots.includes(timeSlot);

          // Un turno que empezó antes y todavía no terminó (ej.: 60 min a las 9:00 cubre las 9:30)
          const minutoSlot = aMinutos(timeSlot);
          const turnoQueCubre = turnosDelDia.find(t => {
            const inicio = aMinutos(t.hora_inicio);
            return ocupaHorario(t) && inicio < minutoSlot && inicio + t.duracion_minutos > minutoSlot;
          });
          const estaLibre = !turnoQueCubre && !vigentes.some(ocupaHorario);

          return (
            <div key={timeSlot} className="space-y-1">
              {vigentes.map(turno => renderTurno(turno, isCustomSlot))}
              {turnoQueCubre && !vigentes.some(ocupaHorario) && renderSlotOcupado(timeSlot, turnoQueCubre)}
              {cancelados.map(renderTurnoCancelado)}
              {estaLibre && renderSlotLibre(timeSlot, selectedDateStr, isDayBlockedInAgenda, turnosEnSlot.length > 0)}
            </div>
          );
        })}
      </div>
    );
  };

  const renderTurno = (turno: Turno, isCustomSlot: boolean) => {
    const config = estadoConfig[turno.estado];
    return (
      <div
        key={turno.id}
        role="button"
        tabIndex={0}
        className={`p-3 sm:p-4 rounded-lg border-2 cursor-pointer hover:shadow-md transition-all ${config.color} ${isCustomSlot ? 'ring-2 ring-purple-300' : ''}`}
        onClick={() => onTurnoClick?.(turno)}
        onKeyDown={alTeclear(() => onTurnoClick?.(turno))}
      >
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-2">
              <Clock className="w-4 h-4" />
              <span className="font-semibold text-sm sm:text-base">
                {turno.hora_inicio.substring(0, 5)} - {turno.hora_fin.substring(0, 5)}
              </span>
              <span className="text-xs px-2 py-0.5 rounded bg-white/50">
                {turno.duracion_minutos} min
              </span>
              {isCustomSlot && (
                <span className="text-xs px-2 py-0.5 rounded bg-purple-200 text-purple-800 font-medium" title="Fuera de los horarios habituales de la agenda">
                  Horario especial
                </span>
              )}
            </div>

            {(turno.nombre_paciente || turno.apellido_paciente) && (
              <div className="flex items-center gap-2 text-xs sm:text-sm mb-1">
                <User className="w-3 h-3" />
                <span className="font-medium">{turno.nombre_paciente} {turno.apellido_paciente}</span>
              </div>
            )}

            {turno.telefono_paciente && (
              <div className="flex items-center gap-2 text-xs sm:text-sm mb-1">
                <Phone className="w-3 h-3" />
                <span>{turno.telefono_paciente}</span>
              </div>
            )}

            {turno.motivo_consulta && (
              <div className="text-xs sm:text-sm mt-2 italic text-gray-600">
                {turno.motivo_consulta}
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-1 ml-2">
            <div className="flex items-center gap-1">
              {config.icon}
              <span className="text-xs">{config.label}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // Turno cancelado: compacto, para que no tape al que ocupa el horario
  const renderTurnoCancelado = (turno: Turno) => (
    <div
      key={turno.id}
      role="button"
      tabIndex={0}
      className="p-2 rounded-lg border border-red-300 bg-red-50 opacity-60 cursor-pointer hover:opacity-100 transition-opacity"
      onClick={() => onTurnoClick?.(turno)}
      onKeyDown={alTeclear(() => onTurnoClick?.(turno))}
      title="Turno cancelado. Tocá para ver los detalles"
    >
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 text-red-700">
          <XCircle className="w-3 h-3" />
          <span className="line-through">{turno.hora_inicio.substring(0, 5)} · {nombreCompleto(turno)}</span>
        </div>
        <span className="text-red-600 font-medium">Cancelado</span>
      </div>
    </div>
  );

  // Horario cubierto por un turno que empezó antes: al tocarlo se abre ese turno
  const renderSlotOcupado = (timeSlot: string, turno: Turno) => (
    <button
      type="button"
      onClick={() => onTurnoClick?.(turno)}
      className="w-full p-2 sm:p-3 rounded-lg border-2 border-gray-200 bg-gray-100 text-left hover:border-gray-300 transition-colors"
      title="Ocupado. Tocá para ver el turno"
    >
      <div className="flex items-center gap-2 text-gray-500">
        <Clock className="w-3 h-3 sm:w-4 sm:h-4 flex-shrink-0" />
        <span className="text-sm sm:text-base font-medium">{timeSlot}</span>
        <span className="min-w-0 truncate text-xs">
          Ocupado · {nombreCompleto(turno)} ({turno.hora_inicio.substring(0, 5)} - {turno.hora_fin.substring(0, 5)})
        </span>
      </div>
    </button>
  );

  // Horario libre. Si antes hubo un turno cancelado o una ausencia, se aclara que está disponible.
  const renderSlotLibre = (timeSlot: string, dateStr: string, bloqueado: boolean, liberado: boolean) => (
    <button
      type="button"
      onClick={() => onSlotClick?.(dateStr, timeSlot)}
      disabled={bloqueado}
      aria-label={bloqueado ? `${timeSlot}, día bloqueado` : `Nuevo turno a las ${timeSlot}`}
      className={`w-full p-2 sm:p-3 rounded-lg border-2 border-dashed text-left ${
        bloqueado
          ? 'border-red-200 bg-red-50 cursor-not-allowed opacity-50'
          : liberado
            ? 'border-green-300 bg-green-50 hover:border-green-500 hover:bg-green-100 transition-all group'
            : 'border-gray-200 hover:border-blue-400 hover:bg-blue-50 transition-all group'
      }`}
    >
      <div className="flex items-center justify-between">
        <div className={`flex items-center gap-2 ${liberado ? 'text-green-600 group-hover:text-green-700' : 'text-gray-500 group-hover:text-blue-600'}`}>
          <Clock className="w-3 h-3 sm:w-4 sm:h-4" />
          <span className="text-sm sm:text-base font-medium">{timeSlot}</span>
          {liberado && <span className="text-xs">(disponible)</span>}
        </div>
        <div className={`${liberado ? 'opacity-70' : 'opacity-0'} group-hover:opacity-100 transition-opacity`}>
          <Plus className={`w-4 h-4 ${liberado ? 'text-green-600' : 'text-blue-500'}`} />
        </div>
      </div>
    </button>
  );

  return (
    <div className="bg-white rounded-lg shadow">
      {/* Header */}
      <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[14rem] flex-1 items-center gap-1">
          <button
            onClick={viewMode === 'agenda' ? prevDay : prevMonth}
            className="shrink-0 p-2 hover:bg-gray-100 rounded transition-colors"
            title={viewMode === 'agenda' ? 'Día anterior' : 'Mes anterior'}
            aria-label={viewMode === 'agenda' ? 'Día anterior' : 'Mes anterior'}
          >
            ←
          </button>
          <h2 className="min-w-0 flex-1 text-center text-base font-semibold leading-tight sm:text-lg">
            {viewMode === 'agenda'
              ? `${DIAS_SEMANA[selectedDate.getDay()]}, ${selectedDate.getDate()} de ${MESES[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`
              : `${MESES[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`
            }
          </h2>
          <button
            onClick={viewMode === 'agenda' ? nextDay : nextMonth}
            className="shrink-0 p-2 hover:bg-gray-100 rounded transition-colors"
            title={viewMode === 'agenda' ? 'Día siguiente' : 'Mes siguiente'}
            aria-label={viewMode === 'agenda' ? 'Día siguiente' : 'Mes siguiente'}
          >
            →
          </button>
        </div>

        <div className="flex w-full shrink-0 gap-1 rounded-lg bg-gray-100 p-1 sm:w-auto">
          {([
            { modo: 'calendar', etiqueta: 'Mes' },
            { modo: 'agenda', etiqueta: 'Agenda' },
          ] as const).map(({ modo, etiqueta }) => (
            <button
              key={modo}
              onClick={() => setViewMode(modo)}
              aria-pressed={viewMode === modo}
              className={`flex-1 rounded-md px-4 py-1.5 text-sm font-medium transition-colors sm:flex-none ${
                viewMode === modo ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {etiqueta}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="p-4">
        {cargando ? (
          <div role="status" className="space-y-2">
            <p className="text-sm text-gray-500">Cargando turnos...</p>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton h-12 !rounded-lg" />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-10 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-red-500" />
            <p className="mt-3 font-semibold text-red-900">No pudimos cargar los turnos</p>
            <p className="mt-1 text-sm text-red-700">{error}</p>
            {onReintentar && (
              <button
                type="button"
                onClick={onReintentar}
                className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700"
              >
                Reintentar
              </button>
            )}
          </div>
        ) : viewMode === 'calendar' ? (
          <>
            <div className="grid grid-cols-7 gap-1 mb-2">
              {DIAS_SEMANA.map(dia => (
                <div key={dia} className="text-center text-sm font-medium text-gray-600 py-2">
                  {dia}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {renderCalendarView()}
            </div>
          </>
        ) : (
          renderAgendaView()
        )}
      </div>
    </div>
  );
}
