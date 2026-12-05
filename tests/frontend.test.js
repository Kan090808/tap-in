const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');


function app(options = {}) {
  const elements = new Map();
  function element() {
    const item={value:'', textContent:'', innerHTML:'', disabled:false, hidden:false, dataset:{},children:[],classList:{toggle(){},add(){},remove(){},contains(){return false}},listeners:{},
      replaceChildren(...items){this.children=items;},append(...items){this.children.push(...items);},appendChild(child){this.children.push(child);return child;},
      insertRow(){return this.appendChild(element());},insertCell(){return this.appendChild(element());},createTBody(){return this.appendChild(element());},
      addEventListener(name,fn){this.listeners[name]=fn;},setAttribute(name,value){this[name]=value;},removeAttribute(name){delete this[name];},focus(){},reset(){},replaceWith(other){this.replacedBy=other;},remove(){this.removed=true;},querySelector(){return null;}};
    return item;
  }
  const storage = options.storage || new Map();
  for (const [key, value] of Object.entries(options.local || {})) storage.set(key, value);
  const selectorResults = {};
  const context = vm.createContext({console, URL, Date, Number, JSON, Math, setTimeout,clearTimeout, AbortController,
    window:{location:new URL('https://tapin.test/'),history:{replaceState(){}},TAPIN_CONFIG:options.config||{GAS_WEB_APP_URL:'https://gas.test/'},crypto:{randomUUID:()=> 'uuid'},requestAnimationFrame(){return 0;},setInterval(){return 1;},clearInterval(){},scrollTo(){},setTimeout(){return 1;},clearTimeout(){}},
    document:{body:{dataset:{}},createElement:element,getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},querySelector(){return null;},querySelectorAll(selector){return selectorResults[selector]||[];}},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}, sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},navigator:{userAgent:'test'}});
  vm.runInContext(fs.readFileSync('web/app.js','utf8').replace(/^bootstrap\(\);$/m,''),context);
  vm.runInContext('state.backendApiVersion=2',context);
  vm.runInContext('setEmployeeSession({deviceUUID:"uuid",token:"employee-token"});state.sessionRole="employee"',context);
  return {context,elements,selectors:selectorResults,run:code=>vm.runInContext(code,context)};
}

const READY = 'getPublicIP=async()=>"1.2.3.4";getCurrentPosition=async()=>({coords:{latitude:1,longitude:1,accuracy:1}});fetchNetworkTimestamp=async()=>1;';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));


test('a notification failure cannot turn a confirmed punch into an error', async()=>{
  const a=app();
  a.run(READY+'postToBackend=async()=>({ok:true,locationStatus:"Office",serverTime:"2026-10-05T01:00:00.000Z",shift:{isOpen:true,startedAt:"2026-10-05T01:00:00.000Z",missingClockOut:false}});maybeNotifyArrival=async()=>{throw new Error("denied")};');
  await a.run('handlePunch()');
  assert.equal(a.elements.get('stage').dataset.state,'working');
  assert.equal(a.elements.get('punch-btn').textContent,'Clock out');
  assert.equal(a.elements.get('punch-error').hidden,true);
  assert.match(a.elements.get('punch-note').textContent,/Clocked in/);
});

test('an unregistered-password device opens setup without granting employee access',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";postToBackend=async()=>({isRegistered:true,requiresPasswordSetup:true,employeeName:"Alex",deviceUUID:"uuid"})');
  await a.run('showEmployeeEntry()');
  assert.equal(a.run('state.sessionRole'),'');
  assert.equal(a.elements.get('stage').dataset.state,'setup');
  assert.equal(a.elements.get('employee-confirm-label').hidden,false);
  assert.equal(a.run('state.employeeAuthMode'),'setup');
  assert.equal(a.elements.get('auth-name').textContent,'Alex');
});

test('a device the admin has not registered shows its Device ID screen',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";postToBackend=async()=>({isRegistered:false})');
  await a.run('showEmployeeEntry()');
  assert.equal(a.elements.get('stage').dataset.state,'unregistered');
  assert.equal(a.run('state.sessionRole'),'');
});

test('setting password requires a separate password login and clears password fields',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";var calls=[];postToBackend=async p=>{calls.push(p);return {isRegistered:true,requiresPasswordSetup:true}}');
  await a.run('showEmployeeEntry()');
  a.elements.get('employee-password').value='new-password';
  a.elements.get('employee-confirm-password').value='new-password';
  await a.run('handleEmployeeAuthSubmit({preventDefault(){}})');
  assert.equal(a.run('calls[1].action'),'employeeSetupPassword');
  assert.equal(a.run('state.sessionRole'),'');
  assert.equal(a.run('getEmployeeSession()'),null);
  assert.equal(a.run('state.employeeAuthMode'),'login');
  assert.equal(a.elements.get('stage').dataset.state,'signin');
  assert.equal(a.elements.get('employee-password').value,'');
  assert.equal(a.elements.get('employee-confirm-password').value,'');
  a.run('postToBackend=async p=>{calls.push(p);return {isRegistered:true,isAuthenticated:true,token:"signed-token",deviceUUID:"uuid",employeeName:"Alex"}}');
  a.elements.get('employee-password').value='new-password';
  await a.run('handleEmployeeAuthSubmit({preventDefault(){}})');
  assert.equal(a.run('calls[2].action'),'employeeLogin');
  assert.equal(a.run('state.sessionRole'),'employee');
  assert.equal(a.run('getEmployeeSession().token'),'signed-token');
  assert.equal(a.elements.get('employee-password').value,'');
  assert.equal(a.elements.get('stage').dataset.state,'out');
});

test('wrong password keeps employee locked out and legacy device session cannot restore access',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";postToBackend=async()=>({isRegistered:true,requiresPasswordSetup:false})');
  await a.run('showEmployeeEntry()');
  assert.equal(a.elements.get('stage').dataset.state,'signin');
  a.run('postToBackend=async()=>{throw new Error("Invalid employee password")}');
  a.elements.get('employee-password').value='wrong-password';
  await a.run('handleEmployeeAuthSubmit({preventDefault(){}})');
  assert.equal(a.run('state.sessionRole'),'');
  assert.match(a.elements.get('auth-message').textContent,/Invalid employee password/);
  assert.equal(a.elements.get('employee-password').value,'');
  a.run('sessionStorage.setItem(CONFIG.STORAGE_KEYS.employeeSession,JSON.stringify({deviceUUID:"uuid"}));setStoredPortalRole("employee")');
  await a.run('restoreSessionFromStorage()');
  assert.equal(a.run('state.sessionRole'),'');
});

test('punching without a session asks for sign-in before any location lookup or submission',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";var lookups=0;var punches=0;getPublicIP=async()=>{lookups++};postToBackend=async p=>{if(p.action==="punch")punches++;return {isRegistered:true,requiresPasswordSetup:false}}');
  await a.run('handlePunch()');
  await tick();await tick();
  assert.equal(a.run('lookups'),0);
  assert.equal(a.run('punches'),0);
  assert.match(a.elements.get('auth-message').textContent,/sign in/i);
});

test('public IP permits desktop punching without geolocation',async()=>{
  const a=app();
  a.run('var locationCalls=0;var sent;getPublicIP=async()=>"1.2.3.4";getCurrentPosition=async()=>{locationCalls++;throw new Error("location unavailable")};fetchNetworkTimestamp=async()=>1;postToBackend=async p=>{sent=p;return {ok:true,serverTime:"2026-10-05T01:00:00.000Z",shift:{isOpen:true}}}');
  await a.run('handlePunch()');
  assert.equal(a.run('locationCalls'),1);
  assert.equal(a.run('sent.latitude'),'');
  assert.equal(a.run('sent.longitude'),'');
  assert.equal(a.run('sent.accuracyMeters'),'');
  assert.match(a.elements.get('punch-note').textContent,/Clocked in/);
});

test('GPS permits punching when public IP lookup fails',async()=>{
  const a=app();
  a.run('var sent;getPublicIP=async()=>{throw new Error("IP unavailable")};getCurrentPosition=async()=>({coords:{latitude:3,longitude:101,accuracy:5000}});fetchNetworkTimestamp=async()=>1;postToBackend=async p=>{sent=p;return {ok:true,serverTime:"2026-10-05T01:00:00.000Z",shift:{isOpen:true}}}');
  await a.run('handlePunch()');
  assert.equal(a.run('sent.ipAddress'),'');
  assert.equal(a.run('sent.latitude'),3);
  assert.equal(a.run('sent.accuracyMeters'),5000);
  assert.match(a.elements.get('punch-note').textContent,/Clocked in/);
});


test('employee API requests carry session token and unrelated requests do not',async()=>{
  const a=app();const calls=[];
  a.context.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return {ok:true,text:async()=>JSON.stringify({ok:true})};};
  await a.run('postToBackend({action:"employeeGetCalendar",deviceUUID:"uuid"})');
  await a.run('postToBackend({action:"punch",deviceUUID:"uuid"})');
  await a.run('postToBackend({action:"adminLogin",username:"admin",password:"test-password"})');
  assert.equal(calls[0].employeeToken,'employee-token');
  assert.equal(calls[1].employeeToken,'employee-token');
  assert.equal(calls[2].employeeToken,undefined);
});

test('employee logout revokes the server session and clears local credentials',async()=>{
  const a=app();a.run('var calls=[];postToBackend=async p=>{calls.push(p);return {ok:true}}');
  await a.run('logoutCurrentSession()');
  assert.equal(a.run('calls[0].action'),'employeeLogout');
  assert.equal(a.run('getEmployeeSession()'),null);
  assert.equal(a.run('state.sessionRole'),'');
});

test('valid session restores without asking for a password, expired session cannot',async()=>{
  for (const authenticated of [true,false]) {
    const a=app();a.run('state.sessionRole="";setStoredPortalRole("employee")');
    a.context.fetch=async()=>({ok:true,text:async()=>JSON.stringify({ok:true,isRegistered:true,isAuthenticated:authenticated,employeeName:'Alex',deviceUUID:'uuid'})});
    assert.equal(await a.run('restoreSessionFromStorage()'),authenticated);
    assert.equal(a.run('state.sessionRole'),authenticated?'employee':'');
    if (!authenticated) assert.equal(a.run('getEmployeeSession()'),null);
  }
});

test('mismatched setup passwords cannot be submitted',async()=>{
  const a=app();a.run('clearEmployeeSession();state.sessionRole="";var calls=0;postToBackend=async()=>{calls++;return {isRegistered:true,requiresPasswordSetup:true}}');
  await a.run('showEmployeeEntry()');
  a.elements.get('employee-password').value='new-password';
  a.elements.get('employee-confirm-password').value='different-password';
  await a.run('handleEmployeeAuthSubmit({preventDefault(){}})');
  assert.equal(a.run('calls'),1);
  assert.match(a.elements.get('auth-message').textContent,/do not match/);
});

test('one punch disables the button and ignores concurrent taps',async()=>{
  const a=app();
  a.run('var finishLocation;var calls=0;getPublicIP=()=>{throw new Error("IP lookup must not run when coordinates are available")};getCurrentPosition=()=>{calls++;return new Promise(resolve=>{finishLocation=resolve})};fetchNetworkTimestamp=async()=>1;postToBackend=async()=>({ok:true});');
  const pending=a.run('handlePunch()');
  assert.equal(a.elements.get('punch-btn').disabled,true);
  assert.equal(a.elements.get('punch-btn')['aria-busy'],'true');
  await a.run('handlePunch()');
  assert.equal(a.run('calls'),1);
  a.run('finishLocation({coords:{latitude:1,longitude:1,accuracy:1}})');await pending;
  assert.equal(a.elements.get('punch-btn').disabled,false);
  assert.equal('aria-busy' in a.elements.get('punch-btn'),false);
});

test('lost punch response is checked with the server and an explicit rejection remains failed',async()=>{
  for(const rejected of [false,true]) {
    const a=app();a.run(READY);
    a.context.fetch=async(url,options)=>{
      const action=options&&options.body?JSON.parse(options.body).action:'';
      if(action==='punch'){if(!rejected)throw new Error('network');return {ok:true,text:async()=>JSON.stringify({ok:false,message:'Not allowed'})};}
      throw new Error('network');
    };
    await a.run('handlePunch()');
    const error=a.elements.get('punch-error');
    assert.equal(error.hidden,false);
    if(rejected) assert.equal(error.textContent,'Not allowed');
    else assert.match(error.textContent,/could not confirm/i);
  }
});

test('a lost punch response that the server did record is shown as recorded',async()=>{
  const a=app();a.run(READY);
  a.context.fetch=async(url,options)=>{
    const action=JSON.parse(options.body).action;
    if(action==='punch') throw new Error('network');
    return {ok:true,text:async()=>JSON.stringify({ok:true,isRegistered:true,isAuthenticated:true,employeeName:'Alex',deviceUUID:'uuid',serverTime:'2026-10-05T01:05:00.000Z',shift:{isOpen:true,startedAt:'2026-10-05T01:00:00.000Z',missingClockOut:false}})};
  };
  await a.run('handlePunch()');
  assert.equal(a.elements.get('stage').dataset.state,'working');
  assert.match(a.elements.get('punch-note').textContent,/clock-in was recorded/i);
  assert.equal(a.elements.get('punch-error').hidden,true);
});

test('a punch the server rejects as out of step resyncs the screen to the server state',async()=>{
  const a=app();a.run(READY);
  a.context.fetch=async(url,options)=>{
    const action=JSON.parse(options.body).action;
    if(action==='punch') return {ok:true,text:async()=>JSON.stringify({ok:false,message:'You are already clocked in'})};
    return {ok:true,text:async()=>JSON.stringify({ok:true,isRegistered:true,isAuthenticated:true,employeeName:'Alex',deviceUUID:'uuid',serverTime:'2026-10-05T01:05:00.000Z',shift:{isOpen:true,startedAt:'2026-10-05T01:00:00.000Z',missingClockOut:false}})};
  };
  await a.run('handlePunch()');
  assert.equal(a.elements.get('punch-error').textContent,'You are already clocked in');
  assert.equal(a.elements.get('stage').dataset.state,'working');
});

test('public IP timeout uses dual-stack fallback before submitting one punch',async()=>{
  const a=app();const lookups=[];const delays=[];const punches=[];
  a.context.setTimeout=(callback,delay)=>{delays.push(delay);return setTimeout(callback,0);};
  a.context.navigator.geolocation={getCurrentPosition(_resolve,reject){reject(new Error('location unavailable'));}};
  a.context.fetch=async(url,options)=>{
    lookups.push(url);
    if(url==='https://api.ipify.org?format=json') return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Object.assign(new Error('fetch is aborted'),{name:'AbortError'}))));
    if(url==='https://api64.ipify.org?format=json') return {ok:true,json:async()=>({ip:'2001:db8::1'})};
    if(options&&options.method==='POST') {punches.push(JSON.parse(options.body));return {ok:true,text:async()=>JSON.stringify({ok:true})};}
    return {ok:true,text:async()=>JSON.stringify({ok:true,serverTimestampMs:Date.now()})};
  };
  await a.run('handlePunch()');
  assert.match(a.elements.get('punch-note').textContent,/Clocked in/);
  assert.deepEqual(lookups.slice(0,2),['https://api.ipify.org?format=json','https://api64.ipify.org?format=json']);
  assert.equal(punches.length,1);
  assert.equal(punches[0].ipAddress,'2001:db8::1');
  assert.equal(delays.reduce((sum,value)=>sum+value,0),15000);
});

test('all public IP timeouts send no punch and restore the button with actionable feedback',async()=>{
  const a=app();let lookups=0;
  a.context.setTimeout=callback=>setTimeout(callback,0);
  a.context.navigator.geolocation={getCurrentPosition(_resolve,reject){reject(new Error('location unavailable'));}};
  a.context.fetch=async(url,options)=>{
    assert.match(url,/^https:\/\/api(?:64)?\.ipify\.org/);
    lookups++;
    return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Object.assign(new Error('fetch is aborted'),{name:'AbortError'}))));
  };
  await a.run('handlePunch()');
  assert.equal(lookups,2);
  const result=a.elements.get('punch-error').textContent;
  assert.match(result,/Could not get your public IP address/);
  assert.match(result,/No punch was submitted/);
  assert.doesNotMatch(result,/fetch is aborted/);
  assert.equal(a.elements.get('punch-btn').disabled,false);
});

test('the stage follows the Shift state the server reports',()=>{
  const a=app();
  a.run('enterEmployeePortal({employeeName:"Alex",deviceUUID:"uuid",token:"t",serverTime:"2026-10-05T03:00:00.000Z",shift:{isOpen:true,startedAt:"2026-10-05T01:00:00.000Z",missingClockOut:false}})');
  assert.equal(a.elements.get('stage').dataset.state,'working');
  assert.equal(a.elements.get('state-headline').textContent,'Working');
  assert.equal(a.elements.get('punch-btn').textContent,'Clock out');
  assert.match(a.elements.get('state-detail').textContent,/2h 00m/);
  a.run('applyShift({isOpen:false,startedAt:"",missingClockOut:false},"2026-10-05T10:00:00.000Z");renderPunchStage()');
  assert.equal(a.elements.get('stage').dataset.state,'out');
  assert.equal(a.elements.get('state-headline').textContent,'Off the clock');
  assert.equal(a.elements.get('punch-btn').textContent,'Clock in');
});

test('a Missing clock-out is explained with a path to a Correction',()=>{
  const a=app();
  a.run('enterEmployeePortal({employeeName:"Alex",deviceUUID:"uuid",token:"t",serverTime:"2026-10-06T10:00:00.000Z",shift:{isOpen:false,startedAt:"2026-10-05T01:00:00.000Z",missingClockOut:true}})');
  assert.equal(a.elements.get('stage').dataset.state,'out');
  const detail=a.elements.get('state-detail');
  assert.ok(detail.children.some(child=>typeof child==='string'&&/No clock-out was recorded/.test(child)));
  assert.ok(detail.children.some(child=>child.dataset&&child.dataset.employeeMode==='correction'));
});

test('an Open shift older than 24 hours is shown as a Missing clock-out without waiting for a reload',()=>{
  const a=app();
  a.run('enterEmployeePortal({employeeName:"Alex",deviceUUID:"uuid",token:"t",serverTime:"2026-10-05T01:30:00.000Z",shift:{isOpen:true,startedAt:"2026-10-05T01:00:00.000Z",missingClockOut:false}})');
  assert.equal(a.elements.get('stage').dataset.state,'working');
  a.run('state.serverOffsetMs=Date.parse("2026-10-06T01:01:00Z")-Date.now();renderStateDetail()');
  assert.equal(a.elements.get('stage').dataset.state,'out');
});

test('sub-pages replace the stage and the back link returns to it',()=>{
  const a=app();
  a.run('enterEmployeePortal({employeeName:"Alex",deviceUUID:"uuid",token:"t",shift:null});loadEmployeeCorrections=async()=>{};navigateEmployee("correction")');
  assert.equal(a.elements.get('stage').hidden,true);
  assert.equal(a.elements.get('employee-shell').hidden,false);
  assert.equal(a.elements.get('subpage-title').textContent,'Correction');
  a.run('navigateEmployee("punch")');
  assert.equal(a.elements.get('stage').hidden,false);
  assert.equal(a.elements.get('employee-shell').hidden,true);
});


test('payroll audit shows adjustment values, provenance and warnings safely',()=>{
  const a=app();
  a.run('renderPayrollAudit({adjustments:[{adjustmentId:"adj",date:"2026-10-01",workHours:7,reason:"<review>",admin:"Boss",createdAt:"2026-10-02"}],terms:{salaryVersion:{versionId:"salary-1",effectiveMonth:"2026-10-01",provenance:"baseline"},warnings:["Unverified baseline"]},warnings:["Missing clock out"]})');
  const html=a.elements.get('payroll-audit').innerHTML;
 for(const text of ['adj','Worked hours: 7','&lt;review&gt;','Boss','salary-1','Unverified baseline','Missing clock out']) assert.ok(html.includes(text),text);
});

test('historical payroll dropdown includes archived employees regardless of active list',async()=>{
  const a=app();
  a.elements.set('payroll-employee',{value:'old',innerHTML:''});
  a.run('employees=[{employeeId:"active",name:"Active"}];var calls=[];postToBackend=async p=>{calls.push(p);return p.action==="adminGetEmployees"?{employees:[{employeeId:"old",name:"Former",status:"archived"}]}:{report:{summary:{},days:[],adjustments:[]}}}');
  await a.run('loadPayroll()');
  assert.equal(a.run('calls[0].status'),'all');
  assert.equal(a.run('calls[1].employeeId'),'old');
  assert.match(a.elements.get('payroll-employee').innerHTML,/Former \(Archived\)/);
});

test('terms changes allow a blank reason and require explicit backdate confirmation',()=>{
  const a=app();a.run('localToday=()=>"2026-10-23"');
  a.elements.get('employee-id-input').value='emp';
  a.run('initializeTermsDates()');
  assert.equal(a.elements.get('employee-salary-effective').value,'2026-11');
  assert.equal(a.run('termsChangeFields(true,false,false).reason'),'');
  a.elements.get('employee-terms-reason').value='Documented correction';
  a.elements.get('employee-salary-effective').value='2026-10';
  a.context.window.confirm=()=>false;
  assert.throws(()=>a.run('termsChangeFields(true,false,false)'),/cancelled/);
  a.context.window.confirm=()=>true;
  assert.equal(a.run('termsChangeFields(true,false,false).allowBackdate'),true);
});

test('new employee historical salary uses confirmed frontend payload accepted by GAS',async()=>{
  const {createGas}=require('./helpers/gas');
  const gas=createGas();
  vm.runInContext('termsToday_=()=>"2026-10-24"',gas.context);
  const a=app();
  a.run('localToday=()=>"2026-10-24";loadEmployees=async()=>{}');
  a.elements.get('employee-name-input').value='Historical hire';
  a.elements.get('employee-salary-input').value='5200';
  a.elements.get('employee-schedule-input').value='mon-sat';
  a.context.document.getElementById('employee-salary-effective').value='2026-09';
  a.context.document.getElementById('employee-schedule-effective').value='2026-10-24';
  a.context.document.getElementById('employee-terms-reason').value='Verified hire terms';
  let confirmations=0;
  a.context.window.confirm=()=>{confirmations++;return true;};
  a.context.postToBackend=async payload=>{
    const {token,...request}=payload;
    const result=gas.admin(request);
    if(!result.ok) throw new Error(result.message);
    return result;
  };
  await a.run('saveEmployee()');
  assert.equal(confirmations,1);
  assert.equal(gas.sheets.get('SalaryHistory').data.at(-1)[2],'2026-09-01');
});

test('Taipei effective dates are ISO even when locale date formatting uses slashes',()=>{
  const a=app();
  a.context.Intl={DateTimeFormat:class {
    constructor(locale,options){assert.equal(options.timeZone,'Asia/Taipei');}
    format(){return '10/24/2026';}
    formatToParts(){return [{type:'month',value:'10'},{type:'literal',value:'/'},{type:'day',value:'24'},{type:'literal',value:'/'},{type:'year',value:'2026'}];}
  }};
  assert.equal(a.run('localToday()'),'2026-10-24');
  a.run('initializeTermsDates()');
  assert.equal(a.elements.get('employee-salary-effective').value,'2026-10');
  assert.equal(a.elements.get('employee-schedule-effective').value,'2026-10-24');
});

test('new employee save does not treat a blank stored id as the employee being edited', async () => {
  const a = app();
  a.run('loadEmployees=async()=>{};localToday=()=>"2026-10-24";employees=[{employeeId:"",name:"Legacy",monthlySalary:5200,scheduleGroupId:"mon-sat",status:"active"}];');
  a.elements.get('employee-name-input').value = 'New hire';
  a.elements.get('employee-salary-input').value = '5200';
  a.elements.get('employee-schedule-input').value = 'mon-sat';
  a.context.document.getElementById('employee-salary-effective').value = '2026-10';
  a.context.document.getElementById('employee-schedule-effective').value = '2026-10-24';
  let calls = 0;
  a.context.window.confirm = () => { throw new Error('confirmation should not be required'); };
  a.context.postToBackend = async () => { calls += 1; return {}; };
  await a.run('saveEmployee()');
  assert.equal(calls, 1);
});

test('new employee current-month salary does not require historical confirmation',()=>{
  const a=app();a.run('localToday=()=>"2026-10-24"');
  a.context.document.getElementById('employee-terms-reason').value='Initial terms';
  let confirmations=0;a.context.window.confirm=()=>{confirmations++;return true;};
  const fields=a.run('termsChangeFields(true,true,false)');
  assert.equal(fields.allowBackdate,false);
  assert.equal(confirmations,0);
});

test('retry IDs remain stable for one operation and change with input',()=>{
  const a=app();a.run('var serial=0;generateUUID=()=>String(++serial);var store={};');
  const first=a.run('stableSubmissionId(store,{time:"09:00"})');
  assert.equal(a.run('stableSubmissionId(store,{time:"09:00"})'),first);
  assert.notEqual(a.run('stableSubmissionId(store,{time:"09:01"})'),first);
});

test('new UI blocks writes until API version 2 handshake completes',async()=>{
  const a=app();a.run('state.backendApiVersion=0');
  let calls=0;a.context.fetch=async()=>{calls++;return {ok:true,text:async()=>JSON.stringify({ok:true,apiVersion:2,config:{}})};};
  await assert.rejects(a.run('postToBackend({action:"punch"})'),/Backend update required/);
  assert.equal(calls,0);
  await a.run('fetchPublicConfig()');await a.run('postToBackend({action:"punch"})');
  assert.equal(calls,2);
});

test('same-value historical salary correction explicitly uses terms endpoint only',async()=>{
  const a=app();a.run('localToday=()=>"2026-10-23";var calls=[];postToBackend=async p=>{calls.push(p);return {}};loadEmploymentTerms=async()=>{}');
  a.context.window.confirm=()=>true;
  a.context.document.getElementById('historical-terms-form').dataset.employeeId='archived';
  a.context.document.getElementById('historical-terms-salary').value='5200';
  a.context.document.getElementById('historical-terms-month').value='2026-01';
  a.context.document.getElementById('historical-terms-reason').value='Verified old payslip';
  await a.run('saveHistoricalTerms()');
  const payload=a.run('calls[0]');
  assert.equal(payload.action,'adminSaveEmploymentTerms');assert.equal(payload.monthlySalary,5200);
  assert.equal(payload.salaryEffectiveDate,'2026-01-01');assert.equal(payload.allowBackdate,true);
  assert.equal(payload.reason,'Verified old payslip');assert.equal(payload.scheduleGroupId,undefined);
});

test('one payroll adjustment form saves only supplied fields and keeps a reason',async()=>{
  const a=app();
  a.run('var calls=[];postToBackend=async p=>{calls.push(p);return {ok:true}};loadPayroll=async()=>{};openPayrollAdjustment({date:"2026-10-01",workedHours:8,absenceDays:0},"e1",2026,10)');
  assert.equal(a.elements.get('payroll-adjustment-dialog').open,true);
  a.elements.get('payroll-adjustment-pay').value='50';
  a.elements.get('payroll-adjustment-reason').value='Reviewed allowance';
  await a.run('savePayrollAdjustment()');
  const payload=a.run('calls[0]');
  assert.equal(payload.action,'adminSaveMonthlyAdjustment');
  assert.equal(payload.employeeId,'e1');
  assert.equal(payload.date,'2026-10-01');
  assert.equal(payload.payAmount,50);
  assert.equal(payload.reason,'Reviewed allowance');
  assert.equal(payload.workHours,undefined);
  assert.equal(payload.absenceDays,undefined);
  assert.equal(a.elements.get('payroll-adjustment-dialog').open,false);
});

const adminToday = (overrides = {}) => ({
  date: '2026-10-06', today: '2026-10-06', serverTime: '2026-10-06T04:00:00.000Z',
  counts: { leaves: 1, corrections: 1, missingClockOuts: 1, review: 3 },
  attention: {
    leaves: [{ requestId: 'l1', employeeName: 'Riley', leaveType: 'annual', startDate: '2026-10-08', endDate: '2026-10-09', dayPart: 'am', durationNeedsVerification: false }],
    corrections: [{ requestId: 'c1', employeeName: 'Alex', date: '2026-10-06', time: '08:55', punchType: 'in' }],
    missingClockOuts: [{ employeeId: 'e7', employeeName: 'Jamie', startedAt: '2026-10-02T01:00:00.000Z' }],
  },
  people: [
    { employeeId: 'e1', name: 'Alex', state: 'working', since: '2026-10-06T01:00:00.000Z', until: '', missingClockOut: false, leaveType: '', leaveDayPart: '' },
    { employeeId: 'e2', name: 'Sam', state: 'done', since: '2026-10-06T01:00:00.000Z', until: '2026-10-06T03:00:00.000Z', missingClockOut: false, leaveType: '', leaveDayPart: '' },
    { employeeId: 'e7', name: 'Jamie', state: 'done', since: '2026-10-02T01:00:00.000Z', until: '', missingClockOut: true, leaveType: '', leaveDayPart: '' },
    { employeeId: 'e3', name: 'Riley', state: 'leave', since: '', until: '', missingClockOut: false, leaveType: 'annual', leaveDayPart: 'full' },
  ],
  ...overrides,
});

const texts = node => [node.textContent || '', ...(node.children || []).flatMap(child => typeof child === 'string' ? [child] : texts(child))].filter(Boolean);

test('Today leads with how many things need review and says All clear when nothing does', () => {
  const a = app();
  a.context.__data = adminToday();
  a.run('state.todayData=__data;renderToday()');
  assert.equal(a.elements.get('today-headline').textContent, '3 to review');
  assert.equal(a.elements.get('today-subline').textContent, '1 leave request · 1 correction · 1 missing clock-out');
  assert.equal(a.elements.get('requests-badge').textContent, '3');
  assert.equal(a.elements.get('requests-badge').hidden, false);
  a.context.__clear = adminToday({ counts: { leaves: 0, corrections: 0, missingClockOuts: 0, review: 0 }, attention: { leaves: [], corrections: [], missingClockOuts: [] } });
  a.run('state.todayData=__clear;renderToday()');
  assert.equal(a.elements.get('today-headline').textContent, 'All clear');
  assert.equal(a.elements.get('today-subline').textContent, 'Nothing is waiting for you.');
  assert.equal(a.elements.get('requests-badge').hidden, true);
});

test('Today attention cards open the screen where the admin resolves each one', () => {
  const a = app();
  a.context.__data = adminToday();
  a.run('state.todayData=__data;renderToday()');
  const cards = a.elements.get('today-attention').children;
  assert.deepEqual(cards.map(card => card.dataset.adminView), ['leaves', 'leaves', 'leaves']);
  assert.equal(cards[0].dataset.addPunchEmployee, 'e7');
  assert.match(texts(cards[0]).join('|'), /Missing clock-out.*Jamie/);
  assert.match(texts(cards[1]).join('|'), /Riley.*8 Oct – 9 Oct.*Annual leave.*Morning/s);
  assert.match(texts(cards[2]).join('|'), /Clock in · 6 Oct 08:55/);
});

test('Today never shows a leave with an unknown duration as a confirmed day', () => {
  const a = app();
  a.context.__data = adminToday({ attention: { leaves: [{ requestId: 'l2', employeeName: 'Pat', leaveType: 'annual', startDate: '2026-10-09', endDate: '2026-10-09', dayPart: '', durationNeedsVerification: true }], corrections: [], missingClockOuts: [] }, counts: { leaves: 1, corrections: 0, missingClockOuts: 0, review: 1 } });
  a.run('state.todayData=__data;renderToday()');
  assert.match(texts(a.elements.get('today-attention').children[0]).join('|'), /Duration needs verification/);
});

test('Today offers a link to Requests when more items wait than the cards show', () => {
  const a = app();
  a.context.__data = adminToday({ counts: { leaves: 14, corrections: 1, missingClockOuts: 1, review: 16 } });
  a.run('state.todayData=__data;renderToday()');
  const cards = a.elements.get('today-attention').children;
  assert.equal(cards[cards.length - 1].textContent, '13 more in Requests');
  assert.equal(cards[cards.length - 1].dataset.adminView, 'leaves');
});

test('Today groups people by what they are doing and flags a missing clock-out', () => {
  const a = app();
  a.context.__data = adminToday();
  a.run('state.todayData=__data;renderToday()');
  const groups = a.elements.get('today-groups').children;
  assert.deepEqual(groups.map(group => group.children[0].textContent.replace(/\d+$/, '')), ['Working', 'Done', 'On leave']);
  const all = texts(a.elements.get('today-groups')).join('|');
  assert.match(all, /Alex/);
  assert.match(all, /No clock-out/);
  assert.match(all, /Annual leave · Full day/);
});

test('Today names its groups for a past day and a future day', () => {
  const past = app();
  past.context.__data = adminToday({ date: '2026-10-05', people: [{ name: 'Sam', state: 'done', since: '2026-10-05T01:00:00.000Z', until: '2026-10-05T09:00:00.000Z' }, { name: 'Taylor', state: 'notIn' }] });
  past.run('state.todayData=__data;renderToday()');
  assert.deepEqual(past.elements.get('today-groups').children.map(group => group.children[0].textContent.replace(/\d+$/, '')), ['Worked', 'No punch']);
  assert.equal(past.elements.get('today-reset').hidden, false);
  const future = app();
  future.context.__data = adminToday({ date: '2026-10-08', people: [{ name: 'Taylor', state: 'notIn' }] });
  future.run('state.todayData=__data;renderToday()');
  assert.deepEqual(future.elements.get('today-groups').children.map(group => group.children[0].textContent.replace(/\d+$/, '')), ['Scheduled']);
});

test('the date buttons ask the server for the neighbouring day', async () => {
  const a = app();
  a.context.__data = adminToday();
  a.run('state.sessionRole="admin";state.todayData=__data;var asked=[];postToBackend=async p=>{asked.push(p.date||"");return __data};');
  a.run('shiftTodayDate(-1)');
  await tick();
  a.run('shiftTodayDate(1)');
  await tick();
  assert.equal(a.run('asked[0]'), '2026-10-05');
  assert.equal(a.run('asked.length'), 2);
});

test('each admin destination shows its own panels, title and back arrow', () => {
  const a = app();
  const expectations = {
    today: { panels: ['admin-today-panel'], title: 'Today', headerHidden: true, back: false },
    leaves: { panels: ['admin-requests-panel'], title: 'Requests', headerHidden: false, back: false },
    corrections: { panels: ['admin-requests-panel'], title: 'Requests', headerHidden: false, back: false },
    employees: { panels: ['admin-employees-panel', 'admin-schedules-panel'], title: 'People', headerHidden: false, back: false },
    person: { panels: ['admin-person-panel'], title: 'Person', headerHidden: false, back: true },
    'schedule-edit': { panels: ['admin-schedule-edit-panel'], title: 'Schedule', headerHidden: false, back: true },
    payroll: { panels: ['admin-payroll-panel'], title: 'Payroll', headerHidden: false, back: false },
    more: { panels: ['admin-more-panel'], title: 'More', headerHidden: false, back: false },
    logs: { panels: ['admin-logs-panel'], title: 'Attendance', headerHidden: false, back: true },
    calendar: { panels: ['admin-calendar-panel'], title: 'Calendar', headerHidden: false, back: true },
    config: { panels: ['admin-config-panel'], title: 'Settings', headerHidden: false, back: true },
  };
  const allPanels = ['admin-today-panel', 'admin-more-panel', 'admin-employees-panel', 'admin-person-panel', 'admin-schedule-edit-panel', 'admin-schedules-panel', 'admin-config-panel', 'admin-logs-panel', 'admin-requests-panel', 'admin-calendar-panel', 'admin-payroll-panel'];
  for (const [view, expected] of Object.entries(expectations)) {
    a.run(`state.adminView="${view}";renderAdminShell()`);
    for (const id of allPanels) assert.equal(a.elements.get(id).hidden, !expected.panels.includes(id), `${view}: ${id}`);
    assert.equal(a.elements.get('admin-page-title').textContent, expected.title, view);
    assert.equal(a.elements.get('admin-page-header').hidden, expected.headerHidden, view);
    assert.equal(a.elements.get('admin-back-link').hidden, !expected.back, view);
  }
});

test('opening a destination loads everything its panels need', async () => {
  const a = app();
  a.run('state.sessionRole="admin";var loaded=[];loadEmployees=async()=>{loaded.push("employees")};loadSchedules=async()=>{loaded.push("schedules")};loadAdminRequests=async()=>{loaded.push("requests")};refreshRequestsBadge=async()=>{};setAdminToken("t")');
  await a.run('navigateAdmin("leaves")');
  await tick();
  assert.deepEqual([...a.run('loaded')], ['requests']);
  a.run('loaded.length=0');
  await a.run('navigateAdmin("employees")');
  await tick();
  assert.deepEqual([...a.run('loaded')].sort(), ['employees', 'schedules']);
  assert.equal(a.run('state.adminView'), 'employees');
});

test('the Requests badge caps at 99+ and hides at zero', () => {
  const a = app();
  a.run('setRequestsBadge(120)');
  assert.equal(a.elements.get('requests-badge').textContent, '99+');
  a.run('setRequestsBadge(0)');
  assert.equal(a.elements.get('requests-badge').hidden, true);
});

test('the admin lands on Today unless a view is asked for', () => {
  const a = app();
  assert.equal(a.run('getAdminView()'), 'today');
  a.context.window.location = new URL('https://tapin.test/?role=admin&view=payroll');
  assert.equal(a.run('getAdminView()'), 'payroll');
  a.context.window.location = new URL('https://tapin.test/?role=admin&view=nonsense');
  assert.equal(a.run('getAdminView()'), 'today');
});


// ---------- Requests ----------
const everyNode = node => [node, ...(node.children || []).filter(child => typeof child !== 'string').flatMap(everyNode)];
const findButton = (root, label) => everyNode(root).find(node => node.textContent === label);
const click = node => node.listeners.click();
const submit = node => node.listeners.submit({ preventDefault() {} });

const leaveRequest = (overrides = {}) => ({ kind: 'leave', requestId: 'l1', employeeId: 'e1', employeeName: 'Riley', status: 'pending', submittedAt: '2026-10-01T02:00:00.000Z', reason: 'Family event', leaveType: 'annual', startDate: '2026-10-08', endDate: '2026-10-09', dayPart: 'am', durationNeedsVerification: false, hasProof: false, ...overrides });
const correctionRequest = (overrides = {}) => ({ kind: 'correction', requestId: 'c1', employeeId: 'e2', employeeName: 'Sam', status: 'pending', submittedAt: '2026-10-02T02:00:00.000Z', reason: 'Forgot', date: '2026-10-05', time: '09:00', punchType: 'in', origin: 'employee', ...overrides });

function requestsApp(requests, extra = {}) {
  const a = app();
  a.context.__page = { requests, nextCursor: '', missingClockOuts: [], pendingCount: requests.filter(item => item.status === 'pending').length, ...extra };
  a.run('state.sessionRole="admin";var calls=[];refreshRequestsBadge=async()=>{};postToBackend=async p=>{calls.push(p);return p.action==="adminGetRequests"?__page:{ok:true,employees:[{employeeId:"e1",name:"Riley"},{employeeId:"e2",name:"Sam"}]}}');
  return a;
}

test('Requests loads the pending queue with Missing clock-outs on top and pages onward', async () => {
  const a = requestsApp([leaveRequest(), correctionRequest()], { nextCursor: 'next', missingClockOuts: [{ employeeId: 'e7', employeeName: 'Jamie', startedAt: '2026-10-02T01:00:00.000Z' }] });
  await a.run('loadAdminRequests()');
  const cards = a.elements.get('requests-list').children;
  assert.deepEqual(cards.map(card => card.dataset.kind), ['missing', 'leave', 'correction']);
  assert.equal(a.run('calls[0].status'), 'pending');
  assert.equal(a.elements.get('requests-load-more').hidden, false);
  assert.equal(a.elements.get('requests-pending-count').textContent, '2');
  assert.equal(a.elements.get('requests-badge').textContent, '3');
  a.context.__page = { requests: [leaveRequest({ requestId: 'l2' })], nextCursor: '', missingClockOuts: [], pendingCount: 2 };
  await a.run('loadAdminRequests(true)');
  assert.equal(a.run('calls[1].cursor'), 'next');
  assert.equal(a.elements.get('requests-list').children.length, 4);
  assert.equal(a.elements.get('requests-load-more').hidden, true);
});

test('an empty queue says nothing is waiting', async () => {
  const a = requestsApp([]);
  await a.run('loadAdminRequests()');
  assert.equal(a.elements.get('requests-empty').hidden, false);
  assert.match(a.elements.get('requests-empty').textContent, /Nothing is waiting/);
});

test('the filter chips reload the list for that status and ignore unknown ones', async () => {
  const a = requestsApp([]);
  a.run('setRequestsFilter("approved")');
  await tick();
  assert.equal(a.run('calls[0].status'), 'approved');
  a.run('setRequestsFilter("bogus")');
  await tick();
  assert.equal(a.run('calls.length'), 1);
  assert.equal(a.run('state.requestsFilter'), 'approved');
});

test('a card shows what the admin needs to decide', async () => {
  const a = requestsApp([leaveRequest({ hasProof: true, leaveType: 'sick' }), correctionRequest({ origin: 'admin', reviewedBy: 'boss', status: 'approved' })]);
  await a.run('loadAdminRequests()');
  const [leaveCard, correctionCard] = a.elements.get('requests-list').children;
  const leaveText = texts(leaveCard).join('|');
  assert.match(leaveText, /Riley/);
  assert.match(leaveText, /8 Oct 2026 – 9 Oct 2026.*Sick leave.*Morning/);
  assert.match(leaveText, /Family event/);
  assert.ok(findButton(leaveCard, 'View proof'));
  assert.match(texts(correctionCard).join('|'), /Clock in · 5 Oct 2026 09:00/);
  assert.match(texts(correctionCard).join('|'), /Added by.*boss/);
});

test('a pending leave with an unknown duration cannot be approved', async () => {
  const a = requestsApp([leaveRequest({ dayPart: '', durationNeedsVerification: true })]);
  await a.run('loadAdminRequests()');
  const card = a.elements.get('requests-list').children[0];
  assert.match(texts(card).join('|'), /needs verification before it can be approved/);
  assert.equal(findButton(card, 'Approve leave').disabled, true);
});

test('approving is one tap and the card shows the new status where it stood', async () => {
  const a = requestsApp([leaveRequest(), correctionRequest()]);
  await a.run('loadAdminRequests()');
  const [leaveCard, correctionCard] = a.elements.get('requests-list').children;
  await click(findButton(leaveCard, 'Approve leave'));
  await tick();
  const sent = a.run('calls.find(p=>p.action==="adminUpdateLeaveStatus")');
  assert.equal(sent.status, 'approved');
  assert.equal(sent.requestId, 'l1');
  assert.ok(leaveCard.replacedBy, 'the card was replaced in place');
  assert.match(texts(leaveCard.replacedBy).join('|'), /Approved/);
  assert.equal(findButton(leaveCard.replacedBy, 'Approve leave'), undefined);
  await click(findButton(correctionCard, 'Approve correction'));
  await tick();
  assert.equal(a.run('calls.find(p=>p.action==="adminUpdateCorrection")').status, 'approved');
});

test('rejecting allows a blank review note', async () => {
  const a = requestsApp([leaveRequest()]);
  await a.run('loadAdminRequests()');
  const card = a.elements.get('requests-list').children[0];
  click(findButton(card, 'Reject'));
  const form = card.children.find(child => child.className === 'request-note-form');
  assert.ok(form, 'a note form opened');
  const field = form.children[0];
  field.value = '   ';
  await submit(form);
  await tick();
  const sent = a.run('calls.find(p=>p.action==="adminUpdateLeaveStatus")');
  assert.equal(sent.status, 'rejected');
  assert.equal(sent.reviewNote, '');
  assert.match(texts(card.replacedBy).join('|'), /Rejected/);
});

test('a decision the server refuses leaves the card in place and says why', async () => {
  const a = requestsApp([leaveRequest()]);
  await a.run('loadAdminRequests()');
  a.run('postToBackend=async()=>{throw new Error("Approved leave exceeds scheduled hours")}');
  const card = a.elements.get('requests-list').children[0];
  const approve = findButton(card, 'Approve leave');
  await click(approve);
  await tick();
  assert.equal(card.replacedBy, undefined);
  assert.match(texts(card).join('|'), /exceeds scheduled hours/);
  assert.equal(approve.disabled, false);
});

test('cancelling approved leave needs a second tap', async () => {
  const a = requestsApp([leaveRequest({ status: 'approved' })]);
  await a.run('loadAdminRequests()');
  a.context.__page = { requests: [], nextCursor: '', missingClockOuts: [], pendingCount: 0 };
  const card = a.elements.get('requests-list').children[0];
  const cancel = findButton(card, 'Cancel leave');
  click(cancel);
  assert.equal(a.run('calls.some(p=>p.action==="adminUpdateLeaveStatus")'), false);
  assert.match(cancel.textContent, /Tap again/);
  click(cancel);
  await tick();
  assert.equal(a.run('calls.find(p=>p.action==="adminUpdateLeaveStatus")').status, 'cancelled');
});

test('revoking a correction needs a reason and keeps one retry id for the same reason', async () => {
  const a = requestsApp([correctionRequest({ status: 'approved' })]);
  await a.run('loadAdminRequests()');
  const card = a.elements.get('requests-list').children[0];
  click(findButton(card, 'Revoke'));
  const form = card.children.find(child => child.className === 'request-note-form');
  form.children[0].value = 'Wrong time';
  await submit(form);
  await tick();
  const sent = a.run('calls.find(p=>p.action==="adminRevokeCorrection")');
  assert.equal(sent.reason, 'Wrong time');
  assert.equal(sent.submissionId, 'uuid');
  assert.match(texts(card.replacedBy).join('|'), /Revoked.*Wrong time/s);
});

test('replacing a revoked correction opens Add punch prefilled and linked to the source', async () => {
  const a = requestsApp([correctionRequest({ status: 'revoked' })]);
  await a.run('loadAdminRequests()');
  await click(findButton(a.elements.get('requests-list').children[0], 'Replace'));
  await tick();
  assert.equal(a.elements.get('add-punch-dialog').open, true);
  assert.equal(a.elements.get('admin-correction-replaces').value, 'c1');
  assert.equal(a.elements.get('admin-correction-time').value, '2026-10-05T09:00');
  assert.equal(a.elements.get('admin-correction-employee').value, 'e2');
  assert.equal(a.elements.get('admin-correction-direction').value, 'in');
});

test('a Missing clock-out card opens Add punch ready for a clock-out', async () => {
  const a = requestsApp([], { missingClockOuts: [{ employeeId: 'e7', employeeName: 'Jamie', startedAt: '2026-10-02T01:00:00.000Z' }] });
  await a.run('loadAdminRequests()');
  await click(findButton(a.elements.get('requests-list').children[0], 'Add clock-out'));
  await tick();
  assert.equal(a.elements.get('add-punch-dialog').open, true);
  assert.equal(a.elements.get('admin-correction-direction').value, 'out');
});

test('adding a punch sends a stable retry id, closes the dialog and refreshes the queue', async () => {
  const a = requestsApp([]);
  a.run('state.adminView="leaves"');
  const form = a.context.document.getElementById('admin-correction-form');
  a.context.document.getElementById('admin-correction-employee').value = 'e2';
  a.context.document.getElementById('admin-correction-time').value = '2026-10-05T18:00';
  a.context.document.getElementById('admin-correction-direction').value = 'out';
  a.context.document.getElementById('admin-correction-reason').value = ' Forgot to clock out ';
  a.context.document.getElementById('add-punch-dialog').open = true;
  await a.run('submitAddPunch(document.getElementById("admin-correction-form"))');
  const sent = a.run('calls.find(p=>p.action==="adminAddCorrection")');
  assert.deepEqual([sent.employeeId, sent.date, sent.time, sent.punchType, sent.reason, sent.submissionId], ['e2', '2026-10-05', '18:00', 'out', 'Forgot to clock out', 'uuid']);
  assert.equal(a.context.document.getElementById('add-punch-dialog').open, false);
  assert.equal(a.run('calls.some(p=>p.action==="adminGetRequests")'), true);
  assert.equal(form.dataset.busy, undefined);
});

test('a punch the server rejects stays in the dialog with the reason', async () => {
  const a = requestsApp([]);
  a.run('postToBackend=async()=>{throw new Error("A shift cannot be longer than 16 hours")}');
  a.context.document.getElementById('add-punch-dialog').open = true;
  a.context.document.getElementById('admin-correction-time').value = '2026-10-06T02:00';
  await a.run('submitAddPunch(document.getElementById("admin-correction-form"))');
  assert.equal(a.context.document.getElementById('add-punch-dialog').open, true);
  assert.match(a.context.document.getElementById('add-punch-error').textContent, /16 hours/);
});


// ---------- People ----------
const person = (overrides = {}) => ({ employeeId: 'e1', name: 'Alex Morgan', phone: '+60 12 345 6789', email: 'alex@example.com', deviceUUID: 'd1', scheduleGroupId: 'mon-fri', monthlySalary: 5200, status: 'active', ...overrides });

function peopleApp(list, states = {}) {
  const a = app();
  a.context.__people = list;
  a.context.__states = states;
  a.run('state.sessionRole="admin";employees=__people;state.peopleStates=__states;refreshRequestsBadge=async()=>{};loadEmploymentTerms=async()=>{};setAdminToken("t")');
  return a;
}

test('the People list shows each person with what they are doing now', () => {
  const a = peopleApp([person(), person({ employeeId: 'e2', name: 'Sam' }), person({ employeeId: 'e3', name: 'Riley' }), person({ employeeId: 'e4', name: 'Old Hand', status: 'archived' }), person({ employeeId: 'e5', name: 'Pat', phone: '123', email: '' })], {
    e1: { state: 'working', since: '2026-10-06T01:00:00.000Z' }, e2: { state: 'done' }, e3: { state: 'leave' },
  });
  a.run('renderPeople()');
  const rows = a.elements.get('people-list').children.map(item => item.children[0]);
  assert.deepEqual(rows.map(row => row.dataset.employeeId), ['e1', 'e2', 'e3', 'e4', 'e5']);
  const details = rows.map(row => row.children[2].textContent);
  assert.match(details[0], /^Working · since /);
  assert.deepEqual(details.slice(1), ['Done for today', 'On leave', 'Archived', '123']);
  assert.equal(rows[0].children[2].className, 'people-detail dot-working');
  assert.equal(rows[3].children[2].className, 'people-detail dot-archived');
  assert.equal(a.elements.get('people-empty').hidden, true);
});

test('an empty People list invites the admin to add someone', () => {
  const a = peopleApp([]);
  a.run('renderPeople()');
  assert.equal(a.elements.get('people-empty').hidden, false);
  assert.match(a.elements.get('people-empty').textContent, /Add the first one/);
  a.run('state.peopleFilter="archived";renderPeople()');
  assert.match(a.elements.get('people-empty').textContent, /No archived people/);
});

test('loading People pairs the list with live status and survives a failed status lookup', async () => {
  const a = peopleApp([]);
  a.run('scheduleGroups=[{groupId:"g"}];var calls=[];postToBackend=async p=>{calls.push(p.action+":"+(p.status||""));if(p.action==="adminGetEmployees")return {employees:[{employeeId:"e1",name:"Alex",status:"active"}]};throw new Error("status unavailable")}');
  await a.run('loadEmployees()');
  assert.deepEqual([...a.run('calls')], ['adminGetEmployees:active', 'adminGetToday:']);
  assert.equal(a.elements.get('people-list').children.length, 1);
  a.run('state.peopleFilter="archived";calls.length=0');
  await a.run('loadEmployees()');
  assert.deepEqual([...a.run('calls')], ['adminGetEmployees:archived'], 'archived people have no live status to fetch');
});

test('the People list appears before live status, and each thing is asked for once', async () => {
  const a = peopleApp([]);
  a.run('var calls=[],answerToday;postToBackend=p=>{calls.push(p.action);if(p.action==="adminGetToday")return new Promise(r=>{answerToday=r});return Promise.resolve(p.action==="adminGetEmployees"?{employees:[{employeeId:"e1",name:"Alex",phone:"123",status:"active"}]}:{groups:[{groupId:"g",name:"G",days:[]}]})}');
  a.run('var opening=loadAdminView("employees")');
  await tick();
  const detail = () => a.elements.get('people-list').children[0].children[0].children[2].textContent;
  assert.equal(detail(), '123', 'the list does not wait for live status');
  assert.deepEqual([...a.run('calls')].filter(name => name !== 'adminGetRequests').sort(), ['adminGetEmployees', 'adminGetScheduleGroups', 'adminGetToday']);
  a.run('answerToday({people:[{employeeId:"e1",state:"done"}]})');
  await a.run('opening');
  assert.equal(detail(), 'Done for today');
});

test('the People filter chips reload the list and ignore unknown values', async () => {
  const a = peopleApp([]);
  a.run('scheduleGroups=[{groupId:"g"}];var seen=[];postToBackend=async p=>{seen.push(p.status||p.action);return {employees:[],people:[]}}');
  a.run('setPeopleFilter("all")');
  await tick();
  a.run('setPeopleFilter("bogus")');
  await tick();
  assert.equal(a.run('state.peopleFilter'), 'all');
  assert.equal(a.run('seen[0]'), 'all');
  assert.equal(a.run('seen.filter(x=>x==="all").length'), 1);
});

test("opening a person fills their page and an empty page adds someone new", () => {
  const a = peopleApp([person()]);
  a.run('openPerson("e1")');
  assert.equal(a.run('state.adminView'), 'person');
  assert.equal(a.elements.get('admin-page-title').textContent, 'Alex Morgan');
  assert.equal(a.elements.get('employee-name-input').value, 'Alex Morgan');
  assert.equal(a.elements.get('employee-salary-input').value, 5200);
  assert.equal(a.elements.get('employee-device-input').value, 'd1');
  assert.equal(a.elements.get('employee-schedule-input').value, 'mon-fri');
  assert.equal(a.elements.get('save-employee-btn').textContent, 'Save changes');
  assert.equal(a.elements.get('person-history').hidden, false);
  assert.equal(a.elements.get('person-archive').hidden, false);
  assert.equal(a.elements.get('person-fields').disabled, false);
  a.run('openPerson("")');
  assert.equal(a.elements.get('admin-page-title').textContent, 'New person');
  assert.equal(a.elements.get('employee-id-input').value, '');
  assert.equal(a.elements.get('save-employee-btn').textContent, 'Add person');
  assert.equal(a.elements.get('person-history').hidden, true);
  assert.equal(a.elements.get('person-archive').hidden, true);
});

test('the URL never points at a person page that would be empty after a reload', () => {
  const a = peopleApp([person()]);
  const seen = [];
  a.context.window.history.replaceState = (_state, _title, url) => seen.push(new URL(url).searchParams.get('view'));
  a.run('openPerson("e1")');
  assert.deepEqual(seen, ['employees']);
  a.context.window.location = new URL('https://tapin.test/?role=admin&view=person');
  assert.equal(a.run('getAdminView()'), 'employees');
  a.context.window.location = new URL('https://tapin.test/?role=admin&view=schedule-edit');
  assert.equal(a.run('getAdminView()'), 'employees');
});

test("an archived person's profile is read-only and cannot be archived again", () => {
  const a = peopleApp([person({ status: 'archived' })]);
  a.run('openPerson("e1")');
  assert.equal(a.elements.get('person-fields').disabled, true);
  assert.equal(a.elements.get('save-employee-btn').hidden, true);
  assert.equal(a.elements.get('person-archive').hidden, true);
  assert.equal(a.elements.get('person-history').hidden, false);
});

test('archiving asks first, then sends the request and returns to the list', async () => {
  const a = peopleApp([person()]);
  a.run('var calls=[];postToBackend=async p=>{calls.push(p.action);return {}};openPerson("e1")');
  a.context.window.confirm = () => false;
  await a.run('archivePerson()');
  assert.equal(a.run('calls.length'), 0);
  assert.equal(a.run('state.adminView'), 'person');
  a.context.window.confirm = message => { assert.match(message, /Archive "Alex Morgan"/); return true; };
  await a.run('archivePerson()');
  assert.equal(a.run('calls[0]'), 'adminDeleteEmployee');
  assert.equal(a.run('state.adminView'), 'employees');
});

test('a person the server refuses to archive stays open with the reason', async () => {
  const a = peopleApp([person()]);
  a.run('postToBackend=async()=>{throw new Error("Employee not found")};openPerson("e1")');
  a.context.window.confirm = () => true;
  await a.run('archivePerson()');
  assert.equal(a.run('state.adminView'), 'person');
  assert.equal(a.elements.get('person-error').textContent, 'Employee not found');
});

test('a schedule that ends before it starts is shown as running into the next morning', () => {
  const a = app();
  assert.equal(a.run('scheduleDayText({weekday:1,start:"09:00",end:"18:00"})'), 'Mon 09:00–18:00');
  assert.equal(a.run('scheduleDayText({weekday:5,start:"22:00",end:"06:00"})'), 'Fri 22:00–06:00 (+1)');
  assert.equal(a.run('scheduleSummary({days:[{weekday:1,start:"22:00",end:"06:00"},{weekday:2,start:"22:00",end:"06:00"}]})'), 'Mon 22:00–06:00 (+1), Tue 22:00–06:00 (+1)');
  assert.equal(a.run('scheduleSummary({days:[]})'), 'No working days');
});

function dayRow(weekday, { checked = true, start = '09:00', end = '18:00' } = {}) {
  const parts = { '[data-weekday]': { checked, dataset: { weekday: String(weekday) } }, '[data-start]': { value: start }, '[data-end]': { value: end }, '.next-day-note': { hidden: true } };
  return { parts, querySelector(selector) { return parts[selector]; } };
}

test('the schedule form warns when a day ends the next morning', () => {
  const a = app();
  const rows = [dayRow(1, { start: '22:00', end: '06:00' }), dayRow(2), dayRow(3, { checked: false, start: '22:00', end: '06:00' }), dayRow(4, { start: '09:00', end: '09:00' })];
  a.selectors['#schedule-days .schedule-day'] = rows;
  a.run('refreshNextDayNotes()');
  assert.deepEqual(rows.map(row => row.parts['.next-day-note'].hidden), [false, true, true, false]);
});

test('editing a schedule fills its days, and only a custom schedule can be deleted', () => {
  const a = app();
  const rows = [1, 2, 3].map(weekday => dayRow(weekday));
  a.selectors['#schedule-days .schedule-day'] = rows;
  a.run('state.sessionRole="admin";refreshRequestsBadge=async()=>{};setAdminToken("t")');
  a.context.__group = { groupId: 'night', name: 'Night team', days: [{ weekday: 1, start: '22:00', end: '06:00' }, { weekday: 3, start: '21:00', end: '05:00' }] };
  a.run('openScheduleEdit(__group)');
  assert.equal(a.run('state.adminView'), 'schedule-edit');
  assert.equal(a.elements.get('admin-page-title').textContent, 'Night team');
  assert.equal(a.elements.get('schedule-id').value, 'night');
  assert.deepEqual(rows.map(row => row.parts['[data-weekday]'].checked), [true, false, true]);
  assert.deepEqual([rows[0].parts['[data-start]'].value, rows[0].parts['[data-end]'].value], ['22:00', '06:00']);
  assert.equal(a.elements.get('schedule-delete').hidden, false);
  a.context.__default = { groupId: 'mon-fri', name: 'Monday–Friday', days: [] };
  a.run('openScheduleEdit(__default)');
  assert.equal(a.elements.get('schedule-delete').hidden, true);
  a.run('openScheduleEdit(null)');
  assert.equal(a.elements.get('admin-page-title').textContent, 'New schedule');
  assert.equal(a.elements.get('schedule-delete').hidden, true);
});

test('saving a schedule sends the checked days including overnight ones, then returns to People', async () => {
  const a = app();
  a.selectors['#schedule-days .schedule-day'] = [dayRow(1, { start: '22:00', end: '06:00' }), dayRow(2, { checked: false })];
  a.run('state.sessionRole="admin";var calls=[];postToBackend=async p=>{calls.push(p);return {groups:[]}};refreshRequestsBadge=async()=>{};setAdminToken("t");localToday=()=>"2026-10-24"');
  a.context.document.getElementById('schedule-id').value = 'night';
  a.context.document.getElementById('schedule-name').value = ' Night team ';
  a.context.document.getElementById('schedule-terms-reason').value = 'New rota';
  a.context.document.getElementById('schedule-effective').value = '2026-10-24';
  a.context.document.getElementById('employee-salary-effective').value = '2026-10';
  await a.run('submitScheduleForm()');
  const sent = a.run('calls.find(p=>p.action==="adminSaveScheduleGroup")');
  assert.equal(sent.name, 'Night team');
  assert.equal(sent.groupId, 'night');
  assert.deepEqual(JSON.parse(JSON.stringify(sent.days)), [{ weekday: 1, start: '22:00', end: '06:00' }]);
  assert.equal(a.run('state.adminView'), 'employees');
});

test('a schedule the server rejects stays open and says why', async () => {
  const a = app();
  a.selectors['#schedule-days .schedule-day'] = [dayRow(1, { start: '08:00', end: '02:00' })];
  a.run('state.sessionRole="admin";postToBackend=async()=>{throw new Error("A scheduled shift cannot be longer than 16 hours")};setAdminToken("t");state.adminView="schedule-edit";localToday=()=>"2026-10-24"');
  a.context.document.getElementById('schedule-terms-reason').value = 'Why';
  a.context.document.getElementById('schedule-effective').value = '2026-10-24';
  a.context.document.getElementById('employee-salary-effective').value = '2026-10';
  await a.run('submitScheduleForm()');
  assert.equal(a.run('state.adminView'), 'schedule-edit');
  assert.match(a.elements.get('schedule-error').textContent, /16 hours/);
});

test('deleting a schedule asks first and returns to People', async () => {
  const a = app();
  a.run('state.sessionRole="admin";var calls=[];postToBackend=async p=>{calls.push(p.action);return {groups:[]}};refreshRequestsBadge=async()=>{};setAdminToken("t");state.adminView="schedule-edit"');
  a.context.document.getElementById('schedule-id').value = 'night';
  a.context.window.confirm = () => false;
  await a.run('deleteScheduleGroup()');
  assert.equal(a.run('calls.length'), 0);
  a.context.window.confirm = () => true;
  await a.run('deleteScheduleGroup()');
  assert.equal(a.run('calls[0]'), 'adminDeleteScheduleGroup');
  assert.equal(a.run('state.adminView'), 'employees');
});


// ---------- Payroll, Attendance, Calendar and messages ----------
test('an admin message shows as a toast that clears itself, and errors stay longer', () => {
  const a = app();
  const timers = [];
  a.context.window.setTimeout = (fn, ms) => { timers.push([fn, ms]); return timers.length; };
  a.run('setAdminResult("Schedule saved", false)');
  const toast = a.elements.get('toast');
  assert.equal(toast.textContent, 'Schedule saved');
  assert.equal(toast.hidden, false);
  assert.equal(timers.at(-1)[1], 3500);
  timers.at(-1)[0]();
  assert.equal(toast.hidden, true);
  a.run('setAdminResult("Could not save", true)');
  assert.equal(toast.hidden, false);
  assert.equal(timers.at(-1)[1], 7000);
  a.run('setAdminResult("", false)');
  assert.equal(toast.hidden, false, 'clearing the result does not wipe a toast the admin is reading');
});

test('each payroll day gets the most important label first', () => {
  const a = app();
  const status = day => a.context.JSON.stringify(a.run(`payrollDayStatus(${JSON.stringify(day)},"2026-10-20")`));
  const label = day => JSON.parse(status(day)).label;
  assert.equal(label({ date: '2026-10-05', warnings: ['Missing clock-out for the shift started at 09:00'], absenceDays: 1 }), 'Missing clock-out');
  assert.equal(label({ date: '2026-10-05', warnings: ['Punch conflict'] }), 'Needs review');
  assert.equal(label({ date: '2026-10-05', absenceDays: 1 }), 'Absent');
  assert.equal(label({ date: '2026-10-05', absenceDays: 0.5, workedHours: 4 }), 'Half day absent');
  assert.equal(label({ date: '2026-10-05', leaveHours: 4, workedHours: 4 }), 'Leave');
  assert.equal(label({ date: '2026-10-05', overtimeHours: 2, workedHours: 10 }), 'Overtime');
  assert.equal(label({ date: '2026-10-05', workedHours: 8 }), 'Worked');
  assert.equal(label({ date: '2026-10-04' }), 'Day off');
  assert.equal(label({ date: '2026-10-25' }), 'Upcoming');
});

const payrollReport = () => ({
  summary: { netPay: 5350, baseSalary: 5200, overtimePay: 200, absenceDeduction: 100, payAdjustment: 50, workedHours: 80.5, overtimeHours: 3, leaveHours: 4, absenceDays: 0.5 },
  days: [
    { date: '2026-10-05', scheduledHours: 8, workedHours: 8, leaveHours: 0, overtimeHours: 0, absenceDays: 0, punches: [{ time: '09:00', punchType: 'in' }, { time: '18:00', punchType: 'out', corrected: true }], warnings: [] },
    { date: '2026-10-06', scheduledHours: 8, workedHours: 0, absenceDays: 0, punches: [{ time: '09:00', punchType: 'in' }], warnings: ['Missing clock-out for the shift started at 09:00'] },
    { date: '2026-10-07', scheduledHours: 8, workedHours: 10, overtimeHours: 2, overtimePay: 150, payAdjustment: 25, punches: [], warnings: [] },
  ],
});

test('the payroll report leads with net pay and then lists the month day by day', () => {
  const a = app();
  a.context.__report = payrollReport();
  a.run('renderPayrollReport(__report,{employeeId:"e1",name:"Alex",year:2026,month:10})');
  const summary = texts(a.elements.get('payroll-summary')).join('|');
  assert.match(summary, /Alex · October 2026/);
  assert.match(summary, /Net pay/);
  assert.match(summary, /MYR 5,350\.00/);
  assert.match(summary, /Base salary.*MYR 5,200\.00/);
  assert.match(summary, /Deductions.*MYR -100\.00/);
  assert.match(summary, /80\.5 h worked · 3\.0 h overtime · 4\.0 h leave · 0\.5 absent days/);
  assert.match(summary, /1 day needs review/);
  const days = a.elements.get('payroll-records').children;
  assert.equal(days.length, 3);
  assert.deepEqual(days.map(day => day.children[0].children[2].textContent), ['Worked', 'Missing clock-out', 'Overtime']);
  assert.match(texts(days[0]).join('|'), /09:00 in · 18:00 out \(correction\)/);
  assert.match(texts(days[2]).join('|'), /Overtime.*2\.0 h · MYR 150\.00/s);
  assert.match(texts(days[2]).join('|'), /Pay adjustment.*MYR 25\.00/s);
});

test('adjusting a day opens the adjustment form for that day and employee', () => {
  const a = app();
  a.context.__report = payrollReport();
  a.run('var opened=[];openPayrollAdjustment=(day,employeeId,year,month)=>opened.push([day.date,employeeId,year,month]);renderPayrollReport(__report,{employeeId:"e1",name:"Alex",year:2026,month:10})');
  const adjust = findButton(a.elements.get('payroll-records').children[1], 'Adjust day');
  click(adjust);
  assert.deepEqual(JSON.parse(JSON.stringify(a.run('opened[0]'))), ['2026-10-06', 'e1', 2026, 10]);
});

test('loading Payroll renders the chosen employee and month', async () => {
  const a = app();
  a.elements.set('payroll-employee', { value: 'e1', innerHTML: '' });
  a.context.__report = payrollReport();
  a.run('var calls=[];postToBackend=async p=>{calls.push(p);return p.action==="adminGetEmployees"?{employees:[{employeeId:"e1",name:"Alex"}]}:{report:__report}}');
  a.context.document.getElementById('payroll-month').value = '2026-10';
  await a.run('loadPayroll()');
  assert.deepEqual([a.run('calls[1].employeeId'), a.run('calls[1].year'), a.run('calls[1].month')], ['e1', 2026, 10]);
  assert.match(texts(a.elements.get('payroll-summary')).join('|'), /Alex · October 2026/);
  a.elements.get('payroll-employee').value = '';
  await a.run('loadPayroll()');
  assert.match(texts(a.elements.get('payroll-summary')).join('|'), /Choose an employee/);
});

test('Attendance lists each punch with where it happened and a map link when there is one', () => {
  const a = app();
  a.context.__logs = [
    { employeeName: 'Alex', punchType: 'in', timestamp: '2026-10-06T01:00:00.000Z', locationStatus: 'Office', latitude: 3.139, longitude: 101.6869, deviceUUID: 'd1', ipAddress: '1.2.3.4' },
    { employeeName: 'Sam', punchType: 'out', timestamp: '2026-10-06T09:00:00.000Z', locationStatus: 'Correction', latitude: '', longitude: '', deviceUUID: '', ipAddress: '' },
  ];
  a.run('renderLogs(__logs)');
  const rows = a.elements.get('logs-list').children;
  assert.equal(rows.length, 2);
  assert.match(texts(rows[0]).join('|'), /Alex.*Office.*Clock in · 6 Oct 2026/s);
  const link = everyNode(rows[0]).find(node => node.className === 'log-map');
  assert.match(link.href, /^https:\/\/www\.google\.com\/maps\?q=3\.139%2C101\.6869$/);
  assert.equal(link.rel, 'noopener noreferrer');
  assert.equal(everyNode(rows[1]).some(node => node.className === 'log-map'), false);
  assert.equal(a.elements.get('logs-empty').hidden, true);
  a.run('renderLogs([])');
  assert.equal(a.elements.get('logs-empty').hidden, false);
});

test('a map link is only made for coordinates that exist and are on Earth', () => {
  const a = app();
  for (const [lat, lon] of [['', ''], [null, null], [91, 0], [0, 181], ['x', 1]]) assert.equal(a.run(`mapLinkNode(${JSON.stringify(lat)},${JSON.stringify(lon)})`), null);
  assert.ok(a.run('mapLinkNode(0,0)'), 'zero is a real coordinate');
});

test('tapping a calendar day opens that day on Today, and today itself follows the clock', () => {
  const a = app();
  a.run('state.sessionRole="admin";localToday=()=>"2026-10-24";refreshRequestsBadge=async()=>{};setAdminToken("t");loadAdminToday=async()=>{}');
  a.run('openTodayFor("2026-10-27")');
  assert.equal(a.run('state.adminView'), 'today');
  assert.equal(a.run('state.todayDate'), '2026-10-27');
  a.run('openTodayFor("2026-10-24")');
  assert.equal(a.run('state.todayDate'), '', 'an empty date means follow the current day');
});

test('the admin sign-in screen stands alone: no top bar and no stage', () => {
  const a = app();
  a.run('showPortalLogin("admin",{status:"Admin session expired",result:"Admin session expired",isError:true})');
  assert.equal(a.elements.get('portal-login').hidden, false);
  assert.equal(a.elements.get('admin-topbar').hidden, true);
  assert.equal(a.elements.get('stage').hidden, true);
  assert.equal(a.context.document.body.dataset.view, 'admin');
  assert.equal(a.elements.get('portal-status').textContent, 'Admin session expired');
  assert.equal(a.elements.get('portal-result').textContent, 'Admin session expired');
});

test('the admin sign-in button shows progress instead of changing its words', () => {
  const a = app();
  a.run('setAdminLoginBusy(true)');
  assert.equal(a.elements.get('login-btn').disabled, true);
  assert.equal(a.elements.get('login-btn')['aria-busy'], 'true');
  a.run('setAdminLoginBusy(false)');
  assert.equal(a.elements.get('login-btn').disabled, false);
  assert.equal('aria-busy' in a.elements.get('login-btn'), false);
});

test('the admin top bar appears only once an admin is signed in', () => {
  const a = app();
  a.run('state.sessionRole="admin";updateTopbar()');
  assert.equal(a.elements.get('admin-topbar').hidden, false);
  a.run('state.sessionRole="";state.activeRoleTab="admin";updateTopbar()');
  assert.equal(a.elements.get('admin-topbar').hidden, true);
});

test('the employee menu offers a way to the admin sign-in without putting it on the main screen', () => {
  const html = fs.readFileSync('web/index.html', 'utf8');
  const menu = html.slice(html.indexOf('id="menu-panel"'), html.indexOf('id="menu-panel"') + 1500);
  assert.match(menu, /<a id="menu-admin-link" class="menu-item" href="\.\/index\.html\?role=admin">Admin sign-in<\/a>/);
  const stage = html.slice(html.indexOf('id="stage"'), html.indexOf('id="portal-login"'));
  assert.equal((stage.match(/role=admin/g) || []).length, 1, 'the menu link is the only admin link on the employee screens');
});

test('the admin sign-in offers a way back to the employee clock-in screen', () => {
  const html = fs.readFileSync('web/index.html', 'utf8');
  const login = html.slice(html.indexOf('id="portal-login"'), html.indexOf('id="employee-shell"'));
  assert.match(login, /<a id="employee-link" href="\.\/index\.html">Employee\? Go to your clock-in screen<\/a>/);
  assert.equal((login.match(/<a /g) || []).length, 1, 'one quiet link, not a role switcher');
  assert.equal(/role=admin/.test(login), false, 'the way back must not carry the admin role');
});

test('the page may reach the public IP lookup and the backend, and nothing else outside its own origin', () => {
  const html = fs.readFileSync('web/index.html', 'utf8');
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  const connect = policy.split(';').map(part => part.trim()).find(part => part.startsWith('connect-src')).split(/\s+/).slice(1);
  // The demo once narrowed this to 'self' alone, which silently broke every real punch and every backend call.
  assert.deepEqual(connect.sort(), ["'self'", 'https://api.ipify.org', 'https://api64.ipify.org', 'https://boxvimkiwivixnorvqrr.supabase.co'].sort());
  assert.equal(/\*|http:\/\//.test(connect.join(' ')), false, 'no wildcards and no plain-http hosts');
  const source = fs.readFileSync('web/app.js', 'utf8');
  for (const endpoint of source.match(/https:\/\/api6?4?\.ipify\.org/g)) assert.ok(connect.includes(endpoint), endpoint + ' must be allowed by the policy');
});


// ---------- PRD / Demo ----------
const DEMO_ONLY_CONFIG = { DEMO_MODE: true, GAS_WEB_APP_URL: '' };

test('with a backend configured the page starts on PRD and keeps the original sign-in keys', () => {
  const a = app();
  assert.equal(a.run('MODE'), 'prd');
  assert.equal(a.run('CONFIG.DEMO_MODE'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(a.run('CONFIG.STORAGE_KEYS'))), { deviceUUID: 'tapin_device_uuid', adminToken: 'tapin_admin_token', employeeSession: 'tapin_employee_session', portalRole: 'tapin_portal_role' });
});

test('the default mode can be set in the config and the visitor\'s own choice wins over it', () => {
  assert.equal(app({ config: { GAS_WEB_APP_URL: 'https://gas.test/', DEFAULT_MODE: 'demo' } }).run('MODE'), 'demo');
  assert.equal(app({ config: { GAS_WEB_APP_URL: 'https://gas.test/', DEFAULT_MODE: 'demo' }, local: { tapin_mode: 'prd' } }).run('MODE'), 'prd');
  assert.equal(app({ local: { tapin_mode: 'demo' } }).run('MODE'), 'demo');
  assert.equal(app({ local: { tapin_mode: 'nonsense' } }).run('MODE'), 'prd', 'an unknown stored value falls back to the default');
});

test('demo mode runs in the browser and keeps its own sign-in keys', () => {
  const a = app({ local: { tapin_mode: 'demo' } });
  assert.equal(a.run('CONFIG.DEMO_MODE'), true);
  assert.deepEqual(JSON.parse(JSON.stringify(a.run('CONFIG.STORAGE_KEYS'))), { deviceUUID: 'tapin_device_uuid', adminToken: 'tapin_admin_token_demo', employeeSession: 'tapin_employee_session_demo', portalRole: 'tapin_portal_role_demo' });
});

test('a build with no backend can only be a demo, whatever was stored', () => {
  const a = app({ config: DEMO_ONLY_CONFIG, local: { tapin_mode: 'prd' } });
  assert.equal(a.run('MODE'), 'demo');
  assert.equal(a.run('DEMO_ONLY'), true);
});

test('signing in on one side does not sign anyone in or out on the other', () => {
  const storage = new Map();
  const prd = app({ storage });
  const demo = app({ storage, local: { tapin_mode: 'demo' } });
  prd.run('setEmployeeSession({deviceUUID:"uuid",token:"prd-token"});setAdminToken("prd-admin");setStoredPortalRole("admin")');
  demo.run('setEmployeeSession({deviceUUID:"uuid",token:"demo-token"})');
  assert.equal(prd.run('getEmployeeSession().token'), 'prd-token');
  assert.equal(demo.run('getEmployeeSession().token'), 'demo-token');
  assert.equal(demo.run('getAdminToken()'), '', 'the admin token from PRD is invisible in the demo');
  assert.equal(demo.run('getStoredPortalRole()'), '');
  demo.run('clearEmployeeSession()');
  assert.equal(demo.run('getEmployeeSession()'), null);
  assert.equal(prd.run('getEmployeeSession().token'), 'prd-token', 'signing out of the demo leaves PRD signed in');
  assert.equal(prd.run('getAdminToken()'), 'prd-admin');
});

test('both sides share the device id, since it is this phone either way', () => {
  const storage = new Map();
  const prd = app({ storage });
  const demo = app({ storage, local: { tapin_mode: 'demo' } });
  assert.equal(prd.run('getOrCreateDeviceUUID()'), demo.run('getOrCreateDeviceUUID()'));
});

test('switching environment remembers the choice and reloads, and does nothing when already there', () => {
  const a = app();
  let reloads = 0;
  a.context.window.location.reload = () => { reloads += 1; };
  a.run('switchMode("prd")');
  a.run('switchMode("bogus")');
  assert.equal(reloads, 0);
  a.run('switchMode("demo")');
  assert.equal(reloads, 1);
  assert.equal(a.context.localStorage.getItem('tapin_mode'), 'demo');
});

test('a demo-only build cannot switch', () => {
  const a = app({ config: DEMO_ONLY_CONFIG });
  let reloads = 0;
  a.context.window.location.reload = () => { reloads += 1; };
  a.run('switchMode("prd")');
  assert.equal(reloads, 0);
  assert.equal(a.context.localStorage.getItem('tapin_mode'), undefined);
});

test('the environment switch shows where you are, acts on a tap, and hides when there is nothing to switch to', () => {
  const a = app({ local: { tapin_mode: 'demo' } });
  const buttons = ['prd', 'demo'].map(mode => { const button = a.context.document.createElement('button'); button.dataset.mode = mode; return button; });
  const bar = a.context.document.getElementById('mode-bar');
  bar.querySelectorAll = () => buttons;
  let reloads = 0;
  a.context.window.location.reload = () => { reloads += 1; };
  a.run('initModeSwitch()');
  assert.deepEqual(buttons.map(button => button['aria-pressed']), ['false', 'true']);
  assert.equal(bar.hidden, false);
  assert.equal(a.context.document.body.dataset.mode, 'demo');
  click(buttons[1]);
  assert.equal(reloads, 0, 'tapping where you already are does nothing');
  click(buttons[0]);
  assert.equal(a.context.localStorage.getItem('tapin_mode'), 'prd');
  assert.equal(reloads, 1);
  const only = app({ config: DEMO_ONLY_CONFIG });
  const onlyBar = only.context.document.getElementById('mode-bar');
  onlyBar.querySelectorAll = () => [];
  only.run('initModeSwitch()');
  assert.equal(onlyBar.hidden, true);
});

test('the page ships on PRD with the production backend address', () => {
  const config = fs.readFileSync('web/config.js', 'utf8');
  const parsed = JSON.parse(config.match(/window\.TAPIN_CONFIG\s*=\s*(\{[\s\S]*\})\s*;/)[1]);
  assert.equal(parsed.DEFAULT_MODE, 'prd');
  assert.equal(parsed.GAS_WEB_APP_URL, BACKEND);
  assert.equal('DEMO_MODE' in parsed, false, 'the old always-demo flag must not come back');
  const html = fs.readFileSync('web/index.html', 'utf8');
  assert.ok(html.indexOf('id="mode-bar"') > html.indexOf('id="portal-app"') && html.indexOf('id="mode-bar"') < html.indexOf('id="demo-banner"'), 'the switch is the first thing in the page');
});

const BACKEND = 'https://boxvimkiwivixnorvqrr.supabase.co/functions/v1/api';

function serviceWorker() {
  const calls = { put: [], deleted: [] };
  const cache = { put: async (url, response) => { calls.put.push([url, await response.text()]); }, delete: async url => { calls.deleted.push(url); }, addAll: async () => {}, match: async () => undefined };
  const context = vm.createContext({
    URL, JSON, Promise, console,
    self: { location: { href: 'https://tapin.test/sw.js' }, addEventListener() {}, skipWaiting() {}, clients: { claim() {} } },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    Response: class { constructor(body) { this.body = body; } async text() { return this.body; } },
  });
  vm.runInContext(fs.readFileSync('web/sw.js', 'utf8'), context);
  return { context, calls, load: text => { context.fetch = async () => ({ ok: true, clone() { return { text: async () => text }; } }); return vm.runInContext('refreshConfig()', context); } };
}


test('the service worker remembers only the real backend address and the public settings', async () => {
  const sw = serviceWorker();
  await sw.load('window.TAPIN_CONFIG = ' + JSON.stringify({ DEFAULT_MODE: 'prd', GAS_WEB_APP_URL: BACKEND, DEFAULT_OFFICE_STATIC_IP: '1.2.3.4', MAX_GPS_ACCURACY_METERS: 90, SECRET: 'must-not-be-cached' }) + ';');
  assert.equal(sw.calls.put.length, 1);
  const remembered = JSON.parse(sw.calls.put[0][1].replace(/^window\.TAPIN_CONFIG = /, '').replace(/;\s*$/, ''));
  assert.deepEqual(remembered, { GAS_WEB_APP_URL: BACKEND, DEFAULT_OFFICE_STATIC_IP: '1.2.3.4', MAX_GPS_ACCURACY_METERS: 90, DEFAULT_MODE: 'prd' });
});

test('the service worker keeps a demo-only config working offline', async () => {
  const sw = serviceWorker();
  await sw.load('window.TAPIN_CONFIG = {"DEMO_MODE":true,"GAS_WEB_APP_URL":""};');
  assert.equal(sw.calls.put.length, 1);
  assert.match(sw.calls.put[0][1], /"DEMO_MODE":true/);
});

test('the service worker never remembers a backend that is not the real one', async () => {
  for (const url of ['http://localhost:8081/api', BACKEND + '.evil.test', BACKEND + '/../../evil', 'https://other.supabase.co/functions/v1/api']) {
    const sw = serviceWorker();
    await sw.load('window.TAPIN_CONFIG = ' + JSON.stringify({ GAS_WEB_APP_URL: url }) + ';');
    assert.equal(sw.calls.put.length, 0, url);
    assert.equal(sw.calls.deleted.length, 1, url);
  }
  const broken = serviceWorker();
  await broken.load('this is not a config');
  assert.equal(broken.calls.put.length, 0);
});

test('employee password reset uses the saved employee ID and requires confirmation', async () => {
  const a = app();
  a.run('employees=[{employeeId:"emp-1",name:"Alex",status:"active"}];let requests=[];postToBackend=async request=>{requests.push(request);return {message:"Password reset."};};');
  a.elements.get('employee-id-input').value = 'emp-1';
  a.context.window.confirm = () => false;
  await a.run('resetEmployeePassword()');
  assert.equal(a.run('requests.length'), 0);
  a.context.window.confirm = () => true;
  await a.run('resetEmployeePassword()');
  assert.equal(a.run('requests[0].action'), 'adminResetEmployeePassword');
  assert.equal(a.run('requests[0].employeeId'), 'emp-1');
  assert.equal(a.elements.get('person-password-result').textContent, 'Password reset.');
});
