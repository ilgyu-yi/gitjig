import fs from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

export async function replacePathAfterReview(arm,changed,file,target) {
 // Directory notifications can coalesce past the review marker. Observe its
 // durable state, including a marker written before this waiter starts.
 const signal=AbortSignal.timeout(13000);
 while (!await fs.stat(arm).then(()=>true,()=>false)) await delay(10,undefined,{signal});
 signal.throwIfAborted();
 const next=file+'.next';
 await fs.symlink(target,next);
 await fs.rename(next,file);
 await fs.writeFile(changed,'changed');
}
