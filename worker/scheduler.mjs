// Independent backup trigger: the existing GitHub workflows still collect and upload data.
const repo='https://api.github.com/repos/kryfie/bigmoney/actions/workflows/';
const minute=60_000;
export function lastHistoryDue(now){
  const d=new Date(now);
  d.setUTCHours(4,17,0,0);
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  if(d.getTime()>now)d.setUTCDate(d.getUTCDate()-7);
  return d.getTime();
}
async function dispatchIfIdle({workflow,token,now,cooldown,request}){
  const endpoint=repo+workflow;
  const headers={'Accept':'application/vnd.github+json','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28','User-Agent':'big-money-scheduler'};
  // Workers supports manual redirects without a compatibility flag. Reject non-2xx
  // responses below, so the GitHub token is never forwarded to a redirect target.
  const get=await request(endpoint+'/runs?per_page=5',{headers,redirect:'manual',signal:AbortSignal.timeout(15_000)});
  if(!get.ok)throw new Error(`${workflow}: GitHub list HTTP ${get.status}`);
  const {workflow_runs:runs}=await get.json();
  if(!Array.isArray(runs))throw new Error(`${workflow}: invalid run list`);
  if(runs.some(r=>r.status!=='completed'))return 'already-running';
  if(runs.some(r=>Number.isFinite(Date.parse(r.created_at))&&now-Date.parse(r.created_at)<cooldown))return 'recent-attempt';
  const post=await request(endpoint+'/dispatches',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({ref:'main'}),redirect:'manual',signal:AbortSignal.timeout(15_000)});
  if(!post.ok)throw new Error(`${workflow}: GitHub dispatch HTTP ${post.status}`);
  return 'dispatched';
}
export async function checkSchedules(env,{now=Date.now(),request=fetch}={}){
  const token=env.GITHUB_ACTIONS_TOKEN;
  if(!token)return {status:'not-configured'};
  const [snapshot,history]=await Promise.all([
    env.DB.prepare('SELECT observed_at FROM snapshots ORDER BY observed_at DESC LIMIT 1').first(),
    env.DB.prepare("SELECT created_at FROM historical_models WHERE id='btc'").first()
  ]);
  const age=now-Date.parse(snapshot?.observed_at),created=Date.parse(history?.created_at);
  const results=await Promise.allSettled([
    !Number.isFinite(age)||age>=35*minute?dispatchIfIdle({workflow:'agents.yml',token,now,cooldown:10*minute,request}):'fresh',
    !Number.isFinite(created)||created<lastHistoryDue(now)?dispatchIfIdle({workflow:'history.yml',token,now,cooldown:60*minute,request}):'fresh'
  ]);
  const result={agents:results[0].status==='fulfilled'?results[0].value:'failed',history:results[1].status==='fulfilled'?results[1].value:'failed'};
  console.log('Big Money scheduler',JSON.stringify(result));
  const errors=results.filter(r=>r.status==='rejected');
  if(errors.length)throw new Error(errors.map(r=>r.reason?.message||'Scheduler error').join('; '));
  return result;
}
