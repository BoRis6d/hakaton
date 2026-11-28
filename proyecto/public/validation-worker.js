import {evaluatePerimeter} from './validation.js';
self.onmessage=({data})=>{try{self.postMessage({result:evaluatePerimeter(data)});}catch(e){self.postMessage({error:e.message});}};
