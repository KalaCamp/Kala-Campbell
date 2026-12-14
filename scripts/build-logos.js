const fs=require("fs"),path=require("path");
global.window={};require(path.join(__dirname,'../app/data.js'));const D=window.AI_MAP;
// Usage: npm pack simple-icons @lobehub/icons-static-svg, extract each, then
// node scripts/build-logos.js <lobehub-package-dir> <simple-icons-package-dir>
const LB=process.argv[2]+'/icons/';
const SI=process.argv[3]+'/';
const siData=JSON.parse(fs.readFileSync(SI+'data/simple-icons.json'));
const siList=Array.isArray(siData)?siData:siData.icons;
const norm=s=>s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g,'');
const siBySlug=Object.create(null),siByTitle=Object.create(null);
for(const i of siList){const slug=i.slug||norm(i.title);siBySlug[slug]=i;siByTitle[norm(i.title)]=i;}
const lb=new Set(fs.readdirSync(LB).map(f=>f.replace('.svg','')));
const OV=JSON.parse(fs.readFileSync(path.join(__dirname,'logo-overrides.json')));
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'');
const out=path.join(__dirname,'../app/logos/')+'/';fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out);
const map={},miss=[];
function lum(h){const n=parseInt(h,16);const r=n>>16,g=n>>8&255,b=n&255;return (0.299*r+0.587*g+0.114*b)/255}
for(const [cat,list] of Object.entries(D.tools)) for(const [name,domain] of list){
  const id=cat+':'+slug(name);
  const keys=[];const o=(id in OV)?OV[id]:OV[name];
  if(o===null){miss.push(id+' (skip)');continue}
  if(o) keys.push(...[].concat(o));
  const base=domain.split('.').slice(-2,-1)[0];
  keys.push('lb:'+norm(name),'si:'+norm(name),'lb:'+norm(base),'si:'+norm(base),'lb:'+norm(name.split(/[\s(]/)[0]),'si:'+norm(name.split(/[\s(]/)[0]));
  let file=null;
  for(const k of keys){const [src,key]=k.split(':');
    if(src==='lb'){const f=lb.has(key+'-color')?key+'-color':lb.has(key)?key:null;
      if(f){file=out+'lb-'+f+'.svg';fs.copyFileSync(LB+f+'.svg',file);break}}
    else{const i=siBySlug[key]||siByTitle[key];if(i){const s=i.slug||norm(i.title);let svg=fs.readFileSync(SI+'icons/'+s+'.svg','utf8');
      const hex=lum(i.hex)>0.85?'111111':i.hex;svg=svg.replace('<svg ','<svg fill="#'+hex+'" ');file=out+'si-'+s+'.svg';fs.writeFileSync(file,svg);break}}
  }
  if(file) map[id]='logos/'+path.basename(file); else miss.push(id);
}
fs.writeFileSync(path.join(__dirname,'../app/logos.js'),'// Generated: maps tool id -> bundled logo file (from simple-icons, CC0, and @lobehub/icons, MIT).\nwindow.AI_LOGOS = '+JSON.stringify(map,null,0).replace(/,"/g,',\n"')+';\n');
console.log('matched',Object.keys(map).length,'missing',miss.length);console.log(miss.join(' '));
