let worker,serial=0;const pending=new Map();
export function predictSpread(input){
 if(!worker){worker=new Worker(new URL('./spread-worker.js',import.meta.url),{type:'module'});worker.onmessage=({data})=>{const p=pending.get(data.id);if(!p)return;pending.delete(data.id);data.error?p.reject(Error(data.error)):p.resolve(data.result);};worker.onerror=()=>{for(const p of pending.values())p.reject(Error('No se pudo iniciar el motor de propagación.'));pending.clear();worker.terminate();worker=null;};}
 return new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});worker.postMessage({id,input});});
}
