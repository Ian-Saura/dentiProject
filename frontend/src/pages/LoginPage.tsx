import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '@/contexts/AuthContext';
import AuthShell, { AuthDivider } from '@/components/auth/AuthShell';
import GoogleButton from '@/components/auth/GoogleButton';
import PasswordField from '@/components/auth/PasswordField';

const LoginPage: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { login, googleLogin, isLoading } = useAuth();

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!username || !password) return;
    try {
      await login(username.trim(), password);
      // Recarga completa para que toda la app tome la sesión nueva.
      window.location.href = '/';
    } catch {
      // El aviso de error lo muestra el contexto de autenticación.
    }
  };

  const handleGoogleSuccess = async (credentialResponse: any) => {
    try {
      await googleLogin(credentialResponse.credential);
      window.location.href = '/';
    } catch {
      // El aviso de error lo muestra el contexto de autenticación.
    }
  };

  return (
    <AuthShell
      title="Ingresá a tu cuenta"
      subtitle="Tu agenda, tus pacientes y tus números te están esperando."
      footer={
        <>
          ¿Todavía no tenés cuenta?{' '}
          <Link to="/register" className="font-semibold text-primary-600 hover:text-primary-700">
            Probá Manny gratis
          </Link>
        </>
      }
    >
      <GoogleButton
        text="signin_with"
        onSuccess={handleGoogleSuccess}
        onError={() => toast.error('No pudimos conectar con Google. Probá de nuevo.')}
      />

      <AuthDivider>o con tu email</AuthDivider>

      <form className="space-y-4" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="username" className="form-label">
            Email o usuario
          </label>
          <input
            id="username"
            name="username"
            type="text"
            required
            autoComplete="username"
            className="form-input"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={isLoading}
          />
        </div>

        <PasswordField
          id="password"
          label="Contraseña"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          disabled={isLoading}
          labelAction={
            <Link to="/forgot-password" className="text-sm font-medium text-primary-600 hover:text-primary-700">
              ¿La olvidaste?
            </Link>
          }
        />

        <button type="submit" disabled={isLoading || !username || !password} className="btn-brand w-full !mt-6">
          {isLoading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Ingresando…
            </>
          ) : (
            'Ingresar'
          )}
        </button>
      </form>
    </AuthShell>
  );
};

export default LoginPage;
