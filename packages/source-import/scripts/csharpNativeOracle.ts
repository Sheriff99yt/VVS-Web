import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import pins from '../test/native-csharp/pins.json';
export interface CSharpOracleInput { cases: { id: string; files: { path: string; source: string }[] }[] }
/** Trusted pinned compile/type oracle. Fixture assemblies are never loaded or executed. */
export function runPinnedCSharpOracle(fixtures: CSharpOracleInput, options: { cacheFile?: string } = {}) {
  const harness = join(import.meta.dir, '../test/native-csharp');
  const nativeEnvironment = { ...Bun.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', DOTNET_NOLOGO: '1' };
  if (new Set(fixtures.cases.map(fixture => fixture.id)).size !== fixtures.cases.length) throw new Error('Duplicate native C# fixture identities.');
  function command(args: string[]): string {
    const result = Bun.spawnSync(args, { cwd: harness, env: nativeEnvironment });
    if (result.exitCode) throw new Error(`Native C# command failed: ${args[0]} ${args[1]}\n${result.stdout.toString()}${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  }
  if (command(['dotnet', '--version']) !== pins.sdk) throw new Error(`Pinned SDK ${pins.sdk} is required.`);
  const sdkLine = command(['dotnet', '--list-sdks']).split(/\r?\n/).find(line => line.startsWith(`${pins.sdk} [`));
  const sdkDirectory = sdkLine?.match(/\[([^\]]+)\]/)?.[1];
  if (!sdkDirectory) throw new Error('Pinned SDK installation directory is unavailable.');
  const dotnetRoot = dirname(sdkDirectory);
  const referenceDirectory = join(dotnetRoot, 'packs/Microsoft.NETCore.App.Ref', pins.runtime, 'ref/net9.0');
  const roslynDirectory = join(sdkDirectory, pins.sdk, 'Roslyn/bincore');
  for (const [directory, inventory] of [[referenceDirectory, pins.references], [roslynDirectory, pins.roslyn]] as const) {
    if (!existsSync(directory)) throw new Error(`Native C# evidence prerequisite unavailable: ${directory}`);
    for (const [name, expected] of Object.entries(inventory)) {
      const bytes = readFileSync(join(directory, name));
      if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error(`Pinned native assembly changed: ${name}`);
    }
  }
  if (readdirSync(referenceDirectory).filter(name => name.endsWith('.dll')).length !== Object.keys(pins.references).length) throw new Error('Pinned native reference inventory drift.');
  const assembly = join(harness, 'bin/Release/net9.0/NativeValidator.dll');
  const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const sources = Object.fromEntries(['Program.cs', 'NativeValidator.csproj', 'NuGet.Config', 'pins.json'].map(name => [name, hash(join(harness, name))]));
  let reuseHarness = false;
  if (options.cacheFile && existsSync(options.cacheFile) && existsSync(assembly)) {
    const previous = JSON.parse(readFileSync(options.cacheFile, 'utf8'));
    reuseHarness = previous.sdk === pins.sdk && JSON.stringify(previous.sources) === JSON.stringify(sources) && previous.assemblySha256 === hash(assembly);
  }
  if (!reuseHarness) {
    command(['dotnet', 'restore', '--configfile', join(harness, 'NuGet.Config'), '--verbosity', 'quiet']);
    command(['dotnet', 'build', '--no-restore', '--configuration', 'Release', '--verbosity', 'quiet', '-p:UseSharedCompilation=false']);
    if (options.cacheFile) writeFileSync(options.cacheFile, JSON.stringify({ sdk: pins.sdk, sources, assemblySha256: hash(assembly) }, null, 2) + '\n');
  }
  const result = Bun.spawnSync(['dotnet', join(harness, 'bin/Release/net9.0/NativeValidator.dll'), referenceDirectory], {
    cwd: harness, env: nativeEnvironment, stdin: Buffer.from(JSON.stringify(fixtures)),
  });
  if (result.exitCode) throw new Error(`Native C# oracle failed: ${result.stderr.toString()}`);
  const nativeResult = JSON.parse(result.stdout.toString()) as { native: { roslynFileVersion: string; runtime: string; language: string; target: string; nullable: string }; observations: Record<string, unknown>[] };
  if (nativeResult.native.roslynFileVersion !== pins.roslynFileVersion || nativeResult.native.runtime !== pins.runtime || nativeResult.native.language !== `CSharp${pins.language}` || nativeResult.native.target.toLowerCase() !== pins.target || nativeResult.native.nullable.toLowerCase() !== pins.nullable) throw new Error('Loaded native Roslyn/runtime/options differ from the pinned profile.');
  return nativeResult;
}
