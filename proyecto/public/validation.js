import {arrivalAt} from './incident-data.js';
import {inBoundary} from './core.js';
export function observationsFromGeoJSON(data){
 const features=data?.type==='FeatureCollection'?data.features:data?.type==='Feature'?[data]:data?.type==='Polygon'||data?.type==='MultiPolygon'?[{type:'Feature',properties:{},geometry:data}]:[];
 if(!Array.isArray(features)||features.length>10000)throw Error('GeoJSON de observación inválido.');
 const perimeters=features.filter(f=>['Polygon','MultiPolygon'].includes(f.geometry?.type)),points=features.filter(f=>f.geometry?.type==='Point'&&f.properties?.observedAt);let vertices=0;
 for(const f of [...perimeters,...points]){
  const visit=value=>{if(!Array.isArray(value))throw Error('Coordenadas inválidas.');if(typeof value[0]==='number'){vertices++;if(value.length<2||!value.slice(0,2).every(Number.isFinite)||Math.abs(value[0])>180||Math.abs(value[1])>90)throw Error('Coordenadas fuera de rango.');}else value.forEach(visit);};visit(f.geometry.coordinates);
  if(vertices>100000)throw Error('Máximo 100.000 vértices de observación.');
  const polygons=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[];
  for(const polygon of polygons)for(const ring of polygon)if(ring.length<4||ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1])throw Error('Los anillos de observación deben estar cerrados.');
 }
 if(!perimeters.length)throw Error('Se necesita al menos un perímetro Polygon o MultiPolygon.');return {perimeters:{type:'FeatureCollection',features:perimeters},points};
}
function intervals(features,lat){
 const runs=[];
 for(const f of features){const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
  for(const poly of polys){const crossings=[];for(const ring of poly)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
   const a=ring[i],b=ring[j];if((a[1]>lat)!==(b[1]>lat))crossings.push(a[0]+(lat-a[1])*(b[0]-a[0])/(b[1]-a[1]));
  }crossings.sort((a,b)=>a-b);for(let i=0;i+1<crossings.length;i+=2)runs.push([crossings[i],crossings[i+1]]);}
 }
 runs.sort((a,b)=>a[0]-b[0]);const merged=[];for(const r of runs){const last=merged.at(-1);if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1]);else merged.push([...r]);}return merged;
}
export function evaluatePerimeter({result,observed,boundary,meta,start,observedAt}){
 const elapsed=(Date.parse(observedAt)-start)/60000;
 if(!Number.isFinite(elapsed)||elapsed<15||elapsed>180)throw Error('La observación debe estar entre 15 y 180 minutos después del inicio del caso.');
 const {perimeters,points}=observationsFromGeoJSON(observed),mask=new Uint8Array(meta.cols*meta.rows);let observedCount=0,predictedCount=0,overlapCount=0,observedArea=0,predictedArea=0,overlapArea=0;
 const perCell=y=>meta.dx*meta.dy*111195**2*Math.cos((meta.north-(y+.5)*meta.dy)*Math.PI/180);
 for(let y=0;y<meta.rows;y++){
  const lat=meta.north-(y+.5)*meta.dy,obs=intervals(perimeters.features,lat),province=intervals(boundary.features,lat);
  for(const a of obs)for(const b of province){const left=Math.max(a[0],b[0]),right=Math.min(a[1],b[1]);if(left>=right)continue;
   const from=Math.max(0,Math.ceil((left-meta.west)/meta.dx-.5)),to=Math.min(meta.cols-1,Math.floor((right-meta.west)/meta.dx-.5));
   for(let x=from;x<=to;x++){const id=y*meta.cols+x;if(!mask[id]){mask[id]=1;observedCount++;observedArea+=perCell(y);}}
  }
 }
 if(!observedCount)throw Error('El perímetro observado no contiene celdas de evaluación dentro de Cercado.');
 if(result.cols){
  if(Math.abs(result.dx-meta.dx)>1e-10||Math.abs(result.dy-meta.dy)>1e-10)throw Error('La predicción y el paisaje no tienen la misma cuadrícula.');
  const x0=Math.round((result.west-meta.west)/meta.dx),y0=Math.round((meta.north-result.north)/meta.dy);
  for(let i=0;i<result.indices.length;i++)if(result.arrivals[i]<=elapsed){const id=result.indices[i],x=x0+id%result.cols,y=y0+Math.floor(id/result.cols);if(x<0||y<0||x>=meta.cols||y>=meta.rows)continue;
   const area=perCell(y);predictedCount++;predictedArea+=area;if(mask[y*meta.cols+x]){overlapCount++;overlapArea+=area;}
  }
 }
 const timing=[];let unreachedPoints=0,invalidPoints=0;
 for(const p of points){const time=p.properties.observedAt,minutes=typeof time==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(time)?(Date.parse(time)-start)/60000:NaN;if(!Number.isFinite(minutes)||minutes<0||minutes>180||!inBoundary(p.geometry.coordinates,boundary)){invalidPoints++;continue;}
  const predicted=arrivalAt(result,p.geometry.coordinates);if(predicted===null)unreachedPoints++;else timing.push(predicted-minutes);
 }
 const union=predictedArea+observedArea-overlapArea;
 return {elapsedMinutes:elapsed,observedAt,start,observedCells:observedCount,predictedCells:predictedCount,intersectionCells:overlapCount,observedHa:observedArea/10000,predictedHa:predictedArea/10000,intersectionHa:overlapArea/10000,iou:union?overlapArea/union:null,dice:predictedArea+observedArea?2*overlapArea/(predictedArea+observedArea):null,precision:predictedArea?overlapArea/predictedArea:null,recall:overlapArea/observedArea,areaBiasHa:(predictedArea-observedArea)/10000,timing:{matched:timing.length,unreached:unreachedPoints,invalid:invalidPoints,maeMinutes:timing.length?timing.reduce((s,v)=>s+Math.abs(v),0)/timing.length:null,rmseMinutes:timing.length?Math.sqrt(timing.reduce((s,v)=>s+v*v,0)/timing.length):null},grid:'Centros de celdas de cobertura (~30 m); área ponderada por latitud; evaluación recortada a Cercado',limited:Boolean(result.limited||result.domainClipped),note:'Evaluación de este caso y hora, no porcentaje general de acierto. La procedencia de las observaciones es declarada por quien importa el archivo.'};
}
