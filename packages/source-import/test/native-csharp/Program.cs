using System.Globalization;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

// Trusted fixture oracle only. Compiled source is never loaded or executed.
if (args.Length != 1) throw new ArgumentException("Pinned reference directory is required.");
var references = Directory.GetFiles(args[0], "*.dll").Order(StringComparer.Ordinal)
    .Select(path => MetadataReference.CreateFromFile(path)).ToArray();
if (references.Length != 164) throw new InvalidOperationException("Pinned reference inventory changed.");
var input = JsonSerializer.Deserialize<FixtureInput>(Console.In.ReadToEnd(), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })
    ?? throw new InvalidOperationException("Missing fixture input.");
var observations = new List<object>();
foreach (var fixture in input.Cases)
{
    var trees = fixture.Files.Select(file => CSharpSyntaxTree.ParseText(file.Source,
        new CSharpParseOptions(LanguageVersion.CSharp12, DocumentationMode.Parse, SourceCodeKind.Regular), file.Path)).ToArray();
    var compilation = CSharpCompilation.Create("NativeFixture", trees, references,
        new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, optimizationLevel: OptimizationLevel.Release,
            platform: Platform.X64, nullableContextOptions: NullableContextOptions.Enable, checkOverflow: false, allowUnsafe: false));
    using var output = new MemoryStream();
    var emitted = compilation.Emit(output);
    var errors = emitted.Diagnostics.Where(diagnostic => diagnostic.Severity == DiagnosticSeverity.Error)
        .Select(diagnostic => diagnostic.Id).Distinct().Order(StringComparer.Ordinal).ToArray();
    var syntaxErrors = trees.SelectMany(tree => tree.GetDiagnostics()).Where(diagnostic => diagnostic.Severity == DiagnosticSeverity.Error)
        .Select(diagnostic => diagnostic.Id).Distinct().Order(StringComparer.Ordinal).ToArray();
    var declarations = trees.SelectMany(tree => tree.GetRoot().DescendantNodes().OfType<VariableDeclaratorSyntax>())
        .Where(declaration => declaration.Identifier.ValueText == "observed").ToArray();
    if (declarations.Length != 1 || declarations[0].Initializer is null)
        throw new InvalidOperationException($"Fixture {fixture.Id} needs one observed initializer.");
    var declaration = declarations[0];
    var expression = declaration.Initializer!.Value;
    var model = compilation.GetSemanticModel(expression.SyntaxTree);
    var types = model.GetTypeInfo(expression);
    var constant = model.GetConstantValue(expression);
    var conversion = model.GetConversion(expression);
    var calls = new List<object>();
    var effects = new List<object>();
    Walk(model.GetOperation(declaration.Initializer) ?? model.GetOperation(expression), [], calls, effects);
    var bindings = new List<object>();
    var referencesByBinding = new List<object>();
    var sourceInvocations = new List<object>();
    foreach (var sourceTree in trees)
    {
        var sourceModel = compilation.GetSemanticModel(sourceTree);
        foreach (var methodBody in sourceTree.GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>())
            ObserveInvocations(sourceModel.GetOperation(methodBody), [], sourceModel, sourceInvocations);
        foreach (var node in sourceTree.GetRoot().DescendantNodes())
        {
            ISymbol? symbol = node is ParameterSyntax parameter ? sourceModel.GetDeclaredSymbol(parameter)
                : node is VariableDeclaratorSyntax variable ? sourceModel.GetDeclaredSymbol(variable) : null;
            if (symbol is IParameterSymbol or ILocalSymbol)
            {
                var identifier = node is ParameterSyntax parameterNode ? parameterNode.Identifier : ((VariableDeclaratorSyntax)node).Identifier;
                var nativeType = symbol is IParameterSymbol parameterSymbol ? parameterSymbol.Type : ((ILocalSymbol)symbol).Type;
                bindings.Add(new { path = sourceTree.FilePath, name = symbol.Name, kind = symbol.Kind.ToString(),
                    start = identifier.Span.Start, end = identifier.Span.End, nativeType = TypeName(nativeType),
                    isConst = symbol is ILocalSymbol { IsConst: true }, ordinal = symbol is IParameterSymbol p ? (int?)p.Ordinal : null });
            }
            if (node is IdentifierNameSyntax reference && sourceModel.GetSymbolInfo(reference).Symbol is { } referenced
                && referenced is IParameterSymbol or ILocalSymbol)
            {
                var syntax = referenced.DeclaringSyntaxReferences.Single().GetSyntax();
                var identifier = syntax is ParameterSyntax parameterNode ? parameterNode.Identifier : ((VariableDeclaratorSyntax)syntax).Identifier;
                var assignment = reference.Parent as AssignmentExpressionSyntax;
                var access = assignment?.Left == reference ? assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) ? "write" : "read-write"
                    : reference.Parent is PrefixUnaryExpressionSyntax prefix && (prefix.IsKind(SyntaxKind.PreIncrementExpression) || prefix.IsKind(SyntaxKind.PreDecrementExpression))
                        || reference.Parent is PostfixUnaryExpressionSyntax postfix && (postfix.IsKind(SyntaxKind.PostIncrementExpression) || postfix.IsKind(SyntaxKind.PostDecrementExpression)) ? "read-write" : "read";
                referencesByBinding.Add(new { path = sourceTree.FilePath, start = reference.Span.Start, end = reference.Span.End,
                    declarationPath = syntax.SyntaxTree.FilePath, declarationStart = identifier.Span.Start, declarationEnd = identifier.Span.End, access });
            }
        }
    }
    observations.Add(new {
        id = fixture.Id, ok = emitted.Success, errors, syntaxErrors,
        expressionType = TypeName(types.Type), convertedType = TypeName(types.ConvertedType),
        declaredType = TypeName((model.GetDeclaredSymbol(declaration) as ILocalSymbol)?.Type),
        nullableAnnotation = types.Nullability.Annotation.ToString(), nullableFlow = types.Nullability.FlowState.ToString(),
        constantAvailable = constant.HasValue,
        constantKind = constant.HasValue ? constant.Value?.GetType().Name ?? "null" : null,
        constant = constant.HasValue ? ConstantText(constant.Value) : null,
        operation = model.GetOperation(expression)?.Kind.ToString(), calls, effects, bindings, referencesByBinding, sourceInvocations,
        conversion = new { implicitConversion = conversion.IsImplicit, userDefined = conversion.IsUserDefined, method = conversion.MethodSymbol?.Name },
        warnings = emitted.Diagnostics.Where(diagnostic => diagnostic.Severity == DiagnosticSeverity.Warning)
            .Select(diagnostic => diagnostic.Id).Distinct().Order(StringComparer.Ordinal).ToArray()
    });
}
Console.Write(JsonSerializer.Serialize(new {
    native = new {
        roslynFileVersion = System.Diagnostics.FileVersionInfo.GetVersionInfo(typeof(CSharpCompilation).Assembly.Location).FileVersion,
        runtime = Environment.Version.ToString(), language = LanguageVersion.CSharp12.ToString(),
        target = Platform.X64.ToString(), nullable = NullableContextOptions.Enable.ToString()
    }, observations
}));

static string? TypeName(ITypeSymbol? type) => type?.ToDisplayString(SymbolDisplayFormat.CSharpErrorMessageFormat);
// This visits compiler operations, not the adapter's syntax/binding report.
// Guard paths describe structural containment; they are not an execution trace.
static void ObserveInvocations(IOperation? operation, string[] guards, SemanticModel model, List<object> observations)
{
    if (operation is null) return;
    foreach (var child in operation.ChildOperations)
    {
        string? guard = operation switch {
            IBinaryOperation binary when ReferenceEquals(child, binary.RightOperand) && binary.OperatorKind == BinaryOperatorKind.ConditionalAnd => "if-true",
            IBinaryOperation binary when ReferenceEquals(child, binary.RightOperand) && binary.OperatorKind == BinaryOperatorKind.ConditionalOr => "if-false",
            IConditionalOperation conditional when ReferenceEquals(child, conditional.WhenTrue) => "if-true",
            IConditionalOperation conditional when ReferenceEquals(child, conditional.WhenFalse) => "if-false",
            _ => null
        };
        ObserveInvocations(child, guard is null ? guards : [.. guards, guard], model, observations);
    }
    if (operation is not IInvocationOperation invocation || invocation.Syntax is not InvocationExpressionSyntax syntax) return;
    var targetSyntax = invocation.TargetMethod.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as MethodDeclarationSyntax;
    observations.Add(new {
        path = syntax.SyntaxTree.FilePath, start = syntax.Span.Start, end = syntax.Span.End,
        calleeStart = syntax.Expression.Span.Start, calleeEnd = syntax.Expression.Span.End,
        target = invocation.TargetMethod.Name, owner = invocation.TargetMethod.ContainingType.ToDisplayString(SymbolDisplayFormat.CSharpErrorMessageFormat),
        declarationPath = targetSyntax?.SyntaxTree.FilePath,
        declarationStart = targetSyntax?.Identifier.Span.Start, declarationEnd = targetSyntax?.Identifier.Span.End,
        isStatic = invocation.TargetMethod.IsStatic, nativeReturnType = TypeName(invocation.TargetMethod.ReturnType), guards,
        parameters = invocation.TargetMethod.Parameters.Select(parameter => new { name = parameter.Name, ordinal = parameter.Ordinal, nativeType = TypeName(parameter.Type), refKind = parameter.RefKind.ToString() }).ToArray(),
        arguments = syntax.ArgumentList.Arguments.Select((argument, index) => new {
            index, start = argument.Expression.Span.Start, end = argument.Expression.Span.End,
            nativeType = TypeName(model.GetTypeInfo(argument.Expression).Type),
            convertedType = TypeName(model.GetTypeInfo(argument.Expression).ConvertedType),
            parameterOrdinal = invocation.Arguments.SingleOrDefault(value => !value.IsImplicit && value.Syntax == argument)?.Parameter?.Ordinal
                ?? invocation.Arguments.SingleOrDefault(value => value.Syntax.SyntaxTree == argument.SyntaxTree
                    && argument.Expression.Span.Contains(value.Value.Syntax.Span))?.Parameter?.Ordinal
        }).ToArray()
    });
}
static string ConstantText(object? value) => value switch {
    null => "null",
    bool boolean => boolean ? "true" : "false",
    char character => ((int)character).ToString(CultureInfo.InvariantCulture),
    string text => string.Join(" ", text.Select(character => ((int)character).ToString("X4", CultureInfo.InvariantCulture))),
    float number => number.ToString("R", CultureInfo.InvariantCulture),
    double number => number.ToString("R", CultureInfo.InvariantCulture),
    IFormattable number => number.ToString(null, CultureInfo.InvariantCulture) ?? throw new InvalidOperationException("Missing constant text."),
    _ => throw new InvalidOperationException("Unreviewed constant representation.")
};
static void Walk(IOperation? operation, string[] guards, List<object> calls, List<object> effects)
{
    if (operation is null) return;
    foreach (var child in operation.ChildOperations)
    {
        string? guard = operation switch {
            IBinaryOperation binary when ReferenceEquals(child, binary.RightOperand) && binary.OperatorKind == BinaryOperatorKind.ConditionalAnd => "if-true",
            IBinaryOperation binary when ReferenceEquals(child, binary.RightOperand) && binary.OperatorKind == BinaryOperatorKind.ConditionalOr => "if-false",
            ICoalesceOperation coalesce when ReferenceEquals(child, coalesce.WhenNull) => "if-null",
            IConditionalOperation conditional when ReferenceEquals(child, conditional.WhenTrue) => "if-true",
            IConditionalOperation conditional when ReferenceEquals(child, conditional.WhenFalse) => "if-false",
            _ => null
        };
        Walk(child, guard is null ? guards : [.. guards, guard], calls, effects);
    }
    if (operation is IInvocationOperation invocation) calls.Add(new {
        method = invocation.TargetMethod.Name,
        parameterTypes = invocation.TargetMethod.Parameters.Select(parameter => TypeName(parameter.Type)).ToArray(), guards,
        owner = invocation.TargetMethod.ContainingType.ToDisplayString(SymbolDisplayFormat.CSharpErrorMessageFormat)
    });
    var effect = operation switch {
        IInvocationOperation called => ("invocation", called.TargetMethod),
        IPropertyReferenceOperation property when property.Property.GetMethod is { } getter => ("property-get", getter),
        IBinaryOperation binary when binary.OperatorMethod is { } binaryMethod => ("operator", binaryMethod),
        IConversionOperation converted when converted.OperatorMethod is { } conversionMethod => ("conversion", conversionMethod),
        IObjectCreationOperation created when created.Constructor is { } constructor => ("constructor", constructor),
        _ => ((string, IMethodSymbol)?)null
    };
    if (effect is { } member) effects.Add(new { kind = member.Item1, method = member.Item2.Name, guards });
}

record SourceFile(string Path, string Source);
record Fixture(string Id, SourceFile[] Files);
record FixtureInput(Fixture[] Cases);
