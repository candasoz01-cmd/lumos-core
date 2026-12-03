import test from "node:test";
import assert from "node:assert/strict";
import handler, {voiceQuestionRequest} from "../../api/bridge/voice-question.js";
import {sealSession} from "../../api/_lib/lumos_session.js";
import {buildOpenAIRequest} from "../../api/_lib/hosted_lumos.js";

process.env.LUMOS_AUTH_STATE_SECRET = "synthetic-test-secret-not-production";
process.env.OPENAI_API_KEY = "synthetic-key-not-production";
const token = sealSession({lumos_id:"synthetic",name:"PROFILE_SECRET",email:"private@example.invalid",exp:Math.floor(Date.now()/1000)+3600});
async function request(body, authenticated=true) {
  const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.statusCode=s;return this;},json(b){this.body=b;return this;}};
  await handler({method:"POST",body,headers:authenticated?{cookie:`lumos_session=${token}`}:{ }},res);
  return res;
}

test("question-only endpoint authenticates but never loads personal context", async()=>{
 const calls=[];const previous=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return new Response(JSON.stringify({output:[{content:[{type:"output_text",text:"54"}]}]}));};
 try {
  const result=await request({version:1,question:"73 eksi 19 kaç eder?"});
  assert.equal(result.statusCode,200);assert.equal(calls.length,1);
  assert.equal(calls[0].url,"https://api.openai.com/v1/responses");
  assert.deepEqual(calls[0].body,voiceQuestionRequest("73 eksi 19 kaç eder?"));
  assert.equal(calls[0].body.input,"73 eksi 19 kaç eder?");
  assert.equal(JSON.stringify(calls).includes("PROFILE_SECRET"),false);
  assert.equal(calls[0].body.store,false);
 } finally {globalThis.fetch=previous;}
});

test("history, identity, audio, image and memory fields are rejected before network", async()=>{
 const previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error("unexpected network")};
 try {
  for(const field of ["history","identity","conversation_id","audio","transcript","memory","imageData","panelContext"]){
   assert.equal((await request({version:1,question:"3 artı 5 kaç eder?",[field]:"PRIVATE"})).statusCode,400);
  }
  assert.equal((await request({version:1,question:"test"},false)).statusCode,401);
  assert.equal((await request({version:2,question:"test"})).statusCode,400);
  assert.equal((await request({version:1,question:" "})).statusCode,400);
  assert.equal(calls,0);
 } finally {globalThis.fetch=previous;}
});

test("provider failure stops without a fallback provider",async()=>{
 const previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error("offline")};
 try {assert.equal((await request({version:1,question:"3 artı 5 kaç eder?"})).statusCode,502);assert.equal(calls,1);}
 finally{globalThis.fetch=previous;}
});

test("ordinary keyboard chat retains its existing history behavior",()=>{
 const request=buildOpenAIRequest({message:"next",history:[{role:"user",content:"previous"}]});
 assert.match(request.input,/previous/);assert.match(request.input,/next/);
});
