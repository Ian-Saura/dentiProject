// Nombres para mostrar de valores que el backend guarda sin tildes.

const ESPECIALIDADES: Record<string, string> = {
  odontologia: 'Odontología',
  dermatologia: 'Dermatología',
  kinesiologia: 'Kinesiología',
};

const PLANES: Record<string, string> = {
  trial: 'Prueba gratis',
  premium: 'Premium',
};

const capitalizar = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1).replace(/_/g, ' ');

export const etiquetaEspecialidad = (valor?: string | null): string =>
  valor ? ESPECIALIDADES[valor] ?? capitalizar(valor) : '';

export const etiquetaPlan = (valor?: string | null): string => (valor ? PLANES[valor] ?? capitalizar(valor) : '');
