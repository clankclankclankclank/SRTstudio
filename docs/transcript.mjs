const millis = (seconds) => Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
const pad = (n, w = 2) => String(n).padStart(w, "0");
const textOf = (s) => String(s ?? "").replace(/\s+/gu, " ").trim();

export function stamp(seconds, sep = ".") {
  const ms = millis(seconds);
  return [pad(Math.floor(ms / 3600000)), pad(Math.floor(ms / 60000) % 60),
    pad(Math.floor(ms / 1000) % 60)].join(":") + sep + pad(ms % 1000, 3);
}

export function normalizeCues(chunks, duration) {
  const length = millis(duration);
  if (!length || !Array.isArray(chunks)) return [];
  const cues = [];
  let previousEnd = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i], text = textOf(chunk?.text);
    if (!text) continue;
    const [rawStart, rawEnd] = Array.isArray(chunk?.timestamp) ? chunk.timestamp : [];
    const nextStart = chunks[i + 1]?.timestamp?.[0];
    const start = Math.max(previousEnd, Math.min(length, Number.isFinite(rawStart) ? millis(rawStart) : previousEnd));
    const requestedEnd = Number.isFinite(rawEnd) ? millis(rawEnd) :
      Number.isFinite(nextStart) ? millis(nextStart) : length;
    const end = Math.min(length, Math.max(start + 1, requestedEnd));
    if (end <= start) {
      if (cues.length) cues.at(-1).text += " " + text;
      continue;
    }
    cues.push({ start: start / 1000, end: end / 1000, text });
    previousEnd = end;
  }
  return cues;
}

const escapeCue = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function serialize(cues, format, style) {
  if (format === "json") return JSON.stringify(cues, null, 2) + "\n";
  if (format === "tsv") return "start\tend\ttext\n" + cues.map(c => [c.start, c.end, String(c.text).replace(/[\t\r\n]+/g, " ")].join("\t")).join("\n") + "\n";
  if (format === "ass") return serializeAss(cues, style);
  if (format === "txt") return cues.map((c) => c.text).join("\n") + "\n";
  if (format !== "srt" && format !== "vtt") throw new Error("Unknown subtitle format.");
  const sep = format === "srt" ? "," : ".";
  const blocks = cues.map((cue, i) =>
    (format === "srt" ? (i + 1) + "\n" : "") +
    stamp(cue.start, sep) + " --> " + stamp(cue.end, sep) + "\n" + escapeCue(cue.text)
  );
  return (format === "vtt" ? "WEBVTT\n\n" : "") + blocks.join("\n\n") + "\n\n";
}

export function exportStem(filename) {
  let s = String(filename).replace(/\.[^.]*$/u, "").replace(/[<>:"/\\|?*\x00-\x1f]/gu, "_").trim();
  s = Array.from(s).slice(0, 120).join("").replace(/[. ]+$/u, "");
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(s)) s = "_" + s;
  return s || "subtitles";
}

export function uniqueSrtFiles(results) {
  const used = new Set();
  return results.map(({ name, cues }) => {
    const stem = exportStem(name);
    let id = stem, n = 2;
    while (used.has(id.toLowerCase())) id = stem + " (" + n++ + ")";
    used.add(id.toLowerCase());
    return { name: id + ".srt", text: serialize(cues, "srt") };
  });
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let k = 0; k < 8; k++) i = (i & 1) ? (0xedb88320 ^ (i >>> 1)) : (i >>> 1);
  return i >>> 0;
});
const crc32 = (data) => {
  let crc = 0xffffffff;
  for (const b of data) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

export function makeZip(entries) {
  const enc = new TextEncoder();
  const locals = [], central = [];
  let offset = 0, centralLength = 0;
  for (const { name, text } of entries) {
    const path = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 33, true); // DOS date: 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, path.length, true);
    locals.push(local.buffer, path, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(14, 33, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, path.length, true);
    cd.setUint32(42, offset, true);
    central.push(cd.buffer, path);
    centralLength += 46 + path.length;
    offset += 30 + path.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralLength, true);
  end.setUint32(16, offset, true);
  return new Blob([...locals, ...central, end.buffer], { type: "application/zip" });
}

// ASS uses centiseconds and a fixed 1920x1080 script resolution.
export function serializeAss(cues, style = {}) {
  const fonts = {'system-ui':'Arial',Georgia:'Georgia',monospace:'Courier New'};
  const font = Object.hasOwn(fonts, style.font) ? fonts[style.font] : 'Arial';
  const rawSize = Number(style.size);
  const size = Number.isFinite(rawSize) ? Math.min(80, Math.max(24, Math.round(rawSize * 2))) : 44;
  const alignments = {top:8,center:5,bottom:2};
  const alignment = Object.hasOwn(alignments, style.placement) ? alignments[style.placement] : 2;
  const time = seconds => {
    const n=Math.max(0,Math.round(Number(seconds)*100));
    if(!Number.isFinite(n))throw Error('Invalid cue time');
    return Math.floor(n/360000)+':'+pad(Math.floor(n/6000)%60)+':'+pad(Math.floor(n/100)%60)+'.'+pad(n%100);
  };
  // Neutralize override tags and control sequences without executing user text.
  const safe = s => String(s).replace(/\\/g,'＼').replace(/{/g,'｛').replace(/}/g,'｝').replace(/\r?\n/g,'\\N').replace(/[\x00-\x09\x0b-\x1f]/g,'');
  const header = [
    '[Script Info]','ScriptType: v4.00+','PlayResX: 1920','PlayResY: 1080','WrapStyle: 0','ScaledBorderAndShadow: yes','',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,'+font+','+size+',&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,'+alignment+',96,96,64,1','',
    '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];
  const events=cues.map(c=>{
    if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start)throw Error('Invalid cue time');
    return 'Dialogue: 0,'+time(c.start)+','+time(Math.max(c.end,Math.round(c.start*100)/100+0.01))+',Default,,0,0,0,,'+safe(c.text);
  });
  return [...header,...events].join('\n')+'\n';
}

export function replaceVocabulary(cues,source,replacement){
 const from=String(source).trim(),to=String(replacement).trim();
 if(!from||!to||from.length>200||to.length>200)throw Error('Enter two non-empty terms (max 200 characters).');
 let count=0;
 const next=cues.map(c=>{const parts=c.text.split(from);count+=parts.length-1;return {...c,text:parts.join(to)}});
 return {cues:next,count};
}

export function framecutCaptions(cues,path,clipId,placement="bottom",size="medium"){
 if(typeof path!=="string"||!path.trim()||path.length>4096||typeof clipId!=="string"||!clipId.trim()||clipId.length>256)throw Error("Enter the Framecut project folder and clip ID.");
 if(!["top","middle","bottom"].includes(placement)||!["small","medium","large"].includes(size))throw Error("Invalid caption style.");
 if(!Array.isArray(cues)||!cues.length||cues.length>50000)throw Error("Invalid cue count.");
 const segments=cues.map(c=>{if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start||typeof c.text!=="string"||!c.text.trim()||c.text.length>10000)throw Error("Invalid cue.");return {start:c.start,end:c.end,text:c.text}});
 return {jsonrpc:"2.0",id:1,method:"captions.place",params:{path:path.trim(),clipId:clipId.trim(),segments,placement,size}};
}
export function checkpointItems(items){
 if(!Array.isArray(items)||items.length>32)throw Error("Invalid queue.");
 return items.map(i=>{if(!i.file||typeof i.file.name!=="string"||typeof i.file.size!=="number"||i.file.size<1||i.file.size>150*1024*1024)throw Error("Invalid media file.");
 const cues=Array.isArray(i.cues)?i.cues.map(c=>{if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start||typeof c.text!=="string"||c.text.length>10000)throw Error("Invalid checkpoint cue.");return {start:c.start,end:c.end,text:c.text,...(typeof c.speaker==='string'?{speaker:c.speaker.slice(0,80)}:{}),...(Number.isFinite(c.separation)?{separation:c.separation}:{})}}):undefined;
 if(cues?.length>50000)throw Error("Too many cues.");
 return {file:i.file,key:JSON.stringify([i.file.name,i.file.size,i.file.lastModified]),status:i.status==="done"&&Array.isArray(cues)?"done":"queued",cues:i.status==="done"?cues:undefined,settingsKey:typeof i.settingsKey==="string"?i.settingsKey:undefined};});
}
