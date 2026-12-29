'use strict';
// Runs in the selected Sumtiko document. Keep all ledger writes in the app's
// validator and sync queue, including trusted offline edits and revision checks.
async function workspaceAction(expected,entry){
 if(location.origin!=='https://sumtiko.softnove.com'||typeof DeviceSession==='undefined'||
    typeof LedgerSync==='undefined'||!LedgerSync.beta||!LedgerSync.S.ready||!DeviceSession.current())return null;
 const state=LedgerSync.S;
 if(location.pathname!=='/w/'+state.account||state.scope!==DeviceSession.keyFor(state.account))return null;
 const identity={scope:state.scope,tag:DeviceSession.tag};
 if(expected&&(identity.scope!==expected.scope||identity.tag!==expected.tag))return null;
 if(expected&&!entry)return true;
 const prefs=Finance.preferences(state.state);
 const categories={
  expense:Finance.categoryList(state.state),income:['Salary','Freelance','Bonus','Other income'],
  wishlist:Finance.wishlistCategories,bizIncome:Finance.businessList(state.state),
  bizExpense:Finance.businessList(state.state),debt:['Loan repayment']
 };
 const businesses=Finance.activeBusinessNames(state.state);
 const loans=(state.state.debts||[]).filter(d=>Finance.debtRemaining(state.state,d.id)>0)
  .map(d=>({id:d.id,name:d.lender}));
 if(Finance.legacyDebtRemaining(state.state)>0)loans.unshift({id:'',name:state.state.debtName||'Personal loan'});
 if(!entry)return {...identity,language:document.documentElement.lang,name:prefs.appName,currency:prefs.currency,smallest:Finance.digits?1/10**Finance.digits(prefs.currency):.01,accounts:state.state.accounts,
  categories,businesses,loans,shortId:state.account.slice(0,6)};
 if(state.conflict||state.busy||document.querySelector('dialog[open]'))return {error:'Finish editing or syncing in Sumtiko first.'};
 const {type,title,amount,note,account,category,business}=entry;
 const biz=type==='bizIncome'||type==='bizExpense';
 if(!Object.hasOwn(categories,type)||!categories[type].includes(category)||!state.state.accounts.includes(account)||
    (biz&&!businesses.includes(business))||!title.trim()||!Number.isFinite(amount)||amount<=0||prefs.currency!==entry.currency)
  return {error:'Check the amount and current workspace settings.'};
 if(type==='debt'&&!loans.some(loan=>loan.id===entry.loan))return {error:'Select an outstanding loan. Reopen Quick Add to refresh.'};
 const next=structuredClone(state.state);
 const id=Finance.uid();
 if(type==='wishlist'){
  next.gadgets.push({id,name:title,category,priority:'Medium',price:amount,targetDate:'',status:'Wishlist',note});
 }else{
  next.transactions.push({id,type,title,category,amount,account,note,date:Finance.now(),link:biz?business:type==='debt'?entry.loan:''});
 }
 try{Finance.validate(next)}catch{return {error:'Check this entry against the workspace limits.'}}
 if(!commit(next,'Quick Add saved'))return {error:'Could not save. Check this workspace.'};
 await LedgerSync.flush();
 return {message:state.conflict?'Added locally. Resolve sync in Settings.':
  state.dirty?'Added locally. Check pending sync in Sumtiko.':'Saved and synced.'};
}

const el=id=>document.getElementById(id);
const browser=popupLanguage(navigator.language);
const say=text=>!UI.bn&&browser&&WORDS[browser][ENGLISH.indexOf(text)]||text;
// The fixed texts of the page, with the signs before and after the words.
const fixed=[...document.querySelectorAll('[placeholder]')].map(node=>[node,'placeholder',node.placeholder]);
for(const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);walk.nextNode();)fixed.push([walk.currentNode,'data',walk.currentNode.data]);
function paint(code){
 for(const [node,key,english] of fixed){
  const [,before,words,after]=/^([−+★↘] )?([^]*?)( ↗)?$/.exec(english);
  if(ENGLISH.includes(words))node[key]=(before??'')+(WORDS[code]?.[ENGLISH.indexOf(words)]??words)+(after??'');
 }
 if(code)document.documentElement.lang={zh:'zh-Hans','zh-tw':'zh-Hant'}[code]??code;
 document.documentElement.dir=['ar','fa','he','ur'].includes(code)?'rtl':'ltr';
}
if(!UI.bn)paint(browser);
const form=el('quick-form'),picker=el('workspace'),save=el('submit-btn');
let choices=[],selected=null,type='expense',saving=false;
function options(select,values){
 select.replaceChildren(...values.map(v=>new Option(v,v)));
}
async function call(tabId,documentId,expected,entry){
 const target=documentId?{tabId,documentIds:[documentId]}:{tabId};
 const [reply]=await chrome.scripting.executeScript({target,world:'MAIN',func:workspaceAction,args:[expected,entry]});
 return reply;
}
function lock(){
 selected=null;choices=[];
 form.reset();
 form.replaceChildren();
 form.classList.add('hidden');
 el('auth-banner').classList.remove('hidden');
 el('status-text').textContent=say('Open a workspace to continue');
}
function chooseType(value){
 type=value;
 for(const b of form.querySelectorAll('.pill'))b.classList.toggle('active',b.dataset.type===type);
 options(el('category'),selected.info.categories[type]);
 el('biz-wrap').classList.toggle('hidden',!type.startsWith('biz'));
 el('loan-wrap').classList.toggle('hidden',type!=='debt');
 el('cat-wrap').classList.toggle('hidden',type==='debt');
 el('account').disabled=type==='wishlist';
}
function chooseWorkspace(){
 const index=picker.selectedIndex;
 form.reset();picker.selectedIndex=index;
 selected=choices[index];
 const info=selected.info;
 // language.js turns only English into Bangla.
 if(info.language==='bn'&&!UI.bn)paint('');
 UI.select(info.language,false);
 if(!UI.bn)paint(browser);
 options(el('account'),info.accounts);
 options(el('business'),info.businesses);
 el('loan').replaceChildren(...info.loans.map(loan=>new Option(loan.name,loan.id)));
 if(!info.loans.length)el('loan').add(new Option(say('No outstanding loans'),''));
 el('money').textContent=say('Amount')+' ('+info.currency+')';
 el('amount').min=el('amount').step=info.smallest;
 el('feedback').classList.add('hidden');
 chooseType('expense');
 el('title').focus();
}
picker.onchange=chooseWorkspace;
el('type-grid').onclick=e=>{
 const button=e.target.closest('[data-type]');
 if(button&&!saving)chooseType(button.dataset.type);
};
function identity(){return {scope:selected.info.scope,tag:selected.info.tag}}
form.onsubmit=async e=>{
 e.preventDefault();
 if(saving||!selected)return;
 const entry={...Object.fromEntries(new FormData(form)),type,currency:selected.info.currency,
  title:el('title').value.trim(),amount:Number(el('amount').value),account:el('account').value};
 saving=save.disabled=picker.disabled=true;
 const feedback=el('feedback');
 try{
  const {result}=await call(selected.tabId,selected.documentId,identity(),entry);
  if(!selected)return;
  if(!result)return lock();
  feedback.className='feedback '+(result.error?'err':'ok');
  feedback.textContent=say(result.error||result.message);
  if(!result.error){
   for(const id of ['amount','title','note'])el(id).value='';
   el('title').focus();
  }
 }catch{lock()}
 finally{saving=save.disabled=picker.disabled=false}
};
async function open(){
 const tabs=await chrome.tabs.query({url:'https://sumtiko.softnove.com/w/*'});
 tabs.sort((a,b)=>Number(b.active)-Number(a.active)||(b.lastAccessed||0)-(a.lastAccessed||0));
 for(const tab of tabs){
  if(tab.discarded)continue;
  try{
   const {documentId,result:info}=await call(tab.id,null,null,null);
   if(info&&documentId&&!choices.some(c=>c.info.scope===info.scope))choices.push({tabId:tab.id,documentId,info});
  }catch{/* This tab closed or navigated. */}
 }
 if(!choices.length)return lock();
 options(picker,choices.map(({info})=>info.name+' · '+info.shortId));
 form.classList.remove('hidden');
 chooseWorkspace();
 el('status-text').textContent=!UI.bn&&browser?'Quick Add':'Quick Add · Open workspace';
 // A popup may stay open while another window signs out.
 const timer=setInterval(async()=>{
  if(!selected)return clearInterval(timer);
  const current=selected;
  try{
   const {result}=await call(current.tabId,current.documentId,identity(),null);
   if(!result&&current===selected)lock();
  }catch{if(current===selected)lock()}
 },1000);
}
open().catch(lock);
