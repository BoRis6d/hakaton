// Rothermel (1972) / Albini (1976) surface-fire equations, US customary
// units internally. Fuel parameters: USDA Fire Lab Behave, public domain.
// This module does NOT calibrate a land-cover-to-fuel mapping for Bolivia.
export const MODELS={
 1:{name:'FM1 · pasto corto',depth:1,mex:.12,load:[.034,0,0,0,0],savr:[3500,109,30,1500,1500]},
 2:{name:'FM2 · bosque abierto con pasto',depth:1,mex:.15,load:[.092,.046,.023,.023,0],savr:[3000,109,30,1500,1500]},
 3:{name:'FM3 · pasto alto / pajonal',depth:2.5,mex:.25,load:[.138,0,0,0,0],savr:[1500,109,30,1500,1500]},
 5:{name:'FM5 · matorral',depth:2,mex:.20,load:[.046,.023,0,0,.092],savr:[2000,109,30,1500,1500]},
 8:{name:'FM8 · hojarasca compacta',depth:.2,mex:.30,load:[.069,.046,.115,0,0],savr:[2000,109,30,1500,1500]},
 9:{name:'FM9 · hojarasca de frondosas',depth:.2,mex:.25,load:[.134,.019,.007,0,0],savr:[2500,109,30,1500,1500]}
};
export function fuelForClass(code){
 if([1,3].includes(code))return {model:9,waf:.15,label:'Bosque: análogo de hojarasca'};
 if(code===4)return {model:2,waf:.25,label:'Bosque abierto: análogo bosque/pasto'};
 if(code===6)return {model:8,waf:.15,wet:.06,label:'Bosque inundable: humedad adicional supuesta'};
 if([66,77].includes(code))return {model:5,waf:.35,label:'Matorral: análogo de arbusto'};
 if([81,82,11].includes(code))return {model:3,waf:.40,wet:[82,11].includes(code)?.08:0,label:'Pajonal/herbazal: análogo de pasto alto'};
 if(code===13)return {model:1,waf:.40,scale:.35,label:'Formación natural no forestal: combustible escaso supuesto'};
 if([10,12,14,15,18,21,39,40,63,72].includes(code))return {model:1,waf:.40,label:'Herbáceo/agropecuario: análogo de pasto; estado de cultivo desconocido'};
 if([22,23,24,25,26,29,30,31,33,34,61,68,92].includes(code))return {model:0,waf:0,label:code===24?'Urbano: fuego estructural no modelado':[26,31,33].includes(code)?'Agua: barrera superficial':'Superficie sin combustible forestal'};
 return {model:null,waf:0,label:'Sin clasificación de combustible: no se extrapola'};
}
const sum=a=>a.reduce((s,v)=>s+v,0);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function equilibriumMoisture(tempC,rh){
 const h=clamp(rh,0,100),t=tempC*9/5+32;
 const emc=h<10?.03229+.281073*h-.000578*h*t:h<50?2.22749+.160107*h-.01478*t:21.0606+.005565*h*h-.00035*h*t-.483199*h;
 return clamp(emc/100,.01,.4);
}
export function fuelbed(modelId,moistures,scale=1){
 const m=MODELS[modelId];if(!m)return null;
 if(moistures.length!==5||!moistures.every(v=>Number.isFinite(v)&&v>=0))throw Error('Humedades de combustible inválidas');
 const loads=m.load.map(v=>v*scale),s=m.savr,areas=loads.map((w,i)=>w*s[i]/32),area=sum(areas);
 const deadArea=sum(areas.slice(0,3)),liveArea=sum(areas.slice(3));
 const f=areas.map((a,i)=>a/(i<3?deadArea:liveArea||1));
 const sigma=sum(areas.map((a,i)=>a*s[i]))/area,beta=sum(loads)/(m.depth*32),ratio=beta/(3.348*sigma**-.8189);
 const gamma=sigma**1.5/(495+.0594*sigma**1.5)*ratio**(133/sigma**.7913)*Math.exp(133/sigma**.7913*(1-ratio));
 const fineDead=sum(loads.slice(0,3).map((w,i)=>w*Math.exp(-138/s[i]))),fineLive=sum(loads.slice(3).map((w,j)=>w*Math.exp(-500/s[j+3])));
 const fineMoist=sum(loads.slice(0,3).map((w,i)=>w*Math.exp(-138/s[i])*moistures[i]))/(fineDead||1);
 const liveMex=Math.max(m.mex,fineLive?2.9*fineDead/fineLive*(1-fineMoist/m.mex)-.226:m.mex);
 const bucket=sav=>sav>=1200?0:sav>=192?1:sav>=96?2:sav>=48?3:sav>=16?4:5;
 let reaction=0;
 for(const [indices,mex]of [[[0,1,2],m.mex],[[3,4],liveMex]]){
  if(!indices.some(i=>loads[i]))continue;
  const moisture=sum(indices.map(i=>f[i]*moistures[i])),r=moisture/mex;
  const etaM=r>=1?0:1-2.59*r+5.11*r*r-3.52*r*r*r;
  const net=sum(indices.map(i=>loads[i]*(1-.0555)*sum(indices.filter(j=>bucket(s[j])===bucket(s[i])).map(j=>f[j]))));
  reaction+=gamma*net*8000*etaM*Math.min(1,.174*.01**-.19);
 }
 const flux=Math.exp((.792+.681*Math.sqrt(sigma))*(beta+.1))/(192+.2595*sigma);
 const sink=sum(loads)/m.depth*sum(areas.map((a,i)=>a/area*(250+1116*moistures[i])*Math.exp(-138/s[i])));
 return {r0:sink?reaction*flux/sink*.3048:0,reaction,sigma,beta,ratio,C:7.47*Math.exp(-.133*sigma**.55),B:.02526*sigma**.54,E:.715*Math.exp(-.000359*sigma)};
}
export function fireBehavior(bed,windKmh,windFrom,gradientE=0,gradientN=0,waf=.4){
 if(!bed||bed.r0<=0)return {head:0,eccentricity:0,bearing:0};
 const mid=Math.max(0,windKmh)/1.609344*88*waf,wind=bed.C*mid**bed.B*bed.ratio**(-bed.E);
 const slope=Math.hypot(gradientE,gradientN),phiS=5.275*bed.beta**-.3*slope*slope,to=(windFrom+180)*Math.PI/180;
 const e=wind*Math.sin(to)+(slope?phiS*gradientE/slope:0),n=wind*Math.cos(to)+(slope?phiS*gradientN/slope:0);
 let phi=Math.hypot(e,n),effective=phi?((phi*bed.ratio**bed.E)/bed.C)**(1/bed.B):0;
 // Original Rothermel effective-wind limit; it is not an empirical ROS cap.
 effective=Math.min(effective,.9*bed.reaction);phi=bed.C*effective**bed.B*bed.ratio**(-bed.E);
 const mph=effective/88,lb=clamp(.936*Math.exp(.1147*mph)+.461*Math.exp(-.0692*mph)-.397,1,8);
 return {head:bed.r0*(1+phi),eccentricity:Math.sqrt(lb*lb-1)/lb,bearing:(Math.atan2(e,n)*180/Math.PI+360)%360,midflameKmh:mid*.3048*.06};
}
export function directionalRate(behavior,bearing){return behavior.head*(1-behavior.eccentricity)/(1-behavior.eccentricity*Math.cos((bearing-behavior.bearing)*Math.PI/180));}
