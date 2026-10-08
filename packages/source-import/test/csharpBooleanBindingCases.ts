import rows from './csharp-boolean-binding-cases.json';
export interface CSharpBooleanBindingCase { id: string; source: string; valid: boolean; functions: string[]; supported?: boolean; mapped?: boolean; analysisOnly?: boolean }
export const CSHARP_BOOLEAN_BINDING_CASES = rows as CSharpBooleanBindingCase[];
