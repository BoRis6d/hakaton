const cache=new Map();
// Fixed upstream only: this route cannot be used as an arbitrary URL proxy.
export async function imageryTile(path){
 const match=/^\/api\/imagery\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
 if(!match)return new Response('Tesela inválida',{status:400});
 const [z,y,x]=match.slice(1).map(Number);
 if(z>19||x>=2**z||y>=2**z)return new Response('Tesela fuera de rango',{status:400});
 const key=`${z}/${y}/${x}`,old=cache.get(key);
 let tile=old&&old.expires>Date.now()?old:null;
 if(!tile){
  const r=await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${key}?blankTile=false`,{signal:AbortSignal.timeout(15000)});
  if(r.status===404||r.status===204)tile={status:404,bytes:'Sin cobertura',type:'text/plain',expires:Date.now()+300000};
  else{
   if(!r.ok)throw Error(`Fondo satelital: HTTP ${r.status}`);
   const type=r.headers.get('content-type');if(!type?.startsWith('image/'))throw Error('La fuente satelital no devolvió una imagen.');
   tile={status:200,bytes:await r.arrayBuffer(),type,expires:Date.now()+3600000};
  }
 }
 cache.delete(key);cache.set(key,tile);if(cache.size>512)cache.delete(cache.keys().next().value);
 return new Response(tile.bytes,{status:tile.status,headers:{'Content-Type':tile.type,'Cache-Control':tile.status===200?'public, max-age=3600':'public, max-age=300','X-Content-Type-Options':'nosniff'}});
}
