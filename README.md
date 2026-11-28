# Alerta Cercado

Propuesta nueva inspirada en GeoRescate para orientar la coordinación y verificación de incendios en Cercado, Tarija. La web y Android comparten nombre, paleta azul petróleo, verde menta, arena y coral.

- **Web:** [proyecto/README.md](proyecto/README.md). Iniciar desde la raíz del workspace con `node hakaton/proyecto/server.mjs` y abrir `http://localhost:4174`.
- **Android:** abrir `android/` en Android Studio. En el emulador, el servidor predeterminado es `http://10.0.2.2:4174`; en un teléfono, introducir la IP local del computador, con ambos conectados a la misma red.

La web integra los mapas históricos por año, viento, susceptibilidad, comunidades/infraestructura y agua, junto con simulación de propagación, rutas, archivo y validación de casos. Android comparte GPS/trazas y abre la consola web completa en el navegador del teléfono. Consulta las limitaciones y atribuciones en el README de cada módulo. Una detección es una señal remota que requiere confirmación en terreno.
