// Local setup: node staff.js owner | kitchen | waiter
// Each run replaces that station's key and revokes its existing sessions.
'use strict';
const { DatabaseSync }=require('node:sqlite');
const { randomBytes, createHash, timingSafeEqual }=require('node:crypto');
const path=require('node:path');
const { homedir }=require('node:os');
const filename=()=>process.env.WASTEWISE_DB||path.join(homedir(),'wastewise.sqlite');
const roles=['owner','kitchen','waiter'];
const issue=()=>randomBytes(24).toString('base64url');
const digest=key=>createHash('sha256').update(key).digest('hex');
const lifetime=8*60*60*1000;

function access(db,now=Date.now){
  db.exec('CREATE TABLE IF NOT EXISTS staff_keys (role TEXT PRIMARY KEY, digest TEXT NOT NULL)');
  const find=db.prepare('SELECT digest FROM staff_keys WHERE role=?');
  const sessions=new Map();
  let failures=0,until=0;
  function signOut(token){sessions.delete(token)}
  function roleOf(token){
    const s=sessions.get(token);
    if(!s)return 'customer';
    if(s.expires<=now()||find.get(s.role)?.digest!==s.version){
      signOut(token);
      return 'customer';
    }
    return s.role;
  }
  function login(role,key){
    const time=now();
    for(const [id,s] of sessions)if(s.expires<=time)sessions.delete(id);
    if(time>=until){failures=0;until=time+60000}
    if(failures>=10)throw Object.assign(new Error('Try again in one minute.'),{status:429});
    const row=roles.includes(role)&&find.get(role);
    if(!row||typeof key!=='string'||key.length!==32||
       !timingSafeEqual(Buffer.from(row.digest),Buffer.from(digest(key)))){
      failures++;
      throw Object.assign(new Error('Check your station and access key.'),{status:401});
    }
    const token=issue();
    sessions.set(token,{role,version:row.digest,expires:time+lifetime});
    return {role,token,expires:time+lifetime};
  }
  return {login,roleOf,signOut};
}
function provision(db,role){
  if(!roles.includes(role))throw new Error('Choose owner, kitchen or waiter.');
  access(db);
  const key=issue();
  db.prepare('INSERT OR REPLACE INTO staff_keys(role,digest) VALUES (?,?)').run(role,digest(key));
  return key;
}
module.exports={filename,access,provision,issue,digest};
if(require.main===module){
  const role=process.argv[2];
  if(!roles.includes(role)){
    console.error('Usage: node staff.js <owner|kitchen|waiter>');
    process.exitCode=1;
  }else{
    process.umask(0o077);
    const db=new DatabaseSync(filename());
    try{console.log('Save this '+role+' key privately. Shown once:',provision(db,role))}
    finally{db.close()}
  }
}
