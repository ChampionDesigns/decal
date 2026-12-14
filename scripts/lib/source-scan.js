/**
 * Telling JavaScript code from JavaScript prose.
 *
 * One pass classifies every character as code, comment, string, template chunk or
 * regex literal, because a quote, a backtick or a slash only means what it means once
 * the scanner knows where it already is. `stripComments`, `comments` and `strings` are
 * three readings of that same pass.
 */

const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else', 'yield', 'await', 'throw', 'default', 'extends']);
const CONTROL_WORDS = new Set(['if', 'while', 'for', 'with']);
const BLOCK_AFTER_WORD = new Set(['else', 'do', 'try', 'finally']);

const isLineEnd = (c) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
const isSpace = (c) => /\s/.test(c);
const isWordChar = (c) => /[A-Za-z0-9_$\\]/.test(c) || (c > '\u007f' && !isSpace(c));

const OPENER = { ')': '(', ']': '[' };

function closeBracket(brackets, c) {
    if (c === '}') {
        while (brackets.length > 0 && brackets.at(-1).open !== '{' && brackets.at(-1).open !== '${') brackets.pop();
        return brackets.pop();
    }
    return brackets.at(-1)?.open === OPENER[c] ? brackets.pop() : undefined;
}

/** Whether a slash after the token `prev` opens a regex literal rather than dividing. */
function regexAllowed(prev) {
    if (prev.kind === 'none') return true;
    if (prev.kind === 'word') return !prev.dot && REGEX_AFTER_WORD.has(prev.text);
    if (prev.kind === 'literal') return false;
    if (prev.kind === 'close') return prev.regexAfter;
    return prev.text !== '++' && prev.text !== '--';
}

/** Whether a brace after the token `prev` opens a block rather than an object literal. */
function opensBlock(prev) {
    if (prev.kind === 'none') return true;
    if (prev.kind === 'word') return !REGEX_AFTER_WORD.has(prev.text) || BLOCK_AFTER_WORD.has(prev.text);
    if (prev.kind === 'close') return prev.text === ')' || prev.regexAfter;
    if (prev.kind === 'punct') return prev.text === ';' || prev.text === '{' || prev.text === '=>' || prev.text === ':';
    return false;
}

/**
 * The one pass. Returns the source with its comments removed, every comment as
 * {line, text}, every string and template chunk as {line, text, kind}, and every
 * regex literal as [start, end], the indexes of its two slashes.
 */
function scan(source, { dropStrings = false } = {}) {
    const found = [];
    const literals = [];
    const regexes = [];
    let out = '';
    let state = 'code';
    let start = 0;
    let inClass = false;
    let prev = { kind: 'none', end: 0 };
    let before = prev;
    const brackets = [];

    const lines = [0];
    for (let i = 0; i < source.length; i += 1) {
        const c = source[i];
        if (c === '\n' || c === '\u2028' || c === '\u2029' || (c === '\r' && source[i + 1] !== '\n')) lines.push(i + 1);
    }
    const lineAt = (index) => {
        let lo = 0;
        let hi = lines.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (lines[mid] <= index) lo = mid;
            else hi = mid - 1;
        }
        return lo + 1;
    };
    const literal = (kind, end) => {
        if (end > start) literals.push({ line: lineAt(start), text: source.slice(start, end), kind });
    };
    const token = (kind, text, i, extra = {}) => { before = prev; prev = { kind, text, end: i + 1, ...extra }; };
    const isWord = (t, text) => t.kind === 'word' && !t.dot && t.text === text;
    const escape = (i) => {
        if (!dropStrings) out += source.slice(i, i + 2);
        return i + 1;
    };

    for (let i = 0; i < source.length; i += 1) {
        const c = source[i];
        const next = source[i + 1];

        if (state === 'code') {
            if (c === '/' && next === '/') { state = 'line'; start = i; i += 1; continue; }
            if (c === '/' && next === '*') { state = 'block'; start = i; i += 1; continue; }
            out += c;
            if (isSpace(c)) continue;
            if (c === '/' && regexAllowed(prev)) { state = 'regex'; start = i; inClass = false; continue; }
            if (c === '`') { state = '`'; start = i + 1; continue; }
            if (c === "'" || c === '"') { state = c; start = i + 1; continue; }
            if (isWordChar(c)) {
                const end = c === '\\' && next !== undefined && !isLineEnd(next) ? i + 1 : i;
                const text = source.slice(i, end + 1);
                out += source.slice(i + 1, end + 1);
                if (prev.kind === 'word' && prev.end === i) prev = { ...prev, text: prev.text + text, end: end + 1 };
                else token('word', text, end, { dot: prev.kind === 'punct' && (prev.text === '.' || prev.text === '?.') });
                i = end;
                continue;
            }
            if (c === '(') { brackets.push({ open: c, control: (prev.kind === 'word' && !prev.dot && CONTROL_WORDS.has(prev.text)) || (isWord(prev, 'await') && isWord(before, 'for')) }); token('punct', c, i); continue; }
            if (c === '[') { brackets.push({ open: c }); token('punct', c, i); continue; }
            if (c === '{') { brackets.push({ open: c, block: opensBlock(prev) }); token('punct', c, i); continue; }
            if (c === ')' || c === ']' || c === '}') {
                const top = closeBracket(brackets, c);
                if (c === '}' && top && top.open === '${') { state = '`'; start = i + 1; continue; }
                const regexAfter = c === ')' ? Boolean(top && top.control) : c === '}' ? (top ? Boolean(top.block) : true) : false;
                token('close', c, i, { regexAfter });
                continue;
            }
            const joined = prev.kind === 'punct' && prev.end === i ? prev.text + c : '';
            if (joined === '++' || joined === '--' || joined === '=>' || joined === '?.') { token('punct', joined, i); continue; }
            token('punct', c, i);
        } else if (state === 'line') {
            if (isLineEnd(c)) { found.push({ line: lineAt(start), text: source.slice(start, i) }); state = 'code'; out += c; }
        } else if (state === 'block') {
            if (c === '*' && next === '/') {
                found.push({ line: lineAt(start), text: source.slice(start, i + 2) });
                state = 'code';
                i += 1;
            }
        } else if (state === 'regex') {
            out += c;
            if (c === '\\' && next !== undefined && !isLineEnd(next)) { out += next; i += 1; continue; }
            if (isLineEnd(c)) { state = 'code'; token('literal', '/', i); continue; }
            if (c === '[') inClass = true;
            else if (c === ']') inClass = false;
            else if (c === '/' && !inClass) { regexes.push([start, i]); state = 'code'; token('literal', '/', i); }
        } else if (state === '`') {
            if (c === '\\') { i = escape(i); continue; }
            /* An interpolation is code: without this a nested template reads as a close. */
            if (c === '$' && next === '{') {
                literal('template', i);
                state = 'code';
                if (!dropStrings) out += '${';
                brackets.push({ open: '${' });
                i += 1;
                token('punct', '${', i);
                continue;
            }
            if (c === '`') { literal('template', i); state = 'code'; out += c; token('literal', c, i); continue; }
            if (!dropStrings) out += c;
        } else {
            if (c === '\\') { i = escape(i); continue; }
            if (c === state) { literal('string', i); state = 'code'; out += c; token('literal', c, i); } else if (!dropStrings) out += c;
        }
    }
    if (state === 'line') found.push({ line: lineAt(start), text: source.slice(start) });
    return { code: out, comments: found, literals, regexes };
}

export function stripComments(source, options) {
    return scan(source, options).code;
}

/**
 * The comments in a JavaScript source, as {line, text}. Strings, template literals and
 * their `${}` interpolations are code, so a backtick or a `/*` inside one is not a
 * comment.
 */
export function comments(source) {
    return scan(source).comments;
}

/**
 * Every string literal and every literal chunk of a template, as {line, text, kind}.
 * An interpolation is code and is not returned; the chunks either side of it are.
 */
export function strings(source) {
    return scan(source).literals;
}

/**
 * Every regex literal in a JavaScript source, as [start, end]: the indexes of its
 * opening and closing slash.
 */
export function regexLiterals(source) {
    return scan(source).regexes;
}
