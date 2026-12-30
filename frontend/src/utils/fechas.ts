/**
 * Fechas "de calendario" (YYYY-MM-DD) en hora local.
 *
 * `new Date().toISOString().split('T')[0]` da la fecha en UTC: en Argentina,
 * desde las 21:00 ya es el día siguiente. Y `new Date('2026-12-01')` se lee
 * como medianoche UTC, que en Argentina es el 30/11 a las 21:00. Para fechas
 * sin hora (turnos, prestaciones, pagos, nacimientos) hay que usar esto.
 */

const dos = (n: number): string => String(n).padStart(2, '0');

/** Fecha local de `d` como YYYY-MM-DD (para inputs de fecha y para la API). */
export const fechaLocalISO = (d: Date): string =>
  `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;

/** Hoy, en hora local, como YYYY-MM-DD. */
export const hoyLocalISO = (): string => fechaLocalISO(new Date());

/**
 * Convierte una fecha de la API a un Date local sin correr el día.
 * Acepta 'YYYY-MM-DD' y también fecha con hora ('YYYY-MM-DDTHH:mm:ss'), de la que toma solo el día.
 * Devuelve el mediodía local de ese día, o null si el texto no es una fecha.
 */
export const parseFechaLocal = (valor: string | null | undefined): Date | null => {
  if (!valor) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor);
  if (!match) return null;
  const [, y, m, d] = match;
  const fecha = new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
};
