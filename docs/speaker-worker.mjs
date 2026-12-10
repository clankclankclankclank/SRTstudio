import {suggestSpeakers} from './speakers.mjs';
self.onmessage=({data})=>{try{self.postMessage({labels:suggestSpeakers(data.pcm,data.cues,data.count)});}catch(err){self.postMessage({error:err.message});}};
