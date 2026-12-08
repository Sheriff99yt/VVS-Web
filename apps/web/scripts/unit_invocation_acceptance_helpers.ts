import { normalizedNativeScalarSyntax } from '../../../packages/source-import/src/nativeScalarSyntax';
import { normalizedPythonSyntax } from '../../../packages/source-import/src/python';
import { normalizedImportSyntax } from '../../../packages/source-import/src/validation';

type Language = 'cpp' | 'rust' | 'gdscript' | 'python' | 'javascript';
type Tree = [string, ...(Tree | string)[]];

/** Compare the actual owned function member, not serialized compilation roots.
 * The canonical whole-file/source proof remains separate from this body proof.
 */
export function compareOwnedCodePanelFunction(whole: string, body: string, language: Language, name: string): boolean {
  if (language === 'javascript') {
    type Callable = { type: string; id?: { name: string }; key?: { name: string }; kind?: string; static?: boolean; computed?: boolean;
      async: boolean; generator: boolean; params: unknown; body: unknown };
    const program = (source: string) => JSON.parse(normalizedImportSyntax(source));
    const declarations = (program(whole).body as Callable[]).filter(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    const methods = program(`class Preview {\n${body}\n}`).body[0].body.body as Callable[];
    const method = methods[0];
    const signatureAndBody = (node: Callable) => [node.async, node.generator, node.params, node.body];
    return declarations.length === 1 && methods.length === 1 && method.type === 'ClassMethod' && method.kind === 'method'
      && !method.static && !method.computed && method.key?.name === name
      && JSON.stringify(signatureAndBody(declarations[0])) === JSON.stringify(signatureAndBody(method));
  }
  const members = (source: string): { name: string; member: unknown }[] => {
    if (language === 'python') {
      const tree = JSON.parse(normalizedPythonSyntax(source)) as [string, unknown[]];
      return tree[1].filter((node): node is [string, [string, unknown][]] => Array.isArray(node) && node[0] === 'FunctionDefinition').map(member => {
        const identifier = member[1].find(child => child[0] === 'VariableName');
        return { name: String(identifier?.[1] ?? ''), member };
      });
    }
    const tree = JSON.parse(normalizedNativeScalarSyntax(source, language)) as Tree;
    const functions = tree.slice(1).filter((node): node is Tree => Array.isArray(node) && node[0] === (language === 'rust' ? 'function_item' : 'function_definition'));
    return functions.map(member => {
      const children = member.slice(1).filter((node): node is Tree => Array.isArray(node));
      const container = language === 'cpp' ? children.find(node => node[0] === 'function_declarator') : member;
      const nameKind = language === 'gdscript' ? 'name' : 'identifier';
      const identifier = container?.slice(1).find(node => Array.isArray(node) && node[0] === nameKind) as Tree | undefined;
      return { name: String(identifier?.[1] ?? ''), member };
    });
  };
  const actual = members(whole).filter(member => member.name === name), preview = members(body);
  return actual.length === 1 && preview.length === 1 && preview[0].name === name
    && JSON.stringify(actual[0].member) === JSON.stringify(preview[0].member);
}
