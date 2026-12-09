/**
 * The command line's scopes and the words for them. No imports, so the root
 * entry a browser loads can carry them too: a page that lists command-line
 * sign-ins says what each may do in the words the terminal prints.
 */

export type CliScope = 'projects:read' | 'projects:write' | 'account:read';
/** Every scope, in the order ochk.io lists them. */
export const CLI_SCOPES: readonly CliScope[] = ['projects:read', 'projects:write', 'account:read'];
/** What each scope lets a sign-in do, short enough to list on one line. */
export const CLI_SCOPE_WORDS: Readonly<Record<CliScope, string>> = Object.freeze({
    'projects:read': 'read your projects and their recent events',
    'projects:write': 'create test projects and change them',
    'account:read': 'read your balance and your notifications',
});

/** A sign-in's scopes in words, joined for one line. */
export function cliScopeWords(scopes: readonly CliScope[]): string {
    return scopes.map((s) => CLI_SCOPE_WORDS[s]).join(', ');
}
