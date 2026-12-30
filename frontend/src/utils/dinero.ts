/**
 * Montos en formato argentino: punto para miles, coma para decimales.
 *
 * `Number('10.000')` da 10 y `Number('10.000,50')` da NaN, así que todo monto
 * que escribe una persona tiene que leerse con `parseMontoAR`.
 */

/**
 * Lee un monto escrito a mano. Devuelve null si no se puede leer.
 *
 *   '10.000'      -> 10000
 *   '10.000,50'   -> 10000.5
 *   '1500,5'      -> 1500.5
 *   '$ 20000'     -> 20000
 *   '1500.50'     -> 1500.5   (un solo punto con 1 o 2 dígitos después se toma como decimal)
 *   '1.500'       -> 1500     (un solo punto con 3 dígitos después se toma como miles)
 */
export const parseMontoAR = (texto: string | number | null | undefined): number | null => {
  if (typeof texto === 'number') return Number.isFinite(texto) ? texto : null;
  if (texto === null || texto === undefined) return null;

  let limpio = texto.replace(/[^\d.,-]/g, '');
  if (!/\d/.test(limpio)) return null;

  const negativo = limpio.startsWith('-');
  limpio = limpio.replace(/-/g, '');

  if (limpio.includes(',')) {
    // Con coma: los puntos son miles y la última coma es el decimal.
    const ultimaComa = limpio.lastIndexOf(',');
    const entero = limpio.slice(0, ultimaComa).replace(/[.,]/g, '');
    const decimales = limpio.slice(ultimaComa + 1).replace(/[.,]/g, '');
    limpio = decimales ? `${entero || '0'}.${decimales}` : entero;
  } else {
    const partes = limpio.split('.');
    if (partes.length > 2) {
      // Varios puntos: todos son miles.
      limpio = partes.join('');
    } else if (partes.length === 2 && partes[1].length === 3) {
      // Un punto y tres dígitos: miles ('1.500').
      limpio = partes.join('');
    }
    // Un punto con 1 o 2 dígitos después queda como decimal ('1500.5').
  }

  const numero = Number(limpio);
  if (!Number.isFinite(numero)) return null;
  return negativo ? -numero : numero;
};

/** Muestra un monto como 1.234 o 1.234,50 (sin símbolo). */
export const formatMontoAR = (monto: number | null | undefined): string => {
  if (monto === null || monto === undefined || !Number.isFinite(monto)) return '';
  const tieneCentavos = Math.round(monto * 100) % 100 !== 0;
  return monto.toLocaleString('es-AR', {
    minimumFractionDigits: tieneCentavos ? 2 : 0,
    maximumFractionDigits: 2,
  });
};

/** Muestra un monto con símbolo: $ 1.234 o $ 1.234,50. */
export const formatPesos = (monto: number | null | undefined): string => {
  const texto = formatMontoAR(monto);
  return texto ? `$ ${texto}` : '';
};
