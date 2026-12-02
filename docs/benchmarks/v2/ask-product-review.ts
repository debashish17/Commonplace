import { buildCorpus } from '../../../apps/server/src/eval/corpus.js';
import { EvalRepo } from '../../../apps/server/src/eval/repo.js';
import { askV2Question } from '../../../apps/server/src/ask/v2/pipeline.js';
import { resolveInterval } from '../../../apps/server/src/ask/v2/resolve.js';
const corpus = buildCorpus();
const repo = new EvalRepo(corpus);
const person = corpus.people.find(p => p.workspaceId === 'ws-eval-01')!;
const claims = {workspaceId:'ws-eval-01',userId:person.id,name:person.name};
const base = {repo,claims,now:Date.parse('2026-12-02T12:00:00Z')};
const outputs: unknown[] = [];
for (const question of [
  'Which projects are blocked?',
  'Compare Acme Payments Integration and Acme Billing Portal status',
  'How many open tasks does Acme Payments Integration have?',
  'What is the status of Acme Payments Integration?',
  'Who owns it?',
]) {
  const response = await askV2Question({...base,question,priorTurns:['What is the status of Acme Payments Integration?']});
  outputs.push({question,response});
}
const question = 'What is the status of Acme Payments Integration?';
const supported = await askV2Question({...base,question});
const maliciousNarrative = await askV2Question({...base,question,llm:{
  extractMeeting:async()=>({}),answer:async()=>({}),
  answerV2:async()=>({...supported,answer:'All projects are complete and the customer has paid $1 million.'}),
}});
outputs.push({test:'unsupported model narrative',response:maliciousNarrative});
outputs.push({test:'last month',interval:resolveInterval('What changed last month?','2026-12-02')});
for (const narrative of [
  'Acme Payments Integration Go-live is not 2026-11-22.',
  'Acme Payments Integration has 99 open tasks.',
  'Acme Payments Integration has 99 tasks.',
  'Acme Payments Integration is done.',
]) {
  const response = await askV2Question({...base,question,llm:{
    extractMeeting:async()=>({}),answer:async()=>({}),
    answerV2:async()=>({...supported,answer:narrative}),
  }});
  outputs.push({test:'contradiction/count model narrative',injected:narrative,response});
}
console.log(JSON.stringify(outputs,null,2));
