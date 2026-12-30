import React, { useEffect, useRef, useState } from 'react';
import { formatMontoAR } from '@/utils/dinero';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { pacientesService, consultasService, pagosService } from '../services';
import LoadingSpinner from '../components/LoadingSpinner';
import AnimatedCard from '../components/AnimatedCard';
import { motion } from 'framer-motion';
import { Search, Edit, Trash2, Users, Sparkles, X, BarChart3, ArrowUpDown, Plus, AlertCircle, CheckSquare, Square, UserX, UserCheck, GitMerge, FileText } from 'lucide-react';
import MergePacientesModal from '../components/MergePacientesModal';
import AddPacienteModal from '../components/AddPacienteModal';
import { toast } from 'react-hot-toast';
import { formatDateToDDMMYYYY, calculateAge } from '../utils/dateFormat';
import { useAppMode } from '../contexts/AppModeContext';
import { confirmDialog } from '@/components/ConfirmDialog';
import { coincideBusqueda, mostrarErrorDeApi, textoDeBusqueda } from '@/services/pacientes';
import { mensajeDeError } from '@/utils/errores';
import { Paciente } from '@/types';

// Cuántas tarjetas se dibujan de entrada y cuántas se suman al llegar al final de la lista.
const TARJETAS_POR_TANDA = 30;

type Orden = 'nombre' | 'apellido' | 'fecha_registro';
type Estado = 'activos' | 'inactivos' | 'todos';
type Accion = 'eliminar' | 'inactivar' | 'reactivar';

const comparador = new Intl.Collator('es', { sensitivity: 'base' });

// Las acciones sobre varios pacientes hacen un pedido por paciente y el servidor acepta unos
// 10 por segundo: se mandan de a pocos, con una pausa entre tandas.
const PEDIDOS_POR_TANDA = 4;
const PAUSA_ENTRE_TANDAS_MS = 500;

const TEXTOS_ACCION: Record<Accion, { uno: string; varios: string; errorUno: string; progreso: string }> = {
  eliminar: {
    uno: 'Paciente eliminado',
    varios: 'eliminados',
    errorUno: 'No se pudo eliminar el paciente',
    progreso: 'Eliminando',
  },
  inactivar: {
    uno: 'Paciente marcado como inactivo',
    varios: 'marcados como inactivos',
    errorUno: 'No se pudo marcar el paciente como inactivo',
    progreso: 'Marcando como inactivos',
  },
  reactivar: {
    uno: 'Paciente reactivado',
    varios: 'reactivados',
    errorUno: 'No se pudo reactivar el paciente',
    progreso: 'Reactivando',
  },
};

const ejecutarAccion = async (accion: Accion, id: number): Promise<void> => {
  if (accion === 'eliminar') await pacientesService.deletePaciente(id);
  else await pacientesService.updatePaciente(id, { activo: accion === 'reactivar' });
};

const describirPacientes = (n: number): string => `${n} ${n === 1 ? 'paciente' : 'pacientes'}`;

const PacientesPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { mode } = useAppMode();
  const [showForm, setShowForm] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [editingPaciente, setEditingPaciente] = useState<Paciente | null>(null);
  // La búsqueda, el orden y el filtro arrancan de la URL: así se conservan al volver de una ficha.
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') ?? '');
  const [sortBy, setSortBy] = useState<Orden>(() => {
    const orden = searchParams.get('orden');
    return orden === 'nombre' || orden === 'fecha_registro' ? orden : 'apellido';
  });
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(() => (searchParams.get('dir') === 'desc' ? 'desc' : 'asc'));
  const [estado, setEstado] = useState<Estado>(() => {
    const valor = searchParams.get('estado');
    return valor === 'inactivos' || valor === 'todos' ? valor : 'activos';
  });
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const queryClient = useQueryClient();

  const parametrosLista = React.useMemo(() => {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (sortBy !== 'apellido') params.set('orden', sortBy);
    if (sortOrder === 'desc') params.set('dir', 'desc');
    if (estado !== 'activos') params.set('estado', estado);
    return params.toString();
  }, [searchQuery, sortBy, sortOrder, estado]);

  // Con una pausa: los navegadores limitan cuántas veces por segundo se puede cambiar la URL.
  useEffect(() => {
    if (parametrosLista === searchParams.toString()) return;
    const timer = setTimeout(() => setSearchParams(parametrosLista, { replace: true }), 300);
    return () => clearTimeout(timer);
  }, [parametrosLista, searchParams, setSearchParams]);

  const abrirFicha = (id: number, extra = '') => {
    // Si se abre la ficha antes de que pase la pausa, la URL de la lista todavía no está al día.
    if (parametrosLista !== searchParams.toString()) {
      navigate({ pathname: location.pathname, search: parametrosLista }, { replace: true });
    }
    navigate(`/${mode}/pacientes/${id}/dashboard${extra}`, { state: { listaSearch: parametrosLista } });
  };

  // Fetch patients
  const { data: pacientes, isLoading, refetch } = useQuery<Paciente[]>(
    'pacientes',
    () => pacientesService.getPacientes({ limit: 5000 })
  );

  // Fetch all consultas to get prestaciones count per patient
  const { data: consultasData } = useQuery(
    'consultas',
    () => consultasService.getConsultas({ limit: 5000 }),
    { enabled: !!pacientes }
  );

  const { data: deudaResumen } = useQuery('deuda-resumen', () => pagosService.getResumen());

  const deudaPorPaciente = React.useMemo(() => {
    const map: Record<number, number> = {};
    deudaResumen?.por_paciente.forEach((item) => {
      map[item.paciente_id] = item.saldo;
    });
    return map;
  }, [deudaResumen]);

  // Create a map of patient ID to consultas count
  const consultasPorPaciente = React.useMemo(() => {
    if (!consultasData?.data) return {};
    const map: Record<number, number> = {};
    consultasData.data.forEach((consulta: any) => {
      if (consulta.paciente?.id) {
        map[consulta.paciente.id] = (map[consulta.paciente.id] || 0) + 1;
      }
    });
    return map;
  }, [consultasData]);

  // Ordenar solo cuando cambian los datos o el orden, no en cada tecla de la búsqueda.
  const sortedPacientes = React.useMemo(() => {
    if (!pacientes) return [];

    if (sortBy === 'fecha_registro') {
      // "Más recientes": siempre del alta más nueva a la más vieja.
      return [...pacientes].sort((a, b) => {
        const fechaA = a.fecha_registro || '';
        const fechaB = b.fecha_registro || '';
        if (fechaA !== fechaB) return fechaA < fechaB ? 1 : -1;
        return b.id - a.id;
      });
    }

    const otro = sortBy === 'apellido' ? 'nombre' : 'apellido';
    const sentido = sortOrder === 'asc' ? 1 : -1;
    return [...pacientes].sort(
      (a, b) => sentido * (comparador.compare(a[sortBy], b[sortBy]) || comparador.compare(a[otro], b[otro]))
    );
  }, [pacientes, sortBy, sortOrder]);

  // Texto de búsqueda de cada paciente, armado una sola vez.
  const searchIndex = React.useMemo(
    () => sortedPacientes.map((p) => ({ paciente: p, texto: textoDeBusqueda(p) })),
    [sortedPacientes]
  );

  const busqueda = searchQuery.trim();
  const coincidencias = React.useMemo(() => {
    if (!busqueda) return sortedPacientes;
    return searchIndex.filter((item) => coincideBusqueda(item.texto, busqueda)).map((item) => item.paciente);
  }, [sortedPacientes, searchIndex, busqueda]);

  const filteredAndSortedPacientes = React.useMemo(
    () => (estado === 'todos' ? coincidencias : coincidencias.filter((p) => p.activo === (estado === 'activos'))),
    [coincidencias, estado]
  );
  // Coincidencias que el filtro de activos/inactivos está escondiendo.
  const coincidenciasOcultas = busqueda ? coincidencias.length - filteredAndSortedPacientes.length : 0;

  // Se dibuja la lista de a tandas: con cientos de pacientes, dibujar todas las tarjetas
  // en cada tecla es lo que hacía lenta la búsqueda. Al cambiar la búsqueda o el orden
  // se vuelve a la primera tanda.
  const listKey = `${searchQuery}|${sortBy}|${sortOrder}|${estado}`;
  const [visible, setVisible] = useState({ key: listKey, count: TARJETAS_POR_TANDA });
  const visibleCount = visible.key === listKey ? visible.count : TARJETAS_POR_TANDA;
  const visiblePacientes = React.useMemo(
    () => filteredAndSortedPacientes.slice(0, visibleCount),
    [filteredAndSortedPacientes, visibleCount]
  );
  const hasMore = visibleCount < filteredAndSortedPacientes.length;
  const showMore = React.useCallback(
    () => setVisible({ key: listKey, count: visibleCount + TARJETAS_POR_TANDA }),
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

  // Al cambiar la búsqueda o el filtro se limpia la selección, para no actuar sobre pacientes que ya no se ven.
  useEffect(() => {
    setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
  }, [busqueda, estado]);

  const seleccionados = React.useMemo(
    () => filteredAndSortedPacientes.filter((p) => selectedIds.has(p.id)),
    [filteredAndSortedPacientes, selectedIds]
  );

  // Eliminar, inactivar o reactivar uno o varios pacientes
  const accionMutation = useMutation(
    async ({ accion, ids }: { accion: Accion; ids: number[] }) => {
      const fallidos: number[] = [];
      let primerError: unknown = null;
      let cortar = false;
      setProgreso({ hechos: 0, total: ids.length });

      for (let i = 0; i < ids.length; i += PEDIDOS_POR_TANDA) {
        const tanda = ids.slice(i, i + PEDIDOS_POR_TANDA);
        if (cortar) {
          fallidos.push(...tanda);
          continue;
        }
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, PAUSA_ENTRE_TANDAS_MS));
        const resultados = await Promise.allSettled(tanda.map((id) => ejecutarAccion(accion, id)));
        resultados.forEach((resultado, j) => {
          if (resultado.status === 'fulfilled') return;
          fallidos.push(tanda[j]);
          primerError = primerError ?? resultado.reason;
          // Sin conexión o con la sesión vencida, seguir insistiendo no sirve.
          const status = resultado.reason?.response?.status;
          if (!status || status === 401) cortar = true;
        });
        setProgreso({ hechos: i + tanda.length, total: ids.length });
      }

      return { fallidos, primerError };
    },
    {
      onSuccess: ({ fallidos, primerError }, { accion, ids }) => {
        const textos = TEXTOS_ACCION[accion];
        // Los que fallaron quedan seleccionados, para poder elegir otra acción (por ejemplo, inactivarlos).
        setSelectedIds((prev) => new Set([...prev].filter((id) => !ids.includes(id) || fallidos.includes(id))));

        const hechos = ids.length - fallidos.length;
        if (fallidos.length === 0) {
          toast.success(ids.length === 1 ? textos.uno : `${ids.length} pacientes ${textos.varios}`);
        } else if (ids.length === 1) {
          mostrarErrorDeApi(primerError, textos.errorUno);
        } else {
          const motivo = mensajeDeError(primerError, '');
          toast.error(
            `Pacientes ${textos.varios}: ${hechos} de ${ids.length}. ` +
              `Con ${fallidos.length} no se pudo${motivo ? `: ${motivo}` : '.'}`,
            { duration: 8000 }
          );
        }
      },
      onSettled: () => {
        setProgreso(null);
        queryClient.invalidateQueries('pacientes');
        queryClient.invalidateQueries('paciente');
        queryClient.invalidateQueries('consultas');
        queryClient.invalidateQueries('deuda-resumen');
      },
    }
  );

  // Selection handlers
  const todosSeleccionados =
    filteredAndSortedPacientes.length > 0 && seleccionados.length === filteredAndSortedPacientes.length;

  const toggleSelectAll = () => {
    if (todosSeleccionados) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredAndSortedPacientes.map(p => p.id)));
    }
  };

  const toggleSelect = (id: number) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const handleDelete = async (lista: Paciente[]) => {
    if (lista.length === 0) return;
    const uno = lista.length === 1;

    const confirmed = await confirmDialog({
      title: uno
        ? `¿Eliminar a ${lista[0].nombre} ${lista[0].apellido} para siempre?`
        : `¿Eliminar ${lista.length} pacientes para siempre?`,
      message:
        (uno
          ? 'Se borran sus datos, su historia clínica y sus prestaciones. Sus turnos quedan en la agenda, sin ficha de paciente.\n' +
            'Si tiene pagos o presupuestos no se puede eliminar, pero sí marcar como inactivo.\n'
          : 'Se borran sus datos, historias clínicas y prestaciones. Sus turnos quedan en la agenda, sin ficha de paciente.\n' +
            'Los que tienen pagos o presupuestos no se eliminan, pero podés marcarlos como inactivos.\n') +
        'Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar para siempre',
      tone: 'danger',
    });

    if (confirmed) {
      accionMutation.mutate({ accion: 'eliminar', ids: lista.map((p) => p.id) });
    }
  };

  const handleInactivate = async (lista: Paciente[]) => {
    if (lista.length === 0) return;

    const confirmed = await confirmDialog({
      title:
        lista.length === 1
          ? `¿Marcar a ${lista[0].nombre} ${lista[0].apellido} como inactivo?`
          : `¿Marcar ${lista.length} pacientes como inactivos?`,
      message:
        'Se conservan todos sus datos, pero dejan de aparecer en la lista de activos.\n' +
        'Podés reactivarlos cuando quieras: elegí "Inactivos" en el filtro de la lista.',
      confirmLabel: lista.length === 1 ? 'Marcar como inactivo' : 'Marcar como inactivos',
    });

    if (confirmed) {
      accionMutation.mutate({ accion: 'inactivar', ids: lista.map((p) => p.id) });
    }
  };

  const handleReactivate = (lista: Paciente[]) => {
    if (lista.length === 0) return;
    accionMutation.mutate({ accion: 'reactivar', ids: lista.map((p) => p.id) });
  };

  const seleccionadosActivos = seleccionados.filter((p) => p.activo);
  const seleccionadosInactivos = seleccionados.filter((p) => !p.activo);

  const handleEdit = (paciente: Paciente) => {
    setEditingPaciente(paciente);
    setShowForm(true);
  };

  if (isLoading) return <LoadingSpinner />;
  if (!pacientes) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="h-12 w-12 text-red-400 mx-auto mb-4" />
        <h3 className="text-lg font-medium text-gray-900 mb-2">No se pudieron cargar los pacientes</h3>
        <p className="text-gray-600 mb-4">Revisá tu conexión y probá de nuevo.</p>
        <button onClick={() => refetch()} className="btn-primary">
          Reintentar
        </button>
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
              <Users className="h-8 w-8" />
            </div>
            <div>
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 }}
                className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
              >
                <Sparkles className="h-8 w-8 animate-pulse" />
                Gestión de Pacientes
              </motion.h1>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="text-white/90 mt-1 text-lg"
              >
                Administrá la información de tus pacientes
              </motion.p>
            </div>
          </div>
          <div className="flex gap-3">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowMergeModal(true)}
              className="px-4 py-2 bg-purple-600 text-white rounded-xl hover:bg-purple-700 transition-all flex items-center space-x-2 text-base shadow-lg"
            >
              <GitMerge className="h-5 w-5" />
              <span>Fusionar Pacientes</span>
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowForm(true)}
              className="btn-premium flex items-center space-x-2 text-base"
            >
              <Plus className="h-5 w-5" />
              <span>Nuevo Paciente</span>
            </motion.button>
          </div>
        </div>
      </motion.div>

      {/* Search and Filter Bar */}
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6"
      >
        <div className="glass rounded-2xl p-4 shadow-lg border border-white/20">
          <div className="flex flex-col sm:flex-row gap-4">
            {/* Search Input */}
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
              <input
                type="text"
                placeholder="Buscar por nombre, apellido, DNI, email o teléfono..."
                aria-label="Buscar pacientes"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-white/80 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent transition-all text-gray-700 placeholder-gray-400"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Borrar la búsqueda"
                  title="Borrar la búsqueda"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              )}
            </div>

            {/* Status filter and sort controls */}
            <div className="flex flex-wrap gap-2">
              <select
                value={estado}
                onChange={(e) => setEstado(e.target.value as Estado)}
                aria-label="Mostrar pacientes activos o inactivos"
                className="px-4 py-2.5 bg-white/80 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 text-gray-700"
              >
                <option value="activos">Activos</option>
                <option value="inactivos">Inactivos</option>
                <option value="todos">Todos</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as Orden)}
                aria-label="Ordenar pacientes por"
                className="px-4 py-2.5 bg-white/80 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 text-gray-700"
              >
                <option value="apellido">Apellido</option>
                <option value="nombre">Nombre</option>
                <option value="fecha_registro">Más recientes</option>
              </select>
              {sortBy !== 'fecha_registro' && (
                <button
                  onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                  className="px-4 py-2.5 bg-white/80 border border-gray-200 rounded-xl hover:bg-dental-50 transition-colors"
                  aria-label={sortOrder === 'asc' ? 'Orden de la A a la Z. Cambiar a Z-A' : 'Orden de la Z a la A. Cambiar a A-Z'}
                  title={sortOrder === 'asc' ? 'De la A a la Z' : 'De la Z a la A'}
                >
                  <ArrowUpDown className="h-5 w-5 text-gray-700" />
                </button>
              )}
            </div>
          </div>

          {/* Results count */}
          {busqueda && (
            <div className="mt-3 text-sm text-gray-600">
              {filteredAndSortedPacientes.length} {filteredAndSortedPacientes.length === 1 ? 'resultado encontrado' : 'resultados encontrados'}
              {coincidenciasOcultas > 0 && filteredAndSortedPacientes.length > 0 && (
                <button
                  onClick={() => setEstado('todos')}
                  className="ml-2 font-medium text-dental-700 underline hover:no-underline"
                >
                  Ver también {coincidenciasOcultas} {estado === 'activos' ? 'inactivo' : 'activo'}{coincidenciasOcultas === 1 ? '' : 's'}
                </button>
              )}
            </div>
          )}
        </div>
      </motion.div>

      {/* Add/Edit Paciente Modal */}
      <AddPacienteModal
        isOpen={showForm}
        onClose={() => {
          setShowForm(false);
          setEditingPaciente(null);
        }}
        editingPatientId={editingPaciente?.id}
        initialData={editingPaciente ? {
          nombre: editingPaciente.nombre,
          apellido: editingPaciente.apellido,
          dni: editingPaciente.dni,
          email: editingPaciente.email,
          telefono: editingPaciente.telefono,
          fecha_nacimiento: editingPaciente.fecha_nacimiento,
          obra_social: editingPaciente.obra_social,
          numero_afiliado: editingPaciente.numero_afiliado,
          direccion: editingPaciente.direccion,
          contacto_emergencia: editingPaciente.contacto_emergencia,
          alergias: editingPaciente.alergias,
          medicamentos_actuales: editingPaciente.medicamentos_actuales,
          observaciones_medicas: editingPaciente.observaciones_medicas
        } : undefined}
        onSuccess={() => {
          setShowForm(false);
          setEditingPaciente(null);
        }}
      />

      {/* Premium Patients Grid */}
      <div>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 gap-4">
          <div>
            <h3 className="text-2xl font-bold gradient-text mb-1">Pacientes Registrados</h3>
            <p className="text-gray-600">Gestioná tu cartera de pacientes ({describirPacientes(filteredAndSortedPacientes.length)})</p>
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {filteredAndSortedPacientes.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <button
              onClick={toggleSelectAll}
              disabled={accionMutation.isLoading}
              className="flex items-center gap-2 px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors text-sm font-medium disabled:opacity-50"
            >
              {todosSeleccionados ? (
                <>
                  <CheckSquare className="h-4 w-4" />
                  <span>Deseleccionar Todos</span>
                </>
              ) : (
                <>
                  <Square className="h-4 w-4" />
                  <span>Seleccionar Todos ({filteredAndSortedPacientes.length})</span>
                </>
              )}
            </button>
            
            {seleccionados.length > 0 && (
              <>
                <span className="text-sm text-gray-600 font-medium">
                  {seleccionados.length} seleccionado{seleccionados.length > 1 ? 's' : ''}
                </span>
                
                {seleccionadosActivos.length > 0 && (
                  <button
                    onClick={() => handleInactivate(seleccionadosActivos)}
                    disabled={accionMutation.isLoading}
                    className="flex items-center gap-2 px-4 py-2 bg-yellow-100 hover:bg-yellow-200 text-yellow-800 rounded-lg transition-colors text-sm font-medium disabled:opacity-50"
                  >
                    <UserX className="h-4 w-4" />
                    <span>Marcar como Inactivos</span>
                  </button>
                )}

                {seleccionadosInactivos.length > 0 && (
                  <button
                    onClick={() => handleReactivate(seleccionadosInactivos)}
                    disabled={accionMutation.isLoading}
                    className="flex items-center gap-2 px-4 py-2 bg-green-100 hover:bg-green-200 text-green-800 rounded-lg transition-colors text-sm font-medium disabled:opacity-50"
                  >
                    <UserCheck className="h-4 w-4" />
                    <span>Reactivar</span>
                  </button>
                )}
                
                <button
                  onClick={() => handleDelete(seleccionados)}
                  disabled={accionMutation.isLoading}
                  className="flex items-center gap-2 px-4 py-2 bg-red-100 hover:bg-red-200 text-red-800 rounded-lg transition-colors text-sm font-medium disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Eliminar Permanentemente</span>
                </button>
              </>
            )}

            {progreso && progreso.total > 1 && accionMutation.variables && (
              <span role="status" className="text-sm text-gray-600">
                {TEXTOS_ACCION[accionMutation.variables.accion].progreso}: {progreso.hechos} de {progreso.total}...
              </span>
            )}
          </div>
        )}

        {filteredAndSortedPacientes.length === 0 && pacientes.length > 0 ? (
          <div className="text-center py-16 px-6">
            <Search className="h-12 w-12 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-4">
              {busqueda
                ? `Sin resultados para '${busqueda}'${
                    estado === 'todos' ? '' : estado === 'activos' ? ' entre los pacientes activos' : ' entre los pacientes inactivos'
                  }`
                : estado === 'inactivos'
                  ? 'No hay pacientes inactivos'
                  : 'No hay pacientes activos'}
            </h3>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {busqueda ? (
                <>
                  {coincidenciasOcultas > 0 && (
                    <button onClick={() => setEstado('todos')} className="btn-primary">
                      Ver {describirPacientes(coincidenciasOcultas)} {estado === 'activos' ? 'inactivo' : 'activo'}{coincidenciasOcultas === 1 ? '' : 's'}
                    </button>
                  )}
                  <button
                    onClick={() => setSearchQuery('')}
                    className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
                  >
                    Borrar la búsqueda
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setEstado('todos')}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
                >
                  Ver todos los pacientes
                </button>
              )}
            </div>
          </div>
        ) : filteredAndSortedPacientes.length === 0 ? (
          <AnimatedCard delay={0.2}>
            <div className="text-center py-16 px-6">
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.3 }}
              >
                <div className="w-24 h-24 mx-auto mb-6 bg-gradient-dental rounded-3xl flex items-center justify-center shadow-glow-dental">
                  <Users className="h-12 w-12 text-white" />
                </div>
                <h3 className="text-2xl font-bold gradient-text mb-3">No hay pacientes</h3>
                <p className="text-gray-600 mb-8 max-w-md mx-auto text-lg">
                  Empezá agregando tu primer paciente para gestionar su historial y tratamientos
                </p>
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setShowForm(true)}
                  className="btn-premium inline-flex items-center gap-2"
                >
                  <Plus className="h-5 w-5" />
                  Agregar Primer Paciente
                </motion.button>
              </motion.div>
            </div>
          </AnimatedCard>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {visiblePacientes.map((paciente: Paciente, index) => (
              // Entrada corta y con tope: antes el retraso crecía con la posición (0,05 s por tarjeta)
              // y un resultado de búsqueda podía tardar varios segundos en aparecer.
              <AnimatedCard
                key={paciente.id}
                duration={0.25}
                delay={searchQuery ? 0 : Math.min(index, 8) * 0.03}
              >
                <motion.div
                  whileHover={{ y: -5, boxShadow: "0 20px 40px rgba(0,0,0,0.1)" }}
                  className="bg-white rounded-2xl shadow-lg overflow-hidden border-2 border-transparent hover:border-dental-400 transition-all duration-300"
                >
                  {/* Header with Avatar */}
                  <div className="bg-gradient-dental p-5 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-white opacity-10 rounded-full -mr-16 -mt-16"></div>
                    
                    {/* Checkbox for selection */}
                    <div className="absolute top-3 left-3 z-20">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(paciente.id);
                        }}
                        aria-pressed={selectedIds.has(paciente.id)}
                        aria-label={`Seleccionar a ${paciente.nombre} ${paciente.apellido}`}
                        title="Seleccionar"
                        className="w-6 h-6 rounded bg-white/20 backdrop-blur-sm border-2 border-white/50 hover:bg-white/30 flex items-center justify-center transition-all"
                      >
                        {selectedIds.has(paciente.id) ? (
                          <CheckSquare className="h-4 w-4 text-white fill-white" />
                        ) : (
                          <Square className="h-4 w-4 text-white" />
                        )}
                      </button>
                    </div>

                    <div className="relative z-10 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-14 h-14 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border-2 border-white/30">
                          <span className="text-2xl font-bold text-white">
                            {paciente.nombre?.charAt(0)}{paciente.apellido?.charAt(0)}
                          </span>
                        </div>
                        <div>
                          <h4 className="text-lg font-bold text-white">
                            {paciente.nombre} {paciente.apellido}
                          </h4>
                        </div>
                      </div>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                        paciente.activo 
                          ? 'bg-green-400 text-green-900' 
                          : 'bg-gray-400 text-gray-900'
                      }`}>
                        {paciente.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </div>
                  </div>

                  {/* Content */}
                  <div className="p-5">
                    {/* DNI Temporal Warning */}
                    {paciente.dni && paciente.dni.startsWith('CSV-') && (
                      <div className="mb-3 p-2 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-amber-900">DNI Temporal</p>
                          <p className="text-xs text-amber-700 truncate">{paciente.dni}</p>
                        </div>
                      </div>
                    )}
                    
                    {/* Contact Info */}
                    <div className="space-y-2 mb-4">
                      {paciente.email && (
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <div className="w-1.5 h-1.5 rounded-full bg-dental-500"></div>
                          <span className="truncate">{paciente.email}</span>
                        </div>
                      )}
                      {paciente.telefono && (
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <div className="w-1.5 h-1.5 rounded-full bg-dental-500"></div>
                          <span>{paciente.telefono}</span>
                        </div>
                      )}
                      {paciente.obra_social && (
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <div className="w-1.5 h-1.5 rounded-full bg-dental-500"></div>
                          <span>{paciente.obra_social}</span>
                        </div>
                      )}
                    </div>

                    {/* Birth Date & Age */}
                    {paciente.fecha_nacimiento && (
                      <div className="mb-4 p-3 bg-gradient-to-br from-blue-50 to-indigo-50 rounded-xl border border-blue-200">
                        <div className="text-xs text-blue-700 font-medium mb-1">Nacimiento</div>
                        <div className="flex items-center justify-between">
                          <div className="text-sm font-semibold text-blue-900">
                            {formatDateToDDMMYYYY(paciente.fecha_nacimiento)}
                          </div>
                          {calculateAge(paciente.fecha_nacimiento) !== null && (
                            <div className="text-xl font-bold text-blue-600">
                              {calculateAge(paciente.fecha_nacimiento)} años
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Prestaciones Count */}
                    <div className="mb-4 p-3 bg-gradient-to-br from-green-50 to-emerald-50 rounded-xl border border-green-200">
                      <div className="flex items-center justify-between">
                        <div className="text-xs text-green-700 font-medium">Prestaciones</div>
                        <div className="text-2xl font-bold text-green-600">
                          {consultasPorPaciente[paciente.id] || 0}
                        </div>
                      </div>
                      <div className="text-xs text-green-600 mt-1">
                        {consultasPorPaciente[paciente.id] === 1 ? 'tratamiento realizado' : 'tratamientos realizados'}
                      </div>
                    </div>

                    {(deudaPorPaciente[paciente.id] || 0) > 0 && (
                      <div className="mb-4 p-3 bg-gradient-to-br from-amber-50 to-orange-50 rounded-xl border border-amber-200">
                        <div className="flex items-center justify-between">
                          <div className="text-xs text-amber-800 font-medium">Saldo pendiente</div>
                          <div className="text-lg font-bold text-amber-700">
                            ${formatMontoAR(deudaPorPaciente[paciente.id])}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="grid grid-cols-3 gap-2">
                      <motion.button
                        whileHover={{ scale: 1.01 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => abrirFicha(paciente.id)}
                        className="flex flex-col items-center gap-1 p-2 bg-green-50 text-green-700 hover:bg-green-100 rounded-lg text-xs font-medium transition-colors"
                      >
                        <BarChart3 className="h-4 w-4" />
                        <span>Ver ficha</span>
                      </motion.button>
                      <motion.button
                        whileHover={{ scale: 1.01 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => abrirFicha(paciente.id, '?nuevoPresupuesto=1')}
                        aria-label={`Nuevo presupuesto para ${paciente.nombre} ${paciente.apellido}`}
                        title="Nuevo presupuesto"
                        className="flex flex-col items-center gap-1 p-2 bg-teal-50 text-teal-700 hover:bg-teal-100 rounded-lg text-xs font-medium transition-colors"
                      >
                        <FileText className="h-4 w-4" />
                        <span>Presup.</span>
                      </motion.button>
                      <motion.button
                        whileHover={{ scale: 1.01 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => handleEdit(paciente)}
                        className="flex flex-col items-center gap-1 p-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-xs font-medium transition-colors"
                      >
                        <Edit className="h-4 w-4" />
                        <span>Editar</span>
                      </motion.button>
                    </div>

                    {/* Acciones que sacan al paciente de la lista, separadas de las de todos los días */}
                    <div className="mt-3 pt-2 border-t border-gray-100 flex items-center justify-between">
                      {paciente.activo ? (
                        <button
                          onClick={() => handleInactivate([paciente])}
                          disabled={accionMutation.isLoading}
                          className="flex items-center gap-1 px-2 py-1.5 text-xs text-gray-500 hover:text-yellow-800 rounded-lg transition-colors disabled:opacity-50"
                        >
                          <UserX className="h-3.5 w-3.5" />
                          <span>Marcar inactivo</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => handleReactivate([paciente])}
                          disabled={accionMutation.isLoading}
                          className="flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-green-700 bg-green-50 hover:bg-green-100 rounded-lg transition-colors disabled:opacity-50"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Reactivar</span>
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete([paciente])}
                        disabled={accionMutation.isLoading}
                        className="flex items-center gap-1 px-2 py-1.5 text-xs text-gray-500 hover:text-red-700 rounded-lg transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Eliminar</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              </AnimatedCard>
            ))}
          </div>
        )}

        {hasMore && (
          <div ref={sentinelRef} className="mt-8 flex flex-col items-center gap-2">
            <p className="text-sm text-gray-600">
              Mostrando {visiblePacientes.length} de {filteredAndSortedPacientes.length} pacientes
            </p>
            <button
              onClick={showMore}
              className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
            >
              Mostrar más
            </button>
          </div>
        )}
      </div>

      {/* Merge Patients Modal */}
      <MergePacientesModal
        isOpen={showMergeModal}
        onClose={() => setShowMergeModal(false)}
      />
    </div>
  );
};

export default PacientesPage;