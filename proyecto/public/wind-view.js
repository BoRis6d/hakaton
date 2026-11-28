import {inBoundary} from './core.js';
import {interpolateWind} from './analysis.js';
import {viewportClipRings} from './screen-clip.js';

// Cached screen-space illustration, not a smoke/transport model. The animation
// never rebuilds GeoJSON, reads terrain pixels or asks MapLibre to repaint.
export class WindFieldView {
 constructor(map,boundary){
  Object.assign(this,{map,boundary,enabled:false,particles:[],seeds:[],revision:0,frame:null,buildFrame:null});
  this.stats={frames:0,builds:0,drawMs:0,arrowCount:0,terrainReads:0};
  // This functional visualization has its own explicit play/pause control.
  // Do not silently leave it static when Windows disables UI animations.
  this.animationEnabled=true;
  this.canvases=['wind-arrows-canvas','wind-trails-canvas'].map(className=>{
   const canvas=document.createElement('canvas');canvas.className=`wind-canvas ${className}`;
   canvas.setAttribute('aria-hidden','true');canvas.hidden=true;map.getCanvasContainer().append(canvas);return canvas;
  });
  [this.arrowsCanvas,this.canvas]=this.canvases;this.ctx=this.canvas.getContext('2d');
  this.onMoveStart=()=>{this.terrainLoaded=false;this.cancelBuild();this.stop();this.clear();};
  this.onView=()=>this.scheduleRefresh();
  this.onTerrain=()=>{this.terrainLoaded=false;this.scheduleRefresh();};
  this.onTerrainData=e=>{
   if(e.sourceId==='terrain-dem'&&e.isSourceLoaded&&!this.terrainLoaded){this.terrainLoaded=true;this.scheduleRefresh(180);}
  };
  this.onVisibility=()=>{if(document.hidden){this.cancelBuild();this.stop();}else this.scheduleRefresh();};
  map.on('movestart',this.onMoveStart);map.on('moveend',this.onView);map.on('resize',this.onView);
  map.on('terrain',this.onTerrain);map.on('sourcedata',this.onTerrainData);
  document.addEventListener('visibilitychange',this.onVisibility);
  map.on('remove',()=>this.destroy());
 }
 setEnabled(enabled){
  this.enabled=enabled;this.canvases.forEach(c=>c.hidden=!enabled);
  if(enabled)this.scheduleRefresh(0);else{this.cancelBuild();this.stop();this.particles=[];this.clear();}
 }
 setField(field){this.field=field;this.scheduleRefresh(0);}
 setAnimationEnabled(enabled){
  this.animationEnabled=enabled;
  if(enabled)this.animate();else this.stop();
 }
 scheduleRefresh(delay=60){
  clearTimeout(this.refreshTimer);
  if(!this.enabled||!this.field?.features?.length||document.hidden||this.destroyed)return;
  this.refreshTimer=setTimeout(()=>{if(!this.map.isMoving())this.refreshView();},delay);
 }
 cancelBuild(){++this.revision;clearTimeout(this.refreshTimer);if(this.buildFrame)cancelAnimationFrame(this.buildFrame);this.buildFrame=null;}
 clear(){for(const c of this.canvases)c.getContext('2d').clearRect(0,0,c.width,c.height);}
 refreshView(){
  if(!this.enabled||!this.field?.features?.length||document.hidden||this.map.isMoving())return;
  this.cancelBuild();this.stop();const revision=this.revision;
  const {clientWidth:width,clientHeight:height}=this.map.getContainer();if(!width||!height)return;
  this.width=width;this.height=height;this.dpr=Math.min(devicePixelRatio||1,1.5);
  for(const c of this.canvases){c.width=Math.round(width*this.dpr);c.height=Math.round(height*this.dpr);c.style.width=width+'px';c.style.height=height+'px';}
  this.grid=null;this.particles=[];this.seeds=[];
  const terrain=Boolean(this.map.getTerrain()),n=terrain?4:5,anchors=new Array(n*n);let cursor=0;
  // unproject() on terrain reads GPU pixels: at most 16 anchors, one per frame,
  // after camera changes. Intermediate field cells use visual interpolation.
  const build=()=>{
   if(revision!==this.revision||!this.enabled||document.hidden)return;
   const began=performance.now();
   do{
    const x=(cursor%n)*(width-1)/(n-1),y=Math.floor(cursor/n)*(height-1)/(n-1);
    const p=this.map.unproject([x,y]);anchors[cursor]=Number.isFinite(p.lng)&&Number.isFinite(p.lat)?[p.lng,p.lat]:null;
    if(terrain)this.stats.terrainReads++;cursor++;
   }while(cursor<anchors.length&&!terrain&&performance.now()-began<5);
   if(cursor<anchors.length){this.buildFrame=requestAnimationFrame(build);return;}
   this.buildFrame=null;this.finishField(anchors,n,terrain,revision);
  };this.buildFrame=requestAnimationFrame(build);
 }
 makeClip(anchors,n){
  const path=new Path2D();
  for(const ring of viewportClipRings(this.boundary,anchors,n,this.width,this.height)){
   path.moveTo(...ring[0]);for(let i=1;i<ring.length;i++)path.lineTo(...ring[i]);path.closePath();
  }return path;
 }
 finishField(anchors,n,terrain,revision){
  if(revision!==this.revision)return;
  this.clip=this.makeClip(anchors,n);
  const step=64,cols=Math.ceil(this.width/step),rows=Math.ceil(this.height/step);
  const grid={step,cols,rows,vx:new Float32Array(cols*rows),vy:new Float32Array(cols*rows),valid:new Uint8Array(cols*rows)};
  const bearing=this.map.getBearing(),pitch=Math.max(.22,Math.cos(this.map.getPitch()*Math.PI/180));
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
   const sx=Math.min(this.width-1,(x+.5)*step),sy=Math.min(this.height-1,(y+.5)*step);
   const gx=sx/(this.width-1)*(n-1),gy=sy/(this.height-1)*(n-1),ix=Math.min(n-2,Math.floor(gx)),iy=Math.min(n-2,Math.floor(gy)),tx=gx-ix,ty=gy-iy;
   const corners=[anchors[iy*n+ix],anchors[iy*n+ix+1],anchors[(iy+1)*n+ix],anchors[(iy+1)*n+ix+1]];
   if(corners.some(p=>!p))continue;
   const weights=[(1-tx)*(1-ty),tx*(1-ty),(1-tx)*ty,tx*ty];
   const p=[0,1].map(axis=>corners.reduce((sum,p,i)=>sum+p[axis]*weights[i],0));
   if(!inBoundary(p,this.boundary))continue;
   const wind=interpolateWind(p,this.field.features);if(!wind||wind.speed<.1)continue;
   const angle=(wind.bearing-bearing)*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle)*pitch;
   const speed=22+Math.min(wind.speed,60)*1.1,factor=speed/Math.hypot(dx,dy),id=y*cols+x;
   grid.vx[id]=dx*factor;grid.vy[id]=dy*factor;grid.valid[id]=1;this.seeds.push([sx,sy]);
  }
  this.grid=grid;this.stats.builds++;this.drawArrows();
  const limit=this.width<600?110:terrain?150:230;
  this.particles=Array.from({length:Math.min(limit,this.seeds.length*2)},()=>this.seedParticle()).filter(Boolean);
  for(const p of this.particles){const v=this.sample(p.x,p.y);p.history=Array.from({length:25},(_,i)=>{const ago=.65*(1-i/24);return {x:p.x-v.vx*ago,y:p.y-v.vy*ago,t:p.age-ago};});}
  this.draw();this.animate();
 }
 sample(x,y){
  const g=this.grid;if(!g||x<0||y<0||x>=this.width||y>=this.height)return null;
  const gx=x/g.step-.5,gy=y/g.step-.5,ix=Math.floor(gx),iy=Math.floor(gy),tx=gx-ix,ty=gy-iy;
  let vx=0,vy=0,total=0;
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
   const cx=ix+i,cy=iy+j;if(cx<0||cy<0||cx>=g.cols||cy>=g.rows)continue;
   const id=cy*g.cols+cx;if(!g.valid[id])continue;const w=(i?tx:1-tx)*(j?ty:1-ty);vx+=g.vx[id]*w;vy+=g.vy[id]*w;total+=w;
  }
  return total?{vx:vx/total,vy:vy/total}:null;
 }
 seedParticle(){
  if(!this.seeds.length)return null;
  for(let i=0;i<5;i++){
   const seed=this.seeds[Math.floor(Math.random()*this.seeds.length)],x=seed[0]+(Math.random()-.5)*50,y=seed[1]+(Math.random()-.5)*50;
   if(this.sample(x,y)){const age=Math.random()*3;return {x,y,px:x,py:y,age,life:4+Math.random()*3,history:[{x,y,t:age}]};}
  }return null;
 }
 advance(dt){
  for(let i=0;i<this.particles.length;i++){
   const p=this.particles[i],v=p&&this.sample(p.x,p.y);
   if(!v||p.age>p.life){this.particles[i]=this.seedParticle();continue;}
   p.px=p.x;p.py=p.y;p.x+=v.vx*dt;p.y+=v.vy*dt;p.age+=dt;
   if(p.age-p.history.at(-1).t>=.025)p.history.push({x:p.x,y:p.y,t:p.age});
   while(p.history.length>1&&p.history[0].t<p.age-.65)p.history.shift();
  }
 }
 draw(){
  // Finite trails avoid residual alpha accumulating into long ghost streaks.
  const ctx=this.ctx;ctx.clearRect(0,0,this.canvas.width,this.canvas.height);ctx.save();ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
  ctx.clip(this.clip,'evenodd');ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();
  for(const p of this.particles)if(p?.history.length>1){ctx.moveTo(p.history[0].x,p.history[0].y);for(let i=1;i<p.history.length;i++)ctx.lineTo(p.history[i].x,p.history[i].y);ctx.lineTo(p.x,p.y);}
  ctx.strokeStyle='rgba(7,31,39,.3)';ctx.lineWidth=3;ctx.stroke();ctx.lineWidth=1.4;
  const colors=['rgba(82,193,204,.08)','rgba(91,207,209,.18)','rgba(105,224,212,.34)','rgba(132,240,216,.53)','rgba(164,248,225,.73)','rgba(221,255,241,.96)'];
  for(let band=0;band<colors.length;band++){
   ctx.beginPath();for(const p of this.particles)if(p){
    for(let i=1;i<p.history.length;i++){const a=p.history[i-1],b=p.history[i],bucket=Math.min(5,Math.max(0,Math.floor((1-(p.age-b.t)/.65)*6)));
     if(bucket===band){ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);}
    }
    if(band===5){const last=p.history.at(-1);ctx.moveTo(last.x,last.y);ctx.lineTo(p.x,p.y);}
   }ctx.strokeStyle=colors[band];ctx.stroke();
  }ctx.restore();
 }
 drawArrows(){
  const ctx=this.arrowsCanvas.getContext('2d');ctx.save();ctx.setTransform(this.dpr,0,0,this.dpr,0,0);ctx.clip(this.clip,'evenodd');ctx.beginPath();let count=0;
  for(let y=64;y<this.height;y+=128)for(let x=64;x<this.width;x+=128){
   const v=this.sample(x,y);if(!v)continue;const angle=Math.atan2(v.vy,v.vx),dx=Math.cos(angle),dy=Math.sin(angle);
   const tip=[x+7*dx,y+7*dy],tail=[x-7*dx,y-7*dy];ctx.moveTo(...tail);ctx.lineTo(...tip);
   ctx.moveTo(tip[0]-5*dx+3*dy,tip[1]-5*dy-3*dx);ctx.lineTo(...tip);ctx.lineTo(tip[0]-5*dx-3*dy,tip[1]-5*dy+3*dx);count++;
  }
  ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#112b2bcc';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#c4f5e4b8';ctx.lineWidth=1.3;ctx.stroke();ctx.restore();this.stats.arrowCount=count;
 }
 animate(){
  if(this.frame||!this.enabled||!this.animationEnabled||document.hidden||!this.particles.length)return;
  let last=performance.now();
  const tick=now=>{
   if(!this.enabled||!this.animationEnabled||document.hidden||this.destroyed){this.frame=null;return;}
   const dt=Math.min(.065,Math.max(0,(now-last)/1000));last=now;const began=performance.now();
   this.advance(dt);this.draw();this.stats.frames++;this.stats.drawMs=this.stats.drawMs*.9+(performance.now()-began)*.1;
   this.frame=requestAnimationFrame(tick);
  };this.frame=requestAnimationFrame(tick);
 }
 stop(){if(this.frame)cancelAnimationFrame(this.frame);this.frame=null;}
 destroy(){
  this.destroyed=true;this.cancelBuild();this.stop();this.canvases.forEach(c=>c.remove());
  document.removeEventListener('visibilitychange',this.onVisibility);
  this.map.off('movestart',this.onMoveStart);this.map.off('moveend',this.onView);this.map.off('resize',this.onView);
  this.map.off('terrain',this.onTerrain);this.map.off('sourcedata',this.onTerrainData);
 }
}
