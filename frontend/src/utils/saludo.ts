/** Saludo según la hora local: "Buen día", "Buenas tardes" o "Buenas noches". */
export const saludoDelDia = (fecha: Date = new Date()): string => {
  const hora = fecha.getHours();
  if (hora >= 5 && hora < 13) return 'Buen día';
  if (hora >= 13 && hora < 20) return 'Buenas tardes';
  return 'Buenas noches';
};
