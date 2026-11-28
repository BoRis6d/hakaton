import {fuelForClass,fuelbed,fireBehavior,directionalRate,equilibriumMoisture} from './rothermel.js';
import {fc} from './core.js';
const DEG=Math.PI/180;
class Queue{
 constructor(){this.a=[];}push(v){let i=this.a.push(v)-1;while(i){const p=(i-1)>>1;if(this.a[p][0]<=v[0])break;this.a[i]=this.a[p];i=p;}this.a[i]=v;}
 pop(){const v=this.a[0],last=this.a.pop();if(this.a.length){let i=0;while(i*2+1<this.a.length){let j=i*2+1;if(j+1<this.a.length&&this.a[j+1][0]<this.a[j][0])j++;if(last[0]<=this.a[j][0])break;this.a[i]=this.a[j];i=j;}this.a[i]=last;}return v;}
}
export function sampleGrid(meta,data,p){const x=Math.floor((p[0]-meta.west)/meta.dx),y=Math.floor((meta.north-p[1])/meta.dy);return x>=0&&y>=0&&x<meta.cols&&y<meta.rows?data[y*meta.cols+x]:undefined;}
function meteoAt(weather,minutes,start){
 const c=weather.current,h=weather.hourly,time=start+minutes*60000;
 if(minutes===0)return c;
 if(!h?.time?.length)return c;
 let i=h.time.findIndex(t=>Date.parse(t.endsWith('Z')?t:t+'Z')>time)-1;
 if(i<0){const last=h.time.at(-1);i=time>=Date.parse(last.endsWith('Z')?last:last+'Z')?h.time.length-1:0;}
 const pick=(key)=>typeof h[key]?.[i]==='number'?h[key][i]:c[key];
 return {temperature_2m:pick('temperature_2m'),relative_humidity_2m:pick('relative_humidity_2m'),precipitation:pick('precipitation'),wind_speed_10m:pick('wind_speed_10m'),wind_direction_10m:pick('wind_direction_10m')};
}
export function moistureTimeline(weather,start,horizon=180,wet=0){
 const h=weather.hourly,dates=h?.time?.map(t=>Date.parse(t.endsWith('Z')?t:t+'Z'))||[];
 const hasHistory=h?.temperature_2m?.length&&h?.relative_humidity_2m?.length&&dates[0]<start;
 const first=hasHistory?Math.max(dates[0],start-72*3600000):start;
 const initial=meteoAt(weather,(first-start)/60000,start);let moisture=[1,10,100].map(()=>equilibriumMoisture(initial.temperature_2m,initial.relative_humidity_2m)+wet);
 function step(from,to){const met=meteoAt(weather,(from-start)/60000,start),target=equilibriumMoisture(met.temperature_2m,met.relative_humidity_2m)+wet,hours=(to-from)/3600000;
  moisture=moisture.map((m,i)=>{const value=target+(m-target)*Math.exp(-hours/[1,10,100][i]);return met.precipitation>0?Math.max(.3,value):value;});
 }
 for(let t=first;t<start;t+=900000)step(t,Math.min(start,t+900000));
 if(weather.current.precipitation>0)moisture=moisture.map(m=>Math.max(.3,m));
 const timeline=[[...moisture,1,1]];
 for(let t=0;t<horizon;t+=15){step(start+t*60000,start+(t+15)*60000);timeline.push([...moisture,1,1]);}
 return {values:timeline,historyHours:(start-first)/3600000};
}
export function solveSpread({landscape,land,dem,ignition,weather,horizon=180,start=Date.now(),maxCells=500000,domainMeters=12000}){
 const l=landscape.landcover,d=landscape.terrain,sx=Math.floor((ignition[0]-l.west)/l.dx),sy=Math.floor((l.north-ignition[1])/l.dy);
 const originCode=sampleGrid(l,land,ignition),fuel=fuelForClass(originCode);
 const empty={indices:new Uint32Array(),arrivals:new Float32Array(),fuelCode:originCode??0,fuelLabel:fuel.label,reason:fuel.model===null?'missing-fuel':fuel.model===0?'nonburnable':null,start,model:'Rothermel / Albini · superficie',weatherValidAt:weather?.current?.time,forecastMode:['temperature_2m','relative_humidity_2m','precipitation','wind_speed_10m','wind_direction_10m'].every(k=>weather?.hourly?.[k]?.length)?'hourly':'partial-or-constant',assumptions:['Combustibles análogos inferidos, no inventario local','Humedad muerta de equilibrio, humedad viva supuesta 100 %','Viento a media llama con reducción supuesta por cobertura','Sin fuego estructural, copas, pavesas ni extinción operativa']};
 if(!fuel.model)return empty;
 if(!weather?.current||!['temperature_2m','relative_humidity_2m','wind_speed_10m','wind_direction_10m'].every(k=>typeof weather.current[k]==='number'&&Number.isFinite(weather.current[k])))throw Error('Faltan temperatura, humedad y viento válidos; no se sustituyen por constantes.');
 const mx=l.dx*111195*Math.cos(ignition[1]*DEG),my=l.dy*111195;
 const x0=Math.max(0,sx-Math.ceil(domainMeters/mx)),y0=Math.max(0,sy-Math.ceil(domainMeters/my)),x1=Math.min(l.cols,sx+Math.ceil(domainMeters/mx)+1),y1=Math.min(l.rows,sy+Math.ceil(domainMeters/my)+1);
 const cols=x1-x0,rows=y1-y0,west=l.west+x0*l.dx,north=l.north-y0*l.dy,total=cols*rows;
 const arrivals=new Float32Array(total);arrivals.fill(Infinity);const done=new Uint8Array(total),q=new Queue(),records=[],beds=new Map(),moistures=new Map();let missingTerrain=false,limited=false,domainClipped=false,missingFuel=false;
 const grid=(x,y)=>land[(y+y0)*l.cols+x+x0];
 const center=(x,y)=>[west+(x+.5)*l.dx,north-(y+.5)*l.dy];
 const elevations=new Map();
 function terrain(x,y){const key=y*cols+x;if(elevations.has(key))return elevations.get(key);
  const p=center(x,y),ex=d.dx*111195*Math.cos(p[1]*DEG),ny=d.dy*111195;
  const east=sampleGrid(d,dem,[p[0]+d.dx,p[1]]),w=sampleGrid(d,dem,[p[0]-d.dx,p[1]]),n=sampleGrid(d,dem,[p[0],p[1]+d.dy]),s=sampleGrid(d,dem,[p[0],p[1]-d.dy]);
  const valid=[east,w,n,s].every(v=>Number.isFinite(v)&&v!==d.nodata);if(!valid)missingTerrain=true;
  const gradient=valid?[(east-w)/(2*ex),(n-s)/(2*ny)]:[0,0];elevations.set(key,gradient);return gradient;
 }
 function behavior(x,y,t){const f=fuelForClass(grid(x,y));if(!f.model){if(f.model===null)missingFuel=true;return null;}
  const bin=Math.floor(t/15),key=`${grid(x,y)}:${bin}`;let entry=beds.get(key);
  if(!entry){const met=meteoAt(weather,bin*15,start),wet=f.wet||0;if(!moistures.has(wet))moistures.set(wet,moistureTimeline(weather,start,horizon,wet));
   const m=moistures.get(wet).values[bin];entry={met,bed:fuelbed(f.model,m,f.scale||1)};beds.set(key,entry);}
  const g=terrain(x,y);return fireBehavior(entry.bed,entry.met.wind_speed_10m,entry.met.wind_direction_10m,...g,f.waf);
 }
 const ox=sx-x0,oy=sy-y0,origin=oy*cols+ox;arrivals[origin]=0;q.push([0,origin]);
 const steps=[[-1,0],[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1]];
 while(q.a.length){const [time,id]=q.pop();if(done[id]||time>arrivals[id]+1e-5)continue;if(time>horizon)break;done[id]=1;records.push(id);
  if(records.length>=maxCells){limited=true;break;}
  const x=id%cols,y=Math.floor(id/cols),a=behavior(x,y,time);
  if(!a?.head)continue;
  for(const [dx,dy]of steps){const nx=x+dx,ny=y+dy;
   if(nx<0||ny<0||nx>=cols||ny>=rows){domainClipped=true;continue;}
   const nid=ny*cols+nx;if(done[nid]||!fuelForClass(grid(nx,ny)).model)continue;
   if(dx&&dy&&(!fuelForClass(grid(x+dx,y)).model||!fuelForClass(grid(x,y+dy)).model))continue; // no diagonal barrier jumping
   const length=Math.hypot(dx*mx,dy*my),bearing=(Math.atan2(dx*mx,-dy*my)/DEG+360)%360;
   let remaining=length,arrival=time,stalled=false;
   // Integrate across 15-minute weather bins rather than traversing a wet hour
   // using an old dry-wind speed. No delayed spontaneous re-ignition is assumed.
   while(remaining>1e-6&&arrival<=horizon){
    const ba=behavior(x,y,arrival),bb=behavior(nx,ny,arrival),ra=ba?directionalRate(ba,bearing):0,rb=bb?directionalRate(bb,bearing):0;
    const rate=ra>0&&rb>0?2/(1/ra+1/rb):0;if(rate<1e-8){stalled=true;break;}
    const until=(Math.floor(arrival/15)+1)*15,dt=Math.min(remaining/rate,until-arrival);remaining-=rate*dt;arrival+=dt;
   }
   if(!stalled&&remaining<=1e-6&&arrival<=horizon&&arrival<arrivals[nid]){arrivals[nid]=arrival;q.push([arrival,nid]);}
  }
 }
 records.sort((a,b)=>a-b);
 const indices=Uint32Array.from(records),times=Float32Array.from(records,i=>arrivals[i]),initial=behavior(ox,oy,0);
 return {...empty,reason:records.length===1?'no-spread':null,indices,arrivals:times,cols,rows,west,north,dx:l.dx,dy:l.dy,cellAreaM2:mx*my,horizon,initialHeadMpm:initial?.head||0,moistureHistoryHours:moistures.get(fuel.wet||0)?.historyHours||0,deadMoisture1h:moistures.get(fuel.wet||0)?.values[0][0],missingTerrain,missingFuel,limited,domainClipped,computedCells:records.length};
}
export function spreadGeometry(result,minutes,color='#f4b766'){
 const polygons=[],segments=[];let count=0;
 if(!result.cols)return {fill:fc([]),border:fc([]),hectares:0,cells:0};
 const active=new Set();let minX=result.cols,minY=result.rows,maxX=-1,maxY=-1;for(let i=0;i<result.indices.length;i++)if(result.arrivals[i]<=minutes){const id=result.indices[i],x=id%result.cols,y=Math.floor(id/result.cols);active.add(id);count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
 const xy=(x,y)=>[result.west+x*result.dx,result.north-y*result.dy];
 for(let y=minY;y<=maxY;y++){
  let start=-1;
  for(let x=minX;x<=maxX+1;x++){
   const id=y*result.cols+x,burn=x<result.cols&&active.has(id);
   if(burn&&start<0)start=x;
   if(!burn&&start>=0){polygons.push([[xy(start,y),xy(x,y),xy(x,y+1),xy(start,y+1),xy(start,y)]]);start=-1;}
   if(!burn)continue;
   if(y===0||!active.has(id-result.cols))segments.push([xy(x,y),xy(x+1,y)]);
   if(x===result.cols-1||!active.has(id+1))segments.push([xy(x+1,y),xy(x+1,y+1)]);
   if(y===result.rows-1||!active.has(id+result.cols))segments.push([xy(x+1,y+1),xy(x,y+1)]);
   if(x===0||!active.has(id-1))segments.push([xy(x,y+1),xy(x,y)]);
  }
 }
 return {fill:fc(polygons.length?[{type:'Feature',properties:{color},geometry:{type:'MultiPolygon',coordinates:polygons}}]:[]),border:fc(segments.length?[{type:'Feature',properties:{color},geometry:{type:'MultiLineString',coordinates:segments}}]:[]),hectares:count*result.cellAreaM2/10000,cells:count};
}
