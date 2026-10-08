import rows from './csharp-direct-call-cases.json';
export interface CSharpDirectCallCase { id: string; source: string; valid: boolean; functions: string[]; supported?: boolean; analysisOnly?: boolean }
export const CSHARP_DIRECT_CALL_CASES = rows as CSharpDirectCallCase[];
