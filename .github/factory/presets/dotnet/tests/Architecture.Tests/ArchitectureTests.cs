// Checks the layer direction with reflection: Api → Application → Domain,
// Infrastructure depends inward. Assembly names assume the App.* projects.
using System.Linq;
using System.Reflection;
using Xunit;

namespace App.Architecture.Tests;

public class ArchitectureTests
{
    private static readonly string[] Layers = ["Api", "Application", "Domain", "Infrastructure"];

    private static readonly Assembly[] Loaded = Layers.Select(l => Assembly.Load($"App.{l}")).ToArray();

    private static string[] References(string layer) =>
        Loaded.Single(a => a.GetName().Name == $"App.{layer}")
            .GetReferencedAssemblies()
            .Select(r => r.Name!)
            .Where(n => Layers.Any(l => n == $"App.{l}"))
            .ToArray();

    private static bool ReferencesOnly(string[] references, params string[] allowed) =>
        references.All(allowed.Contains);

    [Theory]
    [InlineData("Domain")]
    public void Domain_references_no_other_layer(string layer) => Assert.Empty(References(layer));

    [Fact]
    public void Application_references_only_Domain() =>
        Assert.True(ReferencesOnly(References("Application"), "App.Domain"));

    [Fact]
    public void Allowed_references_do_not_require_a_dependency()
    {
        Assert.True(ReferencesOnly([], "App.Domain"));
        Assert.True(ReferencesOnly(["App.Domain"], "App.Domain"));
        Assert.False(ReferencesOnly(["App.Api"], "App.Domain"));
    }

    [Fact]
    public void No_inner_layer_references_Api() =>
        Assert.DoesNotContain("App.Api", Layers.Where(l => l != "Api").SelectMany(References));

    [Fact]
    public void Infrastructure_references_only_inward() =>
        Assert.All(References("Infrastructure"), n => Assert.Contains(n, new[] { "App.Application", "App.Domain" }));
}
