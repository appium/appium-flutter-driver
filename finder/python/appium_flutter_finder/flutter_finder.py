import base64
import json

from appium.webdriver.webelement import WebElement


class FlutterElement(WebElement):
    def _execute(self, command, params=None):
        # A standard Base64 finder can contain slashes. Keep the raw ID for scripts.
        params = dict(params or {})
        params['id'] = self._id.replace('/', '%2F')
        return self._parent.execute(command, params)


class FlutterFinder:
    def by_ancestor(self, serialized_finder, matching, match_root=False, first_match_only=False):
        return self._by_ancestor_or_descendant(
            type_='Ancestor',
            serialized_finder=serialized_finder,
            matching=matching,
            match_root=match_root,
            first_match_only=first_match_only
        )

    def by_descendant(self, serialized_finder, matching, match_root=False, first_match_only=False):
        return self._by_ancestor_or_descendant(
            type_='Descendant',
            serialized_finder=serialized_finder,
            matching=matching,
            match_root=match_root,
            first_match_only=first_match_only
        )

    def by_semantics_label(self, label, isRegExp=False):
        return self._serialize({
            'finderType': 'BySemanticsLabel',
            'isRegExp': isRegExp,
            'label': label
        })

    def by_tooltip(self, text):
        return self._serialize({
            'finderType': 'ByTooltipMessage',
            'text': text
        })

    def by_text(self, text):
        return self._serialize({
            'finderType': 'ByText',
            'text': text
        })

    def by_type(self, type_):
        return self._serialize({
            'finderType': 'ByType',
            'type': type_
        })

    def by_value_key(self, key):
        return self._serialize({
            'finderType': 'ByValueKey',
            'keyValueString': key,
            'keyValueType': 'String' if isinstance(key, str) else 'int'
        })

    def page_back(self):
        return self._serialize({
            'finderType': 'PageBack'
        })

    def _serialize(self, finder_dict):
        # type: (dict) -> str
        return base64.b64encode(
            bytes(json.dumps(finder_dict, separators=(',', ':')), 'UTF-8')).decode('UTF-8')

    def _by_ancestor_or_descendant(self, type_, serialized_finder, matching, match_root=False, first_match_only=False): # pylint: disable=too-many-positional-arguments
        param = {'finderType': type_, 'matchRoot': str(match_root).lower(), 'firstMatchOnly': str(first_match_only).lower()}

        param['of'] = self._nested_finder(serialized_finder)
        param['matching'] = self._nested_finder(matching)
        return self._serialize(param)

    @staticmethod
    def _nested_finder(serialized_finder):
        try:
            finder = json.loads(base64.b64decode(serialized_finder).decode('utf-8'))
        except (TypeError, ValueError):
            return '{}'

        # Flutter deserializes each nested finder as Map<String, String>.
        values = {key: value if isinstance(value, str) else json.dumps(value)
                  for key, value in finder.items()}
        return json.dumps(values, separators=(',', ':'))
