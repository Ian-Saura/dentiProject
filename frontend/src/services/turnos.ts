import { toast } from 'react-hot-toast';
import api, { errorYaAvisado } from './api';
import { mensajeDeError } from '../utils/errores';
import { hoyLocalISO, parseFechaLocal } from '../utils/fechas';
import {
  Turno,
  TurnoCreate,
  TurnoCreatePublic,
  TurnoUpdate,
  ConfiguracionTurnos,
  ConfiguracionTurnosUpdate,
  DisponibilidadResponse,
  LinkTurnoResponse,
  EstadisticasTurnos,
} from '../types/turnos';

// ==================== Ayudas compartidas por las pantallas de turnos ====================

/** Muestra el error de un pedido, salvo que el interceptor de api.ts ya lo haya avisado. */
export const avisarError = (error: any, generico: string): void => {
  if (errorYaAvisado(error) || error?.response?.status === 401) return;
  toast.error(mensajeDeError(error, generico));
};

/** 'HH:MM' o 'HH:MM:SS' a minutos desde las 00:00. */
export const aMinutos = (hora: string): number => {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
};

const aHora = (minutos: number): string =>
  `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;

/** Un turno cancelado o al que el paciente no vino deja libre el horario. */
export const ocupaHorario = (turno: Turno): boolean =>
  turno.estado !== 'cancelado' && turno.estado !== 'no_asistio';

/**
 * Horarios de un día para agendar desde el consultorio, según la configuración y los turnos ya dados.
 * No usa /disponibilidad/slots: ese endpoint es para las reservas de pacientes y no devuelve nada si
 * las reservas están apagadas o la duración no está entre las permitidas.
 */
export const horariosDelDia = (
  fecha: string,
  duracion: number,
  configuracion: ConfiguracionTurnos,
  turnos: Turno[]
): { hora: string; ocupado: boolean }[] => {
  const dia = parseFechaLocal(fecha);
  if (!dia || configuracion.dias_bloqueados?.includes(fecha)) return [];

  // En la configuración la semana empieza el lunes (0); en Date, el domingo (0).
  const propios = configuracion.horarios_atencion?.[String((dia.getDay() + 6) % 7)];
  const bloques = propios?.length
    ? propios
    : [{ inicio: configuracion.hora_inicio_dia || '08:00', fin: configuracion.hora_fin_dia || '20:00' }];

  const ahora = new Date();
  const desde = fecha === hoyLocalISO() ? ahora.getHours() * 60 + ahora.getMinutes() : -1;
  const ocupados = turnos
    .filter((t) => t.fecha === fecha && ocupaHorario(t))
    .map((t) => ({ inicio: aMinutos(t.hora_inicio), fin: aMinutos(t.hora_inicio) + t.duracion_minutos }));

  const horarios = new Map<number, boolean>();
  for (const bloque of bloques) {
    const fin = aMinutos(bloque.fin);
    for (let inicio = aMinutos(bloque.inicio); inicio + duracion <= fin; inicio += Math.min(30, duracion)) {
      if (inicio <= desde) continue;
      horarios.set(inicio, ocupados.some((o) => o.inicio < inicio + duracion && o.fin > inicio));
    }
  }
  return [...horarios.entries()]
    .sort(([a], [b]) => a - b)
    .map(([inicio, ocupado]) => ({ hora: aHora(inicio), ocupado }));
};

// ==================== Gestión de Turnos (Profesional) ====================

export const getTurnos = async (params?: {
  limit?: number;
  offset?: number;
  fecha_desde?: string;
  fecha_hasta?: string;
  estado?: string;
  paciente_id?: number;
}): Promise<{ turnos: Turno[]; total: number }> => {
  const response = await api.get('/turnos', { params });
  const total = parseInt(response.headers['x-total-count'] || '0');
  return { turnos: response.data, total };
};

export const getTurno = async (id: number): Promise<Turno> => {
  const response = await api.get(`/turnos/${id}`);
  return response.data;
};

export const createTurno = async (turno: TurnoCreate): Promise<Turno> => {
  // Con barra final: el backend solo acepta el POST en /turnos/ (sin barra responde 405).
  const response = await api.post('/turnos/', turno);
  return response.data;
};

export const updateTurno = async (id: number, turno: TurnoUpdate): Promise<Turno> => {
  const response = await api.patch(`/turnos/${id}`, turno);
  return response.data;
};

export const deleteTurno = async (id: number): Promise<void> => {
  await api.delete(`/turnos/${id}`);
};

export const cancelarTurno = async (id: number, motivo?: string): Promise<Turno> => {
  const response = await api.post(`/turnos/${id}/cancelar`, { motivo });
  return response.data;
};

// ==================== Configuración ====================

export const getConfiguracion = async (): Promise<ConfiguracionTurnos> => {
  const response = await api.get('/turnos/config/mi-configuracion');
  return response.data;
};

export const updateConfiguracion = async (config: ConfiguracionTurnosUpdate): Promise<ConfiguracionTurnos> => {
  const response = await api.patch('/turnos/config/mi-configuracion', config);
  return response.data;
};

// ==================== Disponibilidad ====================

export const getSlotsDisponibles = async (
  fecha_desde: string,
  fecha_hasta: string,
  duracion_minutos: number
): Promise<DisponibilidadResponse> => {
  const response = await api.get('/turnos/disponibilidad/slots', {
    params: { fecha_desde, fecha_hasta, duracion_minutos },
  });
  return response.data;
};

export const generarLink = async (duracion_minutos: number): Promise<LinkTurnoResponse> => {
  const response = await api.post('/turnos/links/generar', { duracion_minutos });
  return response.data;
};

export const getEstadisticas = async (mes: number, anio: number): Promise<EstadisticasTurnos> => {
  const response = await api.get(`/turnos/estadisticas/${mes}/${anio}`);
  return response.data;
};

// ==================== Rutas Públicas ====================

export const getDisponibilidadPublica = async (
  usuario_id: number,
  fecha_desde: string,
  fecha_hasta: string,
  duracion_minutos: number
): Promise<DisponibilidadResponse> => {
  const response = await api.get(`/turnos/publico/${usuario_id}/disponibilidad`, {
    params: { fecha_desde, fecha_hasta, duracion_minutos },
  });
  return response.data;
};

export const reservarTurnoPublico = async (
  usuario_id: number,
  turno: TurnoCreatePublic
): Promise<Turno> => {
  const response = await api.post(`/turnos/publico/${usuario_id}/reservar`, turno);
  return response.data;
};

export const getTurnoPublico = async (token: string): Promise<Turno> => {
  const response = await api.get(`/turnos/publico/reserva/${token}`);
  return response.data;
};

export const confirmarTurnoPublico = async (token: string): Promise<Turno> => {
  const response = await api.post(`/turnos/publico/reserva/${token}/confirmar`, { confirmar: true });
  return response.data;
};

export const cancelarTurnoPublico = async (token: string, motivo?: string): Promise<Turno> => {
  const response = await api.post(`/turnos/publico/reserva/${token}/cancelar`, { motivo });
  return response.data;
};

// ==================== Rutas Públicas con Token (Nuevo Sistema) ====================

export const getLinkInfo = async (token: string): Promise<{
  duracion_minutos: number;
  mensaje_personalizado?: string;
  activo: boolean;
  nombre_profesional: string;
  especialidad: string;
}> => {
  const response = await api.get(`/turnos/publico/link/${token}/info`);
  return response.data;
};

export const getDisponibilidadPorToken = async (
  token: string,
  fecha_desde: string,
  fecha_hasta: string
): Promise<DisponibilidadResponse> => {
  const response = await api.get(`/turnos/publico/link/${token}/disponibilidad`, {
    params: { fecha_desde, fecha_hasta },
  });
  return response.data;
};

export const reservarTurnoConToken = async (
  token: string,
  turno: TurnoCreatePublic
): Promise<Turno> => {
  const response = await api.post(`/turnos/publico/link/${token}/reservar`, turno);
  return response.data;
};
