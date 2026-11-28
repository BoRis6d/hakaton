export const STATUSES={pending:'Pendiente de verificar',confirmed:'Confirmado por el usuario',discarded:'Descartado por el usuario',closed:'Cerrado'};
export const CATEGORIES={community:'Comunidades',education:'Educación',health:'Salud',water:'Agua',response:'Respuesta'};
export function arrivalAt(result,p){
 if(!result?.cols)return null;
 const x=Math.floor((p[0]-result.west)/result.dx),y=Math.floor((result.north-p[1])/result.dy);if(x<0||y<0||x>=result.cols||y>=result.rows)return null;
 const id=y*result.cols+x;let lo=0,hi=result.indices.length-1;
 while(lo<=hi){const mid=(lo+hi)>>1,v=result.indices[mid];if(v===id)return result.arrivals[mid];if(v<id)lo=mid+1;else hi=mid-1;}return null;
}
export function affectedAssets(result,features,minutes){return features.map(f=>({feature:f,arrivalMinutes:arrivalAt(result,f.geometry.coordinates)})).filter(a=>a.arrivalMinutes!==null&&a.arrivalMinutes<=minutes).sort((a,b)=>a.arrivalMinutes-b.arrivalMinutes);}
export function reachedHectares(result,minutes){let count=0;for(const time of result?.arrivals||[])if(time<=minutes)count++;return count*(result?.cellAreaM2||0)/10000;}
export const SENSITIVITY=[{id:'moister',name:'Mayor humedad / menor viento',windScale:.8,rhOffset:10,color:'#77d9d0'},{id:'drier',name:'Menor humedad / mayor viento',windScale:1.2,rhOffset:-10,color:'#cf9df1'}];
export function variedWeather(weather,variant){
 if(!weather?.current)throw Error('Falta meteorología válida para comparar.');const copy=structuredClone(weather),clamp=v=>Math.max(0,Math.min(100,v));
 copy.current.wind_speed_10m*=variant.windScale;copy.current.relative_humidity_2m=clamp(copy.current.relative_humidity_2m+variant.rhOffset);
 if(copy.hourly?.wind_speed_10m)copy.hourly.wind_speed_10m=copy.hourly.wind_speed_10m.map(v=>typeof v==='number'?v*variant.windScale:v);
 if(copy.hourly?.relative_humidity_2m)copy.hourly.relative_humidity_2m=copy.hourly.relative_humidity_2m.map(v=>typeof v==='number'?clamp(v+variant.rhOffset):v);
 copy.sensitivity={name:variant.name,windScale:variant.windScale,rhOffset:variant.rhOffset,note:'Variación exploratoria, no un pronóstico meteorológico observado.'};return copy;
}
export function restoreResult(value){
 if(!value||typeof value!=='object')throw Error('Resultado de simulación inválido.');
 const indices=Array.from(value.indices||[]),arrivals=Array.from(value.arrivals||[]);
 if(indices.length!==arrivals.length||indices.length>500000)throw Error('Dimensiones o cantidad de celdas inválidas.');
 if(indices.length||value.cols!==undefined){
  if(!Number.isInteger(value.cols)||!Number.isInteger(value.rows)||value.cols<1||value.rows<1||value.cols>3000||value.rows>3000||![value.west,value.north,value.dx,value.dy,value.cellAreaM2].every(Number.isFinite)||value.dx<=0||value.dy<=0)throw Error('Geometría del resultado inválida.');
  if(!indices.every((v,i)=>Number.isInteger(v)&&v>=0&&v<value.cols*value.rows&&(!i||v>indices[i-1]))||!arrivals.every(v=>Number.isFinite(v)&&v>=0&&v<=180))throw Error('Índices o tiempos de llegada inválidos.');
 }
 return {...value,indices:Uint32Array.from(indices),arrivals:Float32Array.from(arrivals)};
}
export function jsonReplacer(key,value){return ArrayBuffer.isView(value)?Array.from(value):value;}
export function validateFocus(f,boundary,inBoundary){
 if(f?.geometry?.type!=='Point'||!Array.isArray(f.geometry.coordinates)||f.geometry.coordinates.length!==2||!f.geometry.coordinates.every(Number.isFinite)||!inBoundary(f.geometry.coordinates,boundary))throw Error('El foco importado debe estar dentro de Cercado.');
 if(!f.properties||typeof f.properties.id!=='string')throw Error('El foco no tiene un identificador válido.');return f;
}
