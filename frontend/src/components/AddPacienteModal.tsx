import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, User, Mail, Phone, Calendar, CreditCard, Building2, Save, MapPin, Hash } from 'lucide-react';
import { useMutation, useQueryClient } from 'react-query';
import { pacientesService } from '../services';
import { mostrarErrorDeApi, PacienteCambios } from '../services/pacientes';
import { Paciente } from '../types';
import toast from 'react-hot-toast';
import { dateInputToISO, isoToDateInput } from '../utils/dateUtils';
import { hoyLocalISO } from '../utils/fechas';

interface PacienteForm {
  nombre: string;
  apellido: string;
  dni: string;
  email?: string;
  telefono?: string;
  fecha_nacimiento?: string;
  obra_social?: string;
  numero_afiliado?: string;
  direccion?: string;
  contacto_emergencia?: string;
  alergias?: string;
  medicamentos_actuales?: string;
  observaciones_medicas?: string;
}

interface AddPacienteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (paciente: any) => void;
  initialData?: Partial<PacienteForm>;
  editingPatientId?: number;
}

const FORM_VACIO: Required<PacienteForm> = {
  nombre: '',
  apellido: '',
  dni: '',
  email: '',
  telefono: '',
  fecha_nacimiento: '',
  obra_social: '',
  numero_afiliado: '',
  direccion: '',
  contacto_emergencia: '',
  alergias: '',
  medicamentos_actuales: '',
  observaciones_medicas: ''
};

const CAMPOS = Object.keys(FORM_VACIO) as (keyof PacienteForm)[];

const SIN_TOCAR = { nombre: false, apellido: false, dni: false };

// Los mismos límites que valida el backend.
const MAX_TELEFONO = 20;
const EMAIL_COMPLETO = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

// La API manda null en los datos vacíos; los campos del formulario necesitan texto.
const armarFormulario = (datos?: Partial<PacienteForm>): Required<PacienteForm> => {
  const form = { ...FORM_VACIO };
  CAMPOS.forEach((campo) => {
    form[campo] = datos?.[campo] ?? '';
  });
  form.fecha_nacimiento = isoToDateInput(form.fecha_nacimiento);
  return form;
};

const AddPacienteModal: React.FC<AddPacienteModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialData,
  editingPatientId
}) => {
  const queryClient = useQueryClient();
  
  const [formData, setFormData] = useState<Required<PacienteForm>>(FORM_VACIO);
  // Los datos con los que se abrió el formulario: al editar se manda solo lo que cambió.
  const originalRef = useRef<Required<PacienteForm>>(FORM_VACIO);

  const [touched, setTouched] = useState(SIN_TOCAR);

  // El modal queda montado cuando se cierra, así que los datos se cargan cada vez que se abre.
  // Mientras está abierto no se vuelven a cargar: initialData es un objeto nuevo en cada render
  // y pisaría lo que se está escribiendo.
  const estabaAbierto = useRef(false);
  useEffect(() => {
    if (isOpen && !estabaAbierto.current) {
      const inicial = armarFormulario(initialData);
      originalRef.current = inicial;
      setFormData(inicial);
      setTouched(SIN_TOCAR);
    }
    estabaAbierto.current = isOpen;
  }, [isOpen, initialData]);

  const createMutation = useMutation(pacientesService.createPaciente, {
    onSuccess: (data) => {
      queryClient.invalidateQueries('pacientes');
      toast.success(`Paciente ${data.nombre} ${data.apellido} creado exitosamente`);
      if (onSuccess) {
        onSuccess(data);
      }
      handleClose();
    },
    onError: (error) => mostrarErrorDeApi(error, 'No se pudo crear el paciente')
  });

  const updateMutation = useMutation(
    (data: { id: number; paciente: PacienteCambios }) =>
      pacientesService.updatePaciente(data.id, data.paciente),
    {
      onSuccess: (data) => {
        // Dejar los datos nuevos a mano: si se vuelve a editar antes de que termine de
        // actualizarse la lista, el formulario no puede abrir con los viejos.
        if (queryClient.getQueryData(['paciente', data.id])) {
          queryClient.setQueryData(['paciente', data.id], data);
        }
        const lista = queryClient.getQueryData<Paciente[]>('pacientes');
        if (lista) {
          queryClient.setQueryData('pacientes', lista.map((p) => (p.id === data.id ? data : p)));
        }
        queryClient.invalidateQueries(['paciente', data.id]);
        queryClient.invalidateQueries('pacientes');
        toast.success(`Paciente ${data.nombre} ${data.apellido} actualizado exitosamente`);
        if (onSuccess) {
          onSuccess(data);
        }
        handleClose();
      },
      onError: (error) => mostrarErrorDeApi(error, 'No se pudo actualizar el paciente')
    }
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    // Mark all fields as touched
    setTouched({
      nombre: true,
      apellido: true,
      dni: true
    });
    
    // Validations with specific messages
    if (!formData.nombre || formData.nombre.trim() === '') {
      toast.error('El nombre es obligatorio');
      return;
    }
    
    if (!formData.apellido || formData.apellido.trim() === '') {
      toast.error('El apellido es obligatorio');
      return;
    }
    
    if (!formData.dni || formData.dni.trim() === '') {
      toast.error('El DNI es obligatorio', { duration: 4000 });
      return;
    }
    
    if (formData.dni.trim().length < 7) {
      toast.error('El DNI debe tener al menos 7 caracteres', {
        duration: 4000
      });
      return;
    }

    if (formData.telefono.trim().length > MAX_TELEFONO) {
      toast.error(`El teléfono puede tener hasta ${MAX_TELEFONO} caracteres`);
      return;
    }

    const email = formData.email.trim();
    if (email && email !== originalRef.current.email && !EMAIL_COMPLETO.test(email)) {
      toast.error('Ingresá un email completo, por ejemplo juan@email.com');
      return;
    }

    if (editingPatientId) {
      // Null borra el dato en el backend; lo que no se manda queda como está.
      const cambios: PacienteCambios = {};
      CAMPOS.forEach((campo) => {
        if (formData[campo] === originalRef.current[campo]) return;
        const valor = formData[campo].trim();
        cambios[campo] = campo === 'fecha_nacimiento' ? dateInputToISO(valor) ?? null : valor || null;
      });
      updateMutation.mutate({ id: editingPatientId, paciente: cambios });
    } else {
      createMutation.mutate({
        nombre: formData.nombre.trim(),
        apellido: formData.apellido.trim(),
        dni: formData.dni.trim(),
        email: email || undefined,
        telefono: formData.telefono.trim() || undefined,
        fecha_nacimiento: dateInputToISO(formData.fecha_nacimiento),
        obra_social: formData.obra_social.trim() || undefined,
        numero_afiliado: formData.numero_afiliado.trim() || undefined,
        direccion: formData.direccion.trim() || undefined,
        contacto_emergencia: formData.contacto_emergencia.trim() || undefined,
        alergias: formData.alergias.trim() || undefined,
        medicamentos_actuales: formData.medicamentos_actuales.trim() || undefined,
        observaciones_medicas: formData.observaciones_medicas.trim() || undefined
      });
    }
  };

  const handleClose = () => {
    setFormData(FORM_VACIO);
    setTouched(SIN_TOCAR);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-[60]">
        <motion.div
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.9, opacity: 0, y: 20 }}
          className="bg-white rounded-2xl w-full max-w-2xl h-full max-h-[95vh] sm:max-h-[90vh] overflow-y-auto shadow-2xl"
        >
          {/* Header */}
          <div className="sticky top-0 bg-gradient-to-r from-dental-500 to-dental-600 text-white p-4 sm:p-6 rounded-t-2xl flex items-center justify-between z-10">
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="bg-white/20 p-1.5 sm:p-2 rounded-lg">
                <User className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div>
                <h2 className="text-lg sm:text-2xl font-bold">
                  {editingPatientId ? 'Editar Paciente' : 'Nuevo Paciente'}
                </h2>
                <p className="text-xs sm:text-sm opacity-90 hidden xs:block">
                  {editingPatientId ? 'Modificá los datos del paciente' : 'Completá los datos del paciente'}
                </p>
              </div>
            </div>
            <button
              onClick={handleClose}
              className="p-1.5 sm:p-2 hover:bg-white/20 rounded-lg transition-colors"
              type="button"
              aria-label="Cerrar"
            >
              <X className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
          </div>

          {/* Form */}
          <form noValidate onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-3 sm:space-y-4">
            {/* Nombre y Apellido */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <User className="w-4 h-4" />
                  Nombre *
                </label>
                <input
                  type="text"
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="Juan"
                  maxLength={100}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Apellido *
                </label>
                <input
                  type="text"
                  value={formData.apellido}
                  onChange={(e) => setFormData({ ...formData, apellido: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="Pérez"
                  maxLength={100}
                  required
                />
              </div>
            </div>

            {/* DNI */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                DNI * 
                {formData.dni?.startsWith('CSV-') && (
                  <span className="text-xs text-amber-600 font-medium">DNI temporal - actualizalo</span>
                )}
                {editingPatientId && (
                  <span className="text-xs text-blue-600">editable</span>
                )}
              </label>
              <input
                type="text"
                value={formData.dni}
                onChange={(e) => {
                    setFormData({ ...formData, dni: e.target.value });
                    if (touched.dni) setTouched({ ...touched, dni: true });
                }}
                onBlur={() => setTouched({ ...touched, dni: true })}
                disabled={false}
                className={`w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border-2 rounded-xl focus:outline-none focus:ring-2 transition-colors ${
                  formData.dni?.startsWith('CSV-')
                    ? 'border-amber-400 focus:border-amber-500 focus:ring-amber-500 bg-amber-50'
                    : touched.dni && (!formData.dni || formData.dni.length < 7)
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                    : 'border-gray-300 focus:border-dental-500 focus:ring-dental-500'
                }`}
                placeholder="12345678"
                minLength={7}
                maxLength={20}
                required
              />
              {touched.dni && !formData.dni && (
                <p className="text-xs text-red-600 mt-1 font-medium">
                  El DNI es obligatorio
                </p>
              )}
              {touched.dni && formData.dni && formData.dni.length < 7 && (
                <p className="text-xs text-red-600 mt-1 font-medium">
                  El DNI debe tener al menos 7 caracteres
                </p>
              )}
              <p className="text-xs text-gray-500 mt-1">
                Mínimo 7 caracteres. Este será el identificador único del paciente.
              </p>
            </div>

            {/* Email y Teléfono */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Mail className="w-4 h-4" />
                  Email <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="juan@email.com"
                  maxLength={150}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Phone className="w-4 h-4" />
                  Teléfono <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="tel"
                  value={formData.telefono}
                  onChange={(e) => setFormData({ ...formData, telefono: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="+54 9 11 1234-5678"
                />
                {formData.telefono.trim().length > MAX_TELEFONO && (
                  <p className="text-xs text-red-600 mt-1 font-medium">
                    El teléfono puede tener hasta {MAX_TELEFONO} caracteres
                  </p>
                )}
              </div>
            </div>

            {/* Fecha de Nacimiento y Obra Social */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Calendar className="w-4 h-4" />
                  Fecha de Nacimiento <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="date"
                  value={formData.fecha_nacimiento}
                  onChange={(e) => setFormData({ ...formData, fecha_nacimiento: e.target.value })}
                  min="1900-01-01"
                  max={hoyLocalISO()}
                  lang="es-AR"
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                />
                <p className="text-xs text-gray-500 mt-1">Formato: dd/mm/aaaa</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Building2 className="w-4 h-4" />
                  Obra Social <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={formData.obra_social}
                  onChange={(e) => setFormData({ ...formData, obra_social: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="OSDE, Swiss Medical, etc."
                  maxLength={100}
                />
              </div>
            </div>

            {/* Número de afiliado y Dirección */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <Hash className="w-4 h-4" />
                  Número de afiliado <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={formData.numero_afiliado}
                  onChange={(e) => setFormData({ ...formData, numero_afiliado: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="Ej: 123456789/01"
                  maxLength={50}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                  <MapPin className="w-4 h-4" />
                  Dirección <span className="text-gray-500 text-xs font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={formData.direccion}
                  onChange={(e) => setFormData({ ...formData, direccion: e.target.value })}
                  className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                  placeholder="Ej: Av. Corrientes 1234, CABA"
                  maxLength={500}
                />
              </div>
            </div>

            {/* Contacto de emergencia */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
                <Phone className="w-4 h-4" />
                Contacto de emergencia <span className="text-gray-500 text-xs font-normal">(opcional)</span>
              </label>
              <input
                type="text"
                value={formData.contacto_emergencia}
                onChange={(e) => setFormData({ ...formData, contacto_emergencia: e.target.value })}
                className="w-full px-3 py-2 sm:px-4 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-dental-500 focus:border-transparent"
                placeholder="Ej: María Pérez (madre) 11 2345-6789"
                maxLength={200}
              />
            </div>

            {/* Información Médica */}
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 sm:p-4">
              <h3 className="text-sm font-bold text-red-800 mb-3 flex items-center gap-2">
                Información Médica <span className="text-xs font-normal text-red-600">(opcional pero importante)</span>
              </h3>
              
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-red-700 mb-1">
                    Alergias
                  </label>
                  <textarea
                    value={formData.alergias}
                    onChange={(e) => setFormData({ ...formData, alergias: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-red-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent resize-none"
                    placeholder="Ej: Penicilina, látex, anestesia local..."
                    maxLength={1000}
                    rows={2}
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-red-700 mb-1">
                    Medicamentos Actuales
                  </label>
                  <textarea
                    value={formData.medicamentos_actuales}
                    onChange={(e) => setFormData({ ...formData, medicamentos_actuales: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-red-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent resize-none"
                    placeholder="Ej: Aspirina 100mg diaria, Enalapril 10mg..."
                    maxLength={1000}
                    rows={2}
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-red-700 mb-1">
                    Observaciones Médicas
                  </label>
                  <textarea
                    value={formData.observaciones_medicas}
                    onChange={(e) => setFormData({ ...formData, observaciones_medicas: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-red-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent resize-none"
                    placeholder="Ej: Hipertensión controlada, antecedentes de..."
                    maxLength={1000}
                    rows={2}
                  />
                </div>
              </div>
            </div>

            {/* Info box */}
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 sm:p-4">
              <p className="text-xs sm:text-sm text-blue-800 mb-1 sm:mb-2">
                <strong>Campos obligatorios:</strong> Solo Nombre, Apellido y DNI son requeridos.
              </p>
              <p className="text-xs sm:text-sm text-blue-800">
                <strong>DNI:</strong> Será usado como identificador único. Asegurate de ingresarlo correctamente para evitar duplicados.
              </p>
            </div>

            {/* Buttons */}
            <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 pt-6">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 px-4 py-2.5 sm:px-6 sm:py-3 text-sm sm:text-base border border-gray-300 rounded-xl text-gray-700 font-medium hover:bg-gray-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={createMutation.isLoading || updateMutation.isLoading}
                className="flex-1 px-4 py-2.5 sm:px-6 sm:py-3 text-sm sm:text-base bg-gradient-to-r from-dental-500 to-dental-600 text-white rounded-xl font-bold hover:from-dental-600 hover:to-dental-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg"
              >
                {(createMutation.isLoading || updateMutation.isLoading) ? (
                  <>
                    <div className="w-4 h-4 sm:w-5 sm:h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span className="hidden xs:inline">Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span className="hidden xs:inline">
                      {editingPatientId ? 'Actualizar Paciente' : 'Guardar Paciente'}
                    </span>
                    <span className="xs:hidden">
                      {editingPatientId ? 'Actualizar' : 'Guardar'}
                    </span>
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

export default AddPacienteModal;
