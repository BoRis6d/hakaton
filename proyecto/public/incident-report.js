import {spreadGeometry} from './spread.js';
import {STATUSES,CATEGORIES,affectedAssets} from './incident-data.js';
let loading;
async function library(){if(globalThis.PDFLib)return globalThis.PDFLib;await(loading??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='vendor/pdf-lib.min.js';s.onload=resolve;s.onerror=()=>{loading=null;reject(Error('No se pudo cargar la biblioteca PDF local.'));};document.head.append(s);}));return globalThis.PDFLib;}
const date=v=>Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',dateStyle:'medium',timeStyle:'short'}).format(new Date(v))+' BOT':'Sin fecha';
const clean=value=>String(value??'').normalize('NFC').replace(/[^\x20-\x7e\xa0-\xff\n]/g,'-');
function sketch(record,boundary,assets,validation=false){
 const canvas=document.createElement('canvas');canvas.width=1100;canvas.height=650;const c=canvas.getContext('2d');
 const v=validation?record.simulation.validations?.at(-1):null,result=v?.result||record.result,minutes=v?.metrics.elapsedMinutes||record.simulation.horizon;
 const geometry=spreadGeometry(result,minutes).fill,focus=record.focus.geometry.coordinates;
 const collect=g=>g.features.flatMap(f=>f.geometry.type==='Polygon'?f.geometry.coordinates.flat():f.geometry.type==='MultiPolygon'?f.geometry.coordinates.flat(2):[]);
 const points=[focus,...collect(geometry),...(v?collect(v.observed):[])];let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;for(const p of points){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);}
 const dx=Math.max(maxX-minX,.008),dy=Math.max(maxY-minY,.008);minX-=dx*.2;maxX+=dx*.2;minY-=dy*.2;maxY+=dy*.2;
 const scale=Math.min(1000/(maxX-minX),530/(maxY-minY)),x=p=>550+(p[0]-(minX+maxX)/2)*scale,y=p=>325-(p[1]-(minY+maxY)/2)*scale;
 c.fillStyle='#edf3ed';c.fillRect(0,0,1100,650);c.strokeStyle='#d7e1d7';c.lineWidth=1;for(let i=50;i<1100;i+=100){c.beginPath();c.moveTo(i,40);c.lineTo(i,610);c.stroke();}for(let i=50;i<650;i+=100){c.beginPath();c.moveTo(40,i);c.lineTo(1060,i);c.stroke();}
 function draw(data,fill,stroke){c.beginPath();for(const f of data.features){const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[];for(const poly of polys)for(const ring of poly){ring.forEach((p,i)=>i?c.lineTo(x(p),y(p)):c.moveTo(x(p),y(p)));c.closePath();}}if(fill){c.fillStyle=fill;c.fill('evenodd');}c.strokeStyle=stroke;c.lineWidth=2;c.stroke();}
 c.save();c.beginPath();c.rect(40,40,1020,570);c.clip();draw(boundary,null,'#698c70');draw(geometry,'#f4af6c88','#bd732e');if(v)draw(v.observed,null,'#cf4a49');
 for(const a of affectedAssets(result,assets.features,minutes)){const p=a.feature.geometry.coordinates;c.beginPath();c.arc(x(p),y(p),5,0,Math.PI*2);c.fillStyle='#217a94';c.fill();}
 c.beginPath();c.arc(x(focus),y(focus),7,0,Math.PI*2);c.fillStyle='#bb442b';c.fill();c.restore();
 c.fillStyle='#173e35';c.font='20px Arial';c.fillText('N ↑',1010,30);c.font='17px Arial';c.fillText('Esquema WGS 84 · sin fondo satelital ni relieve',42,630);c.fillText(v?'Naranja: modelo · rojo: observación · azul: puntos OSM':'Naranja: celdas alcanzadas · azul: puntos OSM',42,25);
 return canvas.toDataURL('image/png');
}
export async function incidentPDF(record,boundary,assets){
 const {PDFDocument,StandardFonts,rgb}=await library(),pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);let page,y;
 const next=()=>{page=pdf.addPage([595.28,841.89]);y=785;page.drawText('GEORESCATE | INFORME DE INCIDENTE',{x:42,y:810,size:9,font:bold,color:rgb(.1,.35,.28)});};next();
 const text=(value,size=10,strong=false)=>{
  const f=strong?bold:font,lines=[];for(const paragraph of clean(value).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){if(!word)continue;const candidate=line?line+' '+word:word;if(f.widthOfTextAtSize(candidate,size)>510&&line){lines.push(line);line=word;}else line=candidate;}lines.push(line);}
  for(let line of lines){while(f.widthOfTextAtSize(line,size)>510){let count=Math.floor(510/(size*.6));while(f.widthOfTextAtSize(line.slice(0,count),size)>510)count--;if(y<55)next();page.drawText(line.slice(0,count),{x:42,y,size,font:f});y-=size*1.5;line=line.slice(count);}if(y<55)next();page.drawText(line,{x:42,y,size,font:f});y-=size*1.5;}y-=5;
 };
 const image=async data=>{if(y<370)next();const png=await pdf.embedPng(data);page.drawImage(png,{x:42,y:y-300,width:510,height:300});y-=315;};
 const sim=record.simulation,result=record.result,minutes=sim.horizon,affected=affectedAssets(result,assets.features,minutes),area=spreadGeometry(result,minutes).hectares;
 text(record.name,19,true);text(`ID: ${record.id}\nEstado: ${STATUSES[record.status]}\nGuardado: ${date(record.updatedAt)}\nOrigen: ${record.originLabel||'Archivo local'}\nFecha del foco / registro: ${date(record.focus.properties.observedAt)}\nConsulta satelital del registro: ${date(record.satelliteFetchedAt)}\nFoco: ${record.focus.geometry.coordinates[1].toFixed(6)}, ${record.focus.geometry.coordinates[0].toFixed(6)}`);
 text(`Inicio de la estimación: ${date(new Date(sim.startedAt).toISOString())}\nHorizonte: ${minutes} min | Celdas alcanzadas: ${area.toFixed(2)} ha\nCombustible: ${result.fuelLabel||'Sin clasificación'} | Resultado: ${result.reason||'Con avance calculado'}`);
 await image(sketch(record,boundary,assets));
 text('Meteorología y trazabilidad',13,true);const w=sim.environment;
 text(`Validez: ${date(w?.current?.time?.endsWith('Z')?w.current.time:w?.current?.time+'Z')}\nConsulta: ${date(w?.fetchedAt)}\nTemperatura: ${w?.current?.temperature_2m??'sin dato'} °C | Humedad relativa: ${w?.current?.relative_humidity_2m??'sin dato'} %\nViento a 10 m: ${w?.current?.wind_speed_10m??'sin dato'} km/h desde ${w?.current?.wind_direction_10m??'sin dato'}°\nFuente: ${w?.source||'Sin URL declarada'}\nPaisaje preparado: ${date(record.landscape?.preparedAt)} | Cobertura: ${record.landscape?.landcover?.year||2025}`);
 text('Infraestructura potencialmente alcanzada',13,true);text(`${affected.length} puntos de referencia en las celdas alcanzadas a ${minutes} min. Inventario ${assets.source||'OSM'}, preparado ${date(assets.preparedAt)}. No confirma afectación real ni disponibilidad de agua.`);
 for(const a of affected)text(`${CATEGORIES[a.feature.properties.category]} | ${a.feature.properties.name} | llegada estimada ${a.arrivalMinutes.toFixed(1)} min | ${a.feature.properties.source}`,9);
 if(sim.variants?.length){text('Comparación de sensibilidad',13,true);for(const v of sim.variants)text(`${v.name}: ${spreadGeometry(v.result,minutes).hectares.toFixed(2)} ha. Viento x${v.windScale}, humedad relativa ${v.rhOffset>0?'+':''}${v.rhOffset} puntos.`);text('Son variaciones exploratorias; no representan probabilidades ni un intervalo de confianza.');}
 for(const v of sim.validations||[]){next();text(v.synthetic?'EVALUACIÓN CON DATOS SINTÉTICOS':'Evaluación con observaciones importadas',16,true);text(`Procedencia declarada: ${v.source}\nInicio del caso: ${date(new Date(v.start).toISOString())}\nPerímetro observado: ${date(v.observedAt)}\nForzamiento: ${v.weather?.kind==='reanalysis'?'ERA5 retrospectivo':'Meteorología guardada/importada'}\nCobertura usada: 2025. Puede no representar la vegetación existente en la fecha histórica.`);await image(sketch({...record,simulation:{...sim,validations:[v]}},boundary,assets,true));
  const m=v.metrics,pct=x=>x===null?'no definido':(100*x).toFixed(1)+' %';text(`IoU: ${pct(m.iou)} | Dice: ${pct(m.dice)}\nPrecisión espacial: ${pct(m.precision)} | Cobertura de observación: ${pct(m.recall)}\nÁrea observada: ${m.observedHa.toFixed(2)} ha | modelada: ${m.predictedHa.toFixed(2)} ha\nSesgo de área: ${m.areaBiasHa.toFixed(2)} ha\nPuntos de llegada con comparación: ${m.timing.matched}; sin llegada calculada: ${m.timing.unreached}\nMAE de llegada: ${m.timing.maeMinutes===null?'sin muestras':m.timing.maeMinutes.toFixed(1)+' min'}`);text(m.grid);text(m.note);if(m.limited)text('La solución alcanzó un límite de dominio/cálculo; métricas sobre un resultado recortado.');
 }
 text('Observaciones del registro',13,true);text(record.notes||'Sin observaciones.');text('Referencia de confirmación declarada',12,true);text(record.verification||'Sin evidencia de confirmación registrada.');
 text('Alcance y limitaciones',13,true);text('Estimación experimental de fuego superficial con Rothermel / Albini, combustibles inferidos y sin calibración local. No modela edificios, copas, pavesas ni extinción. La superficie representa celdas alcanzadas acumuladas, no todas ardiendo. Un foco térmico es un posible incendio y no un perímetro confirmado. La etiqueta de estado la asigna el usuario. Las horas satelitales tienen pasada y latencia; una copia guardada no es monitoreo reciente.');
 if(result.limited||result.domainClipped||result.missingTerrain)text(`Indicadores: límite de cálculo ${Boolean(result.limited)}, dominio recortado ${Boolean(result.domainClipped)}, huecos DEM ${Boolean(result.missingTerrain)}.`);
 text('Fuentes: NASA FIRMS; Open-Meteo (CC BY 4.0); MapBiomas Bolivia (CC BY 4.0); geoBoundaries / GeoBolivia; OSM / Geofabrik (ODbL 1.0); Terrain Tiles / Mapzen. El esquema no usa imágenes de fondo.');
 const pages=pdf.getPages();pages.forEach((p,i)=>p.drawText(`${i+1} / ${pages.length} | Generado ${date(new Date().toISOString())}`,{x:42,y:28,size:8,font}));
 return pdf.save();
}
