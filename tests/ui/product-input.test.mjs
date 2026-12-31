import test from 'node:test';
import assert from 'node:assert/strict';
import {initTheme} from '@earendil-works/pi-coding-agent';
import {Input,TuiAltScreen} from '@earendil-works/pi-tui';
import {productInput} from '../../dist/ui/product-input.js';
import {uiText} from '../../dist/ui/i18n.js';
import {createNativeEditorFactory} from '../../dist/ui/native-editor.js';
const terminal={columns:100,rows:32,kittyProtocolActive:false,start(){},stop(){},async drainInput(){},write(){},moveBy(){},hideCursor(){},showCursor(){},clearLine(){},clearFromCursor(){},clearScreen(){},setTitle(){},setProgress(){},setProgramStatus(){}};
test('product form defaults append at end, replace with CtrlU, submit literally and cancel without a value',()=>{
    initTheme('dark',false);createNativeEditorFactory();const screen=new TuiAltScreen(terminal,true),values=[];let cancelled=0;
    const form=()=>productInput('Literal path','/한글 작업',value=>values.push(value),()=>cancelled++,screen,'Use an existing directory. Example: /home/alice/.docker.');
    const rendered=form().render(60).join('\n');assert.match(rendered,/Use an existing directory/);assert.match(rendered,/\/home\/alice\/\.docker/);
    let input=form();input.handleInput(' appended');input.handleInput('\r');assert.equal(values.at(-1),'/한글 작업 appended');
    input=form();input.handleInput('\x15');input.handleInput('/다른 폴더');input.handleInput('\r');assert.equal(values.at(-1),'/다른 폴더');
    input=form();input.handleInput('\r');assert.equal(values.at(-1),'/한글 작업');
    input=form();input.handleInput('\x1b');assert.equal(cancelled,1);assert.equal(values.length,3);
});
test('product form key hint follows the UI language and readable key names',()=>{
    initTheme('dark',false);createNativeEditorFactory();const screen=new TuiAltScreen(terminal,true);
    const plain=locale=>productInput('Name','',()=>{},()=>{},screen,undefined,undefined,locale).render(80).join('\n').replace(/\x1b\[[0-9;]*m/gu,'');
    assert.match(plain('ko'),/Enter 확인  Esc\/Ctrl\+C 취소/);assert.doesNotMatch(plain('ko'),/submit|escape/);
    assert.match(plain('en'),/Enter confirm  Esc\/Ctrl\+C cancel/);
    assert.match(plain(undefined),/submit/,'Callers without a locale keep the SDK hint');
});
test('initialization cannot trigger remapped End/CtrlE controls or reinterpret control-bearing defaults',t=>{
    initTheme('dark',false);createNativeEditorFactory({'tui.editor.cursorLineEnd':'ctrl+t','tui.editor.deleteToLineEnd':'end','tui.editor.deleteToLineStart':'ctrl+e'});
    t.after(()=>createNativeEditorFactory());const screen=new TuiAltScreen(terminal,true),values=[];
    const input=productInput('Default','value',value=>values.push(value),()=>assert.fail('Initialization cancelled'),screen);
    assert.deepEqual(values,[]);input.handleInput('x');input.handleInput('\r');assert.deepEqual(values,['valuex']);
    for(const value of ['line\nbreak','tab\tvalue','\x1b[201~\r','value\u2028more','\u0085'])assert.throws(()=>productInput('Rejected',value,()=>assert.fail('Submitted'),()=>{},screen),/single-line form/);
});

for(const rejected of ['first\nsecond','첫 줄\r\n다음 줄','first\tcolumn','unsafe\x1bvalue'])test('literal text forms reject pasted '+JSON.stringify(rejected)+' before normalization or submission',()=>{
    initTheme('dark',false);createNativeEditorFactory();
    const screen=new TuiAltScreen(terminal,true),values=[],issue='Use one literal line';
    const form=productInput('Goal','BEFORE',value=>values.push(value),()=>assert.fail('Paste cancelled'),screen,undefined,issue);
    const field=form.children.find(component=>component instanceof Input);
    form.handleInput('\x1b[200~'+rejected+'\x1b[201~');
    assert.equal(field.getValue(),'BEFORE');assert.ok(form.render(40).join('\n').includes(issue));
    for(const input of ['\r','\n','\x1b[D','\r'])form.handleInput(input);
    assert.deepEqual(values,[],'Neither confirmation nor cursor movement can accept the former value');
    form.handleInput('X');assert.equal(field.getValue(),'BEFORXE');
    assert.ok(!form.render(40).join('\n').includes(issue));
    form.handleInput('\r');assert.deepEqual(values,['BEFORXE']);
});

for(const locale of ['en','ko'])test('single-line fields protect the previous value and restore guidance after correction · '+locale,()=>{
    initTheme('dark',false);createNativeEditorFactory();
    const screen=new TuiAltScreen({...terminal,columns:40,rows:18},true),values=[];
    const guidance='Project path /'+'long/'.repeat(30);
    const form=productInput('Path','/old',value=>values.push(value),()=>assert.fail('Unexpected cancellation'),screen,guidance,undefined,locale);
    const field=form.children.find(component=>component instanceof Input);
    const render=()=>{
        const rows=form.render(40);assert.ok(rows.length<=18,rows.join('\n'));
        return rows.join('').replace(/\x1b\[[0-9;]*m|\s/gu,'');
    };
    const issue=uiText(locale,'common.singleLine').replace(/\s/gu,'');
    try{
        const before=render();
        for(const separator of ['\r','\n','\t','\u0085','\u2028','\u2029']){
            form.handleInput('\x1b[200~file'+separator+'name\x1b[201~');
            for(const key of ['\r','\x1b[D','\x1b[200~\x1b[201~','\r'])form.handleInput(key);
            assert.equal(field.getValue(),'/old');assert.deepEqual(values,[]);
            const warning=render();assert.ok(warning.includes(issue),warning);
            assert.equal(warning.indexOf(issue),warning.lastIndexOf(issue));
        }
        form.handleInput('\x05');form.handleInput('\x15');
        assert.equal(field.getValue(),'');
        form.handleInput('\x1b[200~/old\x1b[201~');
        assert.equal(render(),before);
        form.handleInput('\r');assert.deepEqual(values,['/old']);
    }finally{form.dispose();}
});

test('a safe literal paste replaces its warning and cancellation stays available',()=>{
    initTheme('dark',false);createNativeEditorFactory();
    const screen=new TuiAltScreen(terminal,true),values=[];let cancelled=0;
    const create=()=>productInput('Goal','Original',value=>values.push(value),()=>cancelled++,screen,undefined,'One line only');
    let form=create();form.handleInput('\x1b[200~bad\tvalue\x1b[201~');form.handleInput('\x1b');
    assert.equal(cancelled,1);assert.deepEqual(values,[]);
    form=create();form.handleInput('\x1b[200~bad\nvalue\x1b[201~');
    form.handleInput('\x1b[200~ · 한글\x1b[201~');form.handleInput('\r');
    assert.deepEqual(values,['Original · 한글']);
});
