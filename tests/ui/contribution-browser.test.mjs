import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,resource} from '../contributions/fixture.mjs';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {initTheme} from '@earendil-works/pi-coding-agent';
import {stripTerminalSequences} from '@earendil-works/pi-tui';
import {HostPicker} from '../../dist/ui/host-picker.js';
import {browseContributions} from '../../dist/ui/contribution-browser.js';
test('narrow tracked resources keep the PR numbers ahead of long repository names', async () => {
    initTheme('dark', false);
    const repository = { owner: 'owner', repository: 'shared-project-with-a-long-repository-name', repositoryId: 9 };
    const resources = [41, 42].map(number => ({ state: 'RETAINED', resourceId: 'resource-' + number, merged: false, missingCount: 0,
        input: { repository, kind: 'pull-request', number } }));
    let frame;
    await browseContributions({
        guard() {},
        async choose(title, items) {
            const picker = new HostPicker(title, items, () => {}, () => {}, () => 10);
            try { frame = picker.render(40).map(stripTerminalSequences).join('\n'); }
            finally { picker.dispose(); }
            return 'Back';
        }
    }, { listTrackedResources: () => ({ resources }) });
    assert.match(frame, /pull-request #41/);
    assert.match(frame, /pull-request #42/);
});
const snapshot=(c,omit=[])=>JSON.stringify(c.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").filter(({name})=>!omit.includes(name)).map(({name})=>[name,c.store.all('SELECT * FROM "'+name+'" ORDER BY rowid')]));
function command(f,choices,extra={}){const shown=[],ui=repositoryCommands({controller:f.c,isCurrent:()=>true,choose:async(title,rows)=>{const pick=choices.shift();if(typeof pick==='function')return pick(title,rows);if(pick===undefined)return;const result=rows.find(row=>row.startsWith(pick));assert.ok(result,'Missing '+pick+' in '+JSON.stringify(rows));return result;},input:async()=>assert.fail('No credential or form for retained reads'),show:async(title,text)=>shown.push({title,text}),notice(){},...extra});return {ui,shown,run:()=>ui.commands[0].run('',f.source)};}
async function world(t){const f=await fixture();t.after(()=>f.close());f.source=f.c.createConversation().conversationId;f.c.setDraft({conversationId:f.source,expectedRevision:0,text:'KEEP 한국어'});f.merged.add(1);f.pr=await f.c.trackRepositoryResource(resource(1));return f;}
test('repository retained browse and inspection are pure; explicit current summary is local-only and idempotent',async t=>{
 const f=await world(t),before=snapshot(f.c),calls=f.calls,h=command(f,['Tracked issues','pull-request #1','Inspect retained','Back','Back','Close']);await h.run();assert.equal(snapshot(f.c),before);assert.equal(f.calls,calls);assert.ok(h.shown[0].text.includes(f.pr.resourceId));assert.match(h.shown[0].title,/not current remote state or approval/);await h.ui.close();
 const protectedBefore=snapshot(f.c,['summary_revisions','summary_members']),prepare=command(f,['Tracked issues','pull-request #1','Prepare local summary','Prepare local summary','Back','Back','Close']);assert.equal(await prepare.run(),'completed');assert.equal(prepare.shown.length,2);const a=JSON.parse(prepare.shown[0].text),b=JSON.parse(prepare.shown[1].text);assert.equal(a.revisionId,b.revisionId);assert.equal(a.publication,'not-prepared');assert.equal(a.complete,true);assert.equal(snapshot(f.c,['summary_revisions','summary_members']),protectedBefore);assert.equal(f.calls,calls);assert.equal(f.c.inspectConversation(f.source).draft.text,'KEEP 한국어');await prepare.ui.close();
});
test('source/selected resource drift and close refuse before a summary or replacement view',async t=>{
 const f=await world(t);let current=true;const stale=command(f,['Tracked issues',(_title,rows)=>{current=false;return rows[0];}],{isCurrent:()=>current});await assert.rejects(stale.run(),/source changed/);assert.deepEqual(stale.shown,[]);await stale.ui.close();
 const changed=command(f,['Tracked issues','pull-request #1',()=>{f.c.store.run("UPDATE tracked_resources SET data=json_set(data,'$.missing',json(?)) WHERE id=?",'["new missing facet"]',f.pr.resourceId);return 'Prepare local summary revision · no publication';}]);await assert.rejects(changed.run(),/observations changed|identity changed/);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM summary_revisions').n,0);await changed.ui.close();
 let entered,release;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r),closing=command(f,['Tracked issues','pull-request #1',async()=>{entered();return gate;}]);const task=closing.run();await ready;const close=closing.ui.close();release('Prepare local summary revision · no publication');await assert.rejects(task,/closing|abort/i);await close;assert.equal(f.c.store.one('SELECT COUNT(*) n FROM summary_revisions').n,0);
});
test('unavailable resources stay explicit and allocate no replacement records',async t=>{
 const f=await world(t);f.c.store.run("UPDATE tracked_resources SET data='{' WHERE id=?",f.pr.resourceId);const before=snapshot(f.c),h=command(f,['Tracked issues','Unavailable retained','Back','Close']);await h.run();assert.match(h.shown[0].title,/Unavailable/);assert.equal(snapshot(f.c),before);await h.ui.close();
});

test('empty retained browser offers only Back and leaves every record unchanged',async t=>{const f=await fixture();t.after(()=>f.close());f.source=f.c.createConversation().conversationId;const before=snapshot(f.c),h=command(f,['Tracked issues',(_title,rows)=>{assert.deepEqual(rows,['Back']);return 'Back';},'Close']);await h.run();assert.equal(snapshot(f.c),before);await h.ui.close();});
