import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMontoAR } from '@/utils/dinero';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { consultasService } from '@/services';
import LoadingSpinner from '@/components/LoadingSpinner';
import AnimatedCard from '@/components/AnimatedCard';
import AddConsultaModal from '@/components/AddConsultaModal';
import RegistrarPagoModal, { avisarError } from '@/components/RegistrarPagoModal';
import { Consulta, DeudaTratamiento } from '@/types';
import { motion } from 'framer-motion';
import { Calendar, Filter, Plus, Search, Edit, Trash2, Sparkles, Wallet, AlertCircle, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatDateToDDMMYYYY } from '@/utils/dateFormat';
import { fechaLocalISO, hoyLocalISO, parseFechaLocal } from '@/utils/fechas';
import { confirmDialog } from '@/components/ConfirmDialog';

// Cuántas prestaciones se dibujan de entrada y cuántas se suman al llegar al final de la lista.
const FILAS_POR_TANDA = 30;
// Máximo que devuelve el backend en un solo pedido.
const LIMITE_MAXIMO = 10000;

const getDateRange = (filter: string): { from?: string; to?: string } => {
  const now = new Date();
  switch (filter) {
    case 'Este mes':
      return { from: fechaLocalISO(new Date(now.getFullYear(), now.getMonth(), 1)), to: hoyLocalISO() };
    case 'Último mes':
      return {
        from: fechaLocalISO(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: fechaLocalISO(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
    case 'Este año':
      return { from: fechaLocalISO(new Date(now.getFullYear(), 0, 1)), to: hoyLocalISO() };
    default:
      return {};
  }
};

const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const nombreTratamiento = (consulta: Consulta) =>
  consulta.prestacion_usuario?.nombre_personalizado || consulta.prestacion_usuario?.prestacion?.nombre || '';

const montoAbonado = (consulta: Consulta) => consulta.monto_abonado ?? consulta.monto_ars;

// Coincide con el breakpoint `md` de Tailwind: se monta solo la tabla o solo las tarjetas.
const ESCRITORIO = '(min-width: 768px)';
const useEsEscritorio = () => {
  const [esEscritorio, setEsEscritorio] = useState(() => window.matchMedia(ESCRITORIO).matches);
  useEffect(() => {
    const media = window.matchMedia(ESCRITORIO);
    const actualizar = () => setEsEscritorio(media.matches);
    actualizar();
    media.addEventListener('change', actualizar);
    return () => media.removeEventListener('change', actualizar);
  }, []);
  return esEscritorio;
};

interface FilaProps {
  consulta: Consulta;
  onPago: (consulta: Consulta) => void;
  onEditar: (consulta: Consulta) => void;
  onEliminar: (id: number) => void;
}

// Fila de la tabla (pantallas medianas y grandes).
const FilaConsulta = React.memo<FilaProps>(({ consulta, onPago, onEditar, onEliminar }) => (
  <tr>
    <td>
      {formatDateToDDMMYYYY(consulta.fecha_consulta)}
    </td>
    <td>
      {consulta.paciente ? 
        `${consulta.paciente.nombre} ${consulta.paciente.apellido}` : 
        '-'
      }
    </td>
    <td>
      {consulta.prestacion_usuario?.nombre_personalizado || 
       consulta.prestacion_usuario?.prestacion?.nombre || 
       '-'}
    </td>
    <td className="font-medium">
      ${formatMontoAR(consulta.monto_ars)} ARS
    </td>
    <td>
      ${formatMontoAR(consulta.monto_abonado ?? consulta.monto_ars)}
    </td>
    <td className={(consulta.saldo || 0) > 0 ? 'font-semibold text-amber-700' : 'text-gray-500'}>
      ${formatMontoAR(consulta.saldo ?? 0)}
    </td>
    <td>
      <span className="capitalize">{consulta.medio_pago}</span>
    </td>
    <td>
      {consulta.observaciones ? (
        <span className="text-sm text-gray-700 line-clamp-2" title={consulta.observaciones}>
          {consulta.observaciones}
        </span>
      ) : (
        <span className="text-gray-400 text-sm">-</span>
      )}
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
    <td>
      <div className="flex gap-2">
        {(consulta.saldo || 0) > 0 && (
          <button
            type="button"
            onClick={() => onPago(consulta)}
            className="flex items-center gap-1 px-3 py-1 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg text-sm font-medium transition-colors"
          >
            <Wallet className="h-4 w-4" />
            Pago
          </button>
        )}
        <button
          type="button"
          onClick={() => onEditar(consulta)}
          className="flex items-center gap-1 px-3 py-1 bg-primary-50 text-primary-700 hover:bg-primary-100 rounded-lg text-sm font-medium transition-colors"
        >
          <Edit className="h-4 w-4" />
          Editar
        </button>
        <button
          type="button"
          onClick={() => onEliminar(consulta.id)}
          className="flex items-center gap-1 px-3 py-1 bg-red-50 text-red-700 hover:bg-red-100 rounded-lg text-sm font-medium transition-colors"
        >
          <Trash2 className="h-4 w-4" />
          Eliminar
        </button>
      </div>
    </td>
  </tr>
));

// Tarjeta para celular.
const TarjetaConsulta = React.memo<FilaProps>(({ consulta, onPago, onEditar, onEliminar }) => (
  <div className="p-4 hover:bg-gray-50 transition-colors">
    <div className="flex justify-between items-start mb-3">
      <div>
        <h4 className="font-semibold text-gray-900">
          {consulta.paciente ? 
            `${consulta.paciente.nombre} ${consulta.paciente.apellido}` : 
            '-'
          }
        </h4>
        <p className="text-sm text-gray-600">
          {formatDateToDDMMYYYY(consulta.fecha_consulta)}
        </p>
      </div>
      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
        consulta.estado === 'completada' ? 'bg-green-100 text-green-800' :
        consulta.estado === 'pendiente' ? 'bg-yellow-100 text-yellow-800' :
        'bg-red-100 text-red-800'
      }`}>
        {consulta.estado}
      </span>
    </div>
    
    <div className="space-y-2 mb-3 text-sm">
      <div className="flex justify-between">
        <span className="text-gray-600">Tratamiento:</span>
        <span className="font-medium text-gray-900">
          {consulta.prestacion_usuario?.nombre_personalizado || 
           consulta.prestacion_usuario?.prestacion?.nombre || 
           '-'}
        </span>
      </div>
      <div className="flex justify-between">
        <span className="text-gray-600">Monto:</span>
        <span className="font-bold text-primary-600">
          ${formatMontoAR(consulta.monto_ars)} ARS
        </span>
      </div>
      {(consulta.saldo || 0) > 0 && (
        <div className="flex justify-between">
          <span className="text-gray-600">Saldo:</span>
          <span className="font-bold text-amber-700">
            ${formatMontoAR(consulta.saldo)} ARS
          </span>
        </div>
      )}
      <div className="flex justify-between">
        <span className="text-gray-600">Medio de Pago:</span>
        <span className="capitalize text-gray-900">{consulta.medio_pago}</span>
      </div>
      {consulta.observaciones && (
        <div className="flex flex-col pt-2 border-t border-gray-200">
          <span className="text-gray-600 mb-1">Observaciones:</span>
          <span className="text-gray-700 text-xs">
            {consulta.observaciones}
          </span>
        </div>
      )}
    </div>

    <div className="flex gap-2">
      {(consulta.saldo || 0) > 0 && (
        <button
          type="button"
          onClick={() => onPago(consulta)}
          className="flex-1 flex items-center justify-center gap-1 px-3 py-2 bg-amber-50 text-amber-700 rounded-lg text-sm font-medium"
        >
          <Wallet className="h-4 w-4" />
          Pago
        </button>
      )}
      <button
        type="button"
        onClick={() => onEditar(consulta)}
        className="flex-1 flex items-center justify-center gap-1 px-3 py-2 bg-primary-50 text-primary-700 hover:bg-primary-100 rounded-lg text-sm font-medium transition-colors"
      >
        <Edit className="h-4 w-4" />
        Editar
      </button>
      <button
        type="button"
        onClick={() => onEliminar(consulta.id)}
        className="flex-1 flex items-center justify-center gap-1 px-3 py-2 bg-red-50 text-red-700 hover:bg-red-100 rounded-lg text-sm font-medium transition-colors"
      >
        <Trash2 className="h-4 w-4" />
        Eliminar
      </button>
    </div>
  </div>
));

const ConsultasPage: React.FC = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingConsulta, setEditingConsulta] = useState<any | null>(null);
  const [pagoTratamiento, setPagoTratamiento] = useState<DeudaTratamiento | null>(null);
  const [filters, setFilters] = useState({
    mostrar_desde: 'Más recientes',
    cantidad: '100',
  });

  const queryClient = useQueryClient();

  const esEscritorio = useEsEscritorio();

  // La lista se filtra cuando se deja de escribir, para que el campo responda siempre.
  useEffect(() => {
    const timer = setTimeout(() => setBusqueda(normalizar(searchTerm).trim()), 200);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const limite = filters.cantidad === 'Todas' ? LIMITE_MAXIMO : parseInt(filters.cantidad);

  const listaQuery = useQuery(
    ['consultas', { periodo: filters.mostrar_desde, limite }],
    () => consultasService.getConsultas({ limit: limite, ...getDateRange(filters.mostrar_desde) }),
    { keepPreviousData: true }
  );

  // La búsqueda tiene que encontrar también prestaciones que no entraron en la cantidad elegida:
  // si hay más de las cargadas, recién al buscar se traen todas las del período.
  const faltanCargar =
    !!listaQuery.data && !listaQuery.isPreviousData && listaQuery.data.data.length < listaQuery.data.total;
  const buscarEnTodas = !!busqueda && faltanCargar && limite < LIMITE_MAXIMO;
  const todasQuery = useQuery(
    ['consultas', { periodo: filters.mostrar_desde, limite: LIMITE_MAXIMO }],
    () => consultasService.getConsultas({ limit: LIMITE_MAXIMO, ...getDateRange(filters.mostrar_desde) }),
    { enabled: buscarEnTodas }
  );

  const consultasData = buscarEnTodas && todasQuery.data ? todasQuery.data : listaQuery.data;
  const actualizando = listaQuery.isPreviousData || (buscarEnTodas && todasQuery.isLoading);
  const errorAlCargar = listaQuery.isError && !listaQuery.data;
  const errorAlBuscar = buscarEnTodas && todasQuery.isError && !todasQuery.data;

  // Texto de búsqueda de cada prestación, armado una sola vez.
  const indice = useMemo(
    () =>
      (consultasData?.data || []).map((consulta) => ({
        consulta,
        texto: normalizar(
          `${consulta.paciente?.nombre || ''} ${consulta.paciente?.apellido || ''} ${nombreTratamiento(consulta)}`
        ),
      })),
    [consultasData]
  );

  // Filtrar por paciente o tratamiento, sin importar tildes ni el orden de las palabras
  const filteredConsultas = useMemo(() => {
    const palabras = busqueda.split(/\s+/).filter(Boolean);
    return indice
      .filter((item) => palabras.every((palabra) => item.texto.includes(palabra)))
      .map((item) => item.consulta);
  }, [indice, busqueda]);

  const resumen = useMemo(() => {
    const ingresos = filteredConsultas.reduce((sum, c) => sum + montoAbonado(c), 0);
    const now = new Date();
    const esteMes = filteredConsultas.filter((c) => {
      const date = parseFechaLocal(c.fecha_consulta);
      return !!date && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
    }).length;
    return {
      ingresos,
      promedio: filteredConsultas.length ? ingresos / filteredConsultas.length : 0,
      esteMes,
    };
  }, [filteredConsultas]);

  const total = consultasData?.total || 0;
  // Los montos de arriba suman solo lo que está en la lista: si no es todo, hay que decirlo.
  const alcance = filteredConsultas.length < total
    ? ` (${filteredConsultas.length} ${filteredConsultas.length === 1 ? 'prestación' : 'prestaciones'})`
    : '';
  const hayFiltro = !!busqueda || filters.mostrar_desde !== 'Más recientes';

  // Se dibuja la lista de a tandas, igual que en Pacientes. Al cambiar la búsqueda o los filtros
  // se vuelve a la primera tanda.
  const listKey = `${busqueda}|${filters.mostrar_desde}|${filters.cantidad}`;
  const [visible, setVisible] = useState({ key: listKey, count: FILAS_POR_TANDA });
  const visibleCount = visible.key === listKey ? visible.count : FILAS_POR_TANDA;
  const visibleConsultas = useMemo(
    () => filteredConsultas.slice(0, visibleCount),
    [filteredConsultas, visibleCount]
  );
  const hasMore = visibleCount < filteredConsultas.length;
  const showMore = useCallback(
    () => setVisible({ key: listKey, count: visibleCount + FILAS_POR_TANDA }),
    [listKey, visibleCount]
  );

  // Suma otra tanda sola cuando el final de la lista se acerca a la pantalla.
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) showMore();
      },
      { rootMargin: '600px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, showMore]);

  // Delete consultation mutation
  const deleteMutation = useMutation(consultasService.deleteConsulta, {
    onSuccess: () => {
      queryClient.invalidateQueries('consultas');
      queryClient.invalidateQueries('analytics-resumen');
      queryClient.invalidateQueries('analytics-kpis');
      queryClient.invalidateQueries('costos-analisis');
      queryClient.invalidateQueries('punto-equilibrio');
      queryClient.invalidateQueries('patient-consultas');
      queryClient.invalidateQueries('deuda-resumen');
      queryClient.invalidateQueries('consultas-financial');
      toast.success('Prestación eliminada');
    },
    onError: (error: any) => avisarError(error, 'No pudimos eliminar la prestación. Probá de nuevo.')
  });
  const eliminar = deleteMutation.mutate;

  const openPago = useCallback((consulta: any) => {
    if (!consulta.paciente_id && !consulta.paciente?.id) return;
    setPagoTratamiento({
      consulta_id: consulta.id,
      paciente_id: consulta.paciente_id || consulta.paciente.id,
      paciente_nombre: consulta.paciente
        ? `${consulta.paciente.nombre} ${consulta.paciente.apellido}`
        : '',
      tratamiento: consulta.prestacion_usuario?.nombre_personalizado
        || consulta.prestacion_usuario?.prestacion?.nombre
        || 'Prestación',
      fecha_consulta: consulta.fecha_consulta,
      monto_total: consulta.monto_ars,
      monto_abonado: consulta.monto_abonado ?? consulta.monto_ars,
      saldo: consulta.saldo || 0,
    });
  }, []);

  const handleEdit = useCallback((consulta: any) => {
    setEditingConsulta(consulta);
    setShowModal(true);
  }, []);

  const handleDelete = useCallback(async (id: number) => {
    if (await confirmDialog({ title: '¿Eliminar esta prestación?', message: 'Deja de contarse en tus reportes. No se puede deshacer.', confirmLabel: 'Eliminar', tone: 'danger' })) {
      eliminar(id);
    }
  }, [eliminar]);

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingConsulta(null);
  };

  if (listaQuery.isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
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
        <div className="relative flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-4">
            <div className="bg-white/20 rounded-2xl p-4 backdrop-blur-sm">
              <Calendar className="h-8 w-8" />
            </div>
            <div>
              <motion.h1 
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 }}
                className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
              >
                <Sparkles className="h-8 w-8 animate-pulse" />
                Gestión de Prestaciones
              </motion.h1>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="text-white/90 mt-1 text-lg"
              >
                Administrá todas las prestaciones de tu consultorio
              </motion.p>
            </div>
          </div>
          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setShowModal(true)}
            className="btn-premium flex items-center space-x-2 text-base"
          >
            <Plus className="h-5 w-5" />
            <span>Nueva Prestación</span>
          </motion.button>
        </div>
      </motion.div>

      {/* Instagram-Style Stats */}
      {filteredConsultas.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <AnimatedCard delay={0.1}>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-blue-500 via-indigo-600 to-purple-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Total Prestaciones</div>
                <div className="text-4xl font-bold">{total}</div>
              </div>
            </motion.div>
          </AnimatedCard>

          <AnimatedCard delay={0.15}>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-emerald-500 via-green-600 to-teal-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Ingresos{alcance || ' totales'}</div>
                <div className="text-2xl font-bold">
                  ${resumen.ingresos.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </motion.div>
          </AnimatedCard>

          <AnimatedCard delay={0.2}>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-orange-500 via-amber-600 to-yellow-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Promedio{alcance}</div>
                <div className="text-2xl font-bold">
                  ${resumen.promedio.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </motion.div>
          </AnimatedCard>

          <AnimatedCard delay={0.25}>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-pink-500 via-rose-600 to-red-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Este Mes{alcance}</div>
                <div className="text-4xl font-bold">
                  {resumen.esteMes}
                </div>
              </div>
            </motion.div>
          </AnimatedCard>
        </div>
      )}

      {/* Premium Filters */}
      <AnimatedCard delay={0.1}>
        <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="flex-1">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-primary-500 h-5 w-5" />
                <input
                  type="text"
                  placeholder="Buscar por paciente o tratamiento..."
                  aria-label="Buscar por paciente o tratamiento"
                  className="form-input pl-10 bg-white/50 backdrop-blur-sm border-primary-200 focus:border-primary-500 focus:ring-primary-500"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
            <div className="flex gap-2">
              <select
                className="form-input bg-white/50 backdrop-blur-sm border-primary-200"
                aria-label="Período"
                value={filters.mostrar_desde}
                onChange={(e) => setFilters({ ...filters, mostrar_desde: e.target.value })}
              >
                <option>Este mes</option>
                <option>Último mes</option>
                <option>Este año</option>
                <option>Más recientes</option>
              </select>
              <select
                className="form-input bg-white/50 backdrop-blur-sm border-primary-200"
                aria-label="Cantidad de prestaciones"
                value={filters.cantidad}
                onChange={(e) => setFilters({ ...filters, cantidad: e.target.value })}
              >
                <option>10</option>
                <option>25</option>
                <option>50</option>
                <option>100</option>
                <option>Todas</option>
              </select>
            </div>
          </div>
        </div>
      </AnimatedCard>

      {/* Add Consulta Modal */}
      <AddConsultaModal
        isOpen={showModal}
        onClose={handleCloseModal}
        editingConsulta={editingConsulta}
      />
      {pagoTratamiento && (
        <RegistrarPagoModal
          isOpen={!!pagoTratamiento}
          onClose={() => setPagoTratamiento(null)}
          pacienteId={pagoTratamiento.paciente_id}
          tratamiento={pagoTratamiento}
        />
      )}

      {/* Premium Results */}
      <AnimatedCard delay={0.2}>
        <div className="glass rounded-2xl shadow-soft border border-white/20">
          <div className="flex items-center justify-between p-6 border-b border-gray-200/50">
            <h3 className="text-xl font-bold gradient-text flex items-center gap-2">
              <Calendar className="h-6 w-6 text-dental-500" />
              Prestaciones
              {!errorAlCargar && ` (${filteredConsultas.length}${filteredConsultas.length < total ? ` de ${total}` : ''})`}
            </h3>
            <div className="flex items-center gap-2 text-sm text-gray-600">
              {actualizando && <span aria-live="polite">{busqueda ? 'Buscando...' : 'Actualizando...'}</span>}
              {hayFiltro && (
                <>
                  <Filter className="h-5 w-5 text-primary-500" />
                  <span className="font-medium">Filtrado activo</span>
                </>
              )}
            </div>
          </div>

          {errorAlBuscar && (
            <div className="flex flex-wrap items-center gap-2 px-6 py-3 bg-amber-50 text-sm text-amber-800" role="alert">
              <span>No pudimos buscar en todas las prestaciones: se muestran solo las que ya estaban cargadas.</span>
              <button type="button" onClick={() => todasQuery.refetch()} className="font-semibold underline">
                Reintentar
              </button>
            </div>
          )}

          {errorAlCargar ? (
            <div className="text-center py-12 px-6" role="alert">
              <AlertCircle className="h-12 w-12 mx-auto mb-4 text-red-500" />
              <h3 className="text-xl font-bold text-gray-900 mb-2">No pudimos cargar las prestaciones</h3>
              <p className="text-gray-600 mb-6 max-w-sm mx-auto">
                Tus datos están guardados. Revisá la conexión y probá de nuevo.
              </p>
              <button
                type="button"
                onClick={() => listaQuery.refetch()}
                disabled={listaQuery.isFetching}
                className="btn-premium inline-flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`h-5 w-5 ${listaQuery.isFetching ? 'animate-spin' : ''}`} />
                {listaQuery.isFetching ? 'Cargando...' : 'Reintentar'}
              </button>
            </div>
          ) : filteredConsultas.length > 0 ? (
            <>
              {esEscritorio ? (
              <div className="overflow-x-auto">
                <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Paciente</th>
                    <th>Tratamiento</th>
                    <th>Monto</th>
                    <th>Abonado</th>
                    <th>Saldo</th>
                    <th>Medio de Pago</th>
                    <th>Observaciones</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleConsultas.map((consulta) => (
                    <FilaConsulta
                      key={consulta.id}
                      consulta={consulta}
                      onPago={openPago}
                      onEditar={handleEdit}
                      onEliminar={handleDelete}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            ) : (
            <div className="divide-y divide-gray-200">
              {visibleConsultas.map((consulta) => (
                <TarjetaConsulta
                  key={consulta.id}
                  consulta={consulta}
                  onPago={openPago}
                  onEditar={handleEdit}
                  onEliminar={handleDelete}
                />
              ))}
            </div>
            )}

            {hasMore && (
              <div ref={sentinelRef} className="py-6 flex flex-col items-center gap-2">
                <p className="text-sm text-gray-600">
                  Mostrando {visibleConsultas.length} de {filteredConsultas.length} prestaciones
                </p>
                <button
                  type="button"
                  onClick={showMore}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
                >
                  Mostrar más
                </button>
              </div>
            )}
          </>
        ) : buscarEnTodas && todasQuery.isLoading ? (
          <div className="flex items-center justify-center py-12">
            <LoadingSpinner size="lg" />
          </div>
        ) : (
          <div className="text-center py-12 px-6">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              <div className="w-20 h-20 mx-auto mb-4 bg-gradient-dental rounded-full flex items-center justify-center shadow-glow-dental">
                <Calendar className="h-10 w-10 text-white" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">No hay prestaciones</h3>
              <p className="text-gray-600 mb-6 max-w-sm mx-auto">
                {busqueda
                  ? 'No se encontraron prestaciones con ese criterio'
                  : filters.mostrar_desde !== 'Más recientes'
                    ? 'No hay prestaciones en el período seleccionado'
                    : 'Aún no hay prestaciones registradas'}
              </p>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setShowModal(true)}
                className="btn-premium inline-flex items-center gap-2"
              >
                <Plus className="h-5 w-5" />
                {hayFiltro ? 'Nueva Prestación' : 'Registrar Primera Prestación'}
              </motion.button>
            </motion.div>
          </div>
        )}
        </div>
      </AnimatedCard>
    </div>
  );
};

export default ConsultasPage;
