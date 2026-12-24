// Export all services
export { authService } from './auth';
export { adminService } from './admin';
export { analyticsService } from './analytics';
export { consultasService } from './consultas';
export { calculadoraService } from './calculadora';
export { importService } from './import';
export { configService } from './config';
export { plansService } from './plans';
export { recordatoriosService } from './recordatorios';
export * as turnosService from './turnos';

// Additional services for CRUD operations
export * from './pacientes';
export * from './equipos';
export * from './gastos';
export * from './prestaciones';
export { presupuestosService } from './presupuestos';
export { pagosService } from './pagos';
