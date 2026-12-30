# Jobs / Cron Tasks

## Recordatorios Diarios

Este job envía recordatorios automáticos por WhatsApp/SMS a todos los pacientes que tienen turnos agendados para el día siguiente.

### Ejecución Manual

En el servidor (envía los recordatorios de verdad):

```bash
cd /root/dentiproject
docker compose exec -T backend python -m app.jobs.enviar_recordatorios_diarios
```

### Configurar Cron (Automático)

Para ejecutarlo todos los días a las 10:00 de Argentina. El servidor usa hora UTC (comprobarlo con `timedatectl`) y Argentina es UTC-3 todo el año, así que en el crontab van las 13:00:

```bash
# Editar el crontab de root
crontab -e

# Agregar esta línea (una sola, sin cortes):
0 13 * * * cd /root/dentiproject && flock -n /tmp/manny_recordatorios.lock docker compose exec -T backend python -m app.jobs.enviar_recordatorios_diarios >> /var/log/manny_recordatorios.log 2>&1
```

- `-T` es necesario porque cron no tiene terminal.
- Es seguro ejecutarlo una vez por día: los turnos ya avisados quedan marcados y no se repiten. **No** hay que ejecutarlo dos veces a la vez, porque ambas podrían avisar el mismo turno; `flock -n` evita que cron lo superponga (una ejecución manual no pasa por ese control).
- Tiene que haber una sola línea de cron: si quedó una anterior de este job, borrarla.

### Características

- ✅ Envía recordatorios 24 horas antes del turno
- ✅ Solo envía si el paciente tiene teléfono registrado
- ✅ Usa templates aprobados de WhatsApp
- ✅ Intenta WhatsApp primero, si falla usa SMS
- ✅ Marca turnos como "recordatorio_enviado" para no duplicar

### Logs

- `/var/log/manny_recordatorios.log` en el servidor: la salida completa de cada ejecución de cron. Es el que hay que mirar.
- `/app/logs/recordatorios_diarios.log` dentro del contenedor (rotación semanal, retención de 1 mes): se pierde cada vez que se recrea el contenedor, por ejemplo en un deploy.

La salida del job no aparece en `docker logs denti_backend`, porque corre como un proceso aparte.

```bash
# Ver los logs recientes
tail -n 100 /var/log/manny_recordatorios.log
```
