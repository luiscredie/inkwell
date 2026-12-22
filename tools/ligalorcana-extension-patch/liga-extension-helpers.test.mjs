import test from "node:test";
import assert from "node:assert/strict";
import {openOrReuseLigaTab,classifyEdition,decideEditionAction} from "./liga-extension-helpers.mjs";

test("reuses an existing Liga tab and preserves its URL",async()=>{
 const events=[];
 const chrome={tabs:{query:async()=>[{id:42,url:"https://www.ligalorcana.com.br/?view=cards/search&card=edid=21",windowId:1}],update:async(id,data)=>{events.push([id,data]);},create:async()=>{throw Error("should not create");}},windows:{update:async()=>{}}};
 const tab=await openOrReuseLigaTab(chrome);
 assert.equal(tab.id,42); assert.equal(tab.reused,true); assert.deepEqual(events,[[42,{active:true}]]);
});
test("creates Liga tab if not already open",async()=>{
 const chrome={tabs:{query:async()=>[],update:async()=>{},create:async params=>({id:9,...params})}};
 const tab=await openOrReuseLigaTab(chrome);assert.equal(tab.id,9);assert.equal(tab.reused,false);
});
test("does not skip loading, errors, captcha or blank page",()=>{
 for(const x of [
  {documentReady:false,cardCount:0,emptyMessage:true,emptyMessageVisible:true},
  {documentReady:true,loading:true,cardCount:0,emptyMessage:true,emptyMessageVisible:true},
  {documentReady:true,siteError:true,cardCount:0,emptyMessage:true,emptyMessageVisible:true},
  {documentReady:true,captcha:true,cardCount:0,emptyMessage:true,emptyMessageVisible:true},
  {documentReady:true,loading:false,cardCount:0},
 ]) assert.equal(decideEditionAction([x,x]),"retry");
});
test("skips only after two explicit empty confirmations",()=>{
 const empty={documentReady:true,loading:false,cardCount:0,emptyMessage:true,emptyMessageVisible:true};
 assert.equal(classifyEdition(empty),"confirmed_empty");
 assert.equal(decideEditionAction([empty]),"retry");
 assert.equal(decideEditionAction([empty,empty]),"skip_empty");
});
test("cards always take precedence over empty text",()=>{
 assert.equal(decideEditionAction([{documentReady:true,cardCount:0,emptyMessage:true,emptyMessageVisible:true},{documentReady:true,cardCount:3,emptyMessage:true,emptyMessageVisible:true}]),"collect");
});
