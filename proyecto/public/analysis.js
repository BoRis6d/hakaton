import {fc, point, destination, distance, inBoundary} from './core.js';

// MapBiomas Bolivia Collection 4 legend (not the Brazilian class dictionary).
export const FUEL_CLASSES = new Set([1,3,4,6,10,11,12,13,14,15,18,21,39,40,63,66,72,77,81,82]);
export function relativeRisk(vegetatedFraction, historicalFraction) {
 if(![vegetatedFraction,historicalFraction].every(Number.isFinite))return null;
 const v=Math.max(0,Math.min(1,vegetatedFraction)),h=Math.max(0,Math.min(1,historicalFraction));
 // Relative susceptibility, not probability or temperature. Equal fuel class weights
 // avoid asserting that wetter forest burns more readily than grass or shrubland.
 return Math.round(100*(0.65*v+0.35*Math.sqrt(h)));
}
export function ageLabel(time,now=Date.now()) {
 const ms=now-Date.parse(time);
 if(!Number.isFinite(ms))return 'sin fecha';
 if(ms<0)return 'válido en '+duration(-ms);
 return 'hace '+duration(ms);
}
function duration(ms){const m=Math.floor(ms/60000);if(m<1)return 'menos de 1 min';if(m<60)return m+' min';if(m<1440)return Math.floor(m/60)+' h '+m%60+' min';return Math.floor(m/1440)+' días';}
export function windVector(speed,from){const to=(from+180)*Math.PI/180;return {u:Math.sin(to)*speed/3.6,v:Math.cos(to)*speed/3.6};}
export function interpolateWind(p,features) {
 const nearest=features.map(f=>({f,d:distance(p,f.geometry.coordinates)})).sort((a,b)=>a.d-b.d).slice(0,4);
 let u=0,v=0,total=0;
 for(const {f,d} of nearest){const w=1/Math.max(100,d)**2;u+=f.properties.u*w;v+=f.properties.v*w;total+=w;}
 if(!total)return null;
 u/=total;v/=total;return {u,v,speed:Math.hypot(u,v)*3.6,bearing:(Math.atan2(u,v)*180/Math.PI+360)%360};
}
export function windGrid(boundary,n=6) {
 const points=boundary.features.flatMap(f=>f.geometry.type==='Polygon'?f.geometry.coordinates.flat():f.geometry.coordinates.flat(2));
 const bbox=[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
 const data=[];for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const p=[bbox[0]+(x+.5)*(bbox[2]-bbox[0])/n,bbox[1]+(y+.5)*(bbox[3]-bbox[1])/n];if(inBoundary(p,boundary))data.push(point(p));
 }return fc(data);
}
export function tickSimulation(sim,elapsedSeconds) {
 if(sim.status!=='running')return sim;
 sim.minutes=Math.min(sim.horizon,sim.minutes+Math.max(0,elapsedSeconds)*sim.playback);
 if(sim.minutes>=sim.horizon)sim.status='finished';return sim;
}
export function moveParticle(p,wind,seconds,acceleration=1200){return destination(p,wind.speed/3.6*seconds*acceleration,wind.bearing);}
