# Alerta Cercado · Web

Centro cartográfico para monitoreo y coordinación de incidentes en Cercado, Tarija. Recupera los módulos interactivos de GeoRescate con una identidad visual nueva e incluye copias adaptadas de sus endpoints y validaciones (`api.mjs`, `public/core.js`, `public/analysis.js`, `imagery.mjs` y `historical-weather.mjs`). No importa código desde fuera de esta carpeta.

## Funciones

- Mapa de caminos OSM, límite municipal, detecciones VIIRS de las últimas 24 horas, fondo satelital y relieve 3D.
- Consulta de focos satelitales NASA FIRMS por fecha UTC exacta mediante su API (VIIRS Suomi-NPP, NOAA-20 y NOAA-21); la clave se conserva en el servidor.
- Campo meteorológico de viento a 10 m, flechas y estelas animadas; controles para pausar y reanudar.
- Escenarios de propagación Rothermel/Albini, horizonte configurable, controles de reproducción independientes y acciones para reiniciar o eliminar escenarios.
- Cálculo de rutas sobre vías y senderos OSM, sin límite de distancia de ajuste. Si la red no conecta, se dibuja una línea recta hasta el foco y se identifica como no transitable.
- Inventario OSM de 376 puntos de comunidades, educación, salud, fuentes de agua y respuesta, más ríos, quebradas y canales consultados en OpenStreetMap. Datos de referencia sin verificación en campo.
- Seguimiento en el mapa de posiciones y trazas GPS que comparta la aplicación Android.
- Envío de fotos desde cámara o galería con ubicación GPS; los marcadores abren la imagen y el mapa muestra las 300 más recientes.
- Archivo local de incidentes/escenarios, exportación e importación, informes PDF, comparación de condiciones y evaluación con perímetros observados.

## Ejecutar

Desde la raíz del workspace: `node hakaton/proyecto/server.mjs` y abre `http://localhost:4174`. Requiere Node.js 22+ y conexión. Copia `.env.example` a `.env` y configura `FIRMS_MAP_KEY` en el servidor. Nunca publiques el valor de la clave. Las detecciones históricas FIRMS solo están disponibles dentro de la cobertura temporal que anuncia NASA. Las instantáneas locales sirven de referencia cuando una fuente tiene copia disponible; la consulta FIRMS por fecha requiere conexión.

La cartografía base es de OpenStreetMap; el mapa interactivo utiliza MapLibre GL JS, distribuido localmente. Mapas satelitales y elevación 3D requieren conexión. Focos térmicos y modelos meteorológicos son referencias para verificación, no confirmación de incendio ni mediciones de campo. Las proyecciones son experimentales y no están calibradas para operación local.
