#!/usr/bin/env node
/** Formats product TypeScript with the TypeScript language-service formatter. Edits whitespace only. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settings = {
    indentSize: 4, tabSize: 4, newLineCharacter: '\n', convertTabsToSpaces: true, indentStyle: ts.IndentStyle.Smart,
    trimTrailingWhitespace: true, semicolons: ts.SemicolonPreference.Ignore,
    insertSpaceAfterCommaDelimiter: true, insertSpaceAfterSemicolonInForStatements: true,
    insertSpaceBeforeAndAfterBinaryOperators: true, insertSpaceAfterConstructor: false,
    insertSpaceAfterKeywordsInControlFlowStatements: true, insertSpaceAfterFunctionKeywordForAnonymousFunctions: false,
    insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis: false, insertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets: false,
    insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true, insertSpaceAfterOpeningAndBeforeClosingEmptyBraces: false,
    insertSpaceAfterOpeningAndBeforeClosingTemplateStringBraces: false, insertSpaceAfterOpeningAndBeforeClosingJsxExpressionBraces: false,
    insertSpaceAfterTypeAssertion: false, insertSpaceBeforeFunctionParenthesis: false, insertSpaceBeforeTypeAnnotation: false,
    placeOpenBraceOnNewLineForFunctions: false, placeOpenBraceOnNewLineForControlBlocks: false,
};

function sources(directory) {
    return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? sources(file) : entry.name.endsWith('.ts') ? [file] : [];
    });
}

/** Formats `text` until the formatter makes no further edits; some edits change the context of later ones. */
export function format(file, text) {
    let current = text;
    for (let pass = 0; pass < 5; pass++) {
        const service = ts.createLanguageService({
            getScriptFileNames: () => [file], getScriptVersion: () => String(pass),
            getScriptSnapshot: name => name === file ? ts.ScriptSnapshot.fromString(current) : undefined,
            getCurrentDirectory: () => repository, getCompilationSettings: () => ({noResolve: true}),
            getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
            fileExists: name => name === file, readFile: name => name === file ? current : undefined,
        });
        const edits = service.getFormattingEditsForDocument(file, settings).sort((a, b) => b.span.start - a.span.start);
        let next = current;
        for (const edit of edits) next = next.slice(0, edit.span.start) + edit.newText + next.slice(edit.span.start + edit.span.length);
        if (next === current) return current;
        current = next;
    }
    throw new Error(`Formatting did not settle: ${path.relative(repository, file)}`);
}

async function main(args) {
    const check = args.includes('--check');
    const named = args.filter(argument => argument !== '--check').map(argument => path.resolve(argument));
    const files = named.length ? named : sources(path.join(repository, 'src'));
    const changed = [];
    for (const file of files) {
        const text = fs.readFileSync(file, 'utf8'), formatted = format(file, text);
        if (formatted === text) continue;
        changed.push(path.relative(repository, file));
        if (!check) fs.writeFileSync(file, formatted);
    }
    if (check && changed.length) {
        console.error(`Not formatted (run npm run format):\n${changed.join('\n')}`);
        return 1;
    }
    if (!check && changed.length) console.log(`Formatted ${changed.length} file(s).`);
    return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
