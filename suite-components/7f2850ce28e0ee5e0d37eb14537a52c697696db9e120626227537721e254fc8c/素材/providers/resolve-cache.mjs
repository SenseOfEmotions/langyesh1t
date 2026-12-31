// Short-lived, exact URL keys. Never persist public link parameters or failures.
export function createResolver({limit=16,ttl=45000,now=Date.now}={}){
  const pending=new Map(),ready=new Map();
  return async (key,load,{refresh=false,valid=()=>true}={})=>{
    const time=now();
    for(const [k,v] of ready)if(time>=v.deadline)ready.delete(k);
    if(pending.has(key))return structuredClone(await pending.get(key));
    if(!refresh&&ready.has(key)&&valid(ready.get(key).value))return structuredClone(ready.get(key).value);
    ready.delete(key);
    const job=Promise.resolve().then(load);
    pending.set(key,job);
    try{
      const value=await job;
      if(valid(value)){
        if(ready.size>=limit)ready.delete(ready.keys().next().value);
        ready.set(key,{value,deadline:now()+ttl});
      }
      return structuredClone(value);
    }finally{pending.delete(key)}
  };
}
