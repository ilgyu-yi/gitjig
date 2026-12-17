import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {constants as textCapacity} from 'node:buffer';
const maximumReadBytes = Math.floor((Math.min(textCapacity.MAX_STRING_LENGTH,textCapacity.MAX_LENGTH-1)-1024)*3/4);
const roots = ['/work', '/input', '/scratch'];
const inside = (p, r) => p === r || p.startsWith(r + '/');
const descriptor = handle => '/proc/self/fd/' + handle.fd;
function requireRoot(file, writable) {
  if (!roots.some(root => inside(file, root)) || (writable && inside(file, '/input')))
    throw new Error('path outside declared access');
}
async function checkedOpen(file, flags, writable) {
  const handle = await fs.open(file, flags);
  try {
    requireRoot(await fs.realpath(descriptor(handle)), writable);
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
async function writeTarget(target, encoded) {
  const parent = await checkedOpen(path.dirname(target), constants.O_RDONLY | constants.O_DIRECTORY, true);
  try {
    const leaf = path.join(descriptor(parent), path.basename(target));
    const flags = constants.O_WRONLY | constants.O_NONBLOCK;
    let handle;
    try { handle = await checkedOpen(leaf, flags, true); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      handle = await checkedOpen(leaf, flags | constants.O_CREAT | constants.O_EXCL, true);
    }
    try {
      if (!(await handle.stat()).isFile()) throw new Error('write requires a regular file');
      const bytes = Buffer.from(encoded, 'base64');
      await handle.truncate(0);
      await handle.writeFile(bytes);
    } finally { await handle.close(); }
  } finally { await parent.close(); }
}
async function makeDirectory(target) {
  const root = roots.find(candidate => inside(target, candidate));
  const flags = constants.O_RDONLY | constants.O_DIRECTORY;
  let parent = await checkedOpen(root, flags, true);
  try {
    for (const component of path.relative(root, target).split('/').filter(Boolean)) {
      const child = path.join(descriptor(parent), component);
      try { await fs.mkdir(child); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      const next = await checkedOpen(child, flags, true);
      await parent.close();
      parent = next;
    }
  } finally { await parent.close(); }
}
let bytes = 0; const chunks = [];
try {
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 24 * 1024 * 1024) throw new Error('request exceeds limit');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const target = path.resolve(request.path);
  const writable = ['write', 'mkdir'].includes(request.op) || request.mode === 'read-write';
  requireRoot(target, writable);
  let result = {ok:true};
  switch (request.op) {
    case 'read': {
      if (!Number.isSafeInteger(request.maxBytes) || request.maxBytes < 1 || request.maxBytes > maximumReadBytes) throw new Error('invalid read limit');
      const handle = await checkedOpen(target, constants.O_RDONLY | constants.O_NONBLOCK, false);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > request.maxBytes) throw new Error('file unsupported or exceeds read limit');
        // A generous selected ceiling must not allocate that ceiling for every
        // small file. Still read one extra byte and reject growth/overflow.
        const data = Buffer.alloc(Math.min(stat.size + 1, request.maxBytes + 1));
        let length = 0;
        while (length < data.length) { const got = await handle.read(data, length, data.length-length, null); if (!got.bytesRead) break; length += got.bytesRead; }
        const after = await handle.stat();
        if (length > request.maxBytes || length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('file exceeds read limit or changed');
        result.data = data.subarray(0,length).toString('base64');
      } finally { await handle.close(); }
      break;
    }
    case 'write': await writeTarget(target, request.data); break;
    case 'mkdir': await makeDirectory(target); break;
    case 'access': {
      const handle = await checkedOpen(target, constants.O_RDONLY | constants.O_NONBLOCK, writable);
      try { await fs.access(descriptor(handle), writable ? 6 : 4); }
      finally { await handle.close(); }
      break;
    }
    default: throw new Error('unsupported operation');
  }
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stdout.write(JSON.stringify({ok:false,error:String(error.message),code:error.code ?? 'IO_ERROR'}));
  process.exitCode=1;
}
