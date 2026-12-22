import { Language as Grammar, Parser, type Node } from "web-tree-sitter";
import type { Language } from "../../shared/language";

export type { Node };

/** Where to load WebAssembly from: URLs in the browser, file contents in tests. */
export interface WasmSources {
  runtimeUrl?: string;
  grammar: (language: Language) => string | Uint8Array;
}

export type Parse = <T>(code: string, language: Language, read: (root: Node) => T) => Promise<T>;

/** Creates a parser that loads each language once, the first time it is needed. */
export function createParser({ runtimeUrl, grammar }: WasmSources): Parse {
  let ready: Promise<void> | undefined;
  const grammars = new Map<Language, Promise<Grammar>>();

  return async (code, language, read) => {
    ready ??= Parser.init(runtimeUrl ? { locateFile: () => runtimeUrl } : undefined);
    await ready;
    if (!grammars.has(language)) grammars.set(language, Grammar.load(grammar(language)));

    const parser = new Parser();
    parser.setLanguage(await grammars.get(language)!);
    const tree = parser.parse(code);
    try {
      return read(tree!.rootNode);
    } finally {
      // WebAssembly memory isn't freed automatically.
      tree?.delete();
      parser.delete();
    }
  };
}
