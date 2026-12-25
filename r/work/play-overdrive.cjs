const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const port = 9342;
const origin = 'http://127.0.0.1:18766';
const profile = path.resolve(__dirname,'edge-overdrive-profile');
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
  '--headless=new','--disable-gpu','--no-first-run','--window-size=1400,900',
  '--remote-debugging-port='+port,'--user-data-dir='+profile,'about:blank'
],{windowsHide:true,stdio:'ignore'});
let socket;
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check, limit=9000){
  const start=Date.now();
  while(Date.now()-start<limit){
    const value=await check();
    if(value)return value;
    await wait(65);
  }
  throw Error('Timed out waiting at '+new Error().stack);
}
async function play(){
  const tab=await until(async()=>{
    try{return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');}catch{return null;}
  });
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  let id=0;
  const pending=new Map(), exceptions=[];
  const html=fs.readFileSync(path.resolve(__dirname,'../outputs/Overdrive.html'),'utf8').replace(
    '  loadLevel();landing();requestAnimationFrame(tick);',
    '  window.readPlaytest=()=>({car,person,boss,rival,silk,parked,state,mode,clock,room,arcade,personalRace}); window.placeDriver=(x,y)=>{person.inCar=false;person.x=x;person.y=y;}; window.placeSilk=(x,y)=>{silk.x=x;silk.y=y;}; window.placeJuno=(x,y)=>{rival.x=x;rival.y=y;}; loadLevel();landing();requestAnimationFrame(tick);'
  );
  socket.addEventListener('message',e=>{
    const msg=JSON.parse(e.data);
    if(msg.method==='Runtime.exceptionThrown')exceptions.push(msg.params.exceptionDetails.text);
    if(msg.method==='Fetch.requestPaused'){
      void call('Fetch.fulfillRequest',{requestId:msg.params.requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],
        body:Buffer.from(html).toString('base64')});
    }
    if(pending.has(msg.id)){
      const {resolve,reject}=pending.get(msg.id);pending.delete(msg.id);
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
  const read=()=>js('window.readPlaytest?.()');
  const expect=async(fn,limit)=>{
    try {return await until(async()=>{const data=await read();return data&&fn(data);},limit);}
    catch(error){
      const d=await read();
      console.error('Browser state at timeout:',JSON.stringify({clock:d?.clock,mode:d?.mode,player:d?.person,rival:d?.rival,silk:d?.silk,circuit:d?.state.circuit,plans:Object.values(d?.state.people||{}).map(p=>p.plan)}));
      throw error;
    }
  };
  async function button(label){
    assert.equal(await js('(()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(label)+' && !b.closest("[hidden]"));if(!b)return false;b.click();return true;})()'),true,label);
  }
  async function key(key,down){
    await js('window.dispatchEvent(new KeyboardEvent('+JSON.stringify(down?'keydown':'keyup')+',{key:'+JSON.stringify(key)+'}))');
  }
  await call('Runtime.enable');await call('Page.enable');
  await call('Fetch.enable',{patterns:[{urlPattern:origin+'/',resourceType:'Document'}]});
  await call('Page.navigate',{url:origin+'/'});
  await expect(()=>true);
  await js('localStorage.clear()');
  await call('Page.reload');
  await wait(350);
  async function fullRace(){
    await button('Hit the street');
    await expect(d=>d.state.circuit.results.length===2,105000);
    const race=await read();
    assert.equal(race.state.circuit.entries.length,2);
    assert.equal(race.state.circuit.entries.filter(e=>e.car==='comet').length,1);
    assert.equal(race.state.circuit.log.filter(line=>line.includes('crossed the finish')).length,2);
    console.log('PASS full unattended race: '+JSON.stringify(race.state.circuit.entries));
  }
  if(process.env.OVERDRIVE_RACE_ONLY==='1'){await fullRace();return;}
  if(process.env.OVERDRIVE_CIRCUIT_ONLY!=='1'){
  await button('Hit the street');
  await expect(d=>d.state.people.juno.plan?.source==='Qwen'&&d.state.people.silk.plan?.source==='Qwen',22000);
  const before=await read();
  await expect(d=>Math.hypot(d.rival.x-before.rival.x,d.rival.y-before.rival.y)>18);
  await expect(d=>Math.hypot(d.silk.x-before.silk.x,d.silk.y-before.silk.y)>18);
  await key('w',true);await key('shift',true);
  await expect(d=>Math.hypot(d.car.vx,d.car.vy)>300);
  assert.ok((await read()).car.boost<100);
  await expect(d=>d.car.x>665);
  await key('w',false);await key('shift',false);await key(' ',true);await key('s',true);
  await expect(d=>Math.hypot(d.car.vx,d.car.vy)<45);
  await key('s',false);await key(' ',false);
  await key('e',true);await key('e',false);
  assert.equal((await read()).person.inCar,false);
  let snapshot=await read();
  if(snapshot.person.x<755){await key('d',true);await expect(d=>d.person.x>763);await key('d',false);}
  if(snapshot.person.x>855){await key('a',true);await expect(d=>d.person.x<837);await key('a',false);}
  await key('w',true);await expect(d=>d.person.y<390);await key('w',false);
  await key('f',true);await key('d',true);
  await expect(d=>d.person.x>1005||d.mode==='menu');
  await key('d',false);
  await expect(d=>d.boss.hp<=0);
  await key('f',false);
  snapshot=await read();
  if(snapshot.mode!=='menu'){
    await key('w',true);await key('d',true);
    await expect(d=>d.mode==='menu');
    await key('w',false);await key('d',false);
  }
  await button('Give Juno the core');
  await expect(d=>d.state.stage==='between');
  await call('Page.reload');await wait(450);
  await expect(d=>d.state.stage==='between'&&d.state.history.includes('shared'));
  await button('Meet Juno');
  await expect(d=>d.state.source==='Qwen'&&['convoy','run'].includes(d.state.job),18000);
  assert.deepEqual(exceptions,[]);
  const screenshot=await call('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(__dirname,'overdrive-playtest.png'),Buffer.from(screenshot.data,'base64'));
  console.log('PASS browser: acceleration and boost, brake, exit car, shoot Warden, award core, reload, get a new mission from local Qwen.');
  }
  await js('localStorage.clear()');
  await call('Page.reload');await wait(450);
  await button('Hit the street');
  const intentions=['reserve','inspect'];
  await expect(d=>d.state.circuit.owner&&['juno','silk'].every(id=>d.state.people[id].plans.some(p=>p.source==='Qwen'&&intentions.includes(p.intent))),45000);
  console.log('PASS unattended contention: both selected Comet acquisition, one reservation won');
  // Set up a witnessed theft at the still-parked Comet, then use the ordinary E handler.
  await js('(()=>{const d=readPlaytest(),p=d.parked.find(car=>car.owner==="comet");placeDriver(p.x,p.y);placeSilk(p.x,p.y+55);placeJuno(p.x,p.y+75);})()');
  await key('e',true);await key('e',false);
  await expect(d=>d.state.circuit.missing&&d.state.people.silk.beliefs.comet?.value==='player');
  await call('Page.reload');await wait(450);
  await expect(d=>d.state.people.juno.memory.some(e=>e.event==='comet_stolen')&&d.state.people.silk.memory.some(e=>e.event==='comet_stolen'));
  await button('Hit the street');
  function adapted(d,id){
    const p=d.state.people[id];
    const theft=p.memory.find(event=>event.event==='comet_stolen');
    return p.plans.find(plan=>plan.source==='Qwen'&&plan.basedOn>=theft.seq&&
      ['backup','report','pursue','tune','enter'].includes(plan.intent));
  }
  await expect(d=>['juno','silk'].every(id=>adapted(d,id)),45000);
  const revised=await read();
  console.log('PASS witnessed theft after reload: Juno',adapted(revised,'juno').intent,'/ Silk',adapted(revised,'silk').intent);
  for(const [id,x,y] of [['garage',1127,765],['shop',1270,831],['club',550,773],['arcade',535,522]]){
    await js(`placeDriver(${x},${y})`);await key('e',true);await key('e',false);
    await expect(d=>d.room?.id===id);
    await key('w',true);await expect(d=>d.room.y< -10);await key('w',false);
    await key('e',true);await key('e',false);
    const data=await read();
    if(id==='garage')assert.equal(data.car.integrity,100);
    if(id==='shop')assert.ok(data.car.tuned);
    if(id==='club')assert.equal(data.personalRace.leg,0);
    if(id==='arcade'){
      assert.equal(data.arcade.active,true);
      const cash=data.state.cash;
      for(let i=0;i<5;i++){
        await js(`(()=>{const c=document.querySelector('canvas'),r=c.getBoundingClientRect(),a=readPlaytest();
          const s=Math.min(c.clientWidth/560,c.clientHeight/330);
          const [x,y]=[[-164,-38],[122,7],[180,-55],[-105,30],[37,-33]][a.arcade.index];
          c.dispatchEvent(new MouseEvent('pointerdown',{button:0,clientX:r.left+r.width/2+(x+Math.sin(a.clock*5)*16)*s,clientY:r.top+r.height/2+(y+Math.cos(a.clock*4)*10)*s}));
        })()`);
      }
      await expect(d=>d.arcade.hits===5&&d.state.cash===cash+25);
      const capture=await call('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(__dirname,'overdrive-arcade-test.png'),Buffer.from(capture.data,'base64'));
    }
    await key('s',true);await expect(d=>d.room.y>77);await key('s',false);
    await key('e',true);await key('e',false);await expect(d=>d.room===null);
  }
  assert.match(await js('document.getElementById("hp").textContent'),/%$/);
  assert.match(await js('document.getElementById("car-hp").textContent'),/%$/);
  assert.deepEqual(exceptions,[]);
  console.log('PASS four walk-in interiors and activities, independent driver/car HP readouts');
  if(process.env.OVERDRIVE_FULL_RACE==='1'){
    await js('localStorage.clear()');
    await call('Page.reload');await wait(450);
    await fullRace();
  }
}
play().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{socket?.close();browser.kill();});
