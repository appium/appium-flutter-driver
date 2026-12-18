using OpenQA.Selenium;
using Newtonsoft.Json.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace AppiumFlutterFinder
{
    public class FlutterBy : By
    {

        // Use the URL-safe alphabet so the element ID occupies one path segment.
        internal string SerializedSearchCriteria => Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSearchCriteria))
            .Replace('+', '-').Replace('/', '_');
        internal string JsonSearchCriteria => Newtonsoft.Json.JsonConvert.SerializeObject(_searchCriteria);

        // Flutter decodes each nested finder as Map<String, String>.
        private string NestedCriteria()
        {
            var criteria = JObject.FromObject((object)_searchCriteria);
            foreach (var property in criteria.Properties())
            {
                if (property.Value.Type != JTokenType.String)
                {
                    property.Value = property.Value.ToString(Newtonsoft.Json.Formatting.None);
                }
            }
            return criteria.ToString(Newtonsoft.Json.Formatting.None);
        }

        dynamic _searchCriteria;
        private FlutterBy(dynamic searchCriteria)
        {
            _searchCriteria = searchCriteria;
        }

        public static FlutterBy ByKeyValue(string key) => new FlutterBy(new
        {
            finderType = "ByValueKey",
            keyValueString = key,
            keyValueType = "String",
        });

        public static FlutterBy ByKeyValue(int key) => new FlutterBy(new
        {
            finderType = "ByValueKey",
            keyValueString = key,
            keyValueType = "int",
        });

        public static FlutterBy ByText(string text) => new FlutterBy(new
        {
            finderType = "ByText",
            text
        });
        public static FlutterBy ByTooltip(string text) => new FlutterBy(new
        {
            finderType = "ByTooltipMessage",
            text
        });
        public static FlutterBy ByType(string type) => new FlutterBy(new
        {
            finderType = "ByType",
            type
        });

        public static FlutterBy BySemanticsLabel(string label) => new FlutterBy(new
        {
            finderType = "BySemanticsLabel",
            isRegExp = false,
            label
        });
        public static FlutterBy BySemanticsLabel(Regex pattern) => new FlutterBy(new
        {
            finderType = "BySemanticsLabel",
            isRegExp = true,
            label = pattern.ToString()
        });

        public static FlutterBy PageBack() => new FlutterBy(new
        {
            finderType = "PageBack"
        });

        public static FlutterBy ByAnscestor(FlutterBy of,
                                            FlutterBy matching,
                                            bool matchRoot = false,
                                            bool firstMatchOnly = false)
            => new FlutterBy(new
            {
                finderType = "Ancestor",
                matchRoot = matchRoot.ToString().ToLower(),
                firstMatchOnly = firstMatchOnly.ToString().ToLower(),
                of = of.NestedCriteria(),
                matching = matching.NestedCriteria(),
            });

        public static FlutterBy ByDescendant(FlutterBy of,
                                             FlutterBy matching,
                                             bool matchRoot = false,
                                             bool firstMatchOnly = false)
            => new FlutterBy(new
            {
                finderType = "Descendant",
                matchRoot = matchRoot.ToString().ToLower(),
                firstMatchOnly = firstMatchOnly.ToString().ToLower(),
                of = of.NestedCriteria(),
                matching = matching.NestedCriteria(),
            });


    }
}
