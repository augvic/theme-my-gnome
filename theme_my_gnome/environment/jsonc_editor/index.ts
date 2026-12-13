/** Edits one object in a JSON-with-comments document without reformatting the user's settings. */
export class JsoncEditor {
    private readonly start = '// >>> theme-my-gnome >>>';
    private readonly end = '// <<< theme-my-gnome <<<';

    isValid(text: string): boolean { return this.parse(text) !== null; }

    /** Add a string to a top-level array while retaining comments and all existing entries. */
    addToStringArray(text: string, property: string, value: string): string | null {
        const source = text.trim() ? text : '{}\n';
        const root = this.parse(source);
        if (root === null)
            return null;
        const member = this.member(source, property);
        if (member !== null) {
            const current = root[property];
            if (!Array.isArray(current) || !current.every(item => typeof item === 'string'))
                return null;
            if (current.includes(value))
                return source;
            const position = member.start + 1;
            const addition = `${JSON.stringify(value)}${current.length > 0 ? ', ' : ''}`;
            return source.slice(0, position) + addition + source.slice(position);
        }
        const newline = source.includes('\r\n') ? '\r\n' : '\n';
        const opening = this.mask(source).indexOf('{');
        const entry = `${newline}${this.indentation(source)}${JSON.stringify(property)}: [${JSON.stringify(value)}]${Object.keys(root).length ? ',' : ''}${newline}`;
        return source.slice(0, opening + 1) + entry + source.slice(opening + 1);
    }

    /** Update an object nested one level below a setting, keeping other members of that setting intact. */
    updateNestedObject(text: string, property: string, nested: string, values: Readonly<Record<string, string>> | null): string | null {
        const source = text.trim() ? text : '{}\n';
        const root = this.parse(source);
        if (root === null)
            return null;
        const parent = this.member(source, property);
        if (parent !== null) {
            const value = root[property];
            if (value === null || typeof value !== 'object' || Array.isArray(value))
                return null;
            const existing = source.slice(parent.start, parent.end);
            const updated = this.updateObject(existing, nested, values);
            return updated === null ? null : source.slice(0, parent.start) + updated + source.slice(parent.end);
        }
        if (values === null || Object.keys(values).length === 0)
            return source;
        const object = this.updateObject('{}', nested, values);
        if (object === null)
            return null;
        const newline = source.includes('\r\n') ? '\r\n' : '\n';
        const opening = this.mask(source).indexOf('{');
        const entry = `${newline}${this.indentation(source)}${JSON.stringify(property)}: ${object.replaceAll('\n', newline)}${Object.keys(root).length ? ',' : ''}${newline}`;
        return source.slice(0, opening + 1) + entry + source.slice(opening + 1);
    }

    updateObject(text: string, property: string, values: Readonly<Record<string, string>> | null): string | null {
        let source = text.trim() ? text : '{}\n';
        let root = this.parse(source);
        if (root === null || Array.isArray(root) || typeof root !== 'object')
            return null;
        let member = this.member(source, property);
        if (member !== null && (root[property] === null || typeof root[property] !== 'object' || Array.isArray(root[property])))
            return null;
        if (member !== null) {
            const content = source.slice(member.start, member.end);
            const marker = /\r?\n[\t ]*\/\/ >>> theme-my-gnome >>>\r?\n[\s\S]*?^[\t ]*\/\/ <<< theme-my-gnome <<<\r?\n/gm;
            const stripped = content.replace(marker, '');
            // An incomplete managed block is never guessed at or removed.
            if (/^[\t ]*\/\/ (?:>>> theme-my-gnome >>>|<<< theme-my-gnome <<<)[\t ]*$/m.test(stripped))
                return null;
            source = source.slice(0, member.start) + stripped + source.slice(member.end);
            root = this.parse(source);
            if (root === null)
                return null;
            member = this.member(source, property);
        }
        if (values === null || Object.keys(values).length === 0)
            return source;
        const current = member === null ? {} : root[property] as Record<string, unknown>;
        const additions = Object.entries(values).filter(([key]) => !Object.hasOwn(current, key));
        if (additions.length === 0)
            return source;
        const newline = source.includes('\r\n') ? '\r\n' : '\n';
        const indent = this.indentation(source);
        const innerIndent = indent.repeat(2);
        const block = (hasOthers: boolean): string => [
            `${innerIndent}${this.start}`,
            ...additions.map(([key, value], index) => `${innerIndent}${JSON.stringify(key)}: ${JSON.stringify(value)}${index < additions.length - 1 || hasOthers ? ',' : ''}`),
            `${innerIndent}${this.end}`,
        ].join(newline) + newline;
        if (member !== null) {
            const position = member.start + 1;
            return source.slice(0, position) + newline + block(Object.keys(current).length > 0) + source.slice(position);
        }
        const opening = this.mask(source).indexOf('{');
        const entry = `${newline}${indent}${JSON.stringify(property)}: {${newline}${block(false)}${indent}}${Object.keys(root).length ? ',' : ''}${newline}`;
        return source.slice(0, opening + 1) + entry + source.slice(opening + 1);
    }

    /** Comments and trailing commas become whitespace, so offsets still match the original document. */
    private mask(source: string): string {
        const result = source.split('');
        if (result[0] === '\ufeff') result[0] = ' ';
        let string = false;
        for (let i = 0; i < source.length; i++) {
            const c = source[i]!;
            if (string) {
                if (c === '\\') i++;
                else if (c === '"') string = false;
            } else if (c === '"') {
                string = true;
            } else if (c === '/' && source[i + 1] === '/') {
                while (i < source.length && source[i] !== '\n' && source[i] !== '\r') result[i++] = ' ';
                i--;
            } else if (c === '/' && source[i + 1] === '*') {
                const start = i;
                let closed = false;
                result[i++] = ' ';
                result[i] = ' ';
                while (++i < source.length) {
                    if (source[i] === '*' && source[i + 1] === '/') { result[i++] = ' '; result[i] = ' '; closed = true; break; }
                    if (source[i] !== '\n' && source[i] !== '\r') result[i] = ' ';
                }
                if (!closed) result[start] = '/';
            }
        }
        let masked = result.join('');
        // Ignore commas before a closing brace or bracket, but only outside strings.
        string = false;
        for (let i = 0; i < masked.length; i++) {
            if (string) {
                if (masked[i] === '\\') i++;
                else if (masked[i] === '"') string = false;
            } else if (masked[i] === '"') string = true;
            else if (masked[i] === ',') {
                let next = i + 1;
                while (/\s/.test(masked[next] ?? '') && next < masked.length) next++;
                if (masked[next] === '}' || masked[next] === ']') result[i] = ' ';
            }
        }
        masked = result.join('');
        return masked;
    }

    private parse(source: string): Record<string, unknown> | null {
        try {
            const value: unknown = JSON.parse(this.mask(source));
            return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
        } catch { return null; }
    }

    /** Find a top-level member's value, including nested arrays and objects and quoted delimiters. */
    private member(source: string, key: string): { start: number; end: number } | null {
        const text = this.mask(source);
        let i = text.indexOf('{') + 1;
        let found: { start: number; end: number } | null = null;
        const whitespace = (): void => { while (/\s/.test(text[i] ?? '') && i < text.length) i++; };
        const readString = (): void => {
            i++;
            while (i < text.length) {
                if (text[i] === '\\') i += 2;
                else if (text[i++] === '"') break;
            }
        };
        while (i < text.length) {
            whitespace();
            if (text[i] === '}' || text[i] === undefined) break;
            const keyStart = i;
            readString();
            const name = JSON.parse(text.slice(keyStart, i)) as string;
            whitespace(); i++; whitespace();
            const start = i;
            let depth = 0;
            while (i < text.length) {
                const c = text[i];
                if (c === '"') { readString(); continue; }
                if (c === '{' || c === '[') depth++;
                else if (c === '}' || c === ']') {
                    if (depth === 0) break;
                    depth--;
                } else if (c === ',' && depth === 0) break;
                i++;
                if (depth === 0 && (c === '}' || c === ']')) break;
            }
            if (name === key) found = { start, end: i };
            whitespace();
            if (text[i] === ',') i++;
            else break;
        }
        return found;
    }

    private indentation(source: string): string {
        return /^([\t ]+)"/m.exec(source)?.[1] || '    ';
    }
}
