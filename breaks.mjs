// Runs each named test against code broken on purpose, in a throwaway copy, and says which failed.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const O="src/core/orchestrator/";
const B=O+"endedDraft.bounded.test.ts", C=O+"carriedPicks.test.ts";
const breaks=[
 ["options not compared","src/core/pi/cardLint.ts","    a.values.length === b.values.length &&\n    a.values.every((value, index) => value === b.values[index])","    a.values.length > 0 && b.values.length > 0",[B,C]],
 ["two matching cards, the first wins",O+"carriedPicks.ts","matches.length === 1 ?","matches.length >= 1 ?",[B]],
 ["any author's ended card",O+"carriedPicks.ts","ended.author === card.author && ended.taskId === card.taskId","ended.taskId === card.taskId",[B,C]],
 ["any task's ended card",O+"carriedPicks.ts","ended.author === card.author && ended.taskId === card.taskId","ended.author === card.author",[B]],
 ["the ended card still counts it",O+"cardDrafts.ts","if (left) this.put(brought.from","if (left && revision < 0) this.put(brought.from",[B,C]],
 ["the mark outlives a change",O+"cardDrafts.ts",".run(cardId, BROUGHT + now.name);",".run(cardId, `none${now.name}`);",[B,C]],
 ["a release brings nothing",O+"cardRelease.ts","if (first && !given) this.carried.give(","if (first && given) this.carried.give(",[C]],
 ["the card tells its author",O+"carriedPicks.ts","    if (!carried) return;\n","    if (!carried) return;\n    card.meta = `${card.meta} picks brought over`;\n",[B,C]],
 ["an older window gets the mark","src/core/connection/reviewModelDraftCompatibility.ts","broughtOver !== undefined && listsChange(changes, BROUGHT_OVER_PICKS_CHANGE)","broughtOver !== undefined",["src/core/connection/reviewModelDraftCompatibility.test.ts"]],
 ["a window drops the mark","src/renderer/src/app/draftSync.ts","this.deps.broughtOver(cardId, draft.broughtOver ?? []);","",["tests/card-draft-sync.test.ts"]],
 ["the key takes another command's","src/shared/keyboardCommands.ts",'keys: [{ key: "z", meta: true, alt: true }]','keys: [{ key: "2", meta: true, alt: true }]',["src/shared/keyboard.test.ts"]],
 ["the window's state reads no mark","src/renderer/src/app/cardDrafts.ts","const held = get().broughtOver[cardId] ?? [];","const held = get().broughtOver[cardId]!.slice();",["src/renderer/src/app/cardDrafts.test.ts"]],
];
const run=(files)=>{const r=spawnSync("npx",["vitest","run",...files,"--reporter=json","--maxWorkers=1"],{encoding:"utf8",maxBuffer:1e9});
 try{const j=JSON.parse(r.stdout.slice(r.stdout.indexOf('{"num')));return j.testResults.flatMap(f=>f.assertionResults.map(a=>({f:f.name.split("/").pop(),t:a.fullName,s:a.status,m:(a.failureMessages[0]??"").split("\n")[0].slice(0,220)})));}catch{return [{f:"?",t:r.stdout.slice(-400)+r.stderr.slice(-400),s:"crash",m:""}];}};
const all=[...new Set(breaks.flatMap(b=>b[4]))];
const base=run(all);console.log("UNBROKEN",base.filter(x=>x.s==="passed").length,"passed;",JSON.stringify(base.filter(x=>x.s!=="passed")));
for(const [name,file,from,to,tests] of breaks){const s=readFileSync(file,"utf8");if(s.split(from).length!==2){console.log("NOT APPLIED",name);continue;}
 writeFileSync(file,s.replace(from,()=>to));try{const r=run(tests).filter(x=>x.s!=="passed");console.log(`BREAK ${name}: ${r.length} failed`);for(const x of r.slice(0,6))console.log("   ",x.s,x.f,"|",x.t,"|",x.m);}finally{writeFileSync(file,s);}}
