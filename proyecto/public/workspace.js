import {CENTER,FIRE_STATION_ORIGIN,EMPTY,fc,inBoundary} from './core.js';
import {spreadGeometry} from './spread.js';
import {incidentStore} from './incident-store.js';
import {STATUSES,CATEGORIES,SENSITIVITY,affectedAssets,reachedHectares,variedWeather,restoreResult,jsonReplacer,validateFocus} from './incident-data.js';
import {observationsFromGeoJSON} from './validation.js';
import {incidentPDF} from './incident-report.js';
import {sidebarUI,inspectorUI,libraryUI} from './workspace-ui.js';
const $=id=>document.getElementById(id),escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=v=>new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',dateStyle:'short',timeStyle:'short'}).format(new Date(v));
const localInput=time=>new Date(time).toLocaleString('sv-SE',{timeZone:'America/La_Paz',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).replace(' ','T');
function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function hydrateSimulation(value){const sim=structuredClone(value);
 if(!sim||!Number.isFinite(sim.startedAt)||!Number.isFinite(sim.horizon)||sim.horizon<15||sim.horizon>180)throw Error('Parámetros de escenario inválidos.');
 sim.name=String(sim.name||'Escenario importado').slice(0,120);sim.color=/^#[0-9a-f]{6}$/i.test(sim.color)?sim.color:'#f4b766';sim.minutes=Number.isFinite(sim.minutes)?Math.max(0,Math.min(sim.horizon,sim.minutes)):sim.horizon;sim.playback=2;sim.status='paused';sim.revision=0;sim.engineState='ready';
 if((sim.variants?.length||0)>2||(sim.validations?.length||0)>20)throw Error('Demasiadas variantes o evaluaciones en el archivo.');
 sim.variants=(sim.variants||[]).map(v=>{const recipe=SENSITIVITY.find(r=>r.id===v.id);if(!recipe)throw Error('Variante desconocida.');return {...recipe,result:restoreResult(v.result)};});
 sim.validations=(sim.validations||[]).map(v=>{observationsFromGeoJSON(v.observed);if(!v.metrics||!Number.isFinite(v.start)||!Number.isFinite(Date.parse(v.observedAt))||!['elapsedMinutes','observedHa','predictedHa','areaBiasHa'].every(k=>Number.isFinite(v.metrics[k]))||!v.metrics.timing)throw Error('Evaluación guardada inválida.');return {...v,result:restoreResult(v.result)};});return sim;
}
export class IncidentWorkspace {
 constructor(host){Object.assign(this,host);this.assets=EMPTY();this.signature='';this.compareToken=0;this.validationToken=0;this.records=[];
  document.querySelector('.territory-controls').insertAdjacentHTML('afterend',sidebarUI);$('inspector').insertAdjacentHTML('beforeend',inspectorUI);document.body.insertAdjacentHTML('beforeend',libraryUI);
  $('focus-meta').insertAdjacentHTML('afterend','<button id="case-jump" class="case-jump">Guardar, comparar o evaluar ↓</button>');
  document.querySelector('.map-overlay-cards').insertAdjacentHTML('beforeend','<div id="case-map-legend" class="case-map-legend" hidden></div>');
  const action=(id,fn)=>$(id).onclick=async()=>{try{await fn();}catch(e){this.toast(e.message);}};
  action('case-library',()=>this.openLibrary());action('case-library-close',()=>$('case-dialog').close());
  action('case-jump',()=>document.querySelector('.case-inspector').scrollIntoView({behavior:'smooth',block:'start'}));
  action('case-save',()=>this.saveSelected());action('case-pdf',()=>this.pdfSelected());action('case-session-export',()=>this.exportSession());
  action('case-show-session',()=>this.setMode('demo',false));action('case-compare',()=>this.compare());action('case-comparison-clear',()=>{this.comparisonVisible=false;this.compareToken++;this.signature='';this.renderSelection();});
  action('case-validate',()=>this.validate());action('case-validation-clear',()=>{this.validationVisible=false;this.signature='';this.renderSelection();});
  $('case-import').onchange=async e=>{try{await this.importFile(e.target.files[0]);}catch(err){this.toast(err.message);}e.target.value='';};
  $('case-observation-file').onchange=async e=>{try{
   const file=e.target.files[0];if(!file)return;if(file.size>10*1024*1024)throw Error('El perímetro no debe superar 10 MB.');const data=JSON.parse(await file.text()),parsed=observationsFromGeoJSON(data);
   const times=[...new Set(parsed.perimeters.features.map(f=>f.properties?.observedAt).filter(Boolean))];if(times.length>1)throw Error('Importa perímetros de una sola hora por evaluación.');
   const info=parsed.perimeters.features[0]?.properties||{},source=data.source||info.source,observedAt=data.observedAt||times[0],ignitedAt=data.ignitedAt||info.ignitedAt;
   for(const time of [observedAt,ignitedAt])if(time&&(!/(Z|[+-]\d\d:\d\d)$/.test(time)||!Number.isFinite(Date.parse(time))))throw Error('Las fechas GeoJSON deben ser ISO 8601 con Z o zona horaria.');
   this.observed=data;this.syntheticObservation=Boolean(data.synthetic||parsed.perimeters.features.some(f=>f.properties?.synthetic));$('case-synthetic').checked=this.syntheticObservation;
   if(source)$('case-observation-source').value=String(source).slice(0,1000);if(observedAt)$('case-observed-at').value=localInput(Date.parse(observedAt));if(ignitedAt)$('case-start').value=localInput(Date.parse(ignitedAt));
   $('case-observation-name').textContent=file.name+(this.syntheticObservation?' · DATOS SINTÉTICOS':'');
  }catch(err){this.observed=null;this.toast(err.message);}e.target.value='';};
  $('case-weather-file').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>5*1024*1024)throw Error('Meteorología: máximo 5 MB.');const w=JSON.parse(await file.text());if(!w.source||!w.current||!['temperature_2m','relative_humidity_2m','wind_speed_10m','wind_direction_10m'].every(k=>Number.isFinite(w.current[k])))throw Error('El clima debe contener source y las variables current del formato Open-Meteo.');this.validationWeather=w;$('case-weather-name').textContent=file.name+' · se usará esta copia para el caso.';}catch(err){this.validationWeather=null;this.toast(err.message);}e.target.value='';};
  $('case-assets-layer').onchange=() => this.updateAssets();$('case-assets-filter').onchange=()=>{this.updateAssets();this.signature='';this.renderSelection();};
  $('case-waterways-layer').onchange=()=>this.toggleWaterways($('case-waterways-layer').checked);
  $('case-search').oninput=() => this.renderLibrary();$('case-status-filter').onchange=()=>this.renderLibrary();
 }
 async init(){
  try{const session=await incidentStore.session();if(session){this.restoreContext(session);if(session.scenarios?.length){await this.restoreScenarios(session.scenarios,false);$('case-show-session').hidden=false;if(session.mode==='demo')await this.setMode('demo',false);this.toast(`${session.scenarios.length} escenario(s) recuperados del archivo local.`);}}$('case-storage-status').textContent='Archivo local disponible · guardado automático de escenarios.';}catch(e){$('case-storage-status').textContent='Archivo local no disponible: '+e.message;}
  const [assets,landscape]=await Promise.allSettled([this.getJSON('data/assets.json'),this.getJSON('data/landscape.json')]);
  if(assets.status==='fulfilled'){this.assets=assets.value;$('case-assets-status').textContent=`${this.assets.features.length} referencias OSM · ${stamp(this.assets.preparedAt)} · ODbL 1.0.`;}else $('case-assets-status').textContent='Inventario no disponible; no se inventan instalaciones.';
  if(landscape.status==='fulfilled')this.landscape=landscape.value;
 }
 mount(map){this.map=map;for(const id of ['case-assets','case-waterways','case-comparison','case-observed','case-validation-model'])map.addSource(id,{type:'geojson',data:EMPTY()});
  map.addLayer({id:'case-comparison-fill',type:'fill',source:'case-comparison',paint:{'fill-color':['get','color'],'fill-opacity':.13}},'outside-mask');
  map.addLayer({id:'case-comparison-border',type:'line',source:'case-comparison',paint:{'line-color':['get','color'],'line-width':1.4}},'outside-mask');
  map.addLayer({id:'case-validation-line',type:'line',source:'case-validation-model',paint:{'line-color':'#7ed7f0','line-width':2.5}},'outside-mask');
  map.addLayer({id:'case-observed-line',type:'line',source:'case-observed',paint:{'line-color':'#ff776b','line-width':3,'line-dasharray':[3,2]}},'outside-mask');
  map.addLayer({id:'case-asset-points',type:'circle',source:'case-assets',paint:{'circle-radius':['interpolate',['linear'],['zoom'],9,3,14,6],'circle-color':['match',['get','category'],'community','#ead789','education','#bba3ee','health','#ff9a98','water','#78c9ef','#8ee2bc'],'circle-stroke-color':'#15332d','circle-stroke-width':1.5}},'outside-mask');
  map.addLayer({id:'case-waterway-lines',type:'line',source:'case-waterways',paint:{'line-color':'#279dcc','line-width':['interpolate',['linear'],['zoom'],8,1,14,2.8],'line-opacity':.86}},'outside-mask');
  map.on('click','case-waterway-lines',e=>{const f=e.features?.[0];if(f)new maplibregl.Popup().setLngLat(e.lngLat).setText(`${f.properties.name} · ${f.properties.waterway} · OSM`).addTo(map);});
  this.updateAssets();this.renderSelection();
 }
 updateAssets(){if(!this.map)return;const category=$('case-assets-filter').value,features=$('case-assets-layer').checked?this.assets.features.filter(f=>category==='all'||f.properties.category===category):[];this.map.getSource('case-assets').setData(fc(features));}
 async toggleWaterways(enabled){
  if(!enabled){this.waterwaysRevision=(this.waterwaysRevision||0)+1;this.map.getSource('case-waterways').setData(EMPTY());return;}
  const revision=this.waterwaysRevision=(this.waterwaysRevision||0)+1;$('case-waterways-status').textContent='Consultando ríos, quebradas y canales de OSM…';
  try{this.waterways=this.waterways||await this.getJSON('/api/waterways');if(revision!==this.waterwaysRevision)return;this.map.getSource('case-waterways').setData(this.waterways);$('case-waterways-status').textContent=`${this.waterways.features.length} tramos · OpenStreetMap · ${stamp(this.waterways.fetchedAt)}.`;}
  catch(error){if(revision===this.waterwaysRevision)$('case-waterways-status').textContent=error.message;}
 }
 handleMapClick(e){if(this.state.interaction||!this.map||!$('case-assets-layer').checked)return false;const hit=this.map.queryRenderedFeatures(e.point,{layers:['case-asset-points']})[0];if(!hit)return false;
  new maplibregl.Popup().setLngLat(hit.geometry.coordinates).setText(`${hit.properties.name} · ${CATEGORIES[hit.properties.category]}. Referencia OSM sin verificación en campo.`).addTo(this.map);return true;
 }
 predictionReady(){this.signature='';this.renderSelection();this.scheduleSessionSave();}
 sessionSignature(){return JSON.stringify([this.state.mode,this.state.origin,[...this.state.blocked],this.state.imports.features.map(f=>f.properties?.id),...this.state.demo.features.map(f=>{const s=f.properties.simulation;return [f.properties.id,s.startedAt,s.horizon,s.status,s.status==='running'?0:s.minutes,s.engineState,s.revision,s.incidentId,s.variants?.length,s.validations?.length];})]);}
 scheduleSessionSave(){const signature=this.sessionSignature();if(this.savingTimer||signature===this.savedSignature)return;$('case-storage-status').textContent='Guardando cambios de la sesión…';this.savingTimer=setTimeout(()=>this.flushSession().catch(()=>{}),900);}
 async flushSession(){
  clearTimeout(this.savingTimer);this.savingTimer=null;if(this.savingSession)await this.savingSession;
  const signature=this.sessionSignature();if(signature===this.savedSignature)return;
  const snapshot=this.sessionData();this.savingSession=incidentStore.saveSession(snapshot);
  try{await this.savingSession;this.savedSignature=signature;$('case-storage-status').textContent='Escenarios guardados · '+stamp(Date.now());}
  catch(e){$('case-storage-status').textContent='No se pudo guardar la sesión: '+e.message;throw e;}
  finally{this.savingSession=null;}
  if(this.sessionSignature()!==this.savedSignature)this.scheduleSessionSave();
 }
 sessionData(){return {schemaVersion:1,type:'georescate-session',savedAt:new Date().toISOString(),mode:this.state.mode,scenarios:this.state.demo.features.map(f=>({focus:structuredClone(f),result:this.predictionResults.get(f.properties.simulation)||null})),origin:this.state.origin,tracks:this.state.imports,blocked:[...this.state.blocked]};}
 restoreContext(data,apply=true){
  if(data.origin&&(!Array.isArray(data.origin)||data.origin.length!==2||!data.origin.every(Number.isFinite)||!inBoundary(data.origin,this.state.boundary)))throw Error('Origen de acceso inválido en la sesión.');
  if(data.blocked&&(!Array.isArray(data.blocked)||data.blocked.length>20000||!data.blocked.every(v=>typeof v==='string'&&v.length<150)))throw Error('Bloqueos inválidos en la sesión.');
  const features=data.tracks?.features||[];if(!Array.isArray(features)||features.length>10000)throw Error('Demasiadas trazas en la sesión.');let points=0;
  for(const f of features){if(f.geometry?.type!=='LineString'||!Array.isArray(f.geometry.coordinates)||f.geometry.coordinates.length<2)throw Error('Traza inválida en la sesión.');for(const p of f.geometry.coordinates){points++;if(!Array.isArray(p)||p.length<2||!p.slice(0,2).every(Number.isFinite)||p[0]<-65.15||p[0]>-64.15||p[1]<-22||p[1]>-21.1)throw Error('Traza alejada de Cercado.');}if(points>500000)throw Error('Demasiados puntos de traza.');}
  if(!apply)return;
  if(data.origin){const matches=(point,reference)=>Math.abs(point[0]-reference[0])<1e-7&&Math.abs(point[1]-reference[1])<1e-7,legacyDefault=matches(data.origin,CENTER)||matches(data.origin,FIRE_STATION_ORIGIN);this.state.origin=legacyDefault?[...CENTER]:[...data.origin];$('origin-label').textContent=legacyDefault?'Origen predeterminado: centro de Tarija':'Origen recuperado: '+data.origin[1].toFixed(5)+', '+data.origin[0].toFixed(5);}
  for(const id of data.blocked||[])this.state.blocked.add(id);
  const known=new Set(this.state.imports.features.map(f=>f.properties?.id));for(const f of features)if(!known.has(f.properties?.id)){this.state.imports.features.push(structuredClone(f));known.add(f.properties?.id);}
  this.storage?.set('tracks',this.state.imports);
  if(this.map){this.map.getSource('imports').setData(this.state.imports);this.map.getSource('blockable').setData(fc([...this.state.roads.features,...this.state.imports.features]));this.renderBlocks?.();}
 }
 async restoreScenarios(scenarios,append=true){
  if(!Array.isArray(scenarios)||scenarios.length>40)throw Error('El archivo admite hasta 40 escenarios por importación.');const restored=[];
  for(const item of scenarios){const f=validateFocus(structuredClone(item.focus),this.state.boundary,inBoundary);if(!item.result)continue;
   const result=restoreResult(item.result),sim=hydrateSimulation(f.properties.simulation);if(!Number.isFinite(sim.startedAt)||!Number.isFinite(sim.horizon)||sim.horizon<15||sim.horizon>180)throw Error('Parámetros de escenario inválidos.');
   f.properties.simulation=sim;f.properties.kind='simulated';if(append&&this.state.demo.features.some(v=>v.properties.id===f.properties.id))f.properties.id='imported:'+crypto.randomUUID();
   this.predictionResults.set(sim,result);restored.push(f);
  }
  this.state.demo=fc([...(append?this.state.demo.features:[]),...restored]);this.state.simulationCounter=Math.max(this.state.simulationCounter,this.state.demo.features.length);this.renderList();this.renderMarkers();this.renderSimulations();return restored;
 }
 renderSelection(){
  const f=this.state.selected,sim=this.selectedSimulation(),result=sim&&this.predictionResults.get(sim),key=[f?.properties.id,sim?.minutes,sim?.engineState,this.comparisonVisible,this.validationVisible,sim?.variants?.length,sim?.validations?.length,$('case-assets-filter').value].join(':');
  if(key===this.signature)return;this.signature=key;
  const ready=Boolean(f&&result);for(const id of ['case-save','case-pdf','case-compare','case-validate'])$(id).disabled=!ready;
  $('case-compare').disabled=!ready||this.comparing===sim;$('case-validate').disabled=!ready||this.validating===sim;
  if(f?.properties.id!==this.activeFocus){this.activeFocus=f?.properties.id;this.compareToken++;this.validationToken++;this.comparisonVisible=false;this.validationVisible=false;this.observed=null;this.validationWeather=null;
   $('case-observation-name').textContent='Sin perímetro cargado.';$('case-weather-name').textContent='Se usará el clima guardado del escenario o el archivo ERA5.';$('case-validation-status').textContent='';
   if(sim){$('case-start').value=localInput(sim.startedAt);$('case-observed-at').value=localInput(sim.startedAt+sim.horizon*60000);}
  }
  $('case-selection-status').textContent=ready?'La sesión conserva automáticamente los escenarios. Guarda un incidente para asignarle nombre, estado y observaciones.':'Selecciona un foco y espera al cálculo para guardar o evaluar.';
  const minutes=sim?.minutes??0,category=$('case-assets-filter').value,features=this.assets.features.filter(a=>category==='all'||a.properties.category===category);
  const affected=ready?affectedAssets(result,features,minutes):[];
  $('case-exposure').replaceChildren();const summary=document.createElement('p');summary.textContent=ready?`${affected.length} referencia(s) alcanzada(s) a ${minutes.toFixed(1)} min, entre ${features.length} puntos del inventario. No confirma afectación real.`:'Pendiente de estimación.';$('case-exposure').append(summary);
  for(const item of affected.slice(0,60)){const row=document.createElement('p');row.className='case-exposure-row';row.textContent=`${CATEGORIES[item.feature.properties.category]} · ${item.feature.properties.name} · ${item.arrivalMinutes.toFixed(1)} min`;$('case-exposure').append(row);}
  if(affected.length>60){const p=document.createElement('p');p.textContent='Vista limitada a 60 referencias; el PDF incluye todas las alcanzadas.';$('case-exposure').append(p);}
  if(this.map){const variants=this.comparisonVisible?(sim?.variants||[]):[];this.map.getSource('case-comparison').setData(fc(variants.flatMap(v=>spreadGeometry(v.result,minutes,v.color).fill.features)));
   const v=this.validationVisible?sim?.validations?.at(-1):null;this.map.getSource('case-observed').setData(v?observationsFromGeoJSON(v.observed).perimeters:EMPTY());this.map.getSource('case-validation-model').setData(v?spreadGeometry(v.result,v.metrics.elapsedMinutes).border:EMPTY());
   for(const id of ['projection-fill','projection-line'])this.map.setLayoutProperty(id,'visibility',v?'none':'visible');
   const legend=$('case-map-legend');legend.hidden=!v&&!variants.length;
   legend.textContent=v?`${v.synthetic?'EVALUACIÓN SINTÉTICA':'OBSERVACIÓN IMPORTADA'} · ${stamp(v.observedAt)}. Azul: modelo; rojo discontinuo: perímetro observado. Evaluación retrospectiva, no monitoreo.`:variants.length?'SENSIBILIDAD · Naranja: referencia. Verde azulado: mayor humedad / menor viento. Lila: menor humedad / mayor viento. Sin probabilidades asignadas.':'';
   if(v){const m=v.metrics,pct=x=>x===null?'sin definir':(100*x).toFixed(1)+' %';$('case-validation-status').textContent=`${v.synthetic?'DATOS SINTÉTICOS. ':''}Perímetro de ${stamp(v.observedAt)}. Fuente declarada: ${v.source}. IoU ${pct(m.iou)} · Dice ${pct(m.dice)} · precisión ${pct(m.precision)} · cobertura observada ${pct(m.recall)}. Observado ${m.observedHa.toFixed(2)} ha; modelo ${m.predictedHa.toFixed(2)} ha. Azul: modelo; rojo: observación. Evaluación de este caso con cobertura 2025, no exactitud general.${m.limited?' El resultado está recortado por límites de cálculo/dominio.':''}`;}
  }
  if(sim?.variants?.length)$('case-comparison-status').textContent=`Referencia: ${reachedHectares(result,minutes).toFixed(2)} ha. `+sim.variants.map(v=>`${v.name}: ${reachedHectares(v.result,minutes).toFixed(2)} ha${v.result.limited||v.result.domainClipped?' (recortado)':''}`).join(' · ')+'. Variaciones exploratorias, no probabilidades.';
  this.scheduleSessionSave();
 }
 async recordForSelected(){const f=this.state.selected,sim=this.selectedSimulation(),result=sim&&this.predictionResults.get(sim);if(!f||!result)throw Error('Selecciona un foco con cálculo terminado.');
  let record=sim.incidentId?await incidentStore.get(sim.incidentId):null;const now=new Date().toISOString();if(!record){sim.incidentId=crypto.randomUUID();record={id:sim.incidentId,name:sim.name||'Incidente de Cercado',status:'pending',notes:'',verification:'',createdAt:now};}
  const focus=structuredClone(f.properties.id==='archive:'+record.id?record.focus:f);delete focus.properties.simulation;
  return {...record,schemaVersion:1,type:'georescate-incident',updatedAt:now,focus,simulation:structuredClone(sim),result,landscape:record.landscape||this.landscape,originLabel:record.originLabel||(f.properties.kind==='simulated'?'Escenario o reconstrucción simulada':`Detección VIIRS ${f.properties.satellite} · ${this.state.feedKind}`),satelliteFetchedAt:record.satelliteFetchedAt||(f.properties.kind==='satellite'?this.state.queryAt:null)};
 }
 async saveSelected(open=true){const record=await this.recordForSelected();await incidentStore.put(record);await this.flushSession();this.toast('Incidente guardado en el archivo local.');if(open){await this.openLibrary();await this.editRecord(record.id);}return record;}
 async pdfSelected(){const record=await this.saveSelected(false);await this.downloadPDF(record);}
 async downloadPDF(record){const bytes=await incidentPDF(record,this.state.boundary,this.assets);download(`GeoRescate-${record.id}.pdf`,bytes,'application/pdf');this.toast('Informe PDF generado con fuentes, fechas y limitaciones.');}
 async openLibrary(){this.records=await incidentStore.list();this.renderLibrary();if(!$('case-dialog').open)$('case-dialog').showModal();}
 renderLibrary(){const query=$('case-search').value.toLowerCase(),status=$('case-status-filter').value;const list=this.records.filter(r=>(status==='all'||r.status===status)&&`${r.name} ${r.notes}`.toLowerCase().includes(query)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));$('case-record-list').replaceChildren();
  for(const r of list){const b=document.createElement('button');b.className='case-record';b.textContent=`${r.name} · ${STATUSES[r.status]} · ${stamp(r.updatedAt)}`;b.onclick=()=>this.editRecord(r.id).catch(e=>this.toast(e.message));$('case-record-list').append(b);}if(!list.length)$('case-record-list').textContent='Sin registros para este filtro.';
 }
 async editRecord(id){const r=await incidentStore.get(id);if(!r)return;
  $('case-record-editor').innerHTML=`<h3>${escape(r.name)}</h3><label for="case-record-name">Nombre</label><input id="case-record-name" maxlength="120" value="${escape(r.name)}"><label for="case-record-status">Estado asignado por el usuario</label><select id="case-record-status">${Object.entries(STATUSES).map(([key,label])=>`<option value="${key}" ${key===r.status?'selected':''}>${label}</option>`).join('')}</select><label for="case-record-verification">Fuente o evidencia de confirmación / descarte</label><input id="case-record-verification" maxlength="1000" value="${escape(r.verification)}"><label for="case-record-notes">Observaciones</label><textarea id="case-record-notes" rows="4" maxlength="10000">${escape(r.notes)}</textarea><p>Inicio de la simulación: ${escape(stamp(r.simulation.startedAt))}. ${r.simulation.variants?.length||0} variaciones y ${r.simulation.validations?.length||0} evaluaciones guardadas.</p><div class="case-buttons"><button id="case-record-save">Guardar cambios</button><button id="case-record-open">Abrir en el mapa</button><button id="case-record-pdf">PDF</button><button id="case-record-export">Exportar JSON</button><button id="case-record-delete">Eliminar registro</button></div>`;
  const bind=(button,fn)=>$(button).onclick=async()=>{try{await fn();}catch(e){this.toast(e.message);}};
  bind('case-record-save',async()=>{const name=$('case-record-name').value.trim(),status=$('case-record-status').value,verification=$('case-record-verification').value.trim();if(!name)throw Error('Escribe un nombre para el incidente.');if(['confirmed','discarded'].includes(status)&&!verification)throw Error('Registra la procedencia de la confirmación o descarte.');Object.assign(r,{name,status,verification,notes:$('case-record-notes').value,updatedAt:new Date().toISOString()});await incidentStore.put(r);await this.openLibrary();this.toast('Cambios guardados.');});
  bind('case-record-open',()=>this.openRecord(r));bind('case-record-pdf',()=>this.downloadPDF(r));bind('case-record-export',()=>download(`GeoRescate-${r.id}.json`,JSON.stringify(r,jsonReplacer,2),'application/json'));
  bind('case-record-delete',async()=>{await incidentStore.remove(r.id);$('case-record-editor').textContent='Registro eliminado. Los escenarios abiertos se conservan hasta que los borres en el mapa.';await this.openLibrary();});
 }
 async openRecord(record){const focus=structuredClone(record.focus);focus.properties.id='archive:'+record.id;focus.properties.kind='simulated';focus.properties.simulation=hydrateSimulation({...record.simulation,name:record.name,incidentId:record.id});
  const result=restoreResult(record.result),existing=this.state.demo.features.find(f=>f.properties.id===focus.properties.id);if(existing)this.state.demo.features=this.state.demo.features.filter(f=>f!==existing);
  this.predictionResults.set(focus.properties.simulation,result);this.state.demo.features.push(focus);await this.setMode('demo',false);this.renderMarkers();this.renderList();$('case-dialog').close();await this.selectFocus(focus);this.validationVisible=Boolean(focus.properties.simulation.validations?.length);this.signature='';this.renderSelection();this.scheduleSessionSave();
 }
 async exportSession(){await this.flushSession();download('GeoRescate-sesion.json',JSON.stringify(this.sessionData(),jsonReplacer,2),'application/json');}
 async importFile(file){if(!file)return;if(file.size>50*1024*1024)throw Error('Archivo máximo de 50 MB.');const data=JSON.parse(await file.text());
  if(data.schemaVersion!==1)throw Error('Versión de archivo incompatible. Usa un archivo exportado desde Archivo y seguimiento.');
  if(data.type==='georescate-incident'){
   validateFocus(data.focus,this.state.boundary,inBoundary);const result=restoreResult(data.result),sim=hydrateSimulation(data.simulation);if(!STATUSES[data.status]||typeof data.name!=='string'||data.name.length>120)throw Error('Metadatos del incidente inválidos.');
   const record={...data,result,simulation:sim,id:typeof data.id==='string'&&data.id.length<120?data.id:crypto.randomUUID(),updatedAt:new Date().toISOString()};if(await incidentStore.get(record.id)){record.id=crypto.randomUUID();record.name+=' (importado)';}record.simulation.incidentId=record.id;
   await incidentStore.put(record);await this.openLibrary();await this.editRecord(record.id);this.toast('Incidente importado; no se reemplazaron registros existentes.');
  }else if(data.type==='georescate-session'){
   this.restoreContext(data,false);const restored=await this.restoreScenarios(data.scenarios,true);this.restoreContext(data);await this.setMode('demo',false);if(restored.length)await this.selectFocus(restored[0]);await this.flushSession();this.toast(`${restored.length} escenarios importados con sus resultados y clima guardados.`);
  }else throw Error('Tipo de archivo no reconocido.');
 }
 async compare(){const f=this.state.selected,sim=this.selectedSimulation(),base=sim&&this.predictionResults.get(sim);if(!f||!base)throw Error('Falta una estimación de referencia.');
  this.pauseSimulations();this.validationVisible=false;const token=++this.compareToken;this.comparing=sim;$('case-compare').disabled=true;
  try{if(!sim.variants?.length){const variants=[];for(const variant of SENSITIVITY){$('case-comparison-status').textContent='Calculando: '+variant.name+'…';const weather=variedWeather(sim.environment,variant),result=await this.predictSpread({ignition:f.geometry.coordinates,weather,start:sim.startedAt,horizon:180});if(token!==this.compareToken)return;variants.push({...variant,result});}sim.variants=variants;}
   this.comparisonVisible=true;this.signature='';this.renderSelection();this.scheduleSessionSave();if(sim.incidentId)await this.saveSelected(false);
  }finally{if(this.comparing===sim)this.comparing=null;$('case-compare').disabled=false;}
 }
 async validate(){
  const f=this.state.selected,sim=this.selectedSimulation(),base=sim&&this.predictionResults.get(sim);if(!f||!base||!this.landscape)throw Error('Selecciona un caso calculado.');if(!this.observed)throw Error('Importa el perímetro observado.');
  if((sim.validations?.length||0)>=20)throw Error('Máximo 20 evaluaciones por incidente. Guarda otro caso para continuar.');
  const start=Date.parse($('case-start').value+'-04:00'),observedTime=Date.parse($('case-observed-at').value+'-04:00');if(!Number.isFinite(start)||!Number.isFinite(observedTime))throw Error('Especifica el inicio y la hora observada en Bolivia.');const observedAt=new Date(observedTime).toISOString(),source=$('case-observation-source').value.trim(),minutes=(observedTime-start)/60000;
  if(!source)throw Error('Identifica la procedencia del perímetro.');if(!Number.isFinite(start)||minutes<15||minutes>180)throw Error('La observación debe estar entre 15 y 180 minutos después del inicio.');
  this.pauseSimulations();this.validating=sim;const token=++this.validationToken,observed=structuredClone(this.observed),synthetic=Boolean(this.syntheticObservation||$('case-synthetic').checked);$('case-validate').disabled=true;$('case-validation-status').textContent='Preparando la reconstrucción y la cuadrícula de evaluación…';
  try{
   let weather=this.validationWeather,result;
   if(weather){const time=weather.current?.time,validAt=typeof time==='string'?Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(time)?time:time+'Z'):NaN;if(!Number.isFinite(validAt)||Math.abs(validAt-start)>3600000)throw Error('La meteorología importada debe tener current.time a menos de una hora del inicio del caso.');}
   if(!weather&&Math.abs(start-sim.startedAt)<60000){weather=sim.environment;result=base;}
   if(!weather)weather=await this.getJSON(`/api/weather-history?lon=${f.geometry.coordinates[0]}&lat=${f.geometry.coordinates[1]}&start=${encodeURIComponent(new Date(start).toISOString())}`);
   if(!result)result=await this.predictSpread({ignition:f.geometry.coordinates,weather,start,horizon:180});if(token!==this.validationToken)return;
   const metrics=await new Promise((resolve,reject)=>{const worker=new Worker(new URL('./validation-worker.js',import.meta.url),{type:'module'});worker.onmessage=({data})=>{worker.terminate();data.error?reject(Error(data.error)):resolve(data.result);};worker.onerror=()=>{worker.terminate();reject(Error('No se pudo ejecutar la evaluación.'));};worker.postMessage({result,observed,boundary:this.state.boundary,meta:this.landscape.landcover,start,observedAt});});
   if(token!==this.validationToken)return;
   const validation={id:crypto.randomUUID(),source,synthetic,start,observedAt,weather,result,observed,metrics,createdAt:new Date().toISOString()};(sim.validations??=[]).push(validation);this.validationVisible=true;this.comparisonVisible=false;
   const pct=v=>v===null?'sin definir':(v*100).toFixed(1)+' %';$('case-validation-status').textContent=`${synthetic?'DATOS SINTÉTICOS. ':'Observación importada; procedencia declarada por el usuario. '}IoU ${pct(metrics.iou)} · Dice ${pct(metrics.dice)} · precisión espacial ${pct(metrics.precision)} · cobertura observada ${pct(metrics.recall)}. Área observada ${metrics.observedHa.toFixed(2)} ha; modelo ${metrics.predictedHa.toFixed(2)} ha. MAE de llegada ${metrics.timing.maeMinutes===null?'sin puntos temporales':metrics.timing.maeMinutes.toFixed(1)+' min ('+metrics.timing.matched+' puntos)'}. En el mapa: azul modelo, rojo observación. Evaluación de este caso, no exactitud general; cobertura 2025 y meteorología retrospectiva/guardada.`;
   this.signature='';this.renderSelection();await this.saveSelected(false);
  }finally{if(this.validating===sim)this.validating=null;$('case-validate').disabled=false;}
 }
}
