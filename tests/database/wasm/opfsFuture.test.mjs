// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 由 opfsBrowser.test.mjs 注册；复用同一受控资产与浏览器入口。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import test from 'node:test';
import { withAuthorizationBrowser } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { requiredPath, withAssets, runWorker, startLiveWorkers, callLiveWorker, terminateLiveWorkers, queryText } from './opfsBrowserSupport.mjs';

test('冷 Worker 拒绝未初始化的 open', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'cold-open-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('cold-open',async({page,report})=>{
  await page.goto(origin);
  report.cold=await page.evaluate(()=>new Promise((resolveResult,reject)=>{
   const worker=new Worker('/opfsWorker.mjs',{type:'module'});
   const timer=setTimeout(()=>{worker.terminate();reject(new Error('冷 open 超时'));},10000);
   worker.onmessage=({data})=>{clearTimeout(timer);worker.terminate();resolveResult(data);};
   worker.onerror=(event)=>{clearTimeout(timer);worker.terminate();reject(new Error(event.message));};
   worker.postMessage({action:'live-open',path:'/cold-must-not-open.sqlite3',timeoutMs:50});
  }));
  assert.equal(report.cold.ok,false);assert.equal(report.cold.ready,false);
  assert.match(report.cold.error.message,/尚未初始化/);
 },{evidenceRoot}));
});

test('只读 future 的排队截止不依赖 UNKNOWN 编码', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'read-deadline-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('read-deadline',async({page,report})=>{
  const path='/read-deadline-'+randomUUID()+'.sqlite3';let opened=false;
  try {
   await page.goto(origin);await startLiveWorkers(page,['reader']);
   const call=(action,input)=>callLiveWorker(page,'reader',action,input);
   report.open=await call('live-open',{path,timeoutMs:500});assert.equal(report.open.ok,true,JSON.stringify(report.open));opened=true;
   for(const kind of ['query','info']) {
    report[kind]=await call('live-queued-read-timeout',{kind,blockMs:600});
    assert.equal(report[kind].ok,true,JSON.stringify(report[kind]));
    assert.equal(report[kind].result.state,2);assert.equal(report[kind].result.takeStatus,-8);
    const until=Date.now()+5000;do{report.drain=await call('live-drain-check');if(!report.drain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,10));}while(Date.now()<until);
    assert.equal(report.drain.result.pending,false);
   }
   report.infoAfter=await call('live-info');assert.equal(report.infoAfter.ok,true,JSON.stringify(report.infoAfter));
   report.close=await call('live-close');assert.equal(report.close.ok,true);opened=false;
  } finally {if(opened)await callLiveWorker(page,'reader','live-close').catch(()=>{});await terminateLiveWorkers(page);}
 },{evidenceRoot}));
});

test('同实例 open 的真实 xRead 挂起时另一 Session 拒绝重入销毁', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'open-reentry-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('open-reentry',async({page,report})=>{
  const path='/open-reentry-'+randomUUID()+'.sqlite3';let opened=false;
  try {
   await page.goto(origin);await startLiveWorkers(page,['worker']);
   const call=(action,input)=>callLiveWorker(page,'worker',action,input);
   report.open=await call('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.open.ok,true,JSON.stringify(report.open));opened=true;
   report.schema=await call('live-schema',{captureTiming:true});assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   await page.evaluate(()=>{const worker=window.databaseTestWorkers.get('worker');window.openReentryEvents=[];
    worker.onmessage=({data})=>{window.openReentryEvents.push(data);if(data.phase==='real-read-held')worker.postMessage({action:'live-session-dispose-probe'});};
    worker.postMessage({action:'live-second-open',holdReadMs:1200});});
   await page.waitForFunction(()=>window.openReentryEvents.some(x=>x.result?.opened)&&window.openReentryEvents.some(x=>typeof x.result?.status==='number'),null,{timeout:15000});
   report.events=await page.evaluate(()=>window.openReentryEvents);
   assert.ok(report.events.some(x=>x.phase==='real-read-held'));
   const probe=report.events.find(x=>typeof x.result?.status==='number');
   assert.equal(probe.result.status,-7);assert.equal(probe.result.sessionPresent,true,'BUSY 后原 Session 必须保留');
   assert.equal(report.events.find(x=>x.result?.opened).ok,true);
   const until=Date.now()+10000;do{report.drain=await call('live-drain-check');if(!report.drain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<until);
   assert.equal(report.drain.result.pending,false);
   report.secondClose=await call('live-session-dispose-probe',{target:'second'});assert.equal(report.secondClose.result.status,0);assert.equal(report.secondClose.result.sessionPresent,true);
   report.originalRead=await call('live-query',{id:999});assert.equal(report.originalRead.ok,true,JSON.stringify(report.originalRead));assert.deepEqual(queryText(report.originalRead),[]);
   report.close=await call('live-close');assert.equal(report.close.ok,true);opened=false;
   report.cleanup=await page.evaluate(async(name)=>{await(await navigator.storage.getDirectory()).removeEntry(name);return true;},path.slice(1));assert.equal(report.cleanup,true);
  } finally {try{report.events=await page.evaluate(()=>window.openReentryEvents?.slice()??[]);}catch(error){report.eventsError=error.message;}if(opened)await callLiveWorker(page,'worker','live-close').catch(()=>{});await terminateLiveWorkers(page);}
 },{evidenceRoot}));
});

test('open 超时保留终态并在排空后处理迟到资源', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'open-cleanup-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('open-cleanup',async({page,report})=>{
  const path='/open-cleanup-'+randomUUID()+'.sqlite3';
  try {
   await page.goto(origin);await startLiveWorkers(page,['normal','failure']);
   for(const [name,failCleanup] of [['normal',false],['failure',true]]) {
    const call=(action,input)=>callLiveWorker(page,name,action,input);
    report[name]={};
    report[name].open=await call('live-open',{path,timeoutMs:500,holdOwnedMs:1500,failCleanup,captureTiming:true});
    assert.equal(report[name].open.ok,false,JSON.stringify(report[name].open));
    assert.equal(report[name].open.error.code,-8,'finally 不得覆盖 TIMEOUT');
    report[name].reopenPending=await call('live-open',{path,skipInit:true,timeoutMs:500});assert.equal(report[name].reopenPending.error.code,-7);
    report[name].closePending=await call('live-close');assert.equal(report[name].closePending.error.code,-7);
    const until=Date.now()+10000;do{report[name].drain=await call('live-drain-check');if(!report[name].drain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<until);
    assert.equal(report[name].drain.result.pending,false);
    assert.ok(report[name].drain.result.ownedAt,'必须观察实际成功返回的资源');
    if(failCleanup) {
     assert.notEqual(report[name].drain.result.cleanupStatus,0,'失败对象须留给宿主诊断');
     report[name].close=await call('live-close');assert.equal(report[name].close.ok,false);
    } else {
     assert.equal(report[name].drain.result.cleanupStatus,0);
     report[name].reopen=await call('live-open',{path,skipInit:true,readOnly:true,timeoutMs:5000});assert.equal(report[name].reopen.ok,true,JSON.stringify(report[name].reopen));
     report[name].info=await call('live-info');assert.equal(report[name].info.result.effectiveLimits.timeoutMs,5000);
     report[name].close=await call('live-close');assert.equal(report[name].close.ok,true);
    }
   }
  } finally {await terminateLiveWorkers(page);}
 },{evidenceRoot}));
});

test('真实写后 deadline 先胜且迟到物理结果不翻转 UNKNOWN', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'late-write-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('late-write',async({page,report})=>{
  const path='/late-write-'+randomUUID()+'.sqlite3';let opened=false;
  try {
   await page.goto(origin);await startLiveWorkers(page,['writer','reader']);
   const W=(action,input)=>callLiveWorker(page,'writer',action,input),R=(action,input)=>callLiveWorker(page,'reader',action,input);
   report.setupOpen=await W('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.setupOpen.ok,true,JSON.stringify(report.setupOpen));opened=true;
   report.schema=await W('live-schema',{captureTiming:true});assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   assert.equal(report.schema.result.outcome,1);assert.equal(report.schema.result.commitState,2);
   const setupUntil=Date.now()+10000;do{report.setupDrain=await W('live-drain-check');if(!report.setupDrain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<setupUntil);assert.equal(report.setupDrain.result.pending,false);
   report.setupDispose=await W('live-session-dispose-probe');assert.equal(report.setupDispose.result.status,0);
   report.open=await W('live-open',{path,skipInit:true,timeoutMs:500,captureTiming:true});assert.equal(report.open.ok,true,JSON.stringify(report.open));
   report.info=await W('live-info');assert.equal(report.info.result.effectiveLimits.timeoutMs,500);
   await page.evaluate(()=>{const worker=window.databaseTestWorkers.get('writer');window.lateWriteEvents=[];worker.onmessage=({data})=>window.lateWriteEvents.push(data);worker.postMessage({action:'live-start-pending',id:83,value:'late-write',holdSyncMs:1800,captureTiming:true,observeLate:true});});
   await page.waitForFunction(()=>window.lateWriteEvents.some(x=>x.phase==='terminal-before-drain')&&window.lateWriteEvents.some(x=>x.phase==='terminal-after-drain')&&window.lateWriteEvents.some(x=>typeof x.ok==='boolean'),null,{timeout:15000});
   report.events=await page.evaluate(()=>window.lateWriteEvents.slice());
   const sync=report.events.find(x=>x.phase==='main-sync-delayed'),terminal=report.events.find(x=>typeof x.ok==='boolean');
   assert.equal(sync.rc,0);assert.ok(sync.writes>0,'必须先发生主数据库真实写入');
   assert.equal(terminal.ok,true,JSON.stringify(terminal));assert.equal(terminal.result.result.outcome,2);assert.equal(terminal.result.result.commitState,3);
   const early=report.events.find(x=>x.phase==='terminal-before-drain'),late=report.events.find(x=>x.phase==='terminal-after-drain');
   assert.equal(early.result.outcome,2);assert.equal(early.result.commitState,3);assert.equal(late.state,4);assert.equal(late.lateTakeStatus,-7);
   const until=Date.now()+10000;do{report.drain=await W('live-drain-check');if(!report.drain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<until);
   assert.equal(report.drain.result.pending,false);assert.equal(report.drain.result.cleanupStatus,0);
   report.close=await W('live-close');assert.equal(report.close.ok,true);opened=false;
   report.readerOpen=await R('live-open',{path,readOnly:true,timeoutMs:5000});assert.equal(report.readerOpen.ok,true,JSON.stringify(report.readerOpen));
   report.readback=await R('live-query',{id:83});const rows=queryText(report.readback);assert.ok(rows.length<=1);if(rows.length)assert.equal(rows[0],'late-write');
   report.readerClose=await R('live-close');assert.equal(report.readerClose.ok,true);
  } finally {try{report.events=await page.evaluate(()=>window.lateWriteEvents?.slice()??[]);}catch(error){report.eventsError=error.message;}if(opened)await callLiveWorker(page,'writer','live-close').catch(()=>{});await terminateLiveWorkers(page);}
 },{evidenceRoot}));
});

test('无锁预热写入在截止前确认后通知延迟', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'ack-warm-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('ack-warm',async({page,report})=>{
  const path='/ack-warm-'+randomUUID()+'.sqlite3';let opened=false;
  try {
   await page.goto(origin);await startLiveWorkers(page,['writer']);const call=(action,input)=>callLiveWorker(page,'writer',action,input);
   report.open=await call('live-open',{path,timeoutMs:500});assert.equal(report.open.ok,true,JSON.stringify(report.open));opened=true;
   report.schema=await call('live-schema');assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   report.warm=await call('live-write',{id:90,value:'warm'});assert.equal(report.warm.ok,true,JSON.stringify(report.warm));
   await page.evaluate(()=>{const worker=window.databaseTestWorkers.get('writer');window.ackWarmEvents=[];worker.onmessage=({data})=>window.ackWarmEvents.push({...data,pageReceivedAt:performance.timeOrigin+performance.now()});worker.postMessage({action:'live-start-pending',id:91,value:'ack-warm',holdAfterAckMs:1500,delayExecutorReply:true,captureTiming:true});});
   await page.waitForFunction(()=>window.ackWarmEvents.some(x=>typeof x.ok==='boolean'),null,{timeout:10000});
   report.events=await page.evaluate(()=>window.ackWarmEvents);const terminal=report.events.find(x=>typeof x.ok==='boolean');
   assert.equal(terminal.ok,true,JSON.stringify(terminal));assert.equal(terminal.result.result.outcome,1);assert.equal(terminal.result.result.commitState,2);
   assert.ok(Number.isFinite(terminal.result.confirmation?.observedAt)&&Number.isFinite(terminal.result.confirmation?.deadlineAt)&&terminal.result.confirmation.observedAt<terminal.result.confirmation.deadlineAt,'Core 回执须先于截止');
   assert.ok(Number.isFinite(terminal.result.confirmation.beforeCallbackAt)&&Number.isFinite(terminal.result.confirmation.afterCallbackAt)&&terminal.result.confirmation.beforeCallbackAt<=terminal.result.confirmation.afterCallbackAt,'确认回调计时须完整');
   assert.ok(Number.isFinite(terminal.result.ackAt)&&Number.isFinite(terminal.timing.receiptAt)&&terminal.result.ackAt>=terminal.timing.receiptAt&&terminal.result.ackAt-terminal.timing.receiptAt<500,'必须实际在截止前确认');
   assert.ok(Number.isFinite(terminal.timing.preparedAt)&&terminal.timing.preparedAt>=terminal.timing.receiptAt&&terminal.timing.preparedAt-terminal.timing.receiptAt<500,'必须在截止前完成 wire');
   assert.ok(terminal.pageReceivedAt-terminal.timing.receiptAt>500,'页面通知必须晚于截止');
   const until=Date.now()+10000;do{report.drain=await call('live-drain-check');if(!report.drain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<until);assert.equal(report.drain.result.pending,false);
   report.readback=await call('live-query',{id:91});assert.deepEqual(queryText(report.readback),['ack-warm']);
   report.close=await call('live-close');assert.equal(report.close.ok,true);opened=false;
  } finally {if(opened)await callLiveWorker(page,'writer','live-close').catch(()=>{});await terminateLiveWorkers(page);}
 },{evidenceRoot}));
});

test('真实锁竞争的 50ms 业务截止与通知观测', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'strict-50-'+randomUUID());
 await withAssets(async(origin)=>withAuthorizationBrowser('strict-50',async({context,page,report})=>{
  const path='/strict50-'+randomUUID()+'.sqlite3';let other,holding=false,aOpen=false,bOpen=false,rOpen=false;
  try {
   await page.goto(origin);other=await context.newPage();await other.goto(origin);await startLiveWorkers(page,['a']);await startLiveWorkers(other,['b','reader']);
   const A=(action,input)=>callLiveWorker(page,'a',action,input),B=(action,input)=>callLiveWorker(other,'b',action,input),R=(action,input)=>callLiveWorker(other,'reader',action,input);
   report.aOpen=await A('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.aOpen.ok,true,JSON.stringify(report.aOpen));aOpen=true;
   report.schema=await A('live-schema',{captureTiming:true});assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   assert.equal(report.schema.result.outcome,1);assert.equal(report.schema.result.commitState,2);
   report.bWarmOpen=await B('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.bWarmOpen.ok,true,JSON.stringify(report.bWarmOpen));bOpen=true;
   const warmUntil=Date.now()+10000;do{report.bWarmDrain=await B('live-drain-check');if(!report.bWarmDrain.result.pending)break;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<warmUntil);assert.equal(report.bWarmDrain.result.pending,false);
   report.bWarmDispose=await B('live-session-dispose-probe');assert.equal(report.bWarmDispose.result.status,0);
   report.bOpen=await B('live-open',{path,skipInit:true,timeoutMs:50,captureTiming:true});assert.equal(report.bOpen.ok,true,JSON.stringify(report.bOpen));
   report.info=await B('live-info');assert.equal(report.info.result.effectiveLimits.timeoutMs,50);
   report.begin=await A('live-begin',{captureTiming:true});assert.equal(report.begin.ok,true);assert.equal(report.begin.result.outcome,1);assert.equal(report.begin.result.transactionState,1);holding=true;
   report.aWrite=await A('live-write',{id:18,value:'holder',captureTiming:true});assert.equal(report.aWrite.ok,true);assert.equal(report.aWrite.result.outcome,1);assert.equal(report.aWrite.result.commitState,1);
   report.lock=await runWorker(page,'storage-lock',path);assert.equal(report.lock.acquired,false);
   await other.evaluate(()=>{const worker=window.databaseTestWorkers.get('b');window.strictEvents=[];worker.onmessage=({data})=>window.strictEvents.push({...data,pageReceivedAt:performance.timeOrigin+performance.now()});worker.postMessage({action:'live-start-pending',id:19,value:'candidate',observeLate:true,captureTiming:true});});
   await other.waitForFunction(()=>window.strictEvents.some(x=>x.phase==='terminal-before-drain'),null,{timeout:15000});
   report.beforeRelease=await other.evaluate(()=>window.strictEvents.slice());report.rollback=await A('live-rollback');assert.equal(report.rollback.ok,true);holding=false;
   await other.waitForFunction(()=>window.strictEvents.some(x=>typeof x.ok==='boolean'),null,{timeout:15000});report.events=await other.evaluate(()=>window.strictEvents.slice());
   const early=report.events.find(x=>x.phase==='terminal-before-drain'),late=report.events.find(x=>x.phase==='terminal-after-drain'),terminal=report.events.find(x=>typeof x.ok==='boolean');
   assert.equal(report.events.filter(x=>x.phase==='canonical-start').length,1,'同一 operation 不得重放');
   assert.ok(report.events.some(x=>x.phase==='canonical-dispatched'),'必须真实派发 I/O');
   assert.equal(early.state,1);assert.deepEqual(early.result,{affectedRows:null,commitState:3,insertedId:null,outcome:2});
   assert.equal(late.state,4);assert.equal(late.lateTakeStatus,-7);assert.equal(terminal.ok,true);assert.deepEqual(terminal.result.result,early.result);
   const receipt=terminal.timing.receiptAt,selectionBefore=early.pollTrace?.before,selectionAfter=early.pollTrace?.after;
   for(const value of [receipt,selectionBefore,selectionAfter,early.at,early.pageReceivedAt,late.at,late.pageReceivedAt,terminal.timing.preparedAt,terminal.timing.sentAt,terminal.pageReceivedAt]) assert.ok(Number.isFinite(value),'计时必须为有限值');
   const logicalDeadline=receipt+report.info.result.effectiveLimits.timeoutMs;
   assert.ok(receipt<=selectionBefore&&selectionBefore<=selectionAfter&&selectionAfter>=logicalDeadline,'选择窗口不能全部早于业务截止');
   assert.ok(selectionAfter<=early.at&&early.at<=early.pageReceivedAt&&early.pageReceivedAt<=late.pageReceivedAt&&late.at<=terminal.timing.preparedAt&&terminal.timing.preparedAt<=terminal.timing.sentAt&&terminal.timing.sentAt<=terminal.pageReceivedAt,'各阶段时序错误');
   report.timingObservation={receipt,logicalDeadline,deadlineSource:'收件时间加 Core 会话限额；非独立测得的 deadline',earlyReply:{selectionBefore,selectionAfter,workerSend:early.at,pageReceive:early.pageReceivedAt},afterDrainReply:{prepared:terminal.timing.preparedAt,workerSend:terminal.timing.sentAt,pageReceive:terminal.pageReceivedAt}};
   report.oldSession=await B('live-query',{id:19});assert.equal(report.oldSession.ok,false);assert.equal(report.oldSession.error.code,-4,'UNKNOWN 后旧 Session 必须失效');
   report.bClose=await B('live-close');assert.equal(report.bClose.ok,true);bOpen=false;
   report.readerOpen=await R('live-open',{path,readOnly:true,timeoutMs:5000});assert.equal(report.readerOpen.ok,true,JSON.stringify(report.readerOpen));rOpen=true;
   report.readback=await R('live-query',{id:19});const rows=queryText(report.readback);assert.ok(rows.length<=1,'不得重放写入');if(rows.length)assert.equal(rows[0],'candidate');
   report.readerClose=await R('live-close');assert.equal(report.readerClose.ok,true);rOpen=false;
   report.aClose=await A('live-close');assert.equal(report.aClose.ok,true);aOpen=false;
   report.cleanup=await page.evaluate(async(name)=>{await(await navigator.storage.getDirectory()).removeEntry(name);return true;},path.slice(1));assert.equal(report.cleanup,true);
  } finally {
   if(other)try{report.events=await other.evaluate(()=>window.strictEvents?.slice()??[]);}catch(error){report.eventsError=error.message;}
   if(holding)try{await callLiveWorker(page,'a','live-rollback');}catch(error){report.rollbackError=error.message;}
   if(aOpen)try{await callLiveWorker(page,'a','live-close');}catch(error){report.aCloseError=error.message;}
   if(bOpen)try{await callLiveWorker(other,'b','live-close');}catch(error){report.bCloseError=error.message;}
   if(rOpen)try{await callLiveWorker(other,'reader','live-close');}catch(error){report.readerCloseError=error.message;}
   await terminateLiveWorkers(page);if(other)await terminateLiveWorkers(other);
  }
 },{evidenceRoot}));
});

test('实际锁竞争下 canonical future 先返回 PENDING', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'canonical-red-'+randomUUID());
 await withAssets(async(origin,wasmRoot,assetSha256)=>withAuthorizationBrowser('canonical-real-pending',async({context,page,report})=>{
  report.assets={wasmRoot,assetSha256};report.console=[];const path='/canonical-red-'+randomUUID()+'.sqlite3';let other,holding=false,aOpen=false,bOpen=false,drained=false,operationSent=false;
  try{
   await page.goto(origin);other=await context.newPage();await other.goto(origin);other.on('console',m=>report.console.push({type:m.type(),text:m.text()}));await startLiveWorkers(page,['a']);await startLiveWorkers(other,['b']);
   const A=(x,y)=>callLiveWorker(page,'a',x,y),B=(x,y)=>callLiveWorker(other,'b',x,y);
   report.aOpen=await A('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.aOpen.ok,true,JSON.stringify(report.aOpen));aOpen=true;
   report.schema=await A('live-schema',{captureTiming:true});assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   assert.equal(report.schema.result.outcome,1);assert.equal(report.schema.result.commitState,2);
   report.warmBegin=await A('live-begin',{captureTiming:true});assert.equal(report.warmBegin.ok,true);assert.equal(report.warmBegin.result.outcome,1);assert.equal(report.warmBegin.result.transactionState,1);holding=true;
   report.warmWrite=await A('live-write',{id:17,value:'warm',captureTiming:true});assert.equal(report.warmWrite.ok,true);assert.equal(report.warmWrite.result.outcome,1);assert.equal(report.warmWrite.result.commitState,1);
   report.warmRollback=await A('live-rollback',{captureTiming:true});assert.equal(report.warmRollback.ok,true);assert.equal(report.warmRollback.result.outcome,1);assert.equal(report.warmRollback.result.transactionState,2);holding=false;
   report.bOpen=await B('live-open',{path,timeoutMs:5000,captureTiming:true});assert.equal(report.bOpen.ok,true,JSON.stringify(report.bOpen));bOpen=true;report.info=await B('live-info');assert.equal(report.info.result.effectiveLimits.timeoutMs,5000);
   report.begin=await A('live-begin',{captureTiming:true});assert.equal(report.begin.ok,true);assert.equal(report.begin.result.outcome,1);assert.equal(report.begin.result.transactionState,1);holding=true;
   report.aWrite=await A('live-write',{id:18,value:'rollback-marker',captureTiming:true});assert.equal(report.aWrite.ok,true);assert.equal(report.aWrite.result.outcome,1);assert.equal(report.aWrite.result.commitState,1);
   report.lock=await runWorker(page,'storage-lock',path);assert.equal(report.lock.acquired,false);
   await other.evaluate(()=>{const w=window.databaseTestWorkers.get('b');window.redEvents=[];w.onmessage=({data})=>window.redEvents.push({...data,pageReceivedAt:performance.timeOrigin+performance.now()});window.redSentAt=performance.timeOrigin+performance.now();w.postMessage({action:'live-start-pending',id:19,value:'candidate',holdAfterAckMs:3000,delayExecutorReply:true,captureTiming:true});});
   operationSent=true;
   await other.waitForFunction(()=>window.redEvents.some(x=>x.phase==='canonical-dispatched'),null,{timeout:15000});report.beforeRelease=await other.evaluate(()=>window.redEvents.slice());
   assert.equal(report.beforeRelease.filter(x=>x.phase==='canonical-start').length,1,'持锁时 start 未返回');
   assert.equal(report.beforeRelease.find(x=>x.phase==='canonical-start')?.state,0,'持锁时须为 PENDING');
   assert.equal(report.beforeRelease.find(x=>x.phase==='canonical-dispatched')?.state,0,'派发后须为 PENDING');
   report.rollbackRequestedAt=await page.evaluate(()=>performance.timeOrigin+performance.now());report.rollback=await A('live-rollback');report.rollbackReturnedAt=await page.evaluate(()=>performance.timeOrigin+performance.now());assert.equal(report.rollback.ok,true);assert.equal(report.rollback.result.outcome,1);assert.equal(report.rollback.result.transactionState,2);holding=false;
   await other.waitForFunction(()=>window.redEvents.some(x=>typeof x.ok==='boolean'),null,{timeout:30000});report.afterRelease=await other.evaluate(()=>window.redEvents.slice());report.pageSentAt=await other.evaluate(()=>window.redSentAt);
   const terminal=report.afterRelease.find(x=>typeof x.ok==='boolean');assert.equal(terminal.ok,true,JSON.stringify(terminal));assert.equal(terminal.result?.state,1);assert.equal(terminal.result?.result?.outcome,1);assert.equal(terminal.result?.result?.commitState,2);assert.equal(terminal.result.result.affectedRows,'1');assert.equal(terminal.result.result.insertedId,null);
   const budget=report.info.result.effectiveLimits.timeoutMs,receipt=terminal.timing.receiptAt,confirmation=terminal.result.confirmation;
   assert.ok(Number.isFinite(receipt)&&Number.isFinite(confirmation?.observedAt)&&Number.isFinite(confirmation?.deadlineAt)&&confirmation.observedAt<confirmation.deadlineAt,'Core 确认须早于真实截止');
   assert.ok(Number.isFinite(terminal.result.ackAt)&&terminal.result.ackAt>=receipt&&terminal.result.ackAt-receipt<budget,'Core 确认须早于 Session 截止');
   assert.ok(Number.isFinite(terminal.timing.preparedAt)&&terminal.timing.preparedAt>=receipt&&terminal.timing.preparedAt-receipt<budget,'完整 wire 须早于 Session 截止可取');
   assert.ok(terminal.timing.sentAt>=terminal.timing.preparedAt&&terminal.pageReceivedAt>=terminal.timing.sentAt);
   report.pinBefore=await B('live-session-dispose-probe');assert.equal(report.pinBefore.result.status,-7);
   const end=Date.now()+30000;do{await new Promise(resolve=>setTimeout(resolve,50));report.drain=await B('live-drain-check');if(report.drain.result?.pending===false){drained=true;break;}}while(Date.now()<end);assert.equal(drained,true);
   report.readback=await B('live-query',{id:19});assert.deepEqual(queryText(report.readback),['candidate']);
   report.bClose=await B('live-close');assert.equal(report.bClose.ok,true);bOpen=false;report.aClose=await A('live-close');assert.equal(report.aClose.ok,true);aOpen=false;
  }finally{
   if(other)try{report.events=await other.evaluate(()=>window.redEvents?.slice()??[]);}catch(error){report.eventsError=error.message;}
   if(holding)try{report.finalRollback=await callLiveWorker(page,'a','live-rollback');if(report.finalRollback.ok&&report.finalRollback.result?.outcome===1&&report.finalRollback.result?.transactionState===2)holding=false;else report.rollbackError=JSON.stringify(report.finalRollback)}catch(e){report.rollbackError=e.message}
   if(bOpen&&!drained&&other)try{
    if(operationSent)await other.waitForFunction(()=>window.redEvents?.some(x=>typeof x.ok==='boolean'),null,{timeout:10000});
    const end=Date.now()+10000;do{report.finalDrain=await callLiveWorker(other,'b','live-drain-check');if(report.finalDrain.result?.pending===false){drained=true;break;}await new Promise(resolve=>setTimeout(resolve,50));}while(Date.now()<end);
   }catch(e){report.drainError=e.message}
   if(aOpen)try{report.finalAClose=await callLiveWorker(page,'a','live-close');if(report.finalAClose.ok)aOpen=false;else report.aCloseError=JSON.stringify(report.finalAClose.error)}catch(e){report.aCloseError=e.message}
   if(bOpen&&drained)try{report.finalBClose=await callLiveWorker(other,'b','live-close');if(report.finalBClose.ok)bOpen=false;else report.bCloseError=JSON.stringify(report.finalBClose.error)}catch(e){report.bCloseError=e.message}
   if(!holding&&!aOpen&&!bOpen)try{report.cleanup=await page.evaluate(async(n)=>{await(await navigator.storage.getDirectory()).removeEntry(n);return true},path.slice(1));await terminateLiveWorkers(page);if(other)await terminateLiveWorkers(other)}catch(e){report.cleanupError=e.message}
   else report.cleanupError='未确认排空，等待浏览器 teardown';
  }
 },{evidenceRoot}));
});
test('排队中的真实 Session dispose 必须返回 BUSY', {timeout:120000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'session-pin-red-'+randomUUID());
 await withAssets(async(origin,wasmRoot,assetSha256)=>withAuthorizationBrowser('session-pin-red',async({page,report})=>{
  report.assets={wasmRoot,assetSha256};report.console=[];page.on('console',m=>report.console.push({type:m.type(),text:m.text()}));const path='/pin-'+randomUUID()+'.sqlite3';let opened=false,drained=false;
  try {await page.goto(origin);await startLiveWorkers(page,['b']);const B=(a,x)=>callLiveWorker(page,'b',a,x);
   report.open=await B('live-open',{path,timeoutMs:5000});assert.equal(report.open.ok,true,JSON.stringify(report.open));opened=true;
   report.schema=await B('live-schema');assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   report.pin=await B('live-pin-check',{id:91,value:'pin-check'});assert.equal(report.pin.ok,true,JSON.stringify(report.pin));drained=true;
   report.close=await B('live-close');assert.equal(report.close.ok,true,JSON.stringify(report.close));opened=false;
   assert.equal(report.pin.result.firstState,0,'销毁前须为 PENDING');
   assert.equal(report.pin.result.destroyStatus,-7,'已排队的 Session 必须拒绝销毁');
   assert.equal(report.pin.result.output?.commitState,2);
  }finally{if(opened&&drained)try{await callLiveWorker(page,'b','live-close')}catch(e){report.closeError=e.message}
   if(!opened||drained)try{report.cleanup=await page.evaluate(async(n)=>{await(await navigator.storage.getDirectory()).removeEntry(n);return true},path.slice(1));await terminateLiveWorkers(page)}catch(e){report.cleanupError=e.message}
   else report.cleanupError='未确认排空，等待浏览器 teardown';}
 },{evidenceRoot}));
});
test('在飞取消发布 UNKNOWN 并保持 Session 直到排空', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'session-inflight-red-'+randomUUID());
 await withAssets(async(origin,wasmRoot,assetSha256)=>withAuthorizationBrowser('session-inflight-red',async({context,page,report})=>{
  report.assets={wasmRoot,assetSha256};report.console=[];const path='/pinflight-'+randomUUID()+'.sqlite3';let other,holding=false,aOpen=false,bOpen=false,cOpen=false,drained=false;
  try {await page.goto(origin);other=await context.newPage();await other.goto(origin);other.on('console',m=>report.console.push({type:m.type(),text:m.text()}));await startLiveWorkers(page,['a']);await startLiveWorkers(other,['b','c']);
   const A=(x,y)=>callLiveWorker(page,'a',x,y),B=(x,y)=>callLiveWorker(other,'b',x,y),C=(x,y)=>callLiveWorker(other,'c',x,y);
   report.aOpen=await A('live-open',{path,timeoutMs:5000});assert.equal(report.aOpen.ok,true);aOpen=true;
   report.schema=await A('live-schema');assert.equal(report.schema.ok,true);
   report.bOpen=await B('live-open',{path,timeoutMs:5000});assert.equal(report.bOpen.ok,true);bOpen=true;
   report.begin=await A('live-begin');assert.equal(report.begin.ok,true);report.aWrite=await A('live-write',{id:18,value:'holder'});assert.equal(report.aWrite.ok,true);holding=true;
   report.lock=await runWorker(page,'storage-lock',path);assert.equal(report.lock.acquired,false);
   await other.evaluate(()=>{const w=window.databaseTestWorkers.get('b');window.flightEvents=[];w.onmessage=({data})=>window.flightEvents.push(data);w.postMessage({action:'live-start-pending',id:19,value:'candidate',probeDispose:true,probeCancel:true,probeAuthority:true});});
   await other.waitForFunction(()=>window.flightEvents.some(x=>typeof x.ok==='boolean'),null,{timeout:15000});
   report.beforeRelease=await other.evaluate(()=>window.flightEvents.slice());
   assert.equal(report.beforeRelease.find(x=>x.phase==='dispose-result')?.status,-7);
   assert.equal(report.beforeRelease.find(x=>x.phase==='cancel-result')?.status,0);
   const authority=report.beforeRelease.find(x=>x.phase==='authority-result');assert.equal(authority?.contextStatus,-7);assert.equal(authority?.revokeStatus,-7);assert.equal(authority?.grantUnchanged,true);
   const terminal=report.beforeRelease.find(x=>typeof x.ok==='boolean');assert.equal(terminal.ok,true);
   assert.equal(terminal.result.result.outcome,2);assert.equal(terminal.result.result.commitState,3);
   assert.equal(terminal.result.result.affectedRows,null);assert.equal(terminal.result.result.insertedId,null);
   report.disposeBefore=await B('live-session-dispose-probe');assert.equal(report.disposeBefore.result.status,-7);
   report.rollback=await A('live-rollback');assert.equal(report.rollback.ok,true);holding=false;
   const end=Date.now()+30000;do{await new Promise(resolve=>setTimeout(resolve,50));report.disposeAfter=await B('live-session-dispose-probe');if(report.disposeAfter.result?.status===0){drained=true;break;}assert.equal(report.disposeAfter.result?.status,-7);}while(Date.now()<end);assert.equal(drained,true);
   report.bClose=await B('live-close');assert.equal(report.bClose.ok,true);bOpen=false;report.aClose=await A('live-close');assert.equal(report.aClose.ok,true);aOpen=false;
   report.cOpen=await C('live-open',{path});assert.equal(report.cOpen.ok,true);cOpen=true;report.read=await C('live-query',{id:19});assert.deepEqual(queryText(report.read),[]);report.cClose=await C('live-close');assert.equal(report.cClose.ok,true);cOpen=false;
  }finally{
   if(holding)try{await callLiveWorker(page,'a','live-rollback');holding=false}catch(e){report.rollbackError=e.message}
   if(aOpen)try{await callLiveWorker(page,'a','live-close')}catch(e){report.aCloseError=e.message}
   if(bOpen&&drained)try{await callLiveWorker(other,'b','live-close')}catch(e){report.bCloseError=e.message}
   if(cOpen)try{await callLiveWorker(other,'c','live-close')}catch(e){report.cCloseError=e.message}
   if(!holding&&(!bOpen||drained)&&!cOpen)try{report.cleanup=await page.evaluate(async(n)=>{await(await navigator.storage.getDirectory()).removeEntry(n);return true},path.slice(1));await terminateLiveWorkers(page);if(other)await terminateLiveWorkers(other)}catch(e){report.cleanupError=e.message}
   else report.cleanupError='被阻塞 Worker 未确认物理排空，等待浏览器 teardown';
  }
 },{evidenceRoot}));
});
test('排队取消释放 pin 且 Context 销毁不续权', {timeout:180000}, async()=>{
 const evidenceRoot=resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'),'future-lifecycle-'+randomUUID());
 await withAssets(async(origin,wasmRoot,assetSha256)=>withAuthorizationBrowser('future-lifecycle',async({page,report})=>{
  report.assets={wasmRoot,assetSha256};const path='/future-lifecycle-'+randomUUID()+'.sqlite3';let bOpen=false,cOpen=false;
  try{await page.goto(origin);await startLiveWorkers(page,['b','c']);const B=(a,x)=>callLiveWorker(page,'b',a,x),C=(a,x)=>callLiveWorker(page,'c',a,x);
   report.open=await B('live-open',{path});assert.equal(report.open.ok,true,JSON.stringify(report.open));bOpen=true;
   report.schema=await B('live-schema');assert.equal(report.schema.ok,true,JSON.stringify(report.schema));
   report.cancel=await B('live-cancel-check',{id:81,value:'cancelled'});assert.equal(report.cancel.ok,true,JSON.stringify(report.cancel));
   assert.equal(report.cancel.result.state,3);assert.equal(report.cancel.result.firstDestroy,-7);
   report.cancelRead=await B('live-query',{id:81});assert.deepEqual(queryText(report.cancelRead),[]);
   report.context=await B('live-context-check',{id:82,value:'revoked'});assert.equal(report.context.ok,true,JSON.stringify(report.context));
   assert.equal(report.context.result.terminalState,2);assert.equal(report.context.result.errorCode,-9);
   report.close=await B('live-close');assert.equal(report.close.ok,true,JSON.stringify(report.close));bOpen=false;
   report.controlOpen=await C('live-open',{path});assert.equal(report.controlOpen.ok,true,JSON.stringify(report.controlOpen));cOpen=true;
   report.revokedRead=await C('live-query',{id:82});assert.deepEqual(queryText(report.revokedRead),[]);
   report.controlClose=await C('live-close');assert.equal(report.controlClose.ok,true,JSON.stringify(report.controlClose));cOpen=false;
  }finally{
   if(bOpen)try{await callLiveWorker(page,'b','live-close')}catch(e){report.closeError=e.message}
   if(cOpen)try{await callLiveWorker(page,'c','live-close')}catch(e){report.controlCloseError=e.message}
   if(!bOpen&&!cOpen)try{report.cleanup=await page.evaluate(async(n)=>{await(await navigator.storage.getDirectory()).removeEntry(n);return true},path.slice(1));await terminateLiveWorkers(page)}catch(e){report.cleanupError=e.message}
   else report.cleanupError='Session 清理未确认，等待浏览器 teardown';
  }
 },{evidenceRoot}));
});
