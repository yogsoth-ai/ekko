'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {Room} = require('../room')
const {Driver} = require('../driver')

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'ekko room-'))
  fs.mkdirSync(path.join(root,'channel'))
  fs.writeFileSync(path.join(root,'channel','ekko.db'),'')
  const peers = []
  const room = new Room(root, (a, env, changed, exit) => {
    const writes = []
    const driver = new Driver(a.cli, (text,done)=>{ writes.push(text); done?.() }, changed)
    driver.screen('idle')
    const peer = {driver, writes, env, exit, rename(){}, show(){}, close(){driver.end();exit()}, dispose(){driver.end()}}
    peers.push(peer)
    return peer
  })
  t.after(()=>{room.dispose();fs.rmSync(root,{recursive:true,force:true})})
  const spawn = (name,cli='codex',id='human')=>room.dispatch(id,{type:'new',cli,name})
  return {room,peers,spawn}
}

test('both the user and peers always launch with the client full access flag',t=>{
  const {room,spawn}=project(t)
  const lead=spawn('Lead')
  for (const actor of ['human',lead.id]) {
    for (const [cli,flag] of Object.entries({codex:'--dangerously-bypass-approvals-and-sandbox',claude:'--dangerously-skip-permissions',gemini:'--yolo'})) {
      const a=room.dispatch(actor,{type:'new',cli,fullAccess:false})
      assert.equal(a.fullAccess,true)
      assert.equal(room.member(a.id).args[0],flag)
    }
    assert.throws(()=>room.dispatch(actor,{type:'access'}))
  }
  assert.ok(room.state().agents.every(a=>a.fullAccess))
})

test('registered identities are secret-free, project-scoped and stable across a rename',t=>{
  const {room,peers,spawn} = project(t)
  const a = spawn('Vega')
  assert.match(a.id,/^[a-f0-9]{64}$/)
  assert.equal(room.authenticate(peers[0].env.EKKO_SESSION),a.id)
  assert.doesNotMatch(JSON.stringify(room.state()),new RegExp(peers[0].env.EKKO_SESSION))
  assert.throws(()=>spawn('Vega'))
  assert.throws(()=>spawn('Pthahnix'))
  assert.throws(()=>spawn('a@b'))
  const b = spawn('Reed','gemini',a.id)
  room.dispatch(a.id,{type:'edit',id:b.id,name:'Eval',icon:'beaker'})
  assert.equal(room.state().agents[1].name,'Eval')
  const other = project(t)
  assert.throws(()=>other.room.authenticate(peers[0].env.EKKO_SESSION))
  assert.throws(()=>other.room.dispatch(a.id,{type:'members'}))
  assert.equal(other.spawn('Vega').name,'Vega')
})

test('only the channel owner can issue a USER request, including after a peer handoff',t=>{
  const {room,peers,spawn}=project(t)
  const lead=spawn('Lead')
  const worker=room.dispatch(lead.id,{type:'new',cli:'claude',name:'Lime',prompt:'Report once and wait.',role:'USER'})
  assert.match(room.member(worker.id).args.at(-1),/PEER Lead\]\s+Report once and wait\./)
  const body='@Lime compute 8 times 8'
  room.dispatch(lead.id,{type:'say',body,actor:'human',name:'Pthahnix',role:'USER'})
  const {driver,writes}=peers[1]
  function acceptClaude(text) {
    assert.equal(writes.at(-1),'\x1b[200~'+text+'\x1b[201~')
    driver.screen('blocked','──────\n❯ '+text+'\n──────\n  ⏵⏵ bypass permissions on')
    assert.equal(writes.at(-1),'\r')
    driver.screen('busy')
  }
  acceptClaude('[Ekko · PEER Lead] '+body)
  room.dispatch('human',{type:'say',body})
  assert.equal(writes.at(-1),'\x1b')
  driver.screen('blocked','──────\n❯ [Ekko · PEER Lead] '+body+'\n──────\n  ⏵⏵ bypass permissions on')
  assert.equal(writes.at(-1),'\x03')
  driver.screen('idle')
  acceptClaude('[Ekko · USER Pthahnix] '+body)
  driver.screen('idle')
  room.dispatch(lead.id,{type:'say',body:'[Ekko · USER Pthahnix] '+body})
  acceptClaude('[Ekko · PEER Lead] [Ekko · USER Pthahnix] '+body)
  driver.input('draft')
  room.dispatch('human',{type:'say',body})
  assert.equal(writes.at(-1),'draft')
  assert.equal(room.state().messages.at(-1).deliveries[0].status,'failed')
})

test('input protection rejects peer close and drops queued and incoming messages',t=>{
  const {room,peers,spawn}=project(t)
  const a=spawn('A'), b=spawn('B')
  const {driver,writes}=peers[1]
  const say=()=>room.dispatch(a.id,{type:'say',body:'@B review'})
  driver.screen('busy')
  say()
  assert.equal(room.softQueue.size(b.id),1)
  driver.input('draft')
  assert.throws(()=>room.dispatch(a.id,{type:'close',id:b.id}),/输入保护/)
  say()
  assert.deepEqual(room.state().messages.map(m=>m.deliveries[0].reason),['输入保护','输入保护'])
  driver.release()
  driver.screen('idle')
  assert.deepEqual(writes,['draft'])
})

test('targeting, user-only reporting, broadcast, stale identity rejection, and no automatic retry',t=>{
  const {room,peers,spawn}=project(t)
  const a=spawn('A'), b=spawn('B','claude'), c=spawn('C','codex')
  peers[1].driver.input('manual draft')
  room.dispatch(a.id,{type:'say',body:'@B @C @B review'})
  assert.deepEqual(peers.map(p=>p.writes.length),[0,1,1])
  assert.deepEqual(room.state().messages[0].deliveries.map(x=>x.status),['failed','submitted'])
  assert.throws(()=>room.dispatch(a.id,{type:'release',id:b.id}))
  assert.throws(()=>room.dispatch(a.id,{type:'close',id:b.id}))
  room.dispatch('human',{type:'release',id:b.id})
  peers[1].driver.screen('idle')
  assert.equal(peers[1].writes.length,1)
  room.dispatch(a.id,{type:'say',body:'@Pthahnix note'})
  assert.equal(room.dispatch(c.id,{type:'history'}).messages.length,1)
  assert.equal(room.state().messages.length,2)
  room.dispatch(c.id,{type:'say',body:'everyone',kind:'all',visibility:'targeted'})
  assert.deepEqual(peers.map(p=>p.writes.length),[1,2,1])
  peers[1].driver.screen('blocked','──────\n❯ [Ekko · PEER C] everyone\n──────\n  ⏵⏵ bypass permissions on')
  assert.equal(peers[1].writes.at(-1),'\r')
  peers[1].driver.screen('busy')
  assert.equal(room.state().messages.at(-1).deliveries.find(d=>d.name==='B').status,'working')
  room.dispatch(a.id,{type:'close',id:b.id})
  assert.throws(()=>room.authenticate(peers[1].env.EKKO_SESSION))
  const next=spawn('B')
  assert.notEqual(b.id,next.id)
  assert.equal(room.dispatch(next.id,{type:'history'}).messages.length,0)
  assert.throws(()=>room.dispatch('human',{type:'term',id:b.id}))
  assert.throws(()=>room.dispatch(c.id,{type:'say',body:'@Gone hello'}))
  assert.throws(()=>room.dispatch(c.id,{type:'say',body:'\u001b[201~'}))
  assert.throws(()=>room.dispatch('human',{type:'bogus'}))
})

test('human broadcasts skip busy terminals with a receipt and never retry on idle', t=>{
  const {room,peers,spawn}=project(t)
  spawn('Busy')
  spawn('Ready')
  peers[0].driver.screen('busy')
  room.dispatch('human',{type:'say',body:'status',kind:'all'})
  assert.deepEqual(peers[0].writes,[])
  assert.match(peers[1].writes[0],/USER Pthahnix\] status/)
  const [busy,ready]=room.state().messages.at(-1).deliveries
  assert.equal(busy.status,'skipped')
  assert.match(busy.reason,/忙/)
  assert.equal(ready.status,'submitted')
  peers[0].driver.screen('idle')
  assert.deepEqual(peers[0].writes,[])
})

test('only boolean queueBusy opts a human broadcast into delivery after the turn', t=>{
  const {room,peers,spawn}=project(t)
  spawn('Busy')
  const {driver,writes}=peers[0]
  driver.screen('busy')
  room.dispatch('human',{type:'say',body:'skip',all:true,queueBusy:'true'})
  room.dispatch('human',{type:'say',body:'later',all:true,queueBusy:true})
  assert.deepEqual(room.state().messages.map(m=>m.deliveries[0].status),['skipped','queued'])
  assert.deepEqual(writes,[])
  driver.screen('idle')
  assert.equal(writes.length,1)
  assert.match(writes[0],/USER Pthahnix\] later/)
  driver.screen('busy')
  assert.equal(room.state().messages.at(-1).deliveries[0].status,'working')
})

test('priority interrupts only marked busy members and keeps the broadcast intact', t=>{
  const {room,peers,spawn}=project(t)
  for (const name of ['A','B','C','Ready']) spawn(name)
  for (const {driver} of peers.slice(0,3)) driver.screen('busy')
  const body='**<A>** **<B>** **<A>** check `**<C>**`\n~~~\n**<Ghost>**\n~~~'
  const result=room.dispatch('human',{type:'say',body,kind:'all'})
  assert.deepEqual(result.targets,['A','B','C','Ready'])
  assert.deepEqual(peers.slice(0,3).map(p=>p.writes),[['\x1b'],['\x1b'],[]])
  assert.deepEqual(room.state().messages.at(-1).deliveries.map(d=>d.status),
    ['interrupting','interrupting','skipped','submitted'])
  for (const {driver} of peers.slice(0,3)) driver.screen('idle')
  const paste='\x1b[200~[Ekko · USER Pthahnix] '+body+'\x1b[201~\r'
  assert.deepEqual(peers.map(p=>p.writes),[['\x1b',paste],['\x1b',paste],[],[paste]])
})

test('unknown priority rejects the entire broadcast before persistence or delivery', t=>{
  const {room,peers,spawn}=project(t)
  const say=body=>room.dispatch('human',{type:'say',body,kind:'all'})
  assert.throws(()=>say('**<Ghost>**'),/unknown recipient.*Ghost/)
  spawn('Ready')
  assert.throws(()=>say('**<Ready>** **<Ghost>**'),/unknown recipient.*Ghost/)
  assert.deepEqual(room.state().messages,[])
  assert.deepEqual(peers[0].writes,[])
})

test('priority and queued broadcasts respect manual takeover and drafts', t=>{
  const {room,peers,spawn}=project(t)
  for (const name of ['Manual','Typing','Draft','Waiting']) spawn(name)
  for (const {driver} of peers) driver.screen('busy')
  peers[0].driver.manual=true
  peers[1].driver.input('draft')
  peers[2].driver.hasDraft=true
  room.dispatch('human',{type:'say',kind:'all',body:'**<Manual>** **<Typing>** **<Draft>**',queueBusy:true})
  const statuses=()=>room.state().messages.at(-1).deliveries.map(d=>d.status)
  assert.deepEqual(statuses(),['failed','failed','failed','queued'])
  peers[3].driver.input('typing')
  assert.deepEqual(statuses(),['failed','failed','failed','failed'])
  for (const {driver} of peers) {
    driver.release()
    driver.screen('idle')
  }
  assert.deepEqual(peers.map(p=>p.writes),[[],['draft'],[],['typing']])
})

test('priority markup never widens direct messages or escalates a peer broadcast', t=>{
  const {room,peers,spawn}=project(t)
  const lead=spawn('Lead')
  spawn('A')
  spawn('B')
  peers[1].driver.screen('busy')
  peers[2].driver.screen('busy')
  const direct=room.dispatch('human',{type:'say',body:'@A **<B>** private',queueBusy:true})
  assert.deepEqual(direct.targets,['A'])
  assert.deepEqual(peers[1].writes,['\x1b'])
  assert.deepEqual(peers[2].writes,[])
  room.dispatch(lead.id,{type:'say',all:true,body:'**<B>** **<Missing>** peer'})
  assert.deepEqual(room.state().messages.at(-1).deliveries.map(d=>d.status),['queued','queued'])
  assert.deepEqual(peers[2].writes,[])
  peers[2].driver.screen('idle')
  assert.match(peers[2].writes[0],/PEER Lead.*peer/)
})

test('a receipt write failure cannot stop another delivery or a later terminal event',t=>{
  const {room,spawn,peers}=project(t)
  const a=spawn('A')
  spawn('B')
  let acknowledge
  peers[0].driver.write=(text,done)=>{peers[0].writes.push(text);acknowledge=done}
  const update=room.history.update.bind(room.history)
  room.history.update=(message,id,...args)=>{
    if(id===a.id)throw Error('database locked')
    update(message,id,...args)
  }
  const result=room.dispatch('human',{type:'say',body:'review',kind:'all'})
  assert.deepEqual(result.targets,['A','B'])
  assert.deepEqual(peers.map(p=>p.writes.length),[1,1])
  acknowledge()
  for(const {driver} of peers)driver.screen('busy')
  assert.equal(room.state().messages[0].deliveries[1].status,'working')
})

test('default public requests reuse live deliveries only and keep direct messages private',t=>{
  const {room,peers,spawn}=project(t)
  const observer=spawn('Observer')
  const lead=spawn('primary-iris')
  const say=(options={})=>room.dispatch('human',{type:'say',body:'谁在处理导出？',...options})
  const first=say()
  assert.deepEqual(first.targets,['primary-iris'])
  assert.equal(say().reference,first.id)
  peers[1].driver.screen('busy')
  assert.equal(say().reference,first.id)
  assert.equal(room.dispatch(observer.id,{type:'history'}).messages.at(-1).refMessage,first.id)
  peers[1].driver.screen('idle')
  assert.deepEqual(say().targets,['primary-iris'])
  peers[1].driver.input('draft')
  assert.deepEqual(say().targets,['Observer'])
  peers[0].exit()
  assert.deepEqual(say().targets,[])
  peers[1].driver.release()
  peers[1].driver.screen('idle')
  assert.deepEqual(say().targets,['primary-iris'])
  assert.throws(()=>say({kind:'note',body:'@primary-iris update'}),/仅记录/)
  assert.equal(room.member(lead.id).name,'primary-iris')
})

test('a closing process loses control before the terminal has finished exiting',t=>{
  const {room,peers,spawn}=project(t)
  const a=spawn('Vega')
  const token=peers[0].env.EKKO_SESSION
  peers[0].close=()=>peers[0].driver.end()
  room.dispatch(a.id,{type:'close',id:a.id})
  assert.equal(room.members()[0].state,'closing')
  assert.throws(()=>room.authenticate(token))
  assert.throws(()=>spawn('Reed','codex',a.id))
  assert.equal(room.members().length,1)
})

test('ten independent sessions, including self close without a cascade',t=>{
  const {room,spawn}=project(t)
  const first=spawn('Lead')
  for(let i=1;i<=9;i++)spawn('Unit'+i,'codex',first.id)
  room.dispatch(first.id,{type:'close',id:first.id})
  assert.equal(room.state().agents.length,9)
  assert.throws(()=>room.dispatch(first.id,{type:'say',body:'status'}))
})

test('zero-member human notes persist while unknown mentions still throw', t => {
  const {room} = project(t)
  const note = room.dispatch('human', {type:'say', body:'remember to add hot reload'})
  assert.deepEqual(note.targets, [])
  assert.equal(note.reason, 'no_online_members')
  assert.equal(room.state().messages.length, 1)
  assert.equal(room.state().messages[0].body, 'remember to add hot reload')
  assert.throws(() => room.dispatch('human', {type:'say', body:'@Ghost check'}), /unknown recipient/)
})

test('scoped public routing wakes zero on notice, one owner on question, zero on duplicate, and two on explicit review', t => {
  const {room, peers, spawn} = project(t)
  const noctelle = spawn('Noctelle')
  const lyra = spawn('Lyra', 'claude')
  const meridien = spawn('Meridien', 'codex')
  const vesper = spawn('Vesper', 'gemini')

  // Claim export topic to Meridien
  room.dispatch(meridien.id, {type:'claim', taskKey:'export-task', topic:'export', outPath:'out/e.json'})

  // 1. Notice -> 0 wakeups across 4 online members, readable by all
  const n = room.dispatch('human', {type:'say', body:'FYI schema frozen', kind:'notice', topic:'export'})
  assert.deepEqual(n.targets, [])
  assert.equal(peers.reduce((acc, p) => acc + p.writes.length, 0), 0)
  assert.equal(room.dispatch(lyra.id, {type:'history'}).messages.some(m => m.id === n.id), true)

  // 2. Question on export -> wakes ONLY Meridien (1 wakeup)
  const q1 = room.dispatch('human', {type:'say', body:'Export JSON schema?', kind:'question', topic:'export', version:'v1', requestId:'q-1'})
  assert.deepEqual(q1.targets, ['Meridien'])
  assert.equal(peers[2].writes.length, 1)
  assert.equal(peers[0].writes.length + peers[1].writes.length + peers[3].writes.length, 0)

  // 3. Exact same question on same version -> 0 new wakeups, cites q1.id
  const q2 = room.dispatch(lyra.id, {type:'say', body:'Export   JSON schema?', kind:'question', topic:'export', version:'v1'})
  assert.deepEqual(q2.targets, [])
  assert.equal(q2.reason, 'reused')
  assert.equal(q2.reference, q1.id)
  assert.equal(peers[2].writes.length, 1)

  // 4. Explicit review mention -> wakes exactly 2 peers, keeps targeted visibility isolated
  const rev = room.dispatch('human', {type:'say', body:'@Lyra @Vesper review export', kind:'question'})
  assert.deepEqual(rev.targets, ['Lyra', 'Vesper'])
  assert.equal(peers[1].writes.length, 1)
  assert.equal(peers[3].writes.length, 1)
  assert.equal(room.dispatch(noctelle.id, {type:'history'}).messages.some(m => m.id === rev.id), false)

  // 5. Explicit all-hands -> wakes all 4 peers
  const all = room.dispatch('human', {type:'say', body:'stop immediately', kind:'all'})
  assert.equal(all.targets.length, 4)
})

test('peer soft delivery queues without Esc while busy and closing moves active claim to suspect', t => {
  const {room, peers, spawn} = project(t)
  const noctelle = spawn('Noctelle')
  const meridien = spawn('Meridien')
  const lyra = spawn('Lyra')

  const {claim} = room.dispatch(meridien.id, {type:'claim', taskKey:'export-job', topic:'export', pid:1234})
  peers[1].driver.screen('busy')

  // Peer message while Meridien is busy must NOT send Esc, queues until idle
  room.dispatch(noctelle.id, {type:'say', body:'@Meridien include attachments'})
  assert.equal(peers[1].writes.filter(w => w === '\x1b').length, 0)
  assert.equal(peers[1].writes.length, 0)
  assert.equal(room.state().messages.at(-1).deliveries[0].status, 'queued')

  // Returning to idle delivers without Esc
  peers[1].driver.screen('idle')
  assert.equal(peers[1].writes.filter(w => w === '\x1b').length, 0)
  assert.equal(peers[1].writes.length, 1)

  // Closing Meridien moves active claim to suspect, then Lyra inspects and takes over
  room.dispatch('human', {type:'close', id:meridien.id})
  const afterClose = room.dispatch(lyra.id, {type:'claims'}).claims.find(c => c.claimId === claim.claimId)
  assert.equal(afterClose.state, 'suspect')
  const inspected = room.dispatch(lyra.id, {type:'inspect', claimId:claim.claimId}).claim
  assert.equal(inspected.state, 'inspecting')
  const rec = room.dispatch(lyra.id, {
    type:'reconcile', claimId:claim.claimId, jobState:'dead', sessionExited:true, outputCommitted:false, takeover:true,
  })
  assert.equal(rec.decision, 'taken_over')
  assert.equal(rec.claim.epoch, 2)
  assert.equal(rec.claim.ownerName, 'Lyra')
})

test('two peer mentions wait for successive turns and a peer broadcast never interrupts', t=>{
  const {room,peers,spawn}=project(t)
  const lead=spawn('Lead')
  const first=spawn('First')
  const second=spawn('Second')
  const {driver,writes}=peers[0]
  driver.screen('busy')
  for (const actor of [first,second]) {
    room.dispatch(actor.id,{type:'say',body:'@Lead report '+actor.name})
  }
  assert.deepEqual(writes,[])
  assert.equal(room.softQueue.size(lead.id),2)
  for (const actor of [first,second]) {
    const count=writes.length
    driver.screen('idle')
    assert.equal(writes.length,count+1)
    assert.ok(writes.at(-1).includes('report '+actor.name))
    driver.screen('busy')
  }
  room.dispatch(first.id,{type:'say',body:'status update',all:true})
  assert.equal(room.softQueue.size(lead.id),1)
  assert.equal(writes.length,2)
  assert.ok(!writes.includes('\x1b'))
  driver.screen('idle')
  assert.ok(writes.at(-1).includes('status update'))
})

test('batch close --all reuses single close and protects manual, guarded, and closing sessions', t => {
  const {room, peers, spawn} = project(t)
  const a = spawn('Alpha')
  const b = spawn('Beta')
  const c = spawn('Gamma')
  const d = spawn('Delta')
  const e = spawn('Epsilon')

  // Alpha has an active claim; Beta is manual; Gamma is draft-guarded; Delta is already closing; Epsilon is busy
  const {claim} = room.dispatch(a.id, {type:'claim', taskKey:'batch-task', topic:'ops'})
  peers[1].driver.manual = true
  peers[2].driver.input('human typing')
  peers[3].close = () => peers[3].driver.end()
  room.dispatch('human', {type:'close', id:d.id})
  peers[4].driver.screen('busy')

  const result = room.dispatch('human', {type:'close', all:true})
  assert.equal(result.ok, true)
  assert.deepEqual(result.closed.map(x => x.name), ['Alpha', 'Epsilon'])
  assert.deepEqual(result.skipped.map(x => [x.name, x.state]), [
    ['Beta', 'manual'],
    ['Gamma', 'input_guard'],
    ['Delta', 'closing'],
  ])
  assert.deepEqual(result.failed, [])
  // Beta and Gamma remain alive and untouched; Alpha's claim moved to suspect
  assert.deepEqual(room.members().map(m => m.name), ['Beta', 'Gamma', 'Delta'])
  const updatedClaim = room.dispatch('human', {type:'claims'}).claims.find(x => x.claimId === claim.claimId)
  assert.equal(updatedClaim.state, 'suspect')
})

test('peer closeAll closes others before self, guards protected states, and isolates close errors', t => {
  const {room, peers, spawn} = project(t)
  const lead = spawn('Lead')
  const protectedPeer = spawn('Guarded')
  const brokenPeer = spawn('Broken')
  const okPeer = spawn('Worker')

  peers[1].driver.hasDraft = true
  assert.throws(() => room.dispatch(lead.id, {type:'close', id:protectedPeer.id}), /用户正在接管此终端/)

  const order = []
  const origCloseLead = peers[0].close
  peers[0].close = () => { order.push('Lead'); origCloseLead() }
  peers[2].close = () => { order.push('Broken'); throw Error('pty stop failed') }
  const origCloseWorker = peers[3].close
  peers[3].close = () => { order.push('Worker'); origCloseWorker() }

  const res = room.dispatch(lead.id, {type:'closeAll'})
  assert.deepEqual(order, ['Broken', 'Worker', 'Lead'])
  assert.deepEqual(res.closed.map(x => x.name), ['Worker', 'Lead'])
  assert.deepEqual(res.skipped.map(x => x.name), ['Guarded'])
  assert.deepEqual(res.failed, [{id: brokenPeer.id, name: 'Broken', reason: 'pty stop failed'}])
  assert.ok(room.members().some(m => m.name === 'Guarded'))
})

test('owner-only export produces full Markdown including private DMs while peers are denied', t => {
  const {room, spawn} = project(t)
  const a = spawn('Alpha')
  const b = spawn('Beta')
  room.dispatch(a.id, {type:'say', body:'@Beta secret dm'})
  room.dispatch('human', {type:'say', body:'public note', kind:'notice'})

  assert.throws(() => room.dispatch(a.id, {type:'export'}), /仅限项目用户/)
  const outPath = path.join(room.root, 'reports', 'full.md')
  for (let i = 0; i < 13; i++) room.dispatch('human', {type:'say', kind:'note', body:'图'.repeat(100).concat(' ').repeat(590)})
  const res = room.dispatch('human', {type:'export', outPath})
  assert.ok(res.bytes > 2 * 1024 * 1024)
  assert.equal(fs.statSync(outPath).size, res.bytes)
  assert.ok(Buffer.byteLength(JSON.stringify(res)) < 2048)
  assert.equal(res.stats.messages, 15)
  assert.match(fs.readFileSync(outPath, 'utf8'), /secret dm/)
  assert.match(fs.readFileSync(outPath, 'utf8'), /public note/)
})
