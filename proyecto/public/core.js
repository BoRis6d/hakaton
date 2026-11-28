export const CENTER = [-64.7296, -21.5355];
export const FIRE_STATION_ORIGIN = [-64.7193969857143, -21.530116757142856];
export const EMPTY = () => ({ type: 'FeatureCollection', features: [] });
export const fc = features => ({ type: 'FeatureCollection', features });
export const point = (coordinates, properties = {}) => ({ type:'Feature', properties, geometry:{type:'Point', coordinates} });
export const line = (coordinates, properties = {}) => ({ type:'Feature', properties, geometry:{type:'LineString', coordinates} });
const rad = x => x * Math.PI / 180;
export function distance(a,b) {
 const dlat=rad(b[1]-a[1]), dlon=rad(b[0]-a[0]);
 const h=Math.sin(dlat/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(dlon/2)**2;
 return 6371008.8*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
}
export function destination(p, meters, bearing) {
 const d=meters/6371008.8,b=rad(bearing),lat=rad(p[1]),lon=rad(p[0]);
 const y=Math.asin(Math.sin(lat)*Math.cos(d)+Math.cos(lat)*Math.sin(d)*Math.cos(b));
 const x=lon+Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(lat),Math.cos(d)-Math.sin(lat)*Math.sin(y));
 return [x*180/Math.PI,y*180/Math.PI];
}
function ringContains(p, ring) {
 let inside=false;
 for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
  const a=ring[i],b=ring[j];
  const cross=(p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]);
  if(Math.abs(cross)<1e-10 && p[0]>=Math.min(a[0],b[0]) && p[0]<=Math.max(a[0],b[0]) && p[1]>=Math.min(a[1],b[1]) && p[1]<=Math.max(a[1],b[1]))return true;
  if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
 }
 return inside;
}
export function inBoundary(p,boundary) {
 return boundary.features.some(f=>{
  const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
  return polys.some(poly=>ringContains(p,poly[0])&&!poly.slice(1).some(h=>ringContains(p,h)));
 });
}
export function csvRows(text) {
 const rows=[]; let row=[],field='',quoted=false;
 for(let i=0;i<text.length;i++) {
  const c=text[i];
  if(c==='"') { if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted; }
  else if(c===','&&!quoted){row.push(field);field='';}
  else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(Boolean))rows.push(row);row=[];field='';}
  else field+=c;
 }
 if(field||row.length){row.push(field);rows.push(row);}
 const headers=rows.shift()?.map(h=>h.replace(/^\uFEFF/,'').trim())||[];
 if(!['latitude','longitude','acq_date','acq_time'].every(h=>headers.includes(h))) throw new Error('CSV FIRMS inválido: faltan latitude, longitude, acq_date o acq_time.');
 return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
}
export function parseFirms(text,boundary, now=Date.now()) {
 const seen=new Set();const features=[];
 for(const r of csvRows(text)) {
  const p=[Number(r.longitude),Number(r.latitude)];
  if(!r.longitude||!r.latitude||!p.every(Number.isFinite)||!inBoundary(p,boundary))continue;
  const time=r.acq_time.padStart(4,'0');
  const observedAt=`${r.acq_date}T${time.slice(0,2)}:${time.slice(2,4)}:00Z`;
  const t=Date.parse(observedAt);if(!Number.isFinite(t)||t>now+3600000)continue;
  const id=[r.satellite||'VIIRS',r.instrument||'VIIRS',r.acq_date,time,...p].join(':');
  if(seen.has(id))continue;seen.add(id);
  features.push(point(p,{id,observedAt,satellite:r.satellite||'VIIRS',confidence:r.confidence||'unknown',frp:Number(r.frp)||0,scan:Number(r.scan)||0.375,track:Number(r.track)||0.375,kind:'satellite'}));
 }
 return fc(features.sort((a,b)=>b.properties.observedAt.localeCompare(a.properties.observedAt)));
}
export function ellipse(center,along,across,bearing,properties={}) {
 const ring=[];
 for(let i=0;i<=64;i++) {
  const a=i/64*2*Math.PI,forward=along*Math.cos(a),side=across*Math.sin(a);
  ring.push(destination(destination(center,Math.abs(forward),bearing+(forward<0?180:0)),Math.abs(side),bearing+(side<0?-90:90)));
 }
 return {type:'Feature',properties,geometry:{type:'Polygon',coordinates:[ring]}};
}
export function projection(focus,windFrom,windSpeed,minutes,rate=5) {
 // Illustrative geometry only. Wind speed is NOT the rate of fire spread.
 if(![windFrom,windSpeed,minutes,rate].every(Number.isFinite)||windSpeed<0||minutes<=0||rate<=0)throw new Error('Parámetros de proyección inválidos');
 const bearing=(windFrom+180)%360, reach=rate*minutes, stretch=1+Math.min(windSpeed,60)/30;
 const halfLength=reach*stretch/2, center=destination(focus,halfLength,bearing);
 return ellipse(center,halfLength+190,reach*0.35+190,bearing,{minutes,rate,bearing,model:'Escenario geométrico experimental; no predicción validada'});
}
export function roadsGeoJSON(data) {
 return fc(data.elements.filter(w=>w.type==='way'&&w.tags?.highway&&w.geometry?.length>1).map(w=>line(w.geometry.map(n=>[n.lon,n.lat]),{...w.tags,id:String(w.id),nodeIds:w.nodes})));
}
class Heap {
 constructor(){this.a=[];}
 push(item){let i=this.a.push(item)-1;while(i){const p=(i-1)>>1;if(this.a[p][0]<=item[0])break;this.a[i]=this.a[p];i=p;}this.a[i]=item;}
 pop(){const top=this.a[0],last=this.a.pop();if(this.a.length){let i=0;while(i*2+1<this.a.length){let c=i*2+1;if(c+1<this.a.length&&this.a[c+1][0]<this.a[c][0])c++;if(last[0]<=this.a[c][0])break;this.a[i]=this.a[c];i=c;}this.a[i]=last;}return top;}
}
export function buildGraph(roads,mode='foot',blocked=new Set()) {
 const nodes=new Map();
 const coordinateNodes=new Map();
 // Preserve OSM topology: two bridge levels must not connect merely by coordinates.
 for(const f of roads.features){if(!f.properties?.nodeIds)continue;f.geometry.coordinates.forEach((p,i)=>coordinateNodes.set(p.map(x=>x.toFixed(7)).join(','),'osm:'+f.properties.nodeIds[i]));}
 const get=(id,p)=>{if(!nodes.has(id))nodes.set(id,{p,edges:[]});return nodes.get(id);};
 for(const f of roads.features) {
  const t=f.properties||{},way=String(t.id),highway=t.highway||'path';
  if(blocked.has(way)||['construction','proposed'].includes(highway)||['no','private'].includes(t.access))continue;
  if(mode==='vehicle'&&(['footway','path','steps','pedestrian','cycleway','bridleway'].includes(highway)||['no','private'].includes(t.motor_vehicle)||t.vehicle==='no'))continue;
  if(mode==='foot'&&(t.foot==='no'||['motorway','motorway_link'].includes(highway)))continue;
  const speed=mode==='foot'?(['steps','path','track'].includes(highway)?3:4):(['track','service','unclassified'].includes(highway)?15:30);
  const rough=['unpaved','gravel','dirt','ground','sand'].includes(t.surface)?1.4:1;
  const coords=f.geometry.coordinates;
  for(let i=1;i<coords.length;i++){
   const a=coords[i-1],b=coords[i];
   const idAt=(p,index)=>t.nodeIds?.[index]!==undefined?'osm:'+t.nodeIds[index]:(coordinateNodes.get(p.map(x=>x.toFixed(7)).join(','))||'coord:'+p.map(x=>x.toFixed(7)).join(','));
   const aid=idAt(a,i-1),bid=idAt(b,i);
   const length=distance(a,b);if(length===0)continue;
   const na=get(aid,a),nb=get(bid,b),edge={length,cost:length/(speed/3.6)*rough,way};
   const one=mode==='vehicle'?(t.oneway==='-1'?-1:(t.oneway==='yes'||t.oneway==='1'||t.junction==='roundabout'?1:0)):0;
   if(one!==-1)na.edges.push({...edge,to:bid});if(one!==1)nb.edges.push({...edge,to:aid});
  }
 }
 return nodes;
}
export function route(graph,origin,target) {
 const straight=distance(origin,target);
 if(!graph.size)return {directOnly:true,directDistance:straight,coordinates:[origin,target],networkCoordinates:[],offroadSegments:[[origin,target]],distance:0,seconds:0,originGap:0,targetGap:straight};
 const nearest=p=>{let best=null,d=Infinity;for(const [id,n] of graph){const v=distance(p,n.p);if(v<d){best=id;d=v;}}return {id:best,d};};
 const start=nearest(origin),end=nearest(target);
 const heap=new Heap(),dist=new Map([[start.id,0]]),prev=new Map();heap.push([0,start.id]);
 while(heap.a.length){const [cost,id]=heap.pop();if(cost!==dist.get(id))continue;if(id===end.id)break;
  for(const e of graph.get(id).edges){const c=cost+e.cost;if(c<(dist.get(e.to)??Infinity)){dist.set(e.to,c);prev.set(e.to,{from:id,edge:e});heap.push([c,e.to]);}}
 }
 if(!dist.has(end.id))return {directOnly:true,directDistance:straight,coordinates:[origin,target],networkCoordinates:[],offroadSegments:[[origin,target]],distance:0,seconds:0,originGap:0,targetGap:straight};
 const path=[graph.get(end.id).p];let id=end.id,length=0;
 while(id!==start.id){const p=prev.get(id);length+=p.edge.length;id=p.from;path.push(graph.get(id).p);}
 const networkCoordinates=path.reverse(),offroadSegments=[];if(start.d>1)offroadSegments.push([origin,graph.get(start.id).p]);if(end.d>1)offroadSegments.push([graph.get(end.id).p,target]);
 return {coordinates:[origin,...networkCoordinates,target],networkCoordinates,distance:length,seconds:dist.get(end.id),originGap:start.d,targetGap:end.d,offroadSegments};
}
