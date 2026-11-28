import {CENTER,FIRE_STATION_ORIGIN,EMPTY,fc,point,line,distance,inBoundary,parseFirms,ellipse,roadsGeoJSON,buildGraph,route} from './core.js';
import {ageLabel,tickSimulation} from './analysis.js';
import {TerritoryLayers} from './layers.js';
import {predictSpread} from './prediction.js';
import {spreadGeometry} from './spread.js';
import {installImageryProtocol,IMAGERY_TILES} from './imagery.js';
import {IncidentWorkspace} from './workspace.js';
const $=id=>document.getElementById(id);
const state={mode:'live',fires:EMPTY(),demo:EMPTY(),selected:null,boundary:null,roads:EMPTY(),imports:EMPTY(),blocked:new Set(),origin:[...FIRE_STATION_ORIGIN],weather:null,weatherKey:null,offline:false,busy:false,liveRevision:0,weatherRevision:0,terrain:false,satellite:false,interaction:null,armed:false,audio:null,markers:[],originMarker:null,queryAt:null,feedKind:'none',map:null,ready:false,simulationCounter:0,analysis:null,outsideMask:null,layers:null};
const mobileState={users:[],markers:new Map(),photos:[],photoMarkers:new Map(),photosVisible:true,refreshing:false};
const formatDate=value=>new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const bearingName=n=>['N','NE','E','SE','S','SO','O','NO'][Math.round(n/45)%8];
const coordinate=p=>`${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;
const currentFires=()=>state.mode==='demo'?state.demo:state.fires;
const allRoads=()=>fc([...state.roads.features,...state.imports.features]);
const storage={get(key){try{return JSON.parse(localStorage.getItem('georescate:'+key));}catch{return null;}},set(key,value){try{localStorage.setItem('georescate:'+key,JSON.stringify(value));}catch{toast('No se pudo guardar la copia local: almacenamiento lleno.');}}};
let toastTimer,bannerTimer;
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,7000);}
function banner(message,persistent=false){$('map-banner').textContent=message;$('map-banner').hidden=!message;clearTimeout(bannerTimer);if(message&&!persistent)bannerTimer=setTimeout(()=>$('map-banner').hidden=true,6500);}
async function getJSON(url){const r=await fetch(url,{signal:AbortSignal.timeout(45000)});const data=await r.json();if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);return data;}
function setSource(id,data){if(state.ready)state.map.getSource(id)?.setData(data);}
function escapeHTML(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function setClock(){$('clock').textContent=new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date())+' BOT';}
setClock();setInterval(setClock,1000);
function updateTimeliness(){
 const times=state.fires.features.map(f=>f.properties.observedAt).sort(),latest=times.at(-1);
 const source=state.feedKind==='live'?'NASA consultada':state.feedKind==='import'?'CSV importado':state.feedKind==='none'?'Sin consulta satelital válida':'Copia de NASA';
 $('latency-fires').textContent=`${source}${state.queryAt?' '+ageLabel(state.queryAt):''}. Publicación típica <3 h tras la observación; revisión cada 5 min. ${latest?'Última observación en Cercado '+ageLabel(latest)+'. Su edad no mide el retraso de publicación.':'Sin observaciones en la consulta: no se puede medir su edad ni el retraso real.'} El tiempo hasta detectar un incendio depende de la siguiente pasada.`;
 const c=state.weather?.current;
 $('latency-weather').textContent=c?(state.weather.simulated?'Viento elegido por el usuario: simulado, sin latencia satelital.':`Modelo válido ${ageLabel(c.time.endsWith('Z')?c.time:c.time+'Z')}. Consulta ${ageLabel(state.weather.fetchedAt)}; caché hasta 10 min. Los modelos se actualizan cada varias horas; no se dispone de la hora exacta de publicación de la corrida.`):'Sin clima válido para este sector. No es una fuente de observación en tiempo real.';
 state.layers?.updateTime();
}
setInterval(updateTimeliness,30000);
const SIM_COLORS=['#f4b766','#c59bf2','#6be0bf','#f38fb9','#a6c9ff','#e8ec8d'];
const predictionResults=new WeakMap();state.livePrediction=null;
function selectedSimulation(){return state.mode==='demo'?state.selected?.properties.simulation:state.livePrediction?.focusId===state.selected?.properties.id?state.livePrediction:null;}
function newSimulation(name,color,focusId){return {name,color,focusId,status:'paused',engineState:'pending',minutes:0,horizon:60,from:null,speed:null,validAt:null,playback:2,startedAt:Date.now(),revision:0};}
async function runPrediction(f,sim,weather){
 const revision=++sim.revision;sim.engineState='computing';sim.status='paused';sim.environment=weather;sim.from=weather?.current?.wind_direction_10m??null;sim.speed=weather?.current?.wind_speed_10m??null;sim.validAt=weather?.current?.time;sim.weatherFetchedAt=weather?.fetchedAt;updateSimulationControls();
 try{const result=await predictSpread({ignition:f.geometry.coordinates,weather,horizon:180,start:sim.startedAt});if(revision!==sim.revision)return;predictionResults.set(sim,result);sim.engineState='ready';sim.minutes=sim.horizon;sim.status='finished';sim.summary={model:result.model,fuelCode:result.fuelCode,fuelLabel:result.fuelLabel,reason:result.reason,forecastMode:result.forecastMode,limited:result.limited,domainClipped:result.domainClipped,missingTerrain:result.missingTerrain,initialHeadMpm:result.initialHeadMpm,moistureHistoryHours:result.moistureHistoryHours,deadMoisture1h:result.deadMoisture1h};
 }catch(e){if(revision!==sim.revision)return;sim.engineState='error';sim.error=e.message;}
 state.workspace?.predictionReady();renderSimulations();renderList();
}
function updateSimulationControls(){
 const sim=selectedSimulation();$('simulation-controls').hidden=!sim||state.mode!=='demo';
 $('simulation-total').textContent=`${state.demo.features.length} escenario(s) · ${state.demo.features.filter(f=>f.properties.simulation.status==='running').length} activos`;
 if(!sim)return;
 $('simulation-progress').textContent=`${sim.minutes.toFixed(1)} / ${sim.horizon} min`;
 $('simulation-state').textContent=sim.engineState==='computing'?'Calculando':sim.engineState==='pending'?'Consultando datos':sim.engineState==='error'?'Datos insuficientes':sim.status==='running'?'En ejecución':sim.status==='finished'?'Predicción lista':'Detenida';
 $('simulation-play').textContent=sim.status==='running'?'Ⅱ Detener':sim.status==='finished'?'▶ Repetir':'▶ Iniciar';
 $('simulation-play').disabled=sim.engineState!=='ready'||!predictionResults.get(sim)?.cols;
 $('simulation-wind-status').textContent=sim.from===null?'Sin meteorología válida para el foco; no se inventan valores.':`Meteorología automática · desde ${Math.round(sim.from)}° a ${sim.speed} km/h${sim.validAt?' · válida '+formatDate(sim.validAt.endsWith('Z')?sim.validAt:sim.validAt+'Z')+' BOT':''}.`;
 const result=predictionResults.get(sim);
 if(!result){$('prediction-summary').textContent=sim.engineState==='error'?sim.error:'Cargando cobertura de 30 m, elevación y meteorología para calcular la llegada del frente…';return;}
 const g=spreadGeometry(result,sim.minutes,sim.color);
 const message=result.reason==='nonburnable'?'Sin propagación forestal desde este punto: la celda no tiene combustible superficial modelado. En ciudad esto no descarta un incendio de edificios.':result.reason==='missing-fuel'?'Sin datos de combustible en el foco: no se calcula una expansión.':result.reason==='no-spread'?'No se calcula avance entre celdas con estas condiciones y la humedad inferida. Esto no descarta fuego real.':`${g.hectares.toFixed(2)} ha de celdas alcanzadas a ${sim.minutes.toFixed(1)} min. No equivale a área actualmente en llamas.`;
 const warnings=[result.limited?'Límite de cálculo alcanzado: resultado incompleto.':'',result.domainClipped?'El frente alcanza el borde del dominio: resultado recortado.':'',result.missingTerrain?'Existen huecos de elevación tratados como plano.':'',result.forecastMode==='partial-or-constant'&&result.cols?'Pronóstico incompleto: se mantienen constantes las variables sin serie horaria.':''].filter(Boolean).join(' ');
 const moisture=result.cols?`Humedad muerta fina estimada ${(result.deadMoisture1h*100).toFixed(1)} %; ${result.moistureHistoryHours.toFixed(0)} h de historial meteorológico modelado${!result.moistureHistoryHours?' (inicialización al equilibrio)':''}.`:'';
 $('prediction-summary').textContent=`${result.fuelLabel} (clase ${result.fuelCode}). ${message} ${moisture} ${warnings} Asignación de combustible provisional; sin validación local.`;
}
function renderSimulations(){
 const polygons=[],borders=[];
 const events=state.mode==='demo'?state.demo.features:state.selected&&selectedSimulation()?[{...state.selected,properties:{...state.selected.properties,simulation:selectedSimulation()}}]:[];
 for(const f of events){const sim=f.properties.simulation,result=predictionResults.get(sim);if(!result||sim.minutes<=0)continue;
  const g=spreadGeometry(result,sim.minutes,sim.color);polygons.push(...g.fill.features);borders.push(...g.border.features);
 }
 setSource('projection',fc(polygons));setSource('projection-border',fc(borders));if(state.mode==='demo')setSource('footprint',EMPTY());setSource('wind-line',EMPTY());updateSimulationControls();state.workspace?.renderSelection();
}
function pauseSimulations(){state.demo.features.forEach(f=>{if(f.properties.simulation.status==='running')f.properties.simulation.status='paused';});updateSimulationControls();renderList();renderSimulations();}
function deleteSimulation(all=false){
 if(!all&&!selectedSimulation())return;
 state.demo=all?EMPTY():fc(state.demo.features.filter(f=>f.properties.id!==state.selected.properties.id));
 if(state.selected?.properties.kind==='simulated'){state.selected=null;++state.weatherRevision;$('inspector').hidden=true;}
 clearAnalysis();renderMarkers();renderList();renderSimulations();updateSimulationControls();
}
let simulationLast=performance.now(),simulationListLast=0;
setInterval(()=>{const now=performance.now(),elapsed=Math.min((now-simulationLast)/1000,1);simulationLast=now;
 if(state.mode!=='demo'||document.hidden)return;let changed=false;
 for(const f of state.demo.features){const sim=f.properties.simulation;if(sim.status==='running'){tickSimulation(sim,elapsed);changed=true;}}
 if(changed){renderSimulations();if(now-simulationListLast>1000){renderList();simulationListLast=now;}}
},250);

function renderList(){
 state.workspace?.scheduleSessionSave();
 const data=currentFires();
 $('fire-count').textContent=state.feedKind==='none'&&state.mode==='live'?'—':data.features.length;
 $('fire-list').replaceChildren();
 if(!data.features.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=state.mode==='demo'?'Haz clic en Cercado para crear un evento simulado.':state.feedKind==='none'?'No hay una consulta satelital válida. Reintenta o importa un CSV.':'Sin focos en los datos consultados. Esto no descarta un incendio no detectado.';$('fire-list').append(empty);return;}
 data.features.forEach((f,i)=>{const b=document.createElement('button');b.className='focus-card'+(state.selected?.properties.id===f.properties.id?' selected':'');
  const p=f.properties,sim=p.simulation;b.innerHTML=`<span class="focus-dot" ${sim?'style="background:'+sim.color+'"':''}></span><span><strong>${sim?escapeHTML(sim.name):'Foco '+String(i+1).padStart(2,'0')}</strong><small>${sim?`${sim.status==='running'?'En ejecución':sim.status==='finished'?'Finalizada':'Detenida'} · ${sim.minutes.toFixed(1)} / ${sim.horizon} min`:escapeHTML(formatDate(p.observedAt))+' · '+escapeHTML(confidenceName(p.confidence))}</small></span><span class="card-arrow">↗</span>`;
  b.onclick=()=>selectFocus(f);$('fire-list').append(b);
 });
}
function confidenceName(c){return ({h:'alta',high:'alta',n:'nominal',nominal:'nominal',l:'baja',low:'baja',simulated:'simulado'})[String(c).toLowerCase()]||String(c);}
function renderMarkers(){
 if(!state.ready)return;
 state.markers.forEach(m=>m.remove());state.markers=[];
 for(const f of currentFires().features){const el=document.createElement('button');el.className='fire-pin'+(f.properties.kind==='simulated'?' simulated':'');if(f.properties.simulation)el.style.background=f.properties.simulation.color;el.setAttribute('aria-label','Ver foco en 3D: '+coordinate(f.geometry.coordinates));el.onclick=e=>{e.stopPropagation();selectFocus(f);};
 state.markers.push(new maplibregl.Marker({element:el}).setLngLat(f.geometry.coordinates).addTo(state.map));}
 setSource('detections',currentFires());
}
function clearAnalysis(){setSource('projection',EMPTY());setSource('projection-border',EMPTY());setSource('footprint',EMPTY());setSource('route',EMPTY());setSource('route-offroad',EMPTY());setSource('wind-line',EMPTY());$('route-result').textContent='Selecciona un origen y calcula la ruta.';if(state.mode==='demo')renderSimulations();}
function updateFocusMetadata(){
 const f=state.selected;if(!f)return;const p=f.properties;
 $('focus-kind').textContent=p.kind==='simulated'?'ESCENARIO SIMULADO':state.feedKind==='import'?'CSV IMPORTADO · NO MONITOREO':'DETECCIÓN SATELITAL · POSIBLE INCENDIO';
 $('focus-title').textContent=coordinate(f.geometry.coordinates);
 $('focus-meta').innerHTML=`<b>${escapeHTML(formatDate(p.observedAt))} BOT</b><br>${p.kind==='simulated'?escapeHTML(p.simulation.name)+' · ubicación elegida por el usuario':`VIIRS ${escapeHTML(p.satellite)} · confianza ${escapeHTML(confidenceName(p.confidence))}<br>FRP ${Number(p.frp).toFixed(1)} MW · píxel ${p.scan.toFixed(2)} × ${p.track.toFixed(2)} km<br>Observación ${escapeHTML(ageLabel(p.observedAt))}. Publicación típica &lt;3 h tras pasada; latencia real no medida.`}`;
 updateSimulationControls();
}
async function selectFocus(f){
 state.selected=f;state.interaction=null;if(state.mode!=='demo')state.livePrediction=newSimulation('Estimación desde la detección','#f4b766',f.properties.id);banner('');clearAnalysis();$('inspector').hidden=false;updateFocusMetadata();renderList();
 const coords=f.geometry.coordinates,p=f.properties;
 const sim=selectedSimulation();$('horizon').value=sim.horizon;$('horizon-value').textContent=sim.horizon+' min';if(p.kind!=='simulated')setSource('footprint',fc([ellipse(coords,p.scan*500,p.track*500,0)]));else renderSimulations();
 state.map.easeTo({center:coords,zoom:13.5,pitch:state.terrain?48:0,duration:800,padding:{right:window.innerWidth>760?300:0,left:0,top:0,bottom:0}});
 if(predictionResults.has(sim)){if(sim.environment)showWeather(sim.environment,'ARCHIVO LOCAL');renderSimulations();return;}
 const weather=await loadWeather(coords);await runPrediction(f,sim,weather);
}
function showWeather(data,sourceLabel){
 const c=data?.current;state.weather=data;
 if(!c){$('temp').textContent='— °C';$('humidity').textContent='— %';$('wind-speed').textContent='— km/h';$('wind-direction').textContent='Dirección pendiente';$('weather-source').textContent=sourceLabel;$('spread-bearing').textContent='Sin viento disponible';if(selectedSimulation())drawProjection();updateTimeliness();return;}
 $('temp').innerHTML=`${c.temperature_2m??'—'}<small> °C</small>`;$('humidity').innerHTML=`${c.relative_humidity_2m??'—'}<small> %</small>`;$('wind-speed').innerHTML=`${c.wind_speed_10m}<small> km/h</small>`;
 const to=(c.wind_direction_10m+180)%360;
 $('wind-direction').textContent=`Desde ${bearingName(c.wind_direction_10m)} ${Math.round(c.wind_direction_10m)}° → ${bearingName(to)}`;
 $('wind-arrow').style.transform=`rotate(${to}deg)`;
 $('weather-source').textContent=sourceLabel;
 const time=c.time.endsWith('Z')?c.time:c.time+'Z';
 $('weather-status').textContent=`${sourceLabel} · ${formatDate(time)} BOT${data.latitude!==undefined?` · celda ${data.latitude.toFixed(3)}, ${data.longitude.toFixed(3)}`:''}`;
 const toDirection=(c.wind_direction_10m+180)%360;$('spread-bearing').textContent=`${bearingName(toDirection)} · ${Math.round(toDirection)}°`;$('spread-arrow').style.transform=`rotate(${toDirection}deg)`;updateTimeliness();
}
async function loadWeather(coords){
 const revision=++state.weatherRevision,key=coords.map(v=>v.toFixed(3)).join(',');state.weatherKey=key;showWeather(null,'PENDIENTE');
 $('weather-status').textContent='Consultando el modelo meteorológico del sector…';
 let data,label='OPEN-METEO';
 try {
  if(state.offline){data=storage.get('weather:'+key);label='COPIA LOCAL';if(!data)throw Error('No hay clima guardado para este sector.');}
  else{data=await getJSON(`/api/weather?lon=${coords[0]}&lat=${coords[1]}`);storage.set('weather:'+key,data);}
 }catch(e){data=storage.get('weather:'+key);label='COPIA LOCAL';if(!data&&revision===state.weatherRevision){$('weather-status').textContent=e.message+' No se inventa meteorología.';showWeather(null,'NO DISPONIBLE');}}
 if(data&&revision===state.weatherRevision)showWeather(data,label);
 return data||null;
}
function drawProjection(){
 const sim=selectedSimulation();if(!sim)return;const minutes=Number($('horizon').value);
 $('horizon-value').textContent=minutes+' min';
 sim.horizon=minutes;if(sim.engineState==='ready'){sim.minutes=minutes;sim.status='finished';}renderSimulations();
}
function enableTerrain(enabled){
 if(!state.ready)return;
 state.terrain=enabled;$('terrain').setAttribute('aria-pressed',String(enabled));$('terrain').textContent=enabled?'◈ Relieve 3D activo':'◈ Relieve 3D';
 try{state.map.setTerrain(enabled?{source:'terrain-dem',exaggeration:.65}:null);if(!enabled)state.map.easeTo({pitch:0,bearing:0,duration:500});else state.map.easeTo({pitch:48,duration:500});}catch(e){toast('No se pudo activar el relieve: '+e.message);}
}
function notifyNewFires(features){
 const seen=new Set(storage.get('seen')||[]);const now=Date.now();
 const fresh=features.filter(f=>!seen.has(f.properties.id)&&now-Date.parse(f.properties.observedAt)<6*3600000&&now>=Date.parse(f.properties.observedAt)&&['h','high','n','nominal'].includes(f.properties.confidence.toLowerCase()));
 storage.set('seen',[...new Set([...seen,...features.map(f=>f.properties.id)])].slice(-5000));
 if(fresh.length&&state.mode==='live'){
  toast(`ALERTA LOCAL: ${fresh.length} nueva(s) detección(es) térmica(s). Posible incendio; requiere verificación.`);
  if(state.armed&&state.audio){const ctx=state.audio;ctx.resume();[0,.3,.6].forEach(t=>{const o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=740;o.connect(g);g.connect(ctx.destination);g.gain.setValueAtTime(.09,ctx.currentTime+t);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+t+.2);o.start(ctx.currentTime+t);o.stop(ctx.currentTime+t+.23);});}
 }
}
async function refresh(){
 if(state.busy||state.mode==='demo')return;
 state.offline=false;const revision=++state.liveRevision;state.busy=true;$('refresh').disabled=true;$('feed-status').classList.remove('error');$('feed-status').textContent='Consultando NASA FIRMS…';
 try{
  const data=await getJSON('/api/fires');if(revision!==state.liveRevision||state.mode!=='live')return;
  state.fires=data;state.queryAt=data.fetchedAt;state.feedKind='live';storage.set('fires',data);
  $('feed-status').textContent=data.partial?'Consulta parcial: una fuente VIIRS no respondió.':'Consulta completada · Suomi-NPP + NOAA-20';
  $('feed-time').textContent='Consulta '+formatDate(data.fetchedAt)+' BOT · últimas 24 h';$('connection').textContent=data.partial?'Fuentes parciales':'Monitoreo · cada 5 min';
  notifyNewFires(data.features);renderList();renderMarkers();updateTimeliness();
  if(state.selected){const same=data.features.find(f=>f.properties.id===state.selected.properties.id);if(same){state.selected=same;updateFocusMetadata();}else{state.selected=null;$('inspector').hidden=true;clearAnalysis();}}
 }catch(e){if(revision!==state.liveRevision||state.mode!=='live')return;
  $('feed-status').classList.add('error');$('feed-status').textContent=e.message;$('connection').textContent='Fuente satelital no disponible';
  const cached=storage.get('fires');if(cached){state.fires=cached;state.feedKind='cache';state.queryAt=cached.fetchedAt;$('feed-time').textContent='COPIA LOCAL · consulta '+formatDate(cached.fetchedAt)+' BOT';}else{$('feed-time').textContent='No se ha recibido una consulta válida. No equivale a cero focos.';}
  renderList();renderMarkers();updateTimeliness();
 }finally{state.busy=false;$('refresh').disabled=state.mode==='demo';}
 if(state.mode==='live'&&!state.offline)await loadWeather(state.selected?.geometry.coordinates||CENTER);
}
async function setMode(mode,load=true){
 if(mode==='live')pauseSimulations();
 ++state.liveRevision;++state.weatherRevision;state.mode=mode;state.selected=null;state.interaction=null;$('inspector').hidden=true;clearAnalysis();
 $('live-mode').classList.toggle('selected',mode==='live');$('demo-mode').classList.toggle('selected',mode==='demo');$('demo-note').hidden=mode!=='demo';$('refresh').disabled=mode==='demo';
 $('simulation-global').hidden=mode!=='demo';updateSimulationControls();
 if(mode==='demo'){$('feed-status').textContent='Escenarios de prueba: las detecciones reales están ocultas.';$('feed-time').textContent='Eventos independientes, con controles para detener y borrar.';$('connection').textContent='Simulación local · cálculo en tiempo real';banner('Cada clic dentro de Cercado añade un escenario independiente.',true);}
 else{banner('');$('feed-status').textContent=state.feedKind==='live'?'Datos de la última consulta NASA FIRMS':'Datos guardados · comprueba la fecha';$('feed-time').textContent=state.queryAt?'Consulta '+formatDate(state.queryAt)+' BOT':'';}
 renderMarkers();renderList();if(mode==='live'&&load)await refresh();
}
function renderBlocks(){const ids=[...state.blocked];$('block-count').textContent=ids.length;state.map.setFilter('blocked-lines',['in',['get','id'],['literal',ids]]);}
function calculateRoute(){
 state.workspace?.scheduleSessionSave();
 if(!state.selected){toast('Selecciona un foco primero.');return;}
 setSource('route',EMPTY());setSource('route-offroad',EMPTY());$('route-result').classList.remove('error');
 try{
  const result=route(buildGraph(allRoads(),$('route-mode').value,state.blocked),state.origin,state.selected.geometry.coordinates);
  if(result.networkCoordinates?.length>1)setSource('route',fc([line(result.networkCoordinates)]));
  if(result.offroadSegments?.length)setSource('route-offroad',fc(result.offroadSegments.map(coordinates=>line(coordinates))));
  $('route-result').innerHTML=result.directOnly?`<strong>Sin camino conectado.</strong> Línea directa de ${(result.directDistance/1000).toFixed(2)} km hasta el foco; no es una ruta transitable ni tiene tiempo estimado.`:`<strong>${(result.distance/1000).toFixed(2)} km</strong> sobre red · ~${Math.ceil(result.seconds/60)} min de coste estimado.${result.originGap?`<br><br>Acceso directo al camino desde origen: ${Math.round(result.originGap)} m.`:''}${result.targetGap?`<br>Tramo directo desde el último camino hasta el foco: ${Math.round(result.targetGap)} m.`:''}`;
  $('route-result').innerHTML+=`<br><br>Los tramos directos no están verificados. La ruta no evalúa exposición al fuego ni garantiza transitabilidad.`;
  if(result.coordinates.length>1){const bounds=new maplibregl.LngLatBounds();result.coordinates.forEach(p=>bounds.extend(p));state.map.fitBounds(bounds,{padding:{top:160,bottom:130,left:50,right:window.innerWidth>760?350:40},maxZoom:14,pitch:0,duration:900});}
 }catch(e){$('route-result').textContent=e.message;$('route-result').classList.add('error');}
}
function renderMobileUsers(){
 const users=[...mobileState.users].sort((a,b)=>a.name.localeCompare(b.name,'es'));
 $('mobile-count').textContent=`${users.length} EN LÍNEA`;
 $('mobile-status').classList.remove('error');
 $('mobile-status').textContent=users.length?`${users.length} usuario(s) con ubicación compartida · actualización cada 3 s`:'Esperando ubicaciones de la app Android';
 const list=$('mobile-list');list.replaceChildren();
 if(!users.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Cuando un brigadista comparta su ubicación aparecerá aquí y en el mapa.';list.append(empty);}
 for(const user of users){
  const row=document.createElement('button');row.type='button';row.className='mobile-person-row';row.style.setProperty('--mobile-color',user.color||'#58dfbf');row.setAttribute('aria-label',`Centrar mapa en ${user.name}`);
  const dot=document.createElement('i');dot.className='mobile-user-dot'+(user.recording?' recording':'');
  const details=document.createElement('span');details.className='mobile-person-details';
  const name=document.createElement('strong');name.textContent=user.name;
  const status=document.createElement('small');status.textContent=user.recording?`Dibujando ruta · ${user.route?.length||0} puntos`:user.route?.length?`Traza guardada · ${user.route.length} puntos`:'Ubicación activa · sin traza';
  const coordinates=document.createElement('small');coordinates.textContent=`${Number(user.location.lat).toFixed(5)}, ${Number(user.location.lon).toFixed(5)} · ${formatDate(user.updatedAt)}`;
  details.append(name,status,coordinates);row.append(dot,details);row.onclick=()=>state.map?.easeTo({center:[user.location.lon,user.location.lat],zoom:Math.max(state.map.getZoom(),14),duration:700});list.append(row);
 }
 if(state.ready){
  const activeRoutes=users.filter(user=>Array.isArray(user.route)&&user.route.length>1).map(user=>line(user.route,{id:`mobile:${user.id}`,color:user.color||'#58dfbf'}));
  setSource('mobile-routes',fc(activeRoutes));
  const liveIds=new Set(users.map(user=>String(user.id)));
  for(const [id,marker] of mobileState.markers)if(!liveIds.has(id)){marker.remove();mobileState.markers.delete(id);}
  for(const user of users){
   const id=String(user.id),coordinates=[Number(user.location.lon),Number(user.location.lat)];let marker=mobileState.markers.get(id);
   if(!marker){const element=document.createElement('button');element.type='button';element.className='mobile-person-marker';element.innerHTML='<span class="mobile-marker-dot"></span><span class="mobile-marker-label"></span>';element.addEventListener('click',event=>{event.stopPropagation();const current=mobileState.users.find(candidate=>String(candidate.id)===id);if(current)state.map.easeTo({center:[current.location.lon,current.location.lat],zoom:Math.max(state.map.getZoom(),14),duration:700});});marker=new maplibregl.Marker({element,anchor:'bottom'});mobileState.markers.set(id,marker);}
   const element=marker.getElement();element.classList.toggle('is-recording',Boolean(user.recording));element.style.setProperty('--mobile-color',user.color||'#58dfbf');element.setAttribute('aria-label',`${user.name}${user.recording?' · dibujando ruta':''}`);element.querySelector('.mobile-marker-label').textContent=user.name;marker.setLngLat(coordinates).addTo(state.map);
  }
 }
}
function renderMobilePhotos(){
 if(!state.ready)return;
 if(!mobileState.photosVisible){for(const marker of mobileState.photoMarkers.values())marker.remove();return;}
 const liveIds=new Set(mobileState.photos.map(f=>String(f.properties.id)));
 for(const [id,marker] of mobileState.photoMarkers)if(!liveIds.has(id)){marker.remove();mobileState.photoMarkers.delete(id);}
 for(const feature of mobileState.photos){
  const p=feature.properties,id=String(p.id),coordinates=feature.geometry.coordinates;let marker=mobileState.photoMarkers.get(id);
  if(!marker){
   const element=document.createElement('button');element.type='button';element.className='mobile-photo-marker';element.setAttribute('aria-label',`Ver foto de ${p.name}`);element.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
   element.addEventListener('click',event=>{event.stopPropagation();const current=mobileState.photos.find(f=>String(f.properties.id)===id);if(!current)return;const props=current.properties,content=document.createElement('div');content.className='mobile-photo-popup';const image=document.createElement('img');image.src=props.url;image.alt=`Foto enviada por ${props.name}`;image.loading='lazy';const caption=document.createElement('strong');caption.textContent=props.name||'Brigadista';const time=document.createElement('small');time.textContent=`${formatDate(props.observedAt)} · precisión GPS ±${Math.round(props.location?.accuracy||0)} m`;content.append(image,caption,time);new maplibregl.Popup({maxWidth:'320px'}).setLngLat(current.geometry.coordinates).setDOMContent(content).addTo(state.map);});
   marker=new maplibregl.Marker({element,anchor:'bottom'});mobileState.photoMarkers.set(id,marker);
  }
  marker.setLngLat(coordinates).addTo(state.map);
 }
}
async function refreshMobileUsers(){
 if(mobileState.refreshing)return;mobileState.refreshing=true;
 try{const [data,photos]=await Promise.all([getJSON('/api/mobile/locations'),getJSON('/api/mobile/photos')]);mobileState.users=Array.isArray(data.users)?data.users:[];mobileState.photos=Array.isArray(photos.features)?photos.features:[];renderMobileUsers();renderMobilePhotos();}
 catch{$('mobile-status').classList.add('error');$('mobile-status').textContent='No se pudo conectar con el servicio de ubicación móvil.';}
 finally{mobileState.refreshing=false;}
}
function mapClick(e){
 if(state.workspace?.handleMapClick(e))return;
 const coords=[e.lngLat.lng,e.lngLat.lat];
 if(state.interaction==='block'){
  const hit=state.map.queryRenderedFeatures([[e.point.x-9,e.point.y-9],[e.point.x+9,e.point.y+9]],{layers:['roads-major','roads-path','import-lines']})[0];
  if(!hit){toast('Acerca el mapa y selecciona una línea de camino.');return;}
  const id=String(hit.properties.id);state.blocked.has(id)?state.blocked.delete(id):state.blocked.add(id);renderBlocks();calculateRoute();return;
 }
 if(!inBoundary(coords,state.boundary)){toast('Selecciona un punto dentro del límite de Cercado, Tarija.');return;}
 if(state.interaction==='origin'){state.origin=coords;state.interaction=null;banner('');$('origin-label').textContent='Origen personalizado: '+coordinate(coords);state.originMarker?.remove();const el=document.createElement('div');el.className='origin-pin';el.title='Origen personalizado';state.originMarker=new maplibregl.Marker({element:el}).setLngLat(coords).addTo(state.map);calculateRoute();return;}
 if(state.mode==='demo'){
  const count=++state.simulationCounter;
  const simulation=newSimulation('Escenario '+count,SIM_COLORS[(count-1)%SIM_COLORS.length],null);
  const f=point(coords,{id:'simulated:'+Date.now()+':'+count,observedAt:new Date().toISOString(),confidence:'simulated',kind:'simulated',satellite:'ninguno',scan:.375,track:.375,frp:0,simulation});
  state.demo=fc([...state.demo.features,f]);renderList();renderMarkers();selectFocus(f);updateSimulationControls();
 }
}
function setupMap(){
 if(!window.maplibregl)throw new Error('La librería del mapa no se pudo cargar. Comprueba public/vendor.');
 installImageryProtocol(maplibregl,()=>{if(state.satellite){$('map-quality').hidden=false;$('map-quality').textContent='Imagen ampliada desde el detalle disponible en este sector.';}});
 const map=state.map=new maplibregl.Map({container:'map',center:CENTER,zoom:10.3,maxZoom:18,maxPitch:58,maxTileCacheSize:128,maxTileCacheZoomLevels:4,renderWorldCopies:false,attributionControl:true,style:{version:8,sources:{'base-osm':{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,maxzoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'},'base-satellite':{type:'raster',tiles:[IMAGERY_TILES],tileSize:256,maxzoom:19,attribution:'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community'},'terrain-dem':{type:'raster-dem',url:'https://tiles.mapterhorn.com/tilejson.json',tileSize:512,encoding:'terrarium',maxzoom:12,attribution:'© <a href="https://mapterhorn.com/attribution">Mapterhorn</a>'}},layers:[{id:'background',type:'background',paint:{'background-color':'#e7eee8'}},{id:'base-osm',type:'raster',source:'base-osm',paint:{'raster-opacity':.9,'raster-saturation':-.15,'raster-brightness-min':.15,'raster-brightness-max':1}},{id:'base-satellite',type:'raster',source:'base-satellite',layout:{visibility:'none'},paint:{'raster-saturation':-.25,'raster-brightness-max':.95,'raster-fade-duration':0,'raster-resampling':'linear'}}]}});
 map.addControl(new maplibregl.NavigationControl({visualizePitch:true}),'top-right');map.addControl(new maplibregl.ScaleControl({unit:'metric'}),'bottom-left');
 map.on('zoomend',()=>{if(map.getZoom()<15)$('map-quality').hidden=true;});
 let tileWarned=false;map.on('error',e=>{console.warn('Map source:',e.error?.message);if(state.terrain&&e.sourceId==='terrain-dem'){if(!tileWarned){tileWarned=true;toast('El relieve 3D no está disponible: comprueba la conexión con Mapterhorn.');}}});
 // Initialize on style readiness, not tile readiness: unavailable internet tiles
 // must never prevent the local graph and scenario tools from becoming usable.
 map.on('style.load',()=>{
  state.ready=true;
  for(const [id,data] of Object.entries({boundary:state.boundary,roads:state.roads,imports:state.imports,detections:EMPTY(),footprint:EMPTY(),projection:EMPTY(),'projection-border':EMPTY(),route:EMPTY(),'route-offroad':EMPTY(),'historical-fires':EMPTY(),'wind-line':EMPTY()}))map.addSource(id,{type:'geojson',data});
  map.addSource('mobile-routes',{type:'geojson',data:EMPTY()});
  map.addLayer({id:'boundary-fill',type:'fill',source:'boundary',paint:{'fill-color':'#5ba68d','fill-opacity':.07}});
  map.addLayer({id:'boundary-line',type:'line',source:'boundary',paint:{'line-color':'#247e75','line-width':2,'line-dasharray':[4,2]}});
  map.addLayer({id:'roads-major',type:'line',source:'roads',filter:['!', ['in',['get','highway'],['literal',['path','footway','track','steps','bridleway']]]],paint:{'line-color':'#667c70','line-width':['interpolate',['linear'],['zoom'],9,.4,14,2],'line-opacity':.62}});
  map.addLayer({id:'roads-path-casing',type:'line',source:'roads',filter:['in',['get','highway'],['literal',['path','footway','track','steps','bridleway']]],paint:{'line-color':'#fff8df','line-width':['interpolate',['linear'],['zoom'],9,2.4,14,6.2],'line-opacity':.96}});
  map.addLayer({id:'roads-path',type:'line',source:'roads',filter:['in',['get','highway'],['literal',['path','footway','track','steps','bridleway']]],paint:{'line-color':'#d35d24','line-width':['interpolate',['linear'],['zoom'],9,1.4,14,4.3],'line-dasharray':[1.4,.9],'line-opacity':1}});
  $('paths-layer').onchange=()=>{const visibility=$('paths-layer').checked?'visible':'none';for(const id of ['roads-path-casing','roads-path'])map.setLayoutProperty(id,'visibility',visibility);};
  $('photos-layer').onchange=()=>{mobileState.photosVisible=$('photos-layer').checked;renderMobilePhotos();};
  map.addLayer({id:'import-lines',type:'line',source:'imports',paint:{'line-color':'#c5aeef','line-width':3,'line-dasharray':[2,1]}});
  map.addLayer({id:'projection-fill',type:'fill',source:'projection',paint:{'fill-color':['coalesce',['get','color'],'#ebb35f'],'fill-opacity':.22}});
  map.addLayer({id:'projection-line',type:'line',source:'projection-border',paint:{'line-color':['coalesce',['get','color'],'#f2c175'],'line-width':1.5}});
  map.addLayer({id:'footprint-fill',type:'fill',source:'footprint',paint:{'fill-color':['coalesce',['get','color'],'#fa7745'],'fill-opacity':.35}});
  map.addLayer({id:'footprint-line',type:'line',source:'footprint',paint:{'line-color':'#ffb27a','line-width':1.5}});
  map.addLayer({id:'wind-line',type:'line',source:'wind-line',paint:{'line-color':'#138b91','line-width':2,'line-dasharray':[4,2]}});
  map.addLayer({id:'route-halo',type:'line',source:'route',paint:{'line-color':'#fffefa','line-width':8}});
  map.addLayer({id:'route-line',type:'line',source:'route',paint:{'line-color':'#197c73','line-width':4}});
  map.addLayer({id:'route-offroad-halo',type:'line',source:'route-offroad',paint:{'line-color':'#fffefa','line-width':8}});
  map.addLayer({id:'route-offroad-line',type:'line',source:'route-offroad',paint:{'line-color':'#d05d36','line-width':4,'line-dasharray':[2,1.4]}});
  map.addLayer({id:'mobile-route-halo',type:'line',source:'mobile-routes',paint:{'line-color':'#fffefa','line-width':8,'line-opacity':.9}});
  map.addLayer({id:'mobile-route-line',type:'line',source:'mobile-routes',paint:{'line-color':['get','color'],'line-width':4,'line-dasharray':[1.5,1]}});
  // Combine sources for block highlighting; the source is rebuilt after imports.
  map.addSource('blockable',{type:'geojson',data:allRoads()});map.addLayer({id:'blocked-lines',type:'line',source:'blockable',filter:['in',['get','id'],['literal',[]]],paint:{'line-color':'#c94f48','line-width':5,'line-dasharray':[2,1]}});
  state.layers=new TerritoryLayers({state,getJSON,storage,toast,formatDate});state.layers.mount(map,state.analysis,state.outsideMask);state.workspace?.mount(map);
  const city=document.createElement('div');city.className='city-label';city.textContent='TARIJA';new maplibregl.Marker({element:city}).setLngLat(CENTER).addTo(map);
  const origin=document.createElement('div');origin.className='origin-pin';origin.title=distance(state.origin,FIRE_STATION_ORIGIN)<1?'Origen de respuesta: Bomberos Voluntarios Guardianes de Sama':'Origen de respuesta personalizado';state.originMarker=new maplibregl.Marker({element:origin}).setLngLat(state.origin).addTo(map);
  renderMarkers();renderBlocks();drawProjection();renderMobileUsers();map.on('click',mapClick);map.on('mousemove',e=>{$('map-coordinate').textContent=coordinate([e.lngLat.lng,e.lngLat.lat]);});
  $('terrain').disabled=false;fitStudy();
 });
}
function fitStudy(){if(!state.ready)return;const bounds=new maplibregl.LngLatBounds();state.boundary.features[0].geometry.coordinates[0].forEach(p=>bounds.extend(p));state.map.fitBounds(bounds,{padding:60,pitch:0,bearing:0,duration:800});}

async function importTrack(file){
 if(!file)return;if(file.size>15*1024*1024)throw new Error('La traza debe ser menor a 15 MB.');const text=await file.text();let features=[];
 if(file.name.toLowerCase().endsWith('.gpx')){
  const xml=new DOMParser().parseFromString(text,'application/xml');if(xml.querySelector('parsererror'))throw new Error('Archivo GPX inválido.');
  const segments=[...xml.getElementsByTagNameNS('*','trkseg'),...xml.getElementsByTagNameNS('*','rte')];
  features=segments.map(s=>line([...s.children].filter(c=>['trkpt','rtept'].includes(c.localName)).map(p=>[Number(p.getAttribute('lon')),Number(p.getAttribute('lat'))])));
 }else{const data=JSON.parse(text);features=data.type==='FeatureCollection'?data.features:data.type==='Feature'?[data]:[];
  features=features.flatMap(f=>f.geometry?.type==='MultiLineString'?f.geometry.coordinates.map(c=>line(c,f.properties)):f.geometry?.type==='LineString'?[f]:[]);}
 features=features.filter(f=>f.geometry.coordinates.length>1);
 if(!features.length)throw new Error('No se encontraron segmentos de camino en el archivo.');
 for(const [i,f] of features.entries()){
  if(!f.geometry.coordinates.every(p=>p.length>=2&&p.slice(0,2).every(Number.isFinite)&&p[0]>=-65.15&&p[0]<=-64.15&&p[1]>=-22&&p[1]<=-21.1))throw new Error('La traza contiene coordenadas inválidas o alejadas de Cercado.');
  f.geometry.coordinates=f.geometry.coordinates.map(p=>p.slice(0,2));f.properties={...f.properties,id:'import:'+Date.now()+':'+i,highway:f.properties?.highway||'path',source:file.name};
 }
 state.imports=fc([...state.imports.features,...features]);storage.set('tracks',state.imports);setSource('imports',state.imports);setSource('blockable',allRoads());toast(`${features.length} segmento(s) importados. Verifica conexiones y transitabilidad.`);calculateRoute();
}
function downloadJSON(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function bindUI(){
 $('home').onclick=fitStudy;$('refresh').onclick=refresh;$('live-mode').onclick=()=>setMode('live');$('demo-mode').onclick=()=>setMode('demo');
 $('terrain').onclick=()=>enableTerrain(!state.terrain);
 $('base').onclick=()=>{if(!state.ready)return;state.satellite=!state.satellite;$('map-quality').hidden=true;state.map.setLayoutProperty('base-osm','visibility',state.satellite?'none':'visible');state.map.setLayoutProperty('base-satellite','visibility',state.satellite?'visible':'none');$('base').textContent=state.satellite?'Mapa de caminos':'Mapa satelital';};
 $('sound').onclick=()=>{state.armed=!state.armed;if(state.armed){try{state.audio??=new (window.AudioContext||window.webkitAudioContext)();state.audio.resume();}catch{state.armed=false;toast('El navegador no permite audio.');}}$('sound').textContent=state.armed?'Sonido activado':'Activar sonido';$('sound').setAttribute('aria-pressed',String(state.armed));$('alarm-light').classList.toggle('on',state.armed);};
 $('horizon').oninput=drawProjection;
 $('simulation-play').onclick=()=>{const sim=selectedSimulation();if(!sim||sim.engineState!=='ready')return;if(sim.status==='running')sim.status='paused';else{if(sim.status==='finished')sim.minutes=0;sim.status='running';}simulationLast=performance.now();updateSimulationControls();renderList();};
 $('simulation-reset').onclick=()=>{const sim=selectedSimulation();if(!sim)return;sim.minutes=0;sim.status='paused';renderSimulations();renderList();};
 $('simulation-delete').onclick=()=>deleteSimulation();$('delete-all').onclick=()=>deleteSimulation(true);$('pause-all').onclick=pauseSimulations;
 $('close-inspector').onclick=()=>{$('inspector').hidden=true;state.selected=null;state.interaction=null;banner('');clearAnalysis();renderList();};
 document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-tab]').forEach(t=>t.classList.toggle('selected',t===b));$('spread-panel').hidden=b.dataset.tab!=='spread';$('access-panel').hidden=b.dataset.tab!=='access';});
 $('set-origin').onclick=()=>{state.interaction='origin';banner('Selecciona el origen de respuesta dentro de Cercado.',true);};
 $('block-road').onclick=()=>{if(state.interaction==='block'){state.interaction=null;banner('');}else{state.interaction='block';banner('Haz clic sobre un camino para bloquearlo o habilitarlo. Pulsa Esc para terminar.',true);}};
 $('calculate-route').onclick=calculateRoute;$('route-mode').onchange=calculateRoute;
 $('clear-blocks').onclick=()=>{state.blocked.clear();renderBlocks();calculateRoute();};
 $('track-file').onchange=async e=>{try{await importTrack(e.target.files[0]);}catch(err){toast(err.message);}e.target.value='';};
 $('open-sources').onclick=()=>$('sources-dialog').showModal();$('close-sources').onclick=()=>$('sources-dialog').close();
 $('firms-file').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>30*1024*1024)throw new Error('CSV demasiado grande: máximo 30 MB.');await setMode('live',false);state.fires=parseFirms(await file.text(),state.boundary);state.feedKind='import';state.queryAt=null;state.offline=true;$('feed-status').textContent='CSV IMPORTADO · '+file.name;$('feed-time').textContent='Fecha de cada observación visible en la lista';$('connection').textContent='Importación manual · sin alarmas';renderMarkers();renderList();updateTimeliness();$('sources-dialog').close();}catch(err){toast(err.message);}e.target.value='';};
 $('offline').onclick=()=>{pauseSimulations();++state.liveRevision;++state.weatherRevision;state.offline=true;const cached=storage.get('fires');if(cached){state.fires=cached;state.feedKind='cache';state.queryAt=cached.fetchedAt;$('feed-time').textContent='COPIA LOCAL · '+formatDate(cached.fetchedAt)+' BOT';}state.mode='live';state.selected=null;$('live-mode').classList.add('selected');$('demo-mode').classList.remove('selected');$('demo-note').hidden=true;$('simulation-global').hidden=true;$('inspector').hidden=true;clearAnalysis();$('refresh').disabled=false;$('feed-status').textContent='Copia local · monitoreo pausado';$('connection').textContent='Modo local';renderList();renderMarkers();loadWeather(CENTER);if(state.layers?.windEnabled)state.layers.loadWind();updateTimeliness();toast('Copia local activada. Los fondos y elevaciones necesitan conexión.');};
 $('export').onclick=()=>{if(state.workspace)state.workspace.exportSession().catch(e=>toast(e.message));else toast('Espera a que termine de cargar el archivo local.');};
 window.addEventListener('keydown',e=>{if(e.key==='Escape'){state.interaction=null;banner('');}});
}
async function start(){
 bindUI();$('terrain').disabled=true;
 try{
  const [boundary,roads,sources,mask,analysis]=await Promise.all([getJSON('data/cercado.geojson'),getJSON('data/roads.json'),getJSON('data/sources.json'),getJSON('data/outside-mask.geojson'),getJSON('data/analysis.json').catch(()=>null)]);state.boundary=boundary;state.roads=roadsGeoJSON(roads);state.imports=storage.get('tracks')||EMPTY();state.outsideMask=mask;state.analysis=analysis;
  // Ship dated real snapshots so a first launch can demonstrate the local core offline.
  const snapshots=await Promise.allSettled([getJSON('data/fires-snapshot.json'),getJSON('data/weather-snapshot.json')]);
  if(!storage.get('fires')&&snapshots[0].status==='fulfilled')storage.set('fires',snapshots[0].value);
  const centerKey=CENTER.map(v=>v.toFixed(3)).join(',');
  if(!storage.get('weather:'+centerKey)&&snapshots[1].status==='fulfilled')storage.set('weather:'+centerKey,snapshots[1].value);
  if(!storage.get('wind-field')){try{storage.set('wind-field',await getJSON('data/wind-snapshot.json'));}catch{/* No fabricated wind fallback. */}}
  $('road-count').textContent=state.roads.features.length.toLocaleString('es-BO')+' caminos y segmentos OSM · incluye zona auxiliar';$('source-date').textContent='Capas descargadas: '+formatDate(sources.downloadedAt)+' BOT';
  state.workspace=new IncidentWorkspace({state,predictionResults,selectedSimulation,setMode,selectFocus,renderList,renderMarkers,renderSimulations,renderBlocks,storage,pauseSimulations,toast,getJSON,predictSpread});await state.workspace.init();setupMap();renderList();refreshMobileUsers();setInterval(()=>{if(!document.hidden)refreshMobileUsers();},3000);await refresh();
  setInterval(()=>{if(state.mode==='live'&&!state.offline&&!document.hidden)refresh();},300000);
 }catch(e){$('map-error').textContent='No se pudo iniciar el mapa: '+e.message;$('map-error').hidden=false;$('feed-status').textContent='No se pudo cargar el proyecto local.';console.error(e);}
}
start();
