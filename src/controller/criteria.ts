import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { jsonSha256, sha256 } from '../shared/digest.js';
const criteriaFiles = ['MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md'] as const;
const select = (text: string, prefix: string, ids: string[]) => {
    const sections = text.split(/(?=^## )/m);
    for (const id of ids) {
        if (sections.filter(section => section.startsWith(`## ${prefix}${id}.`)).length !== 1)
            throw new Error(`Required owned workflow criteria section missing/duplicate: ${prefix}${id}`);
    }
    return sections.filter(section => ids.some(id => section.startsWith(`## ${prefix}${id}.`))).join('\n');
};
function criteriaFrom(texts: Record<string, string>) {
    const assets: Record<string, {
        sha256: string;
        selected: string;
    }> = {};
    for (const name of criteriaFiles) {
        const text = texts[name]!;
        if (!text?.trim())
            throw new Error(`Required owned workflow criteria empty: ${name}`);
        const selected = name === 'DESIGN.md'
            ? select(text, 'D', ['2', '4', '5', '6', '7', '10'])
            : name === 'CONTRACTS.md' ? select(text, 'C', ['0', '1', '2', '3', '4', '8', '9', '10']) : text;
        if (!selected)
            throw new Error(`Required owned workflow criteria missing: ${name}`);
        assets[name] = { sha256: sha256(text), selected };
    }
    const text = 'Product normative workflow criteria. These govern this product; the adopter is not required to author these files. Owner task requirements/rules remain separate authoritative inputs.\n' + Object.entries(assets).map(([name, a]) => `\n# ${name}\n${a.selected}`).join('\n');
    return { text, assets, hash: jsonSha256(assets) };
}
export async function loadCriteria() {
    const texts: Record<string, string> = {};
    for (const name of criteriaFiles)
        texts[name] = await fs.readFile(new URL(`../../${name}`, import.meta.url), 'utf8');
    return criteriaFrom(texts);
}
function readCriteriaBytes() {
    return criteriaFiles.map(name => fsSync.readFileSync(new URL(`../../${name}`, import.meta.url)));
}
function decodeCriteria(bytes: Buffer[]) {
    return Object.fromEntries(criteriaFiles.map((name, i) => [name, bytes[i]!.toString('utf8')]));
}
export function loadCriteriaSync() {
    return criteriaFrom(decodeCriteria(readCriteriaBytes()));
}

let lastCriteriaHash: { bytes: Buffer[]; hash: string } | undefined;
export function loadCriteriaHashSync(): string {
    const bytes = readCriteriaBytes();
    // Read all files each time. Decode only the exact bytes of a changed selection.
    const previous = lastCriteriaHash;
    if (previous && bytes.every((value, i) => value.equals(previous.bytes[i]!)))
        return previous.hash;
    const { hash } = criteriaFrom(decodeCriteria(bytes));
    lastCriteriaHash = { bytes, hash };
    return hash;
}
