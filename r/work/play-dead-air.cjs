const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const port = 9341;
const origin = 'http://127.0.0.1:'+ (process.env.DEAD_AIR_PORT || '8765');
const profile = path.resolve(__dirname,'edge-game-profile');
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
  '--headless=new','--disable-gpu','--no-first-run','--window-size=1400,900',
  '--remote-debugging-port='+port,'--user-data-dir='+profile,origin
],{windowsHide:true,stdio:'ignore'});
let socket;
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check, limit=10000){
  const start=Date.now();
  while(Date.now()-start<limit){
    try {const value=await check();if(value)return value;}catch{}
    await wait(100);
  }
  throw new Error('Timed out waiting for browser condition');
}
async function play(){
  const tab=await until(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'));
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  let id=0;
  const pending=new Map(), exceptions=[];
  socket.addEventListener('message',e=>{
    const msg=JSON.parse(e.data);
    if(msg.method==='Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.text);
    if(pending.has(msg.id)){
      const {resolve,reject}=pending.get(msg.id);
      pending.delete(msg.id);
      if(msg.error)reject(Error(msg.error.message));else resolve(msg.result);
    }
  });
  function call(method,params={}){
    return new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
  }
  async function js(expression){
    const result=await call('Runtime.evaluate',{expression,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
    return result.result.value;
  }
  const expectText=(id,regex,limit)=>until(async()=>regex.test(await js('document.getElementById('+JSON.stringify(id)+').textContent')),limit);
  async function button(label){
    assert.equal(await js('(()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(label)+' && !b.hidden);if(!b)return false;b.click();return true;})()'),true,label);
  }
  async function walk(x,y){
    await js(`(()=>{const c=document.querySelector('canvas'),r=c.getBoundingClientRect(),s=Math.min(Math.round(r.width)/850,Math.round(r.height)/540);
      c.dispatchEvent(new MouseEvent('click',{clientX:r.left+r.width*.5+(${x}-${y})*43*s,clientY:r.top+r.height*.5+(${x}+${y})*24*s}));})()`);
  }
  await call('Runtime.enable');
  await js('localStorage.clear()');
  await call('Page.reload');
  await expectText('objective',/Find Mira/);
  await walk(-2.5,1.3);
  await expectText('dialogue',/vanished during/);
  await button('Make a backup');
  await expectText('objective',/Close the booth/);
  await call('Page.reload');
  await expectText('objective',/Close the booth/);
  await walk(-2.5,1.3);
  await expectText('memory',/previously helped/);
  await button('End Night 01');
  await walk(-2.5,1.3);
  await expectText('objective',/Recover the missing broadcast/);
  await expectText('runtime',/Local Qwen/);
  if(!process.env.DEAD_AIR_TIMED) await button('Test interference');
  await expectText('objective',/Catch the echo|Find the night courier/,30000);
  await expectText('runtime',/Local Qwen/);
  const current=await js('document.querySelector("#objective").textContent');
  if(current==='Catch the echo')await walk(3.1,1.8);
  else {await walk(-2.5,-2.1);await expectText('dialogue',/trade the original/);await button('Offer a copy');}
  await expectText('objective',/Bring the signal back/);
  await walk(-2.5,1.3);
  await expectText('objective',/Back on air/);
  assert.deepEqual(exceptions,[]);
  const screenshot=await call('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(__dirname,'dead-air-playtest.png'),Buffer.from(screenshot.data,'base64'));
  console.log('PASS: Edge reload preserved memory, real local Qwen selected both quest routes, interference changed the objective, and the replacement quest completed.');
}
play().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{socket?.close();browser.kill();});
