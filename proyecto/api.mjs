import { parseFirms, inBoundary } from './public/core.js';
import {windGrid,windVector} from './public/analysis.js';
import {imageryTile} from './imagery.mjs';
import {historicalWeather} from './historical-weather.mjs';
import {mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const cache=new Map();
const mobileSessions=new Map();
const photoDirectory=fileURLToPath(new URL('./uploads/photos/',import.meta.url));
const MOBILE_SESSION_TTL=90_000;
const MOBILE_MAX_ROUTE_POINTS=20_000;
const MOBILE_MAX_PHOTO_BYTES=50*1024*1024;
const PHOTO_FORMATS={'image/jpeg':{extension:'jpg',check:b=>b.length>=3&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff},'image/png':{extension:'png',check:b=>b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))},'image/webp':{extension:'webp',check:b=>b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'},'image/gif':{extension:'gif',check:b=>b.length>=6&&['GIF87a','GIF89a'].includes(b.toString('ascii',0,6))},'image/bmp':{extension:'bmp',check:b=>b.length>=2&&b.toString('ascii',0,2)==='BM'},'image/heic':{extension:'heic',check:b=>b.length>=12&&b.toString('ascii',4,8)==='ftyp'&&/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(b.toString('ascii',8,12))},'image/heif':{extension:'heif',check:b=>b.length>=12&&b.toString('ascii',4,8)==='ftyp'&&/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(b.toString('ascii',8,12))},'image/avif':{extension:'avif',check:b=>b.length>=12&&b.toString('ascii',4,8)==='ftyp'&&/^(avif|avis)$/.test(b.toString('ascii',8,12))}};
const MOBILE_COLORS=['#58dfbf','#8cc7ff','#f2c96e','#df9cf5','#ff9c7a','#b8e27c'];
const FIRMS_SENSORS=[['VIIRS_SNPP','Suomi-NPP'],['VIIRS_NOAA20','NOAA-20'],['VIIRS_NOAA21','NOAA-21']];
function bboxOf(feature){const points=[];const walk=c=>{if(Array.isArray(c)&&typeof c[0]==='number')points.push(c);else if(Array.isArray(c))c.forEach(walk);};for(const f of feature.features||[feature])walk(f.geometry?.coordinates);if(!points.length)throw new Error('Límite territorial no disponible.');return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))].join(',');}
function readCSV(text){const lines=text.trim().split(/\r?\n/);if(lines.length<2)return [];const split=s=>s.split(',').map(v=>v.trim().replace(/^"|"$/g,''));const keys=split(lines.shift());return lines.map(line=>Object.fromEntries(split(line).map((v,i)=>[keys[i],v])));}
function pruneMobileSessions(now=Date.now()){for(const [id,user] of mobileSessions)if(now-user.receivedAt>MOBILE_SESSION_TTL)mobileSessions.delete(id);}
function metresBetween(a,b){const latitude=(a[1]+b[1])*Math.PI/360,dx=(b[0]-a[0])*111320*Math.cos(latitude),dy=(b[1]-a[1])*111320;return Math.hypot(dx,dy);}
async function readLimitedBody(request,limit){const reader=request.body?.getReader();if(!reader)throw new Error('Falta el archivo de imagen.');const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();const error=new Error('La foto supera el límite de 50 MB.');error.status=413;throw error;}chunks.push(Buffer.from(value));}return Buffer.concat(chunks,size);}
async function savedPhotos(){let files;try{files=await readdir(photoDirectory);}catch(error){if(error.code==='ENOENT')return [];throw error;}const records=await Promise.all(files.filter(name=>/^[a-f0-9-]{36}\.json$/i.test(name)).map(async name=>{try{return JSON.parse(await readFile(join(photoDirectory,name),'utf8'));}catch{return null;}}));return records.filter(Boolean).sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt)).slice(0,300);}
async function cached(key,ttl,loader){const old=cache.get(key);if(old&&Date.now()-old.time<ttl)return old.value;const value=await loader();cache.set(key,{time:Date.now(),value});return value;}
async function fetchOK(url){const r=await fetch(url,{signal:AbortSignal.timeout(35000),headers:{'User-Agent':'GeoRescate-CTIC-academic-prototype/0.1'}});if(!r.ok)throw new Error(`La fuente devolvió HTTP ${r.status}`);return r;}
export async function api(request,boundary) {
 const url=new URL(request.url);
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
 try {
  if(url.pathname==='/api/mobile/locations'&&request.method==='GET'){
   const now=Date.now();pruneMobileSessions(now);
   const users=[...mobileSessions.values()].sort((a,b)=>a.name.localeCompare(b.name,'es')).map((user,index)=>({id:user.id,name:user.name,location:user.location,recording:user.recording,route:user.route,routeStartedAt:user.routeStartedAt,updatedAt:new Date(user.receivedAt).toISOString(),color:MOBILE_COLORS[index%MOBILE_COLORS.length]}));
   return json({users,serverTime:new Date(now).toISOString(),refreshAfterSeconds:3});
  }
  if(url.pathname==='/api/mobile/location'&&request.method==='POST'){
   let body;try{body=await request.json();}catch{return json({error:'El cuerpo debe ser JSON vÃ¡lido.'},400);}
   if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'El cuerpo debe ser un objeto JSON.'},400);
   const now=Date.now(),id=typeof body.id==='string'?body.id.trim():'',name=typeof body.name==='string'?body.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,48):'';
   const lon=Number(body.lon),lat=Number(body.lat),accuracy=Number(body.accuracy),recording=body.recording===true;
   if(!/^[a-zA-Z0-9_-]{8,80}$/.test(id)||!name||!Number.isFinite(lon)||lon< -180||lon>180||!Number.isFinite(lat)||lat< -90||lat>90||!Number.isFinite(accuracy)||accuracy<0||accuracy>10000||typeof body.recording!=='boolean')return json({error:'UbicaciÃ³n, nombre o identificador invÃ¡lido.'},400);
   pruneMobileSessions(now);
   const old=mobileSessions.get(id),starting=recording&&!old?.recording,user=old||{id,route:[],routeStartedAt:null};
   if(starting){user.route=[];user.routeStartedAt=new Date(now).toISOString();user.lastRoutePointAt=0;}
   user.name=name;user.location={lon,lat,accuracy,recordedAt:new Date(Number.isFinite(Number(body.timestamp))?Number(body.timestamp):now).toISOString()};user.recording=recording;user.receivedAt=now;
   if(recording){const coordinate=[lon,lat],last=user.route.at(-1);if(!last||metresBetween(last,coordinate)>=2||now-user.lastRoutePointAt>=10_000){user.route.push(coordinate);user.lastRoutePointAt=now;if(user.route.length>MOBILE_MAX_ROUTE_POINTS)user.route.shift();}}
   mobileSessions.set(id,user);
   return json({ok:true,recording:user.recording,routePoints:user.route.length,receivedAt:new Date(now).toISOString()});
  }
  if(url.pathname==='/api/mobile/photo'&&request.method==='POST'){
   const mime=(request.headers.get('content-type')||'').split(';',1)[0].trim().toLowerCase(),format=PHOTO_FORMATS[mime];if(!format)return json({error:'Formato no compatible. Usa JPG, PNG, WebP, GIF, BMP, HEIC o AVIF.'},415);
   const sessionId=url.searchParams.get('sessionId')||'',name=(url.searchParams.get('name')||'Brigadista').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,48);
   const lon=Number(url.searchParams.get('lon')),lat=Number(url.searchParams.get('lat')),accuracy=Number(url.searchParams.get('accuracy')),timestamp=Number(url.searchParams.get('timestamp'));
   if(!/^[a-zA-Z0-9_-]{8,80}$/.test(sessionId)||!name||![lon,lat,accuracy,timestamp].every(Number.isFinite)||lon< -180||lon>180||lat< -90||lat>90||accuracy<0||accuracy>10000||timestamp<0)return json({error:'Ubicación o datos de la foto inválidos.'},400);
   const bytes=await readLimitedBody(request,MOBILE_MAX_PHOTO_BYTES);if(!format.check(bytes))return json({error:`El archivo no corresponde a una imagen ${format.extension.toUpperCase()} válida.`},400);
   const id=randomUUID(),observedAt=new Date(timestamp).toISOString(),metadata={id,sessionId,name,mime,extension:format.extension,location:{lon,lat,accuracy},observedAt,url:`/api/mobile/photos/${id}`};
   await mkdir(photoDirectory,{recursive:true});await writeFile(join(photoDirectory,`${id}.${format.extension}`),bytes,{flag:'wx'});await writeFile(join(photoDirectory,`${id}.json`),JSON.stringify(metadata),{flag:'wx'});
   return json({ok:true,photo:metadata},201);
  }
  if(url.pathname==='/api/mobile/photos'&&request.method==='GET'){
   const features=(await savedPhotos()).map(photo=>({type:'Feature',id:photo.id,geometry:{type:'Point',coordinates:[photo.location.lon,photo.location.lat]},properties:photo}));
   return json({type:'FeatureCollection',features});
  }
  const photoMatch=url.pathname.match(/^\/api\/mobile\/photos\/([a-f0-9-]{36})$/i);
  if(photoMatch&&request.method==='GET'){
   try{const metadata=JSON.parse(await readFile(join(photoDirectory,`${photoMatch[1]}.json`),'utf8')),format=PHOTO_FORMATS[metadata.mime];if(!format||metadata.extension!==format.extension)return json({error:'Foto no encontrada.'},404);const bytes=await readFile(join(photoDirectory,`${photoMatch[1]}.${format.extension}`));return new Response(bytes,{headers:{'Content-Type':metadata.mime,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}});}catch(error){if(error.code==='ENOENT')return json({error:'Foto no encontrada.'},404);throw error;}
  }
  if(url.pathname==='/api/mobile/leave'&&request.method==='POST'){
   let body;try{body=await request.json();}catch{return json({error:'El cuerpo debe ser JSON vÃ¡lido.'},400);}
   if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'El cuerpo debe ser un objeto JSON.'},400);
   const id=typeof body.id==='string'?body.id.trim():'';if(!/^[a-zA-Z0-9_-]{8,80}$/.test(id))return json({error:'Identificador invÃ¡lido.'},400);
   mobileSessions.delete(id);return json({ok:true});
  }
  if(url.pathname.startsWith('/api/imagery/'))return await imageryTile(url.pathname);
  if(url.pathname==='/api/weather-history')return await historicalWeather(url,boundary);
  if(url.pathname==='/api/firms/date') {
   const date=url.searchParams.get('date')||'',parsed=new Date(`${date}T00:00:00Z`);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(parsed.valueOf())||parsed.toISOString().slice(0,10)!==date)return json({error:'Elige una fecha válida en formato AAAA-MM-DD.'},400);
   const key=process.env.FIRMS_MAP_KEY;
   if(!key)return json({error:'Configura FIRMS_MAP_KEY en el archivo .env del servidor.'},503);
   const value=await cached(`firms-date:${date}`,30*60*1000,async()=>{
    const availability=readCSV(await(await fetchOK(`https://firms.modaps.eosdis.nasa.gov/api/data_availability/csv/${encodeURIComponent(key)}/all`)).text());
    const sources=availability.filter(row=>FIRMS_SENSORS.some(([id])=>String(row['data_id']||row['source']||'').toUpperCase().includes(id))&&date>=String(row.min_date||'')&&date<=String(row.max_date||'')).map(row=>({id:row.data_id||row.source,satellite:FIRMS_SENSORS.find(([id])=>String(row.data_id||row.source||'').toUpperCase().includes(id))?.[1]}));
    if(!sources.length)return {type:'FeatureCollection',features:[],date,fetchedAt:new Date().toISOString(),sources:[],note:'FIRMS no anuncia cobertura para esta fecha en los productos VIIRS disponibles.'};
    const box=bboxOf(boundary),results=await Promise.allSettled(sources.map(async source=>{const url=`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/${encodeURIComponent(source.id)}/${box}/1/${date}`;const data=parseFirms(await(await fetchOK(url)).text(),boundary);return {source:source.id,satellite:source.satellite,data};}));
    const good=results.filter(r=>r.status==='fulfilled').map(r=>r.value);if(!good.length)throw new Error('NASA FIRMS no pudo consultar las detecciones de esa fecha.');
    const features=[...new Map(good.flatMap(v=>v.data.features).map(f=>[f.properties.id,f])).values()];
    return {type:'FeatureCollection',features,date,fetchedAt:new Date().toISOString(),sources:good.map(({source,satellite})=>({source,satellite})),partial:good.length<sources.length,warnings:results.filter(r=>r.status==='rejected').map(r=>r.reason.message),note:'Detecciones térmicas satelitales FIRMS del día UTC seleccionado; no es una imagen de cobertura del suelo ni un perímetro de incendio.'};
   });return json(value);
  }
  if(url.pathname==='/api/waterways') {
   const value=await cached('waterways',12*60*60*1000,async()=>{
    const [west,south,east,north]=bboxOf(boundary).split(',').map(Number),query=`[out:json][timeout:25];(way[waterway~"^(river|stream|canal|ditch|drain)$"](${south},${west},${north},${east}););out geom;`;
    const endpoints=['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'];let raw,last;
    for(const endpoint of endpoints){try{const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','User-Agent':'GeoRescate-CTIC-academic-prototype/0.1'},body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error(`Overpass HTTP ${response.status}`);raw=await response.json();break;}catch(e){last=e;}}
    if(!raw)throw last||new Error('No se pudo consultar la red hidrográfica.');
    const features=raw.elements.filter(e=>e.type==='way'&&e.geometry?.length>1).map(e=>({type:'Feature',id:`osm-${e.id}`,geometry:{type:'LineString',coordinates:e.geometry.map(p=>[p.lon,p.lat])},properties:{name:e.tags?.name||'Sin nombre en OSM',waterway:e.tags?.waterway||'waterway',source:'OpenStreetMap'}}));
    return {type:'FeatureCollection',features,fetchedAt:new Date().toISOString(),source:'OpenStreetMap / Overpass API',attribution:'© OpenStreetMap contributors'};
   });return json(value);
  }
  if(url.pathname==='/api/fires') {
   const value=await cached('firms',5*60*1000,async()=>{
    const sources=[['Suomi-NPP','suomi-npp-viirs-c2','SUOMI_VIIRS_C2'],['NOAA-20','noaa-20-viirs-c2','J1_VIIRS_C2']];
    const results=await Promise.allSettled(sources.map(async([sat,path,file])=>{
     const source=`https://firms.modaps.eosdis.nasa.gov/data/active_fire/${path}/csv/${file}_South_America_24h.csv`;
     const data=parseFirms(await (await fetchOK(source)).text(),boundary);
     return {sat,source,data};
    }));
    const good=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
    if(!good.length)throw new Error('FIRMS no disponible. Reintenta o importa un CSV descargado de NASA.');
    const features=[...new Map(good.flatMap(v=>v.data.features).map(f=>[f.properties.id,f])).values()];
    return {type:'FeatureCollection',features,fetchedAt:new Date().toISOString(),windowHours:24,latency:{kind:'near-real-time',typicalPublicationMinutes:180,refreshMinutes:5,note:'Publicación típicamente <3 h tras la observación; no es una garantía. El tiempo desde la ignición depende de la siguiente pasada. La edad de una observación no mide el retraso de publicación.'},sources:good.map(({sat,source})=>({sat,source})),partial:good.length<sources.length,warnings:results.filter(r=>r.status==='rejected').map(r=>r.reason.message)};
   });
   return json(value);
  }
  if(url.pathname==='/api/wind') {
   const value=await cached('wind-field',10*60*1000,async()=>{
    const grid=windGrid(boundary),latitude=grid.features.map(f=>f.geometry.coordinates[1].toFixed(4)).join(','),longitude=grid.features.map(f=>f.geometry.coordinates[0].toFixed(4)).join(',');
    const source=`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=wind_speed_10m,wind_direction_10m&timezone=UTC&forecast_days=1`;
    const raw=await(await fetchOK(source)).json(),rows=Array.isArray(raw)?raw:[raw],features=[];
    if(rows.length!==grid.features.length)throw new Error('El campo de viento devolvió una cuadrícula incompleta.');
    rows.forEach((r,i)=>{const c=r.current;
     if(typeof c?.wind_speed_10m!=='number'||typeof c?.wind_direction_10m!=='number'||!Number.isFinite(c.wind_speed_10m)||!Number.isFinite(c.wind_direction_10m)||c.wind_speed_10m<0)return;
     features.push({...grid.features[i],properties:{speed:c.wind_speed_10m,from:c.wind_direction_10m,to:(c.wind_direction_10m+180)%360,...windVector(c.wind_speed_10m,c.wind_direction_10m),validAt:c.time.endsWith('Z')?c.time:c.time+'Z',cell:[r.longitude,r.latitude]}});
    });
    if(!features.length)throw new Error('No se recibieron vectores de viento válidos.');
    return {type:'FeatureCollection',features,fetchedAt:new Date().toISOString(),source,partial:features.length!==grid.features.length,refreshMinutes:10,kind:'model',note:'Viento a 10 m estimado por modelos; cuadrícula de consulta interpolada, no observaciones independientes ni flujo en tiempo real.'};
   });return json(value);
  }
  if(url.pathname==='/api/weather') {
   const lon=Number(url.searchParams.get('lon')),lat=Number(url.searchParams.get('lat'));
   if(!url.searchParams.has('lon')||!url.searchParams.has('lat')||![lon,lat].every(Number.isFinite)||!inBoundary([lon,lat],boundary))return json({error:'La consulta debe estar dentro de Cercado, Tarija.'},400);
   const value=await cached(`weather:${lon.toFixed(3)},${lat.toFixed(3)}`,10*60*1000,async()=>{
    const source=`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&past_hours=72&forecast_days=2&timezone=UTC`;
    const data=await (await fetchOK(source)).json();
    if(!data.current||!Number.isFinite(data.current.wind_direction_10m)||!Number.isFinite(data.current.wind_speed_10m))throw new Error('La fuente no devolvió viento válido.');
    return {...data,fetchedAt:new Date().toISOString(),source,requested:[lon,lat]};
   });return json(value);
  }
  return json({error:'API no encontrada'},404);
 }catch(e){return json({error:e.message},e.status||502);}
}
