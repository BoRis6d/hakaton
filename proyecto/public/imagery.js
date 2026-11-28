const BASE='/api/imagery';
export const IMAGERY_TILES='imagery://world/{z}/{y}/{x}';

// Ask Esri to return 404 instead of a gray "Map data not yet available" JPEG.
// Missing children are cropped from the nearest available ancestor tile.
export function installImageryProtocol(maplibre,onFallback=()=>{}){
 const cache=new Map();
 const remember=(key,value)=>{cache.delete(key);cache.set(key,value);if(cache.size>384)cache.delete(cache.keys().next().value);return value;};
 async function tile(z,x,y,signal){
  const key=`${z}/${y}/${x}`;
  if(cache.has(key)){const value=await cache.get(key);return remember(key,value);}
  const pending=(async()=>{
   const response=await fetch(`${BASE}/${key}`,{signal});
   if(response.status===404||response.status===204)return null;
   if(!response.ok)throw Error(`Fondo satelital: HTTP ${response.status}`);
   if(!response.headers.get('content-type')?.startsWith('image/'))throw Error('La fuente satelital no devolvió una imagen.');
   return response.arrayBuffer();
  })();remember(key,pending);
  try{return remember(key,await pending);}catch(error){if(cache.get(key)===pending)cache.delete(key);throw error;}
 }
 const handler=async({url},controller)=>{
  const match=/^imagery:\/\/world\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if(!match)throw Error('Dirección de tesela inválida.');
  const [requestedZ,requestedY,requestedX]=match.slice(1).map(Number);
  if(requestedZ>19||requestedX>=2**requestedZ||requestedY>=2**requestedZ)throw Error('Tesela fuera de rango.');
  const signal=controller.signal;
  for(let z=requestedZ;z>=Math.max(0,requestedZ-6);z--){
   signal.throwIfAborted();
   const scale=2**(requestedZ-z),x=Math.floor(requestedX/scale),y=Math.floor(requestedY/scale);
   const bytes=await tile(z,x,y,signal);if(!bytes)continue;
   if(z===requestedZ)return {data:bytes.slice(0)};
   const bitmap=await createImageBitmap(new Blob([bytes]));
   try{
    signal.throwIfAborted();
    const canvas=new OffscreenCanvas(256,256),ctx=canvas.getContext('2d',{alpha:false});
    const w=bitmap.width/scale,h=bitmap.height/scale;
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,(requestedX%scale)*w,(requestedY%scale)*h,w,h,0,0,256,256);
    const data=await(await canvas.convertToBlob({type:'image/jpeg',quality:.9})).arrayBuffer();
    signal.throwIfAborted();onFallback({requestedZoom:requestedZ,availableZoom:z});
    return {data};
   }finally{bitmap.close();}
  }
  throw Error('No hay imagen satelital disponible para este sector.');
 };
 maplibre.addProtocol('imagery',handler);
 return handler;
}
