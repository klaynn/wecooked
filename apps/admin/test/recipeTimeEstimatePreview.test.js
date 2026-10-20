import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { createServer } from 'vite';
import { emptyRecipeForm, formFromRecipe, buildStepPatch, validateStep, servingTimePreviewInput } from '../src/recipeAuthoring/recipeAuthoringModel.js';
import { initialAuthoringState, recipeAuthoringReducer } from '../src/recipeAuthoring/recipeAuthoringState.js';

const require=createRequire(import.meta.url);
const { estimateServingTime }=require('../../api/src/modules/recipes/recipe.service.js');
const vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),configFile:false,logLevel:'silent',server:{middlewareMode:true},appType:'custom',esbuild:{jsx:'automatic'},optimizeDeps:{noDiscovery:true},ssr:{external:['@wecooked/contracts']}});
after(()=>vite.close());
const {ServingTimePreview}=await vite.ssrLoadModule('/src/recipeAuthoring/RecipeAuthoringSteps.jsx');
const recipeApi=await vite.ssrLoadModule('/src/recipeApi.js');
const apiClient=await vite.ssrLoadModule('/src/apiClient.js');
apiClient.setAuthAdapter({getAccessToken:()=> 'test-token'});
const form=()=>({...emptyRecipeForm(),prepTimeMinutes:'15',cookTimeHours:'0',cookTimeMinutePart:'40',servings:'4'});
const deferred=()=>{let resolve;const promise=new Promise((r)=>{resolve=r;});return{promise,resolve};};
const ok=(value)=>new Response(JSON.stringify({success:true,data:{timeEstimate:value}}),{status:200});
function harness(props) {
  const slots=[];let cursor=0;const cleanups=[];
  const slot=(value)=>{const index=cursor++;if(!slots[index])slots[index]={value};return slots[index];};
  const dispatcher={
    useState(value){const s=slot(typeof value==='function'?value():value);return[s.value,(next)=>{s.value=typeof next==='function'?next(s.value):next;}];},
    useRef(value){return slot({current:value}).value;},
    useEffect(fn,deps){const s=slot(null);if(s.value===null){s.value=deps;const cleanup=fn();if(cleanup)cleanups.push(cleanup);}},
  };
  return {props,render(){cursor=0;const holder=React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;const old=holder.current;holder.current=dispatcher;try{return ServingTimePreview(this.props);}finally{holder.current=old;}},unmount(){cleanups.forEach((fn)=>fn());}};
}
function nodes(tree){if(!tree||typeof tree!=='object')return[];return[tree,...React.Children.toArray(tree.props?.children).flatMap(nodes)];}
const byType=(tree,type)=>nodes(tree).find((node)=>node.type===type);
const text=(tree)=>{if(typeof tree==='string'||typeof tree==='number')return String(tree);if(!tree)return'';return React.Children.toArray(tree.props?.children).map(text).join('');};

test('working time preview consumes the actual backend result and never saves a Recipe',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const calls=[];
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return ok(estimateServingTime(JSON.parse(options.body)));};
  const h=harness({form:form(),recipeId:'recipe',revision:'revision',busy:false});
  byType(h.render(),'input').props.onChange({target:{value:'8'}});
  await byType(h.render(),'button').props.onClick();
  assert.match(text(h.render()),/ESTIMATED: 73 min/);assert.match(text(h.render()),/current form and is unsaved/);
  assert.equal(calls.length,1);assert.match(calls[0].url,/\/recipes\/time-estimate\/preview$/);assert.equal(calls[0].options.method,'POST');
  assert.equal(h.props.form.prepTimeMinutes,'15');h.unmount();
});

test('preview invalidates stale successes, form A-B-A, revision changes and unmounts',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const first=deferred();globalThis.fetch=()=>first.promise;
  const h=harness({form:form(),recipeId:'r',revision:'one',busy:false});
  byType(h.render(),'input').props.onChange({target:{value:'8'}});const pending=byType(h.render(),'button').props.onClick();
  h.props={...h.props,form:{...h.props.form,prepTimeMinutes:'20'}};h.render();
  h.props={...h.props,form:form()};h.render();
  first.resolve(ok(estimateServingTime(servingTimePreviewInput(form(),'8'))));await pending;
  assert.doesNotMatch(text(h.render()),/ESTIMATED: 73/);
  const second=deferred();globalThis.fetch=()=>second.promise;
  const pending2=byType(h.render(),'button').props.onClick();h.props={...h.props,revision:'two'};h.render();h.unmount();
  second.resolve(ok(estimateServingTime(servingTimePreviewInput(form(),'8'))));await pending2;
  assert.doesNotMatch(text(h.render()),/ESTIMATED: 73/);
});

test('preview serializes rapid repeated clicks and ignores unrelated rerenders', async (t) => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const pending = deferred(); let calls = 0;
  globalThis.fetch = () => { calls += 1; return pending.promise; };
  const h = harness({ form: form(), recipeId: 'r', revision: 'one', busy: false });
  byType(h.render(), 'input').props.onChange({ target: { value: '8' } });
  const button = byType(h.render(), 'button'); const first = button.props.onClick();
  await button.props.onClick();
  h.props = { ...h.props, form: { ...h.props.form, title: 'Unrelated title edit' } }; h.render();
  assert.equal(calls, 1);
  pending.resolve(ok(estimateServingTime(servingTimePreviewInput(form(), '8')))); await first;
  assert.match(text(h.render()), /ESTIMATED: 73 min/); assert.equal(calls, 1); h.unmount();
});

test('preview and policy controls retain unsupported/ratio limits and reviewed batch outcomes from backend',()=>{
  for(const [b,s,p,c,total] of [[4,4,15,40,55],[4,8,15,40,73],[4,8,0,30,38],[9,21,15,40,78],[99,100,1,3,4]]) {
    const input={baseServings:b,selectedServings:s,prepTimeMinutes:p,cookTimeMinutes:c};
    const result=recipeApi.parseServingTimePreview(estimateServingTime(input),input);assert.equal(result.totalTimeMinutes,total);
  }
  const input={baseServings:1,selectedServings:100,prepTimeMinutes:15,cookTimeMinutes:40};
  assert.equal(recipeApi.parseServingTimePreview(estimateServingTime(input),input).reason,'ratio_limit');
  assert.throws(()=>recipeApi.parseServingTimePreview({...estimateServingTime(input),totalTimeMinutes:100},input));
});

test('batch policies round-trip, require explicit review after context edits and save their complete context',()=>{
  const saved=formFromRecipe({id:'r',title:'Adobo',prepTimeMinutes:15,cookTimeMinutes:40,servings:4,servingTimePolicy:{schemaVersion:1,mode:'reviewed_batch',servingsPerBatch:4,minutesPerBatch:40}});
  let state={...initialAuthoringState(),saved,form:saved};
  state=recipeAuthoringReducer(state,{type:'CHANGE',field:'prepTimeMinutes',value:'20'});
  assert.equal(state.form.servingTimePolicyReviewed,false);assert.ok(validateStep(state.form,'details').servingTimePolicy);
  state=recipeAuthoringReducer(state,{type:'CHANGE',field:'servingTimePolicyReviewed',value:true});
  assert.equal(validateStep(state.form,'details').servingTimePolicy,undefined);
  const patch=buildStepPatch(saved,state.form,'details');assert.equal(patch.prepTimeMinutes,20);assert.equal(patch.servingTimePolicy.mode,'reviewed_batch');
  assert.equal(Object.hasOwn(patch,'servingTimePolicyProvenance'),false);
  const result=estimateServingTime(servingTimePreviewInput(state.form,8));assert.equal(result.cookTimeMinutes,80);assert.equal(result.totalTimeMinutes,110);
});
