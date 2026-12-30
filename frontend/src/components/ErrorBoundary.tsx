import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Al cambiar (por ejemplo, la dirección de la página) se vuelve a intentar mostrar el contenido. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Muestra un mensaje en lugar de una pantalla en blanco cuando algo falla al dibujar la página.
 * No usa el router ni los contextos: también tiene que funcionar si fallan ellos.
 */
class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Error al mostrar la página:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div role="alert" className="flex min-h-[60vh] items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
            <AlertTriangle className="h-7 w-7 text-amber-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Algo salió mal en esta pantalla</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Lo que ya guardaste no se perdió. Recargá la página y, si vuelve a pasar, escribinos a
            soporte@manny.com.ar.
          </p>
          <button type="button" onClick={() => window.location.reload()} className="btn-brand mt-6 w-full">
            <RefreshCw className="h-5 w-5" />
            Recargar
          </button>
          <a href="/" className="mt-4 inline-block text-sm font-medium text-primary-600 hover:text-primary-700">
            Volver al inicio
          </a>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
