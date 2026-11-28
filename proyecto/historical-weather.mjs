import {inBoundary} from './public/core.js';
export async function historicalWeather(url,boundary){
 const lon=Number(url.searchParams.get('lon')),lat=Number(url.searchParams.get('lat')),start=Date.parse(url.searchParams.get('start'));
 if(!url.searchParams.has('lon')||!url.searchParams.has('lat')||![lon,lat,start].every(Number.isFinite)||!inBoundary([lon,lat],boundary))return Response.json({error:'Coordenadas o inicio histórico inválidos.'},{status:400});
 if(start<Date.UTC(1995,0,1)||start>Date.now()-5*86400000)return Response.json({error:'El archivo histórico requiere una fecha entre 1995 y cinco días antes de hoy. Para casos recientes usa la meteorología guardada o importa un archivo.'},{status:400});
 const from=new Date(start-72*3600000).toISOString().slice(0,10),to=new Date(start+24*3600000).toISOString().slice(0,10);
 const source=`https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&start_date=${from}&end_date=${to}&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&models=era5&timezone=UTC`;
 const r=await fetch(source,{signal:AbortSignal.timeout(35000)});if(!r.ok)throw Error(`Archivo meteorológico HTTP ${r.status}`);const data=await r.json(),h=data.hourly;
 if(!h?.time?.length)throw Error('El archivo no devolvió meteorología horaria.');
 const times=h.time.map(t=>Date.parse(t.endsWith('Z')?t:t+'Z'));let i=times.findLastIndex(t=>t<=start);
 if(i<0||start-times[i]>=3600000)throw Error('El archivo no cubre la hora de inicio solicitada.');
 const keys=['temperature_2m','relative_humidity_2m','precipitation','wind_speed_10m','wind_direction_10m'];
 if(!keys.every(k=>Number.isFinite(h[k]?.[i])))throw Error('Faltan variables meteorológicas para el inicio histórico.');
 return Response.json({...data,current:Object.fromEntries([['time',h.time[i]],...keys.map(k=>[k,h[k][i]])]),fetchedAt:new Date().toISOString(),requested:[lon,lat],source,kind:'reanalysis',note:'ERA5 retrospectivo; no es una predicción emitida antes del incendio.'},{headers:{'Cache-Control':'no-store'}});
}
