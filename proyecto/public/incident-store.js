let opening;
function open(){return opening??=new Promise((resolve,reject)=>{const r=indexedDB.open('georescate-workspace',1);r.onupgradeneeded=()=>{r.result.createObjectStore('incidents',{keyPath:'id'});r.result.createObjectStore('state');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>{opening=null;reject(r.error);};r.onblocked=()=>reject(Error('Cierra otras pestañas de GeoRescate para abrir el archivo local.'));});}
async function transact(store,mode,action){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),request=action(tx.objectStore(store));let value;request.onsuccess=()=>value=request.result;tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('No se guardaron los cambios.'));});}
export const incidentStore={
 list:()=>transact('incidents','readonly',s=>s.getAll()),
 get:id=>transact('incidents','readonly',s=>s.get(id)),
 put:record=>transact('incidents','readwrite',s=>s.put(record)),
 remove:id=>transact('incidents','readwrite',s=>s.delete(id)),
 session:()=>transact('state','readonly',s=>s.get('session')),
 saveSession:session=>transact('state','readwrite',s=>s.put(session,'session'))
};
