import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import AuthShell, { AuthDivider } from '@/components/auth/AuthShell';
import GoogleButton from '@/components/auth/GoogleButton';
import PasswordField, { isPasswordValid } from '@/components/auth/PasswordField';

const ESPECIALIDADES = [
  { value: 'odontologia', label: 'Odontología' },
  { value: 'dermatologia', label: 'Dermatología' },
  { value: 'kinesiologia', label: 'Kinesiología' },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function RegisterPage() {
  const navigate = useNavigate();
  const { register: registerUser, googleLogin } = useAuth();

  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [email, setEmail] = useState('');
  const [especialidad, setEspecialidad] = useState('odontologia');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const emailInvalido = submitted && !EMAIL_REGEX.test(email.trim());
  const nombreInvalido = submitted && !nombre.trim();
  const passwordInvalida = submitted && !isPasswordValid(password);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!nombre.trim() || !EMAIL_REGEX.test(email.trim()) || !isPasswordValid(password)) return;

    setIsLoading(true);
    try {
      // El usuario se genera solo a partir del email; después se ingresa con el email.
      await registerUser({
        email: email.trim(),
        password,
        nombre: nombre.trim(),
        apellido: apellido.trim() || undefined,
        especialidad,
      });
      navigate('/');
    } catch {
      // El aviso de error lo muestra el contexto de autenticación.
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse: any) => {
    try {
      await googleLogin(credentialResponse.credential);
      navigate('/');
    } catch {
      // El aviso de error lo muestra el contexto de autenticación.
    }
  };

  return (
    <AuthShell
      title="Creá tu cuenta"
      subtitle={
        <>
          <span className="font-semibold text-slate-900">14 días de acceso completo.</span> Sin tarjeta y sin
          compromiso.
        </>
      }
      footer={
        <>
          ¿Ya tenés cuenta?{' '}
          <Link to="/login" className="font-semibold text-primary-600 hover:text-primary-700">
            Iniciá sesión
          </Link>
        </>
      }
    >
      <GoogleButton
        text="signup_with"
        onSuccess={handleGoogleSuccess}
        onError={() => toast.error('No pudimos conectar con Google. Probá de nuevo.')}
      />

      <AuthDivider>o con tu email</AuthDivider>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <div>
            <label htmlFor="nombre" className="form-label">
              Nombre
            </label>
            <input
              id="nombre"
              name="given-name"
              type="text"
              autoComplete="given-name"
              className={`form-input ${nombreInvalido ? 'border-red-400' : ''}`}
              value={nombre}
              onChange={(event) => setNombre(event.target.value)}
              disabled={isLoading}
              aria-invalid={nombreInvalido}
            />
            {nombreInvalido && <p className="form-error">Decinos tu nombre.</p>}
          </div>
          <div>
            <label htmlFor="apellido" className="form-label">
              Apellido
            </label>
            <input
              id="apellido"
              name="family-name"
              type="text"
              autoComplete="family-name"
              className="form-input"
              value={apellido}
              onChange={(event) => setApellido(event.target.value)}
              disabled={isLoading}
            />
          </div>
        </div>

        <div>
          <label htmlFor="email" className="form-label">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            className={`form-input ${emailInvalido ? 'border-red-400' : ''}`}
            placeholder="vos@consultorio.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={isLoading}
            aria-invalid={emailInvalido}
          />
          {emailInvalido && <p className="form-error">Revisá el email: parece incompleto.</p>}
        </div>

        <div>
          <label htmlFor="especialidad" className="form-label">
            Especialidad
          </label>
          <select
            id="especialidad"
            name="especialidad"
            className="form-input"
            value={especialidad}
            onChange={(event) => setEspecialidad(event.target.value)}
            disabled={isLoading}
          >
            {ESPECIALIDADES.map((opcion) => (
              <option key={opcion.value} value={opcion.value}>
                {opcion.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <PasswordField
            id="password"
            label="Contraseña"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            showRules
            disabled={isLoading}
          />
          {passwordInvalida && <p className="form-error">Completá los requisitos de la contraseña.</p>}
        </div>

        <button type="submit" disabled={isLoading} className="btn-brand w-full !mt-6">
          {isLoading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Creando tu cuenta…
            </>
          ) : (
            'Crear cuenta gratis'
          )}
        </button>

        <p className="text-center text-xs leading-relaxed text-slate-500">
          Al crear la cuenta aceptás los{' '}
          <Link to="/terminos" className="underline hover:text-slate-700">
            Términos
          </Link>{' '}
          y la{' '}
          <Link to="/privacidad" className="underline hover:text-slate-700">
            Política de Privacidad
          </Link>
          .
        </p>
      </form>
    </AuthShell>
  );
}
