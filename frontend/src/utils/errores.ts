/**
 * Mensaje legible de un error de la API.
 *
 * El backend manda `detail` de tres formas: un texto, un objeto `{ message }`
 * o, en los errores de validación (422), una lista de objetos `{ loc, msg }`.
 * Pasarle la lista o el objeto directo a `toast.error` rompe la pantalla
 * (React no puede dibujar un objeto), así que todo mensaje de error que venga
 * de la API tiene que pasar por acá.
 */

const NOMBRES_DE_CAMPO: Record<string, string> = {
  nombre: 'Nombre',
  apellido: 'Apellido',
  dni: 'DNI',
  email: 'Email',
  telefono: 'Teléfono',
  fecha: 'Fecha',
  fecha_nacimiento: 'Fecha de nacimiento',
  fecha_consulta: 'Fecha',
  hora_inicio: 'Hora',
  duracion_minutos: 'Duración',
  monto: 'Monto',
  monto_ars: 'Monto',
  monto_abonado: 'Monto abonado',
  observaciones: 'Observaciones',
  nombre_paciente: 'Nombre',
  apellido_paciente: 'Apellido',
  dni_paciente: 'DNI',
  telefono_paciente: 'Teléfono',
  email_paciente: 'Email',
  motivo_consulta: 'Motivo',
  password: 'Contraseña',
  new_password: 'Contraseña nueva',
};

const limpiarMensaje = (msg: string): string => msg.replace(/^Value error,\s*/i, '').trim();

const mensajeDeValidacion = (item: unknown): string | null => {
  if (typeof item === 'string') return item.trim() || null;
  if (!item || typeof item !== 'object') return null;
  const { msg, loc } = item as { msg?: unknown; loc?: unknown };
  if (typeof msg !== 'string' || !msg.trim()) return null;
  const campo = Array.isArray(loc) ? loc[loc.length - 1] : undefined;
  const etiqueta = typeof campo === 'string' ? NOMBRES_DE_CAMPO[campo] : undefined;
  return etiqueta ? `${etiqueta}: ${limpiarMensaje(msg)}` : limpiarMensaje(msg);
};

/** Devuelve siempre un texto: el mensaje del backend si es legible; si no, `generico`. */
export const mensajeDeError = (error: unknown, generico: string): string => {
  const detail = (error as { response?: { data?: { detail?: unknown } } } | null | undefined)?.response?.data
    ?.detail;

  if (typeof detail === 'string') return detail.trim() || generico;

  if (Array.isArray(detail)) {
    return mensajeDeValidacion(detail[0]) ?? generico;
  }

  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }

  return generico;
};
