// Bounded, local acoustic clustering. This is a review aid, not a trained diarization model.
const frequencies=[125,250,500,750,1000,1500,2000,3000,4000,5500,6500];
function bandPower(samples,start,length,frequency,rate){
 const coefficient=2*Math.cos(2*Math.PI*frequency/rate);let q0=0,q1=0,q2=0;
 for(let i=0;i<length;i++){const x=samples[start+i]*(.5-.5*Math.cos(2*Math.PI*i/(length-1)));q0=coefficient*q1-q2+x;q2=q1;q1=q0;}
 return Math.max(1e-12,q1*q1+q2*q2-coefficient*q1*q2);
}
export function acousticFeature(pcm,start,end,rate=16000){
 const length=400,from=Math.max(0,Math.floor(start*rate)),to=Math.min(pcm.length,Math.floor(end*rate));
 if(to-from<length)return null;
 const out=Array(frequencies.length).fill(0);let count=0;
 const step=Math.max(length,Math.floor((to-from-length)/24));
 for(let p=from;p+length<=to;p+=step){
  let energy=0;for(let j=0;j<length;j++)energy+=pcm[p+j]**2;if(energy/length<1e-6)continue;
  const v=frequencies.map(f=>Math.log(bandPower(pcm,p,length,f,rate)));const mean=v.reduce((a,b)=>a+b,0)/v.length;
  v.forEach((n,i)=>out[i]+=n-mean);count++;
 }
 return count?out.map(n=>n/count):null;
}
const distance=(a,b)=>a.reduce((s,n,i)=>s+(n-b[i])**2,0);
export function suggestSpeakers(pcm,cues,count,rate=16000){
 if(!(pcm instanceof Float32Array)||!Number.isInteger(count)||count<2||count>5||!Array.isArray(cues)||cues.length>10000)throw Error("Invalid speaker clustering input.");
 const rows=cues.map(c=>acousticFeature(pcm,c.start,c.end,rate)),valid=rows.filter(Boolean);
 if(valid.length<count)throw Error("Not enough audible cues for the selected speaker count.");
 const centers=[valid[0].slice()];
 while(centers.length<count){let best=valid[0],score=-1;for(const row of valid){const d=Math.min(...centers.map(c=>distance(row,c)));if(d>score){best=row;score=d;}}if(score<1e-8)throw Error("Acoustic features do not separate into the requested speakers.");centers.push(best.slice());}
 for(let iter=0;iter<12;iter++){
  const groups=centers.map(()=>[]);for(const row of valid){const ds=centers.map(c=>distance(row,c));groups[ds.indexOf(Math.min(...ds))].push(row);}
  groups.forEach((g,k)=>{if(g.length)centers[k]=centers[k].map((_,i)=>g.reduce((sum,r)=>sum+r[i],0)/g.length);});
 }
 return rows.map(row=>{if(!row)return {speaker:"",separation:null};const ds=centers.map((c,i)=>({i,d:distance(row,c)})).sort((a,b)=>a.d-b.d);return {speaker:"Speaker "+(ds[0].i+1),separation:Math.round(100*(ds[1].d-ds[0].d)/Math.max(ds[1].d,1e-9))};});
}
