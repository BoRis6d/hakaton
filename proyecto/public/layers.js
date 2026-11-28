import {inBoundary} from './core.js';
import {ageLabel} from './analysis.js';
import {WindFieldView} from './wind-view.js';
const $=id=>document.getElementById(id);
export class TerritoryLayers {
 constructor({state,getJSON,storage,toast,formatDate}){Object.assign(this,{state,getJSON,storage,toast,formatDate});this.wind=null;this.windEnabled=false;this.windBusy=false;this.windRevision=0;this.analysis=null;}
 mount(map,analysis,mask){
  this.map=map;this.analysis=analysis;
  map.addSource('outside-mask',{type:'geojson',data:mask});
  map.addLayer({id:'outside-mask',type:'fill',source:'outside-mask',paint:{'fill-color':'#dce4dc','fill-opacity':1}});map.moveLayer('boundary-line');
  if(analysis){
   document.querySelector('.dialog-content').insertAdjacentHTML('afterbegin',`<h3>Susceptibilidad, vegetación y archivo anual</h3><p>Las capas de archivo provienen de MapBiomas Bolivia, CC BY 4.0. El historial contiene cicatrices reales clasificadas con Landsat a 30 m para 2021–2025. Cada año se recorta a Cercado; no se cuentan focos térmicos como hectáreas quemadas ni se presenta un píxel como un incendio distinto.</p><p>La vista térmica es una representación de susceptibilidad relativa, no una cámara ni temperatura observada. Combina cobertura del suelo de 2025 (Colección 4) y área quemada anual (Fuego, Colección 1). Por celda de 0,005° (~520 × 556 m), V es la fracción de píxeles de clases con combustible potencial; H es la fracción quemada media anual 2021–2025. Índice = 100 × (0,65 × V + 0,35 × √H), redondeado. La interpolación visual suaviza colores, no aumenta la resolución del análisis.</p><p>Los pesos son supuestos exploratorios, sin validación predictiva. Bosque, matorral, pastizal, cultivos y mosaicos se tratan como clases con combustible potencial: no son una medición de biomasa ni de sequedad. Agua, infraestructura y roca no se clasifican como vegetación. No se consideran humedad del combustible, pendiente, causas de ignición ni exposición; un bosque húmedo no tiene necesariamente mayor peligro que un pastizal seco.</p><h3>Corrientes de viento y tiempos</h3><p>El campo consulta Open-Meteo en 16 puntos dentro de Cercado y muestra la hora válida de cada resultado. Las celdas meteorológicas pueden repetirse y tienen una resolución efectiva más gruesa que las flechas dibujadas. Las partículas interpolan componentes este/norte de los cuatro puntos más próximos; la animación adapta su densidad y velocidad visual al zoom y no representa trayectorias medidas de humo.</p><p>VIIRS global se publica típicamente en menos de tres horas desde la observación, sin garantía para cada detección. La app revisa cada cinco minutos; además hay que esperar una pasada para observar el incendio. Edad de observación, hora de consulta y retraso de publicación son medidas distintas. Open-Meteo proporciona modelos actualizados cada varias horas; su hora válida no revela la hora exacta de publicación. Ninguna de estas fuentes es un flujo de observaciones en tiempo real. Esa etiqueta se reserva al cálculo local de los escenarios simulados.</p><h3>Varias simulaciones</h3><p>Cada evento conserva por separado el foco, el horizonte, el resultado, la meteorología automática, el color y el reloj de reproducción. La predicción aparece al completar el cálculo; el deslizador consulta otros tiempos sin cambiar velocidades manualmente. Detener conserva la figura; reiniciar vuelve a cero; eliminar retira el evento. Los controles globales detienen o borran todos. La reproducción animada usa dos minutos simulados por segundo visible, sin alterar las velocidades físicas calculadas.</p><ul class="source-links"><li><a href="https://bolivia.mapbiomas.org/downloads/mapas-para-descargar-geotiff/" target="_blank" rel="noreferrer">MapBiomas Bolivia · datos de vegetación y áreas quemadas ↗</a></li><li><a href="https://bolivia.mapbiomas.org/downloads/codigos-de-leyenda/" target="_blank" rel="noreferrer">Leyenda de las clases de Bolivia ↗</a></li><li><a href="https://www.earthdata.nasa.gov/s3fs-public/2023-03/FIRMS_OnePager_2022_Prnt-Web.pdf" target="_blank" rel="noreferrer">NASA · latencia típica de los productos FIRMS ↗</a></li><li><a href="https://open-meteo.com/en/docs/model-updates" target="_blank" rel="noreferrer">Open-Meteo · actualizaciones de modelos ↗</a></li></ul>`);
   map.addSource('risk-index',{type:'image',url:analysis.risk.image,coordinates:analysis.risk.coordinates});
   map.addLayer({id:'risk-index',type:'raster',source:'risk-index',layout:{visibility:'none'},paint:{'raster-opacity':.85,'raster-fade-duration':0,'raster-resampling':'linear'}},'boundary-fill');
   $('latency-analysis').textContent=`Cobertura vegetal: ${analysis.vegetation.year}. Índice estático, experimental; no es temperatura ni probabilidad.`;
  }else{$('risk-layer').disabled=true;$('latency-analysis').textContent='Archivo de análisis no disponible; no se generan datos ficticios.';}
  this.windView=new WindFieldView(map,this.state.boundary);
  $('wind-motion').onclick=()=>{this.windView.setAnimationEnabled(!this.windView.animationEnabled);this.updateMotionControl();};
  $('wind-layer').onchange=()=>this.toggleWind($('wind-layer').checked);
  $('risk-layer').onchange=()=>{if($('risk-layer').checked)$('history-layer').checked=false;this.updateLayers();};
  $('history-date').value=new Date(Date.now()-86400000).toISOString().slice(0,10);
  $('history-date').max=new Date().toISOString().slice(0,10);
  $('history-date').onchange=()=>{++this.historyRevision;map.getSource('historical-fires').setData({type:'FeatureCollection',features:[]});$('history-status').textContent='Fecha cambiada. Consulta para cargar sus detecciones.';this.updateLayers();if($('history-layer').checked)this.loadHistoryDate();};
  $('history-layer').onchange=()=>{if($('history-layer').checked){$('risk-layer').checked=false;this.loadHistoryDate();}else{++this.historyRevision;map.getSource('historical-fires').setData({type:'FeatureCollection',features:[]});}this.updateLayers();};
  $('history-query').onclick=()=>this.loadHistoryDate();
  map.addLayer({id:'historical-fire-points',type:'circle',source:'historical-fires',layout:{visibility:'none'},paint:{'circle-radius':['interpolate',['linear'],['zoom'],8,4,14,7],'circle-color':'#ed583b','circle-stroke-color':'#fff5de','circle-stroke-width':1.6,'circle-opacity':.92}});
  map.on('click','historical-fire-points',e=>{const f=e.features?.[0];if(!f)return;const p=f.properties;new maplibregl.Popup().setLngLat(e.lngLat).setText(`NASA FIRMS · ${p.satellite||'VIIRS'} · ${p.observedAt||p.acqDate||''} · confianza ${p.confidence||'sin dato'} · foco térmico, no perímetro`).addTo(map);});
  map.on('click',e=>{if(!$('risk-layer').checked||this.state.mode==='demo'||this.state.interaction||!inBoundary([e.lngLat.lng,e.lngLat.lat],this.state.boundary))return;
   const {bbox,width,height,step,cells}=this.analysis.risk,x=Math.floor((e.lngLat.lng-bbox[0])/step),y=Math.floor((bbox[3]-e.lngLat.lat)/step),cell=x>=0&&x<width&&y>=0&&y<height?cells[y*width+x]:null;
   this.toast(cell?`Susceptibilidad ${cell.score}/100 · clases vegetadas ${Math.round(cell.v*100)} % · fracción quemada anual media ${(cell.h*100).toFixed(2)} %. Índice experimental; no es temperatura.`:'Sin cobertura de análisis para esta celda.');
  });
  this.updateLayers();setInterval(()=>{if(this.windEnabled&&!this.state.offline&&!document.hidden)this.loadWind();this.updateTime();},600000);
 }
 updateLayers(){
  const risk=$('risk-layer').checked,history=$('history-layer').checked;
  if(this.analysis)this.map.setLayoutProperty('risk-index','visibility',risk?'visible':'none');
  this.map.setLayoutProperty('historical-fire-points','visibility',history?'visible':'none');
  $('history-controls').hidden=!history;
  const legend=$('analysis-legend');legend.hidden=!risk&&!history;
  legend.innerHTML=risk&&this.analysis?`<strong>SUSCEPTIBILIDAD RELATIVA · 0–100</strong><div class="thermal-ramp"></div><small>Índice experimental; no es temperatura observada.</small>`:history?`<strong>FOCOS NASA FIRMS · ${$('history-date').value||'elige fecha'}</strong><span class="burn-legend"><i></i> Detección térmica VIIRS</span><small>Fecha UTC · foco satelital, no perímetro</small>`:'';
 }
 async loadHistoryDate(){
  const date=$('history-date').value;if(!date){$('history-status').textContent='Selecciona una fecha.';return;}
  const revision=this.historyRevision=(this.historyRevision||0)+1;$('history-query').disabled=true;$('history-status').textContent=`Consultando NASA FIRMS para ${date} UTC…`;
  try{const data=await this.getJSON(`/api/firms/date?date=${encodeURIComponent(date)}`);if(revision!==this.historyRevision)return;this.map.getSource('historical-fires').setData(data);$('history-status').textContent=`${data.features.length} focos · ${date} UTC · ${data.sources?.map(s=>s.satellite).join(', ')||'sin cobertura'}${data.partial?' · consulta parcial':''}. ${data.note||''}`;}
  catch(error){if(revision===this.historyRevision)$('history-status').textContent=error.message;}
  finally{if(revision===this.historyRevision)$('history-query').disabled=false;}
 }
 async toggleWind(enabled){
  this.windEnabled=enabled;++this.windRevision;
  this.windView.setEnabled(enabled);$('wind-legend').hidden=!enabled;
  $('wind-motion-controls').hidden=!enabled;this.updateMotionControl();
  $('wind-layer-status').hidden=!enabled;
  if(!enabled)return;
  await this.loadWind();
 }
 updateMotionControl(){
  const running=this.windView.animationEnabled;
  $('wind-motion').textContent=running?'Ⅱ Pausar animación':'▶ Animar viento';
  $('wind-motion').setAttribute('aria-pressed',String(running));
 }
 async loadWind(){
  if(this.windBusy)return;this.windBusy=true;const revision=this.windRevision;
  $('wind-layer-status').textContent='Consultando la cuadrícula de viento a 10 m…';
  try{
   let data;
   if(this.state.offline){data=this.storage.get('wind-field');if(!data)throw new Error('No hay un campo de viento guardado.');this.windCopy=true;}
   else{data=await this.getJSON('/api/wind');this.storage.set('wind-field',data);this.windCopy=false;}
   if(revision!==this.windRevision||!this.windEnabled)return;
   this.wind=data;
  }catch(e){if(revision!==this.windRevision||!this.windEnabled)return;const cached=this.storage.get('wind-field');
   if(cached){this.wind=cached;this.windCopy=true;}else{$('wind-layer-status').textContent=e.message+' No se dibujan corrientes inventadas.';return;}
  }finally{this.windBusy=false;if(revision!==this.windRevision&&this.windEnabled)queueMicrotask(()=>this.loadWind());}
  if(revision!==this.windRevision||!this.windEnabled)return;
  this.windView.setField(this.wind);this.updateTime();
 }
 updateTime(){
  if(!this.wind)return;
  const dates=this.wind.features.map(f=>f.properties.validAt).sort(),oldest=dates[0],latest=dates.at(-1),label=this.windCopy?'COPIA LOCAL':'MODELO';
  $('wind-layer-status').textContent=`${label} · ${this.wind.features.length} puntos de consulta · válido ${this.formatDate(oldest)} BOT${oldest!==latest?' a '+this.formatDate(latest):''}. ${ageLabel(oldest)}. Revisión cada 10 min; estelas ilustrativas adaptadas al zoom.`;
  const speeds=this.wind.features.map(f=>f.properties.speed);$('wind-legend-speed').textContent=`${Math.round(Math.min(...speeds))}–${Math.round(Math.max(...speeds))} km/h`;
  $('wind-legend-time').textContent=`${label} · ${this.formatDate(oldest)} BOT`;
  $('latency-wind').textContent=`${label}: hora válida ${this.formatDate(oldest)} BOT (${ageLabel(oldest)}); consulta ${ageLabel(this.wind.fetchedAt)}. No se conoce aquí la hora de publicación de la corrida; no es tiempo real. Actualiza cada 10 min.`;
 }
}
